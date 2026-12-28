"""Waitlist service - business logic for waitlist analysis metrics.

Implements four use cases:
- UC1: Currently waitlisted, no other enrolled summer sessions
- UC2: Currently waitlisted, has other enrolled summer sessions
- UC3: Previously waitlisted, accepted (now enrolled) - from status history
- UC4: Previously waitlisted, declined (cancelled/withdrawn/dismissed) - from status history
"""

from __future__ import annotations

from collections import defaultdict
from datetime import date
from typing import TYPE_CHECKING, Any, Literal

from api.schemas.metrics import (
    GenderBreakdown,
    GradeBreakdown,
    WaitlistEnrolledSessionCount,
    WaitlistMetricsResponse,
    WaitlistSessionBreakdown,
)
from api.services.breakdown_calculator import calculate_percentage, compute_registration_breakdown
from api.services.extractors import count_binary_fallbacks, extract_gender_identity, extract_grade
from api.services.same_point import (
    SamePointUnavailableReason,
    read_live_same_point,
    registration_anchor,
    status_history_covers_registration,
)
from api.services.season_pairing import scope_across_seasons, season_ran_length, season_ran_teens_of_length
from api.services.session_lineage_loader import load_session_lineages
from api.utils.session_metrics import (
    DEFAULT_SUMMER_SESSION_TYPES,
    SUMMER_TEEN_TYPES,
    SessionPick,
    get_session_from_expand,
    lineage_row_map,
)
from bunking.camp_time import pacific_day
from bunking.gender_identity import NOT_GIVEN, identity_sort_key
from bunking.logging_config import get_logger

# Back-compat alias as an explicit module export (shared default lives in session_metrics).
SUMMER_SESSION_TYPES = DEFAULT_SUMMER_SESSION_TYPES

if TYPE_CHECKING:
    from .metrics_repository import MetricsRepository

logger = get_logger(__name__)

# Statuses that indicate a camper declined placement
DECLINED_STATUSES = ["cancelled", "withdrawn", "dismissed"]


