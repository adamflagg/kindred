"""A session cancelled in one season is not compared with the other's, and every Analytics page says the same about it
(owner, Jan 1, 2027). His example: Taste of Camp 90, cancelled, 100; the rest 900, 950, 1,000. The third season reads
1,100 beside 950, a change of 50; the second has no Taste of Camp, and reads 950 beside 900, a change of 50."""

from __future__ import annotations

import sqlite3
from collections.abc import Iterator
from datetime import date
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock

import pytest

from api.constants.collections import ATTENDEES, CAMP_SESSIONS
from api.schemas.day1 import Day1Response, Day1YearData
from api.services.cancellation_service import CancellationService
from api.services.day1_service import Day1Service
from api.services.drilldown_service import DrilldownService
from api.services.forecast_service import ForecastService
from api.services.geo_service import GeoService, clear_person_id_cache
from api.services.historical_service import HistoricalService
from api.services.metrics_sql_repository import MetricsSQLRepository
from api.services.registration_service import RegistrationService
from api.services.today_service import TodayService
from api.services.velocity_service import VelocityService
from api.services.waitlist_service import WaitlistService
from api.utils.cancelled import RUNNING_FILTER, RUNNING_SIGN_UPS_FILTER
from api.utils.session_metrics import Picked
from tests.unit.api.cancelled_seasons import CAMP, CANCELLED, FIRST, LIVE, OVER, SECOND, TASTE, seasons


@pytest.fixture(scope="module")
def camp() -> Iterator[Any]:
    """Typed as Any: the services name the other repository, which has the same reads."""
    conn = seasons()
    yield MetricsSQLRepository(conn=conn)
    conn.close()


@pytest.fixture
def other_camp() -> Iterator[Any]:
    """Another set of seasons, built by the test."""
    built: list[sqlite3.Connection] = []

    def build(*args: Any, **kwargs: Any) -> MetricsSQLRepository:
        built.append(seasons(*args, **kwargs))
        return MetricsSQLRepository(conn=built[-1])

    yield build
    for conn in built:
        conn.close()


# ---------------------------------------------------------------------------------------------------------------------
# Forecast
# ---------------------------------------------------------------------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.parametrize("today", [LIVE, OVER])
async def test_forecast_of_the_third_season(camp: Any, today: date) -> None:
    page = await ForecastService(camp).calculate_forecast(year=2025, session_types=CAMP, today=today)
    rows = {
        r.session_cm_id: (r.enrolled, r.prior_year_count, r.participants_vs_prior_year, r.two_year_prior_count)
        for r in page.sessions
    }
    assert rows == {TASTE: (100, None, None, 90), FIRST: (500, 450, 50, 400), SECOND: (500, 500, 0, 500)}
    for total in (page.grand_total, page.section_totals["camp"]):
        assert (total.enrolled, total.prior_year_count, total.participants_vs_prior_year) == (1100, 950, 50)
        assert total.two_year_prior_count == 990  # 2023 ran it, and so does 2025
    told = page.not_compared["camp"]
    assert [(s.cm_id, s.name, s.campers) for s in told.this_year] == [(TASTE, "Taste of Camp", 100)]
    assert (told.prior, told.two_year) == ([], [])


@pytest.mark.asyncio
async def test_forecast_of_the_second_season(camp: Any) -> None:
    page = await ForecastService(camp).calculate_forecast(year=2024, session_types=CAMP, today=OVER)
    assert TASTE not in {r.session_cm_id for r in page.sessions}
    for total in (page.grand_total, page.section_totals["camp"]):
        assert (total.enrolled, total.prior_year_count, total.participants_vs_prior_year) == (950, 900, 50)
    assert page.outside_rows == {}
    told = page.not_compared["camp"]
    assert told.this_year == []
    assert [(s.name, s.campers) for s in told.prior] == [("Taste of Camp", 90)]


