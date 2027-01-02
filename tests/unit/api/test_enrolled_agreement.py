"""Every page that counts enrolled campers gives one count per session (owner, 2026-12-22): Today, Overview, Geographic,
Forecast, Velocity's Enrolled view, Retention and Trends > Overview. So do the pages that count who cancelled.

One made-up season served to them all, holding every camper a page could count on the wrong day: approved after the day
shown, let in off the waitlist, cancelled in the evening, in two sessions, and never given a spot. Read on an ordinary
day and on the day after each opening, where a page of its own would drift first.
"""

from collections.abc import Callable
from datetime import timedelta
from types import SimpleNamespace
from typing import Any

import pytest

from api.services.cancellation_service import CancellationService
from api.services.forecast_service import ForecastService
from api.services.historical_service import HistoricalService
from api.services.registration_service import RegistrationService
from api.services.retention_service import RetentionService
from api.services.today_service import TodayService
from api.services.velocity_service import VelocityService
from api.utils.session_metrics import Picked
from tests.unit.api.test_velocity_enrolled import (
    AG,
    CAMP,
    FIRST,
    NORTH,
    S1,
    S2,
    SECOND,
    SESSIONS,
    SOUTH,
    STARTS,
    Charges,
    Records,
    _app,
    _on,
    _repo,
)

OPENS = {"priority_reg_date": 0, "early_reg_date": 7, "open_reg_date": 14}
CANCELLED, WITHDRAWN, DISMISSED = 32, 256, 64
PAGES = (
    "today",
    "overview",
    "overview_by_length",
    "geographic",
    "forecast",
    "velocity",
    "retention",
    "trends_overview",
)
CANCELLED_PAGES = ("overview", "cancellations", "cancellations_by_session", "trends_cancellations", "trends_overview")


def _evening(app: Any, day: int, year: int) -> Any:
    """The status changed at 9pm Pacific on ``day``, which CampMinder's UTC time puts on the next one."""
    app.enrollment_date = f"{_on(day + 1, year)} 05:00:00.000Z"
    return app


def _season(year: int) -> list[Any]:
    apps = [
        _app(1, 0, 1, year=year),
        _app(1, 0, 1, sid=S2, year=year),  # in two sessions
        _app(2, 0, 9, year=year),  # applied when registration opened, approved nine days later
        _app(3, 0, 20, year=year),  # off the waitlist: charged on day 8, the status date moved again later
        _evening(_app(4, 0, year=year, status_id=CANCELLED), 8, year),
        _app(5, 7, 8, sid=S2, year=year),  # applied at the second opening, approved the day after
        _app(6, 14, 15, sid=AG, year=year),  # the third opening, in the all-gender cabin of Session 2
        _app(7, 0, sid=S1, year=year, status_id=8),
        _app(8, 0, sid=S2, year=year, status_id=4),
    ]
    for app in apps:  # Overview filters on the expanded session's type
        app.expand["session"] = SESSIONS[year][app.expand["session"].cm_id]
    return apps


CHARGES: Charges = {year: {(3, S1): 8, (4, S1): 1} for year in STARTS}


def _served(records: Records) -> Any:
    repo = _repo(records, CHARGES)
    repo.fetch_registration_dates.side_effect = lambda year, **_kw: (
        {name: _on(day, year) for name, day in OPENS.items()} if year in STARTS else {}
    )
    # Geographic adds up its cities, so everybody lives in one
    repo.fetch_persons.side_effect = lambda year: {
        app.person_id: SimpleNamespace(**vars(app.expand["person"]), normalized_city="Springfield, IL")
        for app in records.get(year, [])
    }
    repo.fetch_bunk_assignments.return_value = []
    repo.fetch_status_history.return_value = []
    return repo


