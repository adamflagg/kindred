"""What a session compares with in an earlier season, on Velocity and Trends > Cancellations (owner, 2026-12-22).

A session row, and a session pick, read the session its lineage names plus the embedded sessions of that season that ran
inside its dates and that nothing this year continues ("added in"), as Today's Session fill does (``season_pairing.py``).
A session length compares as one total: nothing is matched and nothing is added in.
"""

from collections.abc import Iterable
from datetime import timedelta
from typing import Any

import pytest

from api.schemas.velocity import PriorYearSessionSummary, VelocityResponse
from api.services.season_pairing import pick_in_season
from api.services.today_service import TodayService
from api.services.velocity_service import VelocityService
from api.utils.session_metrics import Picked, SessionPick
from bunking.session_lineage import LineageRow, SessionLineages
from tests.unit.api.test_velocity_enrolled import CAMP, STARTS, _app, _repo, _season

FIRST, SECOND, THIRD, CLOSING, FOURTH = 1001, 1002, 1003, 1004, 1014
INSIDE, INSIDE_CABIN, STARTER, ALONE, KEPT = 1021, 1121, 1022, 1023, 1024
CABIN = 1102
PART_A, PART_B, JOINED, IN_PARTS = 1051, 1052, 1053, 1054

_TWO = (SECOND, "Session 2", "main", "06-21", "07-10", None)
_TWO_CABIN = (CABIN, "All-Gender Cabin 2", "ag", "06-21", "07-10", SECOND)
_KEPT = (KEPT, "Session 1a", "embedded", "06-01", "06-07", None)
_ONE = (FIRST, "Session 1", "main", "06-01", "06-20", None)


def _earlier(year: int) -> dict[int, Any]:
    return _season(
        year,
        _ONE,
        _KEPT,
        _TWO,
        _TWO_CABIN,
        # Two sessions inside Session 2's dates that nothing in 2027 continues
        (INSIDE, "Session 2a", "embedded", "06-21", "07-01", None),
        (INSIDE_CABIN, "All-Gender Cabin 2a", "ag", "06-21", "07-01", INSIDE),
        (STARTER, "Starter Camp 2", "embedded", "07-04", "07-10", None),
        # Not offered in 2027, and an embedded session that no main session contains
        (THIRD, "Session 3", "main", "07-11", "07-20", None),
        (ALONE, "Bridge Camp", "embedded", "07-18", "07-24", None),
        # Continued under a new name and id
        (FOURTH, "Session 4", "main", "07-25", "08-05", None),
        # One program run in two parts, with a session inside the second
        (PART_A, "Session 5 First", "main", "08-06", "08-12", None),
        (PART_B, "Session 5 Second", "main", "08-13", "08-22", None),
        (IN_PARTS, "Session 5a", "embedded", "08-13", "08-17", None),
    )


SEASONS = {
    2027: _season(
        2027,
        _ONE,
        _KEPT,
        _TWO,
        _TWO_CABIN,
        (CLOSING, "Closing Session", "main", "07-25", "08-05", None),
        (JOINED, "Session 5", "main", "08-06", "08-22", None),
    ),
    2026: _earlier(2026),
    2025: _earlier(2025),
}
LINEAGES = (
    LineageRow(2026, FOURTH, "SUM:four"),
    LineageRow(2027, CLOSING, "SUM:four"),
    LineageRow(2026, PART_A, "SUM:five", role="part"),
    LineageRow(2026, PART_B, "SUM:five", role="part"),
    LineageRow(2027, JOINED, "SUM:five"),
)


def _campers(*groups: tuple[int, int], year: int, on: int = 0, first_pid: int = 1, status_id: int = 2) -> list[Any]:
    """Session and head count, each camper in one session, approved the day they applied."""
    pids = iter(range(first_pid, first_pid + 1000))
    return [
        _app(next(pids), on, sid=sid, year=year, status_id=status_id, gender="M" if n % 2 else "F")
        for sid, count in groups
        for n in range(count)
    ]


