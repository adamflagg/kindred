"""A run that could not read last year's cabins goes on without the cabin-level rule, and says so in its result."""

import json
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

import api.services.solver_runner as sr_module
import api.services.sweep_input_snapshot as snapshot_module
from api.services.solve_executor import SolveOutcome
from bunking.models_v2 import DirectSolverInput, HistoricalBunkingRecord

LAST_YEAR = [HistoricalBunkingRecord(person_cm_id=5001, bunk_name="G-5", year=2025)]


async def _stats(
    last_year: list[HistoricalBunkingRecord] | None, frozen_input: DirectSolverInput | None = None
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Run the solver; give the figures the page is sent and the ones stored with the run."""
    stored: list[dict[str, Any]] = []
    result = MagicMock(assignments=[], stats={}, satisfied_requests={}, overflow_used=0, break_glass_used=False)

    async def persist(_pb: Any, _run_id: str, data: dict[str, Any], **_: Any) -> Any:
        stored.append(data)
        return SimpleNamespace(id="stored")

    runs: dict[str, dict[str, Any]] = {"r1": {}}
    empty = DirectSolverInput(year=2026, persons=[], requests=[], bunks=[])
    with (
        patch.object(sr_module, "create_task_pb_client", return_value=MagicMock()),
        patch.object(sr_module, "authenticate_task_pb", AsyncMock()),
        patch.object(sr_module, "get_settings", return_value=MagicMock(solver_subprocess=False)),
        patch.object(sr_module, "current_settings", return_value=MagicMock()),
        patch.object(sr_module, "record_settings", return_value={}),
        patch.object(sr_module, "fetch_session_data_v2", AsyncMock(return_value=([], [], [], [], []))),
        patch.object(sr_module, "fetch_historical_bunking", AsyncMock(return_value=last_year)),
        patch.object(sr_module, "prepare_direct_solver_input", return_value=empty),
        patch.object(sr_module, "solver_runs", runs),
        patch.object(sr_module, "solve_and_diagnose", return_value=SolveOutcome(result=result)),
        patch.object(sr_module, "_persist_run_record", persist),
    ):
        await sr_module.run_solver_task_v2(
            run_id="r1", session_cm_id=1, year=2026, time_limit=60, frozen_input=frozen_input
        )
    assert runs["r1"]["status"] == "completed"
    return runs["r1"]["results"]["stats"], json.loads(stored[0]["stats"])


@pytest.mark.asyncio
@pytest.mark.parametrize(("last_year", "unread"), [(None, True), ([], False), (LAST_YEAR, False)])
async def test_the_result_says_whether_last_years_cabins_were_read(
    last_year: list[HistoricalBunkingRecord] | None, unread: bool
) -> None:
    sent, stored = await _stats(last_year)
    assert sent["last_year_unread"] is unread
    assert stored["last_year_unread"] is unread


@pytest.mark.asyncio
@pytest.mark.parametrize(("last_year", "unread"), [(None, True), ([], False)])
async def test_a_run_of_a_sweep_says_it_too(last_year: list[HistoricalBunkingRecord] | None, unread: bool) -> None:
    """A sweep reads once for all its runs, and no run reads last year's cabins itself."""
    with (
        patch.object(snapshot_module, "fetch_session_data_v2", AsyncMock(return_value=([], [], [], [], []))),
        patch.object(snapshot_module, "fetch_historical_bunking", AsyncMock(return_value=last_year)),
    ):
        frozen = await snapshot_module.snapshot_session_input(MagicMock(), session_cm_id=1, year=2026, scenario=None)

    sent, stored = await _stats([], frozen_input=frozen)
    assert sent["last_year_unread"] is unread
    assert stored["last_year_unread"] is unread
