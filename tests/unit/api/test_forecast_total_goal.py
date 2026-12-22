"""Forecast's totals count a session's goal and its campers together, as Analytics Today's total does.

A total's % of goal, its vs Budget and its revenue use only the sessions whose goal is complete (the session's own and
every all-gender cabin's), on both sides: the campers and the goal. A session with no goal, or whose cabin has none,
is left out of both. Enrolled itself stays everyone. Today's rule is ``fillTotal`` (``todayModel.ts``).
"""

from __future__ import annotations

from typing import Any
from unittest.mock import AsyncMock

import pytest

from api.schemas.session_availability import (
    AGSessionAvailability,
    GenderAvailability,
    SessionAvailability,
    SessionAvailabilityResponse,
)
from api.services.forecast_service import ForecastService
from api.services.today_service import build_session_fill_rows
from tests.unit.api.conftest import create_mock_attendee, create_mock_session
from tests.unit.api.test_forecast_service import _serve_same_name_lineages

S1, S2, S3, S3_AG, QUEST, S4, S4_AG = 1001, 1002, 1003, 2003, 1004, 1005, 2005

SESSIONS = {
    S1: create_mock_session(S1, "Session 1"),
    S2: create_mock_session(S2, "Session 2"),
    S3: create_mock_session(S3, "Session 3"),
    S3_AG: create_mock_session(S3_AG, "Session 3 AG", session_type="ag", parent_id=S3),
    QUEST: create_mock_session(QUEST, "Quest 1", session_type="quest"),
    S4: create_mock_session(S4, "Session 4"),
    S4_AG: create_mock_session(S4_AG, "Session 4 AG", session_type="ag", parent_id=S4),
}
CAMPERS = {S1: 60, S2: 30, S3: 20, S3_AG: 5, QUEST: 10, S4: 30, S4_AG: 4}
PRICES = {S1: 100.0, S2: 100.0, S3: 100.0, S3_AG: 100.0, QUEST: 100.0, S4: 100.0, S4_AG: 100.0}
# S2 has no goal; S3's own goal is set but its cabin has none; S4 and its cabin both have one.
GOALS: dict[int, int] = {S1: 100, S3: 50, QUEST: 20, S4: 40, S4_AG: 10}


def _repo(goals: dict[int, int], prices: dict[int, float] | None = None) -> AsyncMock:
    repo = AsyncMock()
    enrolled = []
    pid = 0
    for sid, n in CAMPERS.items():
        for _ in range(n):
            pid += 1
            enrolled.append(create_mock_attendee(pid, sid))

    async def attendees(year: int, status_filter: str | None = None, **_: Any) -> list[Any]:
        return enrolled if year == 2026 and status_filter != "waitlisted" else []

    repo.fetch_sessions = AsyncMock(return_value=SESSIONS)
    repo.fetch_attendees = AsyncMock(side_effect=attendees)
    repo.fetch_budget_config = AsyncMock(return_value={sid: {"participant_goal": g} for sid, g in goals.items()})
    repo.fetch_session_prices = AsyncMock(return_value=PRICES if prices is None else prices)
    repo.fetch_registration_dates = AsyncMock(return_value={})
    repo.fetch_attendees_with_dates = AsyncMock(return_value=[])
    repo.has_pre_anchor_enrollments = AsyncMock(return_value=False)
    _serve_same_name_lineages(repo)
    return repo


async def _forecast(goals: dict[int, int], prices: dict[int, float] | None = None) -> Any:
    return await ForecastService(_repo(goals, prices)).calculate_forecast(year=2026)


def _today_total(goals: dict[int, int], sections: set[str]) -> tuple[int | None, int, float | None]:
    """Today's total as ``fillTotal`` adds it: only the rows with a goal, on both sides (goal, enrolled, % of goal)."""
    girls_boys = {
        sid: (CAMPERS[sid], 0) for sid in (S1, S2, S3, QUEST, S4)
    }  # Today splits campers by gender; the split is not under test
    availability = SessionAvailabilityResponse(
        sessions=[
            SessionAvailability(
                session_cm_id=sid,
                session_name=str(SESSIONS[sid].name),
                session_type=str(SESSIONS[sid].session_type),
                girls=GenderAvailability(enrolled=girls_boys[sid][0], capacity=None),
                boys=GenderAvailability(enrolled=girls_boys[sid][1], capacity=None),
            )
            for sid in (S1, S2, S3, QUEST, S4)
            if ("quest" if SESSIONS[sid].session_type == "quest" else "camp") in sections
        ],
        ag_sessions=[
            AGSessionAvailability(
                session_cm_id=sid,
                session_name=str(SESSIONS[sid].name),
                parent_session_name=str(SESSIONS[SESSIONS[sid].parent_id].name),
                enrolled=CAMPERS[sid],
            )
            for sid in (S3_AG, S4_AG)
            if "camp" in sections
        ],
        teen_sessions=[],
        limited_threshold=95,
    )
    rows = build_session_fill_rows(
        availability=availability,
        current_sessions=SESSIONS,
        goals={sid: {"participant_goal": g} for sid, g in goals.items()},
        prior_sessions={},
        prior_counts={},
        matched={},
    )
    with_goal = [r for r in rows if r.goal is not None]
    goal = sum(r.goal or 0 for r in with_goal) if with_goal else None
    enrolled = sum(r.enrolled for r in with_goal)
    return goal, enrolled, (round(enrolled / goal * 100, 1) if goal else None)


