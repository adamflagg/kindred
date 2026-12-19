"""Full-solver wiring for hard staff separation (#1541).

Constructs a real DirectBunkingSolver (mock ConfigLoader, no DB) and solves with
cp_model to confirm the staff_separation module is invoked by add_constraints and
behaves end-to-end. The fixture has 16 same-gender campers across 2 bunks: the
hard minimum-occupancy floor (8/bunk) forces an 8/8 split, so separating one pair
(or keeping it together) is genuinely feasible.
"""

from collections.abc import Generator
from typing import Any, ClassVar
from unittest.mock import MagicMock

import pytest
from ortools.sat.python import cp_model

from bunking.config import ConfigLoader
from bunking.models_v2 import DirectBunk, DirectPerson
from bunking.solver.direct_solver import DirectBunkingSolver
from tests.unit.bunking.solver.conftest import is_optimal_or_feasible
from tests.unit.solver.impossibility.conftest import make_bunk, make_input, make_person, make_request


class _PenaltyStubLoader:
    _values: ClassVar[dict[str, int]] = {
        "constraint.cabin_minimum_occupancy.penalty": 0,
        "constraint.grade_spread.penalty": 0,
    }

    def get_int(self, key: str, default: int | None = None) -> int:
        v = self._values.get(key)
        return int(v) if v is not None else (default if default is not None else 0)

    def get_float(self, key: str, default: float | None = None) -> float:
        v = self._values.get(key)
        return float(v) if v is not None else (default if default is not None else 0.0)


@pytest.fixture
def mock_config() -> Generator[Any]:
    cfg = MagicMock()

    def _get_constraint(constraint_type: str, param: str, default: Any = None) -> Any:
        if constraint_type == "grade_spread" and param == "max_spread":
            return 2
        return default if default is not None else 0

    cfg.get_constraint.side_effect = _get_constraint
    cfg.get_int.side_effect = lambda key, default=None: default if default is not None else 0
    cfg.get_float.side_effect = lambda key, default=None: default if default is not None else 0.0
    cfg.get_str.side_effect = lambda key, default=None: "hard" if "grade_spread.mode" in key else (default or "")
    cfg.get_bool.side_effect = lambda key, default=None: default if default is not None else False
    cfg.get_soft_constraint_weight.side_effect = lambda name: 0

    with ConfigLoader.use(_PenaltyStubLoader()):  # type: ignore[arg-type]
        yield cfg


def _roster() -> tuple[list[DirectPerson], list[DirectBunk]]:
    # Emma=100, Liam=200, plus 14 filler girls → 16 campers, 2 F bunks (cap 12).
    # min-occupancy 8/bunk forces an 8/8 split.
    persons = [make_person(100, gender="F", grade=6), make_person(200, gender="F", grade=6)]
    persons += [make_person(1000 + i, gender="F", grade=6) for i in range(14)]
    bunks = [make_bunk(2001, gender="F"), make_bunk(2002, gender="F")]
    return persons, bunks


def _solve(solver: DirectBunkingSolver) -> tuple[cp_model.CpSolver, Any]:
    solver.check_feasibility()
    solver.add_constraints()
    solver.add_objective()
    cp = cp_model.CpSolver()
    cp.parameters.max_time_in_seconds = 10
    return cp, cp.Solve(solver.model)


def _bunk_idx(solver: DirectBunkingSolver, cp: cp_model.CpSolver, cm_id: int) -> int:
    return int(cp.Value(solver.person_bunk_assignment[solver.person_idx_map[cm_id]]))


def test_solver_enforces_staff_nbw_separation(mock_config):
    persons, bunks = _roster()
    reqs = [
        make_request(
            "n1", requester=100, requestee=200, request_type="not_bunk_with", source_field="staff_not_bunk_with"
        )
    ]
    solver = DirectBunkingSolver(make_input(persons, bunks, reqs), mock_config)
    cp, status = _solve(solver)
    assert is_optimal_or_feasible(status)
    assert _bunk_idx(solver, cp, 100) != _bunk_idx(solver, cp, 200)
    assert solver.staff_nbw_yields == []


def test_solver_carveout_places_together_and_records_yield(mock_config):
    persons, bunks = _roster()
    reqs = [
        make_request(
            "n1", requester=100, requestee=200, request_type="not_bunk_with", source_field="staff_not_bunk_with"
        ),
        make_request("p1", requester=200, requestee=100, request_type="bunk_with", source_field="bunk_request_form"),
    ]
    solver = DirectBunkingSolver(make_input(persons, bunks, reqs), mock_config)
    cp, status = _solve(solver)
    assert is_optimal_or_feasible(status)
    assert _bunk_idx(solver, cp, 100) == _bunk_idx(solver, cp, 200)  # parent paramount forces sole MP wish
    assert len(solver.staff_nbw_yields) == 1
    assert solver.staff_nbw_yields[0]["nbw_request_id"] == "n1"


