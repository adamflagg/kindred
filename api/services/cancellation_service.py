"""Cancellation service - business logic for cancellation analysis metrics.

Analyzes cancelled/withdrawn/dismissed attendees to understand:
- Prior status before cancellation (enrolled, waitlisted, applied, other)
- Whether they still attend camp in other sessions
- Recovery rate (re-enrolled after cancellation)
- Demographics breakdowns with prior status splits
"""

from __future__ import annotations

import asyncio
from collections import defaultdict
from datetime import date, datetime, timedelta
from typing import TYPE_CHECKING, Any, Literal

from api.schemas.metrics import (
    CancellationMetricsResponse,
    CancellationSessionBreakdown,
    GenderBreakdown,
    GradeBreakdown,
    RegistrationMonthBreakdown,
    TimeBucket,
)
from api.services.applications import applied_on, synced_live
from api.services.breakdown_calculator import calculate_percentage, compute_registration_breakdown
from api.services.camp_calendar import camp_day, pacific_day
from api.services.day_enrolled import enrolled_on, fetch_by_day_enrolled
from api.services.extractors import count_binary_fallbacks, extract_gender_identity, extract_grade
from api.services.same_point import (
    SamePointUnavailableReason,
    read_live_same_point,
    registration_anchor,
    status_history_covers_registration,
)
from api.services.season_pairing import pick_in_season, season_ran_length, season_ran_teens_of_length
from api.services.session_lineage_loader import load_session_lineages
from api.utils.session_metrics import (
    DEFAULT_SUMMER_SESSION_TYPES,
    SUMMER_TEEN_TYPES,
    SessionPick,
    get_session_from_expand,
    lineage_row_map,
    resolve_scope_ids,
)
from api.utils.session_swap import detect_session_swaps
from bunking.gender_identity import NOT_GIVEN, identity_sort_key
from bunking.logging_config import get_logger

# Back-compat alias as an explicit module export (shared default lives in session_metrics).
SUMMER_SESSION_TYPES = DEFAULT_SUMMER_SESSION_TYPES

if TYPE_CHECKING:
    from .metrics_repository import MetricsRepository

logger = get_logger(__name__)

# Statuses that indicate cancellation
CANCELLED_STATUSES = ["cancelled", "withdrawn", "dismissed"]

# Prior statuses grouped into categories
_ENROLLED_STATUS = "enrolled"
_WAITLISTED_STATUS = "waitlisted"
_APPLIED_STATUS = "applied"
# Everything else (inquiry, incomplete, none, left_early) → other_prior_status

PriorStatus = Literal["enrolled", "waitlisted", "applied", "other"]


def classify_prior_status(old_status: str) -> PriorStatus:
    """The card a status before cancelling counts on; the drill-down lists read it too, so each matches its card."""
    if old_status == _ENROLLED_STATUS:
        return "enrolled"
    if old_status == _WAITLISTED_STATUS:
        return "waitlisted"
    if old_status == _APPLIED_STATUS:
        return "applied"
    return "other"


