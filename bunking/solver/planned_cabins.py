"""What Pre-Check says about the planned cabins: how many beds each area has, and whether Optimize will stop."""

from __future__ import annotations

from collections import Counter
from typing import TYPE_CHECKING, TypedDict

from bunking.solver.constants import DEFAULT_BUNK_CAPACITY, MIN_BUNK_OCCUPANCY, OVERFLOW_SEATS
from bunking.solver.feasibility import CabinArea, CabinStop, cabin_area, cabin_stops

if TYPE_CHECKING:
    from bunking.models_v2 import DirectBunk, DirectSolverInput

_AREA_LABEL: dict[CabinArea, str] = {"boys": "boys", "girls": "girls", "ag": "all-gender"}
_WHOSE: dict[CabinArea, str] = {"boys": "boys'", "girls": "girls'", "ag": "all-gender"}
_MOST = DEFAULT_BUNK_CAPACITY + OVERFLOW_SEATS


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
    """A shortfall on paper, a run that will stop or has nobody to place, or both; None when neither, or when no cabin is
    planned at all.

    They are separate: a locked cabin with room, or uneven all-gender sessions, stop the run with beds to spare
    (owner, 2026-12-26), and 13 to a cabin can absorb a small shortfall. ``inp.locked_bunks`` holds the board's locks.
    """
    if not inp.bunks:
        return None
    sentences = _shortfall(inp, ag_session_ids)
    if sentences:
        sentences.insert(0, "The planned cabins can't hold everyone enrolled.")
    locked_in = {camper for campers in inp.locked_bunks.values() for camper in campers}
    if inp.persons and all(p.campminder_person_id in locked_in for p in inp.persons):
        sentences.append("Every camper is already in a locked cabin, so Optimize has nobody to place.")
    if stops := cabin_stops(inp, ag_session_ids):
        enrolled = Counter(cabin_area(p, ag_session_ids) for p in inp.persons)
        sentences.append(_optimize_will_stop(stops, enrolled, some_locked=bool(inp.locked_bunks)))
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


def _optimize_will_stop(
    stops: dict[CabinArea, CabinStop], enrolled: Counter[CabinArea | None], *, some_locked: bool
) -> str:
    """One reason per area. An area only crowded out gets none when another area's reason is the cause."""
    reasons = []
    named = {area for area, stop in stops.items() if stop.why != "crowded_out"}
    if too_many := [area for area in _AREA_LABEL if area in stops and (not named or _dont_fit(stops[area]))]:
        *first, last = [_AREA_LABEL[area] for area in too_many]
        who = " and ".join([", ".join(first), last] if first else [last])
        who += " campers" if too_many[-1] == "ag" else ""
        reasons.append(f"the {who} don't fit even with {_MOST} in every {'unlocked ' if some_locked else ''}cabin")
    reasons += [
        _reason(area, stop, some_left=stop.left < enrolled[area], some_locked=some_locked)
        for area in _AREA_LABEL
        if area in named and not _dont_fit(stop := stops[area])
    ]
    return f"Optimize will stop: {'; '.join(reasons)}."


def _dont_fit(stop: CabinStop) -> bool:
    return stop.why == "too_many" and not stop.one_group


def _reason(area: CabinArea, stop: CabinStop, *, some_left: bool, some_locked: bool) -> str:
    match stop.why, stop.one_group:
        case "too_many", _:
            more, cabins = ("more campers left", "unlocked cabins") if some_locked else ("more campers", "cabins")
            return f"one all-gender group has {more} than its {cabins} hold, even with {_MOST} in each"
        case "none_open", True:
            return "every cabin of one all-gender group is locked and some of its campers have no cabin"
        case "none_open", _:
            who = _AREA_LABEL[area] + (" campers" if area == "ag" else "")
            return f"every {_WHOSE[area]} cabin is locked and some {who} have no cabin"
        case "none_planned", True:
            return "no cabin is planned for one all-gender group"
        case "none_planned", _:
            return f"no {_WHOSE[area]} cabin is planned"
    # Too few to fill the cabins they need. Only staff can place them: Optimize leaves a locked cabin as it is.
    who = f"{stop.left} {_AREA_LABEL[area] if stop.left > 1 else _AREA_LABEL[area].removesuffix('s')}"
    verb = "are" if stop.left > 1 else "is"
    if stop.why == "too_few":
        few = f"only {who} {verb} left" if some_left else f"there {verb} only {who}"
        return f"{few} and a cabin needs at least {MIN_BUNK_OCCUPANCY}, so place them yourself and lock their cabin"
    # With 8 to 13 in each, only 14 and 15 fall between: past one cabin, short of two.
    return (
        f"{who} are {'left, ' if some_left else ''}too many for one cabin and too few for two "
        f"({MIN_BUNK_OCCUPANCY} to {_MOST} in each), "
        f"so place {stop.left - MIN_BUNK_OCCUPANCY} of them yourself and lock their cabin"
    )