class TestTotalCountsOnlySessionsWithACompleteGoal:
    @pytest.mark.asyncio
    async def test_a_session_with_no_goal_and_one_whose_cabin_has_none_leave_the_total(self) -> None:
        result = await _forecast(GOALS)
        camp = result.section_totals["camp"]
        # Enrolled stays everyone: 60 + 30 + 25 + 34
        assert camp.enrolled == 149
        # Only Session 1 (60 of 100) and Session 4 with its cabin (34 of 50) are complete
        assert camp.participant_goal == 150
        assert camp.goal_enrolled == 94
        assert camp.pct_of_goal == 62.7
        assert camp.participants_vs_budget == 94 - 150

    @pytest.mark.asyncio
    async def test_the_grand_total_and_the_headline_figures_follow(self) -> None:
        grand = (await _forecast(GOALS)).grand_total
        assert grand.enrolled == 159
        assert (grand.participant_goal, grand.goal_enrolled) == (170, 104)
        assert grand.pct_of_goal == round(104 / 170 * 100, 1)
        assert grand.participants_vs_budget == 104 - 170

    @pytest.mark.asyncio
    async def test_vs_budget_is_the_difference_of_the_two_numbers_the_percent_divides(self) -> None:
        for total in (await _forecast(GOALS)).section_totals.values():
            assert total.goal_enrolled is not None
            assert total.participant_goal is not None
            assert total.participants_vs_budget == total.goal_enrolled - total.participant_goal
            assert total.pct_of_goal == round(total.goal_enrolled / total.participant_goal * 100, 1)

    @pytest.mark.asyncio
    async def test_revenue_leaves_the_same_sessions_out(self) -> None:
        camp = (await _forecast(GOALS)).section_totals["camp"]
        # Session 3's own goal and price counted before; its cabin's missing goal now takes the whole session out
        assert camp.budget_revenue == 150 * 100
        assert camp.actual_revenue == 94 * 100
        assert camp.revenue_delta == 94 * 100 - 150 * 100
        assert camp.revenue_pct == round(94 / 150 * 100, 1)

    @pytest.mark.asyncio
    async def test_no_goal_set_at_all_shows_no_figure(self) -> None:
        result = await _forecast({})
        for total in (*result.section_totals.values(), result.grand_total):
            assert total.participant_goal is None
            assert total.goal_enrolled is None
            assert total.pct_of_goal is None
            assert total.participants_vs_budget is None
            assert total.budget_revenue is None
        assert result.section_totals["camp"].enrolled == 149

    @pytest.mark.asyncio
    async def test_when_every_session_has_a_goal_nothing_changes(self) -> None:
        full = {S1: 100, S2: 50, S3: 30, S3_AG: 10, QUEST: 20, S4: 40, S4_AG: 10}
        result = await _forecast(full)
        camp = result.section_totals["camp"]
        assert (camp.enrolled, camp.goal_enrolled, camp.participant_goal) == (149, 149, 240)
        assert camp.pct_of_goal == round(149 / 240 * 100, 1)
        assert camp.participants_vs_budget == 149 - 240
        assert camp.budget_revenue == 240 * 100
        assert camp.actual_revenue == 149 * 100

    @pytest.mark.asyncio
    async def test_a_goal_of_zero_counts_as_not_set_as_on_today(self) -> None:
        camp = (await _forecast({**GOALS, S2: 0})).section_totals["camp"]
        assert (camp.participant_goal, camp.goal_enrolled) == (150, 94)

    @pytest.mark.asyncio
    async def test_a_session_row_keeps_its_own_figures(self) -> None:
        sessions = {s.session_cm_id: s for s in (await _forecast(GOALS)).sessions}
        assert sessions[S2].participant_goal is None
        assert sessions[S3].participant_goal is None  # blank until its cabin has one
        assert sessions[S3].goal_enrolled is None  # only a total carries it
        assert sessions[S3].enrolled == 25


class TestForecastAndTodayAgree:
    """The same season and scope: both pages' total goal and % of goal are equal."""

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        "goals",
        [
            pytest.param(GOALS, id="a session with no goal and a cabin with none"),
            pytest.param({S1: 100, S2: 50, S3: 30, S3_AG: 10, QUEST: 20, S4: 40, S4_AG: 10}, id="every goal set"),
            pytest.param({S1: 100}, id="one session set"),
            pytest.param({S3: 50, S4: 40}, id="only own goals, no cabin's"),
            pytest.param({}, id="none set at all"),
        ],
    )
    async def test_total_goal_and_percent_equal(self, goals: dict[int, int]) -> None:
        result = await _forecast(goals)
        for forecast, sections in ((result.section_totals["camp"], {"camp"}), (result.grand_total, {"camp", "quest"})):
            goal, enrolled, pct = _today_total(goals, sections)
            assert forecast.participant_goal == goal
            assert forecast.pct_of_goal == pct
            assert forecast.goal_enrolled == (enrolled if goal is not None else None)
