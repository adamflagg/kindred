"""The settings stored with a solver run are the ones it solved with.

Summer > Debug shows them, and says from them whether two runs can be compared. Somebody can save a setting while a
run solves, so they come from the copy the run was given, never from the live settings once it is done.
"""

import json
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

import api.routers.scenarios as scenarios_module
import api.services.solver_runner as sr_module
from api.services.solve_executor import SolveOutcome
from bunking.config import ConfigLoader, StaticConfigService
from bunking.config.schema import CONFIG_SCHEMA
from bunking.models_v2 import DirectSolverInput

PENALTY = "constraint.cabin_minimum_occupancy.penalty"
EMPTY = DirectSolverInput(year=2026, persons=[], requests=[], bunks=[])


class _Database:
    """The settings in PocketBase. Every one has the same value, so it has to be one that all of them allow.

    The list is there to catch a record that is read from the database again: nothing asks for it today.
    """

    def __init__(self, value: int) -> None:
        self.value = value
        self.client = MagicMock()
        self.client.collection.side_effect = lambda name: MagicMock(
            get_first_list_item=lambda *_: SimpleNamespace(id="row", name="Session 2", value=self.value),
            get_full_list=lambda **_: [
                SimpleNamespace(
                    category=key.split(".")[0],
                    subcategory=".".join(key.split(".")[1:-1]),
                    config_key=key.split(".")[-1],
                    value=self.value,
                )
                for key in CONFIG_SCHEMA
            ],
        )


async def _run(database: _Database, *, subprocess: bool, save: int, solved: bool = True, **run: Any) -> Any:
    """Run the solver while somebody saves ``save``; give the stored record and the penalty read after the save."""
    used: list[int] = []
    stored: list[dict[str, Any]] = []
    result = MagicMock(assignments=[], stats={}, satisfied_requests={}, overflow_used=0, break_glass_used=False)

    def saved_meanwhile() -> None:
        database.value = save
        ConfigLoader.forget_kept_values()  # what the next run or score does

    async def in_subprocess(*args: Any) -> SolveOutcome:
        saved_meanwhile()
        used.append(args[3][PENALTY])
        return SolveOutcome(result=result if solved else None)

    def in_thread(*args: Any) -> SolveOutcome:
        saved_meanwhile()
        used.append(args[3].get_int(PENALTY))
        return SolveOutcome(result=result if solved else None)

    async def persist(_pb: Any, _run_id: str, data: dict[str, Any], **_: Any) -> Any:
        stored.append(data)
        return SimpleNamespace(id="stored")

    with (
        ConfigLoader.use(ConfigLoader(pb_client=database.client)),
        patch.object(sr_module, "create_task_pb_client", return_value=database.client),
        patch.object(sr_module, "authenticate_task_pb", AsyncMock()),
        patch.object(sr_module, "get_settings", return_value=MagicMock(solver_subprocess=subprocess)),
        patch.object(sr_module, "fetch_session_data_v2", AsyncMock(return_value=([], [], [], [], []))),
        patch.object(sr_module, "fetch_historical_bunking", AsyncMock(return_value=[])),
        patch.object(sr_module, "prepare_direct_solver_input", return_value=EMPTY),
        patch.object(sr_module, "solver_runs", {"r1": {}}),
        patch.object(sr_module, "run_solve_in_subprocess", in_subprocess),
        patch.object(sr_module, "solve_and_diagnose", in_thread),
        patch.object(sr_module, "_persist_run_record", persist),
    ):
        await sr_module.run_solver_task_v2(run_id="r1", session_cm_id=1, year=2026, time_limit=60, **run)
    [record] = stored
    [penalty] = used
    assert record["status"] == ("success" if solved else "failed")
    return json.loads(record["details"])["config_snapshot"], penalty


def _all(value: str) -> dict[str, str]:
    return dict.fromkeys(CONFIG_SCHEMA, value)


@pytest.mark.asyncio
@pytest.mark.parametrize("subprocess", [True, False])
async def test_a_run_of_a_sweep_records_the_settings_of_the_sweep(subprocess: bool) -> None:
    given = StaticConfigService(dict.fromkeys(CONFIG_SCHEMA, 5))
    recorded, _ = await _run(_Database(4), subprocess=subprocess, save=6, frozen_input=EMPTY, frozen_config=given)
    assert recorded == _all("5")


@pytest.mark.asyncio
@pytest.mark.parametrize("subprocess", [True, False])
async def test_a_plain_run_keeps_and_records_the_settings_it_started_with(subprocess: bool) -> None:
    recorded, used = await _run(_Database(4), subprocess=subprocess, save=6)
    assert used == 4
    assert recorded == _all("4")


@pytest.mark.asyncio
async def test_a_run_that_fails_records_its_settings_too() -> None:
    recorded, _ = await _run(_Database(4), subprocess=True, save=6, solved=False)
    assert recorded == _all("4")


@pytest.mark.asyncio
async def test_a_whole_number_reads_as_in_the_runs_stored_before() -> None:
    """Debug compares the text. The database gives 1 for a multiplier of 1, which the solver reads as 1.0."""
    recorded, _ = await _run(_Database(1), subprocess=True, save=6)
    assert recorded == _all("1")


@pytest.mark.asyncio
async def test_a_fraction_is_recorded_as_it_is() -> None:
    boost = "objective.mutual_request_boost"
    given = StaticConfigService(dict.fromkeys(CONFIG_SCHEMA, 5) | {boost: 1.75})
    recorded, _ = await _run(_Database(4), subprocess=True, save=6, frozen_input=EMPTY, frozen_config=given)
    assert recorded == _all("5") | {boost: "1.75"}


@pytest.mark.asyncio
async def test_a_score_keeps_the_settings_it_started_with() -> None:
    database = _Database(4)
    used: list[int] = []

    def score(_: DirectSolverInput, config: ConfigLoader | None = None) -> Any:
        database.value = 6
        ConfigLoader.forget_kept_values()
        used.append((config or ConfigLoader.get_instance()).get_int(PENALTY))
        return MagicMock()

    with (
        ConfigLoader.use(ConfigLoader(pb_client=database.client)),
        patch.object(scenarios_module, "snapshot_session_input", AsyncMock(return_value=EMPTY)),
        patch.object(scenarios_module, "evaluate_solver_input", side_effect=score),
    ):
        await scenarios_module.evaluate_score(session_id=1, year=2026)
    assert used == [4]
