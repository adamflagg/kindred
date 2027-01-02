"""Velocity service - business logic for registration velocity curves.

Every season, this one included, is rebuilt from its records. The enrollment metric carries two counts, never one taken
from the other (owner, 2026-12-22): applications, each camper once on the day they applied (``applications.py``), and
the camper-sessions enrolled on each day, as Session fill and Forecast count them (``day_enrolled.py``). The
cancellation metric counts the camper-sessions cancelled by each day.
"""

from __future__ import annotations

import asyncio
from collections import defaultdict
from collections.abc import Callable, Collection, Iterable
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from functools import partial
from operator import attrgetter
from typing import TYPE_CHECKING, Any, Literal

from api.schemas.not_compared import SeasonsNotCompared
from api.schemas.velocity import (
    DailyDataPoint,
    GenderBasis,
    GenderHistoryGap,
    PhaseMarker,
    PriorSessionPart,
    PriorYearCancelledSummary,
    PriorYearSessionSummary,
    PriorYearVelocity,
    SessionGenderBreakdown,
    ThisYearBeside,
    VelocityCurve,
    VelocityResponse,
    WeeklyDataPoint,
)
from api.services.applications import applied_on, is_applicant, synced_live
from api.services.camp_calendar import (
    REGISTRATION_TIERS,
    SEASON_WEEKS,
    format_week_date_range,
    get_camp_today,
    pacific_day,
)
from api.services.day_enrolled import by_day_enrolled
from api.services.extractors import counted_by_binary_field, extract_gender, extract_gender_identity
from api.services.reconstruction import (
    ENROLLMENT_STATUSES,
    LEFT_STATUSES,
    cancelled_day,
    get_enrollment_date,
    parse_date_only,
    people_once,
    registered_day,
    row_key,
)
from api.services.same_point import read_live_same_point, season_end
from api.services.season_pairing import (
    REPEATS_NAME,
    pair_season,
    scope_across_seasons,
    season_ran_length,
    season_ran_teens_of_length,
    seasons_not_compared,
    with_ag,
)
from api.services.session_lineage_loader import load_session_lineages
from api.utils.retired import is_retired
from api.utils.session_metrics import (
    Picked,
    SessionPick,
    build_ag_parent_map,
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
    enrolled_before = 0

    for week_num in sorted(buckets.keys()):
        points = buckets[week_num]
        last = points[-1]

        # Week start/end dates (idealized bucket boundaries)
        week_start_date = season_start + timedelta(days=(week_num - 1) * 7)
        week_end_date = season_start + timedelta(days=week_num * 7 - 1)

        week_label = _week_label(week_start_date, season_start)

        # Aggregations
        is_partial = is_current_year and week_num == max_week and len(points) < 7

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
                weekly_new=sum(dp.daily_new for dp in points),
                weekly_enrolled=sum(dp.daily_enrolled for dp in points),
                weekly_cancelled=sum(dp.daily_cancelled for dp in points),
                delta=last.enrolled - enrolled_before,
            )
        )
        enrolled_before = last.enrolled

    return result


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


# A prior summary's figures, each the sum of its parts'
_SESSION_FIGURES = (
    "enrolled_at_current_week",
    "final_enrolled",
    "applications_at_current_week",
    "final_applications",
)


def _sum_known(figures: Iterable[int | None]) -> int | None:
    known = [n for n in figures if n is not None]
    return sum(known) if known else None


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


class _CurveResult:
    """Internal result from curve building, includes extra metadata."""

    __slots__ = ("by_session", "by_session_daily", "cancelled_to_date", "combined", "combined_daily")

    def __init__(
        self,
        combined: VelocityCurve,
        by_session: list[VelocityCurve],
        cancelled_to_date: int = 0,
        combined_daily: list[DailyDataPoint] | None = None,
        by_session_daily: dict[int, list[DailyDataPoint]] | None = None,
    ) -> None:
        self.combined = combined
        self.by_session = by_session
        self.cancelled_to_date = cancelled_to_date
        # What seasons are compared on: a point for every real day, where the drawn line may squeeze Week 0
        self.combined_daily = combined_daily or []
        self.by_session_daily = by_session_daily or {}


def _added_on_their_own(sessions: dict[int, Any], row_of: dict[int, int], added_to: dict[int, int]) -> dict[int, int]:
    """``row_of`` with every part of an added program (``added_to``) on a row of its own: each part is added to the
    session it ran inside, which can be a different one. All-gender cabins stay with their session."""
    programs = {row_of.get(sid, sid) for sid in added_to}
    parent_of = build_ag_parent_map(sessions)
    rows = {sid: parent_of.get(sid, sid) if row in programs else row for sid, row in row_of.items()}
    return {sid: row for sid, row in rows.items() if sid != row}


def _no_curves(year: int) -> _CurveResult:
    """A season with nothing to draw."""
    return _CurveResult(VelocityCurve(year=year, session_cm_id=None, gender=None, weekly=[]), by_session=[])


def _gender_history_gap(year: int, total: int | None, gender_curves: list[VelocityCurve]) -> GenderHistoryGap:
    """How many of a season's cancellations the gender lines cannot show: the total beside them minus where the lines
    end. On the Gender field that is the campers with another or no answer; identity holds every answer."""
    on_lines = sum(int(c.weekly[-1].enrolled) for c in gender_curves if c.weekly)
    return GenderHistoryGap(year=year, unseen_count=max((total or 0) - on_lines, 0))


@dataclass(frozen=True)
class _Cancellation:
    """One camper who left one row of the season, on the day they cancelled."""

    row: int
    day: date
    person_id: int
    person: Any


@dataclass(frozen=True)
class _SeasonCancellations:
    """A season's cancellations, read once for the total, the sessions and the gender lines, so they add up."""

    cancelled: list[_Cancellation]
    # Every row anyone registered on. Each gets a line, at zero when nobody left: a missing one reads "new".
    rows: list[int]
    last_day: date


