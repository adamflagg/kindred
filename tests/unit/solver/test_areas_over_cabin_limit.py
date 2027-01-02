"""Pre-Check says "Optimize will stop" for exactly the areas the solver cannot place, so each case here asks all three:
the rule, the sentence, and the solver itself on the same campers and cabins (#2942)."""

from collections.abc import Generator, Iterable
from typing import Any
from unittest.mock import MagicMock

import pytest

from bunking.config import ConfigLoader
from bunking.direct_solver import DirectBunkingSolver
from bunking.models_v2 import DirectBunk, DirectPerson, DirectSolverInput
from bunking.solver.feasibility import cabin_stops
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


def _by_grade(sex: str, *groups: tuple[int, int, int], start: int = 1) -> list[DirectPerson]:
    """(how many, grade, year of birth) each, numbered from ``start``."""
    rows = [(grade, born) for count, grade, born in groups for _ in range(count)]
    names = ("Bianca", "Shiloh", "Greta", "Pilar", "Quiana")
    return [
        create_person(
            cm_id=i,
            first_name=names[(i - start) % len(names)],
            last_name=f"Achterberg {i}",
            gender=sex,
            grade=grade,
            session_cm_id=MAIN,
            birthdate=f"{born}-01-15",
        )
        for i, (grade, born) in enumerate(rows, start=start)
    ]


def _cabin(cm_id: int, gender: str, session: int = MAIN) -> DirectBunk:
    # The solver tells an all-gender cabin by its name, and asks no minimum of it.
    name = f"{'AG' if gender == 'Mixed' else 'Cabin'} {cm_id}"
    return create_bunk(cm_id=cm_id, name=name, gender=gender, capacity=12, session_cm_id=session)


