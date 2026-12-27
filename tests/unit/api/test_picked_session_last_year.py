"""A session picked on Overview, Geographic, Cancellations, Day 1 and Today reads the same sessions of last year (owner, 2026-12-22).

The page sends the pick with the season it was picked in (``picked_in``). In any other season the server reads the match
by session lineage plus the embedded sessions added to it, each camper once (``season_pairing.pick_in_season``), so the
pages can't disagree about what "Session 2 last year" is, and each names what was added in.
"""

from collections import Counter
from datetime import timedelta
from typing import Any

import pytest

from api.schemas.day1 import Day1Response
from api.schemas.metrics import (
    CancellationMetricsResponse,
    RegistrationMetricsResponse,
    RetentionTrendsResponse,
    YearMetrics,
)
from api.services.cancellation_service import CancellationService
from api.services.day1_service import Day1Service
from api.services.historical_service import HistoricalService
from api.services.registration_service import RegistrationService
from api.services.retention_trends_service import RetentionTrendsService
from api.services.today_service import TodayService
from api.services.velocity_service import VelocityService
from tests.unit.api.test_velocity_added_in import (
    CABIN,
    CLOSING,
    FIRST,
    INSIDE,
    INSIDE_CABIN,
    JOINED,
    LAST_YEAR,
    LINEAGES,
    SEASONS,
    SECOND,
    STARTER,
    THIRD,
    THIS_YEAR,
    _campers,
)
from tests.unit.api.test_velocity_enrolled import CAMP, STARTS, _app, _repo

DAY = STARTS[2027] + timedelta(days=20)
CANCELLED = 32


def _served(last_year: list[Any], this_year: list[Any] | None = None, *, before: list[Any] | None = None) -> Any:
    """``before`` is the season before last (2025), which has nobody unless a test gives it campers."""
    records = {2027: THIS_YEAR if this_year is None else this_year, 2026: last_year}
    if before is not None:
        records[2025] = before
    for year, apps in records.items():
        for app in apps:  # these pages filter on the expanded session's type
            app.expand["session"] = SEASONS[year][app.expand["session"].cm_id]
    repo = _repo(records, seasons=SEASONS, lineages=LINEAGES)
    repo.fetch_persons.side_effect = lambda year: {a.person_id: a.expand["person"] for a in records.get(year, [])}
    repo.fetch_status_history.return_value = []
    return repo


async def _registration(pick: int, last_year: list[Any] | None = None, **ask: Any) -> RegistrationMetricsResponse:
    service = RegistrationService(_served(LAST_YEAR if last_year is None else last_year))
    read: dict[str, Any] = {"same_point_of": 2027, "today": DAY, "picked_in": 2027, **ask}
    return await service.calculate_registration(2026, CAMP, session_cm_id=pick, **read)


def _added(result: RegistrationMetricsResponse | CancellationMetricsResponse) -> list[tuple[str, int, bool]]:
    return [(p.name, p.prior, p.folded) for p in result.added_in]