# Session 2 last year: 4 + a cabin of 1. Inside it, 2a (3 + a cabin of 1) and Starter Camp 2 (2).
LAST_YEAR = [
    *_campers(
        (FIRST, 2),
        (KEPT, 1),
        (SECOND, 4),
        (CABIN, 1),
        (INSIDE, 3),
        (INSIDE_CABIN, 1),
        (STARTER, 2),
        (THIRD, 3),
        (ALONE, 2),
        (FOURTH, 5),
        (PART_A, 2),
        (PART_B, 1),
        (IN_PARTS, 1),
        year=2026,
    ),
    # After the day compared: in the season's final only
    *_campers((SECOND, 1), (STARTER, 2), year=2026, on=60, first_pid=500),
    # Campers in Session 2 and in 2a, and in two sessions added to it
    _app(900, 1, sid=SECOND, year=2026),
    _app(900, 1, sid=INSIDE, year=2026),
    _app(901, 1, sid=INSIDE, year=2026),
    _app(901, 1, sid=STARTER, year=2026),
]
THIS_YEAR = _campers((FIRST, 3), (KEPT, 1), (SECOND, 6), (CABIN, 1), (CLOSING, 4), (JOINED, 2), year=2027)
DAY = STARTS[2027] + timedelta(days=20)


async def _velocity(
    last_year: list[Any] | None = None, *, years: tuple[int, ...] = (2026,), types: list[str] | None = None, **ask: Any
) -> VelocityResponse:
    records = {2027: THIS_YEAR, 2026: LAST_YEAR if last_year is None else last_year}
    service = VelocityService(_repo(records, seasons=SEASONS, lineages=LINEAGES))
    return await service.get_velocity(
        2027, session_types=types or CAMP, today=DAY, compare_years=list(years), split_by_gender=False, **ask
    )


def _summaries(result: VelocityResponse, year: int = 2026) -> dict[str | None, PriorYearSessionSummary]:
    return {s.session_name: s for s in result.prior_year_session_summaries if s.year == year}


def _figures(entry: Any) -> tuple[int | None, ...]:
    return (
        entry.applications_at_current_week,
        entry.final_applications,
        entry.enrolled_at_current_week,
        entry.final_enrolled,
    )


@pytest.mark.asyncio
class TestARow:
    async def test_it_carries_the_sessions_added_in_and_says_what_they_are(self) -> None:
        two = _summaries(await _velocity())["Session 2"]
        assert two.current_session_cm_id == SECOND
        assert _figures(two) == (15, 18, 15, 18)
        assert [(p.name, p.folded, *_figures(p)) for p in two.parts] == [
            ("Session 2", False, 6, 7, 6, 7),
            ("Session 2a", True, 6, 6, 6, 6),
            ("Starter Camp 2", True, 3, 5, 3, 5),
        ]

    async def test_a_session_added_in_has_no_entry_of_its_own(self) -> None:
        assert {n for n, s in _summaries(await _velocity()).items() if s.current_session_cm_id is None} == {
            "Session 3",
            "Bridge Camp",
        }

    async def test_a_session_with_nothing_added_in_has_no_breakdown(self) -> None:
        rows = _summaries(await _velocity())
        assert {n for n, s in rows.items() if s.parts} == {"Session 2", "Session 5 First"}
        assert _figures(rows["Session 1"]) == (2, 2, 2, 2)
        assert rows["Session 1a"].current_session_cm_id == KEPT  # inside Session 1, and still offered

    async def test_a_session_under_a_new_name_is_still_the_same_session(self) -> None:
        four = _summaries(await _velocity())["Session 4"]
        assert (four.current_session_cm_id, four.applications_at_current_week, four.parts) == (CLOSING, 5, [])

    async def test_a_program_run_in_parts_takes_in_what_ran_inside_one_part(self) -> None:
        five = _summaries(await _velocity())["Session 5 First"]
        assert five.current_session_cm_id == JOINED
        assert _figures(five) == (4, 4, 4, 4)
        assert [(p.name, p.folded, p.final_enrolled) for p in five.parts] == [
            ("Session 5 First", False, 3),
            ("Session 5a", True, 1),
        ]

    async def test_every_compared_year_is_read_the_same_way(self) -> None:
        records = {
            2027: THIS_YEAR,
            2026: LAST_YEAR,
            2025: _campers((SECOND, 2), (INSIDE, 5), year=2025),
        }
        service = VelocityService(_repo(records, seasons=SEASONS, lineages=LINEAGES))
        result = await service.get_velocity(2027, session_types=CAMP, today=DAY, compare_years=[2026, 2025])
        assert {n: _figures(s) for n, s in _summaries(result, 2025).items()} == {"Session 2": (7, 7, 7, 7)}
        assert _figures(_summaries(result)["Session 2"]) == (15, 18, 15, 18)

    async def test_seasons_that_ran_the_same_sessions_add_nothing_in(self) -> None:
        records = {2026: LAST_YEAR, 2025: _campers((SECOND, 2), (INSIDE, 5), year=2025)}
        service = VelocityService(_repo(records, seasons=SEASONS, lineages=LINEAGES))
        result = await service.get_velocity(
            2026, session_types=CAMP, today=STARTS[2026] + timedelta(days=20), compare_years=[2025]
        )
        assert {n: (_figures(s), s.parts) for n, s in _summaries(result, 2025).items()} == {
            "Session 2": ((2, 2, 2, 2), []),
            "Session 2a": ((5, 5, 5, 5), []),
        }

    async def test_a_session_nobody_joined_last_year_still_gets_what_ran_inside_it(self) -> None:
        only_inside = _campers((INSIDE, 3), year=2026)
        [two] = _summaries(await _velocity(only_inside)).values()
        assert (two.session_name, two.current_session_cm_id) == ("Session 2", SECOND)
        assert _figures(two) == (3, 3, 3, 3)

    async def test_a_session_added_in_that_nobody_had_joined_is_left_out_of_the_breakdown(self) -> None:
        two = _summaries(await _velocity(_campers((SECOND, 3), (INSIDE, 1), year=2026)))["Session 2"]
        assert [p.name for p in two.parts] == ["Session 2", "Session 2a"]

    async def test_the_total_does_not_move(self) -> None:
        """Every session of the group, whatever it is added to: each camper applied once, and every place enrolled."""
        [before] = (await _velocity()).prior_years
        assert (before.applications_at_current_point, before.at_current_point) == (30, 32)

    async def test_the_row_is_todays_session_fill_figure(self) -> None:
        repo = _repo({2027: THIS_YEAR, 2026: LAST_YEAR}, seasons=SEASONS, lineages=LINEAGES)
        fill = await TodayService(repo).session_fill(2027, CAMP, today=DAY)
        rows = {
            s.current_session_cm_id: s.enrolled_at_current_week
            for s in (await _velocity()).prior_year_session_summaries
            if s.current_session_cm_id is not None
        }
        assert rows == {row.session_cm_id: row.prior for row in fill.rows}
        assert rows[SECOND] == 15


