"""Verify the evaluator charges under-occupancy against PREFERRED_BUNK_OCCUPANCY.

B5 drift fix: the OR-Tools cost path in
``bunking/solver/constraints/cabin_occupancy.py:add_cabin_minimum_occupancy_soft_penalty``
charges ``penalty * max(0, preferred - occupancy)`` for each used non-AG bunk.
The post-solve evaluator historically charged against the hard minimum
(``MIN_BUNK_OCCUPANCY=8``) instead, so any feasible bunk in the (min, preferred]
band (8 or 9 campers) contributed zero to the displayed score even though the
solver was actively pushing toward 10. Worst-case the displayed score
under-reports by ~120k.

These tests pin the evaluator to that formula and check it against the charge
the solver itself adds. A used bunk below MIN_BUNK_OCCUPANCY can't occur in a
solved scenario (the hard constraint forbids it), so those sizes exercise only
the evaluator.
"""

from typing import Any

import pytest
from ortools.sat.python import cp_model

from bunking.config import ConfigLoader
from bunking.solver.constraints.cabin_occupancy import (
    add_cabin_minimum_occupancy_constraints,
    add_cabin_minimum_occupancy_soft_penalty,
)
from tests.unit.bunking.solver.conftest import (
    build_solver_context,
    create_bunk,
    create_person,
    is_optimal_or_feasible,
)


class _Config:
    """Stub loader providing the centralized keys the evaluator reads."""

    def __init__(self, penalty: int = 50):
        self._values: dict[str, int] = {
            "constraint.cabin_minimum_occupancy.penalty": penalty,
            # After Phase 2 these are constants, not config keys. The accessor
            # ignores config; entries here exist so any legacy direct reads
            # would still resolve and signal regression elsewhere.
            "constraint.grade_spread.penalty": 100,
            "constraint.grade_spread.max_spread": 2,
        }

    def get_int(self, key: str, default: int | None = None) -> int:
        v = self._values.get(key)
        return int(v) if v is not None else (default if default is not None else 0)

    def get_float(self, key: str, default: float | None = None) -> float:
        v = self._values.get(key)
        return float(v) if v is not None else (default if default is not None else 0.0)


def _make_bunk_to_persons(occupancy: int) -> dict[int, list[int]]:
    return {100: list(range(1, occupancy + 1))} if occupancy > 0 else {100: []}


# --- objective_evaluator -------------------------------------------------------


def _objective_evaluator_under_occupancy(occupancy: int, cfg: _Config) -> int:
    from bunking.solver.objective_evaluator import ObjectiveEvaluator

    bunk_to_persons = _make_bunk_to_persons(occupancy)
    bunk_by_cm_id = {100: {"cm_id": 100, "max_size": 12}}

    with ConfigLoader.use(cfg):  # type: ignore[arg-type]
        evaluator = ObjectiveEvaluator(config=cfg)  # type: ignore[arg-type]
        return evaluator._calculate_occupancy_penalty(bunk_to_persons, bunk_by_cm_id)


@pytest.mark.parametrize(
    ("occupancy", "expected_deficit"),
    [
        (0, 0),
        (1, 9),
        (8, 2),
        (9, 1),
        (10, 0),
        (12, 0),
    ],
)
def test_objective_evaluator_charges_against_preferred(occupancy, expected_deficit):
    cfg = _Config(penalty=50)
    assert _objective_evaluator_under_occupancy(occupancy, cfg) == expected_deficit * 50


# --- The evaluator must agree with what the solver charges ---------------------


def _solver_under_occupancy(occupancy: int, cfg: _Config) -> int:
    """Solve one bunk holding ``occupancy`` campers and return its charge."""
    campers = [create_person(1000 + i, "Tariq", "Castellanos", "M", grade=5) for i in range(occupancy)]
    ctx = build_solver_context(persons=campers, bunks=[create_bunk(100, "B-1", "M", capacity=12)])
    objective_terms: list[Any] = []

    with ConfigLoader.use(cfg):  # type: ignore[arg-type]
        bunk_is_used = add_cabin_minimum_occupancy_constraints(ctx)
        add_cabin_minimum_occupancy_soft_penalty(ctx, objective_terms, bunk_is_used)

    assert objective_terms, "the solver added no under-occupancy term"
    ctx.model.Maximize(sum(objective_terms))
    solver = cp_model.CpSolver()
    assert is_optimal_or_feasible(solver.Solve(ctx.model))
    return -int(solver.ObjectiveValue())


@pytest.mark.parametrize("occupancy", [0, 8, 9, 10, 11, 12])
def test_objective_evaluator_matches_the_solver(occupancy):
    cfg = _Config(penalty=50)
    assert _objective_evaluator_under_occupancy(occupancy, cfg) == _solver_under_occupancy(occupancy, cfg)