async def _per_session(
    year: int, day: int, season: Callable[[int], list[Any]] = _season
) -> dict[str, dict[int, int | None]]:
    """Each page's count for ``year``, looked at on 2027's registration day ``day``."""
    repo, today = _served({2027: season(2027), 2026: season(2026)}), STARTS[2027] + timedelta(days=day)
    live = year == 2027
    fill = await TodayService(repo).session_fill(2027, CAMP, today=today)
    overview = await RegistrationService(repo).calculate_registration(
        year, CAMP, same_point_of=None if live else 2027, today=today
    )
    forecast = await ForecastService(repo).calculate_forecast(year=2027, session_types=CAMP, today=today)
    velocity: dict[int, int | None] = {}
    for sid in (S1, S2):
        page = await VelocityService(repo).get_velocity(
            2027, Picked(sid), compare_years=[2026], session_types=CAMP, today=today
        )
        velocity[sid] = page.daily[-1].enrolled if live else page.prior_years[0].at_current_point
    retention = await RetentionService(repo).calculate_retention(
        year - 1, year, CAMP, same_point_of=None if live else 2027, today=today
    )
    retention_rows = {row.session_cm_id: row.base_count for row in retention.by_session}
    geographic: dict[int, int | None] = {}
    trends: dict[int, int | None] = {}
    for sid in (S1, S2):
        picked = await RegistrationService(repo).calculate_registration(
            year,
            CAMP,
            picked=Picked(sid, all_parts=True, picked_in=2027),
            same_point_of=None if live else 2027,
            today=today,
        )
        geographic[sid] = sum(city.count for city in picked.by_city)
        # Its rows by year read every season as it stands; its live row sets that beside last year on the same day
        [now] = (await HistoricalService(repo).calculate_historical_trends([2027], CAMP, Picked(sid))).years
        trends[sid] = now.total_enrolled if live else picked.total_enrolled
    overview_rows = {row.session_cm_id: row.count for row in overview.by_session}
    # Length Enrollment Comparison and the length charts read these
    by_length = {s.session_cm_id: s.count for row in overview.by_session_length_by_session or [] for s in row.sessions}
    return {
        "today": {r.session_cm_id: r.enrolled if live else r.prior for r in fill.rows if r.session_cm_id in (S1, S2)},
        "overview": {sid: overview_rows.get(sid, 0) for sid in (S1, S2)},
        "overview_by_length": {sid: by_length.get(sid, 0) for sid in (S1, S2)},
        "geographic": geographic,
        "retention": {sid: retention_rows.get(sid, 0) for sid in (S1, S2)},
        "trends_overview": trends,
        "forecast": {
            r.session_cm_id: r.enrolled if live else r.prior_year_count
            for r in forecast.sessions
            if r.session_cm_id in (S1, S2)
        },
        "velocity": velocity,
    }


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("day", "session_1", "session_2"),
    [
        pytest.param(0, 0, 0, id="opening day"),
        pytest.param(1, 2, 1, id="the day after priority opened"),
        pytest.param(5, 2, 1, id="an ordinary day"),
        pytest.param(8, 2, 2, id="the day after early opened"),
        pytest.param(9, 3, 2, id="the day after an evening cancellation"),
        pytest.param(15, 3, 3, id="the day after open registration"),
    ],
)
async def test_last_year_on_the_same_day_is_one_count(day: int, session_1: int, session_2: int) -> None:
    assert await _per_session(2026, day) == {key: {S1: session_1, S2: session_2} for key in PAGES}


@pytest.mark.asyncio
async def test_this_year_today_is_one_count() -> None:
    assert await _per_session(2027, 21) == {key: {S1: 3, S2: 3} for key in PAGES}


@pytest.mark.asyncio
@pytest.mark.parametrize("day", [1, 5, 8, 9, 15, 21])
async def test_a_length_is_one_count_on_every_by_length_table(day: int) -> None:
    """Today's By program length, Forecast's and Overview's Length Enrollment Comparison: last year, and this year."""
    repo, today = _served({2027: _season(2027), 2026: _season(2026)}), STARTS[2027] + timedelta(days=day)
    fill = await TodayService(repo).session_fill(2027, CAMP, today=today)
    forecast = await ForecastService(repo).calculate_forecast(year=2027, session_types=CAMP, today=today)
    overview = await RegistrationService(repo).calculate_registration(2026, CAMP, same_point_of=2027, today=today)
    assert fill.lengths is not None
    assert forecast.lengths is not None
    enrolled = {r.session_cm_id: r.enrolled for r in fill.rows}
    last_year = {r.length: r.prior for r in fill.lengths.rows}
    assert any(last_year.values())
    assert last_year == {r.length: r.prior_year_count for r in forecast.lengths.rows}
    by_length = {r.length_category: r.total for r in overview.by_session_length_by_session or []}
    assert {k: v for k, v in last_year.items() if v} == {k: v for k, v in by_length.items() if v}
    assert {r.length: sum(enrolled[sid] for sid in r.session_cm_ids) for r in fill.lengths.rows} == {
        r.length: r.enrolled for r in forecast.lengths.rows
    }


