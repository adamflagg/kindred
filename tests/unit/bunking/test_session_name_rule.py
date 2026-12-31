"""The rule that names a session with no short name of its own, seasons up to 2027 only."""

import json
from pathlib import Path
from typing import Literal

import pytest

from bunking.session_name_rule import rule_name

FIXTURE = Path(__file__).resolve().parents[3] / "tests" / "fixtures" / "session_name_cases.json"
CASES = json.loads(FIXTURE.read_text())["cases"]


@pytest.mark.parametrize("case", CASES, ids=lambda c: f"{c['name']} ({c['session_type']})")
@pytest.mark.parametrize("form", ["short", "tiny"])
def test_the_name_is_the_one_the_pages_show(case: dict[str, str], form: Literal["short", "tiny"]) -> None:
    """`utils/sessionNameRule.ts` runs these too, so the one-time fill stores what pages print."""
    assert rule_name(case["name"], case["session_type"], form) == case[form]
