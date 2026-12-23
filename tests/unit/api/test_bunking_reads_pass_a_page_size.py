"""Bunking hot-path `get_full_list` reads pass `batch=` (kindred#3198).

The SDK pages 100 rows per request unless `batch` is given, so a read of a
thousand rows costs ten round trips. The bench named these files as the ones a
bunking page load or solver run goes through; `api/constants/paging.py` holds
the page size and why `batch` is an argument, not a `query_params` entry.
"""

import ast
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[3]

HOT_PATH_FILES = [
    "api/routers/validation.py",
    "api/routers/scenarios.py",
    "api/routers/solver.py",
    "api/services/summer_assignment_service.py",
    "api/services/summer_scenario_write_service.py",
    "bunking/graph/social_graph_builder.py",
    "bunking/graph/optimized_graph_builder.py",
    "bunking/graph/bunk_cross_scope.py",
]


def _reads_without_batch(path: Path) -> list[int]:
    """Line numbers of `get_full_list` reads (called, or handed to `to_thread`) with no `batch=`."""
    missing: list[int] = []
    for node in ast.walk(ast.parse(path.read_text())):
        if not isinstance(node, ast.Call):
            continue
        reads = isinstance(node.func, ast.Attribute) and node.func.attr == "get_full_list"
        reads = reads or any(isinstance(a, ast.Attribute) and a.attr == "get_full_list" for a in node.args[:1])
        if reads and not any(k.arg == "batch" for k in node.keywords):
            missing.append(node.lineno)
    return missing


@pytest.mark.parametrize("relative_path", HOT_PATH_FILES)
def test_every_get_full_list_read_passes_batch(relative_path: str) -> None:
    assert _reads_without_batch(ROOT / relative_path) == []
