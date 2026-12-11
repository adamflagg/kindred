"""kindred#3007: one family-name-from-children rule for weekend and Camperships (owner ruling 2026-12-11).

The rule: a household's family name is the surnames of ALL of its children enrolled that season (status_id = 2, any
program but the adult ones), oldest first with a CampMinder-id tie-break, deduplicated. The household journey takes the
union across the years it shows; every single-season surface takes that season only. These tests are the shared case
table: the weekend roster, the household journey and the Camperships household chip all read the rule from here.
"""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from bunking.households.family_name import (
    Enrollment,
    distinct_surnames,
    family_label,
    family_surnames_across_years,
    family_surnames_by_household,
    household_display_name,
)

JOHNSON = 2000001
GARCIA = 2000002
YEAR = 2026


def _enrolled(
    person: int,
    last: str,
    age: float,
    *,
    household: int = JOHNSON,
    session_type: str = "main",
    status_id: int = 2,
    year: int = YEAR,
) -> Enrollment:
    return Enrollment(
        household_cm_id=household,
        person_cm_id=person,
        last_name=last,
        age=age,
        session_type=session_type,
        status_id=status_id,
        year=year,
    )


# --- the shared case table: which children name a household in one season -----------------------------------------


@pytest.mark.parametrize(
    ("case", "enrollments", "expected"),
    [
        ("one child", [_enrolled(1000001, "Johnson", 9)], ["Johnson"]),
        (
            "siblings sharing a surname",
            [_enrolled(1000001, "Johnson", 9), _enrolled(1000002, "Johnson", 12)],
            ["Johnson"],
        ),
        (
            "siblings with different surnames, oldest first",
            [_enrolled(1000001, "Johnson", 9), _enrolled(1000002, "Garcia", 12)],
            ["Garcia", "Johnson"],
        ),
        (
            "a child not enrolled this season does not name the family",
            [_enrolled(1000001, "Johnson", 9), _enrolled(1000002, "Garcia", 12, status_id=4)],
            ["Johnson"],
        ),
        (
            "a child enrolled only last season does not name this season's family",
            [_enrolled(1000001, "Johnson", 9), _enrolled(1000002, "Garcia", 12, year=YEAR - 1)],
            ["Johnson"],
        ),
        (
            "every program counts: a summer sibling names the family-camp household too",
            [_enrolled(1000001, "Johnson", 9, session_type="family"), _enrolled(1000002, "Garcia", 12)],
            ["Garcia", "Johnson"],
        ),
        (
            "an adult program is not a child's enrollment",
            [
                _enrolled(1000001, "Johnson", 9),
                _enrolled(1000003, "Chen", 44, session_type="adult"),
                _enrolled(1000004, "Sam", 41, session_type="family_adult"),
            ],
            ["Johnson"],
        ),
        (
            "one child in two sessions counts once",
            [
                _enrolled(1000001, "Johnson", 9, session_type="family"),
                _enrolled(1000001, "Johnson", 9, session_type="main"),
                _enrolled(1000002, "Garcia", 7),
            ],
            ["Johnson", "Garcia"],
        ),
        (
            "same-age children order by CampMinder id, whatever order the rows arrive in",
            [_enrolled(1000009, "Johnson", 10), _enrolled(1000002, "Garcia", 10)],
            ["Garcia", "Johnson"],
        ),
        (
            "a blank surname names nobody",
            [_enrolled(1000001, "  ", 12), _enrolled(1000002, "Johnson", 9)],
            ["Johnson"],
        ),
        ("no enrolled child: no surnames", [_enrolled(1000001, "Johnson", 9, status_id=3)], []),
    ],
)
def test_a_households_season_surnames(case: str, enrollments: list[Enrollment], expected: list[str]) -> None:
    assert family_surnames_by_household(enrollments, YEAR).get(JOHNSON, []) == expected, case


def test_each_household_is_named_from_its_own_children_only() -> None:
    rows = [
        _enrolled(1000001, "Johnson", 9),
        _enrolled(1000002, "Garcia", 11, household=GARCIA),
        _enrolled(1000003, "Chen", 8, household=GARCIA),
    ]
    assert family_surnames_by_household(rows, YEAR) == {JOHNSON: ["Johnson"], GARCIA: ["Garcia", "Chen"]}


def test_a_row_with_no_household_names_nobody() -> None:
    assert family_surnames_by_household([_enrolled(1000001, "Johnson", 9, household=0)], YEAR) == {}


# --- the household journey: the union across the years it shows ---------------------------------------------------


def test_the_journey_takes_the_union_across_its_years_newest_first() -> None:
    """Each year's children oldest first, years in the order given (the journey lists newest first); a surname that
    repeats once per year prints once, in its first spelling."""
    rows = [
        _enrolled(1000001, "Johnson", 9, year=2026),
        _enrolled(1000001, "johnson", 8, year=2025),
        _enrolled(1000002, "Garcia", 15, year=2024),
        _enrolled(1000003, "Chen", 6, year=2026, status_id=4),
    ]
    assert family_surnames_across_years(rows, [2026, 2025, 2024]) == ["Johnson", "Garcia"]


def test_the_journey_reads_only_the_years_it_shows() -> None:
    rows = [_enrolled(1000001, "Johnson", 9, year=2026), _enrolled(1000002, "Garcia", 15, year=2019)]
    assert family_surnames_across_years(rows, [2026]) == ["Johnson"]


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
