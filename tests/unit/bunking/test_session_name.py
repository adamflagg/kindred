"""The name printed for a session: the one staff gave it, else the old rule up to 2027, else CampMinder's."""

import json
from pathlib import Path

import pytest

from bunking.session_name import shown_name

FILL = json.loads((Path(__file__).resolve().parents[3] / "tests/fixtures/session_name_fill.json").read_text())


@pytest.mark.parametrize(
    ("year", "short", "tiny", "shown"),
    [
        (2027, "Session Two", "Two", ("Session Two", "Two")),
        (2027, "Session Two", "", ("Session Two", "Session Two")),
        (2027, "", "", ("Session 2", "S2")),
        (2028, "", "", ("Session 2", "Session 2")),
        (2028, "Session Two", "", ("Session Two", "Session Two")),
        (2028, "", "Two", ("Session 2", "Two")),
        # The fill stored the rule's short name and left the tiny one out
        (2027, "Session 2", "", ("Session 2", "S2")),
        (2028, "Session 2", "", ("Session 2", "Session 2")),
    ],
)
def test_the_name_staff_gave_wins(year: int, short: str, tiny: str, shown: tuple[str, str]) -> None:
    got = [shown_name(year, "Session 2", "main", form, short_name=short, tiny_name=tiny) for form in ("short", "tiny")]
    assert tuple(got) == shown


@pytest.mark.parametrize("year", FILL["seasons"])
def test_the_fill_changes_no_name(year: str) -> None:
    """Except a weekend's leading year, which goes (owner, 2026-12-27)."""
    for s in FILL["seasons"][year]:
        for form in ("short", "tiny"):
            before, after = (
                shown_name(int(year), s["name"], s["session_type"], form, short_name=short, tiny_name=tiny)
                for short, tiny in (("", ""), (s.get("short", ""), s.get("tiny", "")))
            )
            assert after == before.removeprefix("2021 ")