@pytest.mark.asyncio
async def test_forecast_by_length_names_what_was_cancelled(camp: Any) -> None:
    page = await ForecastService(camp).calculate_forecast(year=2025, session_types=CAMP, today=OVER)
    assert page.lengths is not None
    week = next(row for row in page.lengths.rows if row.length == "1-week")
    assert (week.enrolled, week.prior_year_count, week.participants_vs_prior_year) == (100, None, None)
    assert [s.name for s in week.not_compared] == ["Taste of Camp"]
    assert week.by_session is None
    total = page.lengths.total
    assert total is not None
    assert (total.enrolled, total.prior_year_count, total.participants_vs_prior_year) == (1100, 950, 50)


@pytest.mark.asyncio
async def test_forecast_of_two_lengths_one_of_them_cancelled_last_year(camp: Any) -> None:
    page = await ForecastService(camp).calculate_forecast(
        year=2025, session_types=CAMP, picked=Picked(lengths=["1-week", "3-week"]), today=OVER
    )
    assert page.lengths is not None
    assert page.lengths.total is not None
    for total in (page.grand_total, page.section_totals["camp"], page.lengths.total):
        assert (total.enrolled, total.prior_year_count, total.participants_vs_prior_year) == (1100, 950, 50)
    assert page.section_totals["camp"].compared_enrolled == 1000


@pytest.mark.asyncio
@pytest.mark.parametrize("picked", [Picked(TASTE), Picked((TASTE,), picked_in=2025)])
async def test_forecast_of_the_cancelled_session_alone_compares_nothing(camp: Any, picked: Picked) -> None:
    page = await ForecastService(camp).calculate_forecast(year=2025, session_types=CAMP, picked=picked, today=OVER)
    total = page.grand_total
    assert (total.enrolled, total.prior_year_count, total.participants_vs_prior_year) == (100, None, None)
    assert [s.name for s in page.not_compared["camp"].this_year] == ["Taste of Camp"]


@pytest.mark.asyncio
async def test_forecast_of_a_mix_leaves_out_the_cancelled_one(camp: Any) -> None:
    page = await ForecastService(camp).calculate_forecast(
        year=2025, session_types=CAMP, picked=Picked((TASTE, FIRST)), today=OVER
    )
    total = page.grand_total
    assert (total.enrolled, total.prior_year_count, total.participants_vs_prior_year) == (600, 450, 50)


# Everything 2025 offers was cancelled in 2024, which also ran a Session 1 that 2025 does not have: 100, and 40 beside it
ONLY_CANCELLED = {2023: {TASTE: 90, FIRST: 400}, 2024: {TASTE: 0, FIRST: 40}, 2025: {TASTE: 100}}


@pytest.mark.asyncio
@pytest.mark.parametrize("picked", [Picked(), Picked(lengths=["1-week", "3-week"])])
async def test_forecast_shows_no_loss_where_last_year_cancelled_all_this_year_offers(
    other_camp: Any, picked: Picked
) -> None:
    """Nothing is left to compare with, so a session not offered any more is no loss either (owner, Jan 1, 2027: "we'd
    understandably have nothing to compare it to")."""
    camp = other_camp(ONLY_CANCELLED)
    page = await ForecastService(camp).calculate_forecast(year=2025, session_types=CAMP, picked=picked, today=OVER)
    assert page.lengths is not None
    assert page.lengths.total is not None
    for total in (page.grand_total, page.section_totals["camp"], page.lengths.total):
        assert (total.enrolled, total.prior_year_count, total.participants_vs_prior_year) == (100, 40, None)
    assert page.grand_total.compared_enrolled is None  # nobody is compared, which is not "0 compared"
    assert {r.length: r.participants_vs_prior_year for r in page.lengths.rows} == {"1-week": None, "3-week": None}


@pytest.mark.asyncio
async def test_forecast_of_the_cancelled_session_and_a_kind_shows_no_loss(other_camp: Any) -> None:
    page = await ForecastService(other_camp(ONLY_CANCELLED)).calculate_forecast(
        year=2025, session_types=CAMP, picked=Picked(TASTE, kinds=("main",)), today=OVER
    )
    for total in (page.grand_total, page.section_totals["camp"]):
        assert (total.enrolled, total.prior_year_count, total.participants_vs_prior_year) == (100, 40, None)


