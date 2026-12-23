"""The shared made-up people (`tests/fixtures/fictional_people.json`, see `tests/CLAUDE.md`) must stay easy to tell
apart: a board filled from the list never shows the same first name, surname or initials twice."""

from __future__ import annotations

import json
from collections import Counter
from collections.abc import Iterable
from pathlib import Path
from typing import Any

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
FIXTURE = REPO_ROOT / "tests" / "fixtures" / "fictional_people.json"
GEO_DATA = REPO_ROOT / "bunking" / "geo_normalizer" / "data"


@pytest.fixture(scope="module")
def fictional() -> dict[str, Any]:
    data: dict[str, Any] = json.loads(FIXTURE.read_text(encoding="utf-8"))
    return data


def _repeats(values: Iterable[str]) -> list[str]:
    return [value for value, count in Counter(v.casefold() for v in values).items() if count > 1]


def _public_names(file: str) -> set[str]:
    return {name.casefold() for name in json.loads((GEO_DATA / file).read_text(encoding="utf-8"))["lookup"]}


def test_there_are_96_people_and_no_two_share_a_first_name_surname_or_initials(fictional: dict[str, Any]) -> None:
    people = fictional["people"]
    assert len(people) == 96
    assert _repeats(first for first, _, _ in people) == []
    assert _repeats(last for _, last, _ in people) == []
    assert _repeats(first[0] + last[0] for first, last, _ in people) == []


def test_every_person_says_which_weekends_they_fit(fictional: dict[str, Any]) -> None:
    """f = woman, m = man, x = either. Each weekend can fill a 50-person board without a repeat."""
    fits = Counter(fit for _, _, fit in fictional["people"])
    assert set(fits) == {"f", "m", "x"}
    assert fits["f"] + fits["x"] >= 50
    assert fits["m"] + fits["x"] >= 50


def test_no_first_name_is_also_a_surname_outside_the_edge_case_for_it(fictional: dict[str, Any]) -> None:
    edge = [
        p for kind, group in fictional["edge_cases"].items() if kind != "first name is also a surname" for p in group
    ]
    everyone = [(first, last) for first, last, _ in fictional["people"]] + [(first, last) for first, last in edge]
    assert {first.casefold() for first, _ in everyone} & {last.casefold() for _, last in everyone} == set()


def test_edge_case_people_are_kept_out_of_the_main_list(fictional: dict[str, Any]) -> None:
    main = {(first, last) for first, last, _ in fictional["people"]}
    edge = {(first, last) for group in fictional["edge_cases"].values() for first, last in group}
    assert edge
    assert main & edge == set()


def test_each_edge_case_group_shows_its_edge(fictional: dict[str, Any]) -> None:
    edge = fictional["edge_cases"]
    assert all("-" in last for _, last in edge["hyphenated surname"])
    assert all(len(first + last) > 35 for first, last in edge["very long"])
    assert all(len(first + last) < 6 for first, last in edge["very short"])
    assert all("'" in last for _, last in edge["apostrophe"])
    assert all(" " in last for _, last in edge["space in surname"])
    assert all(" " in first for first, _ in edge["space in first name"])
    assert all(not (first + last).isascii() for first, last in edge["accents"])
    assert len({first for first, _ in edge["siblings"]}) == 2
    assert len({last for _, last in edge["siblings"]}) == 1
    one, other = edge["same name twice"]
    assert one == other
    firsts, lasts = zip(*edge["first name is also a surname"], strict=True)
    assert set(firsts) & set(lasts)


def test_schools_and_cities_are_distinct_and_not_in_the_public_place_lists(fictional: dict[str, Any]) -> None:
    schools, cities = fictional["schools"], fictional["cities"]
    assert len(schools) == len(cities) == 24
    assert _repeats(schools) == []
    assert _repeats(cities) == []
    # A school also counts as public when only its level differs ("... Elementary" against "... Middle").
    public_schools = _public_names("schools.json")
    stems = {school: school.rsplit(" ", 1)[0].casefold() for school in schools}
    assert [s for s, stem in stems.items() if any(p == stem or p.startswith(f"{stem} ") for p in public_schools)] == []
    assert [c for c in cities if c.casefold() in _public_names("us_cities.json")] == []
