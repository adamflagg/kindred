"""Guard: "today" in api/ and bunking/ is a West Coast day, from bunking.camp_time.

``date.today()`` follows the process's ``TZ`` and ``datetime.now(UTC).date()`` is already tomorrow on a
West Coast evening. Use ``pacific_today()``, or ``pacific_day()`` for a stored moment.
"""

from __future__ import annotations

import ast
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
SCANNED = ("api", "bunking")

# (file, the offending call as ast.unparse writes it): why that day is not a camp day.
ALLOWED = {
    (
        "bunking/sync/bunk_request_processor/process_requests.py",
        "datetime.now(UTC).date()",
    ): "the AI model's shutdown date, not staff-facing",
}


def offending_days(source: str) -> list[tuple[int, str]]:
    """(line, call) for each call in ``source`` that takes a day off a clock that is not camp time."""
    found = []
    for node in ast.walk(ast.parse(source)):
        if not isinstance(node, ast.Call) or not isinstance(node.func, ast.Attribute):
            continue
        method, on = node.func.attr, node.func.value
        if method == "today":
            # `date.today()`, `datetime.datetime.today()`; a project's own `today()` is left alone.
            wrong = ast.unparse(on).split(".")[-1] in {"date", "datetime"}
        else:
            wrong = method == "date" and isinstance(on, ast.Call) and _is_clock_off_camp_time(on)
        if wrong:
            found.append((node.lineno, ast.unparse(node)))
    return sorted(found)


def _is_clock_off_camp_time(call: ast.Call) -> bool:
    name = ast.unparse(call.func).split(".")[-1]
    if name in {"utcnow", "_utcnow"}:
        return True
    zones = [*call.args, *(keyword.value for keyword in call.keywords)]
    return name == "now" and [ast.unparse(zone) for zone in zones] != ["CAMP_TZ"]


@pytest.mark.parametrize(
    "call",
    [
        "date.today()",
        "datetime.today()",
        "datetime.date.today()",
        "datetime.now().date()",
        "datetime.now(UTC).date()",
        "datetime.now(tz=UTC).date()",
        "datetime.datetime.now(timezone.utc).date()",
        "datetime.utcnow().date()",
        "_utcnow().date()",
    ],
)
def test_a_planted_call_is_found(call: str) -> None:
    assert offending_days(f"x = 1\nday = {call}\n") == [(2, call)]


@pytest.mark.parametrize(
    "call",
    [
        "pacific_today()",
        "datetime.now(CAMP_TZ).date()",
        "datetime.now(tz=CAMP_TZ).date()",
        "datetime.now(UTC)",
        "_utcnow().astimezone(CAMP_TZ).date()",
        "'date.today()'",
    ],
)
def test_a_camp_day_or_an_instant_is_not_flagged(call: str) -> None:
    assert offending_days(f"day = {call}\n") == []


def test_no_day_in_api_or_bunking_comes_off_another_clock() -> None:
    found = {
        (path.relative_to(ROOT).as_posix(), call): line
        for folder in SCANNED
        for path in sorted((ROOT / folder).rglob("*.py"))
        for line, call in offending_days(path.read_text(encoding="utf-8"))
    }
    new = [f"{file}:{line} {call}" for (file, call), line in found.items() if (file, call) not in ALLOWED]
    assert new == [], "use bunking.camp_time.pacific_today() / pacific_day()"
    assert set(ALLOWED) <= set(found), "an allowlisted call is gone; drop its entry"
