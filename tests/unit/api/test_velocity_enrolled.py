"""Velocity's Enrolled view: who was enrolled on each day (owner, 2026-12-22), the count Session fill and Forecast show.

* A camper-session counts from the day the office enrolled it (``day_enrolled.py``) until the day it was cancelled, in
  every season, this one included. Waitlisted and not yet approved campers are not enrolled.
* A camper in two sessions counts twice, as in Session fill. Applications stays each camper once.
* The line ends a finished season on Forecast's final, and today on Session fill's total, which Today's Pace card shows.
"""

from collections.abc import Iterable
from datetime import date, timedelta
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock

import pytest

from api.schemas.velocity import DailyDataPoint, VelocityResponse
from api.services.forecast_service import ForecastService
from api.services.today_service import TodayService
from api.services.velocity_service import VelocityService
from bunking.session_lineage import LineageRow
from tests.unit.api.conftest import create_mock_session, wire_session_lineages

STARTS = {2027: date(2026, 11, 11), 2026: date(2025, 11, 12), 2025: date(2024, 11, 13)}
CAMP = ["main", "embedded", "ag"]
S1, S2, AG = 1001, 1002, 1101
NORTH, SOUTH, WHOLE = 1031, 1032, 1003  # this year's halves of one session, and last year's whole
JOINED, FIRST, SECOND = 1053, 1051, 1052  # this year's one session, and last year's two
EMBEDDED, RETIRED = 1021, 1022
AG_2 = 1102  # a second all-gender cabin of Session 2, in one test
STATUS = {
    1: "none",
    2: "enrolled",
    4: "applied",
    8: "waitlisted",
    16: "left_early",
    32: "cancelled",
    64: "dismissed",
    256: "withdrawn",
}
LAST_DAY = 41 * 7 - 1  # a finished season's last chart day

Records = dict[int, list[Any]]
Charges = dict[int, dict[tuple[int, int], int]]


def _on(day: int, year: int) -> str:
    return (STARTS[year] + timedelta(days=day)).isoformat()


def _app(
    pid: int,
    applied: int,
    status_day: int | None = None,
    *,
    sid: int = S1,
    status_id: int = 2,
    year: int = 2027,
    gender: str = "F",
) -> Any:
    """One camper's application to one session: the day they applied, and the day it took the status it has now."""
    return SimpleNamespace(
        person_id=pid,
        year=year,
        status=STATUS[status_id],
        status_id=status_id,
        effective_date=_on(applied, year),
        enrollment_date=f"{_on(applied if status_day is None else status_day, year)} 20:00:00.000Z",
        created="2027-10-01 06:00:00.000Z",  # long after both seasons opened: their dates are the clock
        expand={
            "session": SimpleNamespace(cm_id=sid),
            "person": SimpleNamespace(cm_id=pid, gender=gender, gender_identity_name="", gender_identity_write_in=""),
        },
    )


def _season(year: int, *specs: tuple[int, str, str, str, str, int | None]) -> dict[int, Any]:
    return {
        sid: create_mock_session(
            sid,
            name,
            year=year,
            session_type=kind,
            start_date=f"{year}-{start}",
            end_date=f"{year}-{end}",
            parent_id=parent,
        )
        for sid, name, kind, start, end, parent in specs
    }


ONE = (S1, "Session 1", "main", "06-13", "06-20", None)
TWO = (S2, "Session 2", "main", "06-21", "07-10", None)
CABIN = (AG, "All-Gender Cabin", "ag", "06-21", "07-10", S2)
SESSIONS = {
    2027: _season(
        2027,
        ONE,
        TWO,
        CABIN,
        (EMBEDDED, "Session 2a", "embedded", "06-21", "06-30", None),
        (NORTH, "Session 3 North", "main", "07-11", "07-17", None),
        (SOUTH, "Session 3 South", "main", "07-18", "07-31", None),
        (JOINED, "Session 5", "main", "08-01", "08-20", None),
    ),
    2026: _season(
        2026,
        ONE,
        TWO,
        CABIN,
        (RETIRED, "Session 2b", "embedded", "07-01", "07-10", None),
        (WHOLE, "Session 3", "main", "07-11", "07-31", None),
        (FIRST, "Session 5 First", "main", "08-01", "08-10", None),
        (SECOND, "Session 5 Second", "main", "08-11", "08-20", None),
    ),
}
LINEAGES = (
    LineageRow(2026, WHOLE, "SUM:three"),
    LineageRow(2027, NORTH, "SUM:three", role="part"),
    LineageRow(2027, SOUTH, "SUM:three", role="part"),
    LineageRow(2026, FIRST, "SUM:five", role="part"),
    LineageRow(2026, SECOND, "SUM:five", role="part"),
    LineageRow(2027, JOINED, "SUM:five"),
)