def _campers_from(start: int, *groups: tuple[int, str, int]) -> list[DirectPerson]:
    return [p.model_copy(update={"campminder_person_id": start + i}) for i, p in enumerate(_campers(*groups))]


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
    # At least 8 in each girls' or boys' cabin it uses, and a cabin may stay empty.
    "14 girls: too many for one cabin, too few for two": (
        _campers((14, "F", MAIN)),
        [GIRLS, _cabin(5, "F")],
        {},
        {"girls"},
    ),
    "15 boys are too few for two as well": (
        _campers((15, "M", MAIN), (8, "F", MAIN)),
        [BOYS, _cabin(6, "M"), GIRLS],
        {},
        {"boys"},
    ),
    "16 girls fill two cabins": (_campers((16, "F", MAIN)), [GIRLS, _cabin(5, "F")], {}, set()),
    "13 girls take one cabin and leave the other empty": (
        _campers((13, "F", MAIN)),
        [GIRLS, _cabin(5, "F")],
        {},
        set(),
    ),
    "3 girls left for the open cabin": (
        _campers((15, "F", MAIN), (8, "M", MAIN)),
        [GIRLS, _cabin(5, "F"), BOYS],
        {1: list(range(1, 13))},
        {"girls"},
    ),
    "1 boy left for the open cabin": (
        _campers((13, "M", MAIN), (8, "F", MAIN)),
        [BOYS, _cabin(6, "M"), GIRLS],
        {2: list(range(1, 13))},
        {"boys"},
    ),
    "14 girls left for two open cabins": (
        _campers((26, "F", MAIN)),
        [GIRLS, _cabin(5, "F"), _cabin(9, "F")],
        {1: list(range(1, 13))},
        {"girls"},
    ),
    "7 girls enrolled": (_campers((7, "F", MAIN), (8, "M", MAIN)), [GIRLS, BOYS], {}, {"girls"}),
    "8 girls enrolled": (_campers((8, "F", MAIN), (8, "M", MAIN)), [GIRLS, BOYS], {}, set()),
    "3 left, and it is the only open cabin of all": (
        _campers((15, "F", MAIN)),
        [GIRLS, _cabin(5, "F")],
        {1: list(range(1, 13))},
        set(),
    ),
    # A camper with no sex recorded can go in any cabin, and a cabin with none takes anyone, so neither area has to
    # reach 8 by itself.
    "a camper with no sex recorded makes 8 with the girls": (
        _campers((7, "F", MAIN), (1, "", MAIN), (8, "M", MAIN)),
        [GIRLS, BOYS],
        {},
        set(),
    ),
    "girls and boys make 8 together in a cabin with no sex set": (
        _campers((5, "F", MAIN), (5, "M", MAIN)),
        [_cabin(1, ""), _cabin(5, "")],
        {},
        set(),
    ),
    "all-gender cabins have no minimum": (
        _campers((8, "F", MAIN), (3, "F", AG_ONE)),
        [GIRLS, SHARED],
        {},
        set(),
    ),
    "every cabin is locked and some have none": (
        _campers((20, "F", MAIN)),
        [GIRLS, _cabin(5, "F")],
        {1: list(range(1, 9)), 5: list(range(9, 17))},
        {"girls"},
    ),
    "no girls' cabin planned": (_campers((8, "F", MAIN), (8, "M", MAIN)), [BOYS, _cabin(6, "M")], {}, {"girls"}),
    "one all-gender group's cabin is locked": (
        _campers((10, "F", AG_ONE), (8, "F", AG_TWO)),
        [SHARED, _cabin(4, "Mixed", AG_TWO), _cabin(7, "Mixed", AG_TWO)],
        {3: list(range(1, 9))},
        {"ag"},
    ),
    "every all-gender cabin is locked": (
        _campers((10, "F", AG_ONE), (8, "F", MAIN), (8, "M", MAIN)),
        [SHARED, GIRLS, BOYS],
        {3: list(range(1, 9))},
        {"ag"},
    ),
    "one all-gender group has 15 left for its open cabin": (
        _campers((20, "F", AG_ONE), (8, "F", AG_TWO)),
        [SHARED, _cabin(8, "Mixed", AG_ONE), _cabin(4, "Mixed", AG_TWO)],
        {3: list(range(1, 6))},
        {"ag"},
    ),
    "every girls' cabin locked, and only an all-gender one open": (
        _campers((18, "F", MAIN), (10, "F", AG_ONE)),
        [GIRLS, SHARED],
        {1: list(range(1, 9))},
        {"girls", "ag"},
    ),
    "one all-gender group has no cabin planned": (
        _campers((8, "F", AG_ONE), (4, "M", AG_TWO)),
        [SHARED, _cabin(8, "Mixed", AG_ONE)],
        {},
        {"ag"},
    ),
    "girls and boys share the only cabin": (
        _campers((8, "F", MAIN), (8, "M", MAIN)),
        [create_bunk(cm_id=1, name="Cabin 1", gender=None, capacity=12, session_cm_id=MAIN)],
        {},
        {"girls", "boys"},
    ),
    # A cabin takes at most two grades, one right after the other, whichever cabins are open.
    "a 7th grader left, and the open cabin has 4th and 5th graders": (
        _by_grade("F", (1, 7, 2013), (6, 4, 2016), (5, 5, 2015), (12, 7, 2013))
        + _by_grade("M", (8, 5, 2015), start=50),
        [_cabin(1, "F"), _cabin(5, "F"), BOYS],
        {5: list(range(13, 25))},
        {"girls"},
    ),
    "a 6th grader left, and the open cabin has 5th graders": (
        _by_grade("F", (1, 6, 2014), (11, 5, 2015), (12, 7, 2013)) + _by_grade("M", (8, 5, 2015), start=50),
        [_cabin(1, "F"), _cabin(5, "F"), BOYS],
        {5: list(range(13, 25))},
        set(),
    ),
    "with one cabin left to fill the grades do not matter": (
        _by_grade("F", (1, 7, 2013), (6, 4, 2016), (5, 5, 2015), (12, 7, 2013)),
        [_cabin(1, "F"), _cabin(5, "F")],
        {5: list(range(13, 25))},
        set(),
    ),
    "all-gender cabins mix grades": (
        [
            p.model_copy(update={"session_cm_id": AG_ONE})
            for p in _by_grade("F", (1, 9, 2011), (6, 4, 2016), (5, 6, 2014))
        ]
        + _campers_from(50, (8, "F", MAIN)),
        [SHARED, GIRLS],
        {},
        set(),
    ),
    "a cabin with no sex set takes any grade": (
        _by_grade("F", (3, 9, 2011), (9, 4, 2016), (5, 6, 2014)),
        [_cabin(1, ""), _cabin(5, "")],
        {},
        set(),
    ),
    # Ages stop it only where the grades leave no way round: of four cabins the lowest and the highest may mix ages.
    "three girls two years off their grades, and two cabins that may take them": (
        _by_grade(
            "F",
            *[(1, 3, 2020), (1, 5, 2018), (1, 7, 2016)],
            *[(4, 3, 2017), (5, 4, 2016), (4, 5, 2015), (5, 6, 2014)],
            *[(4, 7, 2013), (5, 8, 2012), (5, 9, 2011), (5, 10, 2010)],
        ),
        [_cabin(i, "F") for i in range(11, 15)],
        {},
        {"girls"},
    ),
    "two girls two years off their grades": (
        _by_grade(
            "F",
            *[(1, 3, 2020), (1, 5, 2018), (1, 7, 2013)],
            *[(4, 3, 2017), (5, 4, 2016), (4, 5, 2015), (5, 6, 2014)],
            *[(4, 7, 2013), (5, 8, 2012), (5, 9, 2011), (5, 10, 2010)],
        ),
        [_cabin(i, "F") for i in range(11, 15)],
        {},
        set(),
    ),
    "girls and boys fit the only cabin, with no sex set": (
        _campers((6, "F", MAIN), (6, "M", MAIN)),
        [_cabin(1, "")],
        {},
        set(),
    ),
    "girls and boys stop for different reasons": (
        _campers((14, "F", MAIN), (27, "M", MAIN)),
        [GIRLS, _cabin(5, "F"), BOYS, _cabin(6, "M")],
        {},
        {"girls", "boys"},
    ),
}

