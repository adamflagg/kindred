"""Guard: a PocketBase read passes ``page`` and ``per_page`` as arguments, never inside ``query_params``.

The SDK's ``get_list`` writes its own ``page`` (1) and ``perPage`` (30) over whatever ``query_params``
holds, and ``get_full_list`` sizes its pages from ``batch``. So ``query_params={"perPage": 500}`` reads
30 rows, page 1, and says nothing.
"""

from __future__ import annotations

import ast
from collections import Counter
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
SCANNED = ("api", "bunking", "scripts")
PAGING_KEYS = {"page", "perPage"}

REPOSITORIES = "bunking/sync/bunk_request_processor/data/repositories"
# Reads that predate this guard, at most this many per file. Lower a count as they go; never raise one.
# Each wants one row, or the few rows that hang off one request; the one batch read has no caller.
STILL_TO_MOVE = {
    f"{REPOSITORIES}/request_repository.py": 1,
    f"{REPOSITORIES}/source_link_repository.py": 12,
    "api/routers/requests.py": 2,
}


def paging_inside_query_params(source: str) -> list[int]:
    """Line of each call in ``source`` whose ``query_params`` carries a page or a page size."""
    tree = ast.parse(source)
    paged_names = _names_given_a_paging_key(tree)
    return sorted(
        node.lineno
        for node in ast.walk(tree)
        if isinstance(node, ast.Call)
        and any(
            _has_paging_key(value) or (isinstance(value, ast.Name) and value.id in paged_names)
            for value in _query_params_of(node)
        )
    )


def _query_params_of(call: ast.Call) -> list[ast.expr]:
    given = [k.value for k in call.keywords if k.arg == "query_params"]
    position = {"get_list": 2, "get_full_list": 1}.get(getattr(call.func, "attr", ""))
    return given + (call.args[position : position + 1] if position is not None else [])


def _has_paging_key(value: ast.expr | None) -> bool:
    return isinstance(value, ast.Dict) and any(
        isinstance(k, ast.Constant) and k.value in PAGING_KEYS for k in value.keys
    )


def _names_given_a_paging_key(tree: ast.AST) -> set[str]:
    names: set[str] = set()
    for node in ast.walk(tree):
        if not isinstance(node, ast.Assign | ast.AnnAssign):
            continue
        for target in node.targets if isinstance(node, ast.Assign) else [node.target]:
            if isinstance(target, ast.Name) and _has_paging_key(node.value):
                names.add(target.id)
            elif (
                isinstance(target, ast.Subscript)
                and isinstance(target.value, ast.Name)
                and isinstance(target.slice, ast.Constant)
                and target.slice.value in PAGING_KEYS
            ):
                names.add(target.value.id)
    return names


@pytest.mark.parametrize(
    "read",
    [
        'c.get_list(query_params={"filter": f, "perPage": 100})',
        'c.get_list(query_params={"page": 2})',
        'c.get_list(1, 30, {"perPage": 100})',
        'c.get_full_list(query_params={"perPage": 500})',
        'asyncio.to_thread(c.get_list, query_params={"perPage": 1})',
        'q = {"perPage": 500}; c.get_list(query_params=q)',
        'q: dict[str, Any] = {"page": p}; c.get_list(query_params=q)',
        'q = {}; q["perPage"] = 500; c.get_list(query_params=q)',
    ],
)
def test_a_planted_read_is_found(read: str) -> None:
    assert paging_inside_query_params(f"x = 1\n{read}\n") == [2]


@pytest.mark.parametrize(
    "read",
    [
        'c.get_list(1, 100, query_params={"filter": f})',
        'c.get_list(page=2, per_page=100, query_params={"filter": f})',
        'c.get_full_list(batch=1000, query_params={"sort": "name"})',
        # Straight to PocketBase's HTTP API, where perPage in the query string is the way to say it.
        'client.get(url, params={"perPage": 1})',
    ],
)
def test_a_read_that_pages_by_argument_is_not_flagged(read: str) -> None:
    assert paging_inside_query_params(f"{read}\n") == []


def test_no_read_hides_its_page_size_in_query_params() -> None:
    found: Counter[str] = Counter()
    lines: list[str] = []
    for folder in SCANNED:
        for path in sorted((ROOT / folder).rglob("*.py")):
            file = path.relative_to(ROOT).as_posix()
            hits = paging_inside_query_params(path.read_text(encoding="utf-8"))
            found[file] = len(hits)
            if len(hits) > STILL_TO_MOVE.get(file, 0):
                lines += [f"{file}:{line}" for line in hits]
    assert lines == [], "pass page= and per_page= to get_list (batch= to get_full_list), not in query_params"
