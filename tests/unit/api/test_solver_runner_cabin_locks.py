"""A locked cabin keeps its campers in every run; `respect_locks` is about friend groups only (#1609)."""

import json
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

import api.services.solver_runner as sr_module
from api.services.solve_executor import solve_and_diagnose
from bunking.config import ConfigLoader
from bunking.models_v2 import (
    DirectBunk,
    DirectBunkAssignment,
    DirectBunkRequest,
    DirectPerson,
    DirectSolverInput,
)

YEAR = 2026
SESSION = 1000001
PEOPLE = Path(__file__).resolve().parents[2] / "fixtures" / "fictional_people.json"
LOCKED, OPEN = 3001, 3002
CABIN_NAME = {LOCKED: "G-1", OPEN: "G-2"}
# Sixteen girls, eight to a cabin: the fewest the solver puts in one. The first girl of the locked cabin asks for the
# first of the open one.
GIRLS = [(first, last) for first, last, kind in json.loads(PEOPLE.read_text())["people"] if kind == "f"][:16]
BOARD = {1001 + i: LOCKED if i < 8 else OPEN for i in range(len(GIRLS))}
ASKS, WANTED = 1001, 1009
FRIENDS = {"grp_1": [WANTED, 1010]}


def _board() -> DirectSolverInput:
    return DirectSolverInput(
        year=YEAR,
        persons=[
            DirectPerson(
                campminder_person_id=cm_id,
                first_name=first,
                last_name=last,
                grade=6,
                birthdate="2015-06-15",
                gender="F",
                session_cm_id=SESSION,
            )
            for cm_id, (first, last) in zip(BOARD, GIRLS, strict=True)
        ],
        requests=[
            DirectBunkRequest(
                id="r1",
                requester_person_cm_id=ASKS,
                requested_person_cm_id=WANTED,
                request_type="bunk_with",
                session_cm_id=SESSION,
                year=YEAR,
                source_field="bunk_request_form",
                status="resolved",
            )
        ],
        bunks=[
            DirectBunk(id=f"pb-{cm_id}", campminder_id=cm_id, name=name, capacity=12, gender="F", session_cm_id=SESSION)
            for cm_id, name in CABIN_NAME.items()
        ],
        existing_assignments=[
            DirectBunkAssignment(person_cm_id=p, bunk_cm_id=b, session_cm_id=SESSION, year=YEAR)
            for p, b in BOARD.items()
        ],
    )


class _NoPenalties:
    def get_int(self, key: str, default: int | None = None) -> int:
        return default or 0

    def get_float(self, key: str, default: float | None = None) -> float:
        return default or 0.0


def _config() -> Any:
    cfg = MagicMock()
    cfg.get_constraint.side_effect = lambda kind, param, default=None: 2 if kind == "grade_spread" else default or 0
    cfg.get_int.side_effect = lambda key, default=None: default or 0
    cfg.get_float.side_effect = lambda key, default=None: default or 0.0
    cfg.get_str.side_effect = lambda key, default=None: "hard" if "grade_spread.mode" in key else default or ""
    cfg.get_bool.side_effect = lambda key, default=None: bool(default)
    cfg.get_soft_constraint_weight.side_effect = lambda name: 0
    return cfg


async def _run(*, respect_locks: bool, locked: list[int]) -> tuple[dict[int, str], DirectSolverInput, dict[str, Any]]:
    """A real solve of the board above: who ended up where, the input the solver was given, and the run's stats."""
    given: list[DirectSolverInput] = []

    def solve_and_keep(solver_input: DirectSolverInput, *args: Any) -> Any:
        given.append(solver_input)
        return solve_and_diagnose(solver_input, *args)

    runs: dict[str, dict[str, Any]] = {"run": {"status": "pending"}}
    with (
        patch.object(sr_module, "fetch_session_data_v2", AsyncMock(return_value=([], [], [], [], []))),
        patch.object(sr_module, "fetch_historical_bunking", AsyncMock(return_value=[])),
        patch.object(sr_module, "prepare_direct_solver_input", return_value=_board()),
        patch.object(sr_module, "fetch_lock_groups", AsyncMock(return_value=dict(FRIENDS))),
        patch.object(sr_module, "solve_and_diagnose", solve_and_keep),
        patch.object(sr_module, "create_task_pb_client", return_value=MagicMock()),
        patch.object(sr_module, "get_settings", return_value=MagicMock(solver_subprocess=False)),
        patch.object(sr_module, "solver_runs", runs),
        ConfigLoader.use(_NoPenalties()),  # type: ignore[arg-type]
    ):
        await sr_module.run_solver_task_v2(
            run_id="run",
            session_cm_id=SESSION,
            year=YEAR,
            time_limit=5,
            scenario="scenario_123",
            respect_locks=respect_locks,
            locked_bunk_cm_ids=locked,
            frozen_config=_config(),
        )
    assert runs["run"]["status"] == "completed", runs["run"]
    placed = {int(cm_id): cabin for cm_id, cabin in runs["run"]["results"]["assignments"].items()}
    return placed, given[0], runs["run"]["results"]["stats"]


@pytest.mark.asyncio
@pytest.mark.parametrize("respect_locks", [True, False])
async def test_a_locked_cabin_keeps_its_campers(respect_locks: bool) -> None:
    placed, _, _ = await _run(respect_locks=respect_locks, locked=[LOCKED])

    assert placed == {cm_id: CABIN_NAME[cabin] for cm_id, cabin in BOARD.items()}


@pytest.mark.asyncio
async def test_the_same_board_without_the_lock_moves_a_camper() -> None:
    """Otherwise the test above would pass with no lock at all."""
    placed, _, _ = await _run(respect_locks=True, locked=[])

    assert placed[ASKS] == placed[WANTED]


@pytest.mark.asyncio
@pytest.mark.parametrize(("respect_locks", "groups"), [(True, FRIENDS), (False, {})])
async def test_respect_locks_is_about_friend_groups(respect_locks: bool, groups: dict[str, list[int]]) -> None:
    _, given, _ = await _run(respect_locks=respect_locks, locked=[LOCKED])

    assert given.lock_groups_data == groups


@pytest.mark.asyncio
@pytest.mark.parametrize("respect_locks", [True, False])
async def test_a_run_counts_who_moved_from_the_board_it_started_on(respect_locks: bool) -> None:
    """Everyone had a cabin already, so nobody is a new assignment, whatever the friend-group switch says."""
    placed, _, stats = await _run(respect_locks=respect_locks, locked=[])

    moved = sum(placed[cm_id] != CABIN_NAME[cabin] for cm_id, cabin in BOARD.items())
    assert moved > 0
    assert (stats["assignments_changed"], stats["new_assignments"]) == (moved, 0)
