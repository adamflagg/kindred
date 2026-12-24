"""A Family Camp weekend counts real people (owner, 2026-12-22, #3696): the children enrolled, the adults each family says
are coming, and the adults who signed up on their own. Never families times a family size."""

from __future__ import annotations

from datetime import date
from typing import Any

import pytest

from api.services.family_camp_people import SeasonFamilies, WeekendPeople, adults_given, families_of, weekend_people

FIRST_DAY = date(2027, 5, 28)
# Two children of one household, one of another, and the grown-ups who can sign up for themselves
VOSS_1, VOSS_2, LOMAX, VOSS_PARENT, QUESADA = 11, 12, 21, 13, 31
VOSS_HOME, LOMAX_HOME, QUESADA_HOME = 1, 2, 3
HOMES = {VOSS_1: VOSS_HOME, VOSS_2: VOSS_HOME, VOSS_PARENT: VOSS_HOME, LOMAX: LOMAX_HOME, QUESADA: QUESADA_HOME}
BORN = {
    VOSS_1: date(2018, 3, 1),
    VOSS_2: date(2016, 3, 1),
    LOMAX: date(2019, 3, 1),
    VOSS_PARENT: date(1985, 3, 1),
    QUESADA: date(1970, 3, 1),
}


def families(**kwargs: Any) -> SeasonFamilies:
    return SeasonFamilies(**{"household_of": HOMES, "born": BORN, "given": {}, "on_file": {}, **kwargs})


def count(enrolled: set[int], alone: set[int] = frozenset(), **kwargs: Any) -> WeekendPeople:  # type: ignore[assignment]
    ask = {k: kwargs.pop(k) for k in ("began", "already_in", "first_day") if k in kwargs}
    return weekend_people(enrolled, set(alone), families=families(**kwargs), **{"first_day": FIRST_DAY, **ask})


class TestTheAdultsAFamilyGives:
    @pytest.mark.parametrize(
        ("answer", "adults"),
        [
            ("2", 2),
            (" 3 ", 3),
            ("Two", 2),
            ("1-2", 1),
            ("2 adults, 3 kids", 2),
            ("2 (maybe 3)", 2),
            ("0", 0),
            ("", None),
            ("Not sure yet", None),
            ("Both of us, for Family Camp 5", None),  # the weekend's number
            ("Family Camp 5: 2 adults, FC 7: 1", 2),
            ("None from our family", None),  # not the "one" inside it
            ("quiana.voss12@example.com", None),  # an email typed in the wrong box
            ("4155550123", None),  # and a phone number
        ],
    )
    def test_the_number_in_a_typed_answer(self, answer: str, adults: int | None) -> None:
        assert adults_given(answer) == adults

    def test_siblings_share_their_familys_largest_answer(self) -> None:
        """A form filled in once per child often gives the number on the first one and 0 on the rest."""
        found = families_of(
            persons={p: (h, None) for p, h in HOMES.items()},
            answers={VOSS_1: "2", VOSS_2: "0", LOMAX: "0"},
            names={LOMAX_HOME: ["Cedric Lomax", "N/A", ""]},
            billed_infants=set(),
        )

        assert found.given == {VOSS_HOME: 2, LOMAX_HOME: 0}
        assert found.on_file == {LOMAX_HOME: 1}  # a placeholder and a blank are nobody