@pytest.mark.asyncio
class TestOverviewAndGeographic:
    async def test_the_embedded_sessions_are_added_in_and_each_camper_counts_once(self) -> None:
        two = await _registration(SECOND)
        # 4 + a cabin of 1, 2a's 3 + a cabin of 1, Starter Camp's 2, and two campers who held two of them
        assert two.total_enrolled == 13
        assert two.new_vs_returning.new_count + two.new_vs_returning.returning_count == 13
        assert sum(g.count for g in two.by_gender) == 13

    async def test_it_names_what_was_added_in_with_each_ones_own_campers(self) -> None:
        assert _added(await _registration(SECOND)) == [("Session 2a", 6, True), ("Starter Camp 2", 3, True)]

    async def test_a_session_added_in_that_nobody_had_joined_is_not_named(self) -> None:
        last_year = [_app(1, 0, sid=SECOND, year=2026), _app(2, 0, sid=STARTER, year=2026)]
        assert _added(await _registration(SECOND, last_year)) == [("Starter Camp 2", 1, True)]

    async def test_the_session_is_one_row_with_what_was_added_to_it(self) -> None:
        """Never a "not offered" row beside it, and never missing because the session itself had nobody yet."""
        [row] = (await _registration(SECOND)).by_session
        assert (row.session_cm_id, row.session_name, row.count) == (SECOND, "Session 2", 13)
        [row] = (await _registration(SECOND, [_app(1, 0, sid=INSIDE_CABIN, year=2026)])).by_session
        assert (row.session_cm_id, row.session_name, row.count) == (SECOND, "Session 2", 1)

    async def test_last_years_final_adds_the_same_sessions(self) -> None:
        final = await _registration(SECOND, same_point_of=None)
        assert final.total_enrolled == 16
        assert _added(final) == [("Session 2a", 6, True), ("Starter Camp 2", 5, True)]

    async def test_the_pick_finds_its_session_under_an_old_name_and_in_parts(self) -> None:
        assert (await _registration(CLOSING)).total_enrolled == 5
        five = await _registration(JOINED)
        assert (five.total_enrolled, _added(five)) == (4, [("Session 5a", 1, True)])

    async def test_a_session_with_nothing_inside_it_is_as_it_was(self) -> None:
        one = await _registration(FIRST)
        assert (one.total_enrolled, one.added_in) == (2, [])

    async def test_a_session_last_year_did_not_run_counts_nobody(self) -> None:
        """An id the other season used for something else is not a match."""
        assert (await _registration(999)).total_enrolled == 0

    async def test_the_picks_own_season_is_read_as_before(self) -> None:
        service = RegistrationService(_served(LAST_YEAR))
        plain = await service.calculate_registration(2027, CAMP, session_cm_id=SECOND)
        assert await service.calculate_registration(2027, CAMP, session_cm_id=SECOND, picked_in=2027) == plain
        assert (plain.total_enrolled, plain.added_in) == (7, [])

    async def test_with_no_session_picked_nothing_is_added_in(self) -> None:
        service = RegistrationService(_served(LAST_YEAR))
        whole = await service.calculate_registration(2026, CAMP, same_point_of=2027, today=DAY, picked_in=2027)
        assert whole.added_in == []
        assert {r.session_cm_id for r in whole.by_session} >= {SECOND, INSIDE, STARTER}


def _left(pid: int, sid: int, on: int = 5) -> Any:
    return _app(pid, 0, on, sid=sid, year=2026, status_id=CANCELLED)


@pytest.mark.asyncio
class TestCancellations:
    LEFT = (
        _left(1, SECOND),
        _left(2, CABIN),
        _left(3, INSIDE),
        _left(4, STARTER),
        _left(5, INSIDE),
        _left(5, STARTER),  # left both: one camper
        _left(6, INSIDE),  # left 2a and kept Session 2: a cancellation, and still attending
        _app(6, 0, sid=SECOND, year=2026),
        _left(7, STARTER, on=40),  # after the day compared
        _left(8, THIRD),
    )

    async def _cancellations(self, pick: int | None, **ask: Any) -> CancellationMetricsResponse:
        read: dict[str, Any] = {"same_point_of": 2027, "today": DAY, "picked_in": 2027, **ask}
        return await CancellationService(_served(list(self.LEFT))).calculate_cancellations(
            2026, CAMP, session_cm_id=pick, **read
        )

    async def test_who_left_a_session_added_in_counts_once(self) -> None:
        two = await self._cancellations(SECOND)
        assert (two.total_cancelled, two.has_other_sessions, two.no_other_sessions) == (6, 1, 5)
        assert _added(two) == [("Session 2a", 3, True), ("Starter Camp 2", 2, True)]

    async def test_the_session_is_one_row(self) -> None:
        [row] = (await self._cancellations(SECOND)).by_session
        assert (row.session_cm_id, row.session_name) == (SECOND, "Session 2")
        assert (row.total_cancelled, row.has_other_sessions, row.no_other_sessions) == (6, 1, 5)

    async def test_its_own_season_and_a_whole_group_are_read_as_before(self) -> None:
        own = await self._cancellations(SECOND, picked_in=2026)
        assert (own.total_cancelled, own.added_in) == (2, [])
        whole = await self._cancellations(None)
        assert (whole.total_cancelled, whole.added_in) == (7, [])
        assert {r.session_cm_id for r in whole.by_session} == {SECOND, INSIDE, STARTER, THIRD}


