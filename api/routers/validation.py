"""
Validation Router - Bunking validation endpoints.

This router provides endpoints for validating bunking assignments
against constraints and rules.
"""

import asyncio
from dataclasses import dataclass
from datetime import date, datetime
from itertools import batched
from typing import Any

from fastapi import APIRouter, Depends
from pocketbase.client import ClientResponseError  # type: ignore[attr-defined]

from api.constants.paging import PB_PAGE_SIZE
from api.utils.pb_error import PocketBaseRoute
from api.utils.pb_filters import pb_escape
from api.utils.retired import LIVE_FILTER
from bunking.auth_middleware import AuthUser
from bunking.bunking_validator import BunkingValidator, HistoricalBunkingRecord
from bunking.camp_time import pacific_today
from bunking.config import ConfigLoader
from bunking.logging_config import get_logger
from bunking.models import (
    Bunk,
    BunkAssignment,
    BunkRequest,
    Person,
    Session,
)
from bunking.rbac.dependencies import require_permission
from bunking.rbac.permissions import Permission
from bunking.solver.impossibility import validate_impossibility

from ..constants.collections import (
    ATTENDEES,
    BUNK_ASSIGNMENTS,
    BUNK_ASSIGNMENTS_DRAFT,
    BUNK_PLANS,
    BUNK_REQUESTS,
    BUNKS,
    CAMP_SESSIONS,
    PERSONS,
    STAFF,
)
from ..constants.filters import ACTIVE_ENROLLED_FILTER, NOT_MERGED_AWAY_FILTER
from ..dependencies import pb
from ..schemas import ValidateBunkingRequest
from ..services.bunking_reads import fetch_prior_year_bunking, lineage_prior_sessions
from ..services.data_fetcher import fetch_session_data_v2, prepare_direct_solver_input
from ..services.lodging_roster_service import _as_date, is_past_season
from ..services.metrics_repository import MetricsRepository
from ..services.session_context import build_session_context
from ..services.session_lineage_loader import load_session_lineages
from ..utils.pb_error import pb_error_to_http
from ..utils.session_metrics import get_person_from_expand, get_session_from_expand

logger = get_logger(__name__)

router = APIRouter(prefix="/api", tags=["validation"], route_class=PocketBaseRoute)


@dataclass
class BunkPlanData:
    """Data class for bunk plan validation."""

    session_cm_id: int
    bunk_cm_id: int


@dataclass
class AttendeeData:
    """Data class for attendee validation."""

    person_cm_id: int
    session_cm_id: int


def calculate_age(birthdate_str: str, as_of: date | None = None) -> float | None:
    """Calculate age in CampMinder format (years.months), today or on `as_of`; None with no readable birthdate.

    A birthdate after that day is wrong, not missing: it counts as 0, as on the board (`shownAge` in
    frontend/src/utils/displayAge.ts), so the age checks still flag the cabin.
    """
    if not birthdate_str:
        return None
    try:
        birthdate = datetime.fromisoformat(birthdate_str).date()
        today = as_of or pacific_today()
        if birthdate > today:
            return 0.0

        years = today.year - birthdate.year
        months = today.month - birthdate.month

        if months < 0 or (months == 0 and today.day < birthdate.day):
            years -= 1
            months += 12

        if today.day < birthdate.day:
            months -= 1
            if months < 0:
                months = 11

        # Return in CampMinder format: 12.02 for 12 years, 2 months
        return years + (months / 100)
    except Exception as e:
        # Neither the value nor str(e) (which repeats it) goes to the log: a birthdate is PII.
        logger.error("Error calculating age from birthdate (%s); using no age", type(e).__name__)
        return None