async def _cancelled_per_session(
    year: int, day: int, season: Callable[[int], list[Any]] = _season
) -> dict[str, dict[int, int | None]]:
    """Each page's cancelled count for ``year``, looked at on 2027's registration day ``day``."""
    repo, today = _served({2027: season(2027), 2026: season(2026)}), STARTS[2027] + timedelta(days=day)
    live = year == 2027
    ask: dict[str, Any] = {"same_point_of": None if live else 2027, "today": today}
    counts: dict[str, dict[int, int | None]] = {page: {} for page in CANCELLED_PAGES}
    for sid in (S1, S2):
        overview = await RegistrationService(repo).calculate_registration(
            year, CAMP, picked=Picked(sid, picked_in=2027, all_parts=True), **ask
        )
        page = await CancellationService(repo).calculate_cancellations(
            year, CAMP, picked=Picked(sid, picked_in=2027), **ask
        )
        curve = await VelocityService(repo).get_velocity(
            2027, Picked(sid), compare_years=[2026], session_types=CAMP, metric="cancellation", today=today
        )
        [now] = (await HistoricalService(repo).calculate_historical_trends([2027], CAMP, Picked(sid))).years
        [last_year] = curve.prior_year_cancelled_to_date
        counts["overview"][sid] = overview.total_cancelled
        counts["cancellations"][sid] = page.total_cancelled
        counts["cancellations_by_session"][sid] = sum(row.total_cancelled for row in page.by_session)
        counts["trends_cancellations"][sid] = curve.cancelled_to_date if live else last_year.cancelled_at_current_week
        counts["trends_overview"][sid] = now.total_cancelled if live else overview.total_cancelled
    return counts


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("day", "session_1"),
    [pytest.param(7, 0, id="the day before"), pytest.param(8, 1, id="the evening it happened"), pytest.param(9, 1)],
)
async def test_who_had_cancelled_last_year_by_the_same_day_is_one_count(day: int, session_1: int) -> None:
    assert await _cancelled_per_session(2026, day) == {key: {S1: session_1, S2: 0} for key in CANCELLED_PAGES}


@pytest.mark.asyncio
async def test_who_has_cancelled_this_year_is_one_count() -> None:
    assert await _cancelled_per_session(2027, 21) == {key: {S1: 1, S2: 0} for key in CANCELLED_PAGES}


@pytest.mark.asyncio
@pytest.mark.parametrize("status_id", [CANCELLED, WITHDRAWN, DISMISSED])
@pytest.mark.parametrize(
    ("year", "day", "left"),
    [
        pytest.param(2026, 7, 0, id="last year, the day before"),
        pytest.param(2026, 8, 1, id="last year, the evening it happened"),
        pytest.param(2027, 21, 1, id="this year"),
    ],
)
async def test_both_cancellations_pages_count_everyone_who_left(status_id: int, year: int, day: int, left: int) -> None:
    """Cancelled, withdrawn or dismissed, out of Session 1. Overview and Trends > Overview count the cancelled only."""

    def season(of: int) -> list[Any]:
        app = _evening(_app(1, 0, year=of, status_id=status_id), 8, of)
        app.expand["session"] = SESSIONS[of][S1]
        return [app]

    counts = await _cancelled_per_session(year, day, season)

    only_cancelled = left if status_id == CANCELLED else 0
    assert {page: of_session[S1] for page, of_session in counts.items()} == {
        "overview": only_cancelled,
        "cancellations": left,
        "cancellations_by_session": left,
        "trends_cancellations": left,
        "trends_overview": only_cancelled,
    }


def _season_of_moves(year: int) -> list[Any]:
    """On day 8 of ``year`` three campers leave Session 2's all-gender cabin, and one leaves half of a session in two."""
    half, other_half = (NORTH, SOUTH) if year == 2027 else (FIRST, SECOND)
    apps = [
        _app(1, 0, 8, sid=AG, year=year, status_id=CANCELLED),
        _app(1, 0, 8, sid=S2, year=year),  # into its other cabins
        _app(2, 0, 8, sid=AG, year=year, status_id=CANCELLED),
        _app(2, 0, 8, sid=S2, year=year),  # the same, and out of Session 1 too
        _app(2, 0, 8, sid=S1, year=year, status_id=CANCELLED),
        _app(3, 0, 8, sid=AG, year=year, status_id=CANCELLED),  # gone from camp
        _app(4, 0, 8, sid=half, year=year, status_id=CANCELLED),
        _app(4, 0, 8, sid=other_half, year=year),  # into the other half
    ]
    for app in apps:
        app.expand["session"] = SESSIONS[year][app.expand["session"].cm_id]
    return apps


