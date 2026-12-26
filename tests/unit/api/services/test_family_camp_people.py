"""A Family Camp weekend counts real people (owner, 2026-12-22, #3696): the children enrolled, the adults each family says
are coming, and the adults who signed up on their own. Never families times a family size."""

from __future__ import annotations

from datetime import date
from typing import Any, ClassVar

import pytest

from api.services.family_camp_people import (
    SeasonFamilies,
    WeekendPeople,
    adults_given,
    families_of,
    is_named,
    weekend_people,
)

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

    def test_a_familys_number_is_kept_by_the_child_whose_form_gives_it(self) -> None:
        found = families_of(
            persons={p: (h, None) for p, h in HOMES.items()},
            answers={VOSS_1: "2", VOSS_2: "0", LOMAX: "Not sure"},
            names={LOMAX_HOME: ["Cedric Lomax", "N/A", ""]},
            billed_infants=set(),
        )

        assert found.given == {VOSS_HOME: {VOSS_1: 2, VOSS_2: 0}}
        assert found.on_file == {LOMAX_HOME: ["Cedric Lomax"]}  # a placeholder and a blank are nobody


class TestWhenSiblingsFormsDiffer:
    """Owner, 2026-12-26: only the forms of children who are on that weekend, never a 0, and when those still differ, the
    adults named on the family's list."""

    ONE_NAMED: ClassVar = {VOSS_HOME: ["Quiana Voss"]}

    def test_the_form_of_a_child_who_is_not_on_the_weekend_says_nothing(self) -> None:
        forms = {VOSS_HOME: {VOSS_1: 2, VOSS_2: 4}}

        assert count({VOSS_1}, given=forms, on_file=self.ONE_NAMED).adults == 2
        assert count({VOSS_2}, given=forms, on_file=self.ONE_NAMED).adults == 4

    def test_a_0_on_the_rest_is_no_difference(self) -> None:
        """A form filled in once per child often gives the number on the first one and 0 on the rest."""
        assert count({VOSS_1, VOSS_2}, given={VOSS_HOME: {VOSS_1: 0, VOSS_2: 2}}, on_file=self.ONE_NAMED).adults == 2

    def test_when_they_still_differ_the_familys_named_adults_count(self) -> None:
        three = {VOSS_HOME: ["Quiana Voss", "Orson Voss", "Greta Nakagawa"]}

        assert count({VOSS_1, VOSS_2}, given={VOSS_HOME: {VOSS_1: 1, VOSS_2: 2}}, on_file=three).adults == 3
        assert count({VOSS_1, VOSS_2}, given={VOSS_HOME: {VOSS_1: 1, VOSS_2: 4}}, on_file=three).adults == 3

    def test_a_child_whose_own_form_gives_none_uses_the_familys_named_adults(self) -> None:
        forms = {VOSS_HOME: {VOSS_2: 4}}

        assert count({VOSS_1}, given=forms, on_file=self.ONE_NAMED).adults == 1
        assert count({VOSS_1}, given=forms).without_adults == 1  # a page says so

    def test_and_with_nobody_named_the_larger_number_does(self) -> None:
        assert count({VOSS_1, VOSS_2}, given={VOSS_HOME: {VOSS_1: 1, VOSS_2: 2}}).adults == 2


class TestIsNamed:
    @pytest.mark.parametrize(
        "text",
        [
            "Bianca Quesada",
            "bianca  QUESADA (grandma), Greta Nakagawa",
            "Greta Nakagawa and Bianca Quesada - close friends",
            "Bianca and Tariq Quesada",
            "Bianca & Tariq Quesada",
            "Bianca, Tariq, and Cedric Quesada",
            "Bianca (aunt) and Tariq Quesada",
            "My mother Bianca Quesada",
            "Greta Nakagawa\nBianca Quesada",
            "Biánca Quesada",
            "Bianca Marie Quesada",
            "Bianca M. Quesada (grandma)",
            "Bianca,Tariq Quesada",
            "Bianca\nTariq Quesada",
        ],
    )
    def test_an_answer_that_names_her(self, text: str) -> None:
        assert is_named([("Bianca", "Quesada")], text)

    @pytest.mark.parametrize(
        "text",
        [
            "",
            "Bianca",
            "Tariq Quesada",
            "Bianca Lomax and Tariq Quesada",  # her first name and another person's last
            "Bianca Lomax, Tariq Quesada",
            "Bianca Lomax\nTariq Quesada",
            "Bianca Quesadas",
            "Quesada",
        ],
    )
    def test_an_answer_that_does_not(self, text: str) -> None:
        assert not is_named([("Bianca", "Quesada")], text)

    def test_by_the_name_she_goes_by(self) -> None:
        assert is_named([("Bianca", "Quesada"), ("Bibi", "Quesada")], "Bibi Quesada")

    def test_a_hyphen_or_a_space_in_a_last_name_is_the_same(self) -> None:
        assert is_named([("Bianca", "Quesada-Voss")], "Bianca Quesada Voss")

    def test_someone_with_half_a_name_on_file_is_never_matched(self) -> None:
        assert not is_named([("Bianca", ""), ("", "Quesada")], "Bianca Quesada")