@pytest.mark.asyncio
class TestALinkedRow:
    """A row that is one program in two forms (last year's ran in parts, or this year's does) counts a camper once
    across everything it compares with, the sessions added in included, as Today, Forecast and Overview do."""

    # Session 5 ran in two parts with 5a inside the second. One camper was in a part and in 5a, another in both parts.
    PARTS = (
        *_campers((PART_A, 2), (PART_B, 1), (IN_PARTS, 2), year=2026),
        *_campers((IN_PARTS, 1), year=2026, on=60, first_pid=500),
        _app(900, 1, sid=PART_B, year=2026),
        _app(900, 1, sid=IN_PARTS, year=2026),
        _app(901, 1, sid=PART_A, year=2026),
        _app(901, 1, sid=PART_B, year=2026),
        # Came to 5a after the day compared, already in a part
        _app(902, 1, sid=PART_A, year=2026),
        _app(902, 60, sid=IN_PARTS, year=2026),
    )

    async def test_last_years_parts_count_a_camper_once_with_the_session_added_in(self) -> None:
        five = _summaries(await _velocity(list(self.PARTS)))["Session 5 First"]
        assert _figures(five) == (8, 9, 8, 9)
        assert [(p.name, p.folded, *_figures(p)) for p in five.parts] == [
            ("Session 5 First", False, 6, 6, 6, 6),
            ("Session 5a", True, 3, 5, 3, 5),
            ("in more than one", False, -1, -2, -1, -2),
        ]

    async def test_this_years_parts_do_too(self) -> None:
        half = 1003
        seasons = {
            **SEASONS,
            2027: _season(
                2027,
                (SECOND, "Session 2 First", "main", "06-21", "06-30", None),
                (half, "Session 2 Second", "main", "07-01", "07-10", None),
            ),
        }
        lineages = (
            LineageRow(2026, SECOND, "SUM:two"),
            LineageRow(2027, SECOND, "SUM:two", role="part"),
            LineageRow(2027, half, "SUM:two", role="part"),
        )
        records = {2027: _campers((SECOND, 2), (half, 1), year=2027), 2026: LAST_YEAR}
        repo = _repo(records, seasons=seasons, lineages=lineages)
        result = await VelocityService(repo).get_velocity(2027, session_types=CAMP, today=DAY, compare_years=[2026])
        two = _summaries(result)["Session 2"]
        fill = await TodayService(repo).session_fill(2027, CAMP, today=DAY)
        assert two.enrolled_at_current_week == 13 == next(r.prior for r in fill.rows if r.session_cm_id == SECOND)
        assert two.parts[-1].name == "in more than one"

    async def test_it_is_todays_session_fill_figure(self) -> None:
        records = {2027: THIS_YEAR, 2026: list(self.PARTS)}
        fill = await TodayService(_repo(records, seasons=SEASONS, lineages=LINEAGES)).session_fill(
            2027, CAMP, today=DAY
        )
        five = _summaries(await _velocity(list(self.PARTS)))["Session 5 First"]
        [row] = [r for r in fill.rows if r.session_cm_id == JOINED]
        assert five.enrolled_at_current_week == row.prior == 8

    async def test_no_line_takes_repeats_off_when_nobody_was_in_two(self) -> None:
        five = _summaries(await _velocity())["Session 5 First"]
        assert [p.name for p in five.parts] == ["Session 5 First", "Session 5a"]

    async def test_cancellations_still_add_up(self) -> None:
        """Leaving two of them is two cancellations in the page's total, so it is on the row too."""
        left = [
            _app(1, 1, sid=PART_B, year=2026, status_id=32),
            _app(1, 1, sid=IN_PARTS, year=2026, status_id=32),
        ]
        result = await _velocity(left, metric="cancellation")
        assert _summaries(result)["Session 5 First"].final_enrolled == 2 == result.prior_years[0].weekly[-1].enrolled


