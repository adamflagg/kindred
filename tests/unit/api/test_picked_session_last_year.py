"""A session picked on any Analytics page reads the same sessions of an earlier year (owner, 2026-12-22; Retention and
Waitlist too, 2026-12-26).

The page sends the pick with the season it was picked in (``picked_in``). In any other season the server reads the match
by session lineage plus the embedded sessions added to it, each camper once (``season_pairing.pick_in_season``), so the
pages can't disagree about what "Session 2 last year" is, and each names what was added in.
"""

from collections import Counter
from datetime import date, timedelta
from typing import Any

import pytest

from api.schemas.day1 import Day1Response
from api.schemas.metrics import (
    CancellationMetricsResponse,
    RegistrationMetricsResponse,
    RetentionMetricsResponse,
    RetentionTrendsResponse,
    WaitlistMetricsResponse,
    YearMetrics,
)
from api.services.cancellation_service import CancellationService
from api.services.day1_service import Day1Service
from api.services.drilldown_service import DrilldownService
from api.services.historical_service import HistoricalService
from api.services.registration_service import RegistrationService
from api.services.retention_service import RetentionService
from api.services.retention_trends_service import RetentionTrendsService
from api.services.today_service import TodayService
from api.services.velocity_service import VelocityService
from api.services.waitlist_service import WaitlistService
from api.utils.session_metrics import Picked, SessionLength, session_length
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
CANCELLED, WAITLISTED = 32, 8
# The season before last. Session 2: 3 + a cabin of 1; inside it, 2a (2 + a cabin of 1) and Starter Camp 2 (4); and one
# camper in Session 2 and in 2a
TWO_YEARS_BACK = (
    *_campers((FIRST, 1), (SECOND, 3), (CABIN, 1), (INSIDE, 2), (INSIDE_CABIN, 1), (STARTER, 4), year=2025),
    _app(900, 1, sid=SECOND, year=2025),
    _app(900, 1, sid=INSIDE, year=2025),
)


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
    repo.fetch_bunk_assignments.return_value = []
    repo.fetch_drilldown_households.return_value = {}
    return repo


async def _registration(pick: int, last_year: list[Any] | None = None, **ask: Any) -> RegistrationMetricsResponse:
    service = RegistrationService(_served(LAST_YEAR if last_year is None else last_year))
    read: dict[str, Any] = {"same_point_of": 2027, "today": DAY, **ask}
    return await service.calculate_registration(2026, CAMP, picked=Picked(pick, picked_in=2027), **read)