class TestAnAdultAFamilyNamesWhoSignedUpOnTheirOwn:
    """Owner, 2026-12-26: they count once. They have a household of their own, so only the family's form ties them to it."""

    PARENTS: ClassVar = {LOMAX_HOME: ["Cedric Lomax", "Greta Lomax"]}
    CALLED: ClassVar = {QUESADA: [("Bianca", "Quesada")]}

    def named(self, given: int, more: str = "Bianca Quesada", alone: set[int] | None = None, **kwargs: Any) -> int:
        asked = {"on_file": self.PARENTS, "called": self.CALLED, **kwargs}
        signed_up = {QUESADA} if alone is None else alone
        return count({LOMAX}, signed_up, given={LOMAX_HOME: {LOMAX: given}}, more={LOMAX: more}, **asked).adults

    def test_is_not_one_more(self) -> None:
        assert self.named(3) == 3

    def test_unless_the_family_does_not_name_them(self) -> None:
        assert self.named(3, more="Tariq Birdsong") == 4

    def test_and_still_counts_with_the_family_until_they_sign_up(self) -> None:
        assert self.named(3, alone=set()) == 3

    def test_nor_when_the_familys_list_names_them(self) -> None:
        """Staff type the family's adults, the extra ones too."""
        everyone = {LOMAX_HOME: ["Cedric Lomax", "Greta Lomax", "Bianca Quesada"]}

        assert self.named(3, more="", on_file=everyone) == 3
        assert self.named(0, more="", on_file=everyone) == 3

    def test_a_number_that_left_them_out_already_loses_nobody(self) -> None:
        """2 parents, and a grandmother they name but did not count: 3 people."""
        assert self.named(2) == 3

    def test_nor_do_named_adults_that_were_counted_without_them(self) -> None:
        """No number, so the family's two adults on file count."""
        assert self.named(0) == 3

    def test_a_family_whose_named_adults_all_signed_up_keeps_the_ones_nobody_names(self) -> None:
        two = {QUESADA: [("Bianca", "Quesada")], 32: [("Tariq", "Quesada")]}
        file = {LOMAX_HOME: ["Bianca Quesada", "Tariq Quesada"]}

        assert self.named(3, more="", on_file=file, called=two, alone={QUESADA, 32}) == 3

    def test_a_first_name_on_one_form_never_takes_the_last_name_on_another(self) -> None:
        people = count(
            {VOSS_1, VOSS_2},
            {QUESADA},
            given={VOSS_HOME: {VOSS_1: 3, VOSS_2: 3}},
            more={VOSS_1: "Bianca", VOSS_2: "Tariq Quesada"},
            called=self.CALLED,
        )

        assert people.adults == 4

    def test_only_a_form_of_a_child_on_the_weekend_names_anyone(self) -> None:
        people = count(
            {VOSS_1},
            {QUESADA},
            given={VOSS_HOME: {VOSS_1: 3, VOSS_2: 3}},
            more={VOSS_2: "Bianca Quesada"},
            called=self.CALLED,
        )

        assert people.adults == 4

    def test_a_family_with_no_number_or_list_keeps_the_adults_who_began_a_sign_up(self) -> None:
        people = count(
            {VOSS_1}, {QUESADA}, began={VOSS_PARENT, QUESADA}, more={VOSS_1: "Bianca Quesada"}, called=self.CALLED
        )

        assert people.adults == 2


