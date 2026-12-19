"""A benchmark sweep is bounded, and cancelling it stops the queued runs at once."""

from typing import Any
from unittest.mock import MagicMock, patch

import pytest
from pydantic import ValidationError

from api.dependencies import MAX_TERMINAL_SOLVER_RUNS, prune_solver_runs, solver_runs
from api.routers.solver import post_cancel_sweep
from api.schemas.solver import SweepRequest
from bunking.auth_middleware import AuthUser


def _sweep(budgets: list[int]) -> SweepRequest:
    return SweepRequest(session_cm_id=1000001, year=2026, time_budgets=budgets)


class TestSweepSize:
    def test_default_budgets_are_accepted(self) -> None:
        assert SweepRequest(session_cm_id=1000001, year=2026).time_budgets == [30, 60, 180, 300]

    def test_eight_budgets_within_the_total_are_accepted(self) -> None:
        assert len(_sweep([60] * 8).time_budgets) == 8

    def test_more_than_eight_budgets_are_refused(self) -> None:
        with pytest.raises(ValidationError, match="at most 8"):
            _sweep([10] * 9)

    def test_a_total_above_an_hour_is_refused(self) -> None:
        with pytest.raises(ValidationError, match="3600"):
            _sweep([3600, 1])


class TestCancelStopsQueuedRuns:
    @pytest.mark.asyncio
    async def test_cancel_marks_pending_children_cancelled_and_leaves_the_running_one(self) -> None:
        solver_runs.clear()
        solver_runs["run_a"] = {"id": "run_a", "status": "running", "config": {"sweep_id": "sweep_x"}}
        solver_runs["run_b"] = {"id": "run_b", "status": "pending", "config": {"sweep_id": "sweep_x"}}
        solver_runs["run_c"] = {"id": "run_c", "status": "pending", "config": {"sweep_id": "sweep_x"}}
        solver_runs["run_other"] = {"id": "run_other", "status": "pending", "config": {"sweep_id": "sweep_y"}}
        user: Any = MagicMock(spec=AuthUser)
        try:
            with patch("api.routers.solver.pb", MagicMock()), patch("api.routers.solver.sweep_registry"):
                await post_cancel_sweep("sweep_x", user)
            assert solver_runs["run_a"]["status"] == "running"
            assert solver_runs["run_b"]["status"] == "cancelled"
            assert solver_runs["run_c"]["status"] == "cancelled"
            assert solver_runs["run_other"]["status"] == "pending"
        finally:
            solver_runs.clear()

    @pytest.mark.asyncio
    async def test_cancel_leaves_the_next_child_to_the_sweep_loop_when_none_is_running(self) -> None:
        # The child the loop has just launched reads "pending" until it has authenticated. Marking it
        # cancelled would not stop it, and would let a second run start on the session meanwhile.
        # The loop settles it: it either runs (already launched) or the loop sees the cancel and marks it.
        solver_runs.clear()
        solver_runs["run_a"] = {"id": "run_a", "status": "completed", "config": {"sweep_id": "sweep_x"}}
        solver_runs["run_b"] = {"id": "run_b", "status": "pending", "config": {"sweep_id": "sweep_x"}}
        solver_runs["run_c"] = {"id": "run_c", "status": "pending", "config": {"sweep_id": "sweep_x"}}
        user: Any = MagicMock(spec=AuthUser)
        try:
            with patch("api.routers.solver.pb", MagicMock()), patch("api.routers.solver.sweep_registry"):
                await post_cancel_sweep("sweep_x", user)
            assert solver_runs["run_b"]["status"] == "pending"
            assert solver_runs["run_c"]["status"] == "cancelled"
        finally:
            solver_runs.clear()


def test_cancelled_runs_are_pruned_like_other_finished_runs() -> None:
    solver_runs.clear()
    try:
        for i in range(MAX_TERMINAL_SOLVER_RUNS + 5):
            solver_runs[f"r{i}"] = {"id": f"r{i}", "status": "cancelled"}
        assert prune_solver_runs() == 5
    finally:
        solver_runs.clear()
