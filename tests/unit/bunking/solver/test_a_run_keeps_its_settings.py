"""A run uses the settings it was given, whatever Summer > Setup says while it runs.

The runs of a sweep are compared with each other, so they share one copy of the settings. A rule that asks the
live settings instead gives two of those runs two different problems.
"""

from typing import Any, Never

import pytest

from api.services.solve_executor import solve_and_diagnose
from bunking.config import ConfigLoader, StaticConfigService
from bunking.config.schema import CONFIG_SCHEMA
from bunking.models_v2 import DirectBunkAssignment, DirectSolverInput
from bunking.solver.direct_solver import DirectBunkingSolver
from bunking.solver.objective_evaluator import evaluate_solver_input
from tests.unit.solver.impossibility.conftest import make_bunk, make_input, make_person, make_request

PENALTY = "constraint.cabin_minimum_occupancy.penalty"


class _NotToBeAsked(ConfigLoader):
    """Live settings that fail on any read, and keep the key: the diagnosis swallows errors."""

    def __init__(self) -> None:
        self.asked: list[str] = []

    def get(self, key: str) -> Never:
        self.asked.append(key)
        raise AssertionError(f"the run read {key} from the live settings")


def _settings(penalty: int) -> StaticConfigService:
    return StaticConfigService(dict.fromkeys(CONFIG_SCHEMA, 1) | {PENALTY: penalty})


def _board(campers: int = 17) -> DirectSolverInput:
    """Two girls' cabins: 17 campers leave at least one of them below the preferred 10."""
    return make_input(
        [make_person(100 + i) for i in range(campers)],
        [make_bunk(2001, name="G-1"), make_bunk(2002, name="G-2")],
        [make_request("wish", requester=100, requestee=101)],
    )


def _problem(given: ConfigLoader, live: ConfigLoader) -> str:
    with ConfigLoader.use(live):
        solver = DirectBunkingSolver(_board(), given)
        solver.add_constraints()
        solver.add_objective()
    return str(solver.model.Proto())


def test_a_penalty_saved_during_a_sweep_does_not_reach_its_runs() -> None:
    given = _settings(5)
    assert _problem(given, live=_settings(900)) == _problem(given, live=given)


def test_the_penalty_a_run_is_given_counts() -> None:
    live = _settings(5)
    assert _problem(_settings(900), live) != _problem(_settings(5), live)


@pytest.mark.parametrize(("campers", "solved"), [(17, True), (30, False)])
def test_a_run_reads_no_setting_of_its_own(campers: int, solved: bool) -> None:
    """Start to finish: the solve, its fallbacks, and the diagnosis when 30 campers don't fit two cabins."""
    live = _NotToBeAsked()
    with ConfigLoader.use(live):
        outcome = solve_and_diagnose(_board(campers), 10, None, _settings(5))
    assert live.asked == []
    assert (outcome.result is not None) is solved
    assert (outcome.infeasibility_cause is None) is solved


def test_a_score_charges_the_penalty_it_is_given() -> None:
    board = _board()
    placed: Any = [
        DirectBunkAssignment(
            person_cm_id=p.campminder_person_id,
            session_cm_id=p.session_cm_id,
            bunk_cm_id=2001 if i < 9 else 2002,
            year=board.year,
        )
        for i, p in enumerate(board.persons)
    ]
    with ConfigLoader.use(_NotToBeAsked()):
        score = evaluate_solver_input(board.model_copy(update={"existing_assignments": placed}), _settings(5))
    # 9 and 8 campers: 1 and 2 below the preferred 10
    assert score.penalties["under_occupancy"] == 3 * 5
