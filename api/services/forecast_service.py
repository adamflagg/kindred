"""Forecast service - budget goals and revenue projections.

Computes per-session enrollment vs budget goals, prior year comparison, revenue projections, and the same season by
program length (``forecast_comparison.py`` has the comparison rules).
"""

from __future__ import annotations

import asyncio
import re
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal
from functools import cmp_to_key
from typing import TYPE_CHECKING, Any, Literal

from api.schemas.forecast import (
    ForecastLengthTable,
    ForecastNewAndBoys,
    ForecastResponse,
    Opening,
    PickedLength,
    SessionForecast,
    WeekOption,
)
from api.services.camp_calendar import (
    REGISTRATION_TIERS,
    SEASON_WEEKS,
    format_week_date_range,
    get_camp_today,
    phase_clamp_offsets,
    same_point_offset,
)
from api.services.day_enrolled import by_day_enrolled
from api.services.forecast_comparison import (
    NEW_AND_BOYS_SECTIONS,
    SECTION_BY_TYPE,
    PriorSeason,
    counted_by_rows,
    length_table,
    new_and_boys,
    outside_rows,
    section_records,
    session_rows,
)
from api.services.reconstruction import attendees_at_cutoff, parse_date_only
from api.services.same_point import SamePointUnavailableReason, read_live_same_point
from api.services.season_pairing import (
    SeasonPairing,
    as_int,
    compare_length,
    count_campers_once,
    pair_season,
    read_season,
    with_ag,
)
from api.services.session_availability_service import SessionAvailabilityService
from api.services.session_goals import never_ran
from api.services.session_lineage_loader import load_session_lineages
from api.utils.session_metrics import (
    DISPLAY_SESSION_TYPES,
    SUMMER_TEEN_TYPES,
    SessionPick,
    compute_first_summer_years,
    fetch_summer_windows,
    get_person_from_expand,
    get_session_from_expand,
    match_lineage_in_year,
    resolve_scope_ids,
    teen_config_key,
    teen_display_name,
)
from bunking.logging_config import get_logger

if TYPE_CHECKING:
    from api.services.metrics_repository import MetricsRepository
    from bunking.session_lineage import SessionLineages

logger = get_logger(__name__)

_SESSION_NUMBER = re.compile(r"session\s+(\d+)([a-z])?", re.IGNORECASE)


def _parse_session_name(name: str) -> tuple[int, str]:
    """Port of the frontend's sessionUtils.parseSessionName: (number, letter suffix)."""
    match = _SESSION_NUMBER.search(name)
    if match:
        return int(match.group(1)), (match.group(2) or "").lower()
    return 0, name.lower()


def _page_row_compare(a: Any, b: Any) -> int:
    """Port of the frontend's sessionUtils.compareByDateThenName, which orders Forecast rows.

    Start date first (only when both have one), then the session number and its
    letter suffix. AG cabins under one parent share the date and the "Session N", so
    they tie here and the page keeps the order the API sent them in.
    """
    date_a = str(getattr(a, "start_date", "") or "")
    date_b = str(getattr(b, "start_date", "") or "")
    if date_a and date_b and date_a != date_b:
        return -1 if date_a < date_b else 1
    num_a, suffix_a = _parse_session_name(str(getattr(a, "name", "") or ""))
    num_b, suffix_b = _parse_session_name(str(getattr(b, "name", "") or ""))
    if num_a != num_b:
        return num_a - num_b
    return (suffix_a > suffix_b) - (suffix_a < suffix_b)


def _week0_start(anchor: date, offset: int, week0_window: bool) -> date | None:
    """Week 0's week mode counts registrations from a week before the anchor; every other read has no lower bound."""
    return anchor - timedelta(days=7) if offset < 0 and week0_window else None


@dataclass(frozen=True)
class ReadDay:
    """The day an earlier season is read on; with no cutoff, at its final."""

    cutoff: date | None = None
    since: date | None = None
    """Week 0's week mode only: registrations before it are not counted."""


def _anchor(reg_dates: dict[str, str]) -> date | None:
    """A season's registration anchor (priority, else early), or None when unset."""
    raw = reg_dates.get("priority_reg_date") or reg_dates.get("early_reg_date")
    return date.fromisoformat(parse_date_only(raw)) if raw else None


def _day_one_date(reg_dates: dict[str, str], opening: Opening) -> date | None:
    """The day Day 1 of ``opening`` is read at the end of: the day after it, when the office has approved the first
    day's sign-ups (owner, 2026-12-22). None when the season has no such opening."""
    raw = reg_dates.get(f"{opening}_reg_date")
    return date.fromisoformat(parse_date_only(raw)) + timedelta(days=1) if raw else None