@dataclass(frozen=True)
class _Application:
    """One application on the chart, on the day it was sent in."""

    person_id: int
    row: int
    applied: date
    person: Any


@dataclass(frozen=True)
class _Place:
    """One camper's spot on one row: the day they were enrolled, and the day they left (None while they hold it)."""

    row: int
    enrolled: date
    left: date | None
    person: Any
    # (the day they left, the day they came back) for each time they held no spot between
    away: tuple[tuple[date, date], ...] = ()


@dataclass(frozen=True)
class _SeasonCounts:
    """A season's applications and places, read once for the total, the sessions and the gender lines."""

    applications: list[_Application]
    # One per camper per row: what a row, and Trends > Cancellations, count
    places: list[_Place]
    # The rest of a camper's places on one row (both parts of a program): in the total only, as Session fill adds them
    further_places: list[_Place]
    first_day: date
    last_day: date


@dataclass(frozen=True)
class _SeasonLines:
    """One season as the page draws it: the total, a line per session, and the gender split when asked for."""

    result: _CurveResult
    by_gender: list[VelocityCurve]
    gender_breakdown: list[SessionGenderBreakdown]
    gender_fallbacks: int
    cancellations: _SeasonCancellations | None = None


def _each_camper_once(applications: Iterable[_Application]) -> list[_Application]:
    """One entry per camper: their first application."""
    first: dict[int, _Application] = {}
    for application in applications:
        kept = first.get(application.person_id)
        if kept is None or application.applied < kept.applied:
            first[application.person_id] = application
    return list(first.values())


def _further_places(dated: list[Any], row_of: dict[int, int]) -> list[Any]:
    """The enrolled records ``people_once`` folds away: a camper's later places on a row they already hold one on."""
    held: dict[tuple[int, int], list[Any]] = defaultdict(list)
    for record in dated:
        key = row_key(record, row_of)
        if key and record.status_id in ENROLLMENT_STATUSES - LEFT_STATUSES.keys():
            held[key].append(record)
    return [
        record for own in held.values() for record in sorted(own, key=lambda r: get_enrollment_date(r) or "9999")[1:]
    ]


def _times_away(
    dated: list[Any], row_of: dict[int, int], programs: set[int]
) -> dict[tuple[int, int], list[tuple[date, date]]]:
    """(person, row) → each (day they left, day they came back) of a camper who left a session and joined it again later.

    ``people_once`` joins a camper's records on a row into one stretch, so a move between a session's cabins is no
    cancellation. The days between two records are still days without a spot (owner, 2026-12-26). ``programs``: the rows
    several sessions share, whose stretch stays unbroken, as Today and Forecast count it (``campers_once_per_row``).
    """
    held: dict[tuple[int, int], list[tuple[date, date]]] = defaultdict(list)
    for record in dated:
        key, enrolled = row_key(record, row_of), registered_day(record)
        if key is None or key[1] in programs or record.status_id not in ENROLLMENT_STATUSES or enrolled is None:
            continue
        # One with no day to leave on held none, and never ends the stretch (as in ``people_once``)
        left = (cancelled_day(record) or date.min) if record.status_id in LEFT_STATUSES else date.max
        held[key].append((enrolled, left))
    away: dict[tuple[int, int], list[tuple[date, date]]] = {}
    for key, spots in held.items():
        gone, end = min(spots)[0], max(left for _, left in spots)
        # A spot cancelled on or before the day it was given held no day; ``end`` closes a stretch that ends on one
        for enrolled, left in [*sorted(spot for spot in spots if spot[1] > spot[0]), (end, end)]:
            if enrolled > gone:
                away.setdefault(key, []).append((gone, enrolled))
            gone = max(gone, left)
    return away


def _points(
    read: _SeasonCounts, season_start: date, applications: Iterable[_Application], places: Iterable[_Place]
) -> list[DailyDataPoint]:
    """A line's points, one for every day: who had applied by it, and how many places were held on it."""
    applied: dict[date, int] = defaultdict(int)
    enrolled: dict[date, int] = defaultdict(int)
    left: dict[date, int] = defaultdict(int)
    away: dict[date, int] = defaultdict(int)
    for application in applications:
        applied[application.applied] += 1
    for place in places:
        enrolled[place.enrolled] += 1
        if place.left is not None:
            left[place.left] += 1
        for gone, back in place.away:
            away[gone] += 1
            away[back] -= 1
    points: list[DailyDataPoint] = []
    all_applied = all_enrolled = all_left = all_away = 0
    for n in range((read.last_day - read.first_day).days + 1):
        day = read.first_day + timedelta(days=n)
        all_applied += applied.get(day, 0)
        all_enrolled += enrolled.get(day, 0)
        all_left += left.get(day, 0)
        all_away += away.get(day, 0)
        points.append(
            DailyDataPoint(
                date=day.isoformat(),
                day_offset=(day - season_start).days,
                gross_enrolled=all_applied,
                enrolled=all_enrolled - all_left - all_away,
                cancelled=all_left,
                daily_new=applied.get(day, 0),
                daily_enrolled=enrolled.get(day, 0),
                daily_cancelled=left.get(day, 0),
            )
        )
    return points


