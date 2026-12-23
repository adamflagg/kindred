"""Registration service - business logic for registration metrics.

This service moves business logic out of the registration endpoint into a
testable service that uses the MetricsRepository for data access.
"""

from __future__ import annotations

import asyncio
from collections import Counter
from collections.abc import Mapping
from datetime import date, timedelta
from statistics import mean
from typing import TYPE_CHECKING, Any, Literal, cast

from api.schemas.metrics import (
    AgeBandBreakdown,
    CityBreakdown,
    FirstSummerYearBreakdown,
    GenderBreakdown,
    GenderByGradeBreakdown,
    GenderBySessionLengthBreakdown,
    GradeBreakdown,
    NewVsReturning,
    RegistrationMetricsResponse,
    SchoolBreakdown,
    SessionBreakdown,
    SessionInLengthCategory,
    SessionLengthBySessionBreakdown,
    SummerYearsBreakdown,
    SynagogueBreakdown,
    YearsAtCampBreakdown,
)
from api.services.session_lineage_loader import load_session_lineages
from api.utils.session_metrics import (
    DISPLAY_SESSION_TYPES,
    SESSION_LENGTH_ORDER,
    SessionPick,
    build_ag_parent_map,
    compute_first_summer_years,
    fetch_summer_windows,
    filter_attendees_by_session,
    find_ag_sessions_for_parent,
    get_session_from_expand,
    resolve_cohort_session_ids,
    resolve_duration_sessions,
    resolve_scope_ids,
    session_length,
)
from bunking.gender_identity import NOT_GIVEN, identity_sort_key
from bunking.logging_config import get_logger

from .breakdown_calculator import calculate_percentage, compute_registration_breakdown
from .day_enrolled import enrolled_on, fetch_by_day_enrolled
from .extractors import (
    AGE_BAND_KEYS,
    count_binary_fallbacks,
    extract_age_band,
    extract_city,
    extract_gender_identity,
    extract_grade,
    extract_school,
    extract_synagogue,
    extract_years_at_camp,
    is_new_camper,
    summers_at_camp_by_person,
)
from .same_point import SamePointUnavailableReason, read_live_same_point, read_same_day_point, registration_anchor
from .season_pairing import (
    PickedSessions,
    count_campers_once,
    pick_in_season,
    season_ran_length,
    season_ran_teens_of_length,
    with_ag,
)

if TYPE_CHECKING:
    from .metrics_repository import MetricsRepository

logger = get_logger(__name__)


def _in_identity_order(counts: Counter[str]) -> dict[str, int]:
    """A gender identity count, keyed in the order a split lists its labels (identity_sort_key)."""
    return {label: counts[label] for label in sorted(counts, key=identity_sort_key)}