def _read_day(
    reg_dates: dict[str, str], offset: int | None, week0_window: bool, opening: Opening | None
) -> ReadDay | None:
    """The date Day 1 of ``opening``, else registration day ``offset``, falls on in the season with these dates; None
    when it has no such date."""
    if opening is not None:
        day_one = _day_one_date(reg_dates, opening)
        return None if day_one is None else ReadDay(day_one)
    anchor = _anchor(reg_dates)
    if anchor is None or offset is None:
        return None
    return ReadDay(anchor + timedelta(days=offset), _week0_start(anchor, offset, week0_window))


def _sum_known(values: Iterable[int | None]) -> int | None:
    known = [v for v in values if v is not None]
    return sum(known) if known else None


class ForecastService:
    """Compute session enrollment forecasts with budget and revenue projections."""

    def __init__(self, repository: MetricsRepository) -> None:
        self.repository = repository

    async def get_week_options(self, year: int, today: date | None = None) -> list[WeekOption]:
        """Generate week-relative options from registration anchor through today.

        Returns a descending list (newest first) of week options with 1-based numbering,
        date ranges, and registration tier suffixes:
        - First entry: Today with exact day_offset, tier suffix if applicable
        - Then each completed week from most recent down to Week 1
        - Day 1 of each opening sits among the weeks by its date (``_day_one_date``), from the day after it opened: above
          the full week before it, below its own week (owner, 2026-12-22)
        - Weeks get tier suffixes (Priority Reg, Early Reg, Open Reg) based on reg dates
        - If today falls on an exact week boundary, no duplicate is created
        - Past seasons (today > anchor + SEASON_WEEKS) cap at SEASON_WEEKS with no Today entry

        Args:
            year: The camp year to look up registration dates for.
            today: Override for current date (for testing). Defaults to get_camp_today().

        Returns:
            List of WeekOption, empty if no anchor date or today < anchor.
        """
        if today is None:
            today = get_camp_today()

        reg_dates = await self.repository.fetch_registration_dates(year)

        # Find anchor: priority_reg_date preferred, fall back to early_reg_date
        anchor = _anchor(reg_dates)
        if anchor is None or today < anchor:
            return []

        # Cap past seasons at the season end boundary (inclusive last day of
        # final week — contrast with velocity_service._season_end which uses
        # exclusive boundary for datetime filtering)
        season_end_date = anchor + timedelta(days=SEASON_WEEKS * 7 - 1)
        is_past_season = today > season_end_date
        effective_today = season_end_date if is_past_season else today

        total_days = (effective_today - anchor).days
        last_week = min(total_days // 7 + 1, SEASON_WEEKS)  # 1-based, capped

        # Build tier suffix map: week_number -> suffix label
        tier_suffixes: dict[int, str] = {}
        for _phase, key, full_label in REGISTRATION_TIERS:
            tier_str = reg_dates.get(key)
            if tier_str:
                tier_str = parse_date_only(tier_str)
                tier_date = date.fromisoformat(tier_str)
                if tier_date >= anchor:
                    tier_week = (tier_date - anchor).days // 7 + 1  # 1-based
                    tier_suffixes[tier_week] = full_label.replace("Registration", "Reg")

        options: list[WeekOption] = []

        if not is_past_season:
            # Current season: Today entry (always first)
            today_suffixes = ["Today"]
            tier_suffix = tier_suffixes.get(last_week)
            if tier_suffix:
                today_suffixes.insert(0, tier_suffix)
            today_suffix_str = " · ".join(today_suffixes)
            today_date_range = format_week_date_range(anchor, last_week)
            today_label = f"Week {last_week} · {today_date_range} ({today_suffix_str})"
            options.append(
                WeekOption(
                    week_number=last_week,
                    day_offset=total_days,
                    label=today_label,
                    is_today=True,
                )
            )

        openings: list[Opening] = ["open", "early", "priority"]
        for opening in openings:
            read_at = _day_one_date(reg_dates, opening)
            if read_at is not None and read_at <= today:
                offset = (read_at - anchor).days
                options.append(
                    WeekOption(
                        week_number=offset // 7 + 1,
                        day_offset=offset,
                        # The opening's own date first, as staff know it: the first day of its week as a rule
                        label=f"{opening.capitalize()} Day 1 · {read_at - timedelta(days=1):%b %-d} (approved {read_at:%b %-d})",
                        is_today=False,
                        opening=opening,
                    )
                )

        # Build completed week entries
        if is_past_season:
            # Past season: all weeks from SEASON_WEEKS down to 1
            weeks_to_show = set(range(1, last_week + 1))
        else:
            # Current season: completed weeks below today
            weeks_to_show = set(range(1, last_week))

        for week in sorted(weeks_to_show, reverse=True):
            date_range = format_week_date_range(anchor, week)
            label = f"Week {week} · {date_range}"
            suffix = tier_suffixes.get(week)
            if suffix:
                label += f" ({suffix})"
            options.append(
                WeekOption(
                    week_number=week,
                    day_offset=week * 7 - 1,
                    label=label,
                    is_today=False,
                )
            )

        # Week 0: pre-anchor enrollments (appended at bottom = oldest)
        anchor_date_str = anchor.isoformat()
        has_pre_anchor = await self.repository.has_pre_anchor_enrollments(year, anchor_date_str)
        if has_pre_anchor:
            week0_range = format_week_date_range(anchor, 0)
            options.append(
                WeekOption(
                    week_number=0,
                    day_offset=-1,
                    label=f"Week 0 · {week0_range} (Pre-Reg)",
                    is_today=False,
                )
            )

        # Newest first. On a week's last day the week comes first: Day 1 is a day within it
        return sorted(options, key=lambda o: (not o.is_today, -o.day_offset, o.opening is not None))

    async def calculate_forecast(
        self,
        year: int = 2026,
        session_types: list[str] | None = None,
        session_cm_id: int | None = None,
        day_offset: int | None = None,
        duration: str | None = None,
        today: date | None = None,
        opening: Opening | None = None,
    ) -> ForecastResponse:
        """Calculate forecast for the given year.

        Args:
            year: The year to forecast.
            session_types: Session types to include (default: main, embedded, ag, quest).
            session_cm_id: Filter to a specific session (AG children included).
            day_offset: Days since registration anchor. When set, count who was enrolled at the end of that day
                (``day_enrolled.py``), and the prior years at the same day of theirs.
                When None, uses live attendee data; prior years are still counted by the day enrolled.
            today: Override for the current date (for testing). Defaults to get_camp_today().
                Only live mode reads it: while the season is live, prior years are
                compared at the same registration day, not at their final.
            opening: Day 1 of an opening, instead of ``day_offset``: every season is read at the end of the day after
                its own opening. ValueError when ``year`` has no such opening.

        Returns:
            ForecastResponse with per-session and grand total data.
        """
        if session_types is None:
            session_types = ["main", "embedded", "ag", "quest"]

        # The whole season, so a session paired by another out of view is still paired; the scope narrows it
        season = await self.repository.fetch_sessions(year, list(DISPLAY_SESSION_TYPES))
        lineages = await self._load_lineages()
        # A picked session that runs in parts lists every part, as Today does
        picked: set[int] | None = None
        if session_cm_id is not None:
            picked = {session_cm_id}
            if lineages is not None:
                picked |= match_lineage_in_year(season, SessionPick(year, session_cm_id, lineages), year)
        scope = resolve_scope_ids(season, session_types, duration=duration)
        if picked is not None:
            # A pick lists sessions, never a teen program's row
            scope &= {
                sid
                for sid, s in season.items()
                if sid in picked or (s.session_type == "ag" and as_int(s.parent_id) in picked)
            }
        sessions = {sid: s for sid, s in season.items() if sid in scope}

        # A past day of this season, by week or by opening
        past: ReadDay | None = None
        as_of: date | None = None
        if opening is not None or day_offset is not None:
            reg_dates = await self.repository.fetch_registration_dates(year)
            anchor, past = _anchor(reg_dates), _read_day(reg_dates, day_offset, True, opening)
            as_of = past.cutoff if past else None
            if anchor is None or as_of is None:
                raise ValueError(f"No {opening or 'priority or early'} registration date configured for {year}")
            day_offset = (as_of - anchor).days

        # How prior years are counted: at the same registration day ("same_point") or
        # at their final. Week mode is always same-point; live mode is same-point
        # while this year's season is live (including before the anchor).
        # The live rule is shared with Overview (api/services/same_point.py); it reads the anchor
        # only to pick the basis; dates that cannot be used make it "unavailable" (MG-8), never a quiet "final".
        prior_offset: int | None = day_offset
        week0_window = True
        prior_basis: Literal["same_point", "final", "unavailable"] = "same_point" if day_offset is not None else "final"
        prior_unavailable_reason: SamePointUnavailableReason | None = None
        if opening is not None:
            prior_offset = None  # each earlier season's own opening, and never its next day
        elif day_offset is not None:
            # Decision 45: prior registrations are dated the NEXT day, so the priority day (offset 0)
            # reads the prior years through their second day too. Current-year side and buckets stay.
            # Ruling 11: so do this season's early and open dates.
            prior_offset = same_point_offset(day_offset, await self._fetch_phase_offsets(year))
        else:
            live = await read_live_same_point(self.repository, year, today)
            live_point = live.point
            if live.unavailable is not None:
                # MG-8: the season's dates can't be used: the prior columns are no comparison (the page
                # hides them); they keep the final read so the response stays whole
                prior_basis, prior_unavailable_reason = "unavailable", live.unavailable
            if live_point is not None:
                # Already clamped for the phase dates (decision 45, ruling 11)
                prior_offset = live_point.prior_offset
                # Negative N is a real "N days before the anchor": no Week-0 lower bound
                week0_window = False
                prior_basis = "same_point"
        # The offset becomes a date here, one per earlier season; only the response still carries the offset
        prior_days = await asyncio.gather(
            *(self._prior_read_day(year - back, prior_offset, week0_window, opening) for back in (1, 2))
        )

        enrolled_attendees: list[Any]
        waitlisted_attendees: list[Any] | None = None  # a past waitlist cannot be rebuilt
        if past is not None and as_of is not None:
            enrolled_attendees = attendees_at_cutoff(await self._by_day_enrolled(year), as_of, past.since)[0]
            budget_config = await self.repository.fetch_budget_config(year)
            session_prices = await self.repository.fetch_session_prices(year)
        else:
            # Live mode: fetch all current-year data in parallel
            (
                enrolled_attendees,
                waitlisted_attendees,
                budget_config,
                session_prices,
            ) = await asyncio.gather(
                self.repository.fetch_attendees(year, expand_person=True),
                self.repository.fetch_attendees(year, status_filter="waitlisted"),
                self.repository.fetch_budget_config(year),
                self.repository.fetch_session_prices(year),
            )

        # Each session by itself first (its all-gender cabins apart); the totals add these up, so nothing counts twice
        own_rows: dict[int, SessionForecast] = {}
        for sid, session in sessions.items():
            session_type = getattr(session, "session_type", "")
            if session_type in SUMMER_TEEN_TYPES:
                continue  # teens are aggregated into merged SCIT/TLI rows below

            # Each session counts only its own attendees (no AG merging)
            enrolled, enrolled_boys, enrolled_girls = self._count_attendees_with_gender_for_session(
                enrolled_attendees, sid, set()
            )
            waitlisted = (
                None
                if waitlisted_attendees is None
                else self._count_attendees_for_session(waitlisted_attendees, sid, set())
            )

            # Budget config
            budget = budget_config.get(sid, {})
            participant_goal = budget.get("participant_goal")
            price = float(session_prices[sid]) if sid in session_prices else None

            # Derived fields
            pct_of_goal = None
            if participant_goal and participant_goal > 0:
                pct_of_goal = round(enrolled / participant_goal * 100, 1)

            budget_revenue = None
            actual_revenue = None
            revenue_pct = None
            revenue_delta = None
            if participant_goal is not None and price is not None:
                budget_revenue = participant_goal * price
                actual_revenue = enrolled * price
                revenue_delta = actual_revenue - budget_revenue
                if budget_revenue > 0:
                    revenue_pct = round(actual_revenue / budget_revenue * 100, 1)

            participants_vs_budget = enrolled - participant_goal if participant_goal is not None else None

            if session_type == "ag" and never_ran(session, participant_goal, enrolled + (waitlisted or 0)):
                continue

            own_rows[sid] = SessionForecast(
                session_cm_id=sid,
                session_name=getattr(session, "name", ""),
                session_type=session_type,
                participant_goal=participant_goal,
                price=price,
                enrolled=enrolled,
                waitlisted=waitlisted,
                pct_of_goal=pct_of_goal,
                participants_vs_budget=participants_vs_budget,
                budget_revenue=budget_revenue,
                actual_revenue=actual_revenue,
                revenue_delta=revenue_delta,
                revenue_pct=revenue_pct,
                enrolled_boys=enrolled_boys,
                enrolled_girls=enrolled_girls,
            )

        # The two earlier seasons, read on the same day and paired with these rows as Today pairs last year
        camp_types = [t for t in session_types if SECTION_BY_TYPE.get(t) == "camp"]
        by_length = picked is None and duration is None and bool(camp_types)
        pair = None if lineages is None or duration is not None else (season, set(own_rows), lineages)
        prior, two_year = await asyncio.gather(
            *(
                self._read_prior_season(
                    year,
                    year - back,
                    session_types,
                    duration,
                    day,
                    pair,
                    with_beds=by_length and back == 1,
                )
                for back, day in enumerate(prior_days, start=1)
            )
        )

        split_enrolled: dict[int, int] = {}
        if prior is not None and prior.pairing is not None and prior.pairing.splits:
            split_enrolled = {
                lead: count_campers_once(enrolled_attendees, with_ag(season, parts))
                for lead, parts in prior.pairing.splits.items()
            }

        def by_page_order(a: int, b: int) -> int:
            return _page_row_compare(season[a], season[b])

        rows = session_rows(own_rows, sessions, prior, two_year, split_enrolled, cmp_to_key(by_page_order))

        # Aggregated teen rows (SCIT = CIT+SIT summed; TLI), in live and week mode, but
        # not for single-session drill-downs (teens have no AG children / drill target).
        teen_rows: list[SessionForecast] = []
        if session_cm_id is None:
            teen_rows = self._build_teen_forecast_rows(
                sessions,
                enrolled_attendees,
                waitlisted_attendees,
                budget_config,
                session_prices,
                prior_by_type=prior.by_type() if prior else None,
                two_year_by_type=two_year.by_type() if two_year else None,
            )
        rows = [*rows, *teen_rows]

        # A total's prior is that season's whole scope, or the sessions a pick compares with
        def by_section(earlier: PriorSeason | None) -> dict[str, int]:
            if earlier is None:
                return {}
            if picked is None:
                return earlier.by_section(earlier.scope)
            return earlier.by_section(counted_by_rows(rows, sessions, earlier))

        prior_sections, two_year_sections = by_section(prior), by_section(two_year)
        sections = list(dict.fromkeys(SECTION_BY_TYPE[t] for t in session_types if t in SECTION_BY_TYPE))
        section_priors = {s: (prior_sections.get(s), two_year_sections.get(s)) for s in sections}
        counted_rows = [*own_rows.values(), *teen_rows]
        with_goal = self._rows_with_goal(rows, counted_rows)
        section_totals = {
            section: self._compute_total(
                [r for r in counted_rows if SECTION_BY_TYPE.get(r.session_type) == section],
                *priors,
                name="Total",
                with_goal=[r for r in with_goal if SECTION_BY_TYPE.get(r.session_type) == section],
            )
            for section, priors in section_priors.items()
        }

        lengths: ForecastLengthTable | None = None
        if by_length:
            camp_sessions = {sid: s for sid, s in sessions.items() if SECTION_BY_TYPE.get(s.session_type) == "camp"}
            beds = await self._planned_beds(year, camp_sessions)
            lengths = length_table(rows, own_rows, sessions, beds, prior, two_year, section_totals["camp"])

        picked_length: PickedLength | None = None
        if duration is not None and (prior is not None or two_year is not None):
            picked_length = PickedLength(
                **{
                    field: earlier
                    and compare_length(
                        year=year,
                        duration=duration,
                        current_sessions=season,
                        current_scope=scope,
                        current_enrolled=sum(r.enrolled for r in counted_rows),
                        prior_sessions=earlier.sessions,
                        prior_scope=earlier.scope,
                        prior_enrolled=earlier.campers.each_session,
                        prior_year=year - back,
                    )
                    for field, earlier, back in (("prior", prior, 1), ("two_year", two_year, 2))
                }
            )

        same_point = prior_basis == "same_point"
        prior_day = prior_days[0]
        return ForecastResponse(
            year=year,
            sessions=rows,
            grand_total=self._compute_total(
                counted_rows,
                _sum_known(p for p, _ in section_priors.values()),
                _sum_known(p for _, p in section_priors.values()),
                name="Grand Total",
                with_goal=with_goal,
            ),
            week_number=(day_offset // 7) + 1 if day_offset is not None else None,
            day_offset=day_offset,
            prior_basis=prior_basis,
            prior_unavailable_reason=prior_unavailable_reason,
            prior_day_offset=prior_offset if same_point else None,
            opening=opening,
            as_of_date=as_of.isoformat() if as_of else None,
            prior_as_of_date=prior_day.cutoff.isoformat() if same_point and prior_day and prior_day.cutoff else None,
            section_totals=section_totals,
            outside_rows=outside_rows(
                rows, sessions, prior, two_year, section_priors, teen_display_name, picked=picked is not None
            ),
            lengths=lengths,
            new_and_boys=(
                await self._new_and_boys(year, sections, enrolled_attendees, sessions, prior)
                if picked is None and duration is None
                else None
            ),
            picked_length=picked_length,
        )

    async def _by_day_enrolled(self, year: int) -> list[Any]:
        records, first_charges = await asyncio.gather(
            self.repository.fetch_attendees_with_dates(year, expand_person=True),
            self.repository.fetch_first_charges(year),
        )
        return by_day_enrolled(records, first_charges)

    async def _new_and_boys(
        self,
        year: int,
        sections: list[str],
        enrolled: list[Any],
        sessions: dict[int, Any],
        prior: PriorSeason | None,
    ) -> dict[str, ForecastNewAndBoys] | None:
        """New campers and boys, At Camp and Quests, as the finance team tracks them. None with neither in view."""
        shown = [s for s in NEW_AND_BOYS_SECTIONS if s in sections]
        if not shown:
            return None
        now = {s: section_records(enrolled, sessions, s) for s in shown}
        then: dict[str, list[Any]] = {}
        if prior is not None:
            in_scope = {sid: prior.sessions[sid] for sid in prior.scope}
            then = {s: section_records(prior.campers.each_session, in_scope, s) for s in shown}
        people = {int(r.person_id) for records in (*now.values(), *then.values()) for r in records}
        history = await self.repository.fetch_summer_enrollment_history(people, year - 1)
        windows = await fetch_summer_windows(self.repository, {int(r.year) for r in history})
        first_summer = compute_first_summer_years(history, people, summer_windows=windows)
        return {s: new_and_boys(year, now[s], then.get(s), first_summer) for s in shown}

    async def _read_prior_season(
        self,
        year: int,
        prior_year: int,
        session_types: list[str],
        duration: str | None,
        day: ReadDay | None,
        pair: tuple[dict[int, Any], set[int], SessionLineages] | None,
        *,
        with_beds: bool,
    ) -> PriorSeason | None:
        """``prior_year`` on ``day``, paired with this year's rows.

        ``pair`` is this year's whole season, the rows shown and the lineages; None pairs nothing. None when the season
        has no session in scope or no day to read (``_prior_read_day``); a failed read is logged and reads the same, so
        the forecast still returns with no comparison.
        """
        if day is None:
            return None
        try:
            sessions = await self.repository.fetch_sessions(prior_year, list(DISPLAY_SESSION_TYPES))
            scope = resolve_scope_ids(sessions, session_types, duration=duration)
            if not sessions:
                return None
            on_the_day: Callable[[list[Any]], list[Any]]
            if (cutoff := day.cutoff) is None:
                records = await self.repository.fetch_attendees(prior_year, expand_person=True)

                def on_the_day(found: list[Any]) -> list[Any]:
                    return found
            else:
                records = await self._by_day_enrolled(prior_year)

                def on_the_day(found: list[Any]) -> list[Any]:
                    return attendees_at_cutoff(found, cutoff, day.since)[0]

            pairing = None
            if pair is not None:
                season, shown, lineages = pair
                pairing = pair_season(season, shown, sessions, lineages, year, prior_year)
            campers = read_season(records, pairing or SeasonPairing({}, {}, {}), sessions, on_the_day)
            beds = await self._planned_beds(prior_year, sessions) if with_beds else {}
            return PriorSeason(sessions, scope, campers, pairing, beds)
        except Exception:
            logger.warning("Failed to read %d for the comparison, continuing without it", prior_year, exc_info=True)
            return None

    async def _planned_beds(self, year: int, sessions: dict[int, Any]) -> dict[int, int | None]:
        """Availability's beds; none when they cannot be read (logged), so only the beds columns go blank."""
        try:
            return await SessionAvailabilityService(self.repository).planned_beds(year, sessions)
        except Exception:
            logger.warning("Failed to read the %d beds for the length table, continuing without", year, exc_info=True)
            return {}

    async def _prior_read_day(
        self, prior_year: int, offset: int | None, week0_window: bool, opening: Opening | None
    ) -> ReadDay | None:
        """``_read_day`` in ``prior_year``; its final with neither an offset nor an opening. None too when its dates
        cannot be read (logged)."""
        if offset is None and opening is None:
            return ReadDay()
        try:
            return _read_day(await self.repository.fetch_registration_dates(prior_year), offset, week0_window, opening)
        except Exception:
            logger.warning("Failed to read %d for the comparison, continuing without it", prior_year, exc_info=True)
            return None

    async def _fetch_phase_offsets(self, year: int) -> tuple[int, ...]:
        """Offsets of the year's priority, early and open dates from its anchor; ``(0,)`` when unreadable."""
        try:
            return phase_clamp_offsets(await self.repository.fetch_registration_dates(year))
        except Exception:
            logger.warning("Failed to read the %d registration dates for the same-point clamp", year, exc_info=True)
            return (0,)

    async def _load_lineages(self) -> SessionLineages | None:
        """The session lineage resolver for the row priors; None (logged) when it cannot be read, so the forecast
        still returns, with no prior-year comparison, as a failed prior read does."""
        try:
            return await load_session_lineages(self.repository)
        except Exception:
            logger.warning("Failed to load session lineages, continuing without comparison", exc_info=True)
            return None

    def _count_attendees_for_session(
        self,
        attendees: list[Any],
        session_cm_id: int,
        ag_children: set[int],
    ) -> int:
        """Count attendees for a session including AG children."""
        count, _, _ = self._count_attendees_with_gender_for_session(attendees, session_cm_id, ag_children)
        return count

    def _count_attendees_with_gender_for_session(
        self,
        attendees: list[Any],
        session_cm_id: int,
        ag_children: set[int],
    ) -> tuple[int, int | None, int | None]:
        """Count attendees for a session with gender breakdown.

        Returns (count, boys, girls). Boys/girls are None if no attendees
        have gender data; otherwise integer counts (may be 0).
        """
        count = 0
        boys = 0
        girls = 0
        has_gender = False
        for a in attendees:
            session = get_session_from_expand(a)
            if not session:
                continue
            att_cm_id = getattr(session, "cm_id", None)
            if att_cm_id == session_cm_id or att_cm_id in ag_children:
                count += 1
                person = get_person_from_expand(a)
                gender = getattr(person, "gender", None) if person else None
                if gender is not None:
                    has_gender = True
                    if gender == "M":
                        boys += 1
                    elif gender == "F":
                        girls += 1
        return count, (boys if has_gender else None), (girls if has_gender else None)

    @staticmethod
    def _rows_with_goal(shown: list[SessionForecast], counted: list[SessionForecast]) -> list[SessionForecast]:
        """The counted rows of the sessions whose goal is complete: Today's rule for a total (``fillTotal``).

        A session counts, with its all-gender cabins, only when its shown row has a goal: that row's is None when it or
        any cabin has none (``goal_with_cabins``), and 0 is not a goal, as on Today. Teen programs are one row each.
        """

        def unit(row: SessionForecast, parents: dict[int, int]) -> int | str:
            return (
                row.session_type
                if row.session_type in SUMMER_TEEN_TYPES
                else parents.get(row.session_cm_id, row.session_cm_id)
            )

        parents = {r.session_cm_id: r.parent_cm_id for r in shown if r.parent_cm_id is not None}
        done = {unit(r, {}) for r in shown if r.parent_cm_id is None and r.participant_goal}
        return [r for r in counted if unit(r, parents) in done]

    @staticmethod
    def _compute_total(
        rows: list[SessionForecast],
        prior: int | None,
        two_year: int | None,
        *,
        name: str,
        with_goal: list[SessionForecast] | None = None,
    ) -> SessionForecast:
        """A total over ``rows``, each session, all-gender cabin and teen program by itself.

        Enrolled, goals and revenue add the rows up. The prior years are that season's WHOLE SCOPE
        (``PriorSeason.by_section``), not the sum of the rows that happened to match a current session.
        """
        total_enrolled = sum(s.enrolled for s in rows)
        # Unknown (None) when no row has a waitlist figure, e.g. week mode
        has_waitlist = any(s.waitlisted is not None for s in rows)
        total_waitlisted = sum(s.waitlisted or 0 for s in rows)

        # The goal and what it is compared with count the same sessions (those with a complete goal), as on Today:
        # % of goal, vs Budget and the revenue never mix sessions with a goal and without one
        goal_rows = rows if with_goal is None else with_goal
        total_goal = sum(s.participant_goal or 0 for s in goal_rows)
        goal_enrolled = sum(s.enrolled for s in goal_rows)

        has_goal = any(s.participant_goal is not None for s in goal_rows)

        pct_of_goal = None
        if has_goal and total_goal > 0:
            pct_of_goal = round(goal_enrolled / total_goal * 100, 1)

        # Delta fields from totals
        participants_vs_budget = goal_enrolled - total_goal if has_goal else None
        participants_vs_prior_year = total_enrolled - prior if prior is not None else None

        total_budget_rev = sum(s.budget_revenue or 0 for s in goal_rows)
        total_actual_rev = sum(s.actual_revenue or 0 for s in goal_rows)
        has_revenue = any(s.budget_revenue is not None for s in goal_rows)
        revenue_delta = total_actual_rev - total_budget_rev if has_revenue else None
        revenue_pct = None
        if has_revenue and total_budget_rev > 0:
            revenue_pct = round(total_actual_rev / total_budget_rev * 100, 1)

        # Gender totals (null-aware)
        total_boys = sum(s.enrolled_boys or 0 for s in rows)
        total_girls = sum(s.enrolled_girls or 0 for s in rows)
        has_gender = any(s.enrolled_boys is not None for s in rows)

        return SessionForecast(
            session_cm_id=0,
            session_name=name,
            session_type="total",
            participant_goal=total_goal if has_goal else None,
            goal_enrolled=goal_enrolled if has_goal else None,
            price=None,
            enrolled=total_enrolled,
            waitlisted=total_waitlisted if has_waitlist else None,
            pct_of_goal=pct_of_goal,
            prior_year_count=prior,
            two_year_prior_count=two_year,
            participants_vs_budget=participants_vs_budget,
            participants_vs_prior_year=participants_vs_prior_year,
            budget_revenue=total_budget_rev if has_revenue else None,
            actual_revenue=total_actual_rev if has_revenue else None,
            revenue_delta=revenue_delta,
            revenue_pct=revenue_pct,
            enrolled_boys=total_boys if has_gender else None,
            enrolled_girls=total_girls if has_gender else None,
        )

    def _build_teen_forecast_rows(
        self,
        sessions: dict[int, Any],
        enrolled_attendees: list[Any],
        waitlisted_attendees: list[Any] | None,
        budget_config: dict[int | str, dict[str, Any]],
        session_prices: dict[int, Decimal],
        *,
        prior_by_type: dict[str, int] | None = None,
        two_year_by_type: dict[str, int] | None = None,
    ) -> list[SessionForecast]:
        """Aggregate window-gated teen sessions into one row per teen session_type.

        SCIT merges CIT + SIT; TLI is its own row. Budget/goal come from the
        per-type config key 'type:<name>'; the price is the sessions' own (#3048): the
        program's price is the one its priced sessions share, else None (no session
        priced, or the priced ones differ), which leaves both revenues blank. Revenue
        follows the main-row rule: goal times price, and enrolled times price.
        Emitted in SUMMER_TEEN_TYPES order (scit, then tli). A past day has no waitlist
        (None). Prior-year counts are by TYPE: the sum of last year's in-scope
        sessions of that type, on the same basis.
        """
        prior_by_type = prior_by_type or {}
        two_year_by_type = two_year_by_type or {}
        teen_cm_ids_by_type: dict[str, list[int]] = {}
        for sid, s in sessions.items():
            stype = getattr(s, "session_type", "")
            if stype in SUMMER_TEEN_TYPES:
                teen_cm_ids_by_type.setdefault(stype, []).append(sid)

        rows: list[SessionForecast] = []
        for teen_type in SUMMER_TEEN_TYPES:  # deterministic order: scit, then tli
            cm_ids = teen_cm_ids_by_type.get(teen_type)
            if not cm_ids:
                continue

            triples = [self._count_attendees_with_gender_for_session(enrolled_attendees, sid, set()) for sid in cm_ids]
            enrolled = sum(t[0] for t in triples)
            enrolled_boys = _sum_known(t[1] for t in triples)
            enrolled_girls = _sum_known(t[2] for t in triples)
            waitlisted = (
                None
                if waitlisted_attendees is None
                else sum(self._count_attendees_for_session(waitlisted_attendees, sid, set()) for sid in cm_ids)
            )

            cfg = budget_config.get(teen_config_key(teen_type), {}) or {}
            participant_goal = cfg.get("participant_goal")

            # The program's fee: the one its priced sessions share (an unpriced session does not blank it, owner
            # round 5); none when no session is priced or the priced ones differ.
            program_prices = {session_prices[sid] for sid in cm_ids if sid in session_prices}
            shared_price = next(iter(program_prices)) if len(program_prices) == 1 else None
            price = float(shared_price) if shared_price is not None else None

            pct_of_goal = None
            if participant_goal and participant_goal > 0:
                pct_of_goal = round(enrolled / participant_goal * 100, 1)

            # The same rule as every other row (owner round 5: "treat all of the rows the same"): revenue needs a
            # goal and a price, and with no budget revenue the actual revenue is left out too.
            budget_revenue = actual_revenue = revenue_delta = revenue_pct = None
            if participant_goal is not None and price is not None:
                budget_revenue = participant_goal * price
                actual_revenue = enrolled * price
                revenue_delta = actual_revenue - budget_revenue
                if budget_revenue > 0:
                    revenue_pct = round(actual_revenue / budget_revenue * 100, 1)

            participants_vs_budget = enrolled - participant_goal if participant_goal is not None else None
            prior_year_count = prior_by_type.get(teen_type)
            two_year_prior_count = two_year_by_type.get(teen_type)
            participants_vs_prior_year = enrolled - prior_year_count if prior_year_count is not None else None

            rows.append(
                SessionForecast(
                    session_cm_id=0,
                    session_name=teen_display_name(teen_type),
                    session_type=teen_type,
                    participant_goal=participant_goal,
                    price=price,
                    enrolled=enrolled,
                    waitlisted=waitlisted,
                    pct_of_goal=pct_of_goal,
                    prior_year_count=prior_year_count,
                    two_year_prior_count=two_year_prior_count,
                    participants_vs_budget=participants_vs_budget,
                    participants_vs_prior_year=participants_vs_prior_year,
                    budget_revenue=budget_revenue,
                    actual_revenue=actual_revenue,
                    revenue_delta=revenue_delta,
                    revenue_pct=revenue_pct,
                    enrolled_boys=enrolled_boys,
                    enrolled_girls=enrolled_girls,
                )
            )
        return rows
