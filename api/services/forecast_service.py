"""Forecast service - budget goals and revenue projections.

Computes per-session enrollment vs budget goals, prior year comparison, revenue projections, and the same season by
program length (``forecast_comparison.py`` has the comparison rules).
"""

from __future__ import annotations

import asyncio
import re
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal
from functools import cmp_to_key
from typing import TYPE_CHECKING, Any, Final, Literal, cast

from api.schemas.forecast import (
    ForecastLengthTable,
    ForecastPart,
    ForecastResponse,
    Opening,
    SessionForecast,
    WeekOpening,
    WeekOption,
)
from api.services.camp_calendar import (
    REGISTRATION_TIERS,
    SEASON_WEEKS,
    camp_week_offset,
    format_week_date_range,
    get_camp_today,
)
from api.services.day_enrolled import enrolled_on, fetch_by_day_enrolled
from api.services.forecast_comparison import (
    SECTION_BY_TYPE,
    PriorSeason,
    apart_enrolled,
    compared_with_partners,
    length_table,
    not_compared,
    nothing_compared,
    of_lengths,
    outside_rows,
    session_rows,
    total_priors,
)
from api.services.reconstruction import parse_date_only
from api.services.same_point import SamePointUnavailableReason, read_live_same_point
from api.services.season_pairing import (
    SeasonPairing,
    count_campers_once,
    pair_season,
    picked_in_its_season,
    read_season,
    season_cancelled,
    season_ran_teens_of_length,
    types_by_name,
    with_ag,
)
from api.services.session_goals import never_ran
from api.services.session_lineage_loader import load_session_lineages
from api.services.session_max import SessionConfigs, own_max, session_configs, session_max
from api.utils.session_metrics import (
    DISPLAY_SESSION_TYPES,
    LENGTH_SESSION_TYPES,
    SUMMER_TEEN_TYPES,
    Picked,
    get_person_from_expand,
    get_session_from_expand,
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


# The programs outside summer, by the section that lists them and in its order (``forecast_programs.py``). An Adult Reg is
# counted on its weekend's row
WEEKEND_TYPES: Final = ("family", "family_adult", "adult", "teen")
BAY_AREA_TYPES: Final = ("bmitzvah", "hebrew")
EARLIER_SEASONS: Final[dict[int, ForecastPart]] = {1: "prior", 2: "two_year"}  # by how many years back


def first_day(session: Any) -> date | None:
    """The day a session starts; None when it has no date that can be read."""
    try:
        return date.fromisoformat(str(getattr(session, "start_date", "") or "")[:10])
    except ValueError:
        return None


def _last_listed_week(attendees: Iterable[Any], anchor: date) -> int:
    """The last week Forecast's menu lists: the one the season's last program starts in, or ``SEASON_WEEKS`` when that is
    later (question 260, owner, 2026-12-27). ``attendees`` are the season's enrolled, so a session made in advance with
    nobody in it holds no week open. Summer is over by ``SEASON_WEEKS``."""
    starts = [
        start
        for attendee in attendees
        if (session := get_session_from_expand(attendee)) is not None
        and session.session_type in (*WEEKEND_TYPES, *BAY_AREA_TYPES)
        and (start := first_day(session)) is not None
    ]
    return max([SEASON_WEEKS, *(camp_week_offset(start, anchor) + 1 for start in starts)])


def _month_of_week(anchor: date, week: int) -> str:
    """The month week ``week`` starts in; week 0 is the 7 days before the anchor."""
    return f"{anchor + timedelta(days=(week - 1) * 7):%B %Y}"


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


def read_day(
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


def _comparing(total: SessionForecast, compared: int, *, nothing: bool) -> SessionForecast:
    """``total`` with this year's side of its comparison, said only where it is not Enrolled. ``nothing``: last year
    cancelled all of this year's (``nothing_compared``), so there is no change."""
    if nothing:
        return total.model_copy(update={"participants_vs_prior_year": None})
    if compared == total.enrolled or total.prior_year_count is None:
        return total
    return total.model_copy(
        update={"compared_enrolled": compared, "participants_vs_prior_year": compared - total.prior_year_count}
    )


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
        - The weeks go on to the one the season's last program starts in (``_last_listed_week``). Once it has passed there
          is no Today entry, and the list ends with Final: the read with no day (ruling 227 and question 260, owner,
          2026-12-27)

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

        # Cap past seasons at the last day of the last listed week (inclusive). Longer than Velocity's and Pace's
        # SEASON_WEEKS, whose charts are summer's
        final_week = _last_listed_week(await self.repository.fetch_attendees(year), anchor)
        season_end_date = anchor + timedelta(days=final_week * 7 - 1)
        is_past_season = today > season_end_date
        effective_today = season_end_date if is_past_season else today

        total_days = (effective_today - anchor).days
        last_week = total_days // 7 + 1  # 1-based

        # Build tier suffix map: week_number -> suffix label, and the openings each week has
        tier_suffixes: dict[int, str] = {}
        openings_in: dict[int, list[WeekOpening]] = {}
        for phase, key, full_label in REGISTRATION_TIERS:
            tier_str = reg_dates.get(key)
            if tier_str:
                tier_str = parse_date_only(tier_str)
                tier_date = date.fromisoformat(tier_str)
                if tier_date >= anchor:
                    tier_week = (tier_date - anchor).days // 7 + 1  # 1-based
                    tier_suffixes[tier_week] = short = full_label.replace("Registration", "Reg")
                    row = WeekOpening(opening=cast(Opening, phase), label=f"{short} \u00b7 {tier_date:%b %-d}")
                    openings_in.setdefault(tier_week, []).insert(0, row)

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
                    openings=openings_in.get(last_week, []),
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
                        label=f"{opening.capitalize()} Day 1 · {read_at - timedelta(days=1):%b %-d}",
                        is_today=False,
                        opening=opening,
                    )
                )

        # Build completed week entries
        if is_past_season:
            # Past season: every week, the last one down to 1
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
                    openings=openings_in.get(week, []),
                    month=_month_of_week(anchor, week),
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
                    month=_month_of_week(anchor, 0),
                )
            )

        # Newest first. On a week's last day the week comes first: Day 1 is a day within it
        options.sort(key=lambda o: (not o.is_today, -o.day_offset, o.opening is not None))
        if is_past_season:
            options.append(
                WeekOption(
                    week_number=last_week,
                    day_offset=(today - anchor).days,
                    label="Final",
                    is_today=False,
                    is_final=True,
                )
            )
        return options

    async def calculate_forecast(
        self,
        year: int = 2026,
        session_types: list[str] | None = None,
        picked: Picked = Picked(),
        day_offset: int | None = None,
        today: date | None = None,
        opening: Opening | None = None,
    ) -> ForecastResponse:
        """Calculate forecast for the given year.

        Args:
            year: The year to forecast.
            session_types: Session types to include (default: main, embedded, ag, quest).
            picked: The session (AG children included) or session length picked. A length is a plain filter: the rows of
                that length, with the figures they have without it.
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
        unread: set[ForecastPart] = set()
        lineages = await self._load_lineages(unread)
        # The whole scope even with a length picked: that only chooses among the rows below, so none of them moves
        scope = resolve_scope_ids(season, session_types)
        # A picked session that runs in parts lists every part, as Today does. A pick lists sessions, never a teen
        # program's row
        picked_ids = picked_in_its_season(season, year, session_types, picked, lineages)
        if picked_ids is not None:
            scope &= picked_ids
        sessions = {sid: s for sid, s in season.items() if sid in scope}

        # A past day of this season, by week or by opening
        past: ReadDay | None = None
        as_of: date | None = None
        if opening is not None or day_offset is not None:
            reg_dates = await self.repository.fetch_registration_dates(year)
            anchor, past = _anchor(reg_dates), read_day(reg_dates, day_offset, True, opening)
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
            prior_offset = None  # each earlier season's own opening
        elif day_offset is None:
            live = await read_live_same_point(self.repository, year, today)
            live_point = live.point
            if live.unavailable is not None:
                # MG-8: the season's dates can't be used: the prior columns are no comparison (the page
                # hides them); they keep the final read so the response stays whole
                prior_basis, prior_unavailable_reason = "unavailable", live.unavailable
            if live_point is not None:
                prior_offset = live_point.day_offset
                # Negative N is a real "N days before the anchor": no Week-0 lower bound
                week0_window = False
                prior_basis = "same_point"
        # The offset becomes a date here, one per earlier season
        prior_days = await asyncio.gather(
            *(self._prior_read_day(year, back, prior_offset, week0_window, opening, unread) for back in (1, 2))
        )

        enrolled_attendees: list[Any]
        waitlisted_attendees: list[Any] | None = None  # a past waitlist cannot be rebuilt
        if past is not None and as_of is not None:
            enrolled_attendees = enrolled_on(
                await fetch_by_day_enrolled(self.repository, year, expand_person=True), as_of, past.since
            )[0]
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
        camp_types = [t for t in session_types if t in LENGTH_SESSION_TYPES]
        # Sessions picked have no table of lengths, which reads every session of one: At Camp picked whole does
        by_length = bool(camp_types) and (picked_ids is None or set(camp_types) <= set(picked.kinds))
        pair = None if lineages is None else (season, set(own_rows), lineages)
        prior, two_year = await asyncio.gather(
            *(
                self._read_prior_season(
                    year,
                    back,
                    session_types,
                    day,
                    pair,
                    unread,
                    with_max=by_length and back == 1,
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

        # Aggregated teen rows (SCIT = CIT+SIT summed; TLI), in live and week mode. With sessions picked, only a teen
        # program picked beside them (a session picked is never a teen program's).
        teen_rows: list[SessionForecast] = []
        if picked_ids is None or picked.kinds:
            teen_rows = self._build_teen_forecast_rows(
                sessions,
                enrolled_attendees,
                waitlisted_attendees,
                budget_config,
                session_prices,
                prior_by_type=prior.by_type() if prior else None,
                two_year_by_type=two_year.by_type() if two_year else None,
            )
        configs = await self._session_configs(year, unread)
        every_row = [self._with_max(r, own_rows, sessions, configs) for r in [*rows, *teen_rows]]
        every_counted = [*own_rows.values(), *teen_rows]

        # A length picked cuts the page to its rows (owner, 2026-12-23); every figure in them stays as it is without one
        rows, counted_rows = every_row, every_counted
        if picked.lengths:
            rows, counted_rows = (of_lengths(found, season, picked.lengths) for found in (every_row, every_counted))
        # What the totals count whole: everything in view, or the kinds picked beside the sessions
        whole = None if picked_ids is None else picked.kinds

        prior_sections, two_year_sections = (
            total_priors(every_row, season, earlier, whole=whole, lengths=picked.lengths)
            for earlier in (prior, two_year)
        )
        sections = list(dict.fromkeys(SECTION_BY_TYPE[t] for t in session_types if t in SECTION_BY_TYPE))
        section_priors = {s: (prior_sections.get(s), two_year_sections.get(s)) for s in sections}
        with_goal = self._rows_with_goal(rows, counted_rows)
        section_totals = {
            section: self._compute_total(
                [r for r in counted_rows if SECTION_BY_TYPE.get(r.session_type) == section],
                *priors,
                name="Total",
                with_goal=[r for r in with_goal if SECTION_BY_TYPE.get(r.session_type) == section],
                shown=[r for r in rows if SECTION_BY_TYPE.get(r.session_type) == section],
            )
            for section, priors in section_priors.items()
        }

        grand_total = self._compute_total(
            counted_rows,
            _sum_known(p for p, _ in section_priors.values()),
            _sum_known(p for _, p in section_priors.values()),
            name="Grand Total",
            with_goal=with_goal,
            shown=rows,
        )

        # This year's side of a total leaves out what is in no change: a session last year cancelled, and with a length
        # picked the other half of a split
        compared = {k: total.enrolled for k, total in section_totals.items()}
        everything = grand_total.enrolled
        if picked.lengths:
            compared["camp"] = everything = compared_with_partners(rows, prior)
        in_section = {k: [r for r in rows if SECTION_BY_TYPE.get(r.session_type) == k] for k in section_totals}
        section_totals = {
            k: _comparing(
                total,
                compared[k] - apart_enrolled(in_section[k], season, prior),
                nothing=nothing_compared(in_section[k], season, prior),
            )
            for k, total in section_totals.items()
        }
        grand_total = _comparing(
            grand_total,
            everything - apart_enrolled(rows, season, prior),
            nothing=nothing_compared(rows, season, prior),
        )

        lengths: ForecastLengthTable | None = None
        if by_length:
            lengths = length_table(every_row, sessions, prior, two_year, section_totals["camp"], picked.lengths)

        same_point = prior_basis == "same_point"
        prior_day = prior_days[0]
        return ForecastResponse(
            year=year,
            session_types=types_by_name(*(s.sessions for s in (two_year, prior) if s is not None), season),
            sessions=rows,
            grand_total=grand_total,
            week_number=(day_offset // 7) + 1 if day_offset is not None else None,
            day_offset=day_offset,
            prior_basis=prior_basis,
            prior_unavailable_reason=prior_unavailable_reason,
            not_loaded=sorted(unread),
            opening=opening,
            as_of_date=as_of.isoformat() if as_of else None,
            prior_as_of_date=prior_day.cutoff.isoformat() if same_point and prior_day and prior_day.cutoff else None,
            section_totals=section_totals,
            outside_rows=outside_rows(
                every_row,
                sessions,
                prior,
                two_year,
                section_priors,
                teen_display_name,
                whole=whole,
                lengths=picked.lengths,
            ),
            not_compared=not_compared(
                rows, season, prior, two_year, sections, session_types, whole=whole, lengths=picked.lengths
            ),
            cancelled_seasons=[y for y in (year, year - 1) if season_cancelled(y, lineages)],
            lengths=lengths,
            durations=list(picked.lengths),
            length_teens_only=not rows and season_ran_teens_of_length(season, picked.lengths),
        )

    async def _read_prior_season(
        self,
        year: int,
        back: int,
        session_types: list[str],
        day: ReadDay | None,
        pair: tuple[dict[int, Any], set[int], SessionLineages] | None,
        unread: set[ForecastPart],
        *,
        with_max: bool,
    ) -> PriorSeason | None:
        """The season ``back`` years before ``year`` on ``day``, paired with this year's rows.

        ``pair`` is this year's whole season, the rows shown and the lineages; None pairs nothing. None when the season
        has no session in scope or no day to read (``_prior_read_day``); a failed read is logged and named in
        ``unread``, so the forecast still returns with no comparison and says so.
        """
        if day is None:
            return None
        prior_year = year - back
        try:
            sessions = await self.repository.fetch_sessions(prior_year, list(DISPLAY_SESSION_TYPES))
            scope = resolve_scope_ids(sessions, session_types)
            if not sessions:
                return None
            on_the_day: Callable[[list[Any]], list[Any]]
            if (cutoff := day.cutoff) is None:
                records = await self.repository.fetch_attendees(prior_year, expand_person=True)

                def on_the_day(found: list[Any]) -> list[Any]:
                    return found
            else:
                records = await fetch_by_day_enrolled(self.repository, prior_year, expand_person=True)

                def on_the_day(found: list[Any]) -> list[Any]:
                    return enrolled_on(found, cutoff, day.since)[0]

            pairing = None
            if pair is not None:
                season, shown, lineages = pair
                pairing = pair_season(season, shown, sessions, lineages, year, prior_year)
                scope -= pairing.off.keys()
            campers = read_season(records, pairing or SeasonPairing({}, {}, {}), sessions, on_the_day)
            configs = await self._session_configs(prior_year, unread) if with_max else {}
            return PriorSeason(sessions, scope, campers, pairing, configs)
        except Exception:
            logger.warning("Failed to read %d for the comparison, continuing without it", prior_year, exc_info=True)
            unread.add(EARLIER_SEASONS[back])
            return None

    async def _session_configs(self, year: int, unread: set[ForecastPart]) -> SessionConfigs:
        """The season's typed Maxes; none when they cannot be read (logged, and named in ``unread``), so only the Max
        columns go blank."""
        try:
            return session_configs(await self.repository.fetch_availability_config(year))
        except Exception:
            logger.warning("Failed to read the %d session Maxes, continuing without them", year, exc_info=True)
            unread.add("maxes")
            return {}

    @staticmethod
    def _with_max(
        row: SessionForecast,
        own_rows: dict[int, SessionForecast],
        sessions: dict[int, Any],
        configs: SessionConfigs,
    ) -> SessionForecast:
        """A shown row with its Max: a session's with its all-gender cabins', a cabin's and a teen program's own."""

        def held(cabin: int) -> int:
            own = own_rows.get(cabin)
            return 0 if own is None else own.enrolled + (own.waitlisted or 0)

        limit, missing = (
            (own_max(configs, teen_config_key(row.session_type)), None)
            if row.session_type in SUMMER_TEEN_TYPES
            else session_max(row.session_cm_id, sessions, configs, held)
        )
        return row.model_copy(
            update={
                "max": limit,
                "max_missing": missing,
            }
        )

    async def _prior_read_day(
        self,
        year: int,
        back: int,
        offset: int | None,
        week0_window: bool,
        opening: Opening | None,
        unread: set[ForecastPart],
    ) -> ReadDay | None:
        """``read_day`` in the season ``back`` years before ``year``; its final with neither an offset nor an opening.
        None too when its dates cannot be read (logged, and named in ``unread``)."""
        if offset is None and opening is None:
            return ReadDay()
        prior_year = year - back
        try:
            return read_day(await self.repository.fetch_registration_dates(prior_year), offset, week0_window, opening)
        except Exception:
            logger.warning("Failed to read %d for the comparison, continuing without it", prior_year, exc_info=True)
            unread.add(EARLIER_SEASONS[back])
            return None

    async def _load_lineages(self, unread: set[ForecastPart]) -> SessionLineages | None:
        """The session lineage resolver for the row priors; None (logged, and named in ``unread``) when it cannot be
        read, so the forecast still returns, with no prior-year comparison, as a failed prior read does."""
        try:
            return await load_session_lineages(self.repository)
        except Exception:
            logger.warning("Failed to load session lineages, continuing without comparison", exc_info=True)
            unread.add("pairing")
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
        shown: Sequence[SessionForecast] = (),
    ) -> SessionForecast:
        """A total over ``rows``, each session, all-gender cabin and teen program by itself.

        Enrolled, goals and revenue add the rows up. The prior years are that season's WHOLE SCOPE
        (``PriorSeason.by_section``), not the sum of the rows that happened to match a current session.

        Max adds up the ``shown`` rows that count on their own (each has its all-gender cabins' in it) and have one, and
        is compared with their campers only, as the goal is.
        """
        with_max = [s for s in shown if s.parent_cm_id is None and s.max is not None]
        limit = sum(s.max or 0 for s in with_max) if with_max else None
        max_enrolled = sum(s.enrolled for s in with_max) if with_max else None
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
            max=limit,
            max_enrolled=max_enrolled,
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