def _repo(
    records: Records,
    charges: Charges | None = None,
    seasons: dict[int, dict[int, Any]] = SESSIONS,
    lineages: tuple[LineageRow, ...] = LINEAGES,
) -> AsyncMock:
    """One season's records, served to every page that counts them."""
    repo = AsyncMock()

    def of_status(year: int, status_filter: Any = None, **_kw: Any) -> list[Any]:
        wanted = [status_filter or "enrolled"] if not isinstance(status_filter, list) else status_filter
        return [r for r in records.get(year, []) if r.status in wanted]

    def sessions(year: int, session_types: Iterable[str] | None = None) -> dict[int, Any]:
        return {
            sid: s
            for sid, s in seasons.get(year, {}).items()
            if session_types is None or s.session_type in session_types
        }

    repo.fetch_sessions.side_effect = sessions
    repo.fetch_attendees.side_effect = of_status
    repo.fetch_attendees_with_persons.side_effect = of_status
    repo.fetch_attendees_with_dates.side_effect = lambda year, **_kw: records.get(year, [])
    repo.fetch_registration_dates.side_effect = lambda year, **_kw: (
        {"priority_reg_date": STARTS[year].isoformat()} if year in STARTS else {}
    )
    repo.fetch_first_charges.side_effect = lambda year: {
        key: f"{_on(day, year)} 20:00:00.000Z" for key, day in (charges or {}).get(year, {}).items()
    }
    repo.fetch_application_times.return_value = {}
    repo.fetch_budget_config.return_value = {}
    repo.fetch_session_prices.return_value = {}
    repo.fetch_persons.return_value = {}
    repo.fetch_availability_config.return_value = []
    repo.fetch_summer_enrollment_history.return_value = []
    wire_session_lineages(repo, seasons, lineages)
    return repo


async def _velocity(
    records: list[Any], *, on: int, charges: dict[tuple[int, int], int] | None = None, **ask: Any
) -> VelocityResponse:
    service = VelocityService(_repo({2027: records}, {2027: charges or {}}))
    return await service.get_velocity(2027, session_types=CAMP, today=STARTS[2027] + timedelta(days=on), **ask)


def _enrolled(points: list[DailyDataPoint]) -> dict[int, int]:
    return {p.day_offset: p.enrolled for p in points}


def _applied(points: list[DailyDataPoint]) -> dict[int, int]:
    return {p.day_offset: p.gross_enrolled for p in points}


def _rows(result: VelocityResponse) -> dict[int | None, int]:
    return {c.session_cm_id: c.weekly[-1].enrolled for c in result.by_session}


