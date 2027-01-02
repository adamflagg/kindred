"""What Pre-Check says about the planned cabins: how many beds each area has, and whether Optimize will stop."""

from __future__ import annotations

from collections import Counter
from typing import TYPE_CHECKING, NamedTuple, TypedDict

from bunking.solver.constants import (
    DEFAULT_BUNK_CAPACITY,
    MAX_AGE_SPREAD_MONTHS,
    MAX_UNIQUE_GRADES_PER_BUNK,
    MIN_BUNK_OCCUPANCY,
    OVERFLOW_SEATS,
)
from bunking.solver.feasibility import CabinArea, CabinStop, cabin_area, cabin_stops

if TYPE_CHECKING:
    from bunking.models_v2 import DirectBunk, DirectSolverInput

_AREA_LABEL: dict[CabinArea, str] = {"boys": "boys", "girls": "girls", "ag": "all-gender"}
_WHOSE: dict[CabinArea, str] = {"boys": "boys'", "girls": "girls'", "ag": "all-gender"}
_MOST = DEFAULT_BUNK_CAPACITY + OVERFLOW_SEATS
_YEARS = MAX_AGE_SPREAD_MONTHS // 12
_NAMED = 5


class AreaBeds(TypedDict):
    campers: int
    beds: int
    sufficient: bool


class CabinsWarning(NamedTuple):
    words: str
    # Optimize will stop. Without it the run goes on: only short of beds on paper, or with nobody to place.
    stops: bool


def planned_cabins(inp: DirectSolverInput) -> dict[int, DirectBunk]:
    """Cabins by id, not plans: one planned under two of the session's all-gender sessions is in ``bunks`` twice."""
    return {b.campminder_id: b for b in inp.bunks}


def beds_by_area(inp: DirectSolverInput, ag_session_ids: set[int]) -> dict[CabinArea, AreaBeds]:
    """A cabin with no sex set takes boys and girls, so its beds count for both. When only the two together are too
    many for the beds they share, neither has enough, though each has more beds than campers."""
    cabins = planned_cabins(inp).values()
    campers = Counter(cabin_area(p, ag_session_ids) for p in inp.persons)
    boys, girls, shared = (sum(b.capacity for b in cabins if (b.gender or "") == sex) for sex in ("M", "F", ""))
    beds: dict[CabinArea, int] = {
        "boys": boys + shared,
        "girls": girls + shared,
        "ag": sum(b.capacity for b in cabins if b.gender in ("Mixed", "AG")),
    }
    enough = {area: campers[area] <= beds[area] for area in beds}
    if enough["boys"] and enough["girls"]:
        need_shared = max(0, campers["boys"] - boys) + max(0, campers["girls"] - girls)
        enough["boys"] = enough["girls"] = need_shared <= shared
    return {area: {"campers": campers[area], "beds": beds[area], "sufficient": enough[area]} for area in beds}


def planned_cabins_warning(inp: DirectSolverInput, ag_session_ids: set[int]) -> CabinsWarning | None:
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
    return CabinsWarning(" ".join(sentences), bool(stops)) if sentences else None


def _shortfall(inp: DirectSolverInput, ag_session_ids: set[int]) -> list[str]:
    areas = beds_by_area(inp, ag_session_ids)
    short = [
        f"{_AREA_LABEL[area].capitalize()}: {n['campers']} enrolled, {_beds(n['beds'])}."
        for area, n in areas.items()
        if n["campers"] > n["beds"]
    ]
    cabins = planned_cabins(inp).values()
    boys, girls = areas["boys"], areas["girls"]
    if not boys["sufficient"] and boys["campers"] <= boys["beds"] and girls["campers"] <= girls["beds"]:
        beds = sum(b.capacity for b in cabins if b.gender not in ("Mixed", "AG"))
        short.insert(0, f"Boys and girls together: {boys['campers'] + girls['campers']} enrolled, {_beds(beds)}.")
    total = sum(b.capacity for b in cabins)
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
        case "grades", _:
            rule = f"at most {MAX_UNIQUE_GRADES_PER_BUNK} grades in a cabin, one right after the other"
            return _mix_reason(area, stop, rule, some_locked=some_locked)
        case "ages", _:
            rule = f"at most {_YEARS} years apart in a cabin, except in the lowest and the highest"
            return _mix_reason(area, stop, rule, some_locked=some_locked)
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


def _mix_reason(area: CabinArea, stop: CabinStop, rule: str, *, some_locked: bool) -> str:
    said = f"{_WHOSE[area]} {stop.why} don't fit the {'unlocked ' if some_locked else ''}cabins ({rule})"
    if not stop.without:
        return f"the {said}"
    *first, last = stop.without
    who = " and ".join([", ".join(first), last] if first else [last])
    return (
        f"the {said}, but they would without {who if len(stop.without) <= _NAMED else f'{len(stop.without)} of them'}"
    )