@pytest.mark.asyncio
class TestTrendsOverview:
    """Every earlier season's row, and the charts beside it, count what Registration > Overview counts for the pick."""

    async def _rows(self, pick: int | None, records: list[Any] | None = None, **ask: Any) -> dict[int, YearMetrics]:
        service = HistoricalService(_served(LAST_YEAR if records is None else records))
        read = await service.calculate_historical_trends([2025, 2026, 2027], CAMP, pick, **ask)
        return {row.year: row for row in read.years}

    async def _charts(self, pick: int | None) -> RetentionTrendsResponse:
        service = RetentionTrendsService(_served(LAST_YEAR))
        return await service.calculate_retention_trends(2027, 1, CAMP, pick)

    @pytest.mark.parametrize("pick", [FIRST, SECOND, CLOSING, JOINED])
    async def test_a_row_and_its_charts_read_overviews_final(self, pick: int) -> None:
        final = await _registration(pick, same_point_of=None)
        row = (await self._rows(pick))[2026]
        assert (row.total_enrolled, row.added_in) == (final.total_enrolled, final.added_in)
        [last_year, _] = (await self._charts(pick)).enrollment_by_year
        assert last_year.total == final.total_enrolled
        assert sum(g.count for g in last_year.by_gender) == final.total_enrolled

    async def test_a_season_two_years_back_adds_its_own_sessions(self) -> None:
        before = [
            *_campers((FIRST, 1), (SECOND, 3), (CABIN, 1), (INSIDE, 2), (INSIDE_CABIN, 1), (STARTER, 4), year=2025),
            # One camper in Session 2 and in 2a
            _app(900, 1, sid=SECOND, year=2025),
            _app(900, 1, sid=INSIDE, year=2025),
        ]
        repo = _served(LAST_YEAR, before=before)
        overview = await RegistrationService(repo).calculate_registration(
            2025, CAMP, session_cm_id=SECOND, picked_in=2027
        )
        rows = (await HistoricalService(repo).calculate_historical_trends([2025, 2026, 2027], CAMP, SECOND)).years
        charts = await RetentionTrendsService(repo).calculate_retention_trends(2027, 2, CAMP, SECOND)
        assert (rows[0].year, rows[0].total_enrolled, charts.enrollment_by_year[0].total) == (2025, 12, 12)
        assert [(p.name, p.prior) for p in rows[0].added_in] == [("Session 2a", 4), ("Starter Camp 2", 4)]
        assert (rows[0].total_enrolled, rows[0].added_in) == (overview.total_enrolled, overview.added_in)
        # The rate into 2026 still follows Session 2's own five
        assert charts.years[0].base_count == 5

    async def test_it_names_what_was_added_in(self) -> None:
        added = (await self._rows(SECOND))[2026].added_in
        assert [(p.name, p.prior, p.folded) for p in added] == [("Session 2a", 6, True), ("Starter Camp 2", 5, True)]

    async def test_the_season_it_was_picked_in_is_itself(self) -> None:
        row = (await self._rows(SECOND))[2027]
        assert (row.total_enrolled, row.added_in) == (7, [])
        assert (await self._charts(SECOND)).enrollment_by_year[-1].total == 7

    async def test_who_left_a_session_added_in_is_cancelled_too(self) -> None:
        assert (await self._rows(SECOND, list(TestCancellations.LEFT)))[2026].total_cancelled == 7

    async def test_with_no_session_picked_nothing_is_added_in(self) -> None:
        assert all(row.added_in == [] for row in (await self._rows(None)).values())
        assert all(row.added_in == [] for row in (await self._rows(None, duration="3-week")).values())

    async def test_the_retention_rate_still_follows_the_sessions_own_campers(self) -> None:
        """Session 2's own five and its two who also held 2a or came late, never the campers added in."""
        [change] = (await self._charts(SECOND)).years
        own = {a.person_id for a in LAST_YEAR if a.expand["session"].cm_id in (SECOND, CABIN)}
        assert change.base_count == len(own)


