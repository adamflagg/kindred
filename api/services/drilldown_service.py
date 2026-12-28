"""Drilldown service - business logic for chart drill-down functionality.

This service enables clicking a chart segment to show matching campers.
It reuses the same filtering logic as RegistrationService but returns
individual attendee records instead of aggregated counts.
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from datetime import date
from typing import TYPE_CHECKING, Any

from api.schemas.metrics import DrilldownAttendee, DrilldownSession
from api.services.cancellation_service import (
    CANCELLED_STATUSES,
    CancellationService,
    PriorStatus,
    classify_prior_status,
)
from api.services.day_enrolled import fetch_enrolled_on
from api.services.extractors import (
    counted_by_binary_field,
    extract_age_band,
    extract_city,
    extract_gender_identity,
    extract_school,
    extract_synagogue,
    extract_years_at_camp,
    filter_aged_out_attendees,
    is_new_camper,
    is_returning_camper,
)
from api.services.season_pairing import picked_sessions_in
from api.services.session_lineage_loader import load_session_lineages, load_session_pick
from api.services.waitlist_service import DECLINED_STATUSES
from api.utils.location_label import person_city_state_for_display
from api.utils.retired import retired_at
from api.utils.session_metrics import DEFAULT_SUMMER_SESSION_TYPES as SUMMER_SESSION_TYPES
from api.utils.session_metrics import (
    SUMMER_TEEN_TYPES,
    SessionPick,
    compute_first_summer_years,
    fetch_summer_windows,
    filter_attendees_by_session,
    find_ag_sessions_for_parent,
    get_person_from_expand,
    get_session_from_expand,
    lineage_row_map,
    match_with_cabins,
    resolve_cohort_session_ids,
    resolve_duration_sessions,
    resolve_scope_ids,
    session_length,
)

if TYPE_CHECKING:
    from .metrics_repository import MetricsRepository

# Breakdown types that are person-level attributes (should be deduped).
# Session-based breakdowns (session, session_length) remain per-attendee.
PERSON_LEVEL_BREAKDOWNS = frozenset(
    {
        "gender",
        "grade",
        "age_band",
        "years_at_camp",
        "returning_status",
        "school",
        "city",
        "synagogue",
        "status",
        "session_length",
        "first_summer_year",
        "summer_years",
        "waitlist_no_enrollment",
        "waitlist_has_enrollment",
        "waitlist_accepted",
        "waitlist_declined",
        "waitlist_total",
        "waitlist_session_gender",
        "cancellation_total",
        "cancellation_was_enrolled",
        "cancellation_was_waitlisted",
        "cancellation_was_applied",
        "cancellation_other_prior",
        "cancellation_has_other_sessions",
        "cancellation_no_other_sessions",
        "cancellation_re_enrolled",
    }
)

# Retention card breakdown types (top-level cards on retention overview)
RETENTION_CARD_BREAKDOWNS = frozenset(
    {
        "retention_all",
        "retention_returned",
        "retention_not_returned",
    }
)

# Waitlist breakdown types that need separate fetching logic
WAITLIST_BREAKDOWNS = frozenset(
    {
        "waitlist_no_enrollment",
        "waitlist_has_enrollment",
        "waitlist_accepted",
        "waitlist_declined",
        "waitlist_total",
    }
)

# Cancellation breakdown types that need separate fetching logic
CANCELLATION_BREAKDOWNS = frozenset(
    {
        "cancellation_total",
        "cancellation_was_enrolled",
        "cancellation_was_waitlisted",
        "cancellation_was_applied",
        "cancellation_other_prior",
        "cancellation_has_other_sessions",
        "cancellation_no_other_sessions",
        "cancellation_re_enrolled",
    }
)

# The Cancellations cards that count by the status before cancelling, and the status each counts
PRIOR_STATUS_BREAKDOWNS: dict[str, PriorStatus] = {
    "cancellation_was_enrolled": "enrolled",
    "cancellation_was_waitlisted": "waitlisted",
    "cancellation_was_applied": "applied",
    "cancellation_other_prior": "other",
}


# The charts that name a place, and how each reads a camper's
_PLACE_EXTRACTORS: dict[str, Callable[[Any], str]] = {
    "school": extract_school,
    "city": extract_city,
    "synagogue": extract_synagogue,
}

# The lists that can show a season as another one's comparison (``as_of``, ``picked_in``)
PLACE_BREAKDOWNS = frozenset(_PLACE_EXTRACTORS)

# Where "Enrolled In" / "Has Other Sessions" look for a camper's other enrollments: every summer
# type plus the teen programs, whatever scope is picked. WaitlistService and CancellationService
# count their Has/No Other Sessions cards this way, so the lists and Enrolled In cells match them.
ENROLLED_ELSEWHERE_TYPES = (*SUMMER_SESSION_TYPES, *SUMMER_TEEN_TYPES)


# (person, session) CampMinder ids -> the day applied (``CancellationService.applied_days``)
type AppliedDays = dict[tuple[int, int], date | None]


def _get_str_attr(obj: Any, attr: str) -> str | None:
    """Get a string attribute, returning None for empty/non-string values."""
    val = getattr(obj, attr, None)
    return val if isinstance(val, str) and val else None


def _season_age(person: Any, year: int) -> int | None:
    """Season year minus birth year, the rule CampMinder uses; None without a usable birth date."""
    birthdate = _get_str_attr(person, "birthdate")
    if not birthdate or not birthdate[:4].isdigit():
        return None
    return year - int(birthdate[:4])


def _caregiver_names(person: Any) -> list[str]:
    """``parent_names`` as stored ("first last" each), which is the household's mailing-title order."""
    entries = getattr(person, "parent_names", None)
    if not isinstance(entries, list):
        return []
    names = (
        f"{str(e.get('first') or '').strip()} {str(e.get('last') or '').strip()}".strip()
        for e in entries
        if isinstance(e, dict)
    )
    return [n for n in names if n]


def _session_ref(session: Any, **dates: str | None) -> DrilldownSession:
    """A session as the list names it; "Unknown" when a record carries none."""
    return DrilldownSession(
        session_name=str(getattr(session, "name", "Unknown")),
        session_type=str(getattr(session, "session_type", "")),
        session_cm_id=int(getattr(session, "cm_id", 0)),
        **dates,
    )


def _registered(record: Any, applied_days: AppliedDays | None) -> str | None:
    """A row's Registered day: the day applied where the list has them, else CampMinder's own date."""
    if applied_days is None:
        return _get_str_attr(record, "effective_date")
    day = applied_days.get(CancellationService.application_of(record))
    return day.isoformat() if day else None


def _session_entry(record: Any, session: Any, applied_days: AppliedDays | None = None) -> DrilldownSession:
    """One enrollment's session, with that enrollment's own Registered and current-status dates."""
    return _session_ref(
        session,
        effective_date=_registered(record, applied_days),
        enrollment_date=_get_str_attr(record, "enrollment_date"),
    )


def _group_enrolled_by_person(
    enrolled_attendees: list[Any],
    effective_types: tuple[str, ...] | list[str],
) -> dict[int, list[Any]]:
    """Group enrolled attendees by person_id, filtering by session type.

    Args:
        enrolled_attendees: List of attendee records with session expand.
        effective_types: Session types to include (e.g., ("main", "embedded", "ag", "quest")).

    Returns:
        Dictionary mapping person_id (int) to list of matching attendee records.
    """
    groups: dict[int, list[Any]] = {}
    for att in enrolled_attendees:
        pid = getattr(att, "person_id", None)
        session_info = get_session_from_expand(att)
        if pid is not None and session_info:
            session_type = getattr(session_info, "session_type", None)
            if session_type in effective_types:
                groups.setdefault(int(pid), []).append(att)
    return groups


