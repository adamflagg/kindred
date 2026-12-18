"""The Go audit (`pocketbase/lineage/audit.go`) and the Python resolver (`bunking/session_lineage.py`) each hold the
scope type list and the length tolerance. This pins them equal, so one cannot move without the other."""

from __future__ import annotations

import re
from pathlib import Path

from bunking.session_lineage import LONG_SESSION_NIGHTS, LONG_TOLERANCE_NIGHTS, SCOPE_TYPES

AUDIT_GO = (Path(__file__).parents[2] / "pocketbase" / "lineage" / "audit.go").read_text()


def _go_int(name: str) -> int:
    match = re.search(rf"^\s*{name}\s*=\s*(\d+)\s*$", AUDIT_GO, re.MULTILINE)
    assert match, f"audit.go has no constant {name}"
    return int(match.group(1))


def test_the_scope_types_match_the_go_audit() -> None:
    match = re.search(r"var scopeTypes = \[\]string\{([^}]*)\}", AUDIT_GO)
    assert match, "audit.go has no scopeTypes list"
    assert set(re.findall(r'"([a-z_]+)"', match.group(1))) == set(SCOPE_TYPES)


def test_the_length_tolerance_matches_the_go_audit() -> None:
    assert _go_int("longSession") == LONG_SESSION_NIGHTS
    assert _go_int("lengthTolerance") == LONG_TOLERANCE_NIGHTS
