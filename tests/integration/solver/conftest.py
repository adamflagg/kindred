"""Shared fixtures for tests/integration/solver/.

`mock_config` mirrors the proven fixture in
tests/unit/solver/test_satvar_unification.py: a MagicMock ConfigLoader that
forwards every typed getter to its `default=`.

Lives in this conftest so future integration tests under
tests/integration/solver/ can opt in; test_satvar_predicate_alignment.py is
the current consumer. The sibling test_short_session_feasible.py keeps its own
variant.
"""

from typing import Any
from unittest.mock import MagicMock

import pytest


@pytest.fixture
def mock_config() -> Any:
    """ConfigLoader mock that forwards every typed getter to its `default=`.

    With get_soft_constraint_weight pinned to 0, soft penalties are inert and
    the solver only enforces hard constraints (assignment, capacity,
    min-occupancy, grade_spread, grade_adjacency, session_boundary, gender,
    parent_paramount).
    """
    cfg = MagicMock()

    def _get_constraint(constraint_type: str, param: str, default: Any = None) -> Any:
        if constraint_type == "grade_spread" and param == "max_spread":
            return 2
        return default if default is not None else 0

    def _get_int(key: str, default: Any = None) -> Any:
        return default if default is not None else 0

    def _get_float(key: str, default: Any = None) -> Any:
        return default if default is not None else 0.0

    def _get_str(key: str, default: Any = None) -> Any:
        if "grade_spread.mode" in key:
            return "hard"
        return default if default is not None else ""

    def _get_bool(key: str, default: Any = None) -> Any:
        return default if default is not None else False

    def _get_soft_constraint_weight(constraint_name: str) -> int:
        return 0

    cfg.get_constraint.side_effect = _get_constraint
    cfg.get_int.side_effect = _get_int
    cfg.get_float.side_effect = _get_float
    cfg.get_str.side_effect = _get_str
    cfg.get_bool.side_effect = _get_bool
    cfg.get_soft_constraint_weight.side_effect = _get_soft_constraint_weight

    return cfg