@pytest.mark.asyncio
class TestDay1:
    """Each earlier season's first 24 hours count the applicants of the same sessions, each camper once."""

    BEFORE = (
        *_campers((SECOND, 3), (INSIDE, 2), (STARTER, 4), year=2025),
        _app(900, 0, sid=SECOND, year=2025),  # applied to both that day: one camper
        _app(900, 0, sid=INSIDE, year=2025),
    )

    async def _day1(self, pick: int | None) -> Day1Response:
        served = _served(LAST_YEAR, before=list(self.BEFORE))
        return await Day1Service(served).get_day1(2027, session_types=CAMP, session_cm_id=pick)

    async def test_the_embedded_sessions_are_added_in_to_each_earlier_season(self) -> None:
        last_year, before = (await self._day1(SECOND)).prior_years
        # Session 2's 4 + a cabin of 1, 2a's 3 + a cabin of 1, Starter Camp's 2
        assert last_year.tiers[0].total.count == 11
        assert [(c.category, c.count) for c in last_year.tiers[0].categories] == [("at_camp", 11)]
        assert before.tiers[0].total.count == 10

    async def test_it_names_what_was_added_in_with_each_ones_own_first_day_applicants(self) -> None:
        """Never the ones who applied later: they are in no figure on the page."""
        last_year, before = (await self._day1(SECOND)).prior_years
        assert [(p.name, p.prior) for p in last_year.added_in] == [("Session 2a", 4), ("Starter Camp 2", 2)]
        assert [(p.name, p.prior) for p in before.added_in] == [("Session 2a", 3), ("Starter Camp 2", 4)]

    async def test_with_nothing_picked_or_nothing_inside_it_nothing_is_added_in(self) -> None:
        for pick in (None, FIRST):
            assert all(season.added_in == [] for season in (await self._day1(pick)).prior_years)

    @pytest.mark.parametrize("pick", [FIRST, SECOND, CLOSING, JOINED])
    async def test_the_opening_day_is_velocitys_for_the_same_pick(self, pick: int) -> None:
        """With only dates on file, the 24 hours are the opening day, so the two pages count the same campers."""
        velocity = await VelocityService(_served(LAST_YEAR)).get_velocity(
            2027, pick, compare_years=[2026], session_types=CAMP, today=DAY
        )
        [opening] = [p.gross_enrolled for p in velocity.prior_years[0].daily if p.day_offset == 0]
        assert (await self._day1(pick)).prior_years[0].tiers[0].total.count == opening


@pytest.mark.asyncio
@pytest.mark.parametrize("pick", [FIRST, SECOND, CLOSING, JOINED])
async def test_the_pages_read_one_figure_for_the_pick(pick: int) -> None:
    """Overview and Geographic (one endpoint), Today's headline and Session fill, and Velocity, for one session picked."""
    repo = _served(LAST_YEAR)
    overview = await _registration(pick)
    fill = await TodayService(repo).session_fill(2027, CAMP, pick, today=DAY)
    [row] = fill.rows
    assert overview.total_enrolled == (row.prior if fill.headline_prior is None else fill.headline_prior)
    velocity = await VelocityService(repo).get_velocity(2027, pick, compare_years=[2026], session_types=CAMP, today=DAY)
    # Velocity and Session fill count places: a camper in two of the pick's sessions is in both
    places = Counter(p.name for p in row.prior_parts or [] for _ in range(p.prior))
    assert velocity.prior_years[0].at_current_point == (sum(places.values()) or row.prior)
    assert [(p.name, p.prior) for p in row.prior_parts or [] if p.folded] == [
        (p.name, p.prior) for p in overview.added_in
    ]
