"""Velocity service - business logic for registration velocity curves.

Computes week-over-week enrollment velocity using either enrollment snapshots
(fast path) or reconstruction from attendee enrollment dates (fallback).
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from operator import attrgetter
from typing import TYPE_CHECKING, Any, Literal

from api.schemas.velocity import (
    DailyDataPoint,
    GenderBasis,
    GenderHistoryGap,
    LiveEnrollment,
    PhaseMarker,
    PriorYearCancelledSummary,
    PriorYearSessionSummary,
    PriorYearVelocity,
    SessionGenderBreakdown,
    VelocityCurve,
    VelocityResponse,
    WeeklyDataPoint,
)
from api.services.camp_calendar import (
    REGISTRATION_TIERS,
    SEASON_WEEKS,
    format_week_date_range,
    get_camp_today,
    phase_clamp_offsets,
    same_point_offset,
)
from api.services.extractors import counted_by_binary_field, extract_gender, extract_gender_identity
from api.services.reconstruction import (
    CANCELLATION_STATUSES,
    ENROLLMENT_STATUSES,
    get_enrollment_date,
    parse_date_only,
    reconstruct_daily_by_group,
    reconstruct_daily_multi,
)
from api.services.same_point import read_live_same_point, season_end
from api.services.session_lineage_loader import load_session_lineages
from api.services.today_service import fold_embedded_sessions
from api.utils.session_metrics import (
    SessionPick,
    get_person_from_expand,
    get_session_from_expand,
    lineage_row_map,
    match_lineage_in_year,
    resolve_scope_ids,
)
from api.utils.session_swap import detect_session_swaps
from bunking.gender_identity import IDENTITY_GROUPS, NO_ANSWER, identity_group
from bunking.logging_config import get_logger

if TYPE_CHECKING:
    from bunking.session_lineage import SessionLineages

    from .metrics_repository import MetricsRepository


logger = get_logger(__name__)

# Derived from shared REGISTRATION_TIERS: config_key -> (phase, label)
PHASE_KEY_MAP: dict[str, tuple[str, str]] = {
    config_key: (phase, label) for phase, config_key, label in REGISTRATION_TIERS
}


@dataclass(frozen=True)
class SeasonContext:
    """Bundles the four season-scoped parameters threaded through velocity methods."""

    year: int
    season_start: datetime
    season_end: datetime
    today: date


def rollup_daily_to_weekly(
    daily: list[DailyDataPoint],
    season_start: date,
    *,
    is_current_year: bool = False,
) -> list[WeeklyDataPoint]:
    """Derive weekly data points from daily data.

    Groups daily points into 7-day buckets anchored to season_start.
    Week 1 = day_offset 0-6, Week 2 = 7-13, etc.
    """
    if not daily:
        return []

    buckets: dict[int, list[DailyDataPoint]] = defaultdict(list)
    for dp in daily:
        week_num = (dp.day_offset // 7) + 1
        buckets[week_num].append(dp)

    result: list[WeeklyDataPoint] = []
    max_week = max(buckets.keys())

    for week_num in sorted(buckets.keys()):
        points = buckets[week_num]
        last = points[-1]

        # Week start/end dates (idealized bucket boundaries)
        week_start_date = season_start + timedelta(days=(week_num - 1) * 7)
        week_end_date = season_start + timedelta(days=week_num * 7 - 1)

        week_label = _week_label(week_start_date, season_start)

        # Aggregations
        weekly_new = sum(dp.daily_new for dp in points)
        weekly_cancelled = sum(dp.daily_cancelled for dp in points)
        is_partial = is_current_year and week_num == max_week and len(points) < 7

        # Gender: use last-day cumulatives if any point has gender data
        has_gender = any(dp.enrolled_boys is not None for dp in points)

        # Data source
        sources = {dp.data_source for dp in points}
        data_source = "mixed" if len(sources) > 1 else sources.pop()

        result.append(
            WeeklyDataPoint(
                week_number=week_num,
                week_label=week_label,
                week_start=week_start_date.isoformat(),
                week_end=week_end_date.isoformat(),
                is_partial=is_partial,
                days_in_week=len(points),
                enrolled=last.enrolled,
                gross_enrolled=last.gross_enrolled,
                weekly_new=weekly_new,
                weekly_cancelled=weekly_cancelled,
                delta=weekly_new - weekly_cancelled,
                enrolled_boys=last.enrolled_boys if has_gender else None,
                enrolled_girls=last.enrolled_girls if has_gender else None,
                gross_enrolled_boys=last.gross_enrolled_boys if has_gender else None,
                gross_enrolled_girls=last.gross_enrolled_girls if has_gender else None,
                weekly_new_boys=sum(dp.daily_new_boys or 0 for dp in points) if has_gender else None,
                weekly_new_girls=sum(dp.daily_new_girls or 0 for dp in points) if has_gender else None,
                weekly_cancelled_boys=sum(dp.daily_cancelled_boys or 0 for dp in points) if has_gender else None,
                weekly_cancelled_girls=sum(dp.daily_cancelled_girls or 0 for dp in points) if has_gender else None,
                data_source=data_source,
            )
        )

    return result


def _week_start(d: datetime, season_start: datetime) -> datetime:
    """Start of 7-day bucket containing d, anchored to season_start. Pre-anchor → anchor - 7d."""
    days_since = (d - season_start).days
    if days_since < 0:
        return season_start - timedelta(days=7)
    return season_start + timedelta(days=(days_since // 7) * 7)


def _week_label(d: datetime | date, season_start: datetime | date) -> str:
    """Format a date as a week label like 'Wk N (Jan 6–12)' or 'Wk 0 (Nov 5–11)'."""
    week_num = _week_number(d, season_start)
    anchor = season_start.date() if isinstance(season_start, datetime) else season_start
    return f"Wk {week_num} ({format_week_date_range(anchor, week_num)})"


def _compute_season_start(reg_dates: dict[str, str], year: int) -> datetime | None:
    """Compute season start from registration config.

    Tries priority_reg_date first (2021+), falls back to early_reg_date (pre-2021).
    Returns None if neither is configured.
    """
    for key in ("priority_reg_date", "early_reg_date"):
        date_str = reg_dates.get(key)
        if date_str:
            return datetime.strptime(parse_date_only(date_str), "%Y-%m-%d")
    return None


def _season_end(priority_reg_date: datetime) -> datetime:
    """Return the season end: priority_reg_date + SEASON_WEEKS * 7 days.

    The end is EXCLUSIVE: the window is [priority_reg_date, season_end), i.e.
    exactly SEASON_WEEKS full weeks. Treating it as inclusive added a one-day
    "Wk 42" to every past season.
    """
    return priority_reg_date + timedelta(days=SEASON_WEEKS * 7)


def _week_number(d: datetime | date, priority_reg_date: datetime | date) -> int:
    """Compute week offset from priority_reg_date. Returns 0 for pre-anchor dates, 1+ otherwise."""
    d_date = d.date() if isinstance(d, datetime) else d
    ref_date = priority_reg_date.date() if isinstance(priority_reg_date, datetime) else priority_reg_date
    days = (d_date - ref_date).days
    if days < 0:
        return 0
    return days // 7 + 1


def _partial_week_info(week_start_str: str, *, today: date | None = None) -> tuple[bool, int]:
    """Check if a week bucket is partial (incomplete). Returns (is_partial, days_in_week).

    A week is partial when today falls within the 7-day bucket starting at
    week_start_str, which can only happen in the season that is running now.
    This deliberately does not compare calendar years: a season's priority
    registration falls in the calendar year before its season year (2027 opens
    in November 2026), so a year check hid the partial week all autumn.
    """
    ref = today or get_camp_today()
    ws = datetime.strptime(week_start_str, "%Y-%m-%d").date()
    week_end = ws + timedelta(days=7)
    if ws <= ref < week_end:
        return True, (ref - ws).days + 1
    return False, 7


def _value_at_week(
    weekly: list[WeeklyDataPoint],
    target_wn: int,
    read: Callable[[WeeklyDataPoint], int] = attrgetter("enrolled"),
) -> int | None:
    """Look up a point's value (enrolled by default) at target week, falling back to closest prior week."""
    wn_map = {p.week_number: read(p) for p in weekly}
    value = wn_map.get(target_wn)
    if value is not None:
        return value
    closest_wn = None
    for wn in sorted(wn_map.keys()):
        if wn <= target_wn:
            closest_wn = wn
    if closest_wn is not None:
        return wn_map[closest_wn]
    return None


def _value_at_day_offset(
    daily: list[DailyDataPoint],
    day_offset: int | None,
    read: Callable[[DailyDataPoint], int],
) -> int | None:
    """A daily curve's value on a registration day: its latest point at or before ``day_offset``.

    None when there is no daily data or no target day. A curve whose first point
    falls after the target day had nothing yet, so it reads 0 there.
    """
    if not daily or day_offset is None:
        return None
    at_or_before = [p for p in daily if p.day_offset <= day_offset]
    if not at_or_before:
        return 0
    return read(max(at_or_before, key=attrgetter("day_offset")))


def _history_start_offset(status_history_start: str | None, season_start: datetime) -> int | None:
    """The registration day a season's status history starts on; None when it is unknown.

    Ruled 2026-10-14 with PR 3b (#3207, gap-plan row 22, V5): a year whose history starts
    mid-season reads "-" not 0, so the read is None before that day.
    """
    if not status_history_start:
        return None
    return (date.fromisoformat(status_history_start) - season_start.date()).days


def _before_history(day_offset: int | None, history_from: int | None) -> bool:
    """True when a same-day read falls before the prior year's status history starts (gap-plan row 22, V5)."""
    return day_offset is not None and history_from is not None and day_offset < history_from


def _daily_counts_to_weekly_points(
    daily_counts: dict[str, int],
    season_start: datetime,
    *,
    track_gross: bool = False,
    today: date | None = None,
) -> list[WeeklyDataPoint]:
    """Bucket daily counts into weekly periods and build cumulative WeeklyDataPoints.

    Args:
        daily_counts: date_key -> count mapping.
        season_start: priority_reg_date for bucketing.
        track_gross: If True, set gross_enrolled/weekly_new from the count
                     (used for enrollment). If False, leave them at 0
                     (used for cancellation curves).
        today: Override for current date (testing).
    """
    weekly_counts: dict[str, int] = defaultdict(int)
    for date_key, count in daily_counts.items():
        dt = datetime.strptime(date_key, "%Y-%m-%d")
        bucket = _week_start(dt, season_start)
        bucket_key = bucket.strftime("%Y-%m-%d")
        weekly_counts[bucket_key] += count

    cumulative = 0
    points: list[WeeklyDataPoint] = []

    for bucket_key in sorted(weekly_counts.keys()):
        new_count = weekly_counts[bucket_key]
        cumulative += new_count
        prev_val = points[-1].enrolled if points else 0
        delta = cumulative - prev_val

        bucket_dt = datetime.strptime(bucket_key, "%Y-%m-%d")
        wn = _week_number(bucket_dt, season_start)
        week_end_date = bucket_dt + timedelta(days=6)
        is_partial, days_in_week = _partial_week_info(bucket_key, today=today)
        points.append(
            WeeklyDataPoint(
                week_start=bucket_key,
                week_end=week_end_date.strftime("%Y-%m-%d"),
                week_label=_week_label(bucket_dt, season_start),
                week_number=wn,
                enrolled=cumulative,
                delta=delta,
                data_source="reconstructed",
                gross_enrolled=cumulative if track_gross else 0,
                weekly_new=new_count if track_gross else 0,
                weekly_cancelled=0,
                is_partial=is_partial,
                days_in_week=days_in_week,
            )
        )

    return points


def _row_key(record: Any, row_of: dict[int, int]) -> tuple[int, int] | None:
    """``(person, row)`` for a record, None when it names no person or no session."""
    pid = int(getattr(record, "person_id", 0) or 0)
    session = get_session_from_expand(record)
    if not pid or not session:
        return None
    sid = int(session.cm_id)
    return pid, row_of.get(sid, sid)


class _Stretch:
    """An attendee record standing for a person's whole stretch on a row: registered on ``effective_date``."""

    __slots__ = ("_record", "effective_date")

    def __init__(self, record: Any, effective_date: str) -> None:
        self._record = record
        self.effective_date = effective_date

    def __getattr__(self, name: str) -> Any:
        return getattr(self._record, name)


def _people_once(attendees: list[Any], row_of: dict[int, int]) -> list[Any]:
    """Attendee records rebuilt as one stretch per person per row (#3550).

    A row is one program (``lineage_row_map``: its parts, and AG cabins on their parent's row). Moving within it is no
    cancellation (owner ruling: "moving within TLI does not count as a cancel"), so a person's records on a row become
    ONE: registered on their earliest registration on any of its sessions, and cancelled on their last cancellation
    there only when they hold no enrolled record on it. Other statuses pass through; rebuilding ignores them.
    """
    groups: dict[tuple[int, int], list[Any]] = defaultdict(list)
    rest: list[Any] = []
    for att in attendees:
        status = getattr(att, "status_id", 0) or 0
        key = _row_key(att, row_of) if status in ENROLLMENT_STATUSES else None
        if key is None:
            rest.append(att)
        else:
            groups[key].append(att)

    def registered(record: Any) -> str:
        return get_enrollment_date(record) or "9999-99-99"

    def cancelled(record: Any) -> str:
        raw = getattr(record, "enrollment_date", "") or ""
        return parse_date_only(raw) if raw else ""

    kept: list[Any] = []
    for records in groups.values():
        enrolled = [r for r in records if (getattr(r, "status_id", 0) or 0) not in CANCELLATION_STATUSES]
        # Still enrolled: the earliest registered enrolled record; left: the last cancelled record
        record = min(enrolled, key=registered) if enrolled else max(records, key=cancelled)
        if len(records) == 1:
            kept.append(record)
            continue
        first = min(registered(r) for r in records)
        kept.append(record if first in ("9999-99-99", registered(record)) else _Stretch(record, first))
    return rest + kept