def _past_ages_as_of(attendees_data: list[Any], year: int) -> dict[int, date]:
    """The day each camper's age is read on in a past season: their session's first day, as on the board.

    Empty for this season and a coming one, whose ages are today's (`is_past_season`, the weekends' line too).
    """
    if not is_past_season(year):
        return {}
    first_days: dict[int, date] = {}
    for attendee in attendees_data:
        session = get_session_from_expand(attendee)
        first_day = _as_date(str(getattr(session, "start_date", "") or ""))
        if first_day is not None:
            first_days.setdefault(int(getattr(attendee, "person_id", 0) or 0), first_day)
    return first_days


def _build_validator_bunks(bunks_data: list[Any]) -> list[Bunk]:
    """Map raw PocketBase bunk records to validator ``Bunk`` models.

    ``gender`` ("M"/"F"/"Mixed"/"") must be carried through (#1481).
    """
    return [
        Bunk(
            id=bunk_data.id,
            campminder_id=str(getattr(bunk_data, "cm_id", "")),
            name=getattr(bunk_data, "name", ""),
            area=getattr(bunk_data, "area", None),
            division_cm_id=str(getattr(bunk_data, "division_id", None))
            if getattr(bunk_data, "division_id", None)
            else None,
            is_locked=getattr(bunk_data, "is_locked", False),
            gender=getattr(bunk_data, "gender", None),
        )
        for bunk_data in bunks_data
    ]


def _build_validator_sessions(sessions_data: list[Any], *, year: int) -> list[Session]:
    """Map raw PocketBase session records to validator ``Session`` models; ``session_type`` marks the all-gender ones."""
    return [
        Session(
            id=s.id,
            campminder_id=str(getattr(s, "cm_id", "")),
            name=getattr(s, "name", ""),
            session_type=getattr(s, "session_type", ""),
            start_date=getattr(s, "start_date", None),
            end_date=getattr(s, "end_date", None),
            year=getattr(s, "year", year),
        )
        for s in sessions_data
    ]