@pytest.mark.asyncio
@pytest.mark.parametrize("picked", [Picked(), Picked(lengths=["1-week", "3-week"])])
async def test_a_session_that_did_not_run_this_year_compares_nothing(other_camp: Any, picked: Picked) -> None:
    """CampMinder dropped this year's Session 2, which has nobody in it: that is no session to compare with."""
    repo = other_camp({2024: {TASTE: 0, FIRST: 40}, 2025: {TASTE: 100, SECOND: 0}}, left=0, waiting=0)
    repo._conn.execute("UPDATE camp_sessions SET retired_at = ? WHERE cm_id = ?", (CANCELLED, SECOND))
    page = await ForecastService(repo).calculate_forecast(year=2025, session_types=CAMP, picked=picked, today=OVER)
    assert page.lengths is not None
    assert page.lengths.total is not None
    for total in (page.grand_total, page.section_totals["camp"], page.lengths.total):
        assert (total.enrolled, total.prior_year_count, total.participants_vs_prior_year) == (100, 40, None)
    fill = await TodayService(repo).session_fill(2025, CAMP, picked=picked, today=LIVE)
    assert fill.total is not None
    assert (fill.total.prior, fill.total.compared_enrolled) == (40, None)


@pytest.mark.asyncio
async def test_forecast_still_counts_a_session_not_offered_beside_one_that_compares(other_camp: Any) -> None:
    camp = other_camp({2024: {TASTE: 0, FIRST: 40, SECOND: 50}, 2025: {TASTE: 100, SECOND: 55}})
    page = await ForecastService(camp).calculate_forecast(year=2025, session_types=CAMP, today=OVER)
    for total in (page.grand_total, page.section_totals["camp"]):
        assert (total.enrolled, total.prior_year_count, total.participants_vs_prior_year) == (155, 90, 55 - 90)


@pytest.mark.asyncio
async def test_session_fill_shows_no_loss_there_either(other_camp: Any) -> None:
    page = await TodayService(other_camp(ONLY_CANCELLED)).session_fill(2025, CAMP, today=LIVE)
    assert page.total is not None
    assert (page.total.prior, page.total.compared_enrolled) == (40, None)
    assert page.not_compared is not None
    assert page.not_compared.nothing_left


# ---------------------------------------------------------------------------------------------------------------------
# Today: always beside last year on the same day of registration
# ---------------------------------------------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_today_in_the_third_season(camp: Any) -> None:
    page = await TodayService(camp).session_fill(2025, CAMP, today=LIVE)
    assert {r.session_cm_id: (r.enrolled, r.prior) for r in page.rows} == {
        TASTE: (100, None),
        FIRST: (500, 450),
        SECOND: (500, 500),
    }
    assert page.total is not None
    assert (page.total.prior, page.total.compared_enrolled, page.total.outside_rows) == (950, 1000, {})
    assert page.headline_compared == 1000
    assert page.not_compared is not None
    assert [(s.cm_id, s.campers) for s in page.not_compared.this_year] == [(TASTE, 100)]
    assert (page.not_compared.prior, page.not_compared.nothing_left) == ([], False)
    assert page.lengths is not None
    assert {r.length: r.prior for r in page.lengths.rows} == {"1-week": None, "3-week": 950}


@pytest.mark.asyncio
async def test_today_in_the_second_season(camp: Any) -> None:
    page = await TodayService(camp).session_fill(2024, CAMP, today=OVER)
    assert [r.session_cm_id for r in page.rows] == [FIRST, SECOND]
    assert page.total is not None
    assert (page.total.prior, page.total.compared_enrolled, page.total.outside_rows) == (900, 950, {})
    assert page.headline_compared is None  # this year has nobody to leave out of its side
    assert page.not_compared is not None
    assert [(s.cm_id, s.campers) for s in page.not_compared.prior] == [(TASTE, 90)]
    assert page.lengths is not None
    assert [r.length for r in page.lengths.rows] == ["3-week"]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("picked", "prior", "compared"),
    [
        pytest.param(Picked(lengths="1-week"), None, 0, id="its length"),
        pytest.param(Picked(lengths=["1-week", "3-week"]), 950, 1000, id="two lengths"),
    ],
)
async def test_today_with_a_length_picked(camp: Any, picked: Picked, prior: int | None, compared: int) -> None:
    page = await TodayService(camp).session_fill(2025, CAMP, picked, today=LIVE)
    assert page.length is not None
    assert (page.length.prior, page.headline_compared, page.length.not_run) == (prior, compared, [])
    assert page.not_compared is not None
    assert page.not_compared.nothing_left is (prior is None)