class RegistrationService:
    """Business logic for registration metrics - fully testable with mocked repository."""

    def __init__(self, repository: MetricsRepository) -> None:
        """Initialize with repository for data access.

        Args:
            repository: MetricsRepository instance for data access.
        """
        self.repo = repository

    async def calculate_registration(
        self,
        year: int,
        session_types: list[str] | None = None,
        status_filter: list[str] | None = None,
        session_cm_id: int | None = None,
        duration: str | None = None,
        same_point_of: int | None = None,
        today: date | None = None,
        all_year: bool = False,
        all_parts: bool = False,
        picked_in: int | None = None,
    ) -> RegistrationMetricsResponse:
        """Calculate registration metrics for a year.

        Args:
            year: The year to get metrics for.
            session_types: Optional list of session types to filter.
            status_filter: Optional status filter (default: enrolled).
            session_cm_id: Optional specific session ID to filter.
            duration: Optional duration category (e.g., "1-week", "2-week") to filter
                sessions by length.
            same_point_of: Read ``year`` as a comparison for this season (decision 7): while that
                season is live, at the registration day it has reached (who was enrolled then,
                ``day_enrolled.py``); after it, as ``year`` stands now.
                Needs the enrolled status filter.
            today: Override for the camp today (tests). Only a same-point read uses it.
            all_year: Today's rule (PM-8 A): read ``year`` at the same registration day even after
                ``same_point_of``'s season is over, never at its final. With no anchor to read a day
                from, ``prior_basis`` is 'unavailable' (no comparison, never a substitute).
            all_parts: Today's, Overview's and Geo's rule for a picked session that runs in parts (a split): count every part, each
                camper once, as Velocity, Cancellations and Waitlist count the same pick. Else the session alone.
            picked_in: The season ``session_cm_id`` was picked in. Another season than ``year`` reads the sessions the
                pick compares with here: its match, every part, plus the embedded sessions added to it
                (``pick_in_season``), each camper once and on one ``by_session`` row. ``added_in`` names them.

        Returns:
            RegistrationMetricsResponse with all breakdown metrics.
        """
        # Default status filter
        if status_filter is None:
            status_filter = ["enrolled"]
        if same_point_of is not None and status_filter != ["enrolled"]:
            raise ValueError("A same-point read counts enrolled campers only: use the enrolled status filter")
        if all_year and same_point_of is None:
            raise ValueError("all_year reads at the same day of a season: pass same_point_of")

        prior_basis: Literal["same_point", "final", "unavailable"] | None = None
        prior_unavailable_reason: SamePointUnavailableReason | None = None
        day_offset: int | None = None
        cutoff: date | None = None
        if same_point_of is not None:
            if all_year:
                # The compare year's own missing anchor (below) is the 'no_registration_anchor' default
                prior_basis, prior_unavailable_reason = "unavailable", "no_registration_anchor"
                day = await read_same_day_point(self.repo, same_point_of, today)
                if isinstance(day, str):
                    point, prior_unavailable_reason = None, day
                else:
                    point = day
            else:
                prior_basis = "final"
                live = await read_live_same_point(self.repo, same_point_of, today)
                point = live.point
                if live.unavailable is not None:
                    # MG-8: dates that cannot be used are no comparison, never a quiet final
                    prior_basis, prior_unavailable_reason = "unavailable", live.unavailable
            anchor = await self._fetch_anchor(year) if point is not None else None
            if point is not None and anchor is not None:
                prior_basis, prior_unavailable_reason = "same_point", None
                day_offset = point.day_offset
                cutoff = anchor + timedelta(days=point.day_offset)

        # Fetch sessions first to find AG sessions with matching parent.
        # The type-filtered dict is used for breakdown display; the full dict is
        # required so resolve_cohort_session_ids can compute the summer window.
        # On the unfiltered path the type-filtered fetch already returns every
        # session, so reuse it rather than issuing an identical second query.
        sessions = await self.repo.fetch_sessions(year, session_types)
        sessions_all = sessions if session_types is None else await self.repo.fetch_sessions(year, None)
        # The sessions counted with the picked one: its AG cabins, and with all_parts every other part's too
        with_picked_ids = find_ag_sessions_for_parent(sessions, session_cm_id)
        compared: PickedSessions | None = None
        if session_cm_id is not None and picked_in is not None and picked_in != year:
            pick = SessionPick(year=picked_in, cm_id=session_cm_id, lineages=await load_session_lineages(self.repo))
            compared = pick_in_season(pick, await self.repo.fetch_sessions(picked_in, None), sessions_all, year)
            # The pick's id means nothing in this season: the sessions it compares with say what counts
            session_cm_id, with_picked_ids = None, set()
        elif all_parts and session_cm_id is not None:
            pick = SessionPick(year=year, cm_id=session_cm_id, lineages=await load_session_lineages(self.repo))
            with_picked_ids |= resolve_scope_ids(sessions_all, session_types, pick, duration, year=year)
        duration_session_ids = resolve_duration_sessions(sessions, duration) if duration else None

        # Window-gate the cohort: off-season teens (fall CIT, Feb trips) excluded.
        # Only restrict when the caller specified session_types; the param-less path
        # keeps its "all attendees" behavior.  Non-teen explicit types resolve to the
        # same sessions as a plain type filter, so non-teen behavior is unchanged.
        restrict_ids: set[int] | None
        if session_types is not None:
            cohort_ids = resolve_cohort_session_ids(sessions_all, session_types)
            restrict_ids = cohort_ids if duration_session_ids is None else cohort_ids & duration_session_ids
        else:
            restrict_ids = duration_session_ids
        if compared is not None:
            restrict_ids = compared.ids if restrict_ids is None else restrict_ids & compared.ids

        if cutoff is not None:
            # Same point: the records as they stood at the cutoff. Overview's Cancelled counts the
            # Cancelled status only (withdrawn never), so it does here too.
            dated, persons, bunk_plans, default_capacity = await asyncio.gather(
                fetch_by_day_enrolled(self.repo, year),
                self.repo.fetch_persons(year),
                self.repo.fetch_bunk_plans(year),
                self.repo.fetch_capacity_config(),
            )
            enrolled_attendees, left = enrolled_on(dated, cutoff)
            requested_attendees = enrolled_attendees
            waitlisted_attendees = []
            cancelled_attendees = [a for a in left if getattr(a, "status", "") == "cancelled"]
        else:
            # Fetch data in parallel
            results = await asyncio.gather(
                self.repo.fetch_attendees(year, status_filter),
                self.repo.fetch_attendees(year),  # Default: enrolled
                self.repo.fetch_attendees(year, "waitlisted"),
                self.repo.fetch_attendees(year, "cancelled"),
                self.repo.fetch_persons(year),
                self.repo.fetch_bunk_plans(year),
                self.repo.fetch_capacity_config(),
            )
            # Type assertions for asyncio.gather results
            requested_attendees = cast(list[Any], results[0])
            enrolled_attendees = cast(list[Any], results[1])
            waitlisted_attendees = cast(list[Any], results[2])
            cancelled_attendees = cast(list[Any], results[3])
            persons = cast(dict[int, Any], results[4])
            bunk_plans = cast(list[Any], results[5])
            default_capacity = cast(int, results[6])

        # Filter attendees by session (cohort-gated: off-season teens excluded)
        combined_attendees = filter_attendees_by_session(
            requested_attendees,
            session_types,
            session_cm_id,
            with_picked_ids,
            session_cm_ids=restrict_ids,
        )
        enrolled_attendees = filter_attendees_by_session(
            enrolled_attendees,
            session_types,
            session_cm_id,
            with_picked_ids,
            session_cm_ids=restrict_ids,
        )
        waitlisted_attendees = filter_attendees_by_session(
            waitlisted_attendees,
            session_types,
            session_cm_id,
            with_picked_ids,
            session_cm_ids=restrict_ids,
        )
        cancelled_attendees = filter_attendees_by_session(
            cancelled_attendees,
            session_types,
            session_cm_id,
            with_picked_ids,
            session_cm_ids=restrict_ids,
        )

        # Get unique person IDs (deduplicated)
        enrolled_person_ids = self._get_person_ids(combined_attendees)
        waitlisted_person_ids = self._get_person_ids(waitlisted_attendees)
        cancelled_person_ids = self._get_person_ids(cancelled_attendees)

        total_enrolled = len(enrolled_person_ids)
        # A past waitlist cannot be rebuilt from final records (as Forecast's week mode says)
        total_waitlisted = len(waitlisted_person_ids) if cutoff is None else None
        total_cancelled = len(cancelled_person_ids)

        # Compute breakdowns
        by_gender = self._compute_gender_breakdown(enrolled_person_ids, persons, total_enrolled)
        by_grade = self._compute_grade_breakdown(enrolled_person_ids, persons, total_enrolled)
        by_age = self._compute_age_breakdown(enrolled_person_ids, persons, total_enrolled, year)
        by_session = self._compute_session_breakdown(
            combined_attendees, sessions, bunk_plans, default_capacity, added_to=compared.row_of if compared else {}
        )
        by_years_at_camp = self._compute_years_at_camp_breakdown(enrolled_person_ids, persons, total_enrolled)
        new_vs_returning = self._compute_new_vs_returning(enrolled_person_ids, persons, total_enrolled)

        # Demographics from enrolled persons (unique persons, normalized values)
        by_school = self._compute_school_breakdown_from_persons(enrolled_person_ids, persons, total_enrolled)
        by_city = self._compute_city_breakdown_from_persons(enrolled_person_ids, persons, total_enrolled)
        by_synagogue = self._compute_synagogue_breakdown_from_persons(enrolled_person_ids, persons, total_enrolled)

        # Gender by grade cross-tabulation
        by_gender_grade = self._compute_gender_by_grade(enrolled_person_ids, persons)

        # Session length by session (stacked bar chart showing sessions per length category)
        by_session_length_by_session = self._compute_session_length_by_session(combined_attendees, sessions)

        # Gender by session length (stacked bar chart of the gender identity groups per length category)
        by_gender_by_session_length = self._compute_gender_by_session_length(combined_attendees, sessions, persons)

        # Summers at Camp: CampMinder's Years At Camp this season (decision 36), and the
        # average of the same campers' figures beneath the chart (decision 12, D-UNCOVERED).
        summers_by_person = summers_at_camp_by_person(enrolled_person_ids, persons)
        by_summer_years = self._build_summer_years_breakdown(summers_by_person, total_enrolled)
        average_summers_at_camp = mean(summers_by_person.values()) if summers_by_person else None

        # First Summer Year: a year, read from enrolled history (2017 or earlier folds, 36b).
        enrollment_history = await self.repo.fetch_summer_enrollment_history(enrolled_person_ids, year)
        history_years = {int(y) for r in enrollment_history if (y := getattr(r, "year", None))}
        summer_windows = await fetch_summer_windows(self.repo, history_years)
        first_year_by_person = compute_first_summer_years(
            enrollment_history, enrolled_person_ids, summer_windows=summer_windows
        )
        by_first_summer_year = self._build_first_summer_year_breakdown(first_year_by_person, total_enrolled)

        length_not_run = duration_session_ids is not None and not season_ran_length(
            sessions, duration_session_ids, enrolled_attendees
        )
        return RegistrationMetricsResponse(
            year=year,
            total_enrolled=total_enrolled,
            total_waitlisted=total_waitlisted,
            total_cancelled=total_cancelled,
            by_gender=by_gender,
            gender_fallback_count=count_binary_fallbacks(enrolled_person_ids, persons),
            by_grade=by_grade,
            by_session=by_session,
            by_years_at_camp=by_years_at_camp,
            new_vs_returning=new_vs_returning,
            by_school=by_school,
            by_city=by_city,
            by_synagogue=by_synagogue,
            by_gender_grade=by_gender_grade,
            by_session_length_by_session=by_session_length_by_session,
            by_gender_by_session_length=by_gender_by_session_length,
            by_summer_years=by_summer_years,
            average_summers_at_camp=average_summers_at_camp,
            by_first_summer_year=by_first_summer_year,
            prior_basis=prior_basis,
            prior_unavailable_reason=prior_unavailable_reason,
            length_not_run=length_not_run,
            length_teens_only=length_not_run and season_ran_teens_of_length(sessions_all, duration),
            day_offset=day_offset,
            as_of_date=cutoff.isoformat() if cutoff is not None else None,
            by_age=by_age,
            added_in=compared.named(sessions_all, combined_attendees) if compared else [],
        )

    async def _fetch_anchor(self, year: int) -> date | None:
        """This year's registration anchor; None (read as it stands) when unset or unreadable."""
        try:
            return registration_anchor(await self.repo.fetch_registration_dates(year))
        except Exception:
            logger.warning("Failed to read the %d registration dates, reading it as it stands", year, exc_info=True)
            return None

    def _get_person_ids(self, attendees: list[Any]) -> set[int]:
        """Extract unique person IDs from attendees.

        Args:
            attendees: List of attendee records.

        Returns:
            Set of unique person IDs.
        """
        return {pid for a in attendees if (pid := getattr(a, "person_id", None)) is not None}

    def _compute_gender_breakdown(
        self, person_ids: set[int], persons: dict[int, Any], total: int
    ) -> list[GenderBreakdown]:
        """Compute gender breakdown."""
        stats = compute_registration_breakdown(person_ids, persons, extract_gender_identity, missing=NOT_GIVEN)
        return [
            GenderBreakdown(gender=g, count=s.count, percentage=calculate_percentage(s.count, total))
            for g, s in sorted(stats.items(), key=lambda x: identity_sort_key(x[0]))
        ]

    def _compute_grade_breakdown(
        self, person_ids: set[int], persons: dict[int, Any], total: int
    ) -> list[GradeBreakdown]:
        """Compute grade breakdown."""
        stats = compute_registration_breakdown(person_ids, persons, extract_grade)
        return [
            GradeBreakdown(grade=g, count=s.count, percentage=calculate_percentage(s.count, total))
            for g, s in sorted(stats.items(), key=lambda x: (x[0] is None, x[0]))
        ]

    def _compute_age_breakdown(
        self, person_ids: set[int], persons: dict[int, Any], total: int, season_year: int
    ) -> list[AgeBandBreakdown]:
        """Campers by age band in the season (D-UNCOVERED): every band in order, zeros included.

        Same population as the grade chart, so a camper with no persons row is left out of both.
        """
        stats = compute_registration_breakdown(person_ids, persons, lambda p: extract_age_band(p, season_year))
        counts = {band: s.count for band, s in stats.items()}
        return [
            AgeBandBreakdown(
                band=band,
                count=counts.get(band, 0),
                percentage=calculate_percentage(counts.get(band, 0), total),
            )
            for band in AGE_BAND_KEYS
        ]

    def _compute_session_breakdown(
        self,
        attendees: list[Any],
        sessions: dict[int, Any],
        bunk_plans: list[Any] | None = None,
        default_capacity: int = 12,
        added_to: Mapping[int, int] | None = None,
    ) -> list[SessionBreakdown]:
        """Compute session breakdown with AG merging and capacity/utilization.

        Args:
            attendees: List of attendee records with session expand.
            sessions: Dictionary mapping cm_id to session record.
            bunk_plans: Optional list of bunk_plan records with bunk expand.
            default_capacity: Default capacity per bunk (default: 12).
            added_to: Sessions counted on another one's row, each camper once (``PickedSessions.row_of``). That row has
                no capacity: the sessions share cabins.

        Returns:
            List of SessionBreakdown with count, capacity, and utilization.
        """
        session_counts: dict[int, int] = {}
        for a in attendees:
            session = get_session_from_expand(a)
            attendee_session_cm_id = getattr(session, "cm_id", None) if session else None
            if attendee_session_cm_id:
                sid_int = int(attendee_session_cm_id)
                session_counts[sid_int] = session_counts.get(sid_int, 0) + 1

        # Merge AG session counts into parent main sessions
        merged_counts = self._merge_ag_into_parent_sessions(session_counts, sessions)

        # Calculate capacity per session
        capacity_by_session = (
            self._calculate_session_capacity(sessions, bunk_plans, default_capacity) if bunk_plans is not None else {}
        )
        for host in set((added_to or {}).values()):
            on_row = {sid for sid, row in (added_to or {}).items() if row == host}
            merged_counts = {sid: n for sid, n in merged_counts.items() if sid not in on_row}
            capacity_by_session[host] = None
            if n := count_campers_once(attendees, with_ag(sessions, [host]) | on_row):
                merged_counts[host] = n

        return [
            SessionBreakdown(
                session_cm_id=sid,
                session_name=getattr(sessions.get(sid), "name", f"Session {sid}"),
                session_type=getattr(sessions.get(sid), "session_type", None),
                count=c,
                capacity=capacity_by_session.get(sid),
                utilization=self._calculate_utilization(c, capacity_by_session.get(sid)),
            )
            for sid, c in sorted(merged_counts.items())
            if sid in sessions
        ]

    def _calculate_session_capacity(
        self,
        sessions: dict[int, Any],
        bunk_plans: list[Any],
        default_capacity: int,
    ) -> dict[int, int | None]:
        """Calculate capacity for each session from bunk_plans.

        Args:
            sessions: Dictionary mapping cm_id to session record.
            bunk_plans: List of bunk_plan records with bunk expand.
            default_capacity: Default capacity per bunk.

        Returns:
            Dictionary mapping session cm_id to total capacity.
        """
        # Build mapping: session PocketBase ID -> cm_id
        pb_to_cm: dict[str, int] = {}
        for cm_id, session in sessions.items():
            pb_id = getattr(session, "id", None)
            if pb_id:
                pb_to_cm[pb_id] = cm_id

        # Build AG -> parent mapping for capacity merging
        ag_parent_map = build_ag_parent_map(sessions)

        # Count bunk_plans per session (respecting AG bunk filtering for main sessions)
        bunk_counts: dict[int, int] = {}
        for bp in bunk_plans:
            session_pb_id = getattr(bp, "session", None)
            if not session_pb_id or session_pb_id not in pb_to_cm:
                continue

            cm_id = pb_to_cm[session_pb_id]
            session = sessions.get(cm_id)
            if not session:
                continue

            # Get bunk gender from expand
            is_ag_bunk = self._is_ag_bunk(bp)
            session_type = getattr(session, "session_type", None)

            # For main sessions, exclude AG bunks (they belong to AG session)
            # For embedded/ag sessions, include all bunks
            if session_type == "main" and is_ag_bunk:
                continue

            bunk_counts[cm_id] = bunk_counts.get(cm_id, 0) + 1

        # Merge AG capacity into parent sessions
        merged_capacity: dict[int, int | None] = {}
        for cm_id in sessions:
            session = sessions[cm_id]
            session_type = getattr(session, "session_type", None)

            # Skip AG sessions (their capacity merges into parent)
            if session_type == "ag" and cm_id in ag_parent_map:
                continue

            # Base capacity for this session
            bunk_count = bunk_counts.get(cm_id, 0)

            # Add AG capacity if this is a main session
            if session_type == "main":
                # Find AG sessions with this as parent and add their capacity
                for ag_cm_id, parent_cm_id in ag_parent_map.items():
                    if parent_cm_id == cm_id:
                        bunk_count += bunk_counts.get(ag_cm_id, 0)

            # Only set capacity if there are bunk_plans
            if bunk_count > 0:
                merged_capacity[cm_id] = bunk_count * default_capacity
            else:
                merged_capacity[cm_id] = None

        return merged_capacity

    def _is_ag_bunk(self, bunk_plan: Any) -> bool:
        """Check if a bunk_plan is for an AG bunk (gender='Mixed').

        Args:
            bunk_plan: Bunk plan record with bunk expand.

        Returns:
            True if the bunk is an AG bunk (Mixed gender).
        """
        expand = getattr(bunk_plan, "expand", {}) or {}
        bunk = expand.get("bunk") if isinstance(expand, dict) else getattr(expand, "bunk", None)
        if not bunk:
            return False

        gender = getattr(bunk, "gender", "")
        if not gender:
            return False

        gender_lower = gender.lower()
        return gender_lower in ("mixed", "ag", "all-gender", "nb")

    def _calculate_utilization(self, count: int, capacity: int | None) -> float | None:
        """Calculate utilization percentage.

        Args:
            count: Number of enrolled campers.
            capacity: Session capacity.

        Returns:
            Utilization percentage, or None if capacity is None or 0.
        """
        if capacity is None or capacity == 0:
            return None
        return (count / capacity) * 100

    def _merge_ag_into_parent_sessions(
        self, session_counts: dict[int, int], sessions: dict[int, Any]
    ) -> dict[int, int]:
        """Merge AG session counts into their parent main sessions."""
        # Build AG -> parent mapping
        ag_parent_map = build_ag_parent_map(sessions)

        # Merge AG counts into parent sessions
        merged_counts: dict[int, int] = {}
        for sid, count in session_counts.items():
            if sid in ag_parent_map:
                # This is an AG session - add to parent
                parent_id = ag_parent_map[sid]
                merged_counts[parent_id] = merged_counts.get(parent_id, 0) + count
            else:
                # Not an AG session - keep as is
                merged_counts[sid] = merged_counts.get(sid, 0) + count

        # Filter to display session types (main, embedded, ag - excludes quest)
        # Quest sessions count toward summer metrics but don't appear in session breakdowns
        return {
            sid: count
            for sid, count in merged_counts.items()
            if sid in sessions and getattr(sessions.get(sid), "session_type", None) in DISPLAY_SESSION_TYPES
        }

    def _compute_years_at_camp_breakdown(
        self, person_ids: set[int], persons: dict[int, Any], total: int
    ) -> list[YearsAtCampBreakdown]:
        """Compute years at camp breakdown."""
        stats = compute_registration_breakdown(person_ids, persons, extract_years_at_camp)
        return [
            YearsAtCampBreakdown(years=y, count=s.count, percentage=calculate_percentage(s.count, total))
            for y, s in sorted(stats.items())
        ]

    def _compute_new_vs_returning(self, person_ids: set[int], persons: dict[int, Any], total: int) -> NewVsReturning:
        """Compute new vs returning breakdown."""
        new_count = sum(
            1 for pid in person_ids if persons.get(pid) and is_new_camper(getattr(persons[pid], "years_at_camp", None))
        )
        returning_count = total - new_count

        return NewVsReturning(
            new_count=new_count,
            returning_count=returning_count,
            new_percentage=calculate_percentage(new_count, total),
            returning_percentage=calculate_percentage(returning_count, total),
        )

    def _compute_school_breakdown_from_persons(
        self, person_ids: set[int], persons: dict[int, Any], total: int
    ) -> list[SchoolBreakdown]:
        """Compute school breakdown from enrolled persons.

        Uses persons.normalized_school (set by normalize_geographic sync)
        with fallback to raw persons.school. Counts unique enrolled persons
        instead of per-session rows from normalized_mappings.
        Returns all schools sorted by count (descending).
        """
        stats = compute_registration_breakdown(person_ids, persons, extract_school)
        return [
            SchoolBreakdown(school=s, count=st.count, percentage=calculate_percentage(st.count, total))
            for s, st in sorted(((k, v) for k, v in stats.items() if k), key=lambda x: -x[1].count)
        ]

    def _compute_city_breakdown_from_persons(
        self, person_ids: set[int], persons: dict[int, Any], total: int
    ) -> list[CityBreakdown]:
        """Compute city breakdown from enrolled persons.

        Uses persons.normalized_city (set by normalize_geographic sync)
        with fallback to raw persons.address_city. Counts unique enrolled
        persons instead of per-session rows from normalized_mappings.
        Returns all cities sorted by count (descending).
        """
        stats = compute_registration_breakdown(person_ids, persons, extract_city)
        return [
            CityBreakdown(city=c, count=st.count, percentage=calculate_percentage(st.count, total))
            for c, st in sorted(((k, v) for k, v in stats.items() if k), key=lambda x: -x[1].count)
        ]

    def _compute_synagogue_breakdown_from_persons(
        self,
        person_ids: set[int],
        persons: dict[int, Any],
        total: int,
    ) -> list[SynagogueBreakdown]:
        """Compute synagogue breakdown from enrolled persons.

        Uses persons.normalized_congregation (set by normalize_geographic sync).
        Counts unique enrolled persons instead of per-session rows from
        normalized_mappings.
        Returns all synagogues sorted by count (descending).
        """
        stats = compute_registration_breakdown(person_ids, persons, extract_synagogue)
        return [
            SynagogueBreakdown(synagogue=s, count=st.count, percentage=calculate_percentage(st.count, total))
            for s, st in sorted(((k, v) for k, v in stats.items() if k), key=lambda x: -x[1].count)
        ]

    def _compute_gender_by_grade(self, person_ids: set[int], persons: dict[int, Any]) -> list[GenderByGradeBreakdown]:
        """Gender identity by grade (#2898): every camper counts under their identity label, "not given" included."""
        gender_grade_stats: dict[int | None, Counter[str]] = {}
        for pid in person_ids:
            person = persons.get(pid)
            if not person:
                continue
            grade = getattr(person, "grade", None)
            gender_grade_stats.setdefault(grade, Counter())[extract_gender_identity(person)] += 1

        return [
            GenderByGradeBreakdown(grade=g, by_gender=_in_identity_order(stats), total=stats.total())
            for g, stats in sorted(gender_grade_stats.items(), key=lambda x: (x[0] is None, x[0]))
        ]

    def _compute_session_length_by_session(
        self, attendees: list[Any], sessions: dict[int, Any]
    ) -> list[SessionLengthBySessionBreakdown]:
        """Compute session breakdown grouped by length category: camp sessions only (``session_length``).

        AG sessions are merged into their parent main sessions.
        """
        # Step 1: Count attendees by session (same as _compute_session_breakdown)
        session_counts: dict[int, int] = {}
        for a in attendees:
            session = get_session_from_expand(a)
            if not session:
                continue
            session_cm_id = getattr(session, "cm_id", None)
            if session_cm_id:
                sid = int(session_cm_id)
                session_counts[sid] = session_counts.get(sid, 0) + 1

        # Step 2: Merge AG counts into parent sessions (reuse existing helper)
        merged_counts = self._merge_ag_into_parent_sessions(session_counts, sessions)

        # Step 3: Group by length category
        length_session_counts: dict[str, dict[int, int]] = {}
        for sid, count in merged_counts.items():
            session_obj = sessions.get(sid)
            length = session_length(session_obj) if session_obj else None
            if length is None:
                continue
            if length not in length_session_counts:
                length_session_counts[length] = {}
            length_session_counts[length][sid] = count

        # Step 4: Build result sorted by length category
        result = []
        for length, session_counts_for_length in sorted(
            length_session_counts.items(), key=lambda x: SESSION_LENGTH_ORDER.get(x[0], 5)
        ):
            session_list = []
            total = 0
            for sid, count in sorted(session_counts_for_length.items()):
                session_obj = sessions.get(sid)
                session_name = getattr(session_obj, "name", f"Session {sid}") if session_obj else f"Session {sid}"
                session_list.append(
                    SessionInLengthCategory(
                        session_name=session_name,
                        session_cm_id=sid,
                        count=count,
                        session_type=getattr(session_obj, "session_type", None) if session_obj else None,
                    )
                )
                total += count

            if session_list:
                result.append(
                    SessionLengthBySessionBreakdown(
                        length_category=length,
                        sessions=session_list,
                        total=total,
                    )
                )

        return result

    def _build_summer_years_breakdown(
        self, summer_years_by_person: dict[int, int], total: int
    ) -> list[SummerYearsBreakdown]:
        """Build the Summers at Camp breakdown from each camper's Years At Camp."""
        summer_years_stats: dict[int, int] = {}
        for years_count in summer_years_by_person.values():
            summer_years_stats[years_count] = summer_years_stats.get(years_count, 0) + 1

        return [
            SummerYearsBreakdown(
                summer_years=y,
                count=c,
                percentage=calculate_percentage(c, total),
            )
            for y, c in sorted(summer_years_stats.items())
        ]

    def _build_first_summer_year_breakdown(
        self, first_year_by_person: dict[int, int], total: int
    ) -> list[FirstSummerYearBreakdown]:
        """Build first summer year breakdown from computed metrics."""
        first_summer_year_stats: dict[int, int] = {}
        for first_year in first_year_by_person.values():
            first_summer_year_stats[first_year] = first_summer_year_stats.get(first_year, 0) + 1

        return [
            FirstSummerYearBreakdown(
                first_summer_year=fy,
                count=c,
                percentage=calculate_percentage(c, total),
            )
            for fy, c in sorted(first_summer_year_stats.items())
        ]

    def _compute_gender_by_session_length(
        self,
        attendees: list[Any],
        sessions: dict[int, Any],
        persons: dict[int, Any],
    ) -> list[GenderBySessionLengthBreakdown]:
        """Compute gender breakdown per session length category: camp sessions only (``session_length``).

        AG sessions are merged into their parent main sessions.
        Persons are deduplicated within each length category.
        """
        # Build AG -> parent mapping
        ag_parent_map = build_ag_parent_map(sessions)

        # Collect unique person IDs per length category
        length_persons: dict[str, set[int]] = {}
        for a in attendees:
            session = get_session_from_expand(a)
            if not session:
                continue

            session_cm_id = getattr(session, "cm_id", None)
            if not session_cm_id:
                continue
            sid = int(session_cm_id)

            # Resolve AG to parent for length lookup
            resolved_sid = ag_parent_map.get(sid, sid)
            session_obj = sessions.get(resolved_sid)
            if not session_obj:
                continue

            length = session_length(session_obj)
            if length is None:
                continue

            person_id = getattr(a, "person_id", None)
            if person_id is None:
                continue

            if length not in length_persons:
                length_persons[length] = set()
            length_persons[length].add(int(person_id))

        # Count gender identities per length category (#2898)
        result = []
        for length, person_ids in sorted(length_persons.items(), key=lambda x: SESSION_LENGTH_ORDER.get(x[0], 5)):
            # a camper with no persons row counts as "not given", so the lengths add up to the enrolled total
            counts = Counter(extract_gender_identity(persons.get(pid)) for pid in person_ids)
            if counts:
                result.append(
                    GenderBySessionLengthBreakdown(
                        length_category=length, by_gender=_in_identity_order(counts), total=counts.total()
                    )
                )

        return result
