"""A request typed in by hand is the family's: in the solver it counts as a line of their form (owner, 2027-01-01).

Its "not with" is a ban, which a form's is not, and it is the family's one kept request at the same time.
"""

from typing import Any

import pytest
from ortools.sat.python import cp_model

from bunking.models_v2 import DirectBunkAssignment, DirectBunkRequest
from bunking.solver.direct_solver import DirectBunkingSolver
from bunking.solver.impossibility import validate_impossibility
from bunking.solver.objective_evaluator import evaluate_solver_input
from bunking.solver.typed_in_order import typed_in_after_the_form
from tests.unit.solver.impossibility.conftest import make_bunk, make_input, make_person, make_request
from tests.unit.solver.test_staff_separation_wiring import _bunk_of, _roster, _solve, mock_config  # noqa: F401

FORM, TYPED, STAFF, NOTE = "bunk_request_form", "manual", "staff_not_bunk_with", "bunking_notes"
EMMA, LIAM, OLIVIA = 100, 200, 1000


def _run(config: Any, *requests: DirectBunkRequest) -> tuple[DirectBunkingSolver, dict[int, int], dict[str, Any]]:
    persons, bunks = _roster()
    solver = DirectBunkingSolver(make_input(persons, bunks, list(requests)), config)
    output = solver.solve(time_limit_seconds=10)
    assert output is not None
    assert output.break_glass_used is False
    return solver, _bunk_of(output), output.stats["request_validation"]


def _apart(rid: str, of: int, other: int, source: str) -> DirectBunkRequest:
    return make_request(rid, requester=of, requestee=other, request_type="not_bunk_with", source_field=source)


def _with(rid: str, of: int, other: int, source: str = FORM) -> DirectBunkRequest:
    return make_request(rid, requester=of, requestee=other, source_field=source)


def test_a_typed_in_friend_is_the_one_family_request_that_must_be_met(mock_config: Any) -> None:  # noqa: F811
    solver, cabins, _ = _run(mock_config, _with("typed", EMMA, LIAM, TYPED))
    assert solver.material_request_ids == {"typed"}
    assert cabins[EMMA] == cabins[LIAM]


def test_a_typed_in_not_with_holds_against_the_forms_with(mock_config: Any) -> None:  # noqa: F811
    """The family wrote Liam on the form, then said on the phone: not with Liam. The form's is the contradiction, and
    the ban holds."""
    requests = [_with("form", EMMA, LIAM), _apart("typed", EMMA, LIAM, TYPED)]
    solver, cabins, _ = _run(mock_config, *requests)
    assert {item.request_id for item in solver.impossibility_report.by_reason["self_conflict"]} == {"form"}
    assert cabins[EMMA] != cabins[LIAM]


def test_a_typed_in_with_against_the_forms_not_with_is_a_contradiction_of_one_family(
    mock_config: Any,  # noqa: F811
) -> None:
    people = [make_person(1, session=1000), make_person(2, session=1000)]
    requests = [_apart("form", 1, 2, FORM), _with("typed", 1, 2, TYPED)]
    report = validate_impossibility(make_input(people, [make_bunk(10, session=1000)], requests), mock_config)
    assert {item.request_id for item in report.by_reason["self_conflict"]} == {"form", "typed"}


def test_a_typed_in_ban_that_gives_way_is_not_its_own_familys_must_have(mock_config: Any) -> None:  # noqa: F811
    """Emma: only "not with Liam", typed in. Liam's family asks for Emma and Olivia, and staff keep Olivia away: Emma is
    the one friend Liam can get, so Emma's ban gives way and nothing holds Emma to it."""
    solver, cabins, stats = _run(
        mock_config,
        _apart("typed", EMMA, LIAM, TYPED),
        _with("emma", LIAM, EMMA),
        _with("olivia", LIAM, OLIVIA),
        _apart("staff", OLIVIA, LIAM, STAFF),
    )
    assert cabins[LIAM] in (cabins[EMMA], cabins[OLIVIA])
    assert {y["nbw_request_id"] for y in solver.staff_nbw_yields} == {"typed"}
    assert {y["nbw_request_id"] for y in solver.parent_nbw_yields} == {"typed"}
    assert stats["campers_without_family_request"] == []