@pytest.mark.asyncio
class TestWhoIsEnrolledOnADay:
    async def test_someone_approved_after_the_day_is_applied_on_it_and_not_enrolled(self) -> None:
        points = (await _velocity([_app(1, 0, 3)], on=5)).daily
        assert _applied(points) == {0: 1, 1: 1, 2: 1, 3: 1, 4: 1, 5: 1}
        assert _enrolled(points) == {0: 0, 1: 0, 2: 0, 3: 1, 4: 1, 5: 1}

    @pytest.mark.parametrize("status_id", [1, 4, 8, 16])
    async def test_a_camper_without_a_confirmed_spot_never_counts(self, status_id: int) -> None:
        """Cleared, waiting for approval, waitlisted, or home from camp early: Session fill counts none of them."""
        last = (await _velocity([_app(1, 0, status_id=status_id)], on=5)).daily[-1]
        assert (last.gross_enrolled, last.enrolled, last.cancelled) == (1, 0, 0)

    async def test_a_camper_let_in_from_the_waitlist_counts_from_the_day_they_got_the_spot(self) -> None:
        points = (await _velocity([_app(1, 0, 4)], on=5, charges={(1, S1): 2})).daily
        assert _enrolled(points) == {0: 0, 1: 0, 2: 1, 3: 1, 4: 1, 5: 1}

    @pytest.mark.parametrize("status_id", [32, 256, 64])
    async def test_a_camper_who_left_counts_from_their_first_charge_until_that_day(self, status_id: int) -> None:
        """Cancelled, withdrawn or dismissed."""
        result = await _velocity([_app(1, 0, 4, status_id=status_id)], on=5, charges={(1, S1): 1})
        assert _enrolled(result.daily) == {0: 0, 1: 1, 2: 1, 3: 1, 4: 0, 5: 0}
        assert [p.day_offset for p in result.daily if p.daily_enrolled] == [1]
        assert [p.day_offset for p in result.daily if p.daily_cancelled] == [4]
        assert result.cancelled_to_date == 1

    async def test_nobody_is_enrolled_before_they_applied(self) -> None:
        """A bulk cancellation wrote its own day over both dates; the charge still says when they had come in."""
        points = (await _velocity([_app(1, 4, 4, status_id=32)], on=5, charges={(1, S1): 1})).daily
        assert _applied(points) == {0: 0, 1: 1, 2: 1, 3: 1, 4: 1, 5: 1}
        assert _enrolled(points) == {0: 0, 1: 1, 2: 1, 3: 1, 4: 0, 5: 0}

    async def test_a_cancellation_dated_before_the_spot_never_counts(self) -> None:
        points = (await _velocity([_app(1, 3, 1, status_id=32)], on=5)).daily
        assert _enrolled(points) == dict.fromkeys(range(6), 0)

    async def test_an_approval_from_this_morning_counts_today(self) -> None:
        """Before 9am the camp day is still yesterday, and Session fill already counts them."""
        assert _enrolled((await _velocity([_app(1, 0, 3)], on=2)).daily) == {0: 0, 1: 0, 2: 1}


