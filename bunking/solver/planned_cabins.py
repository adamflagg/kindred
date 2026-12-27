"""What Pre-Check says about the planned cabins: how many beds each area has, and whether Optimize will stop."""

from __future__ import annotations

from collections import Counter
from typing import TYPE_CHECKING, TypedDict

from bunking.solver.constants import DEFAULT_BUNK_CAPACITY, OVERFLOW_SEATS
from bunking.solver.feasibility import CabinArea, areas_over_cabin_limit, cabin_area

if TYPE_CHECKING:
    from bunking.models_v2 import DirectBunk, DirectSolverInput

_AREA_LABEL: dict[CabinArea, str] = {"boys": "boys", "girls": "girls", "ag": "all-gender"}


class AreaBeds(TypedDict):
    campers: int
    beds: int
    sufficient: bool


def planned_cabins(inp: DirectSolverInput) -> dict[int, DirectBunk]:
    """Cabins by id, not plans: one planned under two of the session's all-gender sessions is in ``bunks`` twice."""
    return {b.campminder_id: b for b in inp.bunks}


def beds_by_area(inp: DirectSolverInput, ag_session_ids: set[int]) -> dict[CabinArea, AreaBeds]:
    cabins = planned_cabins(inp).values()
    campers = Counter(cabin_area(p, ag_session_ids) for p in inp.persons)
    beds: dict[CabinArea, int] = {
        "boys": sum(b.capacity for b in cabins if b.gender == "M"),
        "girls": sum(b.capacity for b in cabins if b.gender == "F"),
        "ag": sum(b.capacity for b in cabins if b.gender in ("Mixed", "AG")),
    }
    return {
        area: {"campers": campers[area], "beds": beds[area], "sufficient": campers[area] <= beds[area]} for area in beds
    }


def planned_cabins_warning(inp: DirectSolverInput, ag_session_ids: set[int]) -> str | None:
    """A shortfall on paper, a run that will stop, or both; None when neither, or when no cabin is planned at all.

    The two are separate: a locked cabin with room, or uneven all-gender sessions, stop the run with beds to spare
    (owner, 2026-12-26), and 13 to a cabin can absorb a small shortfall. ``inp.locked_bunks`` holds the board's locks.
    """
    if not inp.bunks:
        return None
    sentences = _shortfall(inp, ag_session_ids)
    if sentences:
        sentences.insert(0, "The planned cabins can't hold everyone enrolled.")
    over_limit = areas_over_cabin_limit(inp, ag_session_ids)
    if over_limit:
        stopped = [area for area in _AREA_LABEL if area in over_limit]
        sentences.append(_optimize_will_stop(stopped, some_locked=bool(inp.locked_bunks)))
    return " ".join(sentences) or None


def _shortfall(inp: DirectSolverInput, ag_session_ids: set[int]) -> list[str]:
    short = [
        f"{_AREA_LABEL[area].capitalize()}: {n['campers']} enrolled, {_beds(n['beds'])}."
        for area, n in beds_by_area(inp, ag_session_ids).items()
        if not n["sufficient"]
    ]
    total = sum(b.capacity for b in planned_cabins(inp).values())
    if not short and len(inp.persons) > total:
        short = [f"{len(inp.persons)} enrolled, {_beds(total)}."]
    return short


def _beds(count: int) -> str:
    return f"{count} {'bed' if count == 1 else 'beds'}"


def _optimize_will_stop(areas: list[CabinArea], *, some_locked: bool) -> str:
    """``areas`` in _AREA_LABEL's order, all-gender last."""
    *first, last = [_AREA_LABEL[area] for area in areas]
    who = " and ".join([", ".join(first), last] if first else [last]) + (" campers" if areas[-1] == "ag" else "")
    most = DEFAULT_BUNK_CAPACITY + OVERFLOW_SEATS
    cabin = "unlocked cabin" if some_locked else "cabin"
    return f"Optimize will stop: the {who} don't fit even with {most} in every {cabin}."
