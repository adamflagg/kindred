"""The age/grade flow objective sorts a gender's campers by grade, then age, to set each cabin's target grade."""

from typing import Any

from bunking.solver.constraints.age_grade_flow import add_age_grade_flow_objective

from ..conftest import build_solver_context, create_bunk, create_person


def test_a_camper_with_no_birthdate_sorts_beside_a_grade_mate_who_has_one():
    """No birthdate means no age, and an age cannot be compared with none."""
    ctx = build_solver_context(
        persons=[
            create_person(1001, "Tariq", "Castellanos", "M", 5, birthdate="2014-05-03"),
            create_person(1002, "Cedric", "Lomax", "M", 5, birthdate=""),
        ],
        bunks=[create_bunk(cm_id=2001, name="B-3", gender="M"), create_bunk(cm_id=2002, name="B-4", gender="M")],
    )
    terms: list[Any] = []

    add_age_grade_flow_objective(ctx, terms)

    assert len(terms) == 4  # both campers, both cabins: everyone is in the target grade