def _cancelled_once(
    transitions: list[Any], row_of: dict[int, int], enrolled_on_row: set[tuple[int, int]] | None = None
) -> list[Any]:
    """Status changes to cancelled, one per person who left a row (#3550): the LAST one, and none for a person still
    holding an enrolled record on the row (``enrolled_on_row``), who moved within the program instead."""
    kept: dict[tuple[int, int], Any] = {}
    rest: list[Any] = []
    for record in transitions:
        key = _row_key(record, row_of)
        if key is None:
            rest.append(record)
        elif enrolled_on_row and key in enrolled_on_row:
            continue
        elif key not in kept or str(record.detected_at) > str(kept[key].detected_at):
            kept[key] = record
    return rest + list(kept.values())


def _enrolled_on_row(attendees: list[Any], row_of: dict[int, int]) -> set[tuple[int, int]]:
    """``(person, row)`` for every enrolled record: the people still on a row."""
    return {
        key
        for att in attendees
        if (getattr(att, "status_id", 0) or 0) == 2 and (key := _row_key(att, row_of)) is not None
    }


class _CurveResult:
    """Internal result from curve building, includes extra metadata."""

    __slots__ = ("by_session", "by_session_daily", "cancelled_to_date", "combined")

    def __init__(
        self,
        combined: VelocityCurve,
        by_session: list[VelocityCurve],
        cancelled_to_date: int = 0,
        by_session_daily: dict[int, list[DailyDataPoint]] | None = None,
    ) -> None:
        self.combined = combined
        self.by_session = by_session
        self.cancelled_to_date = cancelled_to_date
        self.by_session_daily = by_session_daily or {}


def _gender_history_gap(year: int, total: int | None, gender_curves: list[VelocityCurve]) -> GenderHistoryGap:
    """How many of a season's cancellations the gender lines cannot show: the total beside them (read from the
    nightly snapshots) minus where the lines end (read from status history). A season whose lines draw nothing has no
    day-by-day history at all."""
    on_lines = sum(int(c.weekly[-1].enrolled) for c in gender_curves if c.weekly)
    total = total or 0
    if on_lines == 0:
        return GenderHistoryGap(year=year, unseen_count=total, no_history=total > 0)
    return GenderHistoryGap(year=year, unseen_count=max(total - on_lines, 0), no_history=False)


def _cumulative_cancellation_daily(
    session_daily: dict[int, dict[str, int]], season_start: date, last_day: date
) -> list[DailyDataPoint]:
    """One gender's cancellations to date, one point per day from the season start: the daily chart's gender line.
    `enrolled` carries the running count, as on the combined cancellation curve's daily points."""
    by_day: dict[str, int] = defaultdict(int)
    for counts in session_daily.values():
        for key, n in counts.items():
            by_day[key] += n
    points: list[DailyDataPoint] = []
    cumulative = 0
    day = season_start
    while day <= last_day:
        key = day.isoformat()
        cumulative += by_day.get(key, 0)
        points.append(
            DailyDataPoint(
                date=key,
                day_offset=(day - season_start).days,
                gross_enrolled=0,
                enrolled=cumulative,
                cancelled=cumulative,
                daily_new=0,
                daily_cancelled=by_day.get(key, 0),
                data_source="reconstructed",
            )
        )
        day += timedelta(days=1)
    return points


def _identity_group_of(record: Any) -> str:
    """The gender identity group (#75 a) a record's camper counts under; no persons row is No answer."""
    person = get_person_from_expand(record)
    return identity_group(extract_gender_identity(person)) if person else NO_ANSWER