@pytest.mark.asyncio
async def test_today_of_the_cancelled_session_alone_and_of_a_mix(camp: Any) -> None:
    alone = await TodayService(camp).session_fill(2025, CAMP, Picked(TASTE), today=LIVE)
    assert alone.not_compared is not None
    assert (alone.headline_compared, alone.not_compared.nothing_left) == (0, True)
    mix = await TodayService(camp).session_fill(2025, CAMP, Picked((TASTE, FIRST)), today=LIVE)
    assert mix.not_compared is not None
    assert (mix.headline_compared, mix.not_compared.nothing_left) == (500, False)
    assert mix.total is not None
    assert (mix.total.prior, mix.total.compared_enrolled) == (450, 500)


@pytest.mark.asyncio
async def test_a_season_with_every_session_cancelled_is_compared_with_nothing(other_camp: Any) -> None:
    repo = other_camp(cancelled={2024: {TASTE, FIRST, SECOND}})
    for year in (2025, 2024):
        today = await TodayService(repo).session_fill(year, CAMP, today=OVER)
        assert today.not_compared is not None
        assert (today.not_compared.cancelled_seasons, today.not_compared.nothing_left) == ([2024], True)
        assert today.total is not None
        assert today.total.prior is None
        forecast = await ForecastService(repo).calculate_forecast(year=year, session_types=CAMP, today=OVER)
        assert forecast.cancelled_seasons == [2024]
        assert (forecast.grand_total.prior_year_count, forecast.grand_total.participants_vs_prior_year) == (None, None)


# ---------------------------------------------------------------------------------------------------------------------
# The pages where staff switch Compare on: both seasons leave it out, so every table's two columns make its change
# ---------------------------------------------------------------------------------------------------------------------

BESIDE = [
    # the season shown, the one beside it, and each season's sessions that stay
    pytest.param(2025, 2024, {FIRST: (500, 450), SECOND: (500, 500)}, id="the third season"),
    pytest.param(2024, 2023, {FIRST: (450, 400), SECOND: (500, 500)}, id="the second season"),
]


@pytest.mark.asyncio
@pytest.mark.parametrize(("year", "other", "stay"), BESIDE)
async def test_overview_beside_another_season(
    camp: Any, year: int, other: int, stay: dict[int, tuple[int, int]]
) -> None:
    service = RegistrationService(camp)
    now = await service.calculate_registration(year, CAMP, beside=other, today=OVER)
    then = await service.calculate_registration(other, CAMP, same_point_of=year, today=OVER)
    for page, side in ((now, 0), (then, 1)):
        counts = {sid: figures[side] for sid, figures in stay.items()}
        assert {r.session_cm_id: r.count for r in page.by_session} == counts
        assert page.total_enrolled == sum(counts.values())
        assert sum(g.count for g in page.by_gender) == sum(c.count for c in page.by_city) == page.total_enrolled
        assert (page.total_waitlisted, page.total_cancelled) == (6, 8)
    alone = await service.calculate_registration(2025, CAMP, today=OVER)
    assert alone.total_enrolled == 1100


@pytest.mark.asyncio
async def test_overview_of_a_pick_beside_another_season(camp: Any) -> None:
    service = RegistrationService(camp)
    for picked, count in (
        (Picked((TASTE, FIRST), all_parts=True), 500),
        (Picked(TASTE), 0),
        (Picked(lengths=["1-week", "3-week"]), 1000),
        (Picked((FIRST,), kinds=("embedded",)), 500),
    ):
        page = await service.calculate_registration(2025, CAMP, picked=picked, beside=2024, today=OVER)
        assert page.total_enrolled == count
    every_type = await service.calculate_registration(2025, None, beside=2024, today=OVER)
    assert every_type.total_enrolled == 1000