@pytest.mark.asyncio
class TestCamperSessions:
    async def test_a_camper_in_two_sessions_counts_twice_and_applied_once(self) -> None:
        result = await _velocity([_app(1, 0), _app(1, 2, sid=S2)], on=5)
        assert _enrolled(result.daily) == {0: 1, 1: 1, 2: 2, 3: 2, 4: 2, 5: 2}
        assert result.daily[-1].gross_enrolled == 1
        assert _rows(result) == {S1: 1, S2: 1}

    async def test_a_switch_takes_one_session_off_and_adds_the_other(self) -> None:
        result = await _velocity([_app(1, 0, 3, status_id=32), _app(1, 3, sid=S2)], on=5)
        assert _enrolled(result.daily) == dict.fromkeys(range(6), 1)
        assert result.cancelled_to_date == 1  # as Trends > Cancellations counts it
        assert _rows(result) == {S1: 0, S2: 1}

    async def test_a_move_within_a_program_is_not_a_cancellation(self) -> None:
        """Its parts, and an all-gender cabin with its session, are one row (#3550)."""
        moves = [
            _app(1, 0, 3, sid=NORTH, status_id=32),
            _app(1, 3, sid=SOUTH),
            _app(2, 0, 3, sid=S2, status_id=32),
            _app(2, 3, sid=AG),
        ]
        result = await _velocity(moves, on=5)
        assert _enrolled(result.daily) == dict.fromkeys(range(6), 2)
        assert result.cancelled_to_date == 0
        assert _rows(result) == {NORTH: 1, S2: 1}

    async def test_the_weeks_between_leaving_a_session_and_coming_back_do_not_count(self) -> None:
        """Out of the all-gender cabin on day 2, into the session's other cabins on day 5 (owner, 2026-12-26). Nobody
        cancelled: a move inside a session is not a cancellation, so only Enrolled and the net change move."""
        moves = [_app(1, 0, 2, sid=AG, status_id=32), _app(1, 5, sid=S2), _app(2, 0, sid=S2)]
        result = await _velocity(moves, on=8)
        assert _enrolled(result.daily) == {0: 2, 1: 2, 2: 1, 3: 1, 4: 1, 5: 2, 6: 2, 7: 2, 8: 2}
        assert {p.cancelled for p in result.daily} == {0}
        assert result.cancelled_to_date == 0
        assert _rows(result) == {S2: 2}
        assert [p.day_offset for p in result.daily if p.daily_enrolled] == [0]

    async def test_a_gap_across_two_weeks_is_in_each_weeks_net_change(self) -> None:
        moves = [_app(1, 0, 2, sid=AG, status_id=32), _app(1, 9, sid=S2), _app(2, 0, sid=S2)]
        weeks = (await _velocity(moves, on=13)).weekly
        assert [(w.weekly_enrolled, w.weekly_cancelled, w.delta, w.enrolled) for w in weeks] == [
            (2, 0, 1, 1),
            (0, 0, 1, 2),
        ]

    async def test_a_camper_who_came_back_and_then_left_is_still_one_cancellation(self) -> None:
        moves = [_app(1, 0, 2, sid=AG, status_id=32), _app(1, 4, 6, sid=S2, status_id=32)]
        charges = {(1, AG): 0, (1, S2): 4}
        result = await _velocity(moves, on=8, charges=charges)
        assert _enrolled(result.daily) == {0: 1, 1: 1, 2: 0, 3: 0, 4: 1, 5: 1, 6: 0, 7: 0, 8: 0}
        assert [p.day_offset for p in result.daily if p.daily_cancelled] == [6]
        assert result.cancelled_to_date == 1

    async def test_a_third_cabin_that_covers_the_gap_leaves_none(self) -> None:
        """Day 0 to 7 in one cabin covers the days between leaving a second one and joining a third."""
        moves = [
            _app(1, 0, 7, sid=AG, status_id=32),
            _app(1, 1, 2, sid=AG_2, status_id=32),
            _app(1, 5, sid=S2),
        ]
        seasons = {2027: SESSIONS[2027] | _season(2027, (AG_2, "Cabin B", "ag", "06-21", "07-10", S2))}
        repo = _repo({2027: moves}, seasons=seasons)
        result = await VelocityService(repo).get_velocity(
            2027, session_types=CAMP, today=STARTS[2027] + timedelta(days=8)
        )
        assert _enrolled(result.daily) == dict.fromkeys(range(9), 1)

    @pytest.mark.parametrize(
        ("first", "then", "enrolled"),
        [
            pytest.param((3, 1, 32), (5, 5, 2), {5, 6, 7, 8}, id="the first cabin"),
            pytest.param((0, 2, 32), (5, 4, 32), {0, 1}, id="the last cabin"),
            pytest.param((3, 1, 32), (5, 4, 32), set(), id="both"),
        ],
    )
    async def test_a_cabin_cancelled_before_the_spot_adds_no_day_and_takes_none(
        self, first: tuple[int, int, int], then: tuple[int, int, int], enrolled: set[int]
    ) -> None:
        moves = [
            _app(1, applied, status_day, sid=sid, status_id=status_id)
            for sid, (applied, status_day, status_id) in ((AG, first), (S2, then))
        ]
        points = _enrolled((await _velocity(moves, on=8)).daily)
        assert points == {day: int(day in enrolled) for day in range(9)}

    @pytest.mark.parametrize(("undated", "enrolled"), [(0, {5, 6}), (1, {0, 1})])
    async def test_a_cancelled_cabin_with_no_cancel_day_takes_no_day_twice(
        self, undated: int, enrolled: set[int]
    ) -> None:
        """The stretch ends on the other cabin's day, so the line never goes below zero."""
        moves = [_app(1, 0, 2, sid=AG, status_id=32), _app(1, 5, 7, sid=S2, status_id=32)]
        moves[undated].enrollment_date = ""
        points = _enrolled((await _velocity(moves, on=8)).daily)
        assert points == {day: int(day in enrolled) for day in range(9)}

    async def test_the_parts_of_a_program_stay_one_unbroken_stretch(self) -> None:
        """Between two parts, as Today and Forecast count it (``campers_once_per_row``)."""
        moves = [_app(1, 0, 2, sid=NORTH, status_id=32), _app(1, 5, sid=SOUTH)]
        assert _enrolled((await _velocity(moves, on=8)).daily) == dict.fromkeys(range(9), 1)

    async def test_the_gender_lines_leave_the_weeks_between_out_too(self) -> None:
        moves = [_app(1, 0, 2, sid=AG, status_id=32), _app(1, 5, sid=S2), _app(2, 0, sid=S2, gender="M")]
        result = await _velocity(moves, on=8, split_by_gender=True)
        girls = next(c for c in result.by_gender if c.gender == "F")
        assert _enrolled(girls.daily) == {0: 1, 1: 1, 2: 0, 3: 0, 4: 0, 5: 1, 6: 1, 7: 1, 8: 1}

    async def test_a_camper_in_both_parts_of_a_program_holds_two_places_and_one_row_counts_them_once(self) -> None:
        result = await _velocity([_app(1, 0, sid=NORTH), _app(1, 2, sid=SOUTH)], on=5)
        assert _enrolled(result.daily) == {0: 1, 1: 1, 2: 2, 3: 2, 4: 2, 5: 2}
        assert _rows(result) == {NORTH: 1}