STOP = "Optimize will stop: "
SAYS = {
    "24 beds for 24, but the locked cabin holds 8": "the girls don't fit even with 13 in every unlocked cabin.",
    "a girl left over and only the boys' cabin open": "every girls' cabin is locked and some girls have no cabin.",
    "every cabin is locked and some have none": "every girls' cabin is locked and some girls have no cabin.",
    "every all-gender cabin is locked": "every all-gender cabin is locked and some all-gender campers have no cabin.",
    "every girls' cabin locked, and only an all-gender one open": (
        "every girls' cabin is locked and some girls have no cabin."
    ),
    "all-gender boys can't go in the only cabin, a girls' one": "no all-gender cabin is planned.",
    "one all-gender group has no cabin planned": "no cabin is planned for one all-gender group.",
    "girls and boys share the only cabin": "the boys and girls don't fit even with 13 in every cabin.",
    "no girls' cabin planned": "no girls' cabin is planned.",
    "each all-gender session has its own cabins": (
        "one all-gender group has more campers than its cabins hold, even with 13 in each."
    ),
    "one all-gender group has 15 left for its open cabin": (
        "one all-gender group has more campers left than its unlocked cabins hold, even with 13 in each."
    ),
    "one all-gender group's cabin is locked": (
        "every cabin of one all-gender group is locked and some of its campers have no cabin."
    ),
    "14 girls: too many for one cabin, too few for two": (
        "14 girls are too many for one cabin and too few for two (8 to 13 in each), "
        "so place 6 of them yourself and lock their cabin."
    ),
    "15 boys are too few for two as well": (
        "15 boys are too many for one cabin and too few for two (8 to 13 in each), "
        "so place 7 of them yourself and lock their cabin."
    ),
    "3 girls left for the open cabin": (
        "only 3 girls are left and a cabin needs at least 8, so place them yourself and lock their cabin."
    ),
    "1 boy left for the open cabin": (
        "only 1 boy is left and a cabin needs at least 8, so place them yourself and lock their cabin."
    ),
    "14 girls left for two open cabins": (
        "14 girls are left, too many for one cabin and too few for two (8 to 13 in each), "
        "so place 6 of them yourself and lock their cabin."
    ),
    "7 girls enrolled": (
        "there are only 7 girls and a cabin needs at least 8, so place them yourself and lock their cabin."
    ),
    "a 7th grader left, and the open cabin has 4th and 5th graders": (
        "the girls' grades don't fit the unlocked cabins (at most 2 grades in a cabin, one right after the other), "
        "but they would without Bianca Achterberg 1."
    ),
    "girls and boys stop for different reasons": (
        "the boys don't fit even with 13 in every cabin; "
        "14 girls are too many for one cabin and too few for two (8 to 13 in each), "
        "so place 6 of them yourself and lock their cabin."
    ),
}


