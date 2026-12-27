"""Pre-Check says "Optimize will stop" for exactly the areas the solver cannot place, so each case here asks both:
the check, and the solver itself on the same campers and cabins (#2942)."""

from collections.abc import Generator
from typing import Any
from unittest.mock import MagicMock

import pytest

from bunking.config import ConfigLoader
from bunking.direct_solver import DirectBunkingSolver
from bunking.models_v2 import DirectBunk, DirectPerson
from bunking.solver.feasibility import areas_over_cabin_limit
from bunking.solver.planned_cabins import planned_cabins_warning
from tests.unit.bunking.solver.conftest import build_direct_solver_input, create_bunk, create_person

MAIN, AG_ONE, AG_TWO = 1000001, 1000002, 1000003
AG = {AG_ONE, AG_TWO}


@pytest.fixture
def config() -> Generator[Any]:
    cfg = MagicMock()
    cfg.get_constraint.side_effect = lambda _type, _param, default=None: default if default is not None else 0
    cfg.get_int.side_effect = lambda _key, default=None: default if default is not None else 0
    cfg.get_float.side_effect = lambda _key, default=None: default if default is not None else 0.0
    cfg.get_str.side_effect = lambda _key, default=None: default or ""
    cfg.get_bool.side_effect = lambda _key, default=None: default if default is not None else False
    cfg.get_soft_constraint_weight.side_effect = lambda _name: 0
    with ConfigLoader.use(cfg):
        yield cfg


def _campers(*groups: tuple[int, str, int]) -> list[DirectPerson]:
    """(how many, sex, session) each, all in one grade so only room can stop the solver."""
    rows = [(sex, session) for count, sex, session in groups for _ in range(count)]
    return [
        create_person(cm_id=i, first_name="Shiloh", last_name="Achterberg", gender=sex, grade=5, session_cm_id=session)
        for i, (sex, session) in enumerate(rows, start=1)
    ]


def _cabin(cm_id: int, gender: str, session: int = MAIN) -> DirectBunk:
    return create_bunk(cm_id=cm_id, name=f"Cabin {cm_id}", gender=gender, capacity=12, session_cm_id=session)


GIRLS, BOYS, SHARED = _cabin(1, "F"), _cabin(2, "M"), _cabin(3, "Mixed", AG_ONE)

CASES = {
    "one over the beds is absorbed": (_campers((13, "F", MAIN), (12, "M", MAIN)), [GIRLS, BOYS], {}, set()),
    "one over the limit": (_campers((14, "F", MAIN), (12, "M", MAIN)), [GIRLS, BOYS], {}, {"girls"}),
    "boys' room is no help to girls": (_campers((14, "F", MAIN), (8, "M", MAIN)), [GIRLS, BOYS], {}, {"girls"}),
    "all-gender campers count together": (
        _campers((12, "F", MAIN), (7, "F", AG_ONE), (7, "M", AG_ONE)),
        [GIRLS, SHARED],
        {},
        {"ag"},
    ),
    "each all-gender session has its own cabins": (
        _campers((14, "F", AG_ONE), (8, "F", AG_TWO)),
        [SHARED, _cabin(4, "Mixed", AG_TWO)],
        {},
        {"ag"},
    ),
    # The solver gives the cabin its seats once per session, so this does not stop it.
    "a cabin planned under two all-gender sessions": (
        _campers((8, "F", AG_ONE), (8, "F", AG_TWO)),
        [SHARED, _cabin(3, "Mixed", AG_TWO)],
        {},
        set(),
    ),
    "a locked cabin keeps the 14 staff put there": (
        _campers((27, "F", MAIN), (8, "M", MAIN)),
        [GIRLS, _cabin(5, "F"), BOYS],
        {1: list(range(1, 15))},
        set(),
    ),
    "a locked cabin with room lends none": (
        _campers((25, "F", MAIN), (8, "M", MAIN)),
        [GIRLS, _cabin(5, "F"), BOYS],
        {1: list(range(1, 9))},
        {"girls"},
    ),
    # The beds add up in the next three, and still the solver stops (owner, 2026-12-26).
    "24 beds for 24, but the locked cabin holds 8": (
        _campers((24, "F", MAIN)),
        [GIRLS, _cabin(5, "F")],
        {1: list(range(1, 9))},
        {"girls"},
    ),
    "24 beds for 23, but the locked cabin holds 5": (
        _campers((23, "F", MAIN), (8, "M", MAIN)),
        [GIRLS, _cabin(5, "F"), BOYS],
        {1: list(range(1, 6))},
        {"girls"},
    ),
    "a girl left over and only the boys' cabin open": (
        _campers((13, "F", MAIN), (8, "M", MAIN)),
        [GIRLS, _cabin(5, "F"), BOYS],
        {1: list(range(1, 13)), 5: []},
        {"girls"},
    ),
    "the locked cabin leaves 13 for the other": (
        _campers((24, "F", MAIN), (8, "M", MAIN)),
        [GIRLS, _cabin(5, "F"), BOYS],
        {1: list(range(1, 12))},
        set(),
    ),
    # With one cabin left to fill the solver ignores which session it is in.
    "the only cabin takes every session": (_campers((5, "F", MAIN), (5, "F", AG_ONE)), [SHARED], {}, set()),
    "the only cabin has one set of seats for everyone": (
        _campers((10, "F", MAIN), (10, "F", AG_ONE)),
        [SHARED],
        {},
        {"girls", "ag"},
    ),
    "all-gender boys can't go in the only cabin, a girls' one": (
        _campers((12, "F", MAIN), (3, "M", AG_ONE)),
        [GIRLS],
        {},
        {"ag"},
    ),
}


@pytest.mark.parametrize(("campers", "cabins", "locked", "stopped"), CASES.values(), ids=CASES.keys())
def test_names_the_areas_the_solver_cannot_place(
    config: Any, campers: list[DirectPerson], cabins: list[DirectBunk], locked: dict[int, list[int]], stopped: set[str]
) -> None:
    solver_input = build_direct_solver_input(persons=campers, bunks=cabins)
    solver_input.locked_bunks = locked

    assert areas_over_cabin_limit(solver_input, AG) == stopped
    assert ("Optimize will stop" in (planned_cabins_warning(solver_input, AG) or "")) == bool(stopped)

    result = DirectBunkingSolver(solver_input, config).solve(time_limit_seconds=30)
    assert result is not None
    assert bool(result.infeasibility_diagnosis) == bool(stopped), result.infeasibility_diagnosis
    assert len(result.assignments) == (0 if stopped else len(campers))