class TestAWeekendsPeople:
    def test_children_and_the_adults_each_family_gives(self) -> None:
        people = count({VOSS_1, VOSS_2, LOMAX}, given={VOSS_HOME: {VOSS_1: 2}, LOMAX_HOME: {LOMAX: 1}})

        assert (people.children, people.adults, people.total) == (3, 3, 6)
        assert people.without_adults == 0

    def test_an_adult_who_signed_up_on_their_own_is_one_more(self) -> None:
        people = count({LOMAX}, {QUESADA}, given={LOMAX_HOME: {LOMAX: 2}, QUESADA_HOME: {QUESADA: 5}})

        assert (people.children, people.adults) == (1, 3)

    def test_a_family_that_gave_no_number_uses_its_adults_on_file(self) -> None:
        assert count({VOSS_1, VOSS_2}, on_file={VOSS_HOME: ["Quiana Voss", "Orson Voss"]}).adults == 2

    def test_a_0_is_no_number_when_adults_are_on_file(self) -> None:
        assert (
            count({LOMAX}, given={LOMAX_HOME: {LOMAX: 0}}, on_file={LOMAX_HOME: ["Cedric Lomax", "Greta Lomax"]}).adults
            == 2
        )

    def test_then_the_adults_who_began_a_sign_up_of_their_own(self) -> None:
        """The office sets these aside when the adult's family is coming; they still say who is coming."""
        people = count({VOSS_1}, began={VOSS_PARENT, QUESADA})

        assert (people.adults, people.without_adults) == (1, 0)

    def test_only_a_family_with_no_form_is_left_with_none_and_is_counted_as_such(self) -> None:
        people = count({VOSS_1, VOSS_2, LOMAX}, given={LOMAX_HOME: {LOMAX: 0}})

        assert (people.children, people.adults) == (3, 0)
        assert people.without_adults == 1  # the Lomaxes answered 0

    def test_a_parent_with_a_place_of_their_own_is_in_their_familys_number(self) -> None:
        """By Adult Reg, or enrolled on the weekend itself as adults were before it."""
        by_adult_reg = count({VOSS_1, VOSS_2}, {VOSS_PARENT}, given={VOSS_HOME: {VOSS_1: 2}})
        on_the_weekend = count({VOSS_1, VOSS_2, VOSS_PARENT}, given={VOSS_HOME: {VOSS_1: 2}})

        assert (by_adult_reg.children, by_adult_reg.adults) == (2, 2)
        assert by_adult_reg == on_the_weekend

    def test_and_counts_when_the_family_gave_a_smaller_number(self) -> None:
        assert count({VOSS_1, VOSS_PARENT}).adults == 1
        assert count({VOSS_1, VOSS_PARENT}).without_adults == 0

    def test_an_adult_on_the_weekend_itself_filled_in_its_form_so_their_familys_number_counts(self) -> None:
        """Unlike an Adult Reg, which asks for no number."""
        assert count({QUESADA}, given={QUESADA_HOME: {QUESADA: 2}}).adults == 2

    def test_an_18_year_old_a_family_enrolls_is_one_of_its_children(self) -> None:
        people = count({VOSS_1}, given={VOSS_HOME: {VOSS_1: 2}}, born={VOSS_1: date(2009, 1, 1)})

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
        people = count({VOSS_1}, born={VOSS_1: born}, given={VOSS_HOME: {VOSS_1: 2}})

        assert (people.infants, people.children, people.total) == (infants, 1, 3)

    def test_with_no_birthdate_the_bill_decides(self) -> None:
        people = count({VOSS_1, LOMAX}, born={}, billed_infants={LOMAX})

        assert people.infants == 1

    def test_the_bill_never_overrules_a_birthdate(self) -> None:
        assert count({LOMAX}, billed_infants={LOMAX}).infants == 0


class TestWaiting:
    def test_the_adults_of_a_family_that_already_has_a_place_are_not_waiting(self) -> None:
        people = count({VOSS_2, LOMAX}, given={VOSS_HOME: {VOSS_1: 2}, LOMAX_HOME: {LOMAX: 1}}, already_in={VOSS_HOME})

        assert (people.children, people.adults) == (2, 1)

    def test_one_who_waits_by_their_own_sign_up_is(self) -> None:
        assert count(set(), {QUESADA}, already_in={QUESADA_HOME}).adults == 1
