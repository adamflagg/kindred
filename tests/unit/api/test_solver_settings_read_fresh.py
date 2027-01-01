"""A solver setting saved on Summer > Setup counts from the next run and the next score.

The page saves straight to PocketBase, so nothing tells the API about it. The API keeps settings for five
minutes, and a run started right after a save used to take the old number.

A sweep is the exception: its runs are compared with each other, so they share the settings it started with.
"""

import threading
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

import api.routers.scenarios as scenarios_module
import api.services.solver_runner as sr_module
import api.services.sweep_runner as sweep_module
from api.services.sweep_registry import SweepRegistry
from bunking.config import ConfigLoader, StaticConfigService, current_settings
from bunking.models_v2 import DirectSolverInput

PENALTY = "constraint.cabin_minimum_occupancy.penalty"
EMPTY = DirectSolverInput(year=2026, persons=[], requests=[], bunks=[])


def _loader_that_kept(old: int, *, saved_since: int) -> ConfigLoader:
    """Every setting has the one value, so it has to be one that all of them allow."""
    pocketbase = MagicMock()
    row = pocketbase.collection.return_value.get_first_list_item.return_value
    row.value = old
    loader = ConfigLoader(pb_client=pocketbase)
    assert loader.get_int(PENALTY) == old
    row.value = saved_since
    return loader


async def _penalty_a_run_solves_with(*, subprocess: bool = True, **run: Any) -> int:
    settings = MagicMock(solver_subprocess=subprocess)
    used: list[int] = []

    async def in_subprocess(*args: Any) -> None:
        used.append(args[3][PENALTY])
        raise RuntimeError("far enough")

    def in_thread(*args: Any) -> None:
        used.append(args[3].get_int(PENALTY))
        raise RuntimeError("far enough")

    with (
        ConfigLoader.use(_loader_that_kept(4, saved_since=6)),
        patch.object(sr_module, "fetch_session_data_v2", AsyncMock(return_value=([], [], [], [], []))),
        patch.object(sr_module, "fetch_historical_bunking", AsyncMock(return_value=[])),
        patch.object(sr_module, "prepare_direct_solver_input", return_value=EMPTY),
        patch.object(sr_module, "create_task_pb_client"),
        patch.object(sr_module, "get_settings", return_value=settings),
        patch.object(sr_module, "solver_runs", {"r1": {}}),
        patch.object(sr_module, "build_run_details", AsyncMock(return_value={})),
        patch.object(sr_module, "run_solve_in_subprocess", in_subprocess),
        patch.object(sr_module, "solve_and_diagnose", in_thread),
    ):
        await sr_module.run_solver_task_v2(run_id="r1", session_cm_id=1, year=2026, time_limit=60, **run)
    [penalty] = used
    return penalty


@pytest.mark.asyncio
@pytest.mark.parametrize("subprocess", [True, False])
async def test_a_run_uses_the_setting_saved_a_moment_ago(subprocess: bool) -> None:
    assert await _penalty_a_run_solves_with(subprocess=subprocess) == 6


@pytest.mark.asyncio
@pytest.mark.parametrize("subprocess", [True, False])
async def test_a_run_of_a_sweep_keeps_the_settings_the_sweep_started_with(subprocess: bool) -> None:
    started_with = StaticConfigService({PENALTY: 5})
    assert await _penalty_a_run_solves_with(subprocess=subprocess, frozen_input=EMPTY, frozen_config=started_with) == 5


def _sweep_of_two(run: AsyncMock) -> Any:
    return patch.object(sweep_module, "run_solver_task_v2", run), {
        "sweep_id": "sw_1",
        "run_ids": ["r1", "r2"],
        "time_budgets": [30, 60],
        "session_cm_id": 1,
        "year": 2026,
        "scenario": None,
        "scenario_name": None,
        "label": None,
        "registry": SweepRegistry(),
        "frozen_input": EMPTY,
    }


@pytest.mark.asyncio
async def test_a_sweep_reads_the_settings_once_and_hands_them_to_every_run() -> None:
    loader = _loader_that_kept(4, saved_since=6)
    pocketbase: Any = loader._pb
    handed: list[int] = []

    async def run(**kwargs: Any) -> None:
        handed.append(kwargs["frozen_config"].get_int(PENALTY))
        pocketbase.collection.return_value.get_first_list_item.return_value.value = 8  # saved mid-sweep

    runs, sweep = _sweep_of_two(AsyncMock(side_effect=run))
    with ConfigLoader.use(loader), runs:
        await sweep_module.run_sweep(**sweep)
    assert handed == [6, 6]


@pytest.mark.asyncio
async def test_a_sweep_that_cannot_read_the_settings_leaves_no_run_pending() -> None:
    runs, sweep = _sweep_of_two(AsyncMock())
    waiting = {"r1": {"status": "pending"}, "r2": {"status": "pending"}}
    with (
        runs as run,
        patch.object(sweep_module, "solver_runs", waiting),
        patch.object(sweep_module, "current_settings", side_effect=RuntimeError("PocketBase is down")),
        pytest.raises(RuntimeError, match="PocketBase is down"),
    ):
        await sweep_module.run_sweep(**sweep)
    run.assert_not_awaited()
    assert waiting == {"r1": {"status": "failed"}, "r2": {"status": "failed"}}


def test_a_value_forgotten_while_it_is_read_is_no_error() -> None:
    """Runs and scores share one loader from several threads, and each of them can empty what it kept."""

    class EmptiedAfterTheLookup(dict[str, Any]):
        def __contains__(self, key: object) -> bool:
            found = super().__contains__(key)
            self.clear()
            return found

    loader = _loader_that_kept(4, saved_since=6)
    loader._cache = EmptiedAfterTheLookup(loader._cache)
    assert loader.get_int(PENALTY) in (4, 6)


@pytest.mark.asyncio
async def test_a_score_uses_the_setting_saved_a_moment_ago() -> None:
    """And off the event loop: the settings are read one by one, and each read waits for PocketBase."""
    used: list[int] = []
    worked_on: list[threading.Thread] = []

    def read() -> StaticConfigService:
        worked_on.append(threading.current_thread())
        return current_settings()

    def score(_: DirectSolverInput, config: ConfigLoader) -> Any:
        used.append(config.get_int(PENALTY))
        worked_on.append(threading.current_thread())
        return MagicMock()

    with (
        ConfigLoader.use(_loader_that_kept(4, saved_since=6)),
        patch.object(scenarios_module, "snapshot_session_input", AsyncMock(return_value=EMPTY)),
        patch.object(scenarios_module, "current_settings", read),
        patch.object(scenarios_module, "evaluate_solver_input", side_effect=score),
    ):
        await scenarios_module.evaluate_score(session_id=1, year=2026)

    assert used == [6]
    assert len(worked_on) == 2
    assert threading.current_thread() not in worked_on
