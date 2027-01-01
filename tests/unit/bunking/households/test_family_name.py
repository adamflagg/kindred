"""kindred#3007: one family-name-from-children rule for weekend and Camperships.

Owner ruling 2026-12-17 (supersedes 2026-12-11's "every child enrolled that season"): the rule is the household's
children IN THE SESSION TOGETHER. Each surface hands the rule the children it shows -- a weekend party's children at
that weekend, a Camperships household's children on its aid requests, a journey's children at each shown year's
weekend -- and the rule orders them oldest first with a CampMinder-id tie-break and joins their distinct surnames.
These tests are the shared case table.
"""

from __future__ import annotations

from dataclasses import dataclass
from types import SimpleNamespace

import pytest

from bunking.households.family_name import (
    adult_surname,
    called_full_name,
    called_name,
    distinct_surnames,
    family_label,
    family_surnames,
    family_surnames_across_years,
    household_display_name,
)

JOHNSON = 2000001


@dataclass
class _Kid:
    person_cm_id: int
    last_name: str
    age: float | None


@dataclass
class _Adult:
    display_name: str
    last_name: str = ""
    age: float | None = None
    person_cm_id: int = 0


# --- the shared case table: which children name a household ---------------------------------------------------------


@pytest.mark.parametrize(
    ("case", "children", "expected"),
    [
        ("one child", [_Kid(1000001, "Johnson", 9)], ["Johnson"]),
        ("siblings sharing a surname", [_Kid(1000001, "Johnson", 9), _Kid(1000002, "Johnson", 12)], ["Johnson"]),
        (
            "siblings with different surnames, oldest first",
            [_Kid(1000001, "Johnson", 9), _Kid(1000002, "Garcia", 12)],
            ["Garcia", "Johnson"],
        ),
        (
            "same-age children order by CampMinder id, whatever order they arrive in",
            [_Kid(1000009, "Johnson", 10), _Kid(1000002, "Garcia", 10)],
            ["Garcia", "Johnson"],
        ),
        (
            "a child listed twice counts once",
            [_Kid(1000001, "Johnson", 9), _Kid(1000002, "Garcia", 7), _Kid(1000001, "Johnson", 9)],
            ["Johnson", "Garcia"],
        ),
        (
            "children with no CampMinder id are never merged into one",
            [_Kid(0, "Garcia", 9), _Kid(0, "Johnson", 7)],
            ["Garcia", "Johnson"],
        ),
        ("an unknown age sorts youngest", [_Kid(1000001, "Chen", None), _Kid(1000002, "Sam", 4)], ["Sam", "Chen"]),
        ("a blank surname names nobody", [_Kid(1000001, "  ", 12), _Kid(1000002, "Johnson", 9)], ["Johnson"]),
        ("no child: no surnames", [], []),
    ],
)
def test_the_childrens_surnames(case: str, children: list[_Kid], expected: list[str]) -> None:
    assert family_surnames(children) == expected, case


# --- no child at the weekend: the adults at the weekend name the household (owner 2026-12-17, "B") ----------------


def test_children_present_means_the_adults_are_ignored() -> None:
    """A mother with a different surname does not join a household that has children at the weekend."""
    kids = [_Kid(1000001, "Johnson", 9)]
    adults = [_Adult("Maria Garcia"), _Adult("Sam Johnson")]
    assert family_surnames(kids, adults) == ["Johnson"]


def test_no_children_the_adults_surnames_name_the_household() -> None:
    adults = [_Adult("Jordan Flagg"), _Adult("Casey Flagg")]
    assert family_surnames([], adults) == ["Flagg"]
    assert family_label(family_surnames([], adults), wrapper=True) == "The Flagg Family"


def test_no_children_and_two_surnames_reads_a_and_b() -> None:
    adults = [_Adult("Jordan Alvarez"), _Adult("Casey Brandt")]
    assert family_label(family_surnames([], adults), wrapper=True) == "The Alvarez & Brandt Family"


def test_neither_children_nor_adults_is_unnamed() -> None:
    assert family_surnames([], []) == []
    assert family_label(family_surnames([], []), wrapper=True) == ""


def test_children_with_no_surname_fall_through_to_the_adults() -> None:
    """Children that carry no surname name nobody, so the adults do (the rule asks for a NAME, not a head count)."""
    assert family_surnames([_Kid(1000001, " ", 9)], [_Adult("Jordan Flagg")]) == ["Flagg"]


def test_adults_go_oldest_first_then_by_campminder_id_then_in_slot_order() -> None:
    adults = [
        _Adult("Pat Young", age=30.0, person_cm_id=3000001),
        _Adult("Sam Elder", age=51.0, person_cm_id=3000009),
        _Adult("Lee Idless"),
        _Adult("Kit Samage", age=30.0, person_cm_id=3000000),
    ]
    assert family_surnames([], adults) == ["Elder", "Samage", "Young", "Idless"]


def test_unknown_adult_ages_keep_slot_order() -> None:
    assert family_surnames([], [_Adult("Ann Zhou"), _Adult("Bo Abbott")]) == ["Zhou", "Abbott"]


def test_an_adult_surname_is_the_structured_column_else_the_trailing_token() -> None:
    assert adult_surname(_Adult("Jordan Garcia Lopez", last_name="Garcia Lopez")) == "Garcia Lopez"
    assert adult_surname(_Adult("Jordan Flagg")) == "Flagg"
    # One word is a first name or a guess, never a surname.
    assert adult_surname(_Adult("Jordan")) == ""
    assert adult_surname(_Adult("")) == ""