@pytest.mark.asyncio
class TestAnEmbeddedProgramInParts:
    """Last year's embedded program ran twice, inside two sessions, and nothing this year continues it."""

    EARLY, LATE, LATE_CABIN = 1061, 1062, 1162

    def _service(self, late: tuple[str, str] = ("07-11", "07-15")) -> VelocityService:
        three = (THIRD, "Session 3", "main", "07-11", "07-20", None)
        seasons = {
            2027: _season(2027, _TWO, three),
            2026: _season(
                2026,
                _TWO,
                three,
                (self.EARLY, "Bridge Camp A", "embedded", "06-21", "06-25", None),
                (self.LATE, "Bridge Camp B", "embedded", *late, None),
                (self.LATE_CABIN, "All-Gender Cabin B", "ag", *late, self.LATE),
            ),
        }
        lineages = (
            LineageRow(2026, self.EARLY, "SUM:bridge", role="part"),
            LineageRow(2026, self.LATE, "SUM:bridge", role="part"),
        )
        records = {
            2027: _campers((SECOND, 2), (THIRD, 2), year=2027),
            2026: _campers((SECOND, 4), (THIRD, 5), (self.EARLY, 1), (self.LATE, 2), (self.LATE_CABIN, 1), year=2026),
        }
        self.repo = _repo(records, seasons=seasons, lineages=lineages)
        return VelocityService(self.repo)

    async def test_each_part_is_added_to_the_session_it_ran_inside(self) -> None:
        ask: dict[str, Any] = {"session_types": CAMP, "today": DAY, "compare_years": [2026]}
        service = self._service()
        rows = _summaries(await service.get_velocity(2027, **ask))
        assert {n: s.enrolled_at_current_week for n, s in rows.items()} == {"Session 2": 5, "Session 3": 8}
        fill = await TodayService(self.repo).session_fill(2027, CAMP, today=DAY)
        assert {r.session_cm_id: r.prior for r in fill.rows} == {SECOND: 5, THIRD: 8}
        picked = await service.get_velocity(2027, picked=Picked(THIRD), **ask)
        assert picked.prior_years[0].at_current_point == 8

    async def test_a_part_inside_no_session_stays_on_its_own(self) -> None:
        result = await self._service(late=("07-18", "07-24")).get_velocity(
            2027, session_types=CAMP, today=DAY, compare_years=[2026]
        )
        assert {n: s.enrolled_at_current_week for n, s in _summaries(result).items()} == {
            "Session 2": 5,
            "Session 3": 5,
            "Bridge Camp B": 3,
        }