class CancellationService:
    """Business logic for cancellation analysis - fully testable with mocked repository."""

    def __init__(self, repository: MetricsRepository) -> None:
        self.repository = repository

    async def calculate_cancellations(
        self,
        year: int,
        session_types: list[str] | None = None,
        session_cm_id: int | None = None,
        duration: str | None = None,
        same_point_of: int | None = None,
        today: date | None = None,
        picked_in: int | None = None,
    ) -> CancellationMetricsResponse:
        """Calculate cancellation metrics.

        Args:
            year: The year to analyze.
            session_types: Optional session type filter (default: all summer).
            session_cm_id: Optional specific session filter.
            same_point_of: Read ``year`` as a comparison for this season (PM-8 A, decision 7): while that
                season is live, at the registration day it has reached; after it, as ``year`` stands now.
                Cancelled by then = a cancellation dated (``enrollment_date``) on or before the cutoff;
                still attending = enrolled elsewhere then (``day_enrolled.py``). The status before
                cancelling and Re-enrolled need status history: they read the same day only when the
                history covers ``year``'s whole registration year, and are None otherwise (a final
                read too: a season whose history starts after its registration did has no figure to
                compare). Re-enrolled counts who re-enrolled and is enrolled in the picked scope.
            today: Override for the camp today (tests). Only a same-point read uses it.
            picked_in: The season ``session_cm_id`` was picked in (default ``year``). Another season than ``year`` reads
                the sessions the pick compares with here: its match, plus the embedded sessions added to it
                (``pick_in_season``), on one ``by_session`` row. ``added_in`` names them.

        Returns:
            CancellationMetricsResponse with summary counts and breakdowns.
        """
        prior_basis: Literal["same_point", "final", "unavailable"] | None = None
        prior_unavailable_reason: SamePointUnavailableReason | None = None
        day_offset: int | None = None
        anchor = await self.fetch_anchor(year)
        cutoff: date | None = None
        if same_point_of is not None:
            prior_basis = "final"
            live = await read_live_same_point(self.repository, same_point_of, today)
            point = live.point
            if live.unavailable is not None:
                # MG-8: dates that cannot be used are no comparison, never a quiet final
                prior_basis, prior_unavailable_reason = "unavailable", live.unavailable
            if point is not None and anchor is not None:
                prior_basis = "same_point"
                day_offset = point.day_offset
                # The same day on an opening date too: a cancellation has its own day (owner, 2026-12-22)
                cutoff = anchor + timedelta(days=point.day_offset)

        # Fetch ALL summer sessions for display + cross-session enrollment lookup.
        all_sessions = await self.repository.fetch_sessions(year, list(SUMMER_SESSION_TYPES))

        # Teen programs (SCIT/TLI) also count as "still attending camp": a camper
        # who cancels one teen session but keeps another reads as has_other_sessions,
        # not a true departure. Fold teen session ids into the enrollment lookup
        # only -- the display scope below stays summer-only / the requested filter.
        teen_sessions = await self.repository.fetch_sessions(year, list(SUMMER_TEEN_TYPES))
        enrollment_session_ids = set(all_sessions.keys()) | set(teen_sessions.keys())

        # Display scope through the one session resolver (#3208): summer types only
        # (Family Camp never enters), teen sessions gated to the summer window, and a
        # picked session keeps its AG cabins. The resolver needs ALL the year's
        # sessions (main defines the teen window), so scope over summer + teen.
        effective_types = session_types or list(SUMMER_SESSION_TYPES)
        year_sessions = {**all_sessions, **teen_sessions}
        # The pick is (the season whose sessions the picker listed, session_cm_id): "the same session" by its
        # lineage, so a pick of one TLI part reaches every part of the season (2026-10-14 ruling).
        # The lineage also puts the parts of one program on one by-session row (#3550).
        lineages = await load_session_lineages(self.repository)
        pick = (
            SessionPick(year=picked_in or year, cm_id=int(session_cm_id), lineages=lineages)
            if session_cm_id is not None
            else None
        )
        # A pick from another season also reads the embedded sessions added to its match, as Today does
        compared = (
            pick_in_season(pick, await self.repository.fetch_sessions(pick.year, None), year_sessions, year)
            if pick is not None and pick.year != year
            else None
        )
        valid_session_ids = resolve_scope_ids(
            year_sessions, effective_types, None if compared else pick, duration, year=year
        )
        if compared is not None:
            valid_session_ids &= compared.ids
        filtered_sessions = {sid: s for sid, s in year_sessions.items() if sid in valid_session_ids}
        # One row per program: an AG cabin on its parent's row, the parts of a program on one row.
        row_of = lineage_row_map(filtered_sessions, lineages, year)
        # A session added to the pick's match is read on that row, though leaving it is still leaving a session
        added_to = {sid: row_of.get(host, host) for sid, host in compared.row_of.items()} if compared else {}

        # --- Fetch cancelled and enrolled attendees ---
        cancelled_attendees = await self.repository.fetch_attendees(year, status_filter=CANCELLED_STATUSES)
        if cutoff is None:
            enrolled_attendees = await self.repository.fetch_attendees(year, status_filter="enrolled")
        else:
            # Same point: the cancellations dated by the cutoff, and who was enrolled then
            cancelled_attendees = [a for a in cancelled_attendees if self._cancelled_by(a, cutoff)]
            enrolled_attendees, _left = enrolled_on(await fetch_by_day_enrolled(self.repository, year), cutoff)

        # Filter cancelled to selected sessions, enrolled to ALL session types
        # (summer + teen) so cross-session retention spans teen programs too.
        cancelled_attendees = self._filter_to_sessions(cancelled_attendees, valid_session_ids)
        enrolled_attendees = self._filter_to_sessions(enrolled_attendees, enrollment_session_ids)

        # Build enrolled person set, and who holds an enrolled record on each by-session row
        enrolled_person_ids: set[int] = set()
        enrolled_on_row: set[tuple[int, int]] = set()
        for att in enrolled_attendees:
            pid = getattr(att, "person_id", None)
            if pid is not None:
                enrolled_person_ids.add(int(pid))
                session_info = get_session_from_expand(att)
                if session_info:
                    sid = int(getattr(session_info, "cm_id", 0))
                    enrolled_on_row.add((int(pid), row_of.get(sid, sid)))

        # --- Fetch ALL status transitions to cancelled in a single call ---
        # A same-point read uses the changes recorded by the cutoff, and only when the history covers
        # the whole registration year; otherwise those figures are None (no comparison, never a final).
        # A final read needs the same: a season whose history was never kept has no status figures to compare.
        history_rebuilt = same_point_of is None or await status_history_covers_registration(
            self.repository, year, anchor
        )
        all_to_cancelled: list[Any] = []
        re_enrolled_history: list[Any] = []
        if history_rebuilt:
            all_to_cancelled = await self.repository.fetch_status_history(
                year, old_status=None, new_statuses=CANCELLED_STATUSES
            )
            back_to_enrolled = await self.repository.fetch_status_history(
                year, old_status=None, new_statuses=["enrolled"]
            )
            # History holds every program's changes. A status before cancelling is one on a session counted here;
            # Re-enrolled is anyone back at a summer or teen session, however they left.
            all_to_cancelled = self._filter_to_sessions(all_to_cancelled, valid_session_ids)
            re_enrolled_history = [
                r
                for r in self._filter_to_sessions(back_to_enrolled, enrollment_session_ids)
                if getattr(r, "old_status", None) in CANCELLED_STATUSES
            ]
            if cutoff is not None:
                all_to_cancelled = [r for r in all_to_cancelled if self._detected_by(r, cutoff)]
                re_enrolled_history = [r for r in re_enrolled_history if self._detected_by(r, cutoff)]

        # Build per-person and per-session lookups for all prior statuses
        prior_status_persons: dict[str, set[int]] = {
            "enrolled": set(),
            "waitlisted": set(),
            "applied": set(),
            "other": set(),
        }
        prior_status_by_session: dict[str, dict[int, set[int]]] = {
            "enrolled": defaultdict(set),
            "waitlisted": defaultdict(set),
            "applied": defaultdict(set),
            "other": defaultdict(set),
        }

        for record in all_to_cancelled:
            pid = int(getattr(record, "person_id", 0))
            if not pid:
                continue
            old_status = getattr(record, "old_status", "") or ""
            session_info = get_session_from_expand(record)
            session_cmid = int(getattr(session_info, "cm_id", 0)) if session_info else 0

            category = classify_prior_status(old_status)
            prior_status_persons[category].add(pid)
            if session_cmid:
                prior_status_by_session[category][row_of.get(session_cmid, session_cmid)].add(pid)

        # --- Re-enrolled (cancelled, withdrawn or dismissed -> enrolled) ---
        re_enrolled_persons: set[int] = set()
        for record in re_enrolled_history:
            pid = int(getattr(record, "person_id", 0))
            if pid:
                re_enrolled_persons.add(pid)

        # --- Partition cancelled persons ---
        session_keys = (
            "total_cancelled",
            "was_enrolled",
            "was_waitlisted",
            "was_applied",
            "other_prior_status",
            "has_other_sessions",
            "no_other_sessions",
        )
        cancelled_by_session: dict[int, dict[str, int]] = defaultdict(lambda: dict.fromkeys(session_keys, 0))

        # A row counts each person once (#3550), as the summary does: a person cancelled from two parts of one
        # program, or from an AG cabin and its parent, is one person on that program's row. And only a person who
        # left the row: one still holding an enrolled record on any of its sessions moved within the program, which is
        # no cancellation there ("moving within TLI does not count as a cancel"). At a same-point cutoff that dates
        # the leaving at their last cancellation on the row, since until then they still held a part.
        seen_per_row: dict[int, set[int]] = defaultdict(set)
        seen_for_summary: set[int] = set()
        summary_has_other: int = 0
        summary_no_other: int = 0

        for att in cancelled_attendees:
            pid = int(getattr(att, "person_id", 0))
            session_info = get_session_from_expand(att)
            session_cmid = int(getattr(session_info, "cm_id", 0)) if session_info else 0

            if session_cmid:
                row = row_of.get(session_cmid, session_cmid)
                shown = added_to.get(session_cmid, row)
                if pid not in seen_per_row[shown] and (pid, row) not in enrolled_on_row:
                    seen_per_row[shown].add(pid)
                    counts = cancelled_by_session[shown]
                    counts["total_cancelled"] += 1

                    # The person's status before cancelling, on any of the row's sessions
                    if pid in prior_status_by_session["enrolled"].get(row, set()):
                        counts["was_enrolled"] += 1
                    elif pid in prior_status_by_session["waitlisted"].get(row, set()):
                        counts["was_waitlisted"] += 1
                    elif pid in prior_status_by_session["applied"].get(row, set()):
                        counts["was_applied"] += 1
                    elif pid in prior_status_by_session["other"].get(row, set()):
                        counts["other_prior_status"] += 1

                    if pid in enrolled_person_ids:
                        counts["has_other_sessions"] += 1
                    else:
                        counts["no_other_sessions"] += 1

            # Global dedup for summary
            if pid in seen_for_summary:
                continue
            seen_for_summary.add(pid)

            if pid in enrolled_person_ids:
                summary_has_other += 1
            else:
                summary_no_other += 1

        # --- Build per-session breakdown ---
        by_session: list[CancellationSessionBreakdown] = []
        for sid, counts in sorted(cancelled_by_session.items()):
            session = filtered_sessions.get(sid)
            if session:
                by_session.append(
                    CancellationSessionBreakdown(
                        session_cm_id=sid,
                        session_name=getattr(session, "name", f"Session {sid}"),
                        session_type=session.session_type,
                        total_cancelled=counts["total_cancelled"],
                        was_enrolled=counts["was_enrolled"],
                        was_waitlisted=counts["was_waitlisted"],
                        was_applied=counts["was_applied"],
                        other_prior_status=counts["other_prior_status"],
                        has_other_sessions=counts["has_other_sessions"],
                        no_other_sessions=counts["no_other_sessions"],
                    )
                )

        # --- Build demographics ---
        persons = await self.repository.fetch_persons(year)
        by_grade, by_gender = self._compute_demographics(seen_for_summary, persons, prior_status_persons)

        # Summary counts (unique persons intersected with cancelled persons)
        summary_was_enrolled = len(prior_status_persons["enrolled"] & seen_for_summary)
        summary_was_waitlisted = len(prior_status_persons["waitlisted"] & seen_for_summary)
        summary_was_applied = len(prior_status_persons["applied"] & seen_for_summary)
        summary_other_prior = len(prior_status_persons["other"] & seen_for_summary)

        # --- Session swap detection ---
        swap_pids = detect_session_swaps(cancelled_attendees, enrolled_attendees)
        # Only count swaps that are in our summary set
        swap_pids = swap_pids & seen_for_summary
        session_swap_count = len(swap_pids)
        true_departure_count = len(seen_for_summary) - session_swap_count

        # --- Time-to-cancellation (non-swap records with both dates) ---
        applied_days = await self.applied_days(year, anchor, cancelled_attendees)
        timing_data = self._compute_timing_stats(cancelled_attendees, seen_for_summary, swap_pids, applied_days)

        # --- Registration month breakdown ---
        by_registration_month = self._compute_registration_month_breakdown(
            cancelled_attendees, seen_for_summary, applied_days
        )

        # Re-enrolled follows the session, length and view picked, as its list does: whoever re-enrolled and is
        # enrolled in a session of the scope
        enrolled_in_scope = {
            int(getattr(att, "person_id", 0))
            for att in enrolled_attendees
            if int(getattr(get_session_from_expand(att), "cm_id", 0)) in valid_session_ids
        }
        total_re_enrolled = len(re_enrolled_persons & enrolled_in_scope)
        length_not_run = bool(duration) and not season_ran_length(
            filtered_sessions, set(filtered_sessions), enrolled_attendees
        )
        return CancellationMetricsResponse(
            year=year,
            total_cancelled=len(seen_for_summary),
            was_enrolled=summary_was_enrolled if history_rebuilt else None,
            was_waitlisted=summary_was_waitlisted if history_rebuilt else None,
            was_applied=summary_was_applied if history_rebuilt else None,
            other_prior_status=summary_other_prior if history_rebuilt else None,
            has_other_sessions=summary_has_other,
            no_other_sessions=summary_no_other,
            total_re_enrolled=total_re_enrolled if history_rebuilt else None,
            session_swap_count=session_swap_count,
            true_departure_count=true_departure_count,
            avg_days_to_cancellation=timing_data["avg"],
            median_days_to_cancellation=timing_data["median"],
            time_to_cancellation_buckets=timing_data["buckets"],
            by_registration_month=by_registration_month,
            by_session=by_session,
            by_grade=by_grade,
            by_gender=by_gender,
            gender_fallback_count=count_binary_fallbacks(seen_for_summary, persons),
            prior_basis=prior_basis,
            prior_unavailable_reason=prior_unavailable_reason,
            length_not_run=length_not_run,
            length_teens_only=length_not_run and season_ran_teens_of_length(year_sessions, duration),
            day_offset=day_offset,
            as_of_date=cutoff.isoformat() if cutoff is not None else None,
            added_in=compared.named(year_sessions, cancelled_attendees) if compared else [],
        )

    async def fetch_anchor(self, year: int) -> date | None:
        """This year's registration anchor; None (read as it stands) when unset or unreadable."""
        try:
            return registration_anchor(await self.repository.fetch_registration_dates(year))
        except Exception:
            logger.warning("Failed to read the %d registration dates, reading it as it stands", year, exc_info=True)
            return None

    @staticmethod
    def _detected_by(record: Any, cutoff: date) -> bool:
        day = camp_day(getattr(record, "detected_at", None))
        return day is not None and day <= cutoff

    @staticmethod
    def _cancelled_by(att: Any, cutoff: date) -> bool:
        """A cancelled, withdrawn or dismissed record dated (enrollment_date, its PostDate) by ``cutoff``.

        The date ``enrolled_on`` reads "left by N" from; a record with none can't be placed on a day.
        """
        day = pacific_day(getattr(att, "enrollment_date", None))
        return day is not None and day <= cutoff

    def _filter_to_sessions(
        self,
        attendees: list[Any],
        valid_session_ids: set[int],
    ) -> list[Any]:
        """Filter attendees to only those in valid sessions."""
        result = []
        for att in attendees:
            session = get_session_from_expand(att)
            if session:
                session_cmid = int(getattr(session, "cm_id", 0))
                if session_cmid in valid_session_ids:
                    result.append(att)
        return result

    def _compute_demographics(
        self,
        person_ids: set[int],
        persons: dict[int, Any],
        prior_status_persons: dict[str, set[int]],
    ) -> tuple[list[GradeBreakdown], list[GenderBreakdown]]:
        """Compute grade and gender breakdowns with prior status splits."""
        total = len(person_ids)
        if total == 0:
            return [], []

        # Build per-category prior status splits
        _zero = {"enrolled": 0, "waitlisted": 0, "applied": 0, "other": 0}
        grade_split: dict[int | None, dict[str, int]] = {}
        gender_split: dict[str, dict[str, int]] = {}

        for pid in person_ids:
            person = persons.get(pid)
            # A camper with no persons row still counts in the gender split, as "not given" (#2898)
            gender = extract_gender_identity(person)
            grade = extract_grade(person) if person else None

            if person and grade not in grade_split:
                grade_split[grade] = {**_zero}
            if gender not in gender_split:
                gender_split[gender] = {**_zero}

            for cat in ("enrolled", "waitlisted", "applied", "other"):
                if pid in prior_status_persons[cat]:
                    if person:
                        grade_split[grade][cat] += 1
                    gender_split[gender][cat] += 1

        grade_stats = compute_registration_breakdown(person_ids, persons, extract_grade)
        by_grade = [
            GradeBreakdown(
                grade=g,
                count=s.count,
                percentage=round(calculate_percentage(s.count, total), 1),
                was_enrolled=grade_split.get(g, _zero)["enrolled"],
                was_waitlisted=grade_split.get(g, _zero)["waitlisted"],
                was_applied=grade_split.get(g, _zero)["applied"],
                other_prior_status=grade_split.get(g, _zero)["other"],
            )
            for g, s in sorted(grade_stats.items(), key=lambda x: (x[0] is None, x[0]))
        ]

        gender_stats = compute_registration_breakdown(person_ids, persons, extract_gender_identity, missing=NOT_GIVEN)
        by_gender = [
            GenderBreakdown(
                gender=g,
                count=s.count,
                percentage=round(calculate_percentage(s.count, total), 1),
                was_enrolled=gender_split.get(g, _zero)["enrolled"],
                was_waitlisted=gender_split.get(g, _zero)["waitlisted"],
                was_applied=gender_split.get(g, _zero)["applied"],
                other_prior_status=gender_split.get(g, _zero)["other"],
            )
            for g, s in sorted(gender_stats.items(), key=lambda x: identity_sort_key(x[0]))
        ]

        return by_grade, by_gender

    @staticmethod
    def application_of(att: Any) -> tuple[int, int]:
        """(person, session) CampMinder ids: a season has one record of each."""
        return int(getattr(att, "person_id", 0) or 0), int(getattr(get_session_from_expand(att), "cm_id", 0) or 0)

    async def applied_days(
        self, year: int, anchor: date | None, attendees: list[Any]
    ) -> dict[tuple[int, int], date | None]:
        """The day each application was sent in, by the one rule for it (``applied_on``): the 2020-21 bulk
        cancellations wrote their own day over CampMinder's. The page counts from it and its lists show it.

        A failed read raises: without the charges those seasons would say 0 days again.
        """
        season, first_charges = await asyncio.gather(
            self.repository.fetch_attendees_with_dates(year), self.repository.fetch_first_charges(year)
        )
        # Asked of the whole season, not of the cancelled records alone
        live = anchor is not None and synced_live(season, anchor)
        form_times = {} if live else await self.repository.fetch_application_times(year)
        sent_in = await self.repository.fetch_sent_in_times(year) if live else {}
        # A status read leaves out when the sync first saw the record; the season's read has it
        records = {self.application_of(record): record for record in season}
        return {
            key: applied_on(
                records.get(key, att),
                live=live,
                form_times=form_times.get(key[0], []),
                first_charge=first_charges.get(key),
                sent_in=sent_in.get(key),
            )
            for att in attendees
            for key in (self.application_of(att),)
        }

    @staticmethod
    def _compute_median(sorted_values: list[int]) -> float:
        """Compute median of a pre-sorted list of integers."""
        n = len(sorted_values)
        if n % 2 == 1:
            return float(sorted_values[n // 2])
        return (sorted_values[n // 2 - 1] + sorted_values[n // 2]) / 2.0

    @classmethod
    def _compute_timing_stats(
        cls,
        cancelled_attendees: list[Any],
        seen_for_summary: set[int],
        swap_pids: set[int],
        applied_days: dict[tuple[int, int], date | None],
    ) -> dict[str, Any]:
        """Compute time-to-cancellation statistics for non-swap cancelled records.

        Returns dict with 'avg', 'median', and 'buckets' keys.
        """
        days_list: list[int] = []
        seen: set[int] = set()

        for att in cancelled_attendees:
            pid = int(getattr(att, "person_id", 0))
            if not pid or pid not in seen_for_summary or pid in swap_pids or pid in seen:
                continue
            seen.add(pid)

            applied = applied_days.get(cls.application_of(att))
            cancelled = pacific_day(getattr(att, "enrollment_date", None))
            if not applied or not cancelled:
                continue

            days = (cancelled - applied).days
            if days >= 0:
                days_list.append(days)

        if not days_list:
            return {"avg": None, "median": None, "buckets": []}

        avg_days = sum(days_list) / len(days_list)
        sorted_days = sorted(days_list)
        median_days = cls._compute_median(sorted_days)

        # Bucket distribution
        bucket_defs = [
            ("< 30 days", 0, 30),
            ("30\u201390 days", 30, 90),
            ("90\u2013180 days", 90, 180),
            ("180+ days", 180, 999999),
        ]
        total = len(days_list)
        buckets: list[TimeBucket] = []
        for label, lo, hi in bucket_defs:
            count = sum(1 for d in days_list if lo <= d < hi)
            buckets.append(
                TimeBucket(
                    label=label,
                    count=count,
                    percentage=round(count / total * 100, 1) if total else 0,
                )
            )

        return {"avg": round(avg_days, 1), "median": round(median_days, 1), "buckets": buckets}

    @classmethod
    def _compute_registration_month_breakdown(
        cls,
        cancelled_attendees: list[Any],
        seen_for_summary: set[int],
        applied_days: dict[tuple[int, int], date | None],
    ) -> list[RegistrationMonthBreakdown]:
        """Group cancellations by the month the camper applied."""
        month_counts: dict[str, int] = {}
        seen: set[int] = set()

        for att in cancelled_attendees:
            pid = int(getattr(att, "person_id", 0))
            if not pid or pid not in seen_for_summary or pid in seen:
                continue
            seen.add(pid)

            applied = applied_days.get(cls.application_of(att))
            if not applied:
                continue

            month_key = applied.strftime("%b %Y")
            month_counts[month_key] = month_counts.get(month_key, 0) + 1

        total = sum(month_counts.values())
        return [
            RegistrationMonthBreakdown(
                month=month,
                count=count,
                percentage=round(count / total * 100, 1) if total else 0,
            )
            for month, count in sorted(month_counts.items(), key=lambda x: datetime.strptime(x[0], "%b %Y"))
        ]
