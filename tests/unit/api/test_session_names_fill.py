"""python -m api.session_names_fill: the one-time fill of the seasons up to 2027. Made-up sessions only."""

from __future__ import annotations

from typing import Any
from unittest.mock import AsyncMock, patch

import pytest

from api import session_names_fill
from bunking.session_names import NO_NAMES, FilledNames, NamedSession, Names


def _filled(year: int, cm_id: int, name: str, session_type: str, names: Names, note: str = "") -> FilledNames:
    return FilledNames(NamedSession(year, cm_id, name, session_type), names, note)


ROWS = [
    _filled(2026, 9100002, "Session 2", "main", Names("Session 2", "S2")),
    _filled(2027, 9100004, "Family Camp 1: Memorial Day Weekend", "family", Names("Family Camp 1", "")),
    _filled(2027, 9100005, "Overseas Program: Leaders of Tomorrow", "other", NO_NAMES, "no name: too long"),
]


@pytest.fixture
def fill() -> Any:
    with (
        patch.object(session_names_fill, "_client"),
        patch.object(session_names_fill, "pb_url", "http://pocketbase:8090"),
        patch.object(session_names_fill, "SessionNamesService") as service,
    ):
        service.return_value.fill = AsyncMock(return_value=ROWS)
        yield service.return_value.fill


def test_a_dry_run_is_the_default_and_lists_every_row(
    fill: Any, capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("POCKETBASE_URL", "http://pocketbase:8090")
    assert session_names_fill.main([]) == 0
    fill.assert_awaited_once_with(write=False)
    lines = capsys.readouterr().out.splitlines()
    assert lines == [
        "PocketBase: http://pocketbase:8090",
        "2026",
        "  9100002 main: Session 2 -> Session 2 | S2",
        "2027",
        "  9100004 family: Family Camp 1: Memorial Day Weekend -> Family Camp 1 | (none)",
        "  9100005 other: Overseas Program: Leaders of Tomorrow -> (none) | (none)  [no name: too long]",
        "Dry run: 2 sessions to name, 1 left without a name. Nothing was written.",
    ]


def test_write_says_what_it_wrote(
    fill: Any, capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("POCKETBASE_URL", "http://pocketbase:8090")
    assert session_names_fill.main(["--write"]) == 0
    fill.assert_awaited_once_with(write=True)
    assert capsys.readouterr().out.splitlines()[-1] == "Written: 2 sessions named, 1 left without a name."


def test_write_never_goes_to_a_default_address(
    fill: Any, capsys: pytest.CaptureFixture[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("POCKETBASE_URL", raising=False)
    assert session_names_fill.main(["--write"]) == 2
    fill.assert_not_awaited()
    assert "Nothing was written" in capsys.readouterr().err
