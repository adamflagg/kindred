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
