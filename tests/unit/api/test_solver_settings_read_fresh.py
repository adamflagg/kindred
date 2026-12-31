"""A solver setting saved on Summer > Setup counts from the next run and the next score.

The page saves straight to PocketBase, so nothing tells the API about it. The API keeps settings for five
minutes, and a run started right after a save used to take the old number.
"""

from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

import api.routers.scenarios as scenarios_module
import api.services.solver_runner as sr_module
from bunking.config import ConfigLoader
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


@pytest.mark.asyncio
async def test_a_run_uses_the_setting_saved_a_moment_ago() -> None:
    settings = MagicMock(solver_subprocess=True)
    solve = AsyncMock(side_effect=RuntimeError("far enough"))
    with (
        ConfigLoader.use(_loader_that_kept(4, saved_since=6)),
        patch.object(sr_module, "fetch_session_data_v2", AsyncMock(return_value=([], [], [], [], []))),
        patch.object(sr_module, "fetch_historical_bunking", AsyncMock(return_value=[])),
        patch.object(sr_module, "prepare_direct_solver_input", return_value=EMPTY),
        patch.object(sr_module, "create_task_pb_client"),
        patch.object(sr_module, "get_settings", return_value=settings),
        patch.object(sr_module, "solver_runs", {"r1": {}}),
        patch.object(sr_module, "build_run_details", AsyncMock(return_value={})),
        patch.object(sr_module, "run_solve_in_subprocess", solve),
    ):
        await sr_module.run_solver_task_v2(run_id="r1", session_cm_id=1, year=2026, time_limit=60)

    assert solve.await_args is not None
    assert solve.await_args.args[3][PENALTY] == 6


@pytest.mark.asyncio
async def test_a_score_uses_the_setting_saved_a_moment_ago() -> None:
    used: list[int] = []

    def score(_: DirectSolverInput) -> Any:
        used.append(ConfigLoader.get_instance().get_int(PENALTY))
        return MagicMock()

    with (
        ConfigLoader.use(_loader_that_kept(4, saved_since=6)),
        patch.object(scenarios_module, "snapshot_session_input", AsyncMock(return_value=EMPTY)),
        patch.object(scenarios_module, "evaluate_solver_input", side_effect=score),
    ):
        await scenarios_module.evaluate_score(session_id=1, year=2026)

    assert used == [6]