@pytest.mark.parametrize(
    ("typed", "expected"),
    [
        ("Smith, Mary", ""),
        ("Pat Smith and Chris Lee", ""),
        ("Pat Smith & Chris Lee", ""),
        ("Mary Smith Jr.", "Smith"),
        ("Mary Smith (mom)", "Smith"),
        ("Mary (mom)", ""),
    ],
)
def test_a_typed_name_that_is_not_one_persons_name_names_nobody(typed: str, expected: str) -> None:
    assert adult_surname(_Adult(typed)) == expected


# --- the household journey: the union across the years it shows ---------------------------------------------------


def test_the_journey_joins_each_shown_years_children_in_the_order_given() -> None:
    """Each year's children oldest first, years in the order given (the journey lists newest first); a surname that
    repeats once per year prints once, in its first spelling."""
    by_year = [
        [_Kid(1000001, "Johnson", 9)],
        [_Kid(1000001, "johnson", 8), _Kid(1000002, "Garcia", 15)],
        [],
    ]
    assert family_surnames_across_years(by_year) == ["Johnson", "Garcia"]


def test_the_journey_names_a_year_with_no_children_from_that_years_adults() -> None:
    """One year with children, one adults-only year: each year is named on its own, then they join."""
    children_by_year = [[], [_Kid(1000001, "Johnson", 9)]]
    adults_by_year = [[_Adult("Jordan Flagg")], [_Adult("Maria Garcia")]]
    assert family_surnames_across_years(children_by_year, adults_by_year) == ["Flagg", "Johnson"]


def test_the_journey_with_no_children_has_no_surnames() -> None:
    assert family_surnames_across_years([[], []]) == []


# --- the label: ported from frontend householdIdentity.test.ts (kindred#2180) and the Camperships chip (O3) --------


@pytest.mark.parametrize(
    ("surnames", "short", "wrapped"),
    [
        (["Johnson"], "Johnson", "The Johnson Family"),
        (["Johnson", "Garcia"], "Johnson & Garcia", "The Johnson & Garcia Family"),
        # 3+ is real data: never "and 2 others".
        (["Johnson", "Garcia", "Nguyen"], "Johnson, Garcia & Nguyen", "The Johnson, Garcia & Nguyen Family"),
        (
            ["Johnson", "Garcia", "Nguyen", "Patel"],
            "Johnson, Garcia, Nguyen & Patel",
            "The Johnson, Garcia, Nguyen & Patel Family",
        ),
        # A hyphenated surname is ONE name, and so is one with a space.
        (["Garcia-Lopez", "Garcia-Lopez"], "Garcia-Lopez", "The Garcia-Lopez Family"),
        (["Martinez Garcia"], "Martinez Garcia", "The Martinez Garcia Family"),
        (["O’Brien"], "O’Brien", "The O’Brien Family"),
        # Case-insensitive, the first spelling kept: a cross-year union repeats a surname once per year.
        (["Johnson", "johnson"], "Johnson", "The Johnson Family"),
        (["Johnson", "Garcia", "JOHNSON"], "Johnson & Garcia", "The Johnson & Garcia Family"),
        (["Nguyen", "Patel", "Nguyen"], "Nguyen & Patel", "The Nguyen & Patel Family"),
        # Trimmed; blanks dropped.
        ([" Johnson "], "Johnson", "The Johnson Family"),
        (["Johnson", "   "], "Johnson", "The Johnson Family"),
        # No surname is no name: "The Family" names nobody. Callers fall back.
        ([], "", ""),
        (["  "], "", ""),
    ],
)
def test_family_label(surnames: list[str], short: str, wrapped: str) -> None:
    assert family_label(surnames, wrapper=False) == short
    assert family_label(surnames, wrapper=True) == wrapped


def test_distinct_surnames_keeps_arrival_order_and_the_first_spelling() -> None:
    assert distinct_surnames([" Nguyen", "patel", "NGUYEN", "", "Patel "]) == ["Nguyen", "patel"]


# --- the household's own display name: one mailing_title -> greeting -> "Household {cm_id}" chain -----------------


def test_household_display_name_prefers_the_mailing_title() -> None:
    household = SimpleNamespace(mailing_title=" The Johnson Family ", greeting="Dear Johnsons")
    assert household_display_name(household, JOHNSON) == "The Johnson Family"


def test_household_display_name_falls_back_to_the_greeting_then_the_id() -> None:
    assert household_display_name(SimpleNamespace(mailing_title="  ", greeting="The Chen Family"), JOHNSON) == (
        "The Chen Family"
    )
    assert household_display_name(SimpleNamespace(mailing_title=None, greeting=""), JOHNSON) == "Household 2000001"
    assert household_display_name(None, JOHNSON) == "Household 2000001"


@pytest.mark.parametrize(
    ("first", "nickname", "last", "called"),
    [
        ("Theodore", "Teddy", "Winterbourne", "Teddy"),
        ("Theodore", "Teddy Winterbourne", "Winterbourne", "Teddy"),
        ("Theodore", '"Teddy"', "Winterbourne", "Teddy"),
        ("Theodore", "theodore", "Winterbourne", "Theodore"),
        (" Theodore ", "  ", "Winterbourne", "Theodore"),
        ("Theodore", None, "Winterbourne", "Theodore"),
        # Only the last name: staff would not know to call him Rook (owner, 2026-12-28).
        ("Bruno", "Rook", "Rook", "Rook"),
        (None, None, None, ""),
    ],
)
def test_what_somebody_is_called_is_one_rule(
    first: str | None, nickname: str | None, last: str | None, called: str
) -> None:
    """The twin of `calledName` and `calledFullName` in the frontend's utils/nickname.ts."""
    assert called_name(first, nickname, last) == called
    assert called_full_name(first, nickname, last) == f"{called} {last or ''}".strip()