class VelocityService:
    """Business logic for registration velocity curves."""

    def __init__(self, repository: MetricsRepository) -> None:
        self.repo = repository

    @staticmethod
    def _build_gender_breakdown(
        sessions: dict[int, Any],
        session_gender_totals: dict[int, dict[str, int]],
        *,
        identity: bool = False,
    ) -> list[SessionGenderBreakdown]:
        """Build per-session gender breakdown from accumulated totals: M/F on the Gender field, the identity
        groups (by_identity, with Boy/man and Girl/woman also in boys/girls_enrolled) on gender identity."""
        return [
            SessionGenderBreakdown(
                session_cm_id=sid,
                session_name=getattr(sessions.get(sid), "name", f"Session {sid}"),
                boys_enrolled=totals.get("Boy/man" if identity else "M", 0),
                girls_enrolled=totals.get("Girl/woman" if identity else "F", 0),
                by_identity={group: n for group in IDENTITY_GROUPS if (n := totals.get(group, 0)) > 0}
                if identity
                else {},
            )
            for sid, totals in sorted(session_gender_totals.items())
        ]

    @staticmethod
    def _attendee_session_in(attendee: Any, session_ids: set[int]) -> bool:
        """Check if an attendee's session cm_id is in the given set.

        Args:
            attendee: Attendee record with expand containing session.
            session_ids: Set of session cm_ids to check against.

        Returns:
            True if the attendee's session cm_id is in session_ids.
        """
        session_info = get_session_from_expand(attendee)
        if not session_info:
            return False
        sid = getattr(session_info, "cm_id", None)
        if sid is None:
            return False
        return int(sid) in session_ids

    @staticmethod
    def _snapshots_have_gender_data(snapshots: list[Any]) -> bool:
        """Check if snapshots contain gender count data.

        Old snapshots (pre-migration) will have None for gender fields.
        Returns True only if first snapshot has non-None enrolled_male_count.
        """
        if not snapshots:
            return False
        return getattr(snapshots[0], "enrolled_male_count", None) is not None

    def _gender_data_from_snapshots(
        self,
        ctx: SeasonContext,
        snapshots: list[Any],
        sessions: dict[int, Any],
        ag_parent_map: dict[int, int],
        session_cm_id: int | None,
    ) -> tuple[dict[str, dict[int, list[WeeklyDataPoint]]], dict[int, dict[str, int]]]:
        """Extract per-gender per-session weekly data from snapshot gender counts.

        Returns (gender_per_session, session_gender_totals) where:
        - gender_per_session["M"][sid] = list of WeeklyDataPoint
        - session_gender_totals[sid] = {"M": count, "F": count}
        """
        # Group snapshots by gender -> session -> date with enrolled counts
        gender_session_date: dict[str, dict[int, dict[str, int]]] = {
            "M": defaultdict(dict),
            "F": defaultdict(dict),
        }
        gender_session_cancelled: dict[str, dict[int, dict[str, int]]] = {
            "M": defaultdict(dict),
            "F": defaultdict(dict),
        }

        # Track latest snapshot per session for breakdown
        session_latest: dict[int, tuple[str, int, int]] = {}  # sid -> (date, male, female)

        # First pass: deduplicate — keep latest snapshot per raw session per date.
        raw_gender: dict[tuple[int, str], tuple[int, int, int, int]] = {}
        raw_gender_dt: dict[tuple[int, str], str] = {}
        for snap in snapshots:
            raw_sid = int(snap.session_cm_id)
            snap_dt = snap.snapshot_datetime
            date_str = parse_date_only(snap_dt)
            key = (raw_sid, date_str)
            if key not in raw_gender_dt or snap_dt > raw_gender_dt[key]:
                raw_gender[key] = (
                    int(getattr(snap, "enrolled_male_count", 0) or 0),
                    int(getattr(snap, "enrolled_female_count", 0) or 0),
                    int(getattr(snap, "cancelled_male_count", 0) or 0),
                    int(getattr(snap, "cancelled_female_count", 0) or 0),
                )
                raw_gender_dt[key] = snap_dt

        # Second pass: merge AG children into parent sessions
        for (raw_sid, date_str), (male, female, canc_m, canc_f) in raw_gender.items():
            effective_sid = ag_parent_map.get(raw_sid, raw_sid)
            gender_session_date["M"][effective_sid][date_str] = (
                gender_session_date["M"][effective_sid].get(date_str, 0) + male
            )
            gender_session_date["F"][effective_sid][date_str] = (
                gender_session_date["F"][effective_sid].get(date_str, 0) + female
            )
            gender_session_cancelled["M"][effective_sid][date_str] = (
                gender_session_cancelled["M"][effective_sid].get(date_str, 0) + canc_m
            )
            gender_session_cancelled["F"][effective_sid][date_str] = (
                gender_session_cancelled["F"][effective_sid].get(date_str, 0) + canc_f
            )

            # Track latest snapshot per session for breakdown (accumulate AG)
            prev = session_latest.get(effective_sid)
            if prev is None or date_str >= prev[0]:
                if prev is not None and date_str == prev[0]:
                    session_latest[effective_sid] = (date_str, prev[1] + male, prev[2] + female)
                else:
                    session_latest[effective_sid] = (date_str, male, female)

        # Filter by session_cm_id if specified
        if session_cm_id is not None:
            for gender in ("M", "F"):
                gender_session_date[gender] = {
                    sid: dates for sid, dates in gender_session_date[gender].items() if sid == session_cm_id
                }
                gender_session_cancelled[gender] = {
                    sid: dates for sid, dates in gender_session_cancelled[gender].items() if sid == session_cm_id
                }
            session_latest = {sid: v for sid, v in session_latest.items() if sid == session_cm_id}

        # Filter out sessions not in the sessions dict
        for gender in ("M", "F"):
            gender_session_date[gender] = {
                sid: dates for sid, dates in gender_session_date[gender].items() if sid in sessions
            }
            gender_session_cancelled[gender] = {
                sid: dates for sid, dates in gender_session_cancelled[gender].items() if sid in sessions
            }
        session_latest = {sid: v for sid, v in session_latest.items() if sid in sessions}

        # Build per-session weekly data per gender
        gender_per_session: dict[str, dict[int, list[WeeklyDataPoint]]] = {}
        for gender in ("M", "F"):
            per_session_data: dict[int, list[WeeklyDataPoint]] = {}
            for sid, date_counts in gender_session_date[gender].items():
                date_data: dict[str, dict[str, int]] = {d: {"enrolled": c} for d, c in date_counts.items()}
                cancelled_for_session = gender_session_cancelled[gender].get(sid, {})
                weekly = self._aggregate_snapshots_to_weekly(date_data, cancelled_for_session, ctx)
                per_session_data[sid] = weekly
            gender_per_session[gender] = per_session_data

        session_gender_totals: dict[int, dict[str, int]] = {
            sid: {"M": vals[1], "F": vals[2]} for sid, vals in session_latest.items()
        }

        return gender_per_session, session_gender_totals

    @staticmethod
    def _build_cancellation_daily_per_session(
        date_counts: dict[int, dict[str, int]],
        sessions: dict[int, Any],
        session_cm_id: int | None,
        season_start: date,
        season_end: date | None,
        data_source: str,
        cumulative_input: bool = True,
    ) -> dict[int, list[DailyDataPoint]]:
        """Build per-session daily cancellation DailyDataPoint lists.

        Args:
            date_counts: {session_id: {date_str: count}} - per-session date counts.
            sessions: Known sessions dict (used for filtering).
            session_cm_id: If set, only build for this session.
            season_start: Season start date for day_offset calculation.
            season_end: If set, filter out dates outside [season_start, season_end) (end exclusive).
            data_source: Label for DailyDataPoint.data_source.
            cumulative_input: If True, values in date_counts are cumulative totals
                (daily delta = current - previous). If False, values are daily counts
                (cumulative = running sum).
        """
        per_session_daily: dict[int, list[DailyDataPoint]] = {}
        for sid, date_data in date_counts.items():
            if sid not in sessions:
                continue
            if session_cm_id is not None and sid != session_cm_id:
                continue
            sid_daily_points: list[DailyDataPoint] = []
            prev_c = 0
            cum = 0
            for ds in sorted(date_data.keys()):
                dt = datetime.strptime(ds, "%Y-%m-%d").date()
                if season_end is not None and (dt < season_start or dt >= season_end):
                    continue
                c = date_data[ds]
                if cumulative_input:
                    daily_cancelled = max(c - prev_c, 0)
                    cumulative_val = c
                    prev_c = c
                else:
                    daily_cancelled = c
                    cum += c
                    cumulative_val = cum
                sid_daily_points.append(
                    DailyDataPoint(
                        date=ds,
                        day_offset=(dt - season_start).days,
                        gross_enrolled=0,
                        enrolled=cumulative_val,
                        cancelled=cumulative_val,
                        daily_new=0,
                        daily_cancelled=daily_cancelled,
                        data_source=data_source,
                    )
                )
            if sid_daily_points:
                per_session_daily[sid] = sid_daily_points
        return per_session_daily

    @staticmethod
    def _build_session_curves(
        year: int,
        sessions: dict[int, Any],
        per_session_data: dict[int, list[WeeklyDataPoint]],
    ) -> list[VelocityCurve]:
        """Build per-session VelocityCurves from per_session_data."""
        return [
            VelocityCurve(
                year=year,
                session_cm_id=sid,
                session_name=getattr(sessions.get(sid), "name", f"Session {sid}"),
                gender=None,
                weekly=data,
            )
            for sid, data in sorted(per_session_data.items())
        ]

    async def get_velocity(
        self,
        year: int,
        session_cm_id: int | None = None,
        compare_years: list[int] | None = None,
        session_types: list[str] | None = None,
        split_by_gender: bool = False,
        metric: str = "enrollment",
        today: date | None = None,
        duration: str | None = None,
        gender_basis: GenderBasis = "field",
    ) -> VelocityResponse:
        """Get registration velocity curves with week-over-week data.

        Args:
            metric: 'enrollment' (default) or 'cancellation' to switch curve type.
            gender_basis: what the gender split reads (#2898 answer #78). 'field' (default) is the binary Gender field
                cabins fill by, read from the nightly snapshot's boys/girls counts where it can. 'identity' is gender
                identity in the five groups, always rebuilt from attendee records: the snapshot stores only boys and
                girls, and identity mode never asks it to store more.
        """
        identity = split_by_gender and gender_basis == "identity"
        # Pre-fetch reg dates for dynamic season start
        reg_dates = await self.repo.fetch_registration_dates(year)
        season_start_dt = _compute_season_start(reg_dates, year)
        warnings: list[str] = []

        # If no registration date configured, return empty response with warning
        if season_start_dt is None:
            empty_combined = VelocityCurve(year=year, session_cm_id=None, gender=None, weekly=[])
            warnings.append(
                f"Year {year} has no registration date configured (needs priority_reg_date or early_reg_date)"
            )
            return VelocityResponse(
                year=year,
                # MG-8: no anchor is no pace comparison, never the field's 'same_point' default
                prior_basis="unavailable",
                prior_unavailable_reason="no_registration_anchor",
                season_start="",
                combined=empty_combined,
                by_session=[],
                prior_years=[],
                phase_markers=[],
                warnings=warnings,
                cancelled_to_date=None,
                session_swap_count=0,
            )

        season_end_dt = _season_end(season_start_dt)
        # Fetch sessions for the year
        # ALL of the year's sessions: the resolver needs the main ones to define the
        # teen summer window. It scopes by type, window, duration and the picked
        # session (with its AG cabins); every build below sees only that scope.
        all_sessions = await self.repo.fetch_sessions(year)
        # The pick is (year, session_cm_id): the picker lists `year`'s sessions. Its lineage finds it in every
        # compare year, and a pick of one TLI part reaches every part of a season (2026-10-14 ruling). The compare
        # years' session summaries name their current session by lineage too, and every season's by-session rows put
        # a program's parts on one row (#3550), so it is always loaded.
        lineages = await load_session_lineages(self.repo)
        pick = (
            SessionPick(year=year, cm_id=int(session_cm_id), lineages=lineages) if session_cm_id is not None else None
        )
        scope = resolve_scope_ids(all_sessions, session_types, pick, duration, year=year)
        sessions = {sid: s for sid, s in all_sessions.items() if sid in scope}
        # One row per program, each person counted once on it (#3550): AG cabins fold into their parent and a
        # program's parts into one row, and every curve below reads through this map. Nightly snapshots store counts,
        # not people, so where a season's curve reads them its parts' counts still add up.
        ag_parent_map = lineage_row_map(sessions, lineages, year)
        # The scope IS the pick (every part of it, with its AG cabins), so the curve builders narrow by `sessions`
        # and never by one id: a pick of one part draws the whole program.
        curve_session: int | None = None

        # Ruling 10: "today" is the camp date (9am PT boundary), as Forecast reads it, not the UTC date.
        ref_today = today or get_camp_today()
        # Ruling 11: the early and open dates of THIS season read the prior year through its next day too.
        phase_offsets = phase_clamp_offsets(reg_dates)
        ctx = SeasonContext(year=year, season_start=season_start_dt, season_end=season_end_dt, today=ref_today)

        # Pre-fetch snapshots once for enrollment metric (avoids duplicate fetch
        # when both _build_curves and _build_gender_curves need the same data).
        snapshots: list[Any] | None = None
        if metric != "cancellation":
            # Not filtered by session_cm_id: an AG cabin's snapshot rows carry the AG
            # session's own id, and the picked session's curve folds them in. The
            # scoped ``sessions`` dict does the narrowing.
            snapshots = await self.repo.fetch_enrollment_snapshots(ctx.year)

        # Pre-fetch status transitions once for cancellation metric (avoids duplicate fetch
        # when both _build_cancellation_curves and _build_cancellation_gender_curves need the same data).
        # Fetch with expand_person=True so gender data is available for both consumers
        # (reconstruction only reads session from expand, so extra person data is harmless).
        cancellations: list[Any] | None = None
        if metric == "cancellation":
            cancellations = await self.repo.fetch_status_transitions(
                year, ["cancelled", "withdrawn", "dismissed"], expand_person=True
            )

        # Build curves for the primary year (dispatch by metric type)
        if metric == "cancellation":
            result = await self._build_cancellation_curves(
                ctx, sessions, ag_parent_map, curve_session, cancellations=cancellations
            )
        else:
            result = await self._build_curves(ctx, sessions, ag_parent_map, curve_session, snapshots=snapshots)

        combined = result.combined
        by_session = result.by_session
        cancelled_to_date = result.cancelled_to_date

        # Build gender-split curves if requested
        by_gender: list[VelocityCurve] = []
        session_gender_breakdown: list[SessionGenderBreakdown] = []
        gender_fallback_count = 0
        prior_year_gender_fallback_counts: dict[int, int] = {}
        if identity:
            by_gender, session_gender_breakdown, gender_fallback_count = await self._build_identity_curves(
                ctx,
                sessions,
                ag_parent_map,
                curve_session,
                metric=metric,
                cancellations=cancellations,
                snapshots=snapshots,
            )
        elif split_by_gender:
            if metric == "cancellation":
                by_gender, session_gender_breakdown = await self._build_cancellation_gender_curves(
                    ctx, sessions, ag_parent_map, curve_session, cancellations=cancellations
                )
            else:
                by_gender, session_gender_breakdown = await self._build_gender_curves(
                    ctx,
                    sessions,
                    ag_parent_map,
                    curve_session,
                    combined_daily=combined.daily,
                    snapshots=snapshots,
                )

        gender_history_gaps: list[GenderHistoryGap] = []
        if split_by_gender and metric == "cancellation":
            gender_history_gaps.append(_gender_history_gap(year, cancelled_to_date, by_gender))

        # Build prior year curves
        prior_years: list[PriorYearVelocity] = []
        prior_year_by_gender: list[VelocityCurve] = []
        prior_year_cancelled_to_date: list[PriorYearCancelledSummary] = []
        prior_year_session_summaries: list[PriorYearSessionSummary] = []
        prior_year_season_starts: dict[int, str] = {}

        # Get current year's latest week_number for prior year comparisons
        current_max_wn = combined.weekly[-1].week_number if combined.weekly else None
        # Prior years are compared on the same registration DAY, not the same whole week.
        current_day_offset = combined.daily[-1].day_offset if combined.daily else None
        season_start_date = season_start_dt.date()
        # Owner call 2026-10-26: the TODAY line and the live point end where the comparison does, the
        # day the last summer session starts (same_point.season_end, PM-8), not SEASON_WEEKS after the
        # anchor: one end date for the whole chart.
        comparison_end = await season_end(self.repo, year, season_start_date)
        today_day_offset = (
            (ctx.today - season_start_date).days if season_start_date <= ctx.today < comparison_end else None
        )

        # Each season's own earliest row, never another year's (a pill and a "-" cutoff are per season).
        status_history_start = await self._status_history_start(year) if metric == "cancellation" else None
        prior_history_starts: dict[int, str] = {}

        # PR 5b (#110): only the live season gets a live point; a closed season's line is history.
        live = (
            await self._live_enrollment(year, result, snapshots, ag_parent_map)
            if snapshots and today_day_offset is not None
            else None
        )

        if compare_years:
            for prior_year in compare_years:
                prior_reg_dates = await self.repo.fetch_registration_dates(prior_year)
                prior_season_start = _compute_season_start(prior_reg_dates, prior_year)
                if prior_season_start is None:
                    warnings.append(
                        f"Year {prior_year} has no registration date configured"
                        " (needs priority_reg_date or early_reg_date)"
                    )
                    continue
                prior_year_season_starts[prior_year] = prior_season_start.strftime("%Y-%m-%d")
                prior_season_end = _season_end(prior_season_start)
                prior_all = await self.repo.fetch_sessions(prior_year)
                prior_scope = resolve_scope_ids(prior_all, session_types, pick, duration, year=prior_year)
                prior_sessions = {sid: s for sid, s in prior_all.items() if sid in prior_scope}
                if session_cm_id is not None and not prior_sessions:
                    # "No match means no line": a picked session the prior year does not have (by its
                    # lineage) is absent from the response, never padded with the whole year.
                    continue
                prior_ag_map = lineage_row_map(prior_sessions, lineages, prior_year)
                prior_ctx = SeasonContext(
                    year=prior_year,
                    season_start=prior_season_start,
                    season_end=prior_season_end,
                    today=ref_today,
                )

                if metric == "cancellation":
                    prior_result = await self._build_cancellation_curves(
                        prior_ctx,
                        prior_sessions,
                        prior_ag_map,
                        session_cm_id=curve_session,
                    )
                else:
                    prior_result = await self._build_curves(
                        prior_ctx,
                        prior_sessions,
                        prior_ag_map,
                        session_cm_id=curve_session,
                    )
                # Decision 45: prior registrations are dated the NEXT day, so on the priority day (offset 0)
                # the prior year is read through its second day too. Only the prior side moves.
                at_current_point = _value_at_day_offset(
                    prior_result.combined.daily,
                    None if current_day_offset is None else same_point_offset(current_day_offset, phase_offsets),
                    attrgetter("enrolled"),
                )
                if at_current_point is None and current_max_wn is not None:
                    at_current_point = _value_at_week(prior_result.combined.weekly, current_max_wn)
                prior_years.append(
                    PriorYearVelocity(
                        year=prior_result.combined.year,
                        daily=prior_result.combined.daily,
                        weekly=prior_result.combined.weekly,
                        at_current_point=at_current_point,
                    )
                )

                prior_history_start = await self._status_history_start(prior_year) if metric == "cancellation" else None
                if prior_history_start:
                    prior_history_starts[prior_year] = prior_history_start
                history_from = _history_start_offset(prior_history_start, prior_season_start)

                # Build prior year cancelled summary
                prior_year_cancelled_to_date.append(
                    self._build_prior_cancelled_summary(
                        prior_year,
                        prior_result,
                        current_max_wn,
                        current_day_offset,
                        metric=metric,
                        phase_offsets=phase_offsets,
                        history_from=history_from,
                    )
                )

                # Build prior year session summaries
                # Keyed by the prior season's rows, naming the current season's rows: one summary per program.
                current_by_prior_sid: dict[int, set[int]] = {}
                for prior_sid, current_sids in self._current_session_by_prior_sid(
                    sessions, prior_all, lineages, year, prior_year
                ).items():
                    current_by_prior_sid.setdefault(prior_ag_map.get(prior_sid, prior_sid), set()).update(
                        ag_parent_map.get(sid, sid) for sid in current_sids
                    )
                summaries = self._build_prior_session_summaries(
                    prior_year,
                    prior_result,
                    current_max_wn,
                    current_day_offset,
                    current_by_prior_sid,
                    phase_offsets=phase_offsets,
                    history_from=history_from,
                )
                # PR 12, ruling #97: where each retired embedded session would fold (Today's rule, reused).
                folds_into: dict[int, int] = {}
                for host, folded in fold_embedded_sessions(prior_sessions, set(current_by_prior_sid)).items():
                    current_hosts = current_by_prior_sid.get(host)
                    if current_hosts:
                        folds_into.update(dict.fromkeys(folded, min(current_hosts)))
                for summary in summaries:
                    if summary.session_cm_id is not None:
                        summary.folds_into_session_cm_id = folds_into.get(summary.session_cm_id)
                prior_year_session_summaries.extend(summaries)

                if identity:
                    prior_gender_curves, _, prior_fallbacks = await self._build_identity_curves(
                        prior_ctx, prior_sessions, prior_ag_map, curve_session, metric=metric
                    )
                    prior_year_by_gender.extend(prior_gender_curves)
                    if prior_fallbacks:
                        prior_year_gender_fallback_counts[prior_year] = prior_fallbacks
                elif split_by_gender:
                    if metric == "cancellation":
                        prior_gender_curves, _ = await self._build_cancellation_gender_curves(
                            prior_ctx,
                            prior_sessions,
                            prior_ag_map,
                            session_cm_id=curve_session,
                        )
                    else:
                        prior_gender_curves, _ = await self._build_gender_curves(
                            prior_ctx,
                            prior_sessions,
                            prior_ag_map,
                            session_cm_id=curve_session,
                            combined_daily=prior_result.combined.daily,
                        )
                    prior_year_by_gender.extend(prior_gender_curves)
                if split_by_gender and metric == "cancellation":
                    gender_history_gaps.append(
                        _gender_history_gap(prior_year, prior_result.cancelled_to_date, prior_gender_curves)
                    )

        # K13 (#3207): some points are rebuilt rather than read from the nightly snapshot. The page
        # labels which lines are which from each point's data_source; this says what a rebuild counts.
        if any(p.data_source in ("reconstructed", "mixed") for p in combined.weekly):
            warnings.append(
                "Some points are rebuilt from registration dates (campers registered by that day and not "
                "cancelled by it), not read from the count stored each night."
            )

        # Fetch phase markers (pass reg_dates to avoid double fetch)
        phase_markers = self._build_phase_markers(reg_dates, season_start_dt)

        # Detect session swaps for cancellation metric
        session_swap_count = 0
        if metric == "cancellation":
            all_attendees = await self.repo.fetch_attendees_with_dates(year, session_cm_id=session_cm_id)
            # Filter attendees to duration-scoped sessions so swap count
            # reflects the same scope as the cancellation curves.
            # A swap crosses sessions, so the swap's other half is looked up in the
            # whole type/duration scope, not just the picked session (narrowed below).
            duration_scoped_sids = resolve_scope_ids(all_sessions, session_types, None, duration)
            # A move within a program is no cancellation (#3550), so no swap either: the banner's swaps stay a
            # share of the cancellations the curve counts.
            moved = _enrolled_on_row(all_attendees, ag_parent_map)
            cancelled_atts = [
                a
                for a in all_attendees
                if getattr(a, "status", "") in ("cancelled", "withdrawn", "dismissed")
                and self._attendee_session_in(a, duration_scoped_sids)
                and _row_key(a, ag_parent_map) not in moved
            ]
            enrolled_atts = [
                a
                for a in all_attendees
                if getattr(a, "status", "") == "enrolled" and self._attendee_session_in(a, duration_scoped_sids)
            ]
            swap_pids = detect_session_swaps(cancelled_atts, enrolled_atts)
            if session_cm_id is not None:
                # Filter swap_pids to those with cancellations in the viewed session.
                # `scope` is the resolver's picked-session scope, so the session's
                # AG cabins count with it, as everywhere else on the page.
                picked_sids = scope & duration_scoped_sids
                scoped_pids: set[int] = {
                    int(getattr(a, "person_id", 0)) for a in cancelled_atts if self._attendee_session_in(a, picked_sids)
                }
                swap_pids = swap_pids & scoped_pids
            session_swap_count = len(swap_pids)

        # PR 12, ruling #98: the viewed season decides; the one live rule PR 11 uses, no second one.
        pace = await read_live_same_point(self.repo, year, ref_today)
        pace_basis: Literal["same_point", "final", "unavailable"] = (
            "unavailable" if pace.unavailable is not None else "same_point" if pace.point is not None else "final"
        )

        return VelocityResponse(
            year=year,
            prior_basis=pace_basis,
            prior_unavailable_reason=pace.unavailable,
            season_start=season_start_dt.strftime("%Y-%m-%d"),
            combined=combined,
            by_session=by_session,
            by_gender=by_gender,
            gender_basis="identity" if identity else "field",
            gender_fallback_count=gender_fallback_count,
            gender_history_gaps=gender_history_gaps,
            prior_year_gender_fallback_counts=prior_year_gender_fallback_counts,
            daily=combined.daily,
            weekly=combined.weekly,
            prior_years=prior_years,
            prior_year_by_gender=prior_year_by_gender,
            phase_markers=phase_markers,
            session_gender_breakdown=session_gender_breakdown,
            cancelled_to_date=cancelled_to_date,
            prior_year_cancelled_to_date=prior_year_cancelled_to_date,
            prior_year_session_summaries=prior_year_session_summaries,
            prior_year_season_starts=prior_year_season_starts,
            session_swap_count=session_swap_count,
            live=live,
            warnings=warnings,
            current_day_offset=current_day_offset,
            prior_day_offset=None
            if current_day_offset is None
            else same_point_offset(current_day_offset, phase_offsets),
            today_day_offset=today_day_offset,
            status_history_start=status_history_start,
            prior_year_history_starts=prior_history_starts,
            snapshots_start=await self._snapshots_start() if metric != "cancellation" else None,
        )

    async def _live_enrollment(
        self,
        year: int,
        result: _CurveResult,
        snapshots: list[Any],
        ag_parent_map: dict[int, int],
    ) -> LiveEnrollment | None:
        """PR 5b (#3207): the line's last stored point, re-counted from the attendees table now.

        Only the sessions the last snapshot night counted move, each to its enrolled (status_id 2) count now,
        AG cabins folded into their parent as the line folds them. Every other part of the point (a session
        carried forward from an earlier night, one rebuilt from registration dates) stays as the line has it,
        so with no change since that night the live count IS the stored point. None when the line has no
        snapshot-counted last point, or the attendees cannot be read (the page keeps the stored line).
        """
        last = result.combined.daily[-1] if result.combined.daily else None
        if last is None:
            return None
        counted = {
            sid
            for sid, points in result.by_session_daily.items()
            if points and points[-1].date == last.date and points[-1].data_source == "snapshot"
        }
        stored_at = max(
            (
                str(snap.snapshot_datetime)
                for snap in snapshots
                if parse_date_only(str(snap.snapshot_datetime)) == last.date
                and ag_parent_map.get(int(snap.session_cm_id), int(snap.session_cm_id)) in counted
            ),
            default=None,
        )
        if stored_at is None:
            return None
        try:
            attendees = await self.repo.fetch_attendees(year)
        except Exception:
            logger.warning("Could not read the %d attendees for the live point", year, exc_info=True)
            return None
        now = dict.fromkeys(counted, 0)
        for attendee in attendees:
            session = get_session_from_expand(attendee)
            cm_id = getattr(session, "cm_id", None) if session else None
            if cm_id is None:
                continue
            sid = ag_parent_map.get(int(cm_id), int(cm_id))
            if sid in now:
                now[sid] += 1
        moved = sum(count - result.by_session_daily[sid][-1].enrolled for sid, count in now.items())
        return LiveEnrollment(enrolled=last.enrolled + moved, stored_at=stored_at)

    async def _snapshots_start(self) -> str | None:
        """ISO date of the first nightly snapshot of any year; None when unknown (K13)."""
        try:
            raw = await self.repo.fetch_snapshots_start()
        except Exception:
            logger.warning("Could not read the snapshots start", exc_info=True)
            return None
        return parse_date_only(raw) if isinstance(raw, str) and raw else None

    async def _status_history_start(self, year: int) -> str | None:
        """ISO date of the earliest status-history row of that season; None when unknown."""
        try:
            raw = await self.repo.fetch_status_history_start(year)
        except Exception:
            logger.warning("Could not read the status history start", exc_info=True)
            return None
        return parse_date_only(raw) if isinstance(raw, str) and raw else None

    @staticmethod
    def _current_session_by_prior_sid(
        sessions: dict[int, Any],
        prior_all: dict[int, Any],
        lineages: SessionLineages,
        year: int,
        prior_year: int,
    ) -> dict[int, set[int]]:
        """Map each prior-year session to the current-year sessions it is "the same session" as.

        Walks ``year``'s in-scope non-AG sessions and asks each one's session lineage which
        ``prior_year`` sessions it is (``match_lineage_in_year``). A program that runs in parts
        maps several sessions on one side to one (or several) on the other.
        """
        matched: dict[int, set[int]] = {}
        for sid, s in sorted(sessions.items()):
            if getattr(s, "session_type", None) == "ag":
                continue
            pick = SessionPick(year=year, cm_id=int(sid), lineages=lineages)
            for prior_sid in match_lineage_in_year(prior_all, pick, prior_year):
                matched.setdefault(prior_sid, set()).add(int(sid))
        return matched

    @staticmethod
    def _snapshots_cover_scope(
        snapshots: list[Any],
        sessions: dict[int, Any],
        ag_parent_map: dict[int, int],
        session_cm_id: int | None,
        season_start: datetime,
    ) -> bool:
        """True when every session in scope has snapshots from the season's first week.

        The decision is per session: the snapshot job covers only main, embedded
        and AG sessions (``enrollment_snapshots.go``), so Quest and teen sessions
        never have snapshots. One session's early coverage must not stand in for
        a session that has none — when any in-scope session starts its snapshots
        late or never, the caller takes the hybrid path, which rebuilds each
        session from attendee dates up to that session's own first snapshot.
        """
        first_dates: dict[int, datetime] = {}
        for snap in snapshots:
            dt = datetime.strptime(parse_date_only(snap.snapshot_datetime), "%Y-%m-%d")
            if dt.date() < season_start.date():
                continue
            raw_sid = int(snap.session_cm_id)
            sid = ag_parent_map.get(raw_sid, raw_sid)
            if sid not in first_dates or dt < first_dates[sid]:
                first_dates[sid] = dt

        in_scope = {ag_parent_map.get(sid, sid) for sid in sessions}
        in_scope &= set(sessions)
        if session_cm_id is not None:
            in_scope &= {session_cm_id}

        return all(
            sid in first_dates and _week_start(first_dates[sid], season_start) <= season_start for sid in in_scope
        )

    @staticmethod
    def _recompute_deltas(points: list[WeeklyDataPoint]) -> list[WeeklyDataPoint]:
        """Recompute delta, weekly_new, weekly_cancelled across a concatenated sequence.

        Handles both enrollment mode (has gross_enrolled) and cancellation mode
        (gross_enrolled=0, enrolled tracks cumulative cancelled count).
        """
        result: list[WeeklyDataPoint] = []
        prev_enrolled = 0
        prev_gross = 0
        prev_cancelled_cum = 0

        for p in points:
            delta = p.enrolled - prev_enrolled
            # For cancellation mode (gross_enrolled=0), keep weekly_new/weekly_cancelled as-is
            if p.gross_enrolled == 0:
                result.append(
                    WeeklyDataPoint(
                        week_start=p.week_start,
                        week_end=p.week_end,
                        week_label=p.week_label,
                        week_number=p.week_number,
                        enrolled=p.enrolled,
                        delta=delta,
                        data_source=p.data_source,
                        gross_enrolled=0,
                        weekly_new=0,
                        weekly_cancelled=0,
                        is_partial=p.is_partial,
                        days_in_week=p.days_in_week,
                    )
                )
            else:
                weekly_new = p.gross_enrolled - prev_gross
                weekly_cancelled = (p.gross_enrolled - p.enrolled) - prev_cancelled_cum
                result.append(
                    WeeklyDataPoint(
                        week_start=p.week_start,
                        week_end=p.week_end,
                        week_label=p.week_label,
                        week_number=p.week_number,
                        enrolled=p.enrolled,
                        delta=delta,
                        data_source=p.data_source,
                        gross_enrolled=p.gross_enrolled,
                        weekly_new=weekly_new,
                        weekly_cancelled=weekly_cancelled,
                        is_partial=p.is_partial,
                        days_in_week=p.days_in_week,
                    )
                )
                prev_gross = p.gross_enrolled
                prev_cancelled_cum = p.gross_enrolled - p.enrolled
            prev_enrolled = p.enrolled

        return result

    def _merge_hybrid_curves(
        self,
        recon_by_session: dict[int, list[WeeklyDataPoint]],
        snap_by_session: dict[int, list[WeeklyDataPoint]],
        season_start: datetime,
    ) -> dict[int, list[WeeklyDataPoint]]:
        """Per-session merge: reconstructed points before first snapshot, then snapshot points.

        For each session, find that session's first snapshot week, take reconstructed points
        before it, append all snapshot points, and recompute deltas across the boundary.
        Sessions in only one source use that source as-is.
        """
        all_sids = set(recon_by_session.keys()) | set(snap_by_session.keys())
        merged: dict[int, list[WeeklyDataPoint]] = {}

        for sid in all_sids:
            recon_points = recon_by_session.get(sid, [])
            snap_points = snap_by_session.get(sid, [])

            if not snap_points:
                merged[sid] = recon_points
                continue
            if not recon_points:
                merged[sid] = snap_points
                continue

            # Find this session's first snapshot week
            first_snap_week = _week_start(
                datetime.strptime(snap_points[0].week_start, "%Y-%m-%d"), season_start
            ).strftime("%Y-%m-%d")

            # Take reconstructed points strictly before first snapshot week
            pre_snap = [p for p in recon_points if p.week_start < first_snap_week]

            # Concatenate and recompute deltas
            combined = pre_snap + snap_points
            merged[sid] = self._recompute_deltas(combined)

        return merged

    @staticmethod
    def _merge_hybrid_daily(
        recon_daily: list[DailyDataPoint],
        snap_daily: list[DailyDataPoint],
    ) -> list[DailyDataPoint]:
        """Merge reconstruction and snapshot daily data for hybrid mode.

        Takes reconstruction daily points before the first snapshot date,
        then snapshot daily points from that date onward. Recomputes daily_new
        and daily_cancelled at the boundary so deltas are correct across the
        handoff from reconstruction to snapshots.
        """
        if not snap_daily:
            return recon_daily
        if not recon_daily:
            return snap_daily

        # Find the earliest snapshot date
        first_snap_date = snap_daily[0].date

        # Take reconstruction points strictly before first snapshot
        pre_snap = [dp for dp in recon_daily if dp.date < first_snap_date]

        if not pre_snap:
            # No reconstruction data before snapshots — use snapshot data as-is
            return snap_daily

        # Build merged list: pre-snapshot recon + snapshot points
        merged: list[DailyDataPoint] = list(pre_snap)

        # Recompute daily_new / daily_cancelled at the handoff boundary so that
        # rollup_daily_to_weekly produces correct deltas across the transition.
        prev_gross = pre_snap[-1].gross_enrolled
        prev_cancelled = pre_snap[-1].cancelled

        for dp in snap_daily:
            # Recompute daily_new and daily_cancelled relative to the previous point
            new_daily_new = dp.gross_enrolled - prev_gross
            new_daily_cancelled = dp.cancelled - prev_cancelled

            merged.append(
                DailyDataPoint(
                    date=dp.date,
                    day_offset=dp.day_offset,
                    gross_enrolled=dp.gross_enrolled,
                    enrolled=dp.enrolled,
                    cancelled=dp.cancelled,
                    daily_new=max(new_daily_new, 0),
                    daily_cancelled=max(new_daily_cancelled, 0),
                    daily_new_boys=dp.daily_new_boys,
                    daily_new_girls=dp.daily_new_girls,
                    daily_cancelled_boys=dp.daily_cancelled_boys,
                    daily_cancelled_girls=dp.daily_cancelled_girls,
                    gross_enrolled_boys=dp.gross_enrolled_boys,
                    gross_enrolled_girls=dp.gross_enrolled_girls,
                    enrolled_boys=dp.enrolled_boys,
                    enrolled_girls=dp.enrolled_girls,
                    data_source=dp.data_source,
                )
            )
            prev_gross = dp.gross_enrolled
            prev_cancelled = dp.cancelled

        return merged

    def _merge_hybrid_daily_per_session(
        self,
        recon_by_session_daily: dict[int, list[DailyDataPoint]],
        snap_by_session_daily: dict[int, list[DailyDataPoint]],
    ) -> dict[int, list[DailyDataPoint]]:
        """Per-session daily merge: apply _merge_hybrid_daily independently for each session.

        Each session uses its own first snapshot date as the cutover point, ensuring
        sessions with later snapshot coverage keep their reconstruction daily data
        until their own snapshots begin.
        """
        all_sids = set(recon_by_session_daily.keys()) | set(snap_by_session_daily.keys())
        merged: dict[int, list[DailyDataPoint]] = {}

        for sid in all_sids:
            recon_daily = recon_by_session_daily.get(sid, [])
            snap_daily = snap_by_session_daily.get(sid, [])
            merged[sid] = self._merge_hybrid_daily(recon_daily, snap_daily)

        return merged

    @staticmethod
    def _aggregate_per_session_daily(
        per_session_daily: dict[int, list[DailyDataPoint]],
    ) -> list[DailyDataPoint]:
        """Aggregate per-session daily data into a combined daily series.

        Sums enrolled/cancelled/gross_enrolled across sessions per date with
        carry-forward: if a session has no data point on a given date, its last
        known cumulative values are used. This prevents combined totals from
        dropping when one session has sparser data than another.
        """
        if not per_session_daily:
            return []

        # Build per-session lookup: sid -> {date -> DailyDataPoint}
        session_point_maps: dict[int, dict[str, DailyDataPoint]] = {}
        all_dates: set[str] = set()

        for sid, daily_points in per_session_daily.items():
            point_map: dict[str, DailyDataPoint] = {}
            for dp in daily_points:
                point_map[dp.date] = dp
                all_dates.add(dp.date)
            session_point_maps[sid] = point_map

        if not all_dates:
            return []

        sorted_dates = sorted(all_dates)

        # Track last known cumulative values per session for carry-forward
        last_known: dict[int, DailyDataPoint | None] = dict.fromkeys(per_session_daily)

        result: list[DailyDataPoint] = []
        prev_gross = 0
        prev_cancelled = 0

        for date_str in sorted_dates:
            total_gross = 0
            total_enrolled = 0
            total_cancelled = 0
            sources: set[str] = set()

            for sid, point_map in session_point_maps.items():
                if date_str in point_map:
                    dp = point_map[date_str]
                    last_known[sid] = dp
                    total_gross += dp.gross_enrolled
                    total_enrolled += dp.enrolled
                    total_cancelled += dp.cancelled
                    sources.add(dp.data_source)
                else:
                    # Carry forward last known cumulative values
                    lk = last_known[sid]
                    if lk is not None:
                        total_gross += lk.gross_enrolled
                        total_enrolled += lk.enrolled
                        total_cancelled += lk.cancelled
                        sources.add(lk.data_source)

            daily_new = total_gross - prev_gross
            daily_cancelled = total_cancelled - prev_cancelled
            data_source = (
                "snapshot"
                if sources == {"snapshot"}
                else ("reconstructed" if sources == {"reconstructed"} else "mixed")
            )

            # Compute day_offset from any session that has data on this date
            day_offset = 0
            for sid, point_map in session_point_maps.items():
                if date_str in point_map:
                    day_offset = point_map[date_str].day_offset
                    break

            result.append(
                DailyDataPoint(
                    date=date_str,
                    day_offset=day_offset,
                    gross_enrolled=total_gross,
                    enrolled=total_enrolled,
                    cancelled=total_cancelled,
                    daily_new=max(daily_new, 0),
                    daily_cancelled=max(daily_cancelled, 0),
                    data_source=data_source,
                )
            )
            prev_gross = total_gross
            prev_cancelled = total_cancelled

        return result

    async def _build_curves(
        self,
        ctx: SeasonContext,
        sessions: dict[int, Any],
        ag_parent_map: dict[int, int],
        session_cm_id: int | None,
        snapshots: list[Any] | None = None,
    ) -> _CurveResult:
        """Build combined and per-session velocity curves for a year.

        Uses hybrid mode when snapshots don't cover the full season: reconstruction
        fills pre-snapshot weeks, snapshots cover the rest.
        """
        if snapshots is None:
            snapshots = await self.repo.fetch_enrollment_snapshots(ctx.year)

        if not snapshots:
            return await self._curves_from_reconstruction(ctx, sessions, ag_parent_map, session_cm_id)

        snap_result = self._curves_from_snapshots(ctx, snapshots, sessions, ag_parent_map, session_cm_id)

        # Pure snapshot path only when every in-scope session is covered from the start
        if self._snapshots_cover_scope(snapshots, sessions, ag_parent_map, session_cm_id, ctx.season_start):
            return snap_result

        # Hybrid: need reconstruction for pre-snapshot weeks
        recon_result = await self._curves_from_reconstruction(ctx, sessions, ag_parent_map, session_cm_id)

        # Build per-session data maps from the curve results
        snap_by_session = {c.session_cm_id: c.weekly for c in snap_result.by_session if c.session_cm_id}
        recon_by_session = {c.session_cm_id: c.weekly for c in recon_result.by_session if c.session_cm_id}

        merged_by_session = self._merge_hybrid_curves(recon_by_session, snap_by_session, ctx.season_start)

        # Merge daily data per-session: each session uses its own first snapshot date as cutover
        merged_per_session_daily = self._merge_hybrid_daily_per_session(
            recon_result.by_session_daily, snap_result.by_session_daily
        )
        merged_daily = self._aggregate_per_session_daily(merged_per_session_daily)

        season_start_date = ctx.season_start.date() if isinstance(ctx.season_start, datetime) else ctx.season_start
        season_end_date = ctx.season_end.date() if isinstance(ctx.season_end, datetime) else ctx.season_end
        is_current_season = season_start_date <= ctx.today < season_end_date
        combined_weekly = rollup_daily_to_weekly(merged_daily, season_start_date, is_current_year=is_current_season)

        # Fall back to weekly merge if daily merge produced no data
        if not combined_weekly:
            combined_weekly = self._combine_weekly_curves(merged_by_session)

        combined = VelocityCurve(
            year=ctx.year,
            session_cm_id=session_cm_id,
            session_name=None,
            gender=None,
            weekly=combined_weekly,
            daily=merged_daily,
        )
        by_session = self._build_session_curves(ctx.year, sessions, merged_by_session)

        # "Cancelled to Date" reads the merged curve, so rebuilt sessions (Quests,
        # teens, pre-snapshot weeks) count on the card exactly as they do on the chart.
        return _CurveResult(
            combined=combined,
            by_session=by_session,
            cancelled_to_date=merged_daily[-1].cancelled if merged_daily else snap_result.cancelled_to_date,
            by_session_daily=merged_per_session_daily,
        )

    def _curves_from_snapshots(
        self,
        ctx: SeasonContext,
        snapshots: list[Any],
        sessions: dict[int, Any],
        ag_parent_map: dict[int, int],
        session_cm_id: int | None,
    ) -> _CurveResult:
        """Build curves from enrollment snapshots (fast path)."""
        # Group snapshots by session, merging AG into parent
        session_date_data: dict[int, dict[str, dict[str, int]]] = defaultdict(
            lambda: defaultdict(lambda: {"enrolled": 0})
        )
        # Track cancelled counts per effective session per date (AG children summed into parent after dedup)
        session_date_cancelled: dict[int, dict[str, int]] = defaultdict(lambda: defaultdict(int))

        # First pass: deduplicate — keep latest snapshot per raw session per date.
        # With always-create snapshots, multiple records may exist per session per day.
        raw_latest: dict[tuple[int, str], tuple[int, int]] = {}
        raw_latest_dt: dict[tuple[int, str], str] = {}
        for snap in snapshots:
            raw_sid = int(snap.session_cm_id)
            snap_dt = snap.snapshot_datetime
            date_str = parse_date_only(snap_dt)
            key = (raw_sid, date_str)
            if key not in raw_latest_dt or snap_dt > raw_latest_dt[key]:
                raw_latest[key] = (
                    int(snap.enrolled_count),
                    int(getattr(snap, "cancelled_count", 0) or 0),
                )
                raw_latest_dt[key] = snap_dt

        # Second pass: merge AG children into parent sessions
        for (raw_sid, date_str), (enrolled, cancelled) in raw_latest.items():
            effective_sid = ag_parent_map.get(raw_sid, raw_sid)
            session_date_data[effective_sid][date_str]["enrolled"] += enrolled
            session_date_cancelled[effective_sid][date_str] += cancelled

        # Filter by session if specified
        if session_cm_id is not None:
            session_date_data = {sid: dates for sid, dates in session_date_data.items() if sid == session_cm_id}

        # Filter out sessions not in the sessions dict (excludes non-summer types)
        session_date_data = {sid: d for sid, d in session_date_data.items() if sid in sessions}

        # Aggregate to weekly per session (last snapshot per week wins)
        per_session_data: dict[int, list[WeeklyDataPoint]] = {}

        for sid, date_data in session_date_data.items():
            cancelled_data = session_date_cancelled.get(sid, {})
            weekly = self._aggregate_snapshots_to_weekly(date_data, cancelled_data, ctx)
            per_session_data[sid] = weekly

        # Build combined curve by summing across sessions per week
        combined_data = self._combine_weekly_curves(per_session_data)

        # Build daily data from snapshots (sum across sessions per date)
        season_start_date = ctx.season_start.date() if isinstance(ctx.season_start, datetime) else ctx.season_start
        daily_data = self._snapshots_to_daily(
            session_date_data, session_date_cancelled, season_start_date, ctx.season_end
        )

        # Build per-session daily for hybrid merging
        per_session_daily = self._snapshots_to_daily_per_session(
            session_date_data, session_date_cancelled, season_start_date, ctx.season_end
        )

        # cancelled_to_date: each session's latest in-window cancelled count, summed
        # (the same value the curve ends on, carrying forward a session's last snapshot)
        cancelled_to_date = sum(points[-1].cancelled for points in per_session_daily.values() if points)

        combined = VelocityCurve(
            year=ctx.year,
            session_cm_id=session_cm_id,
            session_name=None,
            gender=None,
            weekly=combined_data,
            daily=daily_data,
        )

        by_session = self._build_session_curves(ctx.year, sessions, per_session_data)

        return _CurveResult(
            combined=combined,
            by_session=by_session,
            cancelled_to_date=cancelled_to_date,
            by_session_daily=per_session_daily,
        )

    def _aggregate_snapshots_to_weekly(
        self,
        date_data: dict[str, dict[str, int]],
        cancelled_data: dict[str, int],
        ctx: SeasonContext,
    ) -> list[WeeklyDataPoint]:
        """Aggregate snapshot data to weekly points (priority_reg_date bucketing, last snapshot per week wins).

        Filters out data before season_start or on/after season_end (exclusive).
        """
        # Bucket by 7-day periods anchored to season_start (= priority_reg_date)
        weekly_data: dict[str, dict[str, int]] = {}
        weekly_cancelled: dict[str, int] = {}

        for date_str, counts in sorted(date_data.items()):
            dt = datetime.strptime(parse_date_only(date_str), "%Y-%m-%d")
            if dt.date() < ctx.season_start.date():
                continue
            if dt.date() >= ctx.season_end.date():
                continue
            bucket = _week_start(dt, ctx.season_start)
            bucket_key = bucket.strftime("%Y-%m-%d")
            # Last snapshot of the week wins (data is sorted by date)
            weekly_data[bucket_key] = counts
            weekly_cancelled[bucket_key] = cancelled_data.get(date_str, 0)

        # Build weekly data points with deltas
        points: list[WeeklyDataPoint] = []
        prev_enrolled = 0
        prev_gross = 0
        prev_cancelled = 0

        for bucket_key in sorted(weekly_data.keys()):
            counts = weekly_data[bucket_key]
            enrolled = counts["enrolled"]
            delta = enrolled - prev_enrolled
            cancelled = weekly_cancelled.get(bucket_key, 0)
            gross = enrolled + cancelled

            bucket_dt = datetime.strptime(bucket_key, "%Y-%m-%d")
            wn = _week_number(bucket_dt, ctx.season_start)
            week_end_date = bucket_dt + timedelta(days=6)
            is_partial, days_in_week = _partial_week_info(bucket_key, today=ctx.today)
            points.append(
                WeeklyDataPoint(
                    week_start=bucket_key,
                    week_end=week_end_date.strftime("%Y-%m-%d"),
                    week_label=_week_label(bucket_dt, ctx.season_start),
                    week_number=wn,
                    enrolled=enrolled,
                    delta=delta,
                    data_source="snapshot",
                    gross_enrolled=gross,
                    weekly_new=gross - prev_gross,
                    weekly_cancelled=cancelled - prev_cancelled,
                    is_partial=is_partial,
                    days_in_week=days_in_week,
                )
            )
            prev_enrolled = enrolled
            prev_gross = gross
            prev_cancelled = cancelled

        return points

    @staticmethod
    def _snapshots_to_daily(
        session_date_data: dict[int, dict[str, dict[str, int]]],
        session_date_cancelled: dict[int, dict[str, int]],
        season_start: date,
        season_end: datetime,
    ) -> list[DailyDataPoint]:
        """Convert deduplicated snapshot data to daily data points.

        Sums enrolled/cancelled across all sessions per date, sorted chronologically.
        Only includes dates within [season_start, season_end).
        """
        # Sum across sessions per date
        combined_dates: dict[str, dict[str, int]] = defaultdict(lambda: {"enrolled": 0, "cancelled": 0})
        for sid, date_data in session_date_data.items():
            for date_str, counts in date_data.items():
                dt = datetime.strptime(parse_date_only(date_str), "%Y-%m-%d")
                if dt.date() < season_start:
                    continue
                if dt.date() >= season_end.date():
                    continue
                combined_dates[date_str]["enrolled"] += counts.get("enrolled", 0)
            # Add cancelled data
            for date_str, canc in session_date_cancelled.get(sid, {}).items():
                dt = datetime.strptime(parse_date_only(date_str), "%Y-%m-%d")
                if dt.date() < season_start:
                    continue
                if dt.date() >= season_end.date():
                    continue
                combined_dates[date_str]["cancelled"] += canc

        if not combined_dates:
            return []

        # Build daily points
        result: list[DailyDataPoint] = []
        prev_cancelled = 0
        prev_gross = 0

        for date_str in sorted(combined_dates.keys()):
            data = combined_dates[date_str]
            enrolled = data["enrolled"]
            cancelled = data["cancelled"]
            gross = enrolled + cancelled
            day_offset = (datetime.strptime(date_str, "%Y-%m-%d").date() - season_start).days

            daily_new = gross - prev_gross
            daily_cancelled = cancelled - prev_cancelled

            result.append(
                DailyDataPoint(
                    date=date_str,
                    day_offset=day_offset,
                    gross_enrolled=gross,
                    enrolled=enrolled,
                    cancelled=cancelled,
                    daily_new=max(daily_new, 0),
                    daily_cancelled=max(daily_cancelled, 0),
                    data_source="snapshot",
                )
            )
            prev_cancelled = cancelled
            prev_gross = gross

        return result

    @staticmethod
    def _snapshots_to_daily_per_session(
        session_date_data: dict[int, dict[str, dict[str, int]]],
        session_date_cancelled: dict[int, dict[str, int]],
        season_start: date,
        season_end: datetime,
    ) -> dict[int, list[DailyDataPoint]]:
        """Build per-session daily data points from snapshot data.

        Like _snapshots_to_daily but returns a dict keyed by session ID instead of
        aggregating across sessions. Used for per-session hybrid daily merging.
        """
        result: dict[int, list[DailyDataPoint]] = {}

        for sid, date_data in session_date_data.items():
            session_dates: dict[str, dict[str, int]] = {}
            for date_str, counts in date_data.items():
                dt = datetime.strptime(parse_date_only(date_str), "%Y-%m-%d")
                if dt.date() < season_start or dt.date() >= season_end.date():
                    continue
                clean_date = dt.strftime("%Y-%m-%d")
                session_dates[clean_date] = {
                    "enrolled": counts.get("enrolled", 0),
                    "cancelled": session_date_cancelled.get(sid, {}).get(date_str, 0),
                }

            if not session_dates:
                continue

            points: list[DailyDataPoint] = []
            prev_gross = 0
            prev_cancelled = 0

            for ds in sorted(session_dates.keys()):
                data = session_dates[ds]
                enrolled = data["enrolled"]
                cancelled = data["cancelled"]
                gross = enrolled + cancelled
                day_offset = (datetime.strptime(ds, "%Y-%m-%d").date() - season_start).days
                daily_new = gross - prev_gross
                daily_cancelled = cancelled - prev_cancelled

                points.append(
                    DailyDataPoint(
                        date=ds,
                        day_offset=day_offset,
                        gross_enrolled=gross,
                        enrolled=enrolled,
                        cancelled=cancelled,
                        daily_new=max(daily_new, 0),
                        daily_cancelled=max(daily_cancelled, 0),
                        data_source="snapshot",
                    )
                )
                prev_gross = gross
                prev_cancelled = cancelled

            result[sid] = points

        return result

    def _combine_weekly_curves(self, per_session_data: dict[int, list[WeeklyDataPoint]]) -> list[WeeklyDataPoint]:
        """Combine per-session weekly curves into a single combined curve.

        For sparse curves (sessions with data only in some weeks), carries
        forward the last known cumulative values for gap weeks. This prevents
        combined totals from dropping when a session has no new activity.
        """
        # Collect all week keys across all sessions
        all_weeks: set[str] = set()
        session_point_map: dict[int, dict[str, WeeklyDataPoint]] = {}
        for sid, data in per_session_data.items():
            point_map: dict[str, WeeklyDataPoint] = {}
            for point in data:
                all_weeks.add(point.week_start)
                point_map[point.week_start] = point
            session_point_map[sid] = point_map

        sorted_weeks = sorted(all_weeks)
        if not sorted_weeks:
            return []

        # Aggregate with carry-forward per session
        week_totals: dict[str, dict[str, int]] = {}
        week_labels: dict[str, str] = {}
        week_ends: dict[str, str] = {}
        data_sources: dict[str, str] = {}
        week_numbers: dict[str, int] = {}
        week_partial: dict[str, bool] = {}
        week_days: dict[str, int] = {}

        for week_key in sorted_weeks:
            totals = {"enrolled": 0, "gross_enrolled": 0, "weekly_new": 0, "weekly_cancelled": 0}

            for sid, point_map in session_point_map.items():
                if week_key in point_map:
                    # Session has data for this week — use actual values
                    point = point_map[week_key]
                    totals["enrolled"] += point.enrolled
                    totals["gross_enrolled"] += point.gross_enrolled
                    totals["weekly_new"] += point.weekly_new
                    totals["weekly_cancelled"] += point.weekly_cancelled
                    week_labels[week_key] = point.week_label
                    week_ends[week_key] = point.week_end
                    data_sources[week_key] = point.data_source
                    week_numbers[week_key] = point.week_number
                    if point.is_partial:
                        week_partial[week_key] = True
                        week_days[week_key] = point.days_in_week
                else:
                    # Session has no data — carry forward cumulative values if session has started
                    last_point = self._find_last_point_before(point_map, week_key, sorted_weeks)
                    if last_point is not None:
                        totals["enrolled"] += last_point.enrolled
                        totals["gross_enrolled"] += last_point.gross_enrolled
                        # weekly_new and weekly_cancelled are 0 for carried-forward weeks

            week_totals[week_key] = totals

        # Build combined points with deltas
        points: list[WeeklyDataPoint] = []
        prev_enrolled = 0

        for week_key in sorted_weeks:
            totals = week_totals[week_key]
            enrolled = totals["enrolled"]
            delta = enrolled - prev_enrolled

            # Compute week_end from week_start if not available from a child point
            we = week_ends.get(week_key)
            if not we:
                ws_dt = datetime.strptime(week_key, "%Y-%m-%d")
                we = (ws_dt + timedelta(days=6)).strftime("%Y-%m-%d")

            points.append(
                WeeklyDataPoint(
                    week_start=week_key,
                    week_end=we,
                    week_label=week_labels.get(week_key, week_key),
                    week_number=week_numbers.get(week_key, 1),
                    enrolled=enrolled,
                    delta=delta,
                    data_source=data_sources.get(week_key, "snapshot"),
                    gross_enrolled=totals["gross_enrolled"],
                    weekly_new=totals["weekly_new"],
                    weekly_cancelled=totals["weekly_cancelled"],
                    is_partial=week_partial.get(week_key, False),
                    days_in_week=week_days.get(week_key, 7),
                )
            )
            prev_enrolled = enrolled

        return points

    @staticmethod
    def _find_last_point_before(
        point_map: dict[str, WeeklyDataPoint], week_key: str, sorted_weeks: list[str]
    ) -> WeeklyDataPoint | None:
        """Find the most recent data point for a session before the given week."""
        for prev_week in reversed(sorted_weeks):
            if prev_week >= week_key:
                continue
            if prev_week in point_map:
                return point_map[prev_week]
        return None

    async def _curves_from_reconstruction(
        self,
        ctx: SeasonContext,
        sessions: dict[int, Any],
        ag_parent_map: dict[int, int],
        session_cm_id: int | None,
    ) -> _CurveResult:
        """Build curves by reconstructing from attendee records.

        Uses effective_date (original registration) for enrollment events and
        enrollment_date (PostDate = status change date) for cancellation events.
        Only enrolled (2), cancelled (32), and withdrawn (256) statuses contribute.
        """
        attendees = _people_once(
            await self.repo.fetch_attendees_with_dates(ctx.year, session_cm_id=session_cm_id), ag_parent_map
        )

        if not attendees:
            empty_combined = VelocityCurve(year=ctx.year, session_cm_id=None, gender=None, weekly=[])
            return _CurveResult(combined=empty_combined, by_session=[], cancelled_to_date=0)

        season_start_date, end_date, is_current_season, has_week0 = await self._reconstruction_window(ctx)

        daily_data, per_session_daily = reconstruct_daily_multi(
            attendees=attendees,
            season_start=season_start_date,
            sessions=sessions,
            end_date=end_date,
            ag_parent_map=ag_parent_map,
            session_cm_id=session_cm_id,
            session_ids=None,
            week0=has_week0,
        )

        # Derive weekly from daily for both combined and per-session curves
        combined_weekly = rollup_daily_to_weekly(daily_data, season_start_date, is_current_year=is_current_season)
        per_session_weekly: dict[int, list[WeeklyDataPoint]] = {
            sid: rollup_daily_to_weekly(pts, season_start_date, is_current_year=is_current_season)
            for sid, pts in per_session_daily.items()
        }

        combined = VelocityCurve(
            year=ctx.year,
            session_cm_id=session_cm_id,
            gender=None,
            weekly=combined_weekly,
            daily=daily_data,
        )

        by_session = self._build_session_curves(ctx.year, sessions, per_session_weekly)
        cancelled_to_date = daily_data[-1].cancelled if daily_data else 0

        return _CurveResult(
            combined=combined,
            by_session=by_session,
            cancelled_to_date=cancelled_to_date,
            by_session_daily=per_session_daily,
        )

    async def _reconstruction_window(self, ctx: SeasonContext) -> tuple[date, date, bool, bool]:
        """(season start, last day rebuilt, whether the season is live, whether anyone registered before the start)."""
        season_start_date = ctx.season_start.date() if isinstance(ctx.season_start, datetime) else ctx.season_start
        season_end_date = ctx.season_end.date() if isinstance(ctx.season_end, datetime) else ctx.season_end
        is_current_season = season_start_date <= ctx.today < season_end_date
        end_date = ctx.today if is_current_season else season_end_date - timedelta(days=1)
        has_week0 = await self.repo.has_pre_anchor_enrollments(ctx.year, season_start_date.strftime("%Y-%m-%d"))
        return season_start_date, end_date, is_current_season, has_week0

    async def _build_identity_curves(
        self,
        ctx: SeasonContext,
        sessions: dict[int, Any],
        ag_parent_map: dict[int, int],
        session_cm_id: int | None,
        *,
        metric: str,
        cancellations: list[Any] | None = None,
        snapshots: list[Any] | None = None,
    ) -> tuple[list[VelocityCurve], list[SessionGenderBreakdown], int]:
        """The gender identity split (#2898 answer #78): one curve per identity group with any campers, in the fixed
        group order (#75 a), the per-session breakdown, and how many campers it counted by the Gender field
        (ruling 58). Enrollment is rebuilt from attendee records the way the pure-reconstruction path is (and Today's
        Pace prior); cancellations read the same status changes the Gender field split reads."""
        if metric == "cancellation":
            return await self._cancellation_split(
                ctx, sessions, ag_parent_map, session_cm_id, cancellations=cancellations, identity=True
            )
        if snapshots is None:
            snapshots = await self.repo.fetch_enrollment_snapshots(ctx.year)
        # The total beside these lines is rebuilt session by session on the hybrid path (_build_curves)
        hybrid_total = bool(snapshots) and not self._snapshots_cover_scope(
            snapshots, sessions, ag_parent_map, session_cm_id, ctx.season_start
        )

        attendees = _people_once(
            await self.repo.fetch_attendees_with_dates(ctx.year, session_cm_id=session_cm_id, expand_person=True),
            ag_parent_map,
        )
        totals: dict[int, dict[str, int]] = defaultdict(lambda: defaultdict(int))
        fallback_pids: set[int] = set()
        for att in attendees:
            session = get_session_from_expand(att)
            status_id = getattr(att, "status_id", 0) or 0
            if not session or status_id not in ENROLLMENT_STATUSES or not get_enrollment_date(att):
                continue
            raw_sid = int(session.cm_id)
            sid = ag_parent_map.get(raw_sid, raw_sid)
            if sid not in sessions or (session_cm_id is not None and sid != session_cm_id):
                continue
            person = get_person_from_expand(att)
            if status_id == 2:
                totals[sid][_identity_group_of(att)] += 1
            if person and counted_by_binary_field(person):
                fallback_pids.add(int(getattr(att, "person_id", 0) or 0))

        season_start_date, end_date, is_current_season, has_week0 = await self._reconstruction_window(ctx)
        # One pass for every group, so the pre-season week squeezes the same way as the total's and the lines add up
        by_group_daily = reconstruct_daily_by_group(
            attendees=attendees,
            group_of=_identity_group_of,
            season_start=season_start_date,
            sessions=sessions,
            end_date=end_date,
            ag_parent_map=ag_parent_map,
            session_cm_id=session_cm_id,
            week0=has_week0,
            squeeze_per_session=hybrid_total,
        )
        curves: list[VelocityCurve] = []
        for group in IDENTITY_GROUPS:
            daily = by_group_daily.get(group)
            if not daily:
                continue
            weekly = rollup_daily_to_weekly(daily, season_start_date, is_current_year=is_current_season)
            curves.append(
                VelocityCurve(year=ctx.year, session_cm_id=session_cm_id, gender=group, weekly=weekly, daily=daily)
            )
        breakdown = self._build_gender_breakdown(sessions, {sid: dict(t) for sid, t in totals.items()}, identity=True)
        return curves, breakdown, len(fallback_pids)

    async def _gender_data_from_reconstruction(
        self,
        ctx: SeasonContext,
        sessions: dict[int, Any],
        ag_parent_map: dict[int, int],
        session_cm_id: int | None,
    ) -> tuple[dict[str, dict[int, list[WeeklyDataPoint]]], dict[int, dict[str, int]]]:
        """Extract per-gender per-session weekly data by reconstructing from attendees.

        Returns (gender_per_session, session_gender_totals) — same shape as
        _gender_data_from_snapshots for hybrid merging.
        """
        attendees = _people_once(
            await self.repo.fetch_attendees_with_dates(ctx.year, session_cm_id=session_cm_id, expand_person=True),
            ag_parent_map,
        )

        gender_per_session: dict[str, dict[int, list[WeeklyDataPoint]]] = {"M": {}, "F": {}}
        session_gender_totals: dict[int, dict[str, int]] = defaultdict(lambda: {"M": 0, "F": 0})

        if not attendees:
            return gender_per_session, dict(session_gender_totals)

        # Group enrollments by gender -> session -> date
        gender_session_daily: dict[str, dict[int, dict[str, int]]] = defaultdict(
            lambda: defaultdict(lambda: defaultdict(int))
        )

        for att in attendees:
            session = get_session_from_expand(att)
            if not session:
                continue

            status_id = getattr(att, "status_id", 0) or 0
            if status_id not in ENROLLMENT_STATUSES:
                continue

            raw_sid = int(session.cm_id)
            effective_sid = ag_parent_map.get(raw_sid, raw_sid)

            person = get_person_from_expand(att)
            gender = extract_gender(person) if person else "Unknown"
            if gender not in ("M", "F"):
                continue

            enroll_date_str = get_enrollment_date(att)
            if not enroll_date_str:
                continue
            dt = datetime.strptime(enroll_date_str, "%Y-%m-%d")
            if dt.date() >= ctx.season_end.date():
                continue
            date_key = dt.strftime("%Y-%m-%d")
            gender_session_daily[gender][effective_sid][date_key] += 1
            # Only count currently enrolled for totals (match snapshot behavior)
            if status_id == 2:
                session_gender_totals[effective_sid][gender] += 1

        # Filter out sessions not in the sessions dict
        for gender in ("M", "F"):
            gender_session_daily[gender] = {
                sid: w for sid, w in gender_session_daily.get(gender, {}).items() if sid in sessions
            }
        session_gender_totals = {sid: t for sid, t in session_gender_totals.items() if sid in sessions}

        # Build per-session weekly data per gender
        for gender in ("M", "F"):
            session_daily = gender_session_daily.get(gender, {})
            if session_cm_id is not None:
                session_daily = {sid: dates for sid, dates in session_daily.items() if sid == session_cm_id}

            gender_per_session[gender] = {
                sid: _daily_counts_to_weekly_points(daily, ctx.season_start, track_gross=True, today=ctx.today)
                for sid, daily in session_daily.items()
            }

        return gender_per_session, dict(session_gender_totals)

    @staticmethod
    def _daily_for_gender(combined_daily: list[DailyDataPoint], gender: str) -> list[DailyDataPoint]:
        """Derive gender-specific daily data from the combined daily curve."""
        if not combined_daily:
            return []
        # Check if combined daily has gender data
        first_with_gender = next((d for d in combined_daily if d.enrolled_boys is not None), None)
        if first_with_gender is None:
            return []

        result: list[DailyDataPoint] = []
        for d in combined_daily:
            if gender == "M":
                result.append(
                    DailyDataPoint(
                        date=d.date,
                        day_offset=d.day_offset,
                        gross_enrolled=d.gross_enrolled_boys or 0,
                        enrolled=d.enrolled_boys or 0,
                        cancelled=(d.gross_enrolled_boys or 0) - (d.enrolled_boys or 0),
                        daily_new=d.daily_new_boys or 0,
                        daily_cancelled=d.daily_cancelled_boys or 0,
                        data_source=d.data_source,
                    )
                )
            else:
                result.append(
                    DailyDataPoint(
                        date=d.date,
                        day_offset=d.day_offset,
                        gross_enrolled=d.gross_enrolled_girls or 0,
                        enrolled=d.enrolled_girls or 0,
                        cancelled=(d.gross_enrolled_girls or 0) - (d.enrolled_girls or 0),
                        daily_new=d.daily_new_girls or 0,
                        daily_cancelled=d.daily_cancelled_girls or 0,
                        data_source=d.data_source,
                    )
                )
        return result

    def _assemble_gender_curves(
        self,
        year: int,
        session_cm_id: int | None,
        sessions: dict[int, Any],
        gender_per_session: dict[str, dict[int, list[WeeklyDataPoint]]],
        session_gender_totals: dict[int, dict[str, int]],
        combined_daily: list[DailyDataPoint] | None = None,
    ) -> tuple[list[VelocityCurve], list[SessionGenderBreakdown]]:
        """Assemble final gender curves and breakdown from intermediate per-session data."""
        curves: list[VelocityCurve] = []
        for gender in ("M", "F"):
            combined = self._combine_weekly_curves(gender_per_session.get(gender, {}))
            daily = self._daily_for_gender(combined_daily or [], gender)
            curves.append(
                VelocityCurve(
                    year=year,
                    session_cm_id=session_cm_id,
                    gender=gender,
                    weekly=combined,
                    daily=daily,
                )
            )
        breakdown = self._build_gender_breakdown(sessions, session_gender_totals)
        return curves, breakdown

    async def _build_gender_curves(
        self,
        ctx: SeasonContext,
        sessions: dict[int, Any],
        ag_parent_map: dict[int, int],
        session_cm_id: int | None,
        combined_daily: list[DailyDataPoint] | None = None,
        snapshots: list[Any] | None = None,
    ) -> tuple[list[VelocityCurve], list[SessionGenderBreakdown]]:
        """Build gender-split velocity curves with hybrid snapshot/reconstruction support.

        Three-way dispatch matching _build_curves:
        1. No gender data in snapshots → pure reconstruction
        2. Snapshots cover full season → pure snapshot fast path
        3. Snapshots start mid-season → hybrid (reconstruction pre-snapshot + snapshots post)
        """
        if snapshots is None:
            snapshots = await self.repo.fetch_enrollment_snapshots(ctx.year)

        if not snapshots or not self._snapshots_have_gender_data(snapshots):
            # No gender data → pure reconstruction
            gps, totals = await self._gender_data_from_reconstruction(ctx, sessions, ag_parent_map, session_cm_id)
            return self._assemble_gender_curves(
                ctx.year, session_cm_id, sessions, gps, totals, combined_daily=combined_daily
            )

        snap_gps, snap_totals = self._gender_data_from_snapshots(ctx, snapshots, sessions, ag_parent_map, session_cm_id)

        # Pure snapshot path only when every in-scope session is covered from the start
        if self._snapshots_cover_scope(snapshots, sessions, ag_parent_map, session_cm_id, ctx.season_start):
            return self._assemble_gender_curves(
                ctx.year, session_cm_id, sessions, snap_gps, snap_totals, combined_daily=combined_daily
            )

        # Hybrid: reconstruction pre-snapshot + snapshots post
        recon_gps, _recon_totals = await self._gender_data_from_reconstruction(
            ctx, sessions, ag_parent_map, session_cm_id
        )

        merged_gps: dict[str, dict[int, list[WeeklyDataPoint]]] = {}
        for gender in ("M", "F"):
            merged_gps[gender] = self._merge_hybrid_curves(
                recon_gps.get(gender, {}), snap_gps.get(gender, {}), ctx.season_start
            )

        # Use snapshot totals for breakdown (latest actual counts)
        return self._assemble_gender_curves(
            ctx.year, session_cm_id, sessions, merged_gps, snap_totals, combined_daily=combined_daily
        )

    async def _build_cancellation_curves(
        self,
        ctx: SeasonContext,
        sessions: dict[int, Any],
        ag_parent_map: dict[int, int],
        session_cm_id: int | None,
        cancellations: list[Any] | None = None,
    ) -> _CurveResult:
        """Build cancellation velocity curves (cumulative cancelled count over time).

        Uses hybrid mode when snapshots don't cover the full season: reconstruction
        fills pre-snapshot weeks, snapshots cover the rest.
        """
        snapshots = await self.repo.fetch_enrollment_snapshots(ctx.year)

        if not snapshots:
            return await self._cancellation_curves_from_reconstruction(
                ctx, sessions, ag_parent_map, session_cm_id, cancellations=cancellations
            )

        snap_result = self._cancellation_curves_from_snapshots(ctx, snapshots, sessions, ag_parent_map, session_cm_id)

        # Pure snapshot path only when every in-scope session is covered from the start
        if self._snapshots_cover_scope(snapshots, sessions, ag_parent_map, session_cm_id, ctx.season_start):
            return snap_result

        # Hybrid: need reconstruction for pre-snapshot weeks
        recon_result = await self._cancellation_curves_from_reconstruction(
            ctx, sessions, ag_parent_map, session_cm_id, cancellations=cancellations
        )

        snap_by_session = {c.session_cm_id: c.weekly for c in snap_result.by_session if c.session_cm_id}
        recon_by_session = {c.session_cm_id: c.weekly for c in recon_result.by_session if c.session_cm_id}

        merged_by_session = self._merge_hybrid_curves(recon_by_session, snap_by_session, ctx.season_start)

        # Merge daily data per-session for hybrid cancellation curves
        merged_per_session_daily = self._merge_hybrid_daily_per_session(
            recon_result.by_session_daily, snap_result.by_session_daily
        )
        merged_daily = self._aggregate_per_session_daily(merged_per_session_daily)

        combined_data = self._combine_weekly_curves(merged_by_session)
        combined = VelocityCurve(
            year=ctx.year, session_cm_id=session_cm_id, gender=None, weekly=combined_data, daily=merged_daily
        )
        by_session = self._build_session_curves(ctx.year, sessions, merged_by_session)

        cancelled_to_date = combined_data[-1].enrolled if combined_data else 0

        return _CurveResult(
            combined=combined,
            by_session=by_session,
            cancelled_to_date=cancelled_to_date,
            by_session_daily=merged_per_session_daily,
        )

    def _cancellation_curves_from_snapshots(
        self,
        ctx: SeasonContext,
        snapshots: list[Any],
        sessions: dict[int, Any],
        ag_parent_map: dict[int, int],
        session_cm_id: int | None,
    ) -> _CurveResult:
        """Build cancellation curves from snapshot cancelled_count field."""
        # Group by session, merging AG — accumulate cancelled per date
        session_date_cancelled: dict[int, dict[str, int]] = defaultdict(lambda: defaultdict(int))

        # First: dedup per raw session per date (keep latest by timestamp)
        raw_cancelled: dict[tuple[int, str], int] = {}
        raw_cancelled_dt: dict[tuple[int, str], str] = {}
        for snap in snapshots:
            raw_sid = int(snap.session_cm_id)
            snap_dt = snap.snapshot_datetime
            date_str = parse_date_only(snap_dt)
            cancelled = int(getattr(snap, "cancelled_count", 0) or 0)
            key = (raw_sid, date_str)
            if key not in raw_cancelled_dt or snap_dt > raw_cancelled_dt[key]:
                raw_cancelled[key] = cancelled
                raw_cancelled_dt[key] = snap_dt

        # Second: merge AG children into parent sessions (sum, not max)
        for (raw_sid, date_str), cancelled in raw_cancelled.items():
            effective_sid = ag_parent_map.get(raw_sid, raw_sid)
            current = session_date_cancelled[effective_sid].get(date_str, 0)
            session_date_cancelled[effective_sid][date_str] = current + cancelled

        if session_cm_id is not None:
            session_date_cancelled = {sid: d for sid, d in session_date_cancelled.items() if sid == session_cm_id}
        session_date_cancelled = {sid: d for sid, d in session_date_cancelled.items() if sid in sessions}

        # Aggregate to weekly per session (last snapshot per week wins)
        per_session_data: dict[int, list[WeeklyDataPoint]] = {}

        for sid, date_data in session_date_cancelled.items():
            weekly_data: dict[str, int] = {}
            for date_str, cancelled in sorted(date_data.items()):
                dt = datetime.strptime(parse_date_only(date_str), "%Y-%m-%d")
                if dt.date() < ctx.season_start.date() or dt.date() >= ctx.season_end.date():
                    continue
                bucket = _week_start(dt, ctx.season_start)
                bucket_key = bucket.strftime("%Y-%m-%d")
                weekly_data[bucket_key] = cancelled  # Last wins

            points: list[WeeklyDataPoint] = []
            prev_val = 0
            for bucket_key in sorted(weekly_data.keys()):
                val = weekly_data[bucket_key]
                delta = val - prev_val
                bucket_dt = datetime.strptime(bucket_key, "%Y-%m-%d")
                wn = _week_number(bucket_dt, ctx.season_start)
                week_end_date = bucket_dt + timedelta(days=6)
                is_partial, days_in_week = _partial_week_info(bucket_key, today=ctx.today)
                points.append(
                    WeeklyDataPoint(
                        week_start=bucket_key,
                        week_end=week_end_date.strftime("%Y-%m-%d"),
                        week_label=_week_label(bucket_dt, ctx.season_start),
                        week_number=wn,
                        enrolled=val,
                        delta=delta,
                        data_source="snapshot",
                        gross_enrolled=0,
                        weekly_new=0,
                        weekly_cancelled=0,
                        is_partial=is_partial,
                        days_in_week=days_in_week,
                    )
                )
                prev_val = val
            per_session_data[sid] = points

        combined_data = self._combine_weekly_curves(per_session_data)

        # Build daily data from snapshot cancellation counts
        season_start_date = ctx.season_start.date() if isinstance(ctx.season_start, datetime) else ctx.season_start
        daily_data: list[DailyDataPoint] = []
        combined_dates: dict[str, int] = defaultdict(int)
        for sid, date_data in session_date_cancelled.items():
            if sid not in sessions:
                continue
            if session_cm_id is not None and sid != session_cm_id:
                continue
            for date_str, cancelled in date_data.items():
                dt = datetime.strptime(date_str, "%Y-%m-%d")
                if dt.date() < season_start_date or dt.date() >= ctx.season_end.date():
                    continue
                combined_dates[date_str] += cancelled

        prev_cancelled = 0
        for date_str in sorted(combined_dates.keys()):
            cancelled = combined_dates[date_str]
            day_offset = (datetime.strptime(date_str, "%Y-%m-%d").date() - season_start_date).days
            daily_cancelled = cancelled - prev_cancelled
            daily_data.append(
                DailyDataPoint(
                    date=date_str,
                    day_offset=day_offset,
                    gross_enrolled=0,
                    enrolled=cancelled,
                    cancelled=cancelled,
                    daily_new=0,
                    daily_cancelled=max(daily_cancelled, 0),
                    data_source="snapshot",
                )
            )
            prev_cancelled = cancelled

        # Build per-session daily data for hybrid merging
        season_end_date = ctx.season_end.date() if isinstance(ctx.season_end, datetime) else ctx.season_end
        per_session_daily = self._build_cancellation_daily_per_session(
            date_counts=session_date_cancelled,
            sessions=sessions,
            session_cm_id=session_cm_id,
            season_start=season_start_date,
            season_end=season_end_date,
            data_source="snapshot",
            cumulative_input=True,
        )

        combined = VelocityCurve(
            year=ctx.year, session_cm_id=session_cm_id, gender=None, weekly=combined_data, daily=daily_data
        )

        # cancelled_to_date = final combined cancelled count
        cancelled_to_date = combined_data[-1].enrolled if combined_data else 0

        by_session = self._build_session_curves(ctx.year, sessions, per_session_data)

        return _CurveResult(
            combined=combined,
            by_session=by_session,
            cancelled_to_date=cancelled_to_date,
            by_session_daily=per_session_daily,
        )

    async def _cancellation_curves_from_reconstruction(
        self,
        ctx: SeasonContext,
        sessions: dict[int, Any],
        ag_parent_map: dict[int, int],
        session_cm_id: int | None,
        cancellations: list[Any] | None = None,
    ) -> _CurveResult:
        """Build cancellation curves from status_transitions (reconstruction fallback)."""
        if cancellations is None:
            cancellations = await self.repo.fetch_status_transitions(ctx.year, ["cancelled", "withdrawn", "dismissed"])

        cancellations = _cancelled_once(cancellations, ag_parent_map, await self._enrolled_on_rows(ctx, ag_parent_map))
        if not cancellations:
            empty = VelocityCurve(year=ctx.year, session_cm_id=None, gender=None, weekly=[])
            return _CurveResult(combined=empty, by_session=[], cancelled_to_date=0)

        # Group cancellations by session and bucket by Monday
        session_weekly_cancels: dict[int, dict[str, int]] = defaultdict(lambda: defaultdict(int))
        session_daily_cancels: dict[int, dict[str, int]] = defaultdict(lambda: defaultdict(int))
        total_count = 0

        for cancel in cancellations:
            session = get_session_from_expand(cancel)
            if not session:
                continue
            raw_sid = int(session.cm_id)
            effective_sid = ag_parent_map.get(raw_sid, raw_sid)
            if effective_sid not in sessions:
                continue
            if session_cm_id is not None and effective_sid != session_cm_id:
                continue

            dt = datetime.strptime(parse_date_only(cancel.detected_at), "%Y-%m-%d")
            if dt.date() < ctx.season_start.date() or dt.date() >= ctx.season_end.date():
                continue
            bucket = _week_start(dt, ctx.season_start)
            bucket_key = bucket.strftime("%Y-%m-%d")
            session_weekly_cancels[effective_sid][bucket_key] += 1
            date_key = dt.strftime("%Y-%m-%d")
            session_daily_cancels[effective_sid][date_key] += 1
            total_count += 1

        # Build cumulative curves per session
        per_session_data: dict[int, list[WeeklyDataPoint]] = {}

        for sid, weekly_counts in session_weekly_cancels.items():
            cumulative = 0
            points: list[WeeklyDataPoint] = []
            for bucket_key in sorted(weekly_counts.keys()):
                cumulative += weekly_counts[bucket_key]
                prev_val = points[-1].enrolled if points else 0
                delta = cumulative - prev_val
                bucket_dt = datetime.strptime(bucket_key, "%Y-%m-%d")
                wn = _week_number(bucket_dt, ctx.season_start)
                week_end_date = bucket_dt + timedelta(days=6)
                is_partial, days_in_week = _partial_week_info(bucket_key, today=ctx.today)
                points.append(
                    WeeklyDataPoint(
                        week_start=bucket_key,
                        week_end=week_end_date.strftime("%Y-%m-%d"),
                        week_label=_week_label(bucket_dt, ctx.season_start),
                        week_number=wn,
                        enrolled=cumulative,
                        delta=delta,
                        data_source="reconstructed",
                        gross_enrolled=0,
                        weekly_new=0,
                        weekly_cancelled=0,
                        is_partial=is_partial,
                        days_in_week=days_in_week,
                    )
                )
            per_session_data[sid] = points

        combined_data = self._combine_weekly_curves(per_session_data)

        # Build daily data from reconstruction cancellation counts
        season_start_date = ctx.season_start.date() if isinstance(ctx.season_start, datetime) else ctx.season_start
        combined_daily_counts: dict[str, int] = defaultdict(int)
        for sid in session_daily_cancels:
            if sid not in sessions:
                continue
            if session_cm_id is not None and sid != session_cm_id:
                continue
            for date_str, count in session_daily_cancels[sid].items():
                combined_daily_counts[date_str] += count

        daily_data: list[DailyDataPoint] = []
        cumulative = 0
        for date_str in sorted(combined_daily_counts.keys()):
            count = combined_daily_counts[date_str]
            cumulative += count
            day_offset = (datetime.strptime(date_str, "%Y-%m-%d").date() - season_start_date).days
            daily_data.append(
                DailyDataPoint(
                    date=date_str,
                    day_offset=day_offset,
                    gross_enrolled=0,
                    enrolled=cumulative,
                    cancelled=cumulative,
                    daily_new=0,
                    daily_cancelled=count,
                    data_source="reconstructed",
                )
            )

        # Build per-session daily data for hybrid merging
        per_session_daily = self._build_cancellation_daily_per_session(
            date_counts=session_daily_cancels,
            sessions=sessions,
            session_cm_id=session_cm_id,
            season_start=season_start_date,
            season_end=None,
            data_source="reconstructed",
            cumulative_input=False,
        )

        combined = VelocityCurve(
            year=ctx.year, session_cm_id=session_cm_id, gender=None, weekly=combined_data, daily=daily_data
        )

        by_session = self._build_session_curves(ctx.year, sessions, per_session_data)

        return _CurveResult(
            combined=combined,
            by_session=by_session,
            cancelled_to_date=total_count,
            by_session_daily=per_session_daily,
        )

    async def _enrolled_on_rows(self, ctx: SeasonContext, ag_parent_map: dict[int, int]) -> set[tuple[int, int]]:
        """Who holds an enrolled record on each row of the season: their cancellations there are moves (#3550)."""
        return _enrolled_on_row(await self.repo.fetch_attendees_with_dates(ctx.year), ag_parent_map)

    async def _build_cancellation_gender_curves(
        self,
        ctx: SeasonContext,
        sessions: dict[int, Any],
        ag_parent_map: dict[int, int],
        session_cm_id: int | None,
        cancellations: list[Any] | None = None,
    ) -> tuple[list[VelocityCurve], list[SessionGenderBreakdown]]:
        """Build Gender field (M/F) cancellation velocity curves from status transitions.

        Returns (gender_curves, session_gender_breakdown).
        """
        curves, breakdown, _ = await self._cancellation_split(
            ctx, sessions, ag_parent_map, session_cm_id, cancellations=cancellations, identity=False
        )
        return curves, breakdown

    async def _cancellation_split(
        self,
        ctx: SeasonContext,
        sessions: dict[int, Any],
        ag_parent_map: dict[int, int],
        session_cm_id: int | None,
        *,
        cancellations: list[Any] | None,
        identity: bool,
    ) -> tuple[list[VelocityCurve], list[SessionGenderBreakdown], int]:
        """Cancellation curves split by the Gender field (always both M and F) or by gender identity group (each
        group with any cancellations, #2898 answer #78), the breakdown, and the identity split's Gender field count."""
        if cancellations is None:
            cancellations = await self.repo.fetch_status_transitions(
                ctx.year, ["cancelled", "withdrawn", "dismissed"], expand_person=True
            )

        cancellations = _cancelled_once(cancellations, ag_parent_map, await self._enrolled_on_rows(ctx, ag_parent_map))
        if not cancellations:
            return [], [], 0

        # Group cancellations by gender -> session -> date
        gender_session_daily: dict[str, dict[int, dict[str, int]]] = defaultdict(
            lambda: defaultdict(lambda: defaultdict(int))
        )
        session_gender_totals: dict[int, dict[str, int]] = defaultdict(
            lambda: defaultdict(int) if identity else {"M": 0, "F": 0}
        )
        fallback_pids: set[int] = set()

        for cancel in cancellations:
            session = get_session_from_expand(cancel)
            if not session:
                continue

            raw_sid = int(session.cm_id)
            effective_sid = ag_parent_map.get(raw_sid, raw_sid)
            if effective_sid not in sessions:
                continue
            if session_cm_id is not None and effective_sid != session_cm_id:
                continue

            person = get_person_from_expand(cancel)
            if identity:
                gender = identity_group(extract_gender_identity(person)) if person else NO_ANSWER
            else:
                gender = extract_gender(person) if person else "Unknown"
                if gender not in ("M", "F"):
                    continue

            dt = datetime.strptime(parse_date_only(cancel.detected_at), "%Y-%m-%d")
            if dt.date() < ctx.season_start.date() or dt.date() >= ctx.season_end.date():
                continue
            date_key = dt.strftime("%Y-%m-%d")
            gender_session_daily[gender][effective_sid][date_key] += 1
            session_gender_totals[effective_sid][gender] += 1
            if identity and person and counted_by_binary_field(person):
                fallback_pids.add(int(getattr(cancel, "person_id", 0) or 0))

        keys = [g for g in IDENTITY_GROUPS if gender_session_daily.get(g)] if identity else ["M", "F"]
        season_start_date = ctx.season_start.date() if isinstance(ctx.season_start, datetime) else ctx.season_start
        season_end_date = ctx.season_end.date() if isinstance(ctx.season_end, datetime) else ctx.season_end
        last_day = (
            ctx.today if season_start_date <= ctx.today < season_end_date else season_end_date - timedelta(days=1)
        )
        gender_curves: list[VelocityCurve] = []
        for gender in keys:
            session_daily = gender_session_daily.get(gender, {})
            per_session_data: dict[int, list[WeeklyDataPoint]] = {
                sid: _daily_counts_to_weekly_points(daily, ctx.season_start, today=ctx.today)
                for sid, daily in session_daily.items()
            }
            gender_curves.append(
                VelocityCurve(
                    year=ctx.year,
                    session_cm_id=session_cm_id,
                    gender=gender,
                    weekly=self._combine_weekly_curves(per_session_data),
                    # The daily chart's line (#78): without it the daily view drew no gender lines at all
                    daily=_cumulative_cancellation_daily(session_daily, season_start_date, last_day),
                )
            )

        breakdown = self._build_gender_breakdown(
            sessions, {sid: dict(t) for sid, t in session_gender_totals.items()}, identity=identity
        )
        return gender_curves, breakdown, len(fallback_pids)

    def _build_prior_cancelled_summary(
        self,
        prior_year: int,
        prior_result: _CurveResult,
        current_max_wn: int | None,
        current_day_offset: int | None = None,
        metric: str = "enrollment",
        phase_offsets: tuple[int, ...] = (0,),
        history_from: int | None = None,
    ) -> PriorYearCancelledSummary:
        """Build cancelled summary for a prior year.

        Enrollment metric: counts come from attendee reconstruction, so they are always
        real. Cancellation metric: they come from status history, and a year whose curve
        is empty has no history to count, so both counts are None, never a zero.
        """
        combined = prior_result.combined
        if metric == "cancellation" and not combined.daily and not combined.weekly:
            return PriorYearCancelledSummary(
                year=prior_year,
                cancelled_at_current_week=None,
                cancelled_final=None,
                has_cancellation_data=False,
            )

        # Cancellation curves carry the cumulative cancelled count in `enrolled`.
        read_daily = attrgetter("enrolled") if metric == "cancellation" else attrgetter("cancelled")
        # Decision 45: the prior year's priority day spans two dates (next-day batch dating).
        prior_offset = None if current_day_offset is None else same_point_offset(current_day_offset, phase_offsets)
        if _before_history(prior_offset, history_from):
            return PriorYearCancelledSummary(
                year=prior_year, cancelled_at_current_week=None, cancelled_final=prior_result.cancelled_to_date
            )
        cancelled_at_current_week = _value_at_day_offset(combined.daily, prior_offset, read_daily)
        if cancelled_at_current_week is None and current_max_wn is not None and combined.weekly:
            if metric == "cancellation":
                cancelled_at_current_week = _value_at_week(combined.weekly, current_max_wn)
            else:
                # Enrollment curves: cumulative cancelled = gross registered - net enrolled.
                cancelled_at_current_week = _value_at_week(
                    combined.weekly, current_max_wn, read=lambda p: p.gross_enrolled - p.enrolled
                )

        return PriorYearCancelledSummary(
            year=prior_year,
            cancelled_at_current_week=cancelled_at_current_week,
            cancelled_final=prior_result.cancelled_to_date,
        )

    def _build_prior_session_summaries(
        self,
        prior_year: int,
        prior_result: _CurveResult,
        current_max_wn: int | None,
        current_day_offset: int | None = None,
        current_by_prior_sid: dict[int, set[int]] | None = None,
        phase_offsets: tuple[int, ...] = (0,),
        history_from: int | None = None,
    ) -> list[PriorYearSessionSummary]:
        """Build per-session summaries for a prior year.

        ``enrolled_at_current_week`` is read on the same registration day as the current
        year's latest point from the session's daily curve (the cancellation curve keeps
        its cumulative cancelled in ``enrolled`` too); a session with no daily curve
        falls back to the week lookup.
        """
        summaries: list[PriorYearSessionSummary] = []
        current_by_prior_sid = current_by_prior_sid or {}

        for curve in prior_result.by_session:
            if not curve.weekly:
                continue

            final_enrolled = curve.weekly[-1].enrolled

            sid = curve.session_cm_id
            # Decision 45: the prior year's priority day spans two dates (next-day batch dating).
            prior_offset = None if current_day_offset is None else same_point_offset(current_day_offset, phase_offsets)
            enrolled_at_current_week = _value_at_day_offset(
                prior_result.by_session_daily.get(sid, []) if sid is not None else [],
                prior_offset,
                attrgetter("enrolled"),
            )
            if _before_history(prior_offset, history_from):
                enrolled_at_current_week = None
            elif enrolled_at_current_week is None and current_max_wn is not None:
                enrolled_at_current_week = _value_at_week(curve.weekly, current_max_wn)

            summaries.append(
                PriorYearSessionSummary(
                    year=prior_year,
                    session_name=curve.session_name,
                    session_cm_id=sid,
                    # The field names one current row (a program run in parts is one row, `lineage_row_map`).
                    current_session_cm_id=min(current_by_prior_sid[sid]) if sid in current_by_prior_sid else None,
                    enrolled_at_current_week=enrolled_at_current_week,
                    final_enrolled=final_enrolled,
                )
            )

        return summaries

    def _build_phase_markers(self, reg_dates: dict[str, str], season_start: datetime) -> list[PhaseMarker]:
        """Build registration phase markers from config.

        week_number is computed directly from season start (no Monday snapping).
        """
        markers: list[PhaseMarker] = []
        for config_key, (phase, label) in PHASE_KEY_MAP.items():
            date_str = reg_dates.get(config_key)
            if date_str:
                dt = datetime.strptime(parse_date_only(date_str), "%Y-%m-%d")
                wn = _week_number(dt, season_start)
                markers.append(PhaseMarker(phase=phase, date=dt.strftime("%Y-%m-%d"), label=label, week_number=wn))

        return markers