@router.post("/validate-bunking")
async def validate_bunking(
    request: ValidateBunkingRequest, user: AuthUser = Depends(require_permission(Permission.BUNKING_MANAGE))
) -> dict[str, Any]:
    """Validate current bunking assignments for a session."""
    try:
        logger.info(f"Validate bunking request received: {request}")

        # Build session context from request (validates session exists for year)
        ctx = await build_session_context(request.session_cm_id, request.year, pb)
        logger.info(f"Session {ctx.session_cm_id} - Found related sessions: {ctx.related_session_ids}")

        # Create Session model object for the validator
        session = Session(
            id=ctx.session_pb_id,
            campminder_id=str(ctx.session_cm_id),
            name=ctx.session_name,
            session_type=ctx.session_type,
            start_date=None,  # Validator doesn't use dates
            end_date=None,
            year=ctx.year,
        )

        # Use pre-built filter from SessionContext for relation fields
        session_relation_filter = ctx.session_pb_id_filter

        # Fetch bunk plans for all related sessions (expand bunk relation)
        bunk_plans_data = await asyncio.to_thread(
            pb.collection(BUNK_PLANS).get_full_list,
            batch=PB_PAGE_SIZE,
            query_params={"filter": f"({session_relation_filter}) && year = {ctx.year}", "expand": "bunk"},
        )

        # Extract unique bunk CampMinder IDs from expanded plans
        bunk_cm_ids = []
        for plan in bunk_plans_data:
            expand = getattr(plan, "expand", {}) or {}
            bunk_data = expand.get("bunk") if isinstance(expand, dict) else getattr(expand, "bunk", None)
            if bunk_data and hasattr(bunk_data, "cm_id"):
                bunk_cm_ids.append(bunk_data.cm_id)
        bunk_cm_ids = list(set(bunk_cm_ids))

        # Fetch bunks using the CampMinder IDs (with year filter to avoid duplicates)
        bunks_data = []
        if bunk_cm_ids:
            bunk_filter = " || ".join(f"cm_id = {cm_id}" for cm_id in bunk_cm_ids)
            bunks_data = await asyncio.to_thread(
                pb.collection(BUNKS).get_full_list,
                batch=PB_PAGE_SIZE,
                query_params={"filter": f"({bunk_filter}) && year = {ctx.year}"},
            )

        # Build bunk list from year-filtered query
        bunks = _build_validator_bunks(bunks_data)
        logger.info(f"Fetched {len(bunks_data)} bunks for year {ctx.year}")

        # Fetch active enrolled attendees for all related sessions
        attendees_data = await asyncio.to_thread(
            pb.collection(ATTENDEES).get_full_list,
            batch=PB_PAGE_SIZE,
            query_params={
                "filter": f"({session_relation_filter}) && year = {ctx.year} && {ACTIVE_ENROLLED_FILTER} && {LIVE_FILTER}",
                "expand": "session",
            },
        )

        # Extract person CampMinder IDs from attendees
        person_cm_ids: list[int] = [
            int(getattr(attendee, "person_id", 0))
            for attendee in attendees_data
            if getattr(attendee, "person_id", None) is not None
        ]
        person_cm_ids = list(set(person_cm_ids))
        logger.info(f"Need to fetch {len(person_cm_ids)} persons")

        ages_as_of = _past_ages_as_of(attendees_data, ctx.year)

        # Fetch persons in batches to avoid URL length limits
        persons = []
        if person_cm_ids:
            batch_size = 50
            chunks = [list(c) for c in batched(person_cm_ids, batch_size, strict=False)]

            async def fetch_person_chunk(chunk_ids: list[int]) -> list[Any]:
                person_filter = " || ".join(f"cm_id = {cm_id}" for cm_id in chunk_ids)
                return await asyncio.to_thread(
                    pb.collection(PERSONS).get_full_list,
                    batch=PB_PAGE_SIZE,
                    query_params={"filter": f"({person_filter}) && year = {ctx.year}"},
                )

            chunk_results = await asyncio.gather(*[fetch_person_chunk(chunk) for chunk in chunks])

            # Deduplicate persons by cm_id (persons table may have duplicates)
            seen_cm_ids: set[int] = set()
            for batch_persons in chunk_results:
                for person_data in batch_persons:
                    cm_id = person_data.cm_id
                    if cm_id in seen_cm_ids:
                        continue
                    seen_cm_ids.add(cm_id)
                    # Use None for missing grades to avoid counting them as grade 0
                    raw_grade = getattr(person_data, "grade", None)
                    person = Person(
                        id=person_data.id,
                        campminder_id=str(cm_id),
                        name=f"{getattr(person_data, 'first_name', '')} {getattr(person_data, 'last_name', '')}".strip(),
                        grade=raw_grade if raw_grade is not None else None,
                        age=calculate_age(getattr(person_data, "birthdate", ""), ages_as_of.get(int(cm_id))),
                        gender=getattr(person_data, "gender", None),
                    )
                    persons.append(person)

        logger.info(f"Validation: Created {len(persons)} Person objects for session {session.campminder_id}")

        # Data integrity checks
        missing_grades = [p for p in persons if p.grade is None]
        if missing_grades:
            logger.warning(f"Found {len(missing_grades)} persons with no grade data")

        # Log grade distribution
        grade_dist: dict[int, int] = {}
        for p in persons:
            if p.grade is not None:
                grade_dist[p.grade] = grade_dist.get(p.grade, 0) + 1
        logger.info(f"Grade distribution: {grade_dist}")

        # Fetch assignments
        if request.scenario:
            # Query draft assignments for the specific scenario
            filter_str = (
                f'scenario = "{pb_escape(request.scenario)}" && ({session_relation_filter}) && year = {ctx.year}'
            )
            assignments_data = await asyncio.to_thread(
                pb.collection(BUNK_ASSIGNMENTS_DRAFT).get_full_list,
                batch=PB_PAGE_SIZE,
                query_params={"filter": filter_str, "expand": "person,session,bunk"},
            )
        else:
            # Query main assignments
            filter_str = f"({session_relation_filter}) && year = {ctx.year}"
            assignments_data = await asyncio.to_thread(
                pb.collection(BUNK_ASSIGNMENTS).get_full_list,
                batch=PB_PAGE_SIZE,
                query_params={"filter": filter_str, "expand": "person,session,bunk"},
            )

        assignments = []
        for assignment_data in assignments_data:
            expand = getattr(assignment_data, "expand", {}) or {}
            person_data = get_person_from_expand(assignment_data)
            session_data = get_session_from_expand(assignment_data)
            bunk_data = expand.get("bunk") if isinstance(expand, dict) else getattr(expand, "bunk", None)

            person_cm_id = person_data.cm_id if person_data and hasattr(person_data, "cm_id") else None
            session_cm_id_val = session_data.cm_id if session_data and hasattr(session_data, "cm_id") else None
            bunk_cm_id = bunk_data.cm_id if bunk_data and hasattr(bunk_data, "cm_id") else None

            if person_cm_id and session_cm_id_val and bunk_cm_id:
                assignment = BunkAssignment(
                    id=assignment_data.id,
                    person_cm_id=str(person_cm_id),
                    bunk_cm_id=str(bunk_cm_id),
                    session_cm_id=str(session_cm_id_val),
                    year=getattr(assignment_data, "year", ctx.year),
                    is_manual=getattr(assignment_data, "is_manual", False),
                )
                assignments.append(assignment)

        # CampMinder's cabin rows carry the counselors too. They are nobody's camper who left, so the validator is told
        # who they are and leaves them out of its "no longer enrolled" count.
        staff_ids: set[str] = set()
        enrolled = set(person_cm_ids)
        if any(int(a.person_cm_id) not in enrolled for a in assignments):
            staff_data = await asyncio.to_thread(
                pb.collection(STAFF).get_full_list,
                batch=PB_PAGE_SIZE,
                query_params={"filter": f"year = {ctx.year}", "fields": "id,person_id"},
            )
            staff_ids = {str(int(getattr(s, "person_id", 0))) for s in staff_data}

        logger.info(f"Validation: Found {len(assignments)} assignments")
        if request.scenario:
            logger.info(f"Using scenario {request.scenario} draft assignments")
        else:
            logger.info("Using production assignments")

        # Fetch bunk requests for all related sessions (use pre-built filter from ctx)
        requests_data = await asyncio.to_thread(
            pb.collection(BUNK_REQUESTS).get_full_list,
            batch=PB_PAGE_SIZE,
            query_params={
                "filter": f'({ctx.session_id_filter}) && year = {ctx.year} && status != "declined" && {NOT_MERGED_AWAY_FILTER}'
            },
        )

        # None to check: is there really no request, or were they all declined or merged away? Only the first asks staff
        # whether the request file was uploaded.
        has_left_out_requests = False
        if not requests_data:
            left_out = await asyncio.to_thread(
                pb.collection(BUNK_REQUESTS).get_full_list,
                batch=PB_PAGE_SIZE,
                query_params={"filter": f"({ctx.session_id_filter}) && year = {ctx.year}", "fields": "id"},
            )
            has_left_out_requests = bool(left_out)

        requests = []
        for request_data in requests_data:
            bunk_request = BunkRequest(
                id=request_data.id,
                requester_person_cm_id=str(getattr(request_data, "requester_id", "")),
                requested_person_cm_id=str(getattr(request_data, "requestee_id", None))
                if getattr(request_data, "requestee_id", None)
                else None,
                request_type=getattr(request_data, "request_type", ""),
                is_first_requested=bool(getattr(request_data, "is_first_requested", False)),
                status=getattr(request_data, "status", "pending"),
                session_cm_id=str(getattr(request_data, "session_id", "")),
                year=getattr(request_data, "year", ctx.year),
                source_field=getattr(request_data, "source_field", None),
                ai_reasoning=getattr(request_data, "ai_reasoning", None),
                ai_p1_reasoning=getattr(request_data, "ai_p1_reasoning", None),
                age_preference_target=getattr(request_data, "age_preference_target", None),
                priority_keyword_detected=bool(getattr(request_data, "priority_keyword_detected", False)),
                raw_text=getattr(request_data, "original_text", "") or "",
            )
            requests.append(bunk_request)

        # Get all related sessions for breakdown (filter by year to avoid cross-year contamination)
        all_sessions_data = await asyncio.to_thread(
            pb.collection(CAMP_SESSIONS).get_full_list,
            batch=PB_PAGE_SIZE,
            query_params={
                "filter": f"({' || '.join([f'cm_id = {int(sid)}' for sid in ctx.related_session_ids])}) && year = {ctx.year}"
            },
        )
        all_sessions = _build_validator_sessions(all_sessions_data, year=ctx.year)

        # Convert bunk_plans to have expected field names for validator
        bunk_plans_for_validator = []
        for plan in bunk_plans_data:
            expand = getattr(plan, "expand", {}) or {}
            bunk_data = expand.get("bunk") if isinstance(expand, dict) else getattr(expand, "bunk", None)
            session_data = get_session_from_expand(plan)
            bunk_cm_id = bunk_data.cm_id if bunk_data and hasattr(bunk_data, "cm_id") else None
            session_cm_id_val = session_data.cm_id if session_data and hasattr(session_data, "cm_id") else None
            if bunk_cm_id and session_cm_id_val:
                bp = BunkPlanData(session_cm_id=session_cm_id_val, bunk_cm_id=bunk_cm_id)
                bunk_plans_for_validator.append(bp)

        # Convert attendees to have expected field names for validator
        attendees_for_validator = []
        for attendee in attendees_data:
            person_cm_id = getattr(attendee, "person_id", None)
            session_data = get_session_from_expand(attendee)
            session_cm_id_val = session_data.cm_id if session_data and hasattr(session_data, "cm_id") else None
            if person_cm_id and session_cm_id_val:
                att = AttendeeData(person_cm_id=person_cm_id, session_cm_id=session_cm_id_val)
                attendees_for_validator.append(att)

        # "The same session last year" for the level-regression check is the session lineage's answer, as in the
        # solver's prior-year read. If the lineage cannot be read, every session compares by bare id, as before.
        prior_sessions: dict[int, frozenset[tuple[int, int]]] | None = None
        # The resolver's order of each prior session (parts earliest first), so a camper in several parts is compared
        # with the later one, as the solver's read does, not with whichever row PocketBase returned last.
        part_order: dict[tuple[int | None, int], int] = {}
        try:
            lineages = await load_session_lineages(MetricsRepository(pb))
            prior_sessions = lineage_prior_sessions(lineages, ctx.year, {int(a.session_cm_id) for a in assignments})
            part_order = {
                (int(s.cm_id), int(s.year)): i
                for cm_id in prior_sessions
                for i, s in enumerate(lineages.prior(ctx.year, cm_id))
            }
        except Exception as e:
            logger.warning(f"Session lineages unavailable, Check Bunking compares last year's bunks by bare id: {e}")

        # Fetch historical bunking data (prior year) for level regression validation
        # Include session for same-session comparison
        # Only these campers' rows: the level-regression check looks at no one else.
        historical_bunking: list[HistoricalBunkingRecord] = []
        last_year_unread = False
        prior_year = ctx.year - 1
        try:
            campers = {int(a.person_cm_id) for a in assignments}
            historical_bunking = await fetch_prior_year_bunking(pb, campers, prior_year)
            # A prior session filed in another year (a retreat filed a season late) is read from that year. A row of
            # it is kept only for a camper whose own session it is the prior of: another year's row must not reach a
            # session that compares by bare id (CampMinder reuses ids).
            wanted_by_camper: dict[int, set[tuple[int, int]]] = {}
            for a in assignments:
                wanted_by_camper.setdefault(int(a.person_cm_id), set()).update(
                    p for p in (prior_sessions or {}).get(int(a.session_cm_id), ()) if p[1] != prior_year
                )
            for other_year in sorted({p[1] for pairs in wanted_by_camper.values() for p in pairs}):
                historical_bunking = [
                    *historical_bunking,
                    *(
                        h
                        for h in await fetch_prior_year_bunking(pb, campers, other_year)
                        if (h.session_cm_id, h.year) in wanted_by_camper.get(int(h.person_cm_id), set())
                    ),
                ]
            # The check compares a camper's LAST row in the same session: order the prior sessions' rows as the
            # resolver does (stable, so every other row keeps its place).
            historical_bunking.sort(key=lambda h: part_order.get((h.session_cm_id, h.year), -1))
            logger.info(f"Fetched {len(historical_bunking)} historical bunk assignments from {prior_year}")
        except Exception as e:
            logger.warning(f"Failed to fetch historical bunking data: {e}")
            # Continue without historical data: level regression isn't checked, and the result says so. A half-read
            # history (the prior year read, another year not) goes too.
            historical_bunking = []
            last_year_unread = True

        # #1520: Compute the impossibility set so post-check rate metrics gate on
        # solver-actionable requests, matching the solver-side gating shipped in
        # PR #1463. Mirrors the path `api.routers.solver.pre_validate_solver` uses
        # so both endpoints agree on what counts as impossible. The doubled fetch
        # (V1 above + V2 here) is acceptable overhead for now; a longer-term
        # consolidation would route validation through the same V2 data path.
        impossible_request_ids: set[str] = set()
        impossible_mp_cohort: list[dict[str, Any]] = []
        impossible_unread = False
        try:
            v2_attendees, v2_bunks, v2_requests, v2_assignments, v2_bunk_plans = await fetch_session_data_v2(
                request.session_cm_id, ctx.year, pb, scenario=request.scenario
            )
            solver_input = prepare_direct_solver_input(
                v2_attendees, v2_bunks, v2_requests, v2_assignments, v2_bunk_plans, year=ctx.year
            )
            impossibility_report = validate_impossibility(solver_input, ConfigLoader.get_instance())
            impossible_request_ids = {item.request_id for item in impossibility_report.flat}
            impossible_mp_cohort = impossibility_report.mp_campers_entirely_impossible
        except Exception as e:
            # Impossibility computation is metric-gating only — if it fails, log
            # and fall through with ungated metrics so the validator still returns
            # a usable result. The legacy ungated behavior was the pre-#1520
            # default; failing closed (raising) would regress a working endpoint.
            # The result says that those counts hold the impossible requests too.
            impossible_unread = True
            logger.warning(f"Impossibility gating skipped for session {ctx.session_cm_id}: {e}")

        # Run validation
        validator = BunkingValidator()

        validation_result = validator.validate_bunking(
            session=session,
            bunks=bunks,
            assignments=assignments,
            persons=persons,
            requests=requests,
            scenario=request.scenario,
            all_sessions=all_sessions,
            bunk_plans=bunk_plans_for_validator,
            attendees=attendees_for_validator,
            historical_bunking=historical_bunking or None,
            impossible_request_ids=impossible_request_ids or None,
            impossible_mp_cohort=impossible_mp_cohort or None,
            prior_sessions=prior_sessions,
            staff_ids=staff_ids,
            has_left_out_requests=has_left_out_requests,
        )

        validation_result.last_year_unread = last_year_unread
        validation_result.impossible_unread = impossible_unread
        return validation_result.model_dump()

    except ClientResponseError as e:
        raise pb_error_to_http(e)
    except Exception as e:
        logger.error(f"Error during bunking validation: {e}", exc_info=True)
        raise