def _said(solver_input: DirectSolverInput) -> str:
    warning = planned_cabins_warning(solver_input, AG)
    return warning.words if warning else ""


@pytest.mark.parametrize("case", SAYS)
def test_the_sentence_gives_the_reason(config: Any, case: str) -> None:
    campers, cabins, locked, _ = CASES[case]
    solver_input = build_direct_solver_input(persons=campers, bunks=cabins)
    solver_input.locked_bunks = locked

    said = _said(solver_input)
    assert said[said.find(STOP) :] == STOP + SAYS[case]


def test_the_sentence_names_one_of_the_three_whose_ages_do_not_fit(config: Any) -> None:
    campers, cabins, _, _ = CASES["three girls two years off their grades, and two cabins that may take them"]
    solver_input = build_direct_solver_input(persons=campers, bunks=cabins)

    said, _, who = _said(solver_input).rpartition(" without ")
    assert said == STOP + (
        "the girls' ages don't fit the cabins (at most 2 years apart in a cabin, except in the lowest and the highest), "
        "but they would"
    )
    assert who in {f"{camper.name}." for camper in campers[:3]}


@pytest.mark.parametrize(
    ("grades", "cabins", "ends"),
    [
        (
            [(8, 8, 2012), (3, 4, 2016)],
            [_cabin(1, "F")],
            "without Pilar Achterberg 9, Quiana Achterberg 10 and Bianca Achterberg 11.",
        ),
        ([(8, 2, 2018), (8, 5, 2015), (8, 8, 2012)], [_cabin(1, "F"), _cabin(5, "F")], "without 8 of them."),
        # Neither grade makes the 8 a cabin needs, so leaving campers out does not help.
        ([(7, 8, 2012), (6, 4, 2016)], [_cabin(1, "F")], "the girls' grades don't fit the cabins (at most 2 grades "),
        # Nor does it with a cabin more, though both would be empty without all 13.
        (
            [(7, 8, 2012), (6, 4, 2016)],
            [_cabin(1, "F"), _cabin(5, "F")],
            "the girls' grades don't fit the cabins (at most 2 grades ",
        ),
    ],
)
def test_who_does_not_fit_is_named_up_to_five(
    config: Any, grades: list[tuple[int, int, int]], cabins: list[DirectBunk], ends: str
) -> None:
    solver_input = build_direct_solver_input(
        persons=_by_grade("F", *grades) + _by_grade("M", (8, 5, 2015), start=50), bunks=[*cabins, BOYS]
    )
    said = _said(solver_input)
    assert ends in said
    assert ("but they would" in said) == ("without" in ends)


@pytest.mark.parametrize(
    ("grades", "how_many"),
    [
        # Without her the 23 are too few for all three cabins, so one may stay empty.
        ([(1, 9, 2011), (12, 4, 2016), (11, 5, 2015)], 1),
        # Without the 10th grader alone the 24 still have to fill all three, and 12 of a grade fill only one.
        ([(1, 10, 2010), (12, 4, 2016), (12, 7, 2013)], 2),
    ],
)
def test_without_the_campers_it_names_the_solver_places_the_rest(
    config: Any, grades: list[tuple[int, int, int]], how_many: int
) -> None:
    girls, cabins = _by_grade("F", *grades), [_cabin(1, "F"), _cabin(5, "F"), _cabin(6, "F")]
    named = cabin_stops(build_direct_solver_input(persons=girls, bunks=cabins), AG)["girls"].without
    assert len(named) == how_many

    rest = [girl for girl in girls if girl.name not in named]
    result = DirectBunkingSolver(build_direct_solver_input(persons=rest, bunks=cabins), config).solve(
        time_limit_seconds=30
    )
    assert result is not None
    assert len(result.assignments) == len(girls) - how_many, result.infeasibility_diagnosis