def test_yield_surfaced_in_request_validation_stats(mock_config):
    persons, bunks = _roster()
    reqs = [
        make_request(
            "n1", requester=100, requestee=200, request_type="not_bunk_with", source_field="staff_not_bunk_with"
        ),
        make_request("p1", requester=200, requestee=100, request_type="bunk_with", source_field="bunk_request_form"),
    ]
    solver = DirectBunkingSolver(make_input(persons, bunks, reqs), mock_config)
    output = solver.solve(time_limit_seconds=10)
    assert output is not None
    rv = output.stats["request_validation"]
    assert rv["staff_nbw_yielded_count"] == 1
    assert rv["staff_nbw_yielded"][0]["nbw_request_id"] == "n1"


# ---------------------------------------------------------------------------
# Self-conflict must not cancel a staff/manual separation. self_conflict is a
# parent-form check: a family's bunk-with toward the same child a staff
# separation names is not a contradiction for the family to resolve, so it is
# left to staff_separation (enforce, or yield-and-record for a sole MP wish).
# ---------------------------------------------------------------------------


def _bunk_of(output: Any) -> dict[int, int]:
    return {a.person_cm_id: a.bunk_cm_id for a in output.assignments}


def _impossible_ids(solver: DirectBunkingSolver) -> set[str]:
    return {item.request_id for item in solver.impossibility_report.flat}


@pytest.mark.parametrize("separation_source", ["staff_not_bunk_with", "manual"])
@pytest.mark.parametrize("separation_on", ["requester_family", "target_family"])
def test_family_bunk_with_does_not_cancel_staff_separation(mock_config, separation_source, separation_on):
    """Separation and the family's bunk-with sit on the same camper; the family has other requests.

    The separation is enforced and nothing is reported impossible. Run both ways
    round: the separation on Emma (Emma's family names Liam) and on Liam (Liam's
    family names Emma). The other family pulls toward the pair, so dropping the
    separation would co-place them.
    """
    persons, bunks = _roster()
    subject, other = (100, 200) if separation_on == "requester_family" else (200, 100)
    reqs = [
        make_request(
            "sep",
            requester=subject,
            requestee=other,
            request_type="not_bunk_with",
            source_field=separation_source,
        ),
        make_request("fam_bw_pair", requester=subject, requestee=other, source_field="bunk_request_form"),
        make_request("fam_bw_other", requester=subject, requestee=1000, source_field="bunk_request_form"),
        # The other camper's family pulls toward the pair (two MP wishes, so no carve-out).
        make_request("pull_pair", requester=other, requestee=subject, source_field="bunk_request_form"),
        make_request("pull_other", requester=other, requestee=1001, source_field="bunk_request_form"),
    ]
    solver = DirectBunkingSolver(make_input(persons, bunks, reqs), mock_config)
    output = solver.solve(time_limit_seconds=10)
    assert output is not None

    assert _impossible_ids(solver) == set()
    assert output.stats["request_validation"]["impossible_requests"] == 0
    bunk_of = _bunk_of(output)
    assert bunk_of[100] != bunk_of[200], "staff separation was not enforced"
    assert solver.staff_nbw_yields == []
    assert output.break_glass_used is False


def test_sole_family_bunk_with_yields_staff_separation_and_records_it(mock_config):
    """The family's bunk-with is Emma's only request: the separation yields, and the yield is recorded."""
    persons, bunks = _roster()
    reqs = [
        make_request(
            "sep", requester=100, requestee=200, request_type="not_bunk_with", source_field="staff_not_bunk_with"
        ),
        make_request("fam_bw_pair", requester=100, requestee=200, source_field="bunk_request_form"),
    ]
    solver = DirectBunkingSolver(make_input(persons, bunks, reqs), mock_config)
    output = solver.solve(time_limit_seconds=10)
    assert output is not None

    assert _impossible_ids(solver) == set()
    assert 100 not in solver.mp_set_entirely_impossible
    bunk_of = _bunk_of(output)
    assert bunk_of[100] == bunk_of[200], "parent-paramount sole wish should place the pair together"
    rv = output.stats["request_validation"]
    assert rv["staff_nbw_yielded_count"] == 1
    yielded = rv["staff_nbw_yielded"][0]
    assert yielded["nbw_request_id"] == "sep"
    assert yielded["protected_parent_request_id"] == "fam_bw_pair"
    assert yielded["protected_camper_cm"] == 100


def test_family_form_with_and_not_with_same_child_is_still_self_conflict(mock_config):
    """A family that writes both "with Liam" and "not with Liam" still gets both rows flagged."""
    persons, bunks = _roster()
    reqs = [
        make_request("fam_bw", requester=100, requestee=200, source_field="bunk_request_form"),
        make_request(
            "fam_nbw", requester=100, requestee=200, request_type="not_bunk_with", source_field="bunk_request_form"
        ),
        make_request("fam_other", requester=100, requestee=1000, source_field="bunk_request_form"),
    ]
    solver = DirectBunkingSolver(make_input(persons, bunks, reqs), mock_config)
    output = solver.solve(time_limit_seconds=10)
    assert output is not None

    flagged = {
        item.request_id: item.reason_code
        for item in solver.impossibility_report.flat
        if item.reason_code == "self_conflict"
    }
    assert flagged == {"fam_bw": "self_conflict", "fam_nbw": "self_conflict"}
    assert output.stats["request_validation"]["impossible_requests"] == 2