@pytest.mark.asyncio
@pytest.mark.parametrize(("year", "day", "left"), [(2026, 7, 0), (2026, 8, 1), (2026, 21, 1), (2027, 21, 1)])
async def test_a_move_inside_a_session_is_a_cancellation_on_no_page(year: int, day: int, left: int) -> None:
    """Session 1 lost one camper and Session 2 one: the two who only changed cabins there are still its campers."""
    assert await _cancelled_per_session(year, day, _season_of_moves) == {
        page: {S1: left, S2: left} for page in CANCELLED_PAGES
    }


@pytest.mark.asyncio
async def test_a_move_to_the_other_half_is_none_with_one_half_picked_alone() -> None:
    """Overview asked for the picked half alone, not every part: its camper went to the other half and is still camp's."""
    page = await RegistrationService(_served({2027: _season_of_moves(2027)})).calculate_registration(
        2027, CAMP, picked=Picked(NORTH), today=STARTS[2027] + timedelta(days=21)
    )
    assert (page.total_enrolled, page.total_cancelled) == (0, 0)


@pytest.mark.asyncio
@pytest.mark.parametrize("year", [2026, 2027])
async def test_the_whole_summer_counts_only_who_left(year: int) -> None:
    """Four campers hold a cancelled record. Two of them left something: one Session 1, one the summer."""
    repo = _served({2027: _season_of_moves(2027), 2026: _season_of_moves(2026)})
    ask: dict[str, Any] = {
        "same_point_of": None if year == 2027 else 2027,
        "today": STARTS[2027] + timedelta(days=21),
    }
    overview = await RegistrationService(repo).calculate_registration(year, CAMP, **ask)
    page = await CancellationService(repo).calculate_cancellations(year, CAMP, **ask)
    trends = (await HistoricalService(repo).calculate_historical_trends([2026, 2027], CAMP)).years
    season = next(row for row in trends if row.year == year)
    assert (overview.total_cancelled, page.total_cancelled, season.total_cancelled) == (2, 2, 2)
    # Enrolled: the two in Session 2's other cabins and the one in the other half. Cancel % is 2 of 5.
    assert (season.total_enrolled, season.cancellation_rate) == (3, 40.0)
    assert (page.has_other_sessions, page.no_other_sessions) == (1, 1)
    assert (page.session_swap_count, page.true_departure_count) == (1, 1)
    assert sum(row.total_cancelled for row in page.by_session) == 2


@pytest.mark.asyncio
@pytest.mark.parametrize(("day", "enrolled"), [(1, 1), (2, 0), (4, 0), (5, 1), (9, 1)])
async def test_the_weeks_between_leaving_and_coming_back_are_one_count(day: int, enrolled: int) -> None:
    """Out of Session 2's all-gender cabin on day 2, into its other cabins on day 5: nobody's camper between."""
    away = [_app(1, 0, 2, sid=AG, year=2026, status_id=CANCELLED), _app(1, 5, sid=S2, year=2026)]
    for app in away:
        app.expand["session"] = SESSIONS[2026][app.expand["session"].cm_id]
    repo, today = _served({2027: _season(2027), 2026: away}), STARTS[2027] + timedelta(days=day)
    fill = await TodayService(repo).session_fill(2027, CAMP, today=today)
    forecast = await ForecastService(repo).calculate_forecast(year=2027, session_types=CAMP, today=today)
    pace = await VelocityService(repo).get_velocity(2027, compare_years=[2026], session_types=CAMP, today=today)
    assert {
        "today": next(row.prior for row in fill.rows if row.session_cm_id == S2),
        "forecast": forecast.section_totals["camp"].prior_year_count,
        "pace": pace.prior_years[0].at_current_point,
    } == {"today": enrolled, "forecast": enrolled, "pace": enrolled}
    assert pace.prior_year_cancelled_to_date[0].cancelled_at_current_week == 0


def _of(*apps: Callable[[int], Any]) -> Callable[[int], list[Any]]:
    """A season of these records only, on the season's own sessions."""

    def season(year: int) -> list[Any]:
        records = [app(year) for app in apps]
        for record in records:
            record.expand["session"] = SESSIONS[year][record.expand["session"].cm_id]
        return records

    return season


def _undated(app: Any) -> Any:
    app.enrollment_date = ""
    return app


