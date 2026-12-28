"""The mix can't come back: campers who got a spot in the end, counted from the day they applied (owner, 2026-12-22).

docs/architecture/analytics-counting-rules.md has the rule. Who was enrolled on a past day has one answer, in
``api/services/day_enrolled.py``, whose ``enrolled_on`` also refuses a record still dated by the application.
"""

import ast
from pathlib import Path

import pytest

API = Path(__file__).resolve().parents[3] / "api"

# The old cutoff, its count-only twins, and the next-day read of an opening date. No page may have its own again.
GONE = (
    "attendees_at_cutoff",
    "reconstruct_enrollment_at_offset",
    "reconstruct_enrollment_with_gender",
    "same_point_offset",
    "phase_clamp_offsets",
)
# Who may read a season's records with both dates as CampMinder keeps them, and why
READS_RAW_DATES = {
    "services/day_enrolled.py": "turns them into the day enrolled",
    "services/cancellation_service.py": "the day each camper who left had applied; still attending reads fetch_by_day_enrolled",
    "services/day1_service.py": "counts who applied",
    "services/forecast_programs.py": "the day a program's first family applied; everyone counted goes through by_day_enrolled",
    "services/velocity_service.py": "Applications counts who applied; Enrolled converts with by_day_enrolled",
    "services/metrics_repository.py": "the read itself",
    "services/metrics_sql_repository.py": "the read itself",
}


def _names(path: Path) -> set[str]:
    """Every name a module defines, imports or uses (comments and docstrings aside)."""
    found: set[str] = set()
    for node in ast.walk(ast.parse(path.read_text())):
        if isinstance(node, ast.Name):
            found.add(node.id)
        elif isinstance(node, ast.Attribute):
            found.add(node.attr)
        elif isinstance(node, ast.alias | ast.FunctionDef | ast.AsyncFunctionDef):
            found.add(node.name)
    return found


MODULES = {str(path.relative_to(API)): _names(path) for path in sorted(API.rglob("*.py"))}


@pytest.mark.parametrize("name", GONE)
def test_the_old_ways_to_read_a_past_day_stay_gone(name: str) -> None:
    assert [module for module, names in MODULES.items() if name in names] == []


def test_only_these_modules_read_a_seasons_raw_dates() -> None:
    """A page that counts enrolled campers on a past day reads ``fetch_by_day_enrolled``, never this."""
    readers = {module for module, names in MODULES.items() if "fetch_attendees_with_dates" in names}
    assert readers == set(READS_RAW_DATES)