@pytest.mark.asyncio
@pytest.mark.parametrize(("year", "other", "stay"), BESIDE)
async def test_waitlist_and_cancellations_beside_another_season(
    camp: Any, year: int, other: int, stay: dict[int, tuple[int, int]]
) -> None:
    asked: list[tuple[int, dict[str, Any]]] = [(year, {"beside": other}), (other, {"same_point_of": year})]
    for one, ask in asked:
        waiting = await WaitlistService(camp).calculate_waitlist(one, CAMP, today=OVER, **ask)
        assert waiting.total_waitlisted == 6
        assert {r.session_cm_id for r in waiting.by_session} == set(stay)
        left = await CancellationService(camp).calculate_cancellations(one, CAMP, today=OVER, **ask)
        assert left.total_cancelled == 8
        assert {r.session_cm_id for r in left.by_session} == set(stay)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("kind", "value", "statuses", "figure"),
    [
        ("grade", "5", None, 1000),
        ("city", "Springfield, IL", None, 1000),
        ("session", str(TASTE), None, 0),
        ("session_length", "1-week", None, 0),
        ("waitlist_total", "", ["waitlisted"], 6),
        ("grade", "5", ["waitlisted"], 6),
        ("cancellation_total", "", ["cancelled"], 8),
    ],
)
async def test_a_list_is_as_long_as_its_figure(
    camp: Any, kind: str, value: str, statuses: list[str] | None, figure: int
) -> None:
    ask: dict[str, Any] = {"session_types": CAMP, "status_filter": statuses}
    found = await DrilldownService(camp).get_attendees_for_breakdown(2025, kind, value, beside=2024, **ask)
    assert len(found) == figure
    everybody = await DrilldownService(camp).get_attendees_for_breakdown(2025, kind, value, **ask)
    assert len(everybody) > figure


# ---------------------------------------------------------------------------------------------------------------------
# Trends > Day 1: each year's own count, and a change that leaves out what the other year cancelled
# ---------------------------------------------------------------------------------------------------------------------


def _opening_day(season: Day1YearData | Day1Response) -> int:
    return season.tiers[0].total.count


@pytest.mark.asyncio
@pytest.mark.parametrize("types", [None, CAMP])
async def test_day_1_of_the_third_season(other_camp: Any, types: list[str] | None) -> None:
    page = await Day1Service(other_camp(day=0)).get_day1(2025, types)
    last, older = page.prior_years
    assert (_opening_day(page), _opening_day(last), _opening_day(older)) == (1100, 950, 990)
    assert last.this_year is not None
    assert last.this_year[0].total.count - _opening_day(last) == 50
    assert older.this_year is None  # 2023 ran Taste of Camp, as 2025 does: everybody is compared
    assert last.not_compared is not None
    assert [s.name for s in last.not_compared.this_year] == ["Taste of Camp"]


@pytest.mark.asyncio
async def test_day_1_of_the_second_season_and_of_a_pick(other_camp: Any) -> None:
    repo = other_camp(day=0)
    [last, _older] = (await Day1Service(repo).get_day1(2024, CAMP)).prior_years
    assert (_opening_day(last), last.this_year) == (900, None)
    assert last.not_compared is not None
    assert [s.name for s in last.not_compared.prior] == ["Taste of Camp"]
    [last, _older] = (await Day1Service(repo).get_day1(2025, CAMP, Picked((TASTE, FIRST)))).prior_years
    assert last.this_year is not None
    assert (last.this_year[0].total.count, _opening_day(last)) == (500, 450)
    [last, _older] = (await Day1Service(repo).get_day1(2025, CAMP, Picked(TASTE))).prior_years
    assert last.not_compared is not None
    assert last.not_compared.nothing_left