class DrilldownService:
    """Business logic for drilldown - fully testable with mocked repository."""

    def __init__(self, repository: MetricsRepository, *, synagogue_shown: Callable[[str], str] | None = None) -> None:
        """Initialize with repository for data access.

        Args:
            repository: MetricsRepository instance for data access.
            synagogue_shown: What the reader's pages call a stored synagogue (``other_answers``), when not its own name:
                "Other answers" then lists its campers, and a sentence somebody guessed lists nobody.
        """
        self.repo = repository
        self._place_extractors = dict(_PLACE_EXTRACTORS)
        if synagogue_shown is not None:
            self._place_extractors["synagogue"] = lambda person: synagogue_shown(extract_synagogue(person))

    async def get_attendees_for_breakdown(
        self,
        year: int,
        breakdown_type: str,
        breakdown_value: str,
        session_cm_id: int | None = None,
        session_types: list[str] | None = None,
        status_filter: list[str] | None = None,
        compare_year: int | None = None,
        duration: str | None = None,
        include_teen_pipeline: bool = False,
        all_parts: bool = False,
        returned_only: bool = False,
        as_of: date | None = None,
        picked_in: int | None = None,
    ) -> list[DrilldownAttendee]:
        """Get attendees matching a specific breakdown criteria (see ``_list_attendees``).

        Every list row then gets the person fields that read the same on every list: Age
        (season year minus birth year), and the CSV-only Zip and Caregivers.
        """
        rows = await self._list_attendees(
            year,
            breakdown_type,
            breakdown_value,
            session_cm_id=session_cm_id,
            session_types=session_types,
            status_filter=status_filter,
            compare_year=compare_year,
            duration=duration,
            include_teen_pipeline=include_teen_pipeline,
            all_parts=all_parts,
            returned_only=returned_only,
            as_of=as_of,
            picked_in=picked_in,
        )
        return await self._with_person_fields(year, rows)

    async def _with_person_fields(self, year: int, rows: list[DrilldownAttendee]) -> list[DrilldownAttendee]:
        """Set Age, Zip, Household ID and Caregivers on each row from this season's person and household records.

        Age is ``year`` minus the birth year, the rule CampMinder uses; the stored
        ``persons.age`` is a snapshot that drifts, so it is never read. Zip is the billing
        postal code of the camper's primary childhood household (decision 13), and
        ``household_cm_id`` is that household's CampMinder id: the key the list groups by
        and the CSV's Household ID (PR 6b, decision 39). Caregivers
        are ``parent_names`` as stored, which is the household's mailing-title order
        (decision 44). Zip and Caregivers are for the CSV only; the modal never shows them.
        """
        if not rows:
            return rows
        persons, households = await asyncio.gather(
            self.repo.fetch_persons(year),
            self.repo.fetch_drilldown_households(year),
        )
        for row in rows:
            person = persons.get(row.person_id)
            # Gender reads as every Analytics gender split counts it, on every list (#2898). A list built from
            # the binary field (Session Availability's boys/girls waitlist) still shows each camper's identity.
            row.gender = extract_gender_identity(person) if person is not None else row.gender
            row.gender_field = _get_str_attr(person, "gender") if person is not None else None
            row.gender_counted_by_field = person is not None and counted_by_binary_field(person)
            row.age = _season_age(person, year)
            household_pb_id = _get_str_attr(person, "primary_childhood_household")
            household = households.get(household_pb_id) if household_pb_id else None
            row.zip = household.postal_code if household else None
            row.household_cm_id = household.cm_id if household else None
            row.caregivers = _caregiver_names(person)
            # OD-08 = (a): a past season's list keeps a person CampMinder stopped returning, and its CSV says since
            # when. It never drops them, and the row wears no chip (owner, 2026-12-08).
            row.retired_at = retired_at(person)
        return rows

    async def _row_session_ids(
        self, year: int, sessions: dict[int, Any], row_cm_id: int, scope_session_ids: set[int] | None
    ) -> set[int]:
        """The other sessions on a by-session row of Cancellations or Waitlist, so a bar's list is its row (#3550).

        Those pages put a program's parts on one row and an AG cabin on its parent's (``lineage_row_map``, over the
        sessions in scope), so a bar's id names the whole row: its AG cabins and every other part with theirs.
        """
        in_scope = {sid: s for sid, s in sessions.items() if scope_session_ids is None or sid in scope_session_ids}
        row_of = lineage_row_map(in_scope, await load_session_lineages(self.repo), year)
        return {sid for sid, row in row_of.items() if row == row_cm_id} | find_ag_sessions_for_parent(
            sessions, row_cm_id
        )

    async def _compared_session_ids(
        self, year: int, session_cm_id: int | None, picked_in: int | None
    ) -> set[int] | None:
        """The sessions of ``year`` a session picked in another season compares with; None with no such pick."""
        if session_cm_id is None or picked_in is None or picked_in == year:
            return None
        pick = SessionPick(year=picked_in, cm_id=session_cm_id, lineages=await load_session_lineages(self.repo))
        return picked_sessions_in(
            pick, await self.repo.fetch_sessions(picked_in, None), await self.repo.fetch_sessions(year, None), year
        )

    async def _cohort_session_ids(self, year: int, session_types: list[str] | None) -> set[int] | None:
        """The session cm_ids the cards count for ``session_types``: teen sessions gated to the summer window.

        None when no types were asked for, the param-less path that, like
        RegistrationService, keeps every attendee. The window comes from the year's
        ``main`` sessions, so this reads all of the year's sessions, not just the asked types.
        """
        if session_types is None:
            return None
        return resolve_cohort_session_ids(await self.repo.fetch_sessions(year, None), session_types)

    async def _list_attendees(
        self,
        year: int,
        breakdown_type: str,
        breakdown_value: str,
        session_cm_id: int | None = None,
        session_types: list[str] | None = None,
        status_filter: list[str] | None = None,
        compare_year: int | None = None,
        duration: str | None = None,
        include_teen_pipeline: bool = False,
        all_parts: bool = False,
        returned_only: bool = False,
        as_of: date | None = None,
        picked_in: int | None = None,
    ) -> list[DrilldownAttendee]:
        """Get attendees matching a specific breakdown criteria.

        Args:
            year: The year to get attendees for.
            breakdown_type: Type of breakdown (session, gender, grade, school, years_at_camp).
            breakdown_value: The value to filter by (e.g., "F" for gender, "5" for grade).
            session_cm_id: Optional specific session ID to filter.
            session_types: Optional list of session types to filter.
            status_filter: Optional status filter (default: enrolled).
            compare_year: Optional compare year for retention drilldowns. When set,
                is_returning is based on whether the person returned to the compare year.
            include_teen_pipeline: Credit the grade-10 -> teen bridge, for every scope (mirrors
                RetentionService.calculate_retention).
                Only meaningful in retention context (compare_year set).
            all_parts: Today's, Overview's and Geo's lists: a picked session that runs in parts lists every part, as its card counts
                them (RegistrationService.calculate_registration).
            returned_only: Retention's "Returning Campers by Gender", whose slices count the campers who returned: the
                list holds only them. Needs compare_year.
            as_of: Geographic's other season (``PLACE_BREAKDOWNS`` only): list who had a spot on this day, as that season's
                number counts them (RegistrationService's same-point read), not who has one now.
            picked_in: Geographic's other season: the season session_cm_id was picked in. The list then reads the sessions
                the pick compares with (``pick_in_season``), as that season's number does.

        Returns:
            List of DrilldownAttendee records matching the criteria.
        """
        # Default status filter
        if status_filter is None:
            status_filter = ["enrolled"]

        # Every pick has the camp -> teen transition (any summer program counts as a return), so the flag is never
        # inert. Mirrors RetentionService.calculate_retention.
        effective_pipeline = include_teen_pipeline

        # Fetch sessions first to find AG sessions with matching parent
        sessions = await self.repo.fetch_sessions(year, session_types)
        compared_ids = await self._compared_session_ids(year, session_cm_id, picked_in)
        if compared_ids is not None:
            session_cm_id = None  # the pick's id means nothing in this season
        ag_session_ids = find_ag_sessions_for_parent(sessions, session_cm_id)
        if all_parts and session_cm_id is not None:
            pick = SessionPick(year=year, cm_id=session_cm_id, lineages=await load_session_lineages(self.repo))
            all_sessions = await self.repo.fetch_sessions(year, None)
            ag_session_ids |= resolve_scope_ids(all_sessions, session_types, pick, duration, year=year)
        # The teen-window gate (decision 43): a list counts what its card counts. Registration,
        # Waitlist, Cancellations and Retention all gate SCIT/TLI to the summer window, so an
        # off-season teen session (a February trip, a fall CIT) never reaches a list either.
        cohort_session_ids = await self._cohort_session_ids(year, session_types)
        duration_ids = resolve_duration_sessions(sessions, duration) if duration else None
        if cohort_session_ids is None:
            scope_session_ids = duration_ids
        elif duration_ids is None:
            scope_session_ids = cohort_session_ids
        else:
            scope_session_ids = cohort_session_ids & duration_ids
        if compared_ids is not None:
            scope_session_ids = compared_ids if scope_session_ids is None else scope_session_ids & compared_ids

        # On every Retention list a picked session chooses last year's group as the page does: the pick is this
        # year's, found in the base year by its session lineage with its all-gender cabins (match_with_cabins, the
        # page's own resolver). Its id means nothing in the base year, so nothing below filters by it.
        retention_pick = (
            None if compare_year is None else await load_session_pick(self.repo, compare_year, session_cm_id)
        )
        if retention_pick is not None:
            picked = match_with_cabins(await self.repo.fetch_sessions(year, None), retention_pick, year)
            scope_session_ids = picked if scope_session_ids is None else scope_session_ids & picked
            session_cm_id, ag_session_ids = None, set()

        # Retention card breakdowns (top cards: all, returned, not_returned)
        if breakdown_type in RETENTION_CARD_BREAKDOWNS and compare_year is not None:
            return await self._handle_retention_card_breakdown(
                year=year,
                compare_year=compare_year,
                card_type=breakdown_type,
                sessions=sessions,
                session_types=session_types,
                status_filter=status_filter,
                scope_session_ids=scope_session_ids,
                effective_pipeline=effective_pipeline,
            )

        # retention_session needs special handling - different from other breakdowns
        if breakdown_type == "retention_session" and compare_year is not None:
            return await self._handle_retention_session_breakdown(
                year=year,
                compare_year=compare_year,
                target_session_cm_id=int(breakdown_value),
                sessions=sessions,
                session_types=session_types,
                status_filter=status_filter,
                effective_pipeline=effective_pipeline,
            )

        # Cancellation breakdown types need separate fetching logic
        if breakdown_type in CANCELLATION_BREAKDOWNS:
            return await self._handle_cancellation_breakdown(
                year=year,
                status_filter=status_filter,
                breakdown_type=breakdown_type,
                breakdown_value=breakdown_value,
                sessions=sessions,
                session_cm_id=session_cm_id,
                session_types=session_types,
                ag_session_ids=ag_session_ids,
                scope_session_ids=scope_session_ids,
            )

        # Availability chart waitlist drilldown
        if breakdown_type == "waitlist_session_gender":
            return await self._handle_waitlist_session_gender(
                year=year,
                breakdown_value=breakdown_value,
                sessions=sessions,
                session_types=session_types,
                scope_session_ids=scope_session_ids,
            )

        # Teen program (SCIT/TLI) availability waitlist drilldown. Teen rows
        # carry session_cm_id=0, so we resolve the teen *type* to its real,
        # window-gated session cm_ids here instead of matching a single id.
        if breakdown_type == "waitlist_teen_program":
            return await self._handle_waitlist_teen_program(
                year=year,
                breakdown_value=breakdown_value,
                session_types=session_types,
                scope_session_ids=scope_session_ids,
            )

        # Waitlist breakdown types need separate fetching logic
        if breakdown_type in WAITLIST_BREAKDOWNS:
            return await self._handle_waitlist_breakdown(
                year=year,
                breakdown_type=breakdown_type,
                breakdown_value=breakdown_value,
                sessions=sessions,
                session_cm_id=session_cm_id,
                session_types=session_types,
                ag_session_ids=ag_session_ids,
                scope_session_ids=scope_session_ids,
                cohort_session_ids=cohort_session_ids,
            )

        # Person-level breakdowns with waitlisted status need special handling
        # to show all waitlisted sessions and enrolled sessions (like waitlist_total does)
        if (
            breakdown_type in PERSON_LEVEL_BREAKDOWNS
            and breakdown_type not in WAITLIST_BREAKDOWNS
            and status_filter == ["waitlisted"]
        ):
            return await self._handle_waitlist_person_breakdown(
                year=year,
                breakdown_type=breakdown_type,
                breakdown_value=breakdown_value,
                sessions=sessions,
                session_cm_id=session_cm_id,
                session_types=session_types,
                ag_session_ids=ag_session_ids,
                scope_session_ids=scope_session_ids,
                cohort_session_ids=cohort_session_ids,
            )

        # The Cancellations page's grade bars and gender rings (they name all its statuses) count every part of a picked
        # program, as its cards do
        cancellations_list = set(status_filter) == set(CANCELLED_STATUSES)
        if cancellations_list:
            session_cm_id, ag_session_ids, scope_session_ids = await self._pick_by_lineage(
                year, session_cm_id, ag_session_ids, session_types or list(SUMMER_SESSION_TYPES), scope_session_ids
            )

        # Fetch data in parallel
        attendees, persons = await asyncio.gather(
            self.repo.fetch_attendees(year, status_filter)
            if as_of is None
            else fetch_enrolled_on(self.repo, year, as_of),
            self.repo.fetch_persons(year),
        )

        # Exclude aged-out persons when in retention context. effective_pipeline
        # mirrors the retention card: grade-11 is always tracked in a teen scope,
        # grade-10 is gated by the flag, and graduating grades (>=12) always drop.
        # The grade bar is the exception: Retention by Grade draws its grade 10 point with the box off too, so its
        # list holds those campers (the by-grade carve-out).
        if compare_year is not None:
            attendees = filter_aged_out_attendees(attendees, persons, effective_pipeline or breakdown_type == "grade")

        # Filter by session type and/or session_cm_id
        filtered_attendees = filter_attendees_by_session(
            attendees,
            session_types,
            session_cm_id,
            ag_session_ids,
            session_cm_ids=scope_session_ids,
        )

        # First Summer Year is read from history, so pre-compute it. Summers at Camp
        # needs nothing extra: it is the person's Years At Camp (decision 36).
        first_year_by_person: dict[int, int] = {}
        if breakdown_type == "first_summer_year":
            person_ids = {pid for a in filtered_attendees if (pid := getattr(a, "person_id", None)) is not None}
            if person_ids:
                enrollment_history = await self.repo.fetch_summer_enrollment_history(person_ids, year)
                history_years = {int(y) for r in enrollment_history if (y := getattr(r, "year", None))}
                summer_windows = await fetch_summer_windows(self.repo, history_years)
                first_year_by_person = compute_first_summer_years(
                    enrollment_history, person_ids, summer_windows=summer_windows
                )

        # Filter by breakdown criteria
        filtered_attendees = self._filter_by_breakdown(
            filtered_attendees,
            persons,
            sessions,
            breakdown_type,
            breakdown_value,
            first_year_by_person,
            season_year=year,
        )

        applied_days = (
            await self._applied_days(year, filtered_attendees, filtered_attendees) if cancellations_list else None
        )

        # Deduplicate for person-level breakdowns
        person_attendee_groups: dict[int, list[Any]] | None = None
        if breakdown_type in PERSON_LEVEL_BREAKDOWNS:
            groups: dict[int, list[Any]] = {}
            for a in filtered_attendees:
                pid = getattr(a, "person_id", None)
                if pid is not None:
                    groups.setdefault(int(pid), []).append(a)
            filtered_attendees = [g[0] for g in groups.values()]
            person_attendee_groups = groups

        # When compare_year is set, compute returned_person_ids and enrolled_attendee_groups
        returned_person_ids: set[int] | None = None
        enrolled_attendee_groups: dict[int, list[Any]] | None = None
        if compare_year is not None:
            compare_attendees = await self.repo.fetch_attendees(compare_year, ["enrolled"])
            # Window-gate the returned set to match the retention card (off-season
            # teen sessions don't count as a summer return). It takes no view, length or session scope.
            returned_person_ids = await self._gated_returned_person_ids(compare_attendees, compare_year)
            enrolled_attendee_groups = {}
            for a in compare_attendees:
                pid = getattr(a, "person_id", None)
                if pid is not None:
                    pid_int = int(pid)
                    if self._matches_session_types(a, session_types):
                        enrolled_attendee_groups.setdefault(pid_int, []).append(a)
            self._add_returned_elsewhere(enrolled_attendee_groups, compare_attendees, returned_person_ids)
            if returned_only:
                filtered_attendees = [a for a in filtered_attendees if a.person_id in returned_person_ids]

        # Build response
        return self._build_response(
            filtered_attendees,
            persons,
            sessions,
            person_attendee_groups,
            enrolled_attendee_groups=enrolled_attendee_groups,
            returned_person_ids=returned_person_ids,
            applied_days=applied_days,
        )

    async def _applied_days(self, year: int, records: list[Any], rows: list[Any]) -> AppliedDays:
        """The day the Cancellations page counts from, for every one of ``records`` whose camper is in ``rows``, so its
        lists show that day. A list with nobody on it reads nothing."""
        people = {row.person_id for row in rows}
        records = [record for record in records if record.person_id in people]
        if not records:
            return {}
        page = CancellationService(self.repo)
        return await page.applied_days(year, await page.fetch_anchor(year), records)

    async def _gated_returned_person_ids(
        self,
        compare_attendees: list[Any],
        compare_year: int,
    ) -> set[int]:
        """The "returned" person set, matching the retention card: in any summer program this year.

        The view, a session length and a picked session choose LAST year's group only (owner, 2026-12-22),
        so the compare side takes no scope. The summer-window gate on teen (scit/tli) sessions still
        applies (``resolve_cohort_session_ids(..., None)``): an off-season teen session (a Feb city trip)
        does not count as a return.
        """
        compare_sessions = await self.repo.fetch_sessions(compare_year, None)
        cohort_ids = resolve_cohort_session_ids(compare_sessions, None)
        returned: set[int] = set()
        for a in compare_attendees:
            pid = getattr(a, "person_id", None)
            if pid is None:
                continue
            session = get_session_from_expand(a)
            if not session:
                continue
            sid = getattr(session, "cm_id", None)
            if sid is not None and int(sid) in cohort_ids:
                returned.add(int(pid))
        return returned

    @staticmethod
    def _add_returned_elsewhere(
        enrolled_attendee_groups: dict[int, list[Any]], compare_attendees: list[Any], returned_person_ids: set[int]
    ) -> None:
        """A returned camper whose sessions are all outside the viewed types still shows where they went.

        The view picks last year's group only, so someone can have returned to another program (a Quest from
        At Camp). Without this their "enrolled in" list would be empty beside "returned".
        """
        for a in compare_attendees:
            pid = getattr(a, "person_id", None)
            if pid is not None and int(pid) in returned_person_ids and int(pid) not in enrolled_attendee_groups:
                enrolled_attendee_groups.setdefault(int(pid), []).append(a)

    def _matches_session_types(self, attendee: Any, session_types: list[str] | None) -> bool:
        """Check if an attendee's session matches the allowed session types.

        Args:
            attendee: Attendee record with expand.session.
            session_types: Allowed session types, or None to match all.

        Returns:
            True if session type matches or no filter is applied.
        """
        if not session_types:
            return True
        session = get_session_from_expand(attendee)
        if not session:
            return False
        return getattr(session, "session_type", None) in session_types

    def _filter_by_breakdown(
        self,
        attendees: list[Any],
        persons: dict[int, Any],
        sessions: dict[int, Any],
        breakdown_type: str,
        breakdown_value: str,
        first_year_by_person: dict[int, int] | None = None,
        season_year: int | None = None,
    ) -> list[Any]:
        """Filter attendees by the specific breakdown criteria.

        Args:
            attendees: List of attendee records.
            persons: Dictionary of persons by cm_id.
            sessions: Dictionary of sessions by cm_id.
            breakdown_type: Type of breakdown to filter by.
            breakdown_value: Value to match.
            first_year_by_person: Pre-computed first summer year by person_id
                (only populated for first_summer_year breakdown).
            season_year: The drilled season, which age_band reads ages in.

        Returns:
            Filtered list of attendees.
        """
        if first_year_by_person is None:
            first_year_by_person = {}
        filtered = []
        for a in attendees:
            person_id = getattr(a, "person_id", None)
            person = persons.get(person_id) if person_id else None

            session = get_session_from_expand(a)

            if breakdown_type == "gender":
                # A gender slice is a gender identity label (#2898), as every Analytics gender split counts it.
                if person and extract_gender_identity(person) == breakdown_value:
                    filtered.append(a)

            elif breakdown_type == "grade":
                if breakdown_value == "null":
                    # Special case for null/unknown grade
                    if person and getattr(person, "grade", None) is None:
                        filtered.append(a)
                else:
                    try:
                        grade_int = int(breakdown_value)
                        if person and getattr(person, "grade", None) == grade_int:
                            filtered.append(a)
                    except ValueError:
                        pass

            elif breakdown_type == "age_band":
                # The bar's own rule (season year minus birth year), so the list matches its count.
                if person and season_year is not None and extract_age_band(person, season_year) == breakdown_value:
                    filtered.append(a)

            elif breakdown_type == "session":
                attendee_session_cm_id = getattr(session, "cm_id", None) if session else None
                try:
                    target_session_id = int(breakdown_value)
                    # Also match AG sessions that have this as parent
                    ag_ids = find_ag_sessions_for_parent(sessions, target_session_id)
                    if attendee_session_cm_id == target_session_id or attendee_session_cm_id in ag_ids:
                        filtered.append(a)
                except ValueError:
                    # Try matching by session name
                    session_name = getattr(session, "name", "") if session else ""
                    if session_name == breakdown_value:
                        filtered.append(a)

            elif breakdown_type in self._place_extractors:
                # The charts' own reading: the tidied name, else the one the family typed. No name lists nobody.
                if person and breakdown_value and self._place_extractors[breakdown_type](person) == breakdown_value:
                    filtered.append(a)

            elif breakdown_type in ("years_at_camp", "summer_years"):
                # Summers at Camp is Years At Camp (decision 36). A missing value reads
                # 0, as the bars count it, so the 0 bar's list matches its count.
                try:
                    years_int = int(breakdown_value)
                    if person and extract_years_at_camp(person) == years_int:
                        filtered.append(a)
                except ValueError:
                    pass

            elif breakdown_type == "status":
                if getattr(a, "status", None) == breakdown_value:
                    filtered.append(a)

            elif breakdown_type == "returning_status":
                if person:
                    # Enrolled rows use the card's rule (is_returning_camper, != 1). Waitlisted,
                    # cancelled and other non-enrolled rows keep "returning" = years_at_camp > 1,
                    # the same as their R badge (decision 35, ruled 2026-10-14). "new" is
                    # years_at_camp == 1 for every status.
                    years = getattr(person, "years_at_camp", None)
                    enrolled_row = getattr(a, "status", "enrolled") == "enrolled"
                    if breakdown_value == "new":
                        if is_new_camper(years):
                            filtered.append(a)
                    elif breakdown_value == "returning":
                        if is_returning_camper(years) if enrolled_row else (years is not None and years > 1):
                            filtered.append(a)

            elif breakdown_type == "session_length":
                if session:
                    own = sessions.get(int(getattr(session, "cm_id", None) or 0), session)
                    if session_length(own, sessions) == breakdown_value:
                        filtered.append(a)

            elif breakdown_type == "first_summer_year":
                pid = int(person_id) if person_id is not None else None
                if pid is not None:
                    first_year = first_year_by_person.get(pid)
                    if first_year is not None and str(first_year) == breakdown_value:
                        filtered.append(a)

        return filtered

    async def _handle_retention_session_breakdown(
        self,
        year: int,
        compare_year: int,
        target_session_cm_id: int,
        sessions: dict[int, Any],
        session_types: list[str] | None,
        status_filter: list[str],
        effective_pipeline: bool = False,
    ) -> list[DrilldownAttendee]:
        """The campers a "Retention by <this year> Session" bar counts as returned, by the bar's own rule
        (``RetentionService._build_compare_year_session_breakdown``): in the clicked session or one of its all-gender
        cabins this year, and in ANY summer program last year, aged-out campers left out. The view, length and session
        picked choose which bars show, never whom a bar counts, so they don't narrow this list.

        Args:
            year: Base year (the year whose attendees we return).
            compare_year: Compare year (where we look for returnees).
            target_session_cm_id: The clicked bar's compare year session cm_id.
            sessions: Base year sessions dict.
            session_types: The view: which of a camper's sessions the two session columns show.
            status_filter: Status filter for attendees.
            effective_pipeline: include_teen_pipeline; credits
                the grade-10 -> teen bridge (mirrors the retention card).

        Returns:
            List of DrilldownAttendee records from the base year.
        """
        base_attendees, compare_attendees, persons, base_sessions, compare_sessions = await asyncio.gather(
            self.repo.fetch_attendees(year, status_filter),
            self.repo.fetch_attendees(compare_year, ["enrolled"]),
            self.repo.fetch_persons(year),
            self.repo.fetch_sessions(year, None),
            self.repo.fetch_sessions(compare_year, session_types),
        )

        base_attendees = filter_aged_out_attendees(base_attendees, persons, effective_pipeline)
        base_attendees = filter_attendees_by_session(
            base_attendees, None, session_cm_ids=resolve_cohort_session_ids(base_sessions, None)
        )

        # Window-gate the returned set to match the retention card (off-season teen sessions don't count as a
        # summer return). The clicked session is the list's own criterion and is not gated: it has a bar.
        returned_person_ids = await self._gated_returned_person_ids(compare_attendees, compare_year)
        on_bar_ids = {target_session_cm_id} | find_ag_sessions_for_parent(compare_sessions, target_session_cm_id)
        on_bar: set[int] = set()
        enrolled_attendee_groups: dict[int, list[Any]] = {}
        for a in compare_attendees:
            pid = getattr(a, "person_id", None)
            if pid is None:
                continue
            if self._matches_session_types(a, session_types):
                enrolled_attendee_groups.setdefault(int(pid), []).append(a)
            if getattr(get_session_from_expand(a), "cm_id", None) in on_bar_ids:
                on_bar.add(int(pid))
        self._add_returned_elsewhere(enrolled_attendee_groups, compare_attendees, returned_person_ids)

        # Last year's sessions of the picked view; someone who was only in another program shows those instead, so
        # nobody on the list reads as coming from nowhere
        everywhere: dict[int, list[Any]] = {}
        in_view: dict[int, list[Any]] = {}
        for a in base_attendees:
            pid = getattr(a, "person_id", None)
            if pid is not None and int(pid) in on_bar:
                everywhere.setdefault(int(pid), []).append(a)
                if self._matches_session_types(a, session_types):
                    in_view.setdefault(int(pid), []).append(a)
        person_attendee_groups = everywhere | in_view

        return self._build_response(
            [records[0] for records in person_attendee_groups.values()],
            persons,
            sessions,
            person_attendee_groups,
            enrolled_attendee_groups=enrolled_attendee_groups,
            returned_person_ids=returned_person_ids,
        )

    async def _handle_retention_card_breakdown(
        self,
        year: int,
        compare_year: int,
        card_type: str,
        sessions: dict[int, Any],
        session_types: list[str] | None,
        status_filter: list[str],
        scope_session_ids: set[int] | None = None,
        effective_pipeline: bool = False,
    ) -> list[DrilldownAttendee]:
        """Handle retention top-card drilldowns (all, returned, not_returned).

        Args:
            year: Base year.
            compare_year: Compare year.
            card_type: One of retention_all, retention_returned, retention_not_returned.
            sessions: Base year sessions dict.
            session_types: Session type filter.
            status_filter: Status filter for attendees.
            scope_session_ids: The list's session scope: summer-window-gated (``_cohort_session_ids``), narrowed by duration when given.
            effective_pipeline: include_teen_pipeline; credits
                the grade-10 -> teen bridge (mirrors the retention card).

        Returns:
            List of DrilldownAttendee records from the base year.
        """
        base_attendees, compare_attendees, persons = await asyncio.gather(
            self.repo.fetch_attendees(year, status_filter),
            self.repo.fetch_attendees(compare_year, ["enrolled"]),
            self.repo.fetch_persons(year),
        )

        # Exclude aged-out persons from retention drilldowns. effective_pipeline
        # mirrors the retention card so the lists reconcile with its numbers.
        base_attendees = filter_aged_out_attendees(base_attendees, persons, effective_pipeline)

        # Scope the base year's attendees: the teen-window gate, and duration when given
        base_attendees = filter_attendees_by_session(base_attendees, session_types, session_cm_ids=scope_session_ids)

        # Build returned_person_ids (window-gated to match the retention card so
        # off-season teen sessions don't count as a summer return; a length narrows the
        # base only, so any length this year counts) and enrolled_attendee_groups from compare year.
        returned_person_ids = await self._gated_returned_person_ids(compare_attendees, compare_year)
        enrolled_attendee_groups: dict[int, list[Any]] = {}
        for a in compare_attendees:
            pid = getattr(a, "person_id", None)
            if pid is not None:
                pid_int = int(pid)
                if self._matches_session_types(a, session_types):
                    enrolled_attendee_groups.setdefault(pid_int, []).append(a)

        self._add_returned_elsewhere(enrolled_attendee_groups, compare_attendees, returned_person_ids)

        # Deduplicate base year by person, build groups for sessions list
        seen_persons: set[int] = set()
        filtered: list[Any] = []
        person_attendee_groups: dict[int, list[Any]] = {}
        for a in base_attendees:
            pid = getattr(a, "person_id", None)
            if pid is None:
                continue
            pid_int = int(pid)
            if self._matches_session_types(a, session_types):
                person_attendee_groups.setdefault(pid_int, []).append(a)

            if pid_int in seen_persons:
                continue
            seen_persons.add(pid_int)

            # Filter based on card type
            if card_type == "retention_all":
                filtered.append(a)
            elif card_type == "retention_returned":
                if pid_int in returned_person_ids:
                    filtered.append(a)
            elif card_type == "retention_not_returned":
                if pid_int not in returned_person_ids:
                    filtered.append(a)

        return self._build_response(
            filtered,
            persons,
            sessions,
            person_attendee_groups,
            enrolled_attendee_groups=enrolled_attendee_groups,
            returned_person_ids=returned_person_ids,
        )

    def _build_response(
        self,
        attendees: list[Any],
        persons: dict[int, Any],
        _sessions: dict[int, Any],
        person_attendee_groups: dict[int, list[Any]] | None = None,
        enrolled_attendee_groups: dict[int, list[Any]] | None = None,
        returned_person_ids: set[int] | None = None,
        applied_days: AppliedDays | None = None,
    ) -> list[DrilldownAttendee]:
        """Build the response list from filtered attendees.

        Args:
            attendees: Filtered list of attendee records.
            persons: Dictionary of persons by cm_id.
            _sessions: Dictionary of sessions by cm_id.
            person_attendee_groups: If provided, maps person_id to all their
                attendee records (for building multi-session lists).
            enrolled_attendee_groups: If provided, maps person_id to their
                enrolled attendee records (for populating enrolled_sessions).
            returned_person_ids: If provided, determines is_returning based on
                membership in this set. Otherwise enrolled rows use
                is_returning_camper and non-enrolled rows use years_at_camp > 1.
            applied_days: If provided (the Cancellations lists), each row's Registered day
                comes from it instead of CampMinder's own date.

        Returns:
            List of DrilldownAttendee records.
        """
        result = []
        for a in attendees:
            person_id_raw = getattr(a, "person_id", None)
            if person_id_raw is None:
                continue
            person_id = int(person_id_raw)
            person = persons.get(person_id)
            if not person:
                continue

            session = get_session_from_expand(a)
            if not session:
                continue

            session_cm_id = int(getattr(session, "cm_id", 0))
            session_name = str(getattr(session, "name", "Unknown"))

            years_at_camp = getattr(person, "years_at_camp", None)
            if returned_person_ids is not None:
                is_returning = person_id in returned_person_ids
            elif getattr(a, "status", "enrolled") == "enrolled":
                # The Registration card's rule, so the R badge matches the card.
                is_returning = is_returning_camper(years_at_camp)
            else:
                # Non-enrolled rows keep > 1 (decision 35, ruled 2026-10-14): many carry
                # 0 years, and those are not "returning".
                is_returning = years_at_camp is not None and years_at_camp > 1

            # City/state for display -- normalized_city, when present, IS the
            # whole label, so it is split into city + state rather than having
            # address_state appended a second time (kindred#2755, kindred#2753).
            city, state = person_city_state_for_display(person)

            # Build sessions list from all attendee records for this person
            sessions_list: list[DrilldownSession] = []
            if person_attendee_groups and person_id in person_attendee_groups:
                for group_a in person_attendee_groups[person_id]:
                    g_session = get_session_from_expand(group_a)
                    if g_session:
                        sessions_list.append(_session_entry(group_a, g_session, applied_days))
            else:
                sessions_list = [_session_entry(a, session, applied_days)]

            # Build enrolled_sessions list from enrolled attendee records
            enrolled_sessions_list: list[DrilldownSession] = []
            if enrolled_attendee_groups and person_id in enrolled_attendee_groups:
                for enrolled_a in enrolled_attendee_groups[person_id]:
                    e_session = get_session_from_expand(enrolled_a)
                    if e_session:
                        enrolled_sessions_list.append(_session_ref(e_session))

            result.append(
                DrilldownAttendee(
                    person_id=person_id,
                    first_name=getattr(person, "first_name", ""),
                    last_name=getattr(person, "last_name", ""),
                    preferred_name=getattr(person, "preferred_name", None),
                    grade=getattr(person, "grade", None),
                    gender=getattr(person, "gender", None),
                    school=extract_school(person) or None,
                    city=city,
                    state=state,
                    years_at_camp=years_at_camp,
                    enrollment_date=_get_str_attr(a, "enrollment_date"),
                    effective_date=_registered(a, applied_days),
                    session_name=session_name,
                    session_type=str(getattr(session, "session_type", "")),
                    session_cm_id=session_cm_id,
                    status=getattr(a, "status", "enrolled"),
                    is_returning=is_returning,
                    sessions=sessions_list,
                    enrolled_sessions=enrolled_sessions_list,
                )
            )

        return result

    async def _handle_waitlist_breakdown(
        self,
        year: int,
        breakdown_type: str,
        breakdown_value: str,
        sessions: dict[int, Any],
        session_cm_id: int | None,
        session_types: list[str] | None,
        ag_session_ids: set[int],
        scope_session_ids: set[int] | None = None,
        cohort_session_ids: set[int] | None = None,
    ) -> list[DrilldownAttendee]:
        """Handle waitlist-specific breakdown types.

        These need separate fetching logic since they cross-reference
        waitlisted vs enrolled attendees or query status history.

        Args:
            year: The year to get attendees for.
            breakdown_type: One of waitlist_no_enrollment, waitlist_has_enrollment,
                waitlist_accepted, waitlist_declined, waitlist_total.
            breakdown_value: The breakdown value (used for session filtering in waitlist_total).
            sessions: Dictionary of sessions by cm_id.
            session_cm_id: Optional session filter.
            session_types: Optional session type filter.
            ag_session_ids: AG sessions for the filtered parent session.
            scope_session_ids: The list's session scope: summer-window-gated (``_cohort_session_ids``), narrowed by duration when given.

        Returns:
            List of DrilldownAttendee records.
        """
        persons = await self.repo.fetch_persons(year)

        if breakdown_type in ("waitlist_no_enrollment", "waitlist_has_enrollment", "waitlist_total"):
            return await self._handle_waitlist_enrollment_breakdown(
                year=year,
                breakdown_type=breakdown_type,
                breakdown_value=breakdown_value,
                sessions=sessions,
                persons=persons,
                session_cm_id=session_cm_id,
                session_types=session_types,
                ag_session_ids=ag_session_ids,
                scope_session_ids=scope_session_ids,
                cohort_session_ids=cohort_session_ids,
            )

        # UC3: accepted (waitlisted -> enrolled)
        # UC4: declined (waitlisted -> cancelled/withdrawn/dismissed)
        if breakdown_type == "waitlist_accepted":
            new_statuses = ["enrolled"]
        else:
            new_statuses = list(DECLINED_STATUSES)

        all_relevant_statuses = [*list(DECLINED_STATUSES), "enrolled", "waitlisted"]

        history, enrolled_attendees, all_attendees = await asyncio.gather(
            self.repo.fetch_status_history(year, old_status="waitlisted", new_statuses=new_statuses),
            self.repo.fetch_attendees(year, ["enrolled"]),
            self.repo.fetch_attendees(year, all_relevant_statuses),
        )

        # Build person_id -> earliest enrollment_date and effective_date lookups
        enrollment_date_lookup: dict[int, str] = {}
        effective_date_lookup: dict[int, str] = {}
        for att in all_attendees:
            pid = getattr(att, "person_id", None)
            if pid is None:
                continue
            pid_int = int(pid)
            edate = _get_str_attr(att, "enrollment_date")
            if edate:
                if pid_int not in enrollment_date_lookup or edate < enrollment_date_lookup[pid_int]:
                    enrollment_date_lookup[pid_int] = edate
            eff_date = _get_str_attr(att, "effective_date")
            if eff_date:
                if pid_int not in effective_date_lookup or eff_date < effective_date_lookup[pid_int]:
                    effective_date_lookup[pid_int] = eff_date

        # Build enrolled groups for enrolled_sessions population
        enrolled_attendee_groups = _group_enrolled_by_person(enrolled_attendees, ENROLLED_ELSEWHERE_TYPES)

        # Deduplicate by person, build DrilldownAttendee from history + persons
        seen_persons: set[int] = set()
        result: list[DrilldownAttendee] = []
        for record in history:
            pid = int(getattr(record, "person_id", 0))
            if not pid or pid in seen_persons:
                continue

            person = persons.get(pid)
            if not person:
                continue

            # Apply session filter
            session_info = get_session_from_expand(record)
            if session_info:
                record_sid = int(getattr(session_info, "cm_id", 0))
                if session_cm_id is not None and record_sid != session_cm_id and record_sid not in ag_session_ids:
                    continue
                if scope_session_ids is not None and record_sid not in scope_session_ids:
                    continue

            seen_persons.add(pid)

            session_name = getattr(session_info, "name", "Unknown") if session_info else "Unknown"
            session_cmid = int(getattr(session_info, "cm_id", 0)) if session_info else 0

            years_at_camp = getattr(person, "years_at_camp", None)
            is_returning = years_at_camp is not None and years_at_camp > 1
            city, state = person_city_state_for_display(person)

            # Build enrolled_sessions for this person
            enrolled_sessions_list: list[DrilldownSession] = []
            for enrolled_a in enrolled_attendee_groups.get(pid, []):
                e_session = get_session_from_expand(enrolled_a)
                if e_session:
                    enrolled_sessions_list.append(_session_ref(e_session))

            result.append(
                DrilldownAttendee(
                    person_id=pid,
                    first_name=getattr(person, "first_name", ""),
                    last_name=getattr(person, "last_name", ""),
                    preferred_name=getattr(person, "preferred_name", None),
                    grade=getattr(person, "grade", None),
                    gender=getattr(person, "gender", None),
                    school=extract_school(person) or None,
                    city=city,
                    state=state,
                    years_at_camp=years_at_camp,
                    enrollment_date=enrollment_date_lookup.get(pid),
                    effective_date=effective_date_lookup.get(pid),
                    session_name=session_name,
                    session_type=str(getattr(session_info, "session_type", "")),
                    session_cm_id=session_cmid,
                    status=getattr(record, "new_status", "unknown"),
                    is_returning=is_returning,
                    sessions=[_session_ref(session_info)],
                    enrolled_sessions=enrolled_sessions_list,
                )
            )

        return result

    async def _handle_waitlist_enrollment_breakdown(
        self,
        year: int,
        breakdown_type: str,
        breakdown_value: str,
        sessions: dict[int, Any],
        persons: dict[int, Any],
        session_cm_id: int | None,
        session_types: list[str] | None,
        ag_session_ids: set[int],
        scope_session_ids: set[int] | None = None,
        cohort_session_ids: set[int] | None = None,
    ) -> list[DrilldownAttendee]:
        """Handle waitlist_no_enrollment, waitlist_has_enrollment, and waitlist_total breakdowns.

        Fetches waitlisted + enrolled attendees and partitions by enrollment status.
        For waitlist_total, returns all waitlisted (UC1 + UC2 combined).
        """
        effective_types = session_types or list(SUMMER_SESSION_TYPES)

        waitlisted_attendees, enrolled_attendees = await asyncio.gather(
            self.repo.fetch_attendees(year, ["waitlisted"]),
            self.repo.fetch_attendees(year, ["enrolled"]),
        )

        # For waitlist_total with a numeric session filter, override session_cm_id
        effective_session_cm_id = session_cm_id
        if breakdown_type == "waitlist_total" and breakdown_value != "all":
            try:
                effective_session_cm_id = int(breakdown_value)
            except ValueError:
                pass
            else:
                ag_session_ids = await self._row_session_ids(year, sessions, effective_session_cm_id, scope_session_ids)

        # Build waitlisted groups by person, then filter to summer/requested session types.
        # The "Waitlisted For" column shows all matching sessions a person is waitlisted for,
        # not just the one clicked in the drilldown, but limited to the active session types.
        all_waitlisted_groups: dict[int, list[Any]] = {}
        for att in waitlisted_attendees:
            pid = int(getattr(att, "person_id", 0))
            if pid:
                all_waitlisted_groups.setdefault(pid, []).append(att)

        valid_sessions = await self.repo.fetch_sessions(year, effective_types)
        valid_session_ids = set(valid_sessions.keys())
        if cohort_session_ids is not None:
            # The teen-window gate reaches the Waitlisted For cell too (and so the Enrollments rows).
            valid_session_ids &= cohort_session_ids
        for pid in all_waitlisted_groups:
            all_waitlisted_groups[pid] = [
                att
                for att in all_waitlisted_groups[pid]
                if int(getattr(get_session_from_expand(att), "cm_id", 0)) in valid_session_ids
            ]

        # Filter waitlisted by session (controls which persons appear in results)
        waitlisted_attendees = filter_attendees_by_session(
            waitlisted_attendees,
            session_types,
            effective_session_cm_id,
            ag_session_ids,
            session_cm_ids=scope_session_ids,
        )

        # Build enrolled person groups: person_id -> list of enrolled attendee records
        enrolled_attendee_groups = _group_enrolled_by_person(enrolled_attendees, ENROLLED_ELSEWHERE_TYPES)
        enrolled_person_ids = set(enrolled_attendee_groups.keys())

        # Partition and deduplicate by person
        seen_persons: set[int] = set()
        matching_attendees: list[Any] = []
        for att in waitlisted_attendees:
            pid = int(getattr(att, "person_id", 0))
            if not pid or pid in seen_persons:
                continue
            seen_persons.add(pid)

            is_enrolled = pid in enrolled_person_ids
            if breakdown_type == "waitlist_total":
                # Return all waitlisted (UC1 + UC2)
                matching_attendees.append(att)
            elif (breakdown_type == "waitlist_no_enrollment" and not is_enrolled) or (
                breakdown_type == "waitlist_has_enrollment" and is_enrolled
            ):
                matching_attendees.append(att)

        return self._build_response(
            matching_attendees,
            persons,
            sessions,
            person_attendee_groups=all_waitlisted_groups,
            enrolled_attendee_groups=enrolled_attendee_groups,
        )

    async def _handle_waitlist_session_gender(
        self,
        year: int,
        breakdown_value: str,
        sessions: dict[int, Any],
        session_types: list[str] | None,
        scope_session_ids: set[int] | None,
    ) -> list[DrilldownAttendee]:
        """Handle waitlist drilldown filtered by session + gender + optional grade.

        breakdown_value format: "session_cm_id:gender[:grade]"
        Examples: "1001:F", "2001:", "1001:F:6"
        """
        # Parse "session_cm_id:gender[:grade]" format
        parts = breakdown_value.split(":")
        try:
            target_session = int(parts[0])
        except ValueError, IndexError:
            return []
        target_gender = parts[1] if len(parts) > 1 and parts[1] else None
        target_grade = int(parts[2]) if len(parts) > 2 and parts[2] else None

        return await self._collect_waitlisted_drilldown(
            year=year,
            match_cm_ids={target_session},
            target_gender=target_gender,
            target_grade=target_grade,
            session_types=session_types,
        )

    async def _handle_waitlist_teen_program(
        self,
        year: int,
        breakdown_value: str,
        session_types: list[str] | None,
        scope_session_ids: set[int] | None,
    ) -> list[DrilldownAttendee]:
        """Handle SCIT/TLI availability waitlist drilldown.

        Teen availability rows are aggregated under session_cm_id=0, so the
        clicked identity is the teen *type* (scit/tli), not a session id.
        Resolve it to the real, window-gated teen session cm_ids (matching how
        the availability row was built) before collecting waitlisted attendees.

        breakdown_value format: "<teen_type>[:grade]"  (e.g. "scit", "tli:12")
        """
        parts = breakdown_value.split(":")
        teen_type = parts[0] if parts else ""
        if teen_type not in SUMMER_TEEN_TYPES:
            return []
        target_grade = int(parts[1]) if len(parts) > 1 and parts[1] else None

        # Read from all of the year's sessions: the camp ones define the summer, and the Teens view asks for none
        match_cm_ids = resolve_cohort_session_ids(await self.repo.fetch_sessions(year, None), [teen_type])
        if not match_cm_ids:
            return []

        # Teen sessions may not be in session_types; ensure they're treated as
        # valid lookup targets so the "Waitlisted For" column shows them.
        return await self._collect_waitlisted_drilldown(
            year=year,
            match_cm_ids=match_cm_ids,
            target_gender=None,
            target_grade=target_grade,
            session_types=session_types,
            extra_lookup_cm_ids=match_cm_ids,
        )

    async def _collect_waitlisted_drilldown(
        self,
        year: int,
        match_cm_ids: set[int],
        target_gender: str | None,
        target_grade: int | None,
        session_types: list[str] | None,
        extra_lookup_cm_ids: set[int] | None = None,
    ) -> list[DrilldownAttendee]:
        """Collect waitlisted attendees for a set of session cm_ids.

        Shared by the single-session (waitlist_session_gender) and teen-program
        (waitlist_teen_program) drilldowns. An attendee matches when its session
        cm_id is in match_cm_ids and it passes the optional gender/grade filters.
        """
        # Fetch waitlisted and enrolled attendees in parallel
        waitlisted_attendees, enrolled_attendees = await asyncio.gather(
            self.repo.fetch_attendees_with_persons(year, status_filter=["waitlisted"]),
            self.repo.fetch_attendees_with_persons(year, status_filter=["enrolled"]),
        )

        # Build set of valid session cm_ids for filtering
        effective_types = session_types or list(SUMMER_SESSION_TYPES)
        summer_sessions = await self.repo.fetch_sessions(year, effective_types)
        summer_session_ids = set(summer_sessions.keys())
        if extra_lookup_cm_ids:
            summer_session_ids |= extra_lookup_cm_ids

        # Enrolled In looks past the picked view, as on every other waitlist list; Waitlisted For stays within it
        enrolled_by_person: dict[int, list[DrilldownSession]] = {}
        for att in enrolled_attendees:
            person = get_person_from_expand(att)
            session = get_session_from_expand(att)
            if not person or not session:
                continue
            if getattr(session, "session_type", None) not in ENROLLED_ELSEWHERE_TYPES:
                continue
            scmid = int(getattr(session, "cm_id", 0))
            pid = int(getattr(person, "cm_id", 0))
            if pid not in enrolled_by_person:
                enrolled_by_person[pid] = []
            enrolled_by_person[pid].append(_session_ref(session))

        # Build waitlisted sessions lookup: person_id -> summer sessions they're waitlisted for
        waitlisted_by_person: dict[int, list[DrilldownSession]] = {}
        for att in waitlisted_attendees:
            person = get_person_from_expand(att)
            session = get_session_from_expand(att)
            if not person or not session:
                continue
            scmid = int(getattr(session, "cm_id", 0))
            if scmid not in summer_session_ids:
                continue
            pid = int(getattr(person, "cm_id", 0))
            waitlisted_by_person.setdefault(pid, []).append(_session_entry(att, session))

        # Filter waitlisted attendees for target session/gender/grade
        results = []
        seen_persons: set[int] = set()
        for att in waitlisted_attendees:
            person = get_person_from_expand(att)
            session = get_session_from_expand(att)
            if not person or not session:
                continue

            session_cm_id = int(getattr(session, "cm_id", 0))
            if session_cm_id not in match_cm_ids:
                continue

            gender = getattr(person, "gender", "")
            if target_gender and gender != target_gender:
                continue

            if target_grade is not None and getattr(person, "grade", None) != target_grade:
                continue

            pid = int(getattr(person, "cm_id", 0))
            if pid in seen_persons:
                continue
            seen_persons.add(pid)

            years_at_camp = getattr(person, "years_at_camp", None)
            # City/state for display -- normalized_city, when present, IS the
            # whole label, so it is split into city + state rather than having
            # address_state appended a second time (kindred#2755, kindred#2753).
            city, state = person_city_state_for_display(person)

            results.append(
                DrilldownAttendee(
                    person_id=pid,
                    first_name=str(getattr(person, "first_name", "")),
                    last_name=str(getattr(person, "last_name", "")),
                    preferred_name=_get_str_attr(person, "preferred_name"),
                    grade=getattr(person, "grade", None),
                    gender=gender,
                    school=extract_school(person) or None,
                    city=city,
                    state=state,
                    years_at_camp=years_at_camp,
                    session_cm_id=session_cm_id,
                    session_name=str(getattr(session, "name", "Unknown")),
                    session_type=str(getattr(session, "session_type", "")),
                    status="waitlisted",
                    is_returning=bool(years_at_camp and years_at_camp > 1),
                    effective_date=_get_str_attr(att, "effective_date"),
                    enrollment_date=_get_str_attr(att, "enrollment_date"),
                    sessions=waitlisted_by_person.get(pid, []),
                    enrolled_sessions=enrolled_by_person.get(pid, []),
                )
            )

        # Sort by waitlist position: effective_date ASC, enrollment_date ASC
        results.sort(key=lambda a: (a.effective_date or "", a.enrollment_date or ""))
        return results

    async def _handle_waitlist_person_breakdown(
        self,
        year: int,
        breakdown_type: str,
        breakdown_value: str,
        sessions: dict[int, Any],
        session_cm_id: int | None,
        session_types: list[str] | None,
        ag_session_ids: set[int],
        scope_session_ids: set[int] | None = None,
        cohort_session_ids: set[int] | None = None,
    ) -> list[DrilldownAttendee]:
        """Handle person-level breakdowns (grade, gender, etc.) with waitlisted status.

        The generic path only fetches waitlisted attendees and builds
        person_attendee_groups from the session-filtered set, so "Waitlisted For"
        only shows the filtered session and "Enrolled In" is always empty.

        This method mirrors _handle_waitlist_enrollment_breakdown: it builds
        all_waitlisted_groups BEFORE session filtering and also fetches enrolled
        attendees for the enrolled_sessions column.
        """
        effective_types = session_types or list(SUMMER_SESSION_TYPES)

        waitlisted_attendees, enrolled_attendees, persons = await asyncio.gather(
            self.repo.fetch_attendees(year, ["waitlisted"]),
            self.repo.fetch_attendees(year, ["enrolled"]),
            self.repo.fetch_persons(year),
        )

        # Build waitlisted groups by person, then filter to summer/requested session types.
        # The "Waitlisted For" column shows all matching sessions a person is waitlisted for,
        # not just the one clicked, but limited to the active session types.
        all_waitlisted_groups: dict[int, list[Any]] = {}
        for att in waitlisted_attendees:
            pid = int(getattr(att, "person_id", 0))
            if pid:
                all_waitlisted_groups.setdefault(pid, []).append(att)

        valid_sessions = await self.repo.fetch_sessions(year, effective_types)
        valid_session_ids = set(valid_sessions.keys())
        if cohort_session_ids is not None:
            # The teen-window gate reaches the Waitlisted For cell too (and so the Enrollments rows).
            valid_session_ids &= cohort_session_ids
        for pid in all_waitlisted_groups:
            all_waitlisted_groups[pid] = [
                att
                for att in all_waitlisted_groups[pid]
                if int(getattr(get_session_from_expand(att), "cm_id", 0)) in valid_session_ids
            ]

        # Filter waitlisted by session (controls which persons appear)
        filtered_waitlisted = filter_attendees_by_session(
            waitlisted_attendees,
            session_types,
            session_cm_id,
            ag_session_ids,
            session_cm_ids=scope_session_ids,
        )

        # Filter by breakdown criteria (grade, gender, etc.)
        filtered_waitlisted = self._filter_by_breakdown(
            filtered_waitlisted, persons, sessions, breakdown_type, breakdown_value, season_year=year
        )

        # Deduplicate by person
        seen_persons: set[int] = set()
        deduped: list[Any] = []
        for att in filtered_waitlisted:
            pid = int(getattr(att, "person_id", 0))
            if pid and pid not in seen_persons:
                seen_persons.add(pid)
                deduped.append(att)

        # Build enrolled groups from enrolled attendees
        enrolled_attendee_groups = _group_enrolled_by_person(enrolled_attendees, ENROLLED_ELSEWHERE_TYPES)

        return self._build_response(
            deduped,
            persons,
            sessions,
            person_attendee_groups=all_waitlisted_groups,
            enrolled_attendee_groups=enrolled_attendee_groups,
        )

    async def _pick_by_lineage(
        self,
        year: int,
        session_cm_id: int | None,
        ag_session_ids: set[int],
        effective_types: list[str],
        scope_session_ids: set[int] | None,
    ) -> tuple[int | None, set[int], set[int] | None]:
        """A picked session read as the cards read it: by lineage, so every part of its program and each one's AG cabins.

        Returns the (session, AG sessions, scope) a list filters by; with nothing picked they come back as given.
        """
        if session_cm_id is None:
            return session_cm_id, ag_session_ids, scope_session_ids
        pick = SessionPick(year=year, cm_id=session_cm_id, lineages=await load_session_lineages(self.repo))
        picked_ids = resolve_scope_ids(await self.repo.fetch_sessions(year, None), effective_types, pick, year=year)
        return None, set(), picked_ids if scope_session_ids is None else scope_session_ids & picked_ids

    async def _handle_cancellation_breakdown(
        self,
        year: int,
        status_filter: list[str] | None,
        breakdown_type: str,
        breakdown_value: str,
        sessions: dict[int, Any],
        session_cm_id: int | None,
        session_types: list[str] | None,
        ag_session_ids: set[int],
        scope_session_ids: set[int] | None = None,
    ) -> list[DrilldownAttendee]:
        """Handle cancellation-specific breakdown types.

        Fetches cancelled attendees and cross-references with status history
        and enrolled attendees to partition by cancellation category.
        """
        effective_types = session_types or list(SUMMER_SESSION_TYPES)

        # Re-enrolled is a special case: these are currently enrolled campers
        # who have a cancelled->enrolled status history transition
        if breakdown_type == "cancellation_re_enrolled":
            session_cm_id, ag_session_ids, scope_session_ids = await self._pick_by_lineage(
                year, session_cm_id, ag_session_ids, effective_types, scope_session_ids
            )
            return await self._handle_cancellation_re_enrolled(
                year=year,
                sessions=sessions,
                session_cm_id=session_cm_id,
                session_types=session_types,
                ag_session_ids=ag_session_ids,
                effective_types=effective_types,
                scope_session_ids=scope_session_ids,
            )

        # The Overview's Total Cancelled card counts status "cancelled" only and the Cancellations
        # page counts withdrawn and dismissed too; a status filter naming cancelled statuses
        # narrows the list to its card's (the page names all three, and a filter naming none of
        # them, or no filter, keeps all three). It can only narrow, never widen past these three.
        cancelled_statuses = [s for s in CANCELLED_STATUSES if s in (status_filter or [])] or CANCELLED_STATUSES
        cancelled_attendees, enrolled_attendees, persons = await asyncio.gather(
            self.repo.fetch_attendees(year, cancelled_statuses),
            self.repo.fetch_attendees(year, ["enrolled"]),
            self.repo.fetch_persons(year),
        )

        # The Cancellations page's own scope for a picked session: its cards resolve it by lineage, so a pick of one
        # part of a program counts every part (and each one's AG cabins), and the list reads the same sessions.
        # Overview's card (the narrowed filter above) asks for every part with all_parts, so its list widens above.
        if set(cancelled_statuses) == set(CANCELLED_STATUSES):
            session_cm_id, ag_session_ids, scope_session_ids = await self._pick_by_lineage(
                year, session_cm_id, ag_session_ids, effective_types, scope_session_ids
            )

        # A by-session bar opens cancellation_total with its session as the value (as waitlist_total does)
        moved_within_row: set[int] = set()
        if breakdown_type == "cancellation_total" and breakdown_value != "all":
            try:
                session_cm_id = int(breakdown_value)
            except ValueError:
                pass
            else:
                ag_session_ids = await self._row_session_ids(year, sessions, session_cm_id, scope_session_ids)
                # The bar counts only people who left the row: one still enrolled on any of its sessions moved within
                # the program, which is no cancellation there (#3550), so the list leaves them out too.
                row_ids = {session_cm_id} | ag_session_ids
                for att in enrolled_attendees:
                    session = get_session_from_expand(att)
                    if session is not None and int(getattr(session, "cm_id", 0)) in row_ids:
                        moved_within_row.add(int(getattr(att, "person_id", 0)))

        # Filter cancelled by session
        cancelled_attendees = filter_attendees_by_session(
            cancelled_attendees,
            session_types,
            session_cm_id,
            ag_session_ids,
            session_cm_ids=scope_session_ids,
        )

        # Build enrolled person set
        enrolled_attendee_groups = _group_enrolled_by_person(enrolled_attendees, ENROLLED_ELSEWHERE_TYPES)
        enrolled_person_ids = set(enrolled_attendee_groups.keys())

        # Who had this card's status before cancelling, read as the card reads it: any change to a cancelled status
        # on a session the list covers. "Other" is every status that is not one of the three, so it has none to ask for.
        prior_status = PRIOR_STATUS_BREAKDOWNS.get(breakdown_type)
        prior_status_persons: set[int] = set()
        if prior_status is not None:
            history = await self.repo.fetch_status_history(
                year, old_status=None if prior_status == "other" else prior_status, new_statuses=CANCELLED_STATUSES
            )
            prior_status_persons = {
                int(getattr(record, "person_id", 0))
                for record in filter_attendees_by_session(
                    history, session_types, session_cm_id, ag_session_ids, session_cm_ids=scope_session_ids
                )
                if prior_status != "other" or classify_prior_status(getattr(record, "old_status", "") or "") == "other"
            }

        # Deduplicate cancelled by person, filter by breakdown type
        seen_persons: set[int] = set()
        matching: list[Any] = []
        # Build cancelled groups for all sessions
        cancelled_groups: dict[int, list[Any]] = {}
        for att in cancelled_attendees:
            pid = int(getattr(att, "person_id", 0))
            if pid:
                cancelled_groups.setdefault(pid, []).append(att)

        for att in cancelled_attendees:
            pid = int(getattr(att, "person_id", 0))
            if not pid or pid in seen_persons or pid in moved_within_row:
                continue
            seen_persons.add(pid)

            if (
                breakdown_type == "cancellation_total"
                or pid in prior_status_persons
                or (breakdown_type == "cancellation_has_other_sessions" and pid in enrolled_person_ids)
                or (breakdown_type == "cancellation_no_other_sessions" and pid not in enrolled_person_ids)
            ):
                matching.append(att)

        return self._build_response(
            matching,
            persons,
            sessions,
            person_attendee_groups=cancelled_groups,
            enrolled_attendee_groups=enrolled_attendee_groups,
            applied_days=await self._applied_days(year, cancelled_attendees, matching),
        )

    async def _handle_cancellation_re_enrolled(
        self,
        year: int,
        sessions: dict[int, Any],
        session_cm_id: int | None,
        session_types: list[str] | None,
        ag_session_ids: set[int],
        effective_types: list[str],
        scope_session_ids: set[int] | None = None,
    ) -> list[DrilldownAttendee]:
        """Handle cancellation_re_enrolled breakdown.

        Re-enrolled campers are currently enrolled and have a status history transition
        from a cancelled status back to enrolled, on any summer or teen session (as the card reads it).
        """
        enrolled_attendees, persons, history = await asyncio.gather(
            self.repo.fetch_attendees(year, ["enrolled"]),
            self.repo.fetch_persons(year),
            self.repo.fetch_status_history(year, old_status=None, new_statuses=["enrolled"]),
        )

        re_enrolled_person_ids = {
            int(getattr(record, "person_id", 0))
            for record in filter_attendees_by_session(history, list(ENROLLED_ELSEWHERE_TYPES))
            if getattr(record, "old_status", None) in CANCELLED_STATUSES
        }

        # Filter enrolled attendees by session
        filtered_enrolled = filter_attendees_by_session(
            enrolled_attendees,
            session_types,
            session_cm_id,
            ag_session_ids,
            session_cm_ids=scope_session_ids,
        )

        # Build person groups for enrolled sessions display
        enrolled_groups: dict[int, list[Any]] = {}
        for att in filtered_enrolled:
            pid = int(getattr(att, "person_id", 0))
            if pid:
                session_info = get_session_from_expand(att)
                if session_info:
                    session_type = getattr(session_info, "session_type", None)
                    if session_type in effective_types:
                        enrolled_groups.setdefault(pid, []).append(att)

        # Deduplicate by person, filter to re-enrolled only
        seen_persons: set[int] = set()
        matching: list[Any] = []
        for att in filtered_enrolled:
            pid = int(getattr(att, "person_id", 0))
            if not pid or pid in seen_persons:
                continue
            seen_persons.add(pid)
            if pid in re_enrolled_person_ids:
                matching.append(att)

        return self._build_response(
            matching,
            persons,
            sessions,
            person_attendee_groups=enrolled_groups,
            applied_days=await self._applied_days(year, filtered_enrolled, matching),
        )