@pytest.mark.asyncio
class TestACancelledRow:
    async def test_the_cancellations_rows_add_the_same_sessions_in(self) -> None:
        left = [
            *_campers((SECOND, 2), (INSIDE, 3), (STARTER, 1), (THIRD, 1), year=2026, status_id=32),
            *_campers((SECOND, 1), (INSIDE, 1), year=2026, first_pid=300),
        ]
        rows = _summaries(await _velocity(left, metric="cancellation"))
        assert {n: (s.enrolled_at_current_week, s.final_enrolled) for n, s in rows.items()} == {
            "Session 2": (6, 6),
            "Session 3": (1, 1),
        }
        assert [(p.name, p.folded, *_figures(p)) for p in rows["Session 2"].parts] == [
            ("Session 2", False, None, None, 2, 2),
            ("Session 2a", True, None, None, 3, 3),
            ("Starter Camp 2", True, None, None, 1, 1),
        ]


@pytest.mark.asyncio
class TestAPick:
    async def test_the_earlier_seasons_lines_and_cards_take_in_the_sessions_added_in(self) -> None:
        result = await _velocity(picked=Picked(SECOND))
        [before] = result.prior_years
        # Applied: a camper in two of these sessions once. Enrolled: every place, the cabins included
        assert (before.applications_at_current_point, before.at_current_point) == (13, 15)
        assert (before.weekly[-1].gross_enrolled, before.weekly[-1].enrolled) == (16, 18)
        [row] = result.prior_year_session_summaries
        assert (row.session_name, row.enrolled_at_current_week) == ("Session 2", 15)

    async def test_the_enrolled_line_ends_where_its_row_does(self) -> None:
        for pick in (FIRST, SECOND, CLOSING, JOINED, KEPT):
            result = await _velocity(picked=Picked(pick))
            [row] = result.prior_year_session_summaries
            assert row.enrolled_at_current_week == result.prior_years[0].at_current_point, pick

    async def test_cancelled_figures_take_them_in_too(self) -> None:
        left = _campers((SECOND, 2), (INSIDE, 3), (STARTER, 1), (THIRD, 1), year=2026, status_id=32)
        here = await _velocity(left, picked=Picked(SECOND))
        there = await _velocity(left, picked=Picked(SECOND), metric="cancellation")
        assert here.prior_year_cancelled_to_date[0].cancelled_final == 6
        assert there.prior_year_cancelled_to_date[0].cancelled_final == 6
        assert there.prior_years[0].at_current_point == 6

    async def test_the_types_on_the_page_still_apply(self) -> None:
        result = await _velocity(picked=Picked(SECOND), types=["main", "ag"])
        assert result.prior_years[0].at_current_point == 6