def test_a_typed_in_ban_that_gives_way_leaves_the_familys_other_friend_as_the_must_have(
    mock_config: Any,  # noqa: F811
) -> None:
    solver, cabins, stats = _run(
        mock_config,
        _apart("typed", EMMA, LIAM, TYPED),
        _with("friend", EMMA, 1005),
        _with("emma", LIAM, EMMA),
    )
    assert cabins[LIAM] == cabins[EMMA] == cabins[1005]
    assert solver.parent_nbw_yields == []
    # The one that gave way is no family request the run failed to meet.
    assert (stats["mp_requests_total"], stats["mp_requests_satisfied"]) == (2, 2)


def test_a_typed_in_ban_that_gives_way_leaves_the_forms_not_with_as_the_sole_one(mock_config: Any) -> None:  # noqa: F811
    """Emma: "not with Olivia" typed in, "not with Liam" on the form. Each of the two has only Emma to ask for. The ban
    gives way for Olivia, so the form's is Emma's sole request, and that one gives way to Liam's, as it does when
    nothing was typed in."""
    solver, cabins, _ = _run(
        mock_config,
        _apart("typed", EMMA, OLIVIA, TYPED),
        _apart("form", EMMA, LIAM, FORM),
        _with("olivia", OLIVIA, EMMA),
        _with("liam", LIAM, EMMA),
    )
    assert cabins[OLIVIA] == cabins[EMMA] == cabins[LIAM]
    assert {y["nbw_request_id"] for y in solver.staff_nbw_yields} == {"typed"}
    assert {y["nbw_request_id"] for y in solver.parent_nbw_yields} == {"form"}


@pytest.mark.parametrize("liams_others", [[], [1001, 1002]], ids=["Liam planned first", "Emma planned first"])
def test_the_rest_of_a_camper_whose_ban_gave_way_is_planned_too(
    mock_config: Any,  # noqa: F811
    liams_others: list[int],
) -> None:
    """Emma's ban gives way for Liam, and what is left of her family's requests, Olivia, is blocked by staff. Staff's
    separation gives way then, or no board would meet one request of each family."""
    solver, cabins, _ = _run(
        mock_config,
        _apart("typed", EMMA, LIAM, TYPED),
        _with("olivia", EMMA, OLIVIA),
        _apart("staff", OLIVIA, EMMA, STAFF),
        _with("emma", LIAM, EMMA),
        *(_with(f"other {cm}", LIAM, cm) for cm in liams_others),
        *(_apart(f"staff {cm}", cm, LIAM, STAFF) for cm in liams_others),
    )
    assert {y["nbw_request_id"] for y in solver.staff_nbw_yields} == {"typed", "staff"}
    assert cabins[LIAM] == cabins[EMMA] == cabins[OLIVIA]


@pytest.mark.parametrize(
    ("rows", "ordered"),
    [
        (["typed", "form", "note"], ["form", "typed", "note"]),
        (["note", "typed", "form"], ["note", "form", "typed"]),
        (["note", "typed"], ["typed", "note"]),
        (["note", "form", "staff"], ["note", "form", "staff"]),  # nothing typed in: nothing moves
        (["typed 1", "form 1", "typed 2", "form 2"], ["form 1", "form 2", "typed 1", "typed 2"]),
    ],
)
def test_the_place_of_a_typed_in_request(rows: list[str], ordered: list[str]) -> None:
    """Behind the form's, before staff's. The others keep their order."""
    source = {"typed": TYPED, "form": FORM, "note": NOTE, "staff": STAFF}
    assert typed_in_after_the_form(rows, lambda row: source[row.split()[0]]) == ordered


def test_solver_and_evaluator_give_a_typed_in_request_the_same_place(mock_config: Any) -> None:  # noqa: F811
    """Whichever row was saved first, the one typed in stands before the note, in both."""
    people = [make_person(cm) for cm in range(1, 9)]
    rows = [_with("note", 1, 2, NOTE), _with("typed", 1, 3, TYPED)]

    def points(requests: list[DirectBunkRequest]) -> tuple[float, float]:
        board = make_input(people, [make_bunk(10)], requests)
        cp, status = _solve(DirectBunkingSolver(board, mock_config))
        assert status == cp_model.OPTIMAL
        session = people[0].session_cm_id
        board.existing_assignments = [
            DirectBunkAssignment(person_cm_id=cm, session_cm_id=session, bunk_cm_id=10, year=2026) for cm in range(1, 9)
        ]
        return cp.ObjectiveValue(), evaluate_solver_input(board, mock_config).request_satisfaction_score

    assert points(rows) == points(rows[::-1])