@pytest.mark.asyncio
class TestWeekByWeek:
    async def test_new_is_applications_in_one_view_and_newly_enrolled_less_cancelled_in_the_other(self) -> None:
        records = [_app(1, 0, 8), _app(2, 1), _app(3, 0, 9, status_id=32), _app(4, 9, status_id=8)]
        weeks = (await _velocity(records, on=13)).weekly
        assert [(w.weekly_new, w.gross_enrolled) for w in weeks] == [(3, 3), (1, 4)]
        assert [(w.weekly_enrolled, w.weekly_cancelled, w.delta, w.enrolled) for w in weeks] == [
            (2, 0, 2, 2),
            (1, 1, 0, 2),
        ]

    async def test_the_run_up_to_a_season_has_both_counts_on_one_axis(self) -> None:
        """Applied and enrolled before registration opened share Week 0, squeezed by the same rule."""
        points = (await _velocity([_app(1, -70, -35), _app(2, 0)], on=0)).daily
        assert _applied(points) == {-7: 1, -6: 1, -5: 1, -4: 1, -3: 1, -2: 1, -1: 1, 0: 2}
        assert _enrolled(points) == {-7: 0, -6: 0, -5: 0, -4: 1, -3: 1, -2: 1, -1: 1, 0: 2}


@pytest.mark.asyncio
async def test_the_gender_lines_and_the_table_split_the_enrolled_count() -> None:
    records = [
        _app(1, 0),
        _app(1, 0, sid=S2),
        _app(2, 0, gender="M"),
        _app(3, 0, gender="M", status_id=8),
        _app(4, 0, 2, status_id=32),
    ]
    result = await _velocity(records, on=5, split_by_gender=True)
    lines = {c.gender: (c.weekly[-1].gross_enrolled, c.weekly[-1].enrolled) for c in result.by_gender}
    assert lines == {"M": (2, 1), "F": (2, 2)}
    rows = {b.session_cm_id: b for b in result.session_gender_breakdown}
    assert (rows[S1].applications, rows[S1].boys_enrolled, rows[S1].girls_enrolled) == ({"M": 2, "F": 2}, 1, 1)
    assert (rows[S2].applications, rows[S2].boys_enrolled, rows[S2].girls_enrolled) == ({"F": 1}, 0, 1)


def _every_kind_of_session() -> Records:
    """A split this year, a merge, an embedded session and an all-gender cabin, with campers in two linked sessions."""
    return {
        2027: [
            _app(1, 0, sid=NORTH),
            _app(1, 1, sid=SOUTH),
            _app(2, 0, 4, sid=NORTH, status_id=32),
            _app(2, 4, sid=SOUTH),
            _app(3, 0, sid=JOINED),
            _app(4, 0, sid=S2),
            _app(4, 2, sid=AG),
            _app(5, 0, 6, sid=AG),
            _app(6, 1, sid=EMBEDDED),
            _app(6, 1, sid=S2),
            _app(7, 0, sid=S2, status_id=8),
            _app(8, 0, sid=JOINED, status_id=4),
            _app(9, 0, 5, sid=EMBEDDED, status_id=256),
        ],
        2026: [
            _app(1, 0, 2, sid=FIRST, year=2026),
            _app(1, 0, 2, sid=SECOND, year=2026),
            _app(2, 0, 30, sid=WHOLE, year=2026),
            _app(3, 1, sid=RETIRED, year=2026),
            _app(3, 1, sid=S2, year=2026),
            _app(4, 0, 50, sid=S2, year=2026, status_id=32),
            _app(4, 50, sid=AG, year=2026),
            _app(5, 0, 60, sid=S1, year=2026, status_id=32),
            _app(6, 0, sid=S1, year=2026, status_id=8),
            _app(7, LAST_DAY + 5, sid=S1, year=2026),
            _app(8, 0, LAST_DAY + 9, sid=S1, year=2026, status_id=32),
        ],
    }