@pytest.mark.asyncio
class TestALength:
    """The same length last year, as one total, never session by session."""

    async def test_no_session_is_matched_or_added_to_another(self) -> None:
        # 2026: 1a, Starter Camp 2, Bridge Camp, 5 First and 5a are the season's 1-week sessions
        rows = _summaries(await _velocity(picked=Picked(duration="1-week")))
        assert {n: s.enrolled_at_current_week for n, s in rows.items()} == {
            "Session 1a": 1,
            "Starter Camp 2": 3,
            "Bridge Camp": 2,
            "Session 5 First": 2,
            "Session 5a": 1,
        }
        assert {s.current_session_cm_id for s in rows.values()} == {None}
        assert not any(s.parts for s in rows.values())

    async def test_a_length_last_year_ran_none_of_has_no_figure_to_compare(self) -> None:
        """Never a gain from nothing: 2026 ran no 2-week session once its 2a and Closing Session's 2026 self are gone."""
        seasons = {**SEASONS, 2026: _season(2026, _ONE, _TWO)}
        records = {2027: THIS_YEAR, 2026: _campers((FIRST, 2), (SECOND, 4), year=2026)}
        service = VelocityService(_repo(records, seasons=seasons, lineages=LINEAGES))
        for metric in ("enrollment", "cancellation"):
            ask: dict[str, Any] = {"session_types": CAMP, "today": DAY, "compare_years": [2026], "metric": metric}
            result = await service.get_velocity(2027, picked=Picked(duration="2-week"), **ask)
            [before] = result.prior_years
            assert (before.length_not_run, before.length_teens_only, result.length_not_run) == (True, False, False)
            assert (before.at_current_point, before.applications_at_current_point) == (None, None)
            assert (before.daily, before.weekly) == ([], [])
            [cancelled] = result.prior_year_cancelled_to_date
            assert (cancelled.cancelled_at_current_week, cancelled.cancelled_final) == (None, None)
            assert (
                not (await service.get_velocity(2027, picked=Picked(duration="3-week"), **ask))
                .prior_years[0]
                .length_not_run
            )

    async def test_a_length_whose_one_session_was_called_off_did_not_run(self) -> None:
        """Everyone on it was cancelled and CampMinder no longer returns it: Today's rule, `sessions_that_ran`."""
        off = (INSIDE, "Session 2a", "embedded", "06-21", "07-04", None)  # 2 weeks
        season = _season(2026, _ONE, _TWO, off)
        season[INSIDE].retired_at = "2026-05-01 00:00:00.000Z"
        seasons = {**SEASONS, 2026: season}
        left = _campers((INSIDE, 3), year=2026, status_id=32)
        stayed = _campers((INSIDE, 1), year=2026, first_pid=50)
        for metric in ("enrollment", "cancellation"):
            ask: dict[str, Any] = {"session_types": CAMP, "today": DAY, "compare_years": [2026], "metric": metric}
            for records, not_run in ((left, True), ([*left, *stayed], False)):
                repo = _repo({2027: THIS_YEAR, 2026: records}, seasons=seasons, lineages=LINEAGES)
                [before] = (
                    await VelocityService(repo).get_velocity(2027, picked=Picked(duration="2-week"), **ask)
                ).prior_years
                assert before.length_not_run is not_run, metric

    async def test_a_length_only_a_teen_program_ran_says_so(self) -> None:
        teen = (1090, "SCIT", "scit", "06-05", "07-02", None)  # 4 weeks
        seasons = {**SEASONS, 2027: _season(2027, _ONE, _TWO, teen)}
        service = VelocityService(_repo({2027: THIS_YEAR}, seasons=seasons, lineages=()))
        result = await service.get_velocity(2027, session_types=CAMP, today=DAY, picked=Picked(duration="4-week+"))
        assert (result.length_not_run, result.length_teens_only) == (True, True)
        whole = await service.get_velocity(2027, session_types=CAMP, today=DAY)
        assert (whole.length_not_run, whole.length_teens_only) == (False, False)


def _lineages(seasons: dict[int, dict[int, Any]], rows: Iterable[LineageRow] = LINEAGES) -> SessionLineages:
    return SessionLineages(list(rows), [s for sessions in seasons.values() for s in sessions.values()])


class TestPickInSeason:
    """``pick_in_season``: the one answer to "which sessions of that season does this pick read?"."""

    def _ids(self, pick: int, year: int = 2026) -> set[int]:
        return pick_in_season(
            SessionPick(year=2027, cm_id=pick, lineages=_lineages(SEASONS)), SEASONS[2027], SEASONS[year], year
        ).ids

    def test_the_match_the_sessions_added_in_and_all_their_cabins(self) -> None:
        assert self._ids(SECOND) == {SECOND, CABIN, INSIDE, INSIDE_CABIN, STARTER}

    def test_a_session_still_offered_is_not_added_to_the_one_around_it(self) -> None:
        assert self._ids(FIRST) == {FIRST}
        assert self._ids(KEPT) == {KEPT}

    def test_by_lineage_under_a_new_name_and_across_parts(self) -> None:
        assert self._ids(CLOSING) == {FOURTH}
        assert self._ids(JOINED) == {PART_A, PART_B, IN_PARTS}

    def test_its_own_season_is_the_session_and_its_cabins(self) -> None:
        assert self._ids(SECOND, 2027) == {SECOND, CABIN}

    def test_a_session_that_season_did_not_run_reads_nothing(self) -> None:
        seasons = {**SEASONS, 2026: _season(2026, _ONE, (INSIDE, "Session 2a", "embedded", "06-21", "07-01", None))}
        pick = SessionPick(year=2027, cm_id=SECOND, lineages=_lineages(seasons))
        assert pick_in_season(pick, seasons[2027], seasons[2026], 2026).ids == set()