# ---------------------------------------------------------------------------------------------------------------------
# Manage > Geo Data compares nothing: a cancelled session's campers are not on it
# ---------------------------------------------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_geo_data_reads_no_cancelled_session(monkeypatch: pytest.MonkeyPatch) -> None:
    asked: list[tuple[str, str]] = []
    session = SimpleNamespace(
        cm_id=FIRST, session_type="main", start_date="2025-06-15", end_date="2025-07-04", parent_id=None
    )

    async def page(_self: Any, collection: str, query: dict[str, str]) -> list[Any]:
        asked.append((collection, query["filter"]))
        return [session] if collection == CAMP_SESSIONS else []

    monkeypatch.setattr(GeoService, "_page", page)
    clear_person_id_cache()
    service = GeoService(MagicMock())
    await service._fetch_active_person_pb_ids(2025, ["main"])
    await service._fetch_duration_person_pb_ids(2025, Picked(lengths="3-week"))
    clear_person_id_cache()
    assert [collection for collection, _ in asked] == [CAMP_SESSIONS, ATTENDEES] * 2
    for collection, query in asked:
        assert (RUNNING_FILTER if collection == CAMP_SESSIONS else RUNNING_SIGN_UPS_FILTER) in query


@pytest.mark.asyncio
async def test_geo_data_dates_the_summer_by_every_main_session_on_file(monkeypatch: pytest.MonkeyPatch) -> None:
    """A teen program that ran beside a main session since cancelled stays on the page."""
    filed = [
        SimpleNamespace(cm_id=FIRST, session_type="main", start_date="2025-06-08", end_date="2025-06-14"),
        SimpleNamespace(cm_id=SECOND, session_type="main", start_date="2025-07-06", end_date="2025-07-25"),
        SimpleNamespace(cm_id=1000410, session_type="tli", start_date="2025-06-09", end_date="2025-06-18"),
    ]
    for session in filed:
        session.parent_id, session.cancelled_at = None, CANCELLED if session.cm_id == FIRST else ""

    async def page(_self: Any, _collection: str, _query: dict[str, str]) -> list[Any]:
        return filed

    monkeypatch.setattr(GeoService, "_page", page)
    service = GeoService(MagicMock())
    assert await service._resolve_scope_cm_ids(2025, ["main", "tli"], Picked()) == {SECOND, 1000410}


# ---------------------------------------------------------------------------------------------------------------------
# Velocity, Trends > Cancellations and Today's Pace: this year's line whole, each other season compared by itself
# ---------------------------------------------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_velocity_in_the_third_season(camp: Any) -> None:
    page = await VelocityService(camp).get_velocity(2025, compare_years=[2024, 2023], session_types=CAMP, today=LIVE)
    last, older = page.prior_years
    assert (page.daily[-1].enrolled, last.at_current_point, older.at_current_point) == (1100, 950, 990)
    assert (page.daily[-1].gross_enrolled, last.applications_at_current_point) == (1121, 964)
    assert last.beside is not None
    assert (last.beside.daily[-1].enrolled, last.beside.daily[-1].gross_enrolled) == (1000, 1014)
    assert [(p.day_offset, p.enrolled) for p in last.beside.daily] != [(p.day_offset, p.enrolled) for p in page.daily]
    assert last.beside.weekly[-1].enrolled == 1000
    assert older.beside is None
    assert [s.name for s in page.not_compared[2024].this_year] == ["Taste of Camp"]
    assert not page.not_compared[2023].this_year
    rows = {(s.year, s.current_session_cm_id): s.enrolled_at_current_week for s in page.prior_year_session_summaries}
    assert rows == {(2024, FIRST): 450, (2024, SECOND): 500, (2023, TASTE): 90, (2023, FIRST): 400, (2023, SECOND): 500}


@pytest.mark.asyncio
async def test_velocity_in_the_second_season(camp: Any) -> None:
    page = await VelocityService(camp).get_velocity(2024, compare_years=[2023], session_types=CAMP, today=OVER)
    [last] = page.prior_years
    assert (page.daily[-1].enrolled, last.at_current_point, last.beside) == (950, 900, None)
    assert {s.current_session_cm_id for s in page.prior_year_session_summaries} == {FIRST, SECOND}
    assert [s.name for s in page.not_compared[2023].prior] == ["Taste of Camp"]