def _added(
    result: RegistrationMetricsResponse
    | CancellationMetricsResponse
    | RetentionMetricsResponse
    | WaitlistMetricsResponse,
) -> list[tuple[str, int, bool]]:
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
        plain = await service.calculate_registration(2027, CAMP, picked=Picked(SECOND))
        assert await service.calculate_registration(2027, CAMP, picked=Picked(SECOND, picked_in=2027)) == plain
        assert (plain.total_enrolled, plain.added_in) == (7, [])

    async def test_with_no_session_picked_nothing_is_added_in(self) -> None:
        service = RegistrationService(_served(LAST_YEAR))
        whole = await service.calculate_registration(
            2026, CAMP, same_point_of=2027, today=DAY, picked=Picked(picked_in=2027)
        )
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

    async def _cancellations(self, pick: int | None, picked_in: int = 2027, **ask: Any) -> CancellationMetricsResponse:
        read: dict[str, Any] = {"same_point_of": 2027, "today": DAY, **ask}
        return await CancellationService(_served(list(self.LEFT))).calculate_cancellations(
            2026, CAMP, picked=Picked(pick, picked_in=picked_in), **read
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

    async def _rows(
        self, pick: int | None, records: list[Any] | None = None, duration: SessionLength | None = None
    ) -> dict[int, YearMetrics]:
        service = HistoricalService(_served(LAST_YEAR if records is None else records))
        read = await service.calculate_historical_trends([2025, 2026, 2027], CAMP, Picked(pick, duration))
        return {row.year: row for row in read.years}

    async def _charts(self, pick: int | None) -> RetentionTrendsResponse:
        service = RetentionTrendsService(_served(LAST_YEAR))
        return await service.calculate_retention_trends(2027, 1, CAMP, Picked(pick))

    @pytest.mark.parametrize("pick", [FIRST, SECOND, CLOSING, JOINED])
    async def test_a_row_and_its_charts_read_overviews_final(self, pick: int) -> None:
        final = await _registration(pick, same_point_of=None)
        row = (await self._rows(pick))[2026]
        assert (row.total_enrolled, row.added_in) == (final.total_enrolled, final.added_in)
        [last_year, _] = (await self._charts(pick)).enrollment_by_year
        assert last_year.total == final.total_enrolled
        assert sum(g.count for g in last_year.by_gender) == final.total_enrolled

    async def test_a_season_two_years_back_adds_its_own_sessions(self) -> None:
        repo = _served(LAST_YEAR, before=list(TWO_YEARS_BACK))
        overview = await RegistrationService(repo).calculate_registration(
            2025, CAMP, picked=Picked(SECOND, picked_in=2027)
        )
        rows = (
            await HistoricalService(repo).calculate_historical_trends([2025, 2026, 2027], CAMP, Picked(SECOND))
        ).years
        charts = await RetentionTrendsService(repo).calculate_retention_trends(2027, 2, CAMP, Picked(SECOND))
        assert (rows[0].year, rows[0].total_enrolled, charts.enrollment_by_year[0].total) == (2025, 12, 12)
        assert [(p.name, p.prior) for p in rows[0].added_in] == [("Session 2a", 4), ("Starter Camp 2", 4)]
        assert (rows[0].total_enrolled, rows[0].added_in) == (overview.total_enrolled, overview.added_in)
        # The rate into 2026 follows the same campers
        assert charts.years[0].base_count == 12
        # Its first season is one before the table's rows when both read as many years, so it names its own
        assert charts.enrollment_by_year[0].added_in == rows[0].added_in
        assert charts.enrollment_by_year[-1].added_in == []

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
        assert all(row.added_in == [] for row in (await self._charts(None)).enrollment_by_year)

    @pytest.mark.parametrize("pick", [FIRST, SECOND, CLOSING, JOINED])
    async def test_the_retention_rate_follows_the_campers_the_charts_count(self, pick: int) -> None:
        """Session 2's own, and the campers added in: one group on the whole page (owner, 2026-12-26)."""
        charts = await self._charts(pick)
        assert charts.years[0].base_count == charts.enrollment_by_year[0].total

    async def test_the_rate_is_retentions_for_the_same_two_seasons(self) -> None:
        """Last year's rate too, at the same day: Retention asks for it with the season the session was picked in."""
        repo = _served(LAST_YEAR, before=list(TWO_YEARS_BACK))
        trends = (
            await RetentionTrendsService(repo).calculate_retention_trends(
                2027, 2, CAMP, Picked(SECOND), same_point=True, today=DAY
            )
        ).years
        retention = RetentionService(repo)
        now = await retention.calculate_retention(2026, 2027, CAMP, Picked(SECOND))
        then = await retention.calculate_retention(
            2025, 2026, CAMP, Picked(SECOND, picked_in=2027), same_point_of=2027, today=DAY
        )
        assert [(t.base_count, t.same_point_rate) for t in trends] == [
            (then.base_year_total, then.overall_retention_rate),
            (now.base_year_total, now.overall_retention_rate),
        ]
        assert (then.base_year_total, now.base_year_total) == (12, 16)


@pytest.mark.asyncio
class TestRetention:
    """The campers a picked session's retention follows are the ones Overview counts for it in the season they left."""

    async def _retention(self, pick: int | None, base: int = 2026, **more: Any) -> RetentionMetricsResponse:
        repo = _served(LAST_YEAR, before=list(TWO_YEARS_BACK))
        return await RetentionService(repo).calculate_retention(base, base + 1, CAMP, Picked(pick, **more))

    @pytest.mark.parametrize("pick", [FIRST, SECOND, CLOSING, JOINED])
    async def test_the_group_is_overviews_final(self, pick: int) -> None:
        final = await _registration(pick, same_point_of=None)
        page = await self._retention(pick)
        assert page.base_year_total == final.total_enrolled
        assert _added(page) == _added(final)

    async def test_a_camper_of_a_session_added_in_counts_once_and_can_return(self) -> None:
        two = await self._retention(SECOND)
        # Camper numbers 4 to 14 are in this year's seasons; the late five are not
        assert (two.base_year_total, two.returned_count) == (16, 11)
        assert sum(g.base_count for g in two.by_gender) == 16
        assert _added(two) == [("Session 2a", 6, True), ("Starter Camp 2", 5, True)]

    async def test_a_camper_in_a_session_added_in_and_in_its_cabin_is_named_once(self) -> None:
        both = [_app(1, 0, sid=INSIDE, year=2026), _app(1, 0, sid=INSIDE_CABIN, year=2026)]
        page = await RetentionService(_served(both)).calculate_retention(2026, 2027, CAMP, Picked(SECOND))
        assert (page.base_year_total, _added(page)) == (1, [("Session 2a", 1, True)])

    async def test_last_years_sessions_and_the_flow_show_each_session_added_in(self) -> None:
        two = await self._retention(SECOND)
        assert [(b.prior_session, b.base_count) for b in two.by_prior_session] == [
            ("Session 2", 7),
            ("Session 2a", 6),
            ("Starter Camp 2", 5),
        ]
        assert {f.source for f in two.session_flow} == {"Session 2", "Session 2a", "Starter Camp 2"}

    async def test_the_year_before_is_read_for_the_season_the_session_was_picked_in(self) -> None:
        """2026 still ran 2a, so a pick made in 2026 adds nothing; the same session picked in 2027 does."""
        picked_now = await self._retention(SECOND, 2025, picked_in=2027)
        assert (picked_now.base_year_total, _added(picked_now)) == (
            12,
            [("Session 2a", 4, True), ("Starter Camp 2", 4, True)],
        )
        picked_then = await self._retention(SECOND, 2025)
        assert (picked_then.base_year_total, picked_then.added_in) == (5, [])

    async def test_only_the_campers_followed_are_named(self) -> None:
        """A 10th grader leaves the group, so the count beside an added session leaves them out too."""
        repo = _served(LAST_YEAR)
        persons = {a.person_id: a.expand["person"] for a in LAST_YEAR}
        persons[9].grade = 10  # in Session 2a
        try:
            two = await RetentionService(repo).calculate_retention(2026, 2027, CAMP, Picked(SECOND))
        finally:
            del persons[9].grade
        assert (two.base_year_total, two.aged_out_count) == (15, 1)
        assert _added(two) == [("Session 2a", 5, True), ("Starter Camp 2", 5, True)]

    async def test_a_length_that_leaves_a_session_out_does_not_name_it(self) -> None:
        """Only a hand-made link carries both picks. Two campers of Session 2 were in 2a or Starter Camp 2 as well."""
        length = session_length(SEASONS[2026][SECOND])
        page = await self._retention(SECOND, duration=length)
        assert page.base_year_total == 7
        assert _added(page) == []

    async def test_with_no_session_picked_nothing_is_added_in(self) -> None:
        for ask in ({}, {"duration": "3-week"}, {"picked_in": 2027}):
            assert (await self._retention(None, **ask)).added_in == []

    async def test_every_list_opens_on_the_campers_of_its_card(self) -> None:
        lists = DrilldownService(_served(LAST_YEAR))
        two = await self._retention(SECOND)
        for kind, count in (
            ("retention_all", two.base_year_total),
            ("retention_returned", two.returned_count),
            ("retention_not_returned", two.base_year_total - two.returned_count),
        ):
            rows = await lists.get_attendees_for_breakdown(
                2026, kind, "all", picked=Picked(SECOND), session_types=CAMP, compare_year=2027
            )
            assert len({row.person_id for row in rows}) == len(rows) == count


def _waits(pid: int, sid: int, year: int = 2026) -> Any:
    return _app(pid, 0, sid=sid, year=year, status_id=WAITLISTED)


@pytest.mark.asyncio
class TestWaitlist:
    """The compare year's waitlist for a picked session, as Cancellations reads its cancellations."""

    WAITING = (
        _waits(1, SECOND),
        _waits(2, CABIN),
        _waits(3, INSIDE),
        _waits(4, INSIDE_CABIN),
        _waits(5, STARTER),
        _waits(6, INSIDE),
        _waits(6, STARTER),  # waited for both: one camper
        _waits(7, INSIDE),
        _app(7, 0, sid=SECOND, year=2026),  # has a spot in Session 2
        _waits(8, THIRD),
    )
    recorded_from = "2025-01-01 00:00:00.000Z"

    async def _waitlist(
        self,
        pick: int | None,
        year: int = 2026,
        *,
        waiting: tuple[Any, ...] = WAITING,
        picked_in: int | None = None,
        **ask: Any,
    ) -> WaitlistMetricsResponse:
        repo = _served(list(waiting), this_year=[_waits(1, SECOND, 2027), _waits(2, FIRST, 2027)])
        got_in, gone = _app(9, 0, 4, sid=STARTER, year=2026), _app(5, 0, 6, sid=STARTER, year=2026)
        for record in (got_in, gone):
            record.expand["session"] = SEASONS[2026][STARTER]
        # Camper 9 was let in twice; camper 5 said no, and waits again
        repo.fetch_status_history.side_effect = lambda y, old_status=None, new_statuses=None: (
            [] if y != 2026 else [got_in, got_in] if "enrolled" in (new_statuses or []) else [gone]
        )
        repo.fetch_status_history_start.return_value = self.recorded_from
        return await WaitlistService(repo).calculate_waitlist(year, CAMP, Picked(pick, picked_in=picked_in), **ask)

    async def test_the_embedded_sessions_are_added_in_and_each_camper_counts_once(self) -> None:
        two = await self._waitlist(SECOND, picked_in=2027)
        assert (two.total_waitlisted, two.waitlisted_has_enrollment, two.total_accepted) == (7, 1, 1)
        assert sum(g.count for g in two.by_gender) == 7
        # Starter Camp 2: two who wait, and the one who was let in
        assert _added(two) == [("Session 2a", 4, True), ("Starter Camp 2", 3, True)]

    async def test_a_camper_who_waits_for_a_session_added_in_and_its_cabin_is_named_once(self) -> None:
        two = await self._waitlist(SECOND, picked_in=2027, waiting=(_waits(1, INSIDE), _waits(1, INSIDE_CABIN)))
        assert (two.total_waitlisted, _added(two)[0]) == (1, ("Session 2a", 1, True))

    async def test_a_session_nobody_waits_for_any_more_is_still_named(self) -> None:
        """Accepted and Declined count its campers, so the page says it was added in."""
        two = await self._waitlist(SECOND, picked_in=2027, waiting=(_waits(1, SECOND),))
        assert (two.total_waitlisted, two.total_accepted, two.total_declined) == (1, 1, 1)
        assert _added(two) == [("Starter Camp 2", 2, True)]

    async def test_offers_the_page_does_not_compare_are_not_in_the_named_count(self) -> None:
        """A season whose status history starts late shows no Accepted or Declined, so only those who wait count."""
        season_over: dict[str, Any] = {"picked_in": 2027, "same_point_of": 2027, "today": date(2027, 9, 30)}
        with_offers = await self._waitlist(SECOND, **season_over)
        assert (with_offers.offers_recorded, _added(with_offers)[1]) == (True, ("Starter Camp 2", 3, True))
        self.recorded_from = "2026-06-01 00:00:00.000Z"
        without = await self._waitlist(SECOND, **season_over)
        assert (without.offers_recorded, _added(without)[1]) == (False, ("Starter Camp 2", 2, True))

    async def test_the_session_is_one_row(self) -> None:
        """Never a "not offered" row beside it."""
        [row] = (await self._waitlist(SECOND, picked_in=2027)).by_session
        assert (row.session_cm_id, row.session_name) == (SECOND, "Session 2")
        assert (row.waitlisted, row.has_enrollment, row.no_enrollment, row.accepted) == (7, 1, 6, 1)

    async def test_its_own_season_and_a_whole_group_are_read_as_before(self) -> None:
        own = await self._waitlist(SECOND)
        assert (own.total_waitlisted, own.added_in) == (2, [])
        assert await self._waitlist(SECOND, picked_in=2026) == own
        whole = await self._waitlist(None, picked_in=2027)
        assert (whole.total_waitlisted, whole.added_in) == (8, [])
        assert {r.session_cm_id for r in whole.by_session} == {SECOND, INSIDE, STARTER, THIRD}

    async def test_an_id_the_other_season_used_for_something_else_is_no_match(self) -> None:
        assert (await self._waitlist(THIRD, picked_in=2027)).total_waitlisted == 0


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
        return await Day1Service(served).get_day1(2027, session_types=CAMP, picked=Picked(pick))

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
            2027, Picked(pick), compare_years=[2026], session_types=CAMP, today=DAY
        )
        [opening] = [p.gross_enrolled for p in velocity.prior_years[0].daily if p.day_offset == 0]
        assert (await self._day1(pick)).prior_years[0].tiers[0].total.count == opening


@pytest.mark.asyncio
@pytest.mark.parametrize("pick", [FIRST, SECOND, CLOSING, JOINED])
async def test_the_pages_read_one_figure_for_the_pick(pick: int) -> None:
    """Overview and Geographic (one endpoint), Today's headline and Session fill, and Velocity, for one session picked."""
    repo = _served(LAST_YEAR)
    overview = await _registration(pick)
    fill = await TodayService(repo).session_fill(2027, CAMP, Picked(pick), today=DAY)
    [row] = fill.rows
    assert overview.total_enrolled == (row.prior if fill.headline_prior is None else fill.headline_prior)
    velocity = await VelocityService(repo).get_velocity(
        2027, Picked(pick), compare_years=[2026], session_types=CAMP, today=DAY
    )
    # Velocity and Session fill count places: a camper in two of the pick's sessions is in both
    places = Counter(p.name for p in row.prior_parts or [] for _ in range(p.prior))
    assert velocity.prior_years[0].at_current_point == (sum(places.values()) or row.prior)
    assert [(p.name, p.prior) for p in row.prior_parts or [] if p.folded] == [
        (p.name, p.prior) for p in overview.added_in
    ]