WHO_LEFT = {
    # Charged on day 1 (``CHARGES``), out of Session 1 in the evening of day 8
    "after enrolling": lambda status: _of(lambda y: _evening(_app(4, 0, year=y, status_id=status), 8, y)),
    "moved to another session first": lambda status: _of(
        lambda y: _app(1, 0, 3, year=y, status_id=CANCELLED),
        lambda y: _app(1, 3, 8, sid=S2, year=y, status_id=status),
    ),
    "moved inside the session first": lambda status: _of(
        lambda y: _app(1, 0, 3, sid=AG, year=y, status_id=CANCELLED),
        lambda y: _app(1, 3, 8, sid=S2, year=y, status_id=status),
    ),
    # Nobody ever charged them, so the day they applied stands in for the day they got a spot
    "never charged": lambda status: _of(lambda y: _app(1, 2, 8, year=y, status_id=status)),
    "on the day they applied": lambda status: _of(lambda y: _app(1, 2, 2, year=y, status_id=status)),
    "no day known": lambda status: _of(lambda y: _undated(_app(4, 0, year=y, status_id=status))),
}


@pytest.mark.asyncio
@pytest.mark.parametrize("status_id", [CANCELLED, WITHDRAWN, DISMISSED])
@pytest.mark.parametrize(
    ("how", "by_day"),
    [
        ("after enrolling", {0: (0, 0), 1: (1, 0), 7: (1, 0), 8: (0, 0), 9: (0, 0)}),
        ("moved to another session first", {2: (1, 0), 3: (0, 1), 7: (0, 1), 8: (0, 0)}),
        ("moved inside the session first", {2: (0, 1), 3: (0, 1), 7: (0, 1), 8: (0, 0)}),
        ("never charged", {1: (0, 0), 2: (1, 0), 7: (1, 0), 8: (0, 0)}),
        ("on the day they applied", {1: (0, 0), 2: (0, 0), 3: (0, 0)}),
        ("no day known", {0: (0, 0), 1: (0, 0), 8: (0, 0)}),
    ],
)
async def test_a_camper_who_left_was_enrolled_until_that_day(
    how: str, by_day: dict[int, tuple[int, int]], status_id: int
) -> None:
    """Cancelled, withdrawn or dismissed alike (owner, Jan 1, 2027), last year on the same day. This year they are gone."""
    season = WHO_LEFT[how](status_id)
    for day, (session_1, session_2) in by_day.items():
        assert await _per_session(2026, day, season) == {page: {S1: session_1, S2: session_2} for page in PAGES}, day
    assert await _per_session(2027, 21, season) == {page: {S1: 0, S2: 0} for page in PAGES}


@pytest.mark.asyncio
@pytest.mark.parametrize("status_id", [CANCELLED, WITHDRAWN, DISMISSED])
@pytest.mark.parametrize(("day", "left"), [(5, 0), (7, 0), (8, 1), (21, 1)])
async def test_a_move_then_leaving_is_one_cancellation_on_the_day_they_left(
    status_id: int, day: int, left: int
) -> None:
    """Out of Session 2's all-gender cabin into its other cabins on day 3, and out of the session on day 8."""
    season = WHO_LEFT["moved inside the session first"](status_id)
    counts = await _cancelled_per_session(2026, day, season)
    assert {page: of_session[S2] for page, of_session in counts.items()} == dict.fromkeys(CANCELLED_PAGES, left)


@pytest.mark.asyncio
@pytest.mark.parametrize("status_id", [CANCELLED, WITHDRAWN, DISMISSED])
@pytest.mark.parametrize(
    ("how", "left"),
    [
        ("after enrolling", 1),
        ("moved to another session first", 2),
        ("moved inside the session first", 1),
        ("no day known", 0),
    ],
)
async def test_velocitys_cancelled_is_the_cancellations_pages(how: str, left: int, status_id: int) -> None:
    """The spots given up on its Enrolled view, as Trends > Cancellations counts them: in all and by session."""
    repo, today = _served({2027: WHO_LEFT[how](status_id)(2027)}), STARTS[2027] + timedelta(days=21)
    ask: dict[str, Any] = {"session_types": CAMP, "today": today}
    velocity = await VelocityService(repo).get_velocity(2027, **ask)
    page = await VelocityService(repo).get_velocity(2027, metric="cancellation", **ask)
    assert velocity.cancelled_to_date == page.cancelled_to_date == left
    gone = {row.session_cm_id: row.weekly[-1].enrolled for row in page.by_session}
    assert {row.session_cm_id: sum(week.weekly_cancelled for week in row.weekly) for row in velocity.by_session} == gone