@pytest.mark.asyncio
class TestOneEnrolledCountOnEveryPage:
    async def test_today_is_session_fills_total_and_forecasts(self) -> None:
        """Pace's last point is this one, so the two cards on Today can't disagree."""
        repo, today = _repo(_every_kind_of_session()), STARTS[2027] + timedelta(days=10)
        velocity = await VelocityService(repo).get_velocity(2027, session_types=CAMP, today=today)
        fill = await TodayService(repo).session_fill(2027, CAMP, today=today)
        forecast = await ForecastService(repo).calculate_forecast(year=2027, session_types=CAMP, today=today)
        assert velocity.daily[-1].enrolled == 9
        assert sum(row.enrolled for row in fill.rows) == 9
        assert forecast.section_totals["camp"].enrolled == 9

    async def test_cancelled_is_the_cancellations_pages_figure(self) -> None:
        service, today = VelocityService(_repo(_every_kind_of_session())), STARTS[2027] + timedelta(days=10)
        asked: dict[str, Any] = {"session_types": CAMP, "today": today, "compare_years": [2026]}
        here = await service.get_velocity(2027, **asked)
        there = await service.get_velocity(2027, metric="cancellation", **asked)
        assert here.cancelled_to_date == there.cancelled_to_date == 1
        [before], [page] = here.prior_year_cancelled_to_date, there.prior_year_cancelled_to_date
        assert before.cancelled_at_current_week == page.cancelled_at_current_week == 0

    async def test_a_finished_season_ends_on_forecasts_final(self) -> None:
        """One enrolled after the chart's last day is on its last point, and one who left after it is not."""
        repo, today = _repo(_every_kind_of_session()), date(2027, 11, 1)
        velocity = await VelocityService(repo).get_velocity(
            2027, session_types=CAMP, today=STARTS[2027] + timedelta(days=10), compare_years=[2026]
        )
        final = await ForecastService(repo).calculate_forecast(year=2026, session_types=CAMP, today=today)
        assert velocity.prior_years[0].daily[-1].day_offset == LAST_DAY
        assert velocity.prior_years[0].daily[-1].enrolled == 7
        assert final.section_totals["camp"].enrolled == 7

    async def test_a_cancellation_after_a_finished_seasons_last_day_is_only_in_this_count(self) -> None:
        """The line has to end on Forecast's final, which leaves that camper out. Trends > Cancellations leaves the
        cancellation out, so there the season's final is one lower."""
        service, today = VelocityService(_repo(_every_kind_of_session())), STARTS[2027] + timedelta(days=10)
        asked: dict[str, Any] = {"session_types": CAMP, "today": today, "compare_years": [2026]}
        [here] = (await service.get_velocity(2027, **asked)).prior_year_cancelled_to_date
        [there] = (await service.get_velocity(2027, metric="cancellation", **asked)).prior_year_cancelled_to_date
        assert (here.cancelled_final, there.cancelled_final) == (2, 1)

    @pytest.mark.parametrize(("day", "enrolled"), [(1, 5), (10, 7), (40, 8)])
    async def test_last_year_on_the_same_day_is_forecasts(self, day: int, enrolled: int) -> None:
        """Enrolled by then and not gone yet: campers 3 (two sessions), 4, 5 and 8, then 1 (two), then 2."""
        repo, today = _repo(_every_kind_of_session()), STARTS[2027] + timedelta(days=day)
        velocity = await VelocityService(repo).get_velocity(2027, session_types=CAMP, today=today, compare_years=[2026])
        forecast = await ForecastService(repo).calculate_forecast(year=2027, session_types=CAMP, today=today)
        assert velocity.prior_years[0].at_current_point == enrolled
        assert forecast.section_totals["camp"].prior_year_count == enrolled