def _week0(points: list[DailyDataPoint], season_start: date) -> list[DailyDataPoint]:
    """A line as the chart draws it: everything before registration opened in the seven days before it, squeezed into
    them when it ran longer. Seasons squeeze by their own run-up, so a comparison reads the points passed in here."""
    run_up = -points[0].day_offset
    if run_up <= 7:
        return points
    days: dict[int, list[DailyDataPoint]] = defaultdict(list)
    for point in points:
        if point.day_offset < 0:
            days[(point.day_offset + run_up) * 7 // run_up - 7].append(point)
    squeezed = [
        own[-1].model_copy(
            update={
                "date": (season_start + timedelta(days=offset)).isoformat(),
                "day_offset": offset,
                "daily_new": sum(p.daily_new for p in own),
                "daily_enrolled": sum(p.daily_enrolled for p in own),
                "daily_cancelled": sum(p.daily_cancelled for p in own),
            }
        )
        for offset, own in days.items()
    ]
    return squeezed + [p for p in points if p.day_offset >= 0]


def _cancelled_on(record: Any, today: date) -> date | None:
    """The Pacific day a camper cancelled: their record's ``enrollment_date`` (CampMinder's PostDate, a UTC time).

    Between midnight and 9am the camp day is still yesterday, so a cancellation from this morning counts on ``today``.
    """
    day = pacific_day(getattr(record, "enrollment_date", None))
    return min(day, today) if day else None


def _cumulative_cancellations(days: Iterable[date], season_start: date, last_day: date) -> list[DailyDataPoint]:
    """Cancellations to date, one point for every day from the season start, so the line's last point is the day the
    season has reached and not the day of its last cancellation. ``enrolled`` carries the running count, as on every
    cancellation curve. A cancellation before the season start counts from the first day."""
    by_day: dict[date, int] = defaultdict(int)
    for day in days:
        by_day[max(day, season_start)] += 1
    points: list[DailyDataPoint] = []
    cumulative = 0
    for offset in range((last_day - season_start).days + 1):
        day = season_start + timedelta(days=offset)
        cumulative += by_day.get(day, 0)
        points.append(
            DailyDataPoint(
                date=day.isoformat(),
                day_offset=offset,
                gross_enrolled=0,
                enrolled=cumulative,
                cancelled=cumulative,
                daily_new=0,
                daily_cancelled=by_day.get(day, 0),
            )
        )
    return points


def _cancellations_by_week(daily: list[DailyDataPoint], ctx: SeasonContext) -> list[WeeklyDataPoint]:
    """The week-by-week points of a cancellation line: where each week ended, and how many cancelled in it."""
    points: list[WeeklyDataPoint] = []
    for first in range(0, len(daily), 7):
        week = daily[first : first + 7]
        start = ctx.season_start + timedelta(days=first)
        key = start.strftime("%Y-%m-%d")
        is_partial, days_in_week = _partial_week_info(key, today=ctx.today)
        points.append(
            WeeklyDataPoint(
                week_start=key,
                week_end=(start + timedelta(days=6)).strftime("%Y-%m-%d"),
                week_label=_week_label(start, ctx.season_start),
                week_number=_week_number(start, ctx.season_start),
                enrolled=week[-1].enrolled,
                delta=sum(p.daily_cancelled for p in week),
                gross_enrolled=0,
                weekly_new=0,
                weekly_cancelled=0,
                is_partial=is_partial,
                days_in_week=days_in_week,
            )
        )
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
        applications: dict[int, dict[str, int]] | None = None,
    ) -> list[SessionGenderBreakdown]:
        """Build per-session gender breakdown from accumulated totals: M/F on the Gender field, the identity
        groups (by_identity, with Boy/man and Girl/woman also in boys/girls_enrolled) on gender identity.
        ``applications`` is everyone who applied, for the enrollment metric."""
        return [
            SessionGenderBreakdown(
                session_cm_id=sid,
                session_name=getattr(sessions.get(sid), "name", f"Session {sid}"),
                boys_enrolled=totals.get("Boy/man" if identity else "M", 0),
                girls_enrolled=totals.get("Girl/woman" if identity else "F", 0),
                by_identity={group: n for group in IDENTITY_GROUPS if (n := totals.get(group, 0)) > 0}
                if identity
                else {},
                applications=(applications or {}).get(sid, {}),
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
        picked: Picked = Picked(),
        compare_years: list[int] | None = None,
        session_types: list[str] | None = None,
        split_by_gender: bool = False,
        metric: str = "enrollment",
        today: date | None = None,
        gender_basis: GenderBasis = "field",
    ) -> VelocityResponse:
        """Get registration velocity curves with week-over-week data.

        Args:
            metric: 'enrollment' (default) or 'cancellation' to switch curve type.
            gender_basis: what the gender split reads (#2898 answer #78). 'field' (default) is the binary Gender field
                cabins fill by; 'identity' is gender identity in the five groups.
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
        # The picker lists `year`'s sessions, so that is the season the pick was made in. Its lineage finds it in every
        # compare year, and a pick of one TLI part reaches every part of a season (2026-10-14 ruling). The compare
        # years' session summaries name their current session by lineage too, and every season's by-session rows put
        # a program's parts on one row (#3550), so it is always loaded.
        lineages = await load_session_lineages(self.repo)
        picked = picked.made_in(year)
        scope, _ = scope_across_seasons({year: all_sessions}, year, session_types, picked, lineages)
        sessions = {sid: s for sid, s in all_sessions.items() if sid in scope}
        # One row per program, each person counted once on it (#3550): AG cabins fold into their parent and a
        # program's parts into one row, and every curve below reads through this map.
        ag_parent_map = lineage_row_map(sessions, lineages, year)
        # Ruling 10: "today" is the camp date (9am PT boundary), as Forecast reads it, not the UTC date.
        ref_today = today or get_camp_today()
        ctx = SeasonContext(year=year, season_start=season_start_dt, season_end=season_end_dt, today=ref_today)

        lines = await self._season_lines(
            ctx, sessions, ag_parent_map, metric=metric, split=split_by_gender, identity=identity
        )
        length_not_run, length_teens_only = await self._length_ran(year, picked.lengths, all_sessions, sessions)
        combined = lines.result.combined
        cancelled_to_date = lines.result.cancelled_to_date
        prior_year_gender_fallback_counts: dict[int, int] = {}
        gender_history_gaps: list[GenderHistoryGap] = []
        if split_by_gender and metric == "cancellation":
            gender_history_gaps.append(_gender_history_gap(year, cancelled_to_date, lines.by_gender))

        # Build prior year curves
        prior_years: list[PriorYearVelocity] = []
        not_compared: dict[int, SeasonsNotCompared] = {}
        prior_year_by_gender: list[VelocityCurve] = []
        prior_year_cancelled_to_date: list[PriorYearCancelledSummary] = []
        prior_year_session_summaries: list[PriorYearSessionSummary] = []
        prior_year_season_starts: dict[int, str] = {}
        prior_year_phase_markers: dict[int, list[PhaseMarker]] = {}

        # Prior years are read on the same registration DAY, on an opening date too (owner, 2026-12-22): both sides
        # count the same way on it.
        current_day_offset = combined.daily[-1].day_offset if combined.daily else None
        # The real day, where the line's last point may sit in a squeezed Week 0
        compared_day = lines.result.combined_daily[-1].day_offset if lines.result.combined_daily else None
        season_start_date = season_start_dt.date()
        # Owner call 2026-10-26: the TODAY line ends where the comparison does, the
        # day the last summer session starts (same_point.season_end, PM-8), not SEASON_WEEKS after the
        # anchor: one end date for the whole chart.
        comparison_end = await season_end(self.repo, year, season_start_date)
        today_day_offset = (
            (ctx.today - season_start_date).days if season_start_date <= ctx.today < comparison_end else None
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
                prior_year_phase_markers[prior_year] = self._build_phase_markers(prior_reg_dates, prior_season_start)
                prior_season_end = _season_end(prior_season_start)
                prior_all = await self.repo.fetch_sessions(prior_year)
                both = {year: all_sessions, prior_year: prior_all}
                not_compared[prior_year] = seasons_not_compared(both, year, prior_year, session_types, picked, lineages)
                if not_compared[prior_year].nothing_left:
                    continue  # no comparison with a season that was cancelled, never a gain from zero
                prior_scope, _ = scope_across_seasons(both, prior_year, session_types, picked, lineages, beside=year)
                prior_sessions = {sid: s for sid, s in prior_all.items() if sid in prior_scope}
                if picked.sessions and not prior_sessions:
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

                prior = await self._season_lines(
                    prior_ctx, prior_sessions, prior_ag_map, metric=metric, split=split_by_gender, identity=identity
                )
                prior_not_run, prior_teens_only = await self._length_ran(
                    prior_year, picked.lengths, prior_all, prior_sessions
                )
                if prior_not_run:
                    # Nothing to compare with, never a gain from zero
                    prior = _SeasonLines(_no_curves(prior_year), [], [], 0)
                beside: _CurveResult | None = None
                by_gender_beside: list[VelocityCurve] = []
                if not_compared[prior_year].this_year:
                    # This season's own line keeps them; only the change against that season does not
                    compared_scope, _ = scope_across_seasons(
                        both, year, session_types, picked, lineages, beside=prior_year
                    )
                    compared_sessions = {sid: s for sid, s in sessions.items() if sid in compared_scope}
                    compared_lines = await self._season_lines(
                        ctx,
                        compared_sessions,
                        lineage_row_map(compared_sessions, lineages, year),
                        metric=metric,
                        split=split_by_gender,
                        identity=identity,
                    )
                    beside, by_gender_beside = compared_lines.result, compared_lines.by_gender
                prior_combined = prior.result.combined
                prior_years.append(
                    PriorYearVelocity(
                        year=prior_year,
                        daily=prior_combined.daily,
                        weekly=prior_combined.weekly,
                        at_current_point=_value_at_day_offset(
                            prior.result.combined_daily, compared_day, attrgetter("enrolled")
                        ),
                        applications_at_current_point=None
                        if metric == "cancellation"
                        else _value_at_day_offset(
                            prior.result.combined_daily, compared_day, attrgetter("gross_enrolled")
                        ),
                        length_not_run=prior_not_run,
                        length_teens_only=prior_teens_only,
                        beside=None
                        if beside is None
                        else ThisYearBeside(
                            daily=beside.combined.daily, weekly=beside.combined.weekly, by_gender=by_gender_beside
                        ),
                    )
                )

                cancelled_then = self._build_prior_cancelled_summary(
                    prior_year, prior.result, compared_day, metric=metric, length_not_run=prior_not_run
                )
                cancelled_then.beside = None if beside is None else beside.cancelled_to_date
                prior_year_cancelled_to_date.append(cancelled_then)

                # A length compares as one total (owner, 2026-12-22), so none of its sessions is matched or added in.
                # Otherwise one summary per program: keyed by the prior season's rows, naming this season's.
                current_by_prior_row: dict[int, set[int]] = {}
                added_to: dict[int, int] = {}
                by_row, counted_once = prior.result, None
                if not picked.lengths:
                    for prior_sid, current_sids in self._current_session_by_prior_sid(
                        sessions, prior_all, lineages, year, prior_year
                    ).items():
                        current_by_prior_row.setdefault(prior_ag_map.get(prior_sid, prior_sid), set()).update(
                            ag_parent_map.get(sid, sid) for sid in current_sids
                        )
                    pairing = pair_season(all_sessions, set(sessions), prior_all, lineages, year, prior_year)
                    for host, folded in pairing.folds.items():
                        host_row = prior_ag_map.get(host, host)
                        if host_row in current_by_prior_row:
                            added_to.update(dict.fromkeys(folded, host_row))
                    reread = partial(
                        self._season_lines, prior_ctx, prior_sessions, metric=metric, split=False, identity=False
                    )
                    row_of = _added_on_their_own(prior_sessions, prior_ag_map, added_to)
                    if row_of != prior_ag_map:
                        by_row = (await reread(row_of)).result
                    # A split's or a merge's row counts a camper once, the sessions added to it included, as Today does
                    # (``read_season``). Not its cancellations: leaving two of its sessions is two in the total.
                    on_one_row = {
                        sid: added_to[added]
                        for row in pairing.counted_once
                        for added in pairing.folded(row)
                        if added in added_to
                        for sid in with_ag(prior_all, [added])
                    }
                    if on_one_row and metric != "cancellation":
                        once = (await reread({**row_of, **on_one_row})).result
                        counted_once = _CurveResult(
                            once.combined,
                            [c for c in once.by_session if c.session_cm_id in on_one_row.values()],
                            by_session_daily=once.by_session_daily,
                        )
                prior_year_session_summaries.extend(
                    self._build_prior_session_summaries(
                        prior_year,
                        by_row,
                        compared_day,
                        current_by_prior_row,
                        added_to,
                        prior_sessions,
                        metric=metric,
                        counted_once=counted_once,
                    )
                )

                if split_by_gender and metric == "cancellation":
                    gender_history_gaps.append(
                        _gender_history_gap(prior_year, prior.result.cancelled_to_date, prior.by_gender)
                    )
                prior_year_by_gender.extend(prior.by_gender)
                if prior.gender_fallbacks:
                    prior_year_gender_fallback_counts[prior_year] = prior.gender_fallbacks

        # Fetch phase markers (pass reg_dates to avoid double fetch)
        phase_markers = self._build_phase_markers(reg_dates, season_start_dt)

        # Detect session swaps for cancellation metric
        session_swap_count = departed_camper_count = 0
        if metric == "cancellation":
            all_attendees = await self.repo.fetch_attendees_with_dates(year)
            # A swap crosses sessions, so the other half is looked up in the whole type/duration scope, not just
            # the picked session.
            duration_scoped_sids = resolve_scope_ids(all_sessions, session_types, lengths=picked.lengths)
            enrolled_atts = [
                a
                for a in all_attendees
                if getattr(a, "status", "") == "enrolled" and self._attendee_session_in(a, duration_scoped_sids)
            ]
            # The cancelled half is the line's own cancellations: no move within a program (#3550), and none dated after
            # the line ends. Swaps are counted as the line counts, one per cancellation, so the banner's swaps and "the
            # other N" add up to it; the campers behind those others are counted once each.
            cancelled = lines.cancellations.cancelled if lines.cancellations else []
            swap_pids = detect_session_swaps(cancelled, enrolled_atts)
            session_swap_count = sum(c.person_id in swap_pids for c in cancelled)
            departed_camper_count = len({c.person_id for c in cancelled} - swap_pids)

        # PR 12, ruling #98: the viewed season decides; the one live rule PR 11 uses, no second one.
        pace = await read_live_same_point(self.repo, year, ref_today)
        pace_basis: Literal["same_point", "final", "unavailable"] = (
            "unavailable" if pace.unavailable is not None else "same_point" if pace.point is not None else "final"
        )

        return VelocityResponse(
            year=year,
            prior_basis=pace_basis,
            prior_unavailable_reason=pace.unavailable,
            length_not_run=length_not_run,
            length_teens_only=length_teens_only,
            season_start=season_start_dt.strftime("%Y-%m-%d"),
            combined=combined,
            by_session=lines.result.by_session,
            by_gender=lines.by_gender,
            gender_basis="identity" if identity else "field",
            gender_fallback_count=lines.gender_fallbacks,
            gender_history_gaps=gender_history_gaps,
            prior_year_gender_fallback_counts=prior_year_gender_fallback_counts,
            daily=combined.daily,
            weekly=combined.weekly,
            prior_years=prior_years,
            not_compared=not_compared,
            prior_year_by_gender=prior_year_by_gender,
            phase_markers=phase_markers,
            session_gender_breakdown=lines.gender_breakdown,
            cancelled_to_date=cancelled_to_date,
            prior_year_cancelled_to_date=prior_year_cancelled_to_date,
            prior_year_session_summaries=prior_year_session_summaries,
            prior_year_season_starts=prior_year_season_starts,
            prior_year_phase_markers=prior_year_phase_markers,
            session_swap_count=session_swap_count,
            departed_camper_count=departed_camper_count,
            warnings=warnings,
            current_day_offset=current_day_offset,
            today_day_offset=today_day_offset,
        )

    async def _length_ran(
        self, year: int, lengths: Collection[str], season: dict[int, Any], of_length: dict[int, Any]
    ) -> tuple[bool, bool]:
        """(the season ran no camp session of the picked lengths, only a teen program ran it), by the rule Today and
        Registration read (``season_ran_length``): one CampMinder no longer returns ran only if someone is enrolled."""
        if not lengths or any(not is_retired(s) for s in of_length.values()):
            return False, False
        enrolled = await self.repo.fetch_attendees_with_persons(year, status_filter="enrolled") if of_length else []
        if season_ran_length(season, set(of_length), enrolled):
            return False, False
        return True, season_ran_teens_of_length(season, lengths)

    async def _season_lines(
        self,
        ctx: SeasonContext,
        sessions: dict[int, Any],
        row_of: dict[int, int],
        *,
        metric: str,
        split: bool,
        identity: bool,
    ) -> _SeasonLines:
        """One season's lines from one read of its records, the same way for this season and every one before it."""
        if metric == "cancellation":
            cancellations = await self._read_cancellations(ctx, sessions, row_of, expand_person=split)
            return _SeasonLines(
                self._build_cancellation_curves(ctx, sessions, cancellations),
                *(self._split_cancellations(ctx, sessions, cancellations, identity=identity) if split else ([], [], 0)),
                cancellations=cancellations,
            )
        read = await self._read_enrollment(ctx, sessions, row_of, expand_person=split)
        return _SeasonLines(
            self._build_enrollment_curves(ctx, sessions, read),
            *(self._split_enrollment(ctx, sessions, read, identity=identity) if split else ([], [], 0)),
        )

    async def _read_enrollment(
        self, ctx: SeasonContext, sessions: dict[int, Any], row_of: dict[int, int], *, expand_person: bool
    ) -> _SeasonCounts | None:
        """Everyone who applied to the sessions in scope, by the chart day they applied, and every place held in them,
        by the days it was held.

        None when there is nothing to draw: the season has no records, or it has not opened and nobody has applied.
        """
        records, first_charges = await asyncio.gather(
            self.repo.fetch_attendees_with_dates(ctx.year, expand_person=expand_person),
            self.repo.fetch_first_charges(ctx.year),
        )
        if not records:
            return None
        season_start = ctx.season_start.date()
        last_day = min(ctx.today, ctx.season_end.date() - timedelta(days=1))
        live = synced_live(records, season_start)
        form_times = {} if live else await self.repo.fetch_application_times(ctx.year)
        sent_in: dict[tuple[int, int], str] = {}
        cleared: set[tuple[int, int]] = set()
        if live:
            sent_in, cleared = await asyncio.gather(
                self.repo.fetch_sent_in_times(ctx.year), self.repo.fetch_cleared_forms(ctx.year)
            )

        def row_in_scope(record: Any) -> int | None:
            session = get_session_from_expand(record)
            row = row_of.get(int(session.cm_id), int(session.cm_id)) if session else None
            return row if row in sessions else None

        def person_of(record: Any) -> Any:
            return get_person_from_expand(record) if expand_person else None

        applications: list[_Application] = []
        for record in records:
            row = row_in_scope(record)
            if row is None:
                continue
            person_id = int(record.person_id)
            place = (person_id, int(record.expand["session"].cm_id))
            if not is_applicant(record, form_cleared=place in cleared):
                continue
            day = applied_on(
                record,
                live=live,
                form_times=form_times.get(person_id, []),
                first_charge=first_charges.get(place),
                sent_in=sent_in.get(place),
            )
            if day is None:
                continue
            # Before 9am the camp day is still yesterday: this morning's application counts on it, as in `_cancelled_on`
            applied = min(day, ctx.today)
            if applied <= last_day:
                applications.append(_Application(person_id, row, applied, person_of(record)))

        def places_of(rows: Iterable[Any], away: dict[tuple[int, int], list[tuple[date, date]]]) -> list[_Place]:
            """A day past the chart's last is pulled onto it, so the line ends on the live count, or the final one
            Forecast has. Trends > Cancellations drops such a cancellation instead, so its final can be lower."""
            places: list[_Place] = []
            for record in rows:
                row = row_in_scope(record)
                if row is None or record.status_id not in ENROLLMENT_STATUSES:
                    continue
                enrolled, left = registered_day(record) or last_day, None
                if record.status_id in LEFT_STATUSES:
                    gone = cancelled_day(record)
                    if gone is None or enrolled > last_day:
                        continue  # no day to leave on, so no spot (as in ``enrolled_on``), or came and went after it
                    left = min(max(gone, enrolled), last_day)
                between = tuple(
                    (min(gone, last_day), min(back, last_day))
                    for gone, back in away.get((int(record.person_id), row), [])
                )
                places.append(_Place(row, min(enrolled, last_day), left, person_of(record), between))
            return places

        dated = by_day_enrolled(records, first_charges)
        parent_of = build_ag_parent_map(sessions)
        programs = {row for sid, row in row_of.items() if parent_of.get(sid, sid) != row}
        places = places_of(people_once(dated, row_of), _times_away(dated, row_of, programs))
        further = places_of(_further_places(dated, row_of), {})

        earliest = min([a.applied for a in applications] + [p.enrolled for p in places], default=season_start)
        if earliest >= season_start:
            if last_day < season_start:
                return None
            return _SeasonCounts(applications, places, further, season_start, last_day)
        return _SeasonCounts(applications, places, further, min(earliest, season_start - timedelta(days=7)), last_day)

    def _enrollment_curve(
        self,
        ctx: SeasonContext,
        read: _SeasonCounts,
        applications: Iterable[_Application],
        places: Iterable[_Place],
        gender: str | None = None,
    ) -> tuple[VelocityCurve, list[DailyDataPoint]]:
        """One line, by day and by week, and the point for every real day that comparisons read."""
        season_start = ctx.season_start.date()
        days = _points(read, season_start, applications, places)
        daily = _week0(days, season_start)
        is_live = season_start <= ctx.today < ctx.season_end.date()
        weekly = rollup_daily_to_weekly(daily, season_start, is_current_year=is_live)
        return VelocityCurve(year=ctx.year, session_cm_id=None, gender=gender, weekly=weekly, daily=daily), days

    @staticmethod
    def _by_row(read: _SeasonCounts) -> dict[int, tuple[list[_Application], list[_Place]]]:
        """Each row anyone applied to or was enrolled on: its applicants, each once, and its campers, each once."""
        applications: dict[int, list[_Application]] = defaultdict(list)
        places: dict[int, list[_Place]] = defaultdict(list)
        for application in read.applications:
            applications[application.row].append(application)
        for place in read.places:
            places[place.row].append(place)
        return {row: (_each_camper_once(applications[row]), places[row]) for row in {**applications, **places}}

    def _build_enrollment_curves(
        self, ctx: SeasonContext, sessions: dict[int, Any], read: _SeasonCounts | None
    ) -> _CurveResult:
        """The total, applicants once each and every place, and a line per session."""
        if read is None:
            return _no_curves(ctx.year)
        combined, days = self._enrollment_curve(
            ctx, read, _each_camper_once(read.applications), [*read.places, *read.further_places]
        )
        rows = {row: self._enrollment_curve(ctx, read, *own) for row, own in self._by_row(read).items()}
        return _CurveResult(
            combined=combined,
            by_session=self._build_session_curves(ctx.year, sessions, {row: c.weekly for row, (c, _) in rows.items()}),
            cancelled_to_date=days[-1].cancelled,
            combined_daily=days,
            by_session_daily={row: own_days for row, (_, own_days) in rows.items()},
        )

    def _split_enrollment(
        self, ctx: SeasonContext, sessions: dict[int, Any], read: _SeasonCounts | None, *, identity: bool
    ) -> tuple[list[VelocityCurve], list[SessionGenderBreakdown], int]:
        """The total split by the Gender field (always both M and F) or by gender identity group (each group with anyone
        in it, #2898 answer #78), each session's counts, and how many campers the identity split counted by the Gender
        field (ruling 58)."""
        if read is None:
            return [], [], 0

        def group_of(entry: _Application | _Place) -> str:
            if identity:
                return identity_group(extract_gender_identity(entry.person)) if entry.person else NO_ANSWER
            return extract_gender(entry.person) if entry.person else "Unknown"

        groups = IDENTITY_GROUPS if identity else ("M", "F")
        applications: dict[str, list[_Application]] = defaultdict(list)
        places: dict[str, list[_Place]] = defaultdict(list)
        for camper in _each_camper_once(read.applications):
            applications[group_of(camper)].append(camper)
        for place in (*read.places, *read.further_places):
            places[group_of(place)].append(place)
        curves = [
            self._enrollment_curve(ctx, read, applications[group], places[group], group)[0]
            for group in groups
            if not identity or group in applications or group in places
        ]

        applied: dict[int, dict[str, int]] = {}
        enrolled: dict[int, dict[str, int]] = {}
        for row, (applicants, held) in self._by_row(read).items():
            applied[row] = {g: n for g in groups if (n := sum(group_of(a) == g for a in applicants))}
            enrolled[row] = {g: sum(p.left is None and group_of(p) == g for p in held) for g in groups}
        breakdown = self._build_gender_breakdown(sessions, enrolled, identity=identity, applications=applied)
        fallbacks = {a.person_id for a in read.applications if a.person and counted_by_binary_field(a.person)}
        return curves, breakdown, len(fallbacks) if identity else 0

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

    async def _read_cancellations(
        self, ctx: SeasonContext, sessions: dict[int, Any], row_of: dict[int, int], *, expand_person: bool
    ) -> _SeasonCancellations | None:
        """Who left each row of the season, and when: every season reads the campers' own records.

        Never the nightly snapshots or the status history: they start in 2026, so a line drawn from them began
        mid-season with a jump and no season before it had one. A person counts once per row and a move within a
        program is no cancellation (``people_once``), as in Velocity. Left = cancelled, withdrawn or dismissed
        (``LEFT_STATUSES``), as on Registration > Cancellations. None when there is nothing to draw: nobody
        registered, or registration has not opened.
        """
        season_start = ctx.season_start.date()
        season_end = ctx.season_end.date()
        if ctx.today < season_start:
            return None
        cancelled: list[_Cancellation] = []
        rows: set[int] = set()
        for record in people_once(
            await self.repo.fetch_attendees_with_dates(ctx.year, expand_person=expand_person), row_of
        ):
            session = get_session_from_expand(record)
            status_id = getattr(record, "status_id", 0) or 0
            if not session or status_id not in ENROLLMENT_STATUSES:
                continue
            row = row_of.get(int(session.cm_id), int(session.cm_id))
            if row not in sessions:
                continue
            rows.add(row)
            day = _cancelled_on(record, ctx.today) if status_id in LEFT_STATUSES else None
            if day is not None and day < season_end:
                cancelled.append(
                    _Cancellation(
                        row=row,
                        day=day,
                        person_id=int(getattr(record, "person_id", 0) or 0),
                        person=get_person_from_expand(record) if expand_person else None,
                    )
                )
        if not rows:
            return None
        return _SeasonCancellations(cancelled, sorted(rows), min(ctx.today, season_end - timedelta(days=1)))

    def _build_cancellation_curves(
        self, ctx: SeasonContext, sessions: dict[int, Any], read: _SeasonCancellations | None
    ) -> _CurveResult:
        """The season's cancellations to date (in each point's ``enrolled``), in total and for each row."""
        if read is None:
            return _no_curves(ctx.year)
        season_start = ctx.season_start.date()
        daily = _cumulative_cancellations((c.day for c in read.cancelled), season_start, read.last_day)
        by_row = {
            row: _cumulative_cancellations((c.day for c in read.cancelled if c.row == row), season_start, read.last_day)
            for row in read.rows
        }
        return _CurveResult(
            combined=VelocityCurve(
                year=ctx.year, session_cm_id=None, gender=None, weekly=_cancellations_by_week(daily, ctx), daily=daily
            ),
            by_session=self._build_session_curves(
                ctx.year, sessions, {row: _cancellations_by_week(points, ctx) for row, points in by_row.items()}
            ),
            cancelled_to_date=daily[-1].enrolled,
            combined_daily=daily,
            by_session_daily=by_row,
        )

    def _split_cancellations(
        self, ctx: SeasonContext, sessions: dict[int, Any], read: _SeasonCancellations | None, *, identity: bool
    ) -> tuple[list[VelocityCurve], list[SessionGenderBreakdown], int]:
        """Cancellation curves split by the Gender field (always both M and F) or by gender identity group (each
        group with any cancellations, #2898 answer #78), the breakdown, and the identity split's Gender field count."""
        if read is None:
            return [], [], 0
        days: dict[str, list[date]] = defaultdict(list)
        # Every row, at zero when nobody left, as in the total beside it
        totals: dict[int, dict[str, int]] = {row: defaultdict(int) for row in read.rows}
        fallback_pids: set[int] = set()
        for c in read.cancelled:
            if identity:
                gender = identity_group(extract_gender_identity(c.person)) if c.person else NO_ANSWER
                if c.person and counted_by_binary_field(c.person):
                    fallback_pids.add(c.person_id)
            else:
                gender = extract_gender(c.person) if c.person else "Unknown"
                if gender not in ("M", "F"):
                    continue
            days[gender].append(c.day)
            totals[c.row][gender] += 1

        curves: list[VelocityCurve] = []
        for gender in [g for g in IDENTITY_GROUPS if g in days] if identity else ["M", "F"]:
            daily = _cumulative_cancellations(days[gender], ctx.season_start.date(), read.last_day)
            curves.append(
                VelocityCurve(
                    year=ctx.year,
                    session_cm_id=None,
                    gender=gender,
                    weekly=_cancellations_by_week(daily, ctx),
                    daily=daily,
                )
            )
        breakdown = self._build_gender_breakdown(
            sessions, {row: dict(t) for row, t in totals.items()}, identity=identity
        )
        return curves, breakdown, len(fallback_pids)

    def _build_prior_cancelled_summary(
        self,
        prior_year: int,
        prior_result: _CurveResult,
        current_day_offset: int | None,
        *,
        metric: str,
        length_not_run: bool = False,
    ) -> PriorYearCancelledSummary:
        """Build cancelled summary for a prior year.

        Cancellation metric, or a session length the year ran none of: a year whose curve is empty has no records to
        count, so both counts are None, never a zero.
        """
        combined = prior_result.combined
        if (metric == "cancellation" or length_not_run) and not combined.daily and not combined.weekly:
            return PriorYearCancelledSummary(
                year=prior_year,
                cancelled_at_current_week=None,
                cancelled_final=None,
                has_cancellation_data=False,
            )

        return PriorYearCancelledSummary(
            year=prior_year,
            cancelled_at_current_week=_value_at_day_offset(
                prior_result.combined_daily, current_day_offset, attrgetter("cancelled")
            ),
            cancelled_final=prior_result.cancelled_to_date,
        )

    @staticmethod
    def _build_prior_session_summaries(
        prior_year: int,
        prior_result: _CurveResult,
        current_day_offset: int | None,
        current_by_prior_row: dict[int, set[int]],
        added_to: dict[int, int],
        prior_sessions: dict[int, Any],
        *,
        metric: str,
        counted_once: _CurveResult | None = None,
    ) -> list[PriorYearSessionSummary]:
        """What each session compares with in a prior year: its match's figures, plus those of every session added to it
        (``added_to``: that session's row -> the match's). A session nothing continues keeps a summary of its own.

        Each session is read on the same registration day as the current year's latest point (the cancellation
        curve keeps its cumulative cancelled in ``enrolled``). The figures add up as places, as Today's rows do.
        ``counted_once`` holds each split's or merge's row with the sessions added to it, every camper once: a last part
        then takes off the campers the others count twice.
        """
        applicants = metric != "cancellation"

        def name_of(row: int) -> str:
            return str(getattr(prior_sessions.get(row), "name", None) or f"Session {row}")

        def figures_of(result: _CurveResult) -> dict[int, dict[str, Any]]:
            figures: dict[int, dict[str, Any]] = {}
            for curve in result.by_session:
                row = curve.session_cm_id
                if row is None or not curve.weekly:
                    continue
                daily = result.by_session_daily.get(row, [])
                last = curve.weekly[-1]
                figures[row] = {
                    "enrolled_at_current_week": _value_at_day_offset(daily, current_day_offset, attrgetter("enrolled")),
                    "final_enrolled": last.enrolled,
                    "applications_at_current_week": _value_at_day_offset(
                        daily, current_day_offset, attrgetter("gross_enrolled")
                    )
                    if applicants
                    else None,
                    "final_applications": last.gross_enrolled if applicants else None,
                }
            return figures

        own = {
            row: PriorSessionPart(name=name_of(row), folded=row in added_to, **figures)
            for row, figures in figures_of(prior_result).items()
        }
        added: dict[int, list[PriorSessionPart]] = defaultdict(list)
        for row, part in own.items():
            if row in added_to and any(getattr(part, figure) for figure in _SESSION_FIGURES):
                added[added_to[row]].append(part)
        once = figures_of(counted_once) if counted_once else {}

        summaries: list[PriorYearSessionSummary] = []
        for row in sorted({*own, *added} - set(added_to)):
            parts = added.get(row, [])
            # A session nobody joined has no line of its own, yet what ran inside it still counts for it
            nobody = (
                {figure: None if getattr(parts[0], figure) is None else 0 for figure in _SESSION_FIGURES}
                if parts
                else {}
            )
            match = own.get(row) or PriorSessionPart(name=name_of(row), folded=False, **nobody)
            made_of = [match, *parts] if parts else []
            total = {figure: _sum_known(getattr(p, figure) for p in (match, *parts)) for figure in _SESSION_FIGURES}
            if parts and row in once:
                # Never above zero: someone between two of the sessions that day is in no part, and in the row
                repeats = {f: None if n is None else min(once[row][f] - n, 0) for f, n in total.items()}
                if any(repeats.values()):
                    made_of.append(PriorSessionPart(name=REPEATS_NAME, folded=False, **repeats))
                total = once[row]
            summaries.append(
                PriorYearSessionSummary(
                    year=prior_year,
                    session_name=match.name,
                    session_cm_id=row,
                    # The field names one current row (a program run in parts is one row, `lineage_row_map`).
                    current_session_cm_id=min(current_by_prior_row[row]) if row in current_by_prior_row else None,
                    parts=made_of,
                    **total,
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