@pytest.mark.asyncio
async def test_trends_cancellations(camp: Any) -> None:
    page = await VelocityService(camp).get_velocity(
        2025, compare_years=[2024, 2023], session_types=CAMP, metric="cancellation", today=LIVE
    )
    last, older = page.prior_year_cancelled_to_date
    assert (page.cancelled_to_date, last.cancelled_at_current_week, older.cancelled_at_current_week) == (12, 8, 12)
    assert (last.beside, older.beside) == (8, None)
    assert page.prior_years[0].beside is not None
    assert page.prior_years[0].beside.weekly[-1].enrolled == page.prior_years[0].weekly[-1].enrolled


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("picked", "numbers"),
    [
        pytest.param(Picked((TASTE, FIRST)), (600, 450, 500), id="a mix"),
        pytest.param(Picked(lengths=["1-week", "3-week"]), (1100, 950, 1000), id="two lengths"),
        pytest.param(Picked(TASTE), None, id="the cancelled session alone"),
        pytest.param(Picked(lengths="1-week"), None, id="its length"),
    ],
)
async def test_velocity_of_a_pick(camp: Any, picked: Picked, numbers: tuple[int, int, int] | None) -> None:
    page = await VelocityService(camp).get_velocity(2025, picked, compare_years=[2024], session_types=CAMP, today=LIVE)
    assert page.not_compared[2024].nothing_left is (numbers is None)
    if numbers is None:
        assert [page.prior_years, page.prior_year_cancelled_to_date, page.prior_year_session_summaries] == [[], [], []]
        return
    [last] = page.prior_years
    assert last.beside is not None
    assert (page.daily[-1].enrolled, last.at_current_point, last.beside.daily[-1].enrolled) == numbers


@pytest.mark.asyncio
async def test_velocity_and_day_1_beside_a_season_cancelled_whole(other_camp: Any) -> None:
    repo = other_camp(cancelled={2024: {TASTE, FIRST, SECOND}})
    page = await VelocityService(repo).get_velocity(2025, compare_years=[2024, 2023], session_types=CAMP, today=LIVE)
    assert [p.year for p in page.prior_years] == [2023]
    assert (page.not_compared[2024].cancelled_seasons, page.not_compared[2024].nothing_left) == ([2024], True)
    [last, _older] = (await Day1Service(repo).get_day1(2025, CAMP)).prior_years
    assert last.not_compared is not None
    assert last.not_compared.nothing_left


# ---------------------------------------------------------------------------------------------------------------------
# Trends > Overview: each season's own total stays plain; its change from the season before is like for like
# ---------------------------------------------------------------------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("picked", "totals", "beside"),
    [
        pytest.param(Picked(), [990, 950, 1100], [None, (950, 900), (1000, 950)], id="everything"),
        pytest.param(Picked((TASTE, FIRST)), [490, 450, 600], [None, (450, 400), (500, 450)], id="a mix"),
        pytest.param(Picked(FIRST), [400, 450, 500], [None, None, None], id="a session that ran every year"),
    ],
)
async def test_trends_overview(
    camp: Any, picked: Picked, totals: list[int], beside: list[tuple[int, int] | None]
) -> None:
    years = (await HistoricalService(camp).calculate_historical_trends([2023, 2024, 2025], CAMP, picked)).years
    assert [y.total_enrolled for y in years] == totals
    changes = [None if y.beside_last is None else (y.beside_last.this_year, y.beside_last.last_year) for y in years]
    assert changes == beside


@pytest.mark.asyncio
async def test_trends_overview_of_what_was_cancelled(camp: Any, other_camp: Any) -> None:
    trends = HistoricalService(camp)
    for picked in (Picked(TASTE), Picked(lengths="1-week")):
        years = (await trends.calculate_historical_trends([2023, 2024, 2025], CAMP, picked)).years
        assert [(y.total_enrolled, y.cancelled_in_view) for y in years] == [(90, False), (0, True), (100, False)]
        assert [y.not_compared.nothing_left if y.not_compared else None for y in years] == [None, True, True]
    whole = HistoricalService(other_camp(cancelled={2024: {TASTE, FIRST, SECOND}}))
    years = (await whole.calculate_historical_trends([2023, 2024, 2025], CAMP)).years
    assert [y.cancelled_in_view for y in years] == [False, True, False]