class TestAWeekendsPeople:
    def test_children_and_the_adults_each_family_gives(self) -> None:
        people = count({VOSS_1, VOSS_2, LOMAX}, given={VOSS_HOME: 2, LOMAX_HOME: 1})

        assert (people.children, people.adults, people.total) == (3, 3, 6)
        assert people.without_adults == 0

    def test_an_adult_who_signed_up_on_their_own_is_one_more(self) -> None:
        people = count({LOMAX}, {QUESADA}, given={LOMAX_HOME: 2, QUESADA_HOME: 5})

        assert (people.children, people.adults) == (1, 3)

    def test_a_family_that_gave_no_number_uses_its_adults_on_file(self) -> None:
        assert count({VOSS_1, VOSS_2}, on_file={VOSS_HOME: 2}).adults == 2

    def test_a_0_is_no_number_when_adults_are_on_file(self) -> None:
        assert count({LOMAX}, given={LOMAX_HOME: 0}, on_file={LOMAX_HOME: 2}).adults == 2

    def test_then_the_adults_who_began_a_sign_up_of_their_own(self) -> None:
        """The office sets these aside when the adult's family is coming; they still say who is coming."""
        people = count({VOSS_1}, began={VOSS_PARENT, QUESADA})

        assert (people.adults, people.without_adults) == (1, 0)

    def test_only_a_family_with_no_form_is_left_with_none_and_is_counted_as_such(self) -> None:
        people = count({VOSS_1, VOSS_2, LOMAX}, given={LOMAX_HOME: 0})

        assert (people.children, people.adults) == (3, 0)
        assert people.without_adults == 1  # the Lomaxes answered 0

    def test_a_parent_with_a_place_of_their_own_is_in_their_familys_number(self) -> None:
        """By Adult Reg, or enrolled on the weekend itself as adults were before it."""
        by_adult_reg = count({VOSS_1, VOSS_2}, {VOSS_PARENT}, given={VOSS_HOME: 2})
        on_the_weekend = count({VOSS_1, VOSS_2, VOSS_PARENT}, given={VOSS_HOME: 2})

        assert (by_adult_reg.children, by_adult_reg.adults) == (2, 2)
        assert by_adult_reg == on_the_weekend

    def test_and_counts_when_the_family_gave_a_smaller_number(self) -> None:
        assert count({VOSS_1, VOSS_PARENT}).adults == 1
        assert count({VOSS_1, VOSS_PARENT}).without_adults == 0

    def test_an_adult_on_the_weekend_itself_filled_in_its_form_so_their_familys_number_counts(self) -> None:
        """Unlike an Adult Reg, which asks for no number."""
        assert count({QUESADA}, given={QUESADA_HOME: 2}).adults == 2

    def test_an_18_year_old_a_family_enrolls_is_one_of_its_children(self) -> None:
        people = count({VOSS_1}, given={VOSS_HOME: 2}, born={VOSS_1: date(2009, 1, 1)})

        assert (people.children, people.adults) == (1, 2)

    def test_someone_with_no_household_is_a_family_of_their_own(self) -> None:
        assert count({VOSS_1, LOMAX}, household_of={}).without_adults == 2


class TestInfants:
    @pytest.mark.parametrize(
        ("born", "infants"),
        [(date(2025, 5, 29), 1), (date(2025, 5, 28), 0)],
        ids=["turns 2 the day after it starts", "turns 2 on its first day"],
    )
    def test_under_2_on_the_weekends_first_day(self, born: date, infants: int) -> None:
        people = count({VOSS_1}, born={VOSS_1: born}, given={VOSS_HOME: 2})

        assert (people.infants, people.children, people.total) == (infants, 1, 3)

    def test_with_no_birthdate_the_bill_decides(self) -> None:
        people = count({VOSS_1, LOMAX}, born={}, billed_infants={LOMAX})

        assert people.infants == 1

    def test_the_bill_never_overrules_a_birthdate(self) -> None:
        assert count({LOMAX}, billed_infants={LOMAX}).infants == 0


class TestWaiting:
    def test_the_adults_of_a_family_that_already_has_a_place_are_not_waiting(self) -> None:
        people = count({VOSS_2, LOMAX}, given={VOSS_HOME: 2, LOMAX_HOME: 1}, already_in={VOSS_HOME})

        assert (people.children, people.adults) == (2, 1)

    def test_one_who_waits_by_their_own_sign_up_is(self) -> None:
        assert count(set(), {QUESADA}, already_in={QUESADA_HOME}).adults == 1
