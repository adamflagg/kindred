"""The people in the AI prompts' examples are made up.

A new example takes its names from tests/fixtures/fictional_people.json (tests/CLAUDE.md). The stock
names below were in the examples before that list and stay; add none to them. A first name standing
alone is not checked: it names nobody.
"""

import json
import re
from pathlib import Path

import pytest

from bunking.sync.bunk_request_processor.prompts.loader import PROMPTS_DIR

_FIXTURE = Path(__file__).parents[4] / "fixtures" / "fictional_people.json"
_FICTIONAL = json.loads(_FIXTURE.read_text(encoding="utf-8"))
_PEOPLE = [*_FICTIONAL["people"], *(row for rows in _FICTIONAL["edge_cases"].values() for row in rows)]
FIRST_NAMES = {row[0] for row in _PEOPLE}
SURNAMES = {row[1] for row in _PEOPLE}

STOCK_NAMES = {
    *("Ava Parker", "Bella Torres", "Chloe Bennett", "Daniel Garcia-Lopez"),
    *("Emma Chen", "Emma Garcia", "Emma Johnson", "Emma Smith", "Emma Wilson", "Harper Collins"),
    *("Jane Garcia", "Jordan Parker", "Kai Williams", "Liam Chen"),
    *("Liam Patel", "Lily Parker", "Marco Silva"),
    *("Max Thompson", "Maya Anderson", "Maya Chen", "Mia Chen", "Nico Park", "Noah Chen", "Noah Garcia"),
    *("Nora Kim", "Olivia Chen", "Olivia Patel", "Olivia Rose Thompson", "Riley Brooks", "Riley Cooper"),
    *("Riley Sam", "Ryan Murphy"),
}
KNOWN_WORDS = FIRST_NAMES | SURNAMES | {word for name in STOCK_NAMES for word in name.split()}

# Two capitalised words in a row that are no person.
NOT_A_PERSON = {"Family Camp", "From Session", "The Parker"}

_PART = r"(?:Ma?c|[A-Z]['’])?[A-ZÀ-Þ][a-zß-ÿ]+"
_WORD = rf"{_PART}(?:-{_PART})?"
_FULL_NAME = re.compile(rf"\b{_WORD}(?: {_WORD})+\b")
_NAME_LIST = re.compile(rf"\b{_WORD}(?:(?:, and |, | & | and |/){_WORD}\b)+")

PROMPT_FILES = sorted(PROMPTS_DIR.rglob("*.txt"))

# An example: the text on one line, then its answer up to the next blank line.
_EXAMPLE = re.compile(r'^(?:Input|Example): "(.+)".*\n((?:.+\n)+)', re.MULTILINE)
EXAMPLES = [
    pytest.param(text, answer, id=f"{path.stem}-{text[:30]}")
    for path in PROMPT_FILES
    for text, answer in _EXAMPLE.findall(path.read_text(encoding="utf-8"))
]


def _is_fictional(name: str) -> bool:
    first, _, last = name.partition(" ")
    return first in FIRST_NAMES and last in SURNAMES


def _unknown_names(text: str) -> set[str]:
    full_names = set(_FULL_NAME.findall(text)) - NOT_A_PERSON - STOCK_NAMES
    listed = {word for names in _NAME_LIST.findall(text) for word in re.findall(_WORD, names)}
    return {name for name in full_names if not _is_fictional(name)} | (listed - KNOWN_WORDS)


@pytest.mark.parametrize("path", PROMPT_FILES, ids=lambda p: p.stem)
def test_example_names_are_made_up(path: Path) -> None:
    assert _unknown_names(path.read_text(encoding="utf-8")) == set()


@pytest.mark.parametrize(("text", "answer"), EXAMPLES)
def test_an_example_answers_with_the_people_in_its_own_text(text: str, answer: str) -> None:
    """A text reworded without its answer would teach the AI to return somebody nobody asked for."""
    assert set(re.findall(_WORD, answer)) & KNOWN_WORDS <= set(re.findall(_WORD, text))


@pytest.mark.parametrize(
    ("text", "unknown"),
    [
        ("Jake McDonald", {"Jake McDonald"}),
        ("Jake O'Quillan-Smith", {"Jake O'Quillan-Smith"}),
        ("Søren Åkesson", {"Søren Åkesson"}),
        ("with Jake, Ethan, and Emma", {"Jake", "Ethan"}),
        ("the twins (Jake/Ethan)", {"Jake", "Ethan"}),
        ("Rosamund Thistlewood-Igwe, Niamh O'Quillan and Søren Østergaard", set()),
    ],
)
def test_the_scan_reads_every_shape_of_name(text: str, unknown: set[str]) -> None:
    assert _unknown_names(text) == unknown


def test_the_scan_sees_the_examples() -> None:
    """Guards the tests above against passing because they read nothing."""
    text = "\n".join(path.read_text(encoding="utf-8") for path in PROMPT_FILES)
    assert STOCK_NAMES & set(_FULL_NAME.findall(text))
    assert _NAME_LIST.search(text)
    assert len(EXAMPLES) == len(re.findall(r'^(?:Input|Example): "', text, re.MULTILINE))
