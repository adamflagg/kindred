"""Which synagogue answers are a sentence about the family (owner ruling 219). pocketbase/geonames runs the same cases."""

import json
from pathlib import Path

import pytest

from bunking.geo_normalizer.family_answers import is_about_family
from bunking.geo_normalizer.normalizer import _load_congregation_lookup

CASES = json.loads((Path(__file__).parents[2] / "fixtures" / "family_answer_cases.json").read_text())


@pytest.mark.parametrize("case", CASES["words"], ids=lambda c: c["answer"])
def test_a_sentence_about_the_family(case: dict[str, object]) -> None:
    assert is_about_family(str(case["answer"])) is case["about_family"]


def test_no_listed_synagogue_reads_as_one() -> None:
    """PocketBase has the words but not the list, so a listed name must never need the list to be shown."""
    lookup, _ = _load_congregation_lookup()
    assert [name for name in {*lookup, *lookup.values()} if is_about_family(name)] == []