class WaitlistService:
    """Business logic for waitlist analysis - fully testable with mocked repository."""

    def __init__(self, repository: MetricsRepository) -> None:
        self.repository = repository

    async def calculate_waitlist(
        self,
        year: int,
        session_types: list[str] | None = None,
        session_cm_id: int | None = None,
        duration: str | None = None,
        same_point_of: int | None = None,
        today: date | None = None,
        picked_in: int | None = None,
    ) -> WaitlistMetricsResponse:
        """Calculate waitlist metrics for all four use cases.

        Args:
            year: The year to analyze.
            session_types: Optional session type filter (default: all summer).
            session_cm_id: Optional specific session filter.
            same_point_of: Read ``year`` as a comparison for this season (PM-8 A). A past waitlist can't
                be rebuilt for a day, so while that season is live the response says the comparison is
                unavailable; after it, ``year`` as it stands is the comparison ("final").
            today: Override for the camp today (tests). Only a same_point_of read uses it.
            picked_in: The season ``session_cm_id`` was picked in (default ``year``). Another season than ``year`` reads
                the sessions the pick compares with here: its match, plus the embedded sessions added to it
                (``scope_across_seasons``), on one ``by_session`` row. ``added_in`` names them.

        Returns:
            WaitlistMetricsResponse with summary counts and breakdowns.
        """
        prior_basis: Literal["final", "unavailable"] | None = None
        prior_unavailable_reason: Literal["waitlist_not_rebuildable"] | SamePointUnavailableReason | None = None
        if same_point_of is not None:
            live = await read_live_same_point(self.repository, same_point_of, today)
            if live.unavailable is not None:
                # MG-8: dates that cannot be used say so, rather than reading as a season that is over
                prior_basis, prior_unavailable_reason = "unavailable", live.unavailable
            elif live.point is not None:
                prior_basis, prior_unavailable_reason = "unavailable", "waitlist_not_rebuildable"
            else:
                prior_basis = "final"
        offers_recorded = await self._offers_recorded(year) if same_point_of is not None else None
        # Fetch ALL summer sessions for display + cross-session enrollment lookup.
        all_sessions = await self.repository.fetch_sessions(year, list(SUMMER_SESSION_TYPES))

        # Teen programs (SCIT/TLI) also count as "enrolled at camp": a waitlisted
        # teen who is enrolled in another teen session reads as has_enrollment,
        # not no_enrollment. Fold teen session ids into the enrollment lookup only
        # -- the display scope below stays summer-only / the requested filter.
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
        seasons = {year: year_sessions}
        if pick is not None and pick.year != year:
            seasons[pick.year] = await self.repository.fetch_sessions(pick.year, None)
        valid_session_ids, compared = scope_across_seasons(seasons, year, effective_types, pick, duration)
        filtered_sessions = {sid: s for sid, s in year_sessions.items() if sid in valid_session_ids}
        # One row per program: an AG cabin on its parent's row, the parts of a program on one row.
        row_of = lineage_row_map(filtered_sessions, lineages, year)
        if compared is not None:  # a session added to the pick's match is read on that row
            row_of |= {sid: row_of.get(host, host) for sid, host in compared.row_of.items()}

        # --- UC1 & UC2: Current waitlist ---
        waitlisted_attendees = await self.repository.fetch_attendees(year, status_filter="waitlisted")
        enrolled_attendees = await self.repository.fetch_attendees(year, status_filter="enrolled")

        # Filter waitlisted to selected session types, enrolled to ALL types
        # (summer + teen) so cross-session enrollment spans teen programs too.
        waitlisted_attendees = self._filter_to_sessions(waitlisted_attendees, valid_session_ids)
        enrolled_attendees = self._filter_to_sessions(enrolled_attendees, enrollment_session_ids)

        # Build mapping: person_id -> list of (session_cm_id, session_name) they're enrolled in
        enrolled_sessions_by_person: dict[int, list[tuple[int, str]]] = defaultdict(list)
        for att in enrolled_attendees:
            pid = getattr(att, "person_id", None)
            if pid is not None:
                session_info = get_session_from_expand(att)
                if session_info:
                    cmid = int(getattr(session_info, "cm_id", 0))
                    name = getattr(session_info, "name", f"Session {cmid}")
                    enrolled_sessions_by_person[int(pid)].append((cmid, name))
        enrolled_person_ids = set(enrolled_sessions_by_person.keys())

        # Partition waitlisted persons
        waitlisted_no_enrollment: list[dict[str, Any]] = []
        waitlisted_has_enrollment: list[dict[str, Any]] = []
        waitlisted_by_session: dict[int, dict[str, int]] = defaultdict(
            lambda: {"waitlisted": 0, "no_enrollment": 0, "has_enrollment": 0, "accepted": 0, "declined": 0}
        )
        # Track enrolled-in-session counts per waitlist row
        # Key: waitlist row id -> {enrolled_session_id: count}
        enrolled_in_counts: dict[int, dict[int, int]] = defaultdict(lambda: defaultdict(int))

        # A row counts each person once (#3550), as the summary does: a person waitlisted in two parts of one
        # program, or in an AG cabin and its parent, is one person on that program's row.
        seen_per_row: dict[int, set[int]] = defaultdict(set)
        seen_for_summary: set[int] = set()
        for att in waitlisted_attendees:
            pid = int(getattr(att, "person_id", 0))
            session_info = get_session_from_expand(att)
            session_cmid = getattr(session_info, "cm_id", 0) if session_info else 0

            if session_cmid:
                row = row_of.get(int(session_cmid), int(session_cmid))
                if pid not in seen_per_row[row]:
                    seen_per_row[row].add(pid)
                    waitlisted_by_session[row]["waitlisted"] += 1
                    if pid in enrolled_person_ids:
                        waitlisted_by_session[row]["has_enrollment"] += 1
                        for enrolled_sid in {sid for sid, _name in enrolled_sessions_by_person.get(pid, [])}:
                            enrolled_in_counts[row][enrolled_sid] += 1
                    else:
                        waitlisted_by_session[row]["no_enrollment"] += 1

            # Global dedup for summary counts
            if pid in seen_for_summary:
                continue
            seen_for_summary.add(pid)

            entry = {"person_id": pid, "session_cm_id": int(session_cmid)}
            if pid in enrolled_person_ids:
                waitlisted_has_enrollment.append(entry)
            else:
                waitlisted_no_enrollment.append(entry)

        # --- UC3 & UC4: Historical transitions ---
        accepted_history = await self.repository.fetch_status_history(
            year, old_status="waitlisted", new_statuses=["enrolled"]
        )
        declined_history = await self.repository.fetch_status_history(
            year, old_status="waitlisted", new_statuses=DECLINED_STATUSES
        )

        # Count accepted/declined (unique by person, filtered by session)
        accepted_persons: set[int] = set()
        accepted_per_row: dict[int, set[int]] = defaultdict(set)
        for record in accepted_history:
            pid = int(getattr(record, "person_id", 0))
            if not pid:
                continue
            session_info = get_session_from_expand(record)
            session_cmid = int(getattr(session_info, "cm_id", 0)) if session_info else 0
            if session_cmid and session_cmid not in valid_session_ids:
                continue
            accepted_persons.add(pid)
            if session_cmid:
                row = row_of.get(session_cmid, session_cmid)
                if pid not in accepted_per_row[row]:
                    accepted_per_row[row].add(pid)
                    waitlisted_by_session[row]["accepted"] += 1

        declined_persons: set[int] = set()
        declined_per_row: dict[int, set[int]] = defaultdict(set)
        for record in declined_history:
            pid = int(getattr(record, "person_id", 0))
            if not pid:
                continue
            session_info = get_session_from_expand(record)
            session_cmid = int(getattr(session_info, "cm_id", 0)) if session_info else 0
            if session_cmid and session_cmid not in valid_session_ids:
                continue
            declined_persons.add(pid)
            if session_cmid:
                row = row_of.get(session_cmid, session_cmid)
                if pid not in declined_per_row[row]:
                    declined_per_row[row].add(pid)
                    waitlisted_by_session[row]["declined"] += 1

        # --- Waitlist duration tracking ---
        # Fetch cancelled attendees so declined persons appear in duration lookup
        cancelled_attendees = await self.repository.fetch_attendees(year, status_filter=DECLINED_STATUSES)

        # Each camper's record in each session: a wait is read from the session the offer was for, never from
        # another one the camper also holds
        record_of = {
            (int(att.person_id), int(getattr(get_session_from_expand(att), "cm_id", 0))): att
            for att in waitlisted_attendees + enrolled_attendees + cancelled_attendees
            if getattr(att, "person_id", None) is not None
        }
        accepted_in_scope = self._filter_to_sessions(accepted_history, valid_session_ids)
        declined_in_scope = self._filter_to_sessions(declined_history, valid_session_ids)
        acceptance_duration = self._compute_waitlist_duration(accepted_in_scope, record_of)
        decline_duration = self._compute_waitlist_duration(declined_in_scope, record_of)

        # Everyone the page counts in a session added in, once: who still waits, and who was let in or is gone since,
        # unless that season's offers are no comparison (the page then shows neither)
        offers = [] if offers_recorded is False else accepted_in_scope + declined_in_scope
        counted = {
            (int(record.person_id), int(get_session_from_expand(record).cm_id)): record
            for record in waitlisted_attendees + offers
            if getattr(record, "person_id", None)
        }.values()

        # --- Build per-session breakdown ---
        by_session: list[WaitlistSessionBreakdown] = []
        for sid, counts in sorted(waitlisted_by_session.items()):
            session = filtered_sessions.get(sid)
            if session:
                # Build enrolled_in list for this waitlist session
                enrolled_in_list: list[WaitlistEnrolledSessionCount] = []
                for enrolled_sid, enrolled_count in sorted(enrolled_in_counts.get(sid, {}).items()):
                    enrolled_session = year_sessions.get(enrolled_sid)
                    enrolled_name = (
                        getattr(enrolled_session, "name", f"Session {enrolled_sid}")
                        if enrolled_session
                        else f"Session {enrolled_sid}"
                    )
                    enrolled_in_list.append(
                        WaitlistEnrolledSessionCount(
                            session_cm_id=enrolled_sid,
                            session_name=enrolled_name,
                            session_type=str(getattr(enrolled_session, "session_type", "") or ""),
                            count=enrolled_count,
                        )
                    )

                by_session.append(
                    WaitlistSessionBreakdown(
                        session_cm_id=sid,
                        session_name=getattr(session, "name", f"Session {sid}"),
                        session_type=session.session_type,
                        waitlisted=counts["waitlisted"],
                        no_enrollment=counts["no_enrollment"],
                        has_enrollment=counts["has_enrollment"],
                        accepted=counts["accepted"],
                        declined=counts["declined"],
                        enrolled_in=enrolled_in_list,
                    )
                )

        # --- Build grade/gender breakdowns from waitlisted persons ---
        persons = await self.repository.fetch_persons(year)
        all_waitlisted_pids = seen_for_summary
        by_grade, by_gender = self._compute_demographics(all_waitlisted_pids, persons, enrolled_person_ids)

        total_waitlisted = len(seen_for_summary)

        length_not_run = bool(duration) and not season_ran_length(
            filtered_sessions, set(filtered_sessions), enrolled_attendees
        )
        return WaitlistMetricsResponse(
            year=year,
            total_waitlisted=total_waitlisted,
            waitlisted_no_enrollment=len(waitlisted_no_enrollment),
            waitlisted_has_enrollment=len(waitlisted_has_enrollment),
            total_accepted=len(accepted_persons),
            total_declined=len(declined_persons),
            avg_days_to_acceptance=acceptance_duration["avg"],
            median_days_to_acceptance=acceptance_duration["median"],
            avg_days_to_decline=decline_duration["avg"],
            median_days_to_decline=decline_duration["median"],
            by_session=by_session,
            by_grade=by_grade,
            by_gender=by_gender,
            gender_fallback_count=count_binary_fallbacks(all_waitlisted_pids, persons),
            prior_basis=prior_basis,
            prior_unavailable_reason=prior_unavailable_reason,
            length_not_run=length_not_run,
            length_teens_only=length_not_run and season_ran_teens_of_length(year_sessions, duration),
            offers_recorded=offers_recorded,
            added_in=compared.named(year_sessions, counted) if compared else [],
        )

    async def _offers_recorded(self, year: int) -> bool:
        """False when ``year``'s accepted and declined offers were not all recorded, so its totals are no comparison.

        Both are read from status history: a season with none has nothing to count, and one whose history starts
        after its registration did is only part recorded (the same rule as Cancellations' status figures).
        """
        try:
            anchor = registration_anchor(await self.repository.fetch_registration_dates(year))
        except Exception:
            logger.warning("Failed to read the %d registration dates", year, exc_info=True)
            return False
        return await status_history_covers_registration(self.repository, year, anchor)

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
        enrolled_person_ids: set[int] | None = None,
    ) -> tuple[list[GradeBreakdown], list[GenderBreakdown]]:
        """Compute grade and gender breakdowns for a set of person IDs.

        When enrolled_person_ids is provided, each bucket is split into
        no_enrollment / has_enrollment counts for waitlist visualization.
        """
        total = len(person_ids)
        if total == 0:
            return [], []

        # Build per-category enrollment splits
        grade_enrollment: dict[int | None, tuple[int, int]] = {}
        gender_enrollment: dict[str, tuple[int, int]] = {}
        if enrolled_person_ids is not None:
            for pid in person_ids:
                person = persons.get(pid)
                # A camper with no persons row still counts in the gender split, as "not given" (#2898)
                gender = extract_gender_identity(person)
                has_enroll = pid in enrolled_person_ids

                if person:
                    grade = extract_grade(person)
                    g_no, g_has = grade_enrollment.get(grade, (0, 0))
                    grade_enrollment[grade] = (g_no + (0 if has_enroll else 1), g_has + (1 if has_enroll else 0))

                gn_no, gn_has = gender_enrollment.get(gender, (0, 0))
                gender_enrollment[gender] = (gn_no + (0 if has_enroll else 1), gn_has + (1 if has_enroll else 0))

        grade_stats = compute_registration_breakdown(person_ids, persons, extract_grade)
        by_grade = [
            GradeBreakdown(
                grade=g,
                count=s.count,
                percentage=round(calculate_percentage(s.count, total), 1),
                no_enrollment=grade_enrollment.get(g, (0, 0))[0],
                has_enrollment=grade_enrollment.get(g, (0, 0))[1],
            )
            for g, s in sorted(grade_stats.items(), key=lambda x: (x[0] is None, x[0]))
        ]

        gender_stats = compute_registration_breakdown(person_ids, persons, extract_gender_identity, missing=NOT_GIVEN)
        by_gender = [
            GenderBreakdown(
                gender=g,
                count=s.count,
                percentage=round(calculate_percentage(s.count, total), 1),
                no_enrollment=gender_enrollment.get(g, (0, 0))[0],
                has_enrollment=gender_enrollment.get(g, (0, 0))[1],
            )
            for g, s in sorted(gender_stats.items(), key=lambda x: identity_sort_key(x[0]))
        ]

        return by_grade, by_gender

    @staticmethod
    def _plain_day(value: Any) -> date | None:
        """A plain day (effective_date, stored as midnight UTC) by its first ten characters; None on failure."""
        if not value:
            return None
        try:
            return date.fromisoformat(str(value)[:10])
        except ValueError, IndexError:
            return None

    @classmethod
    def _compute_waitlist_duration(
        cls,
        offers: list[Any],
        record_of: dict[tuple[int, int], Any],
    ) -> dict[str, float | None]:
        """Compute avg/median days waited, from applying to the offer's answer.

        ``offers`` are the status changes off the waitlist, ``record_of`` a camper's record by (person, session). The
        wait ends on the record's enrollment_date, the day of its latest status, or on the day the change was seen when
        that is earlier: the status has moved since, even if it came back to the same one. A camper with several offers
        counts once, by the first answered.

        Returns dict with 'avg' and 'median' keys, both None if no valid records found.
        """
        waits: dict[int, tuple[date, int]] = {}

        for offer in offers:
            pid = int(getattr(offer, "person_id", 0))
            att = record_of.get((pid, int(getattr(get_session_from_expand(offer), "cm_id", 0))))
            if att is None:
                continue

            applied = cls._plain_day(getattr(att, "effective_date", None))
            status_day = pacific_day(getattr(att, "enrollment_date", None))
            seen = pacific_day(getattr(offer, "detected_at", None))
            if not applied or not status_day:
                continue

            answered = min(status_day, seen or status_day)
            days = (answered - applied).days
            if days >= 0:
                waits[pid] = min((answered, days), waits.get(pid, (answered, days)))

        days_list = [days for _answered, days in waits.values()]
        if not days_list:
            return {"avg": None, "median": None}

        avg_days = sum(days_list) / len(days_list)
        sorted_days = sorted(days_list)
        n = len(sorted_days)
        median_days = sorted_days[n // 2] if n % 2 == 1 else (sorted_days[n // 2 - 1] + sorted_days[n // 2]) / 2.0

        return {"avg": round(avg_days, 1), "median": round(median_days, 1)}
