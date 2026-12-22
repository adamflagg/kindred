"""A session's goal with its all-gender cabins': the one rule Analytics Today and Forecast share (owner, 2026-12-22).

The budget config sets a goal per CampMinder session, and an all-gender cabin is one. A session's figure counts its
cabins' campers, so its goal adds theirs. When some of these goals are set and some are not, the session has none and
says which are missing: a partial total would read as a better % of goal than it is.
"""

from __future__ import annotations

from collections.abc import Iterable
from typing import Any

from api.utils.retired import is_retired


def never_ran(cabin: Any, goal: int | None, campers: int) -> bool:
    """An empty cabin CampMinder no longer returns, with no goal: it would only blank its session's goal."""
    return is_retired(cabin) and goal is None and not campers


def goal_with_cabins(parts: Iterable[tuple[str, int | None]]) -> tuple[int | None, list[str] | None]:
    """(the goals of the session and its cabins added up, or None; the ones with none, when only some have one)."""
    named = list(parts)
    missing = [name for name, goal in named if goal is None]
    if missing:
        return None, missing if len(missing) < len(named) else None
    return sum(goal for _name, goal in named if goal is not None), None
