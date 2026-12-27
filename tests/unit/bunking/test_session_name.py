"""A session's tiny name on a solver run (#2790): one set of rules, tested against the page's own."""

import json
from pathlib import Path

import pytest

from bunking.session_name import tiny_session_name

FIXTURE = Path(__file__).resolve().parents[3] / "tests" / "fixtures" / "session_name_cases.json"
CASES = json.loads(FIXTURE.read_text())["cases"]


@pytest.mark.parametrize("case", CASES, ids=lambda c: f"{c['name']} ({c['session_type']})")
def test_the_name_matches_the_fixture_the_frontend_also_runs(case: dict[str, str]) -> None:
    """`utils/sessionName.ts` must print these same names. Change one and this file together, or a test fails."""
    assert tiny_session_name(case["name"], case["session_type"]) == case["tiny"]


@pytest.mark.parametrize(
    ("name", "session_type"),
    [("Rock and River Quest", "quest"), ("Family Camp 1: Memorial Day Weekend", "family")],
)
def test_a_program_the_solver_never_runs_prints_in_full(name: str, session_type: str) -> None:
    """Its short words live in the frontend alone; a second copy of them here would be the drift this ends."""
    assert tiny_session_name(name, session_type) == name
