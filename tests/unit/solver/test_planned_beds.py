"""Pre-Check counts the beds of a cabin that is for neither boys nor girls for both, as Optimize fills it with either."""

import pytest

from bunking.models_v2 import DirectBunk, DirectPerson
from bunking.solver.planned_cabins import beds_by_area, planned_cabins_warning
from tests.unit.bunking.solver.conftest import build_direct_solver_input, create_bunk, create_person

SESSION = 1000001


def _campers(boys: int, girls: int) -> list[DirectPerson]:
    return [
        create_person(cm_id=i, first_name="Shiloh", last_name="Achterberg", gender=sex, grade=8, session_cm_id=SESSION)
        for i, sex in enumerate("M" * boys + "F" * girls, start=1)
    ]


def _cabins(*genders: str | None) -> list[DirectBunk]:
    return [
        create_bunk(cm_id=i, name=f"Cabin {i}", gender=gender, capacity=12, session_cm_id=SESSION)
        for i, gender in enumerate(genders, start=1)
    ]


@pytest.mark.parametrize("nobodys", ["", None])
def test_a_cabin_with_no_sex_set_has_beds_for_both(nobodys: str | None) -> None:
    inp = build_direct_solver_input(persons=_campers(boys=10, girls=9), bunks=_cabins(nobodys, nobodys))

    beds = beds_by_area(inp, set())
    assert beds["boys"] == {"campers": 10, "beds": 24, "sufficient": True}
    assert beds["girls"] == {"campers": 9, "beds": 24, "sufficient": True}
    assert beds["ag"] == {"campers": 0, "beds": 0, "sufficient": True}
    assert planned_cabins_warning(inp, set()) is None


@pytest.mark.parametrize(
    ("boys", "girls", "cabins", "enough", "says"),
    [
        (20, 4, ["M", ""], (True, True), None),
        (16, 9, ["M", ""], (False, False), "Boys and girls together: 25 enrolled, 24 beds."),
        (26, 4, ["M", ""], (False, True), "Boys: 26 enrolled, 24 beds."),
        # The girls have beds of their own, so only the boys are short of the shared ones.
        (25, 10, ["M", "", "F"], (False, True), "Boys: 25 enrolled, 24 beds."),
        (22, 15, ["M", "", "F"], (False, False), "Boys and girls together: 37 enrolled, 36 beds."),
    ],
)
def test_beds_they_share_are_not_counted_twice(
    boys: int, girls: int, cabins: list[str], enough: tuple[bool, bool], says: str | None
) -> None:
    inp = build_direct_solver_input(persons=_campers(boys, girls), bunks=_cabins(*cabins))

    beds = beds_by_area(inp, set())
    assert (beds["boys"]["sufficient"], beds["girls"]["sufficient"]) == enough
    said = planned_cabins_warning(inp, set())
    assert (said.words if said else "").partition(" Optimize will stop")[0] == (
        f"The planned cabins can't hold everyone enrolled. {says}" if says else ""
    )
