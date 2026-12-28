"""The people in the AI prompts' examples are made up.

A new example takes its names from tests/fixtures/fictional_people.json (tests/CLAUDE.md). The stock
names below were in the examples before that list and stay; add none to them.
"""

import json
import re
from pathlib import Path

import pytest

from bunking.sync.bunk_request_processor.prompts.loader import PROMPTS_DIR

_FIXTURE = Path(__file__).parents[4] / "fixtures" / "fictional_people.json"
_FICTIONAL = json.loads(_FIXTURE.read_text(encoding="utf-8"))["people"]
FIRST_NAMES = {first for first, _, _ in _FICTIONAL}
SURNAMES = {last for _, last, _ in _FICTIONAL}

STOCK_NAMES = {
    *("Ava Collins", "Ava Parker", "Bella Torres", "Chloe Bennett", "Chloe Davis", "Daniel Garcia-Lopez"),
    *("Emma Chen", "Emma Garcia", "Emma Johnson", "Emma Smith", "Emma Wilson", "Harper Collins"),
    *("Isla Reyes-Kim", "Jane Garcia", "Jordan Parker", "Kai Williams", "Leo Nakamura", "Liam Chen"),
    *("Liam Patel", "Lily Chen", "Lily Parker", "Lily Thompson", "Lucas Wright", "Marco Silva"),
    *("Max Thompson", "Maya Anderson", "Maya Chen", "Mia Chen", "Nico Park", "Noah Chen", "Noah Garcia"),
    *("Nora Kim", "Olivia Chen", "Olivia Patel", "Olivia Rose Thompson", "Riley Brooks", "Riley Cooper"),
    *("Riley Sam", "Ryan Murphy", "Sofia Petrov", "Zoe Parker"),
}
STOCK_FIRST_NAMES = {name.split()[0] for name in STOCK_NAMES}

# Two capitalised words in a row that are no person.
NOT_A_PERSON = {"Family Camp", "From Session", "If Zoe", "The Parker"}

_WORD = r"[A-Z][a-z]+(?:-[A-Z][a-z]+)?"
_FULL_NAME = re.compile(rf"\b{_WORD}(?: {_WORD})+\b")
_FIRST_NAME_LIST = re.compile(rf'"({_WORD}(?:(?:, | & | and |/){_WORD})+)"')

PROMPT_FILES = sorted(PROMPTS_DIR.rglob("*.txt"))


def _is_fictional(name: str) -> bool:
    first, _, last = name.partition(" ")
    return first in FIRST_NAMES and last in SURNAMES


@pytest.mark.parametrize("path", PROMPT_FILES, ids=lambda p: p.stem)
def test_example_names_are_made_up(path: Path) -> None:
    text = path.read_text(encoding="utf-8")

    full_names = set(_FULL_NAME.findall(text)) - NOT_A_PERSON - STOCK_NAMES
    assert {name for name in full_names if not _is_fictional(name)} == set()

    listed = {name for names in _FIRST_NAME_LIST.findall(text) for name in re.findall(_WORD, names)}
    assert listed - FIRST_NAMES - STOCK_FIRST_NAMES == set()


def test_the_scan_sees_the_examples() -> None:
    """Guards the test above against passing because it read nothing."""
    text = "\n".join(path.read_text(encoding="utf-8") for path in PROMPT_FILES)
    assert set(_FULL_NAME.findall(text)) >= STOCK_NAMES
    assert _FIRST_NAME_LIST.search(text)