@pytest.mark.parametrize(
    ("case", "by_hand"),
    [
        ("14 girls: too many for one cabin, too few for two", {5: range(1, 7)}),
        ("15 boys are too few for two as well", {6: range(1, 8)}),
        ("3 girls left for the open cabin", {5: range(13, 16)}),
        ("7 girls enrolled", {1: range(1, 8)}),
        ("a 7th grader left, and the open cabin has 4th and 5th graders", {5: [1, *range(13, 25)]}),
    ],
)
def test_doing_what_the_sentence_says_lets_it_finish(config: Any, case: str, by_hand: dict[int, Iterable[int]]) -> None:
    campers, cabins, locked, _ = CASES[case]
    solver_input = build_direct_solver_input(persons=campers, bunks=cabins)
    solver_input.locked_bunks = {**locked, **{cabin: list(who) for cabin, who in by_hand.items()}}

    assert STOP not in _said(solver_input)
    result = DirectBunkingSolver(solver_input, config).solve(time_limit_seconds=30)
    assert result is not None
    assert len(result.assignments) == len(campers), result.infeasibility_diagnosis


@pytest.mark.parametrize("open_cabins", [0, 1, 2])
def test_nobody_left_to_place_keeps_the_locked_cabins(config: Any, open_cabins: int) -> None:
    solver_input = build_direct_solver_input(
        persons=_campers((9, "F", MAIN), (8, "M", MAIN)),
        bunks=[GIRLS, BOYS, *[_cabin(10 + i, "F") for i in range(open_cabins)]],
    )
    solver_input.locked_bunks = {1: list(range(1, 10)), 2: list(range(10, 18))}

    assert planned_cabins_warning(solver_input, AG) == (
        "Every camper is already in a locked cabin, so Optimize has nobody to place.",
        False,
    )
    result = DirectBunkingSolver(solver_input, config).solve(time_limit_seconds=30)
    assert result is not None
    assert result.infeasibility_diagnosis is None
    assert {(a.person_cm_id, a.bunk_cm_id) for a in result.assignments} == {
        (camper, 1 if camper < 10 else 2) for camper in range(1, 18)
    }
    assert result.stats["total_persons"] == 17


def test_a_session_without_campers_says_so(config: Any) -> None:
    result = DirectBunkingSolver(build_direct_solver_input(persons=[], bunks=[GIRLS, BOYS]), config).solve()
    assert result is not None
    assert result.assignments == []
    assert result.infeasibility_diagnosis == "This session has no campers to place."


@pytest.mark.parametrize(("campers", "cabins", "locked", "stopped"), CASES.values(), ids=CASES.keys())
def test_names_the_areas_the_solver_cannot_place(
    config: Any, campers: list[DirectPerson], cabins: list[DirectBunk], locked: dict[int, list[int]], stopped: set[str]
) -> None:
    solver_input = build_direct_solver_input(persons=campers, bunks=cabins)
    solver_input.locked_bunks = locked

    assert set(cabin_stops(solver_input, AG)) == stopped
    assert ("Optimize will stop" in _said(solver_input)) == bool(stopped)
    warning = planned_cabins_warning(solver_input, AG)
    assert bool(warning and warning.stops) == bool(stopped)

    result = DirectBunkingSolver(solver_input, config).solve(time_limit_seconds=30)
    assert result is not None
    assert bool(result.infeasibility_diagnosis) == bool(stopped), result.infeasibility_diagnosis
    assert len(result.assignments) == (0 if stopped else len(campers))
