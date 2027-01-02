"""Requests that go against each other: two campers asked for together and apart, one camper asked older and younger.

The one place that finds them. It reads nothing and knows no screen, so every screen that lists them can call it.

It only tells. What `self_conflict` (bunking/solver/constraints) returns is thrown out of the run, so that one stays
narrow on purpose; this list may be wide, because nothing it finds changes who is matched or placed.
"""

from __future__ import annotations

import json
import re
from collections import defaultdict
from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from types import MappingProxyType
from typing import Any

from bunking.camp_time import pacific_day
from bunking.models_v2 import DirectPerson
from bunking.satisfaction.bucket import compute_material_request_ids, is_material_parent_request
from bunking.satisfaction.request_registry import is_hard_separation
from bunking.solver.impossibility import ImpossibilityReport
from bunking.sync.bunk_request_processor.services.staff_note_parser import parse_multi_staff_notes
from bunking.sync.bunk_request_processor.shared.constants import SourceField

TOGETHER = "bunk_with"
APART = "not_bunk_with"
AGE = "age_preference"

_NOTES = frozenset({SourceField.BUNKING_NOTES, SourceField.INTERNAL_NOTES})
_ORDER = ("hard_apart", "neither", "one_of_two", "likely_together", "likely_apart", "locked")
# What the Create window stores as the note when staff wrote none (CreateRequestModal.tsx).
_NO_NOTE = "Created through admin interface"
_STAMP = re.compile(r"([A-Za-z]{3})[a-z]*\s+(\d{1,2})\s+(\d{4})(?:\s+(\d{1,2}:\d{2}[AP]M))?")

_NONE: Mapping[str, str] = MappingProxyType({})

# (the camper asked about, the field): one answer as CampMinder holds it.
AnswerKey = tuple[int, str]


@dataclass
class OpposedCamper:
    cm_id: int
    name: str
    grade: int
    gender: str | None
    # Where the camper is on this board now.
    cabin: str | None


@dataclass
class Answer:
    """One answer behind a request. A note gives one per line, because each line has its own day."""

    source_field: str
    day: str | None
    text: str


@dataclass
class Side:
    """One request. Who asks, kind, field and words say what it is for good: its id changes when an answer is re-read."""

    request_id: str
    requester_cm_id: int
    requestee_cm_id: int | None
    request_type: str
    source_field: str
    source_fields: list[str]
    # "older" or "younger", for an age request.
    direction: str | None
    # The words this request was read from, inside the answer.
    fragment: str | None
    answers: list[Answer]
    # Optimize throws it out, because the same family says the opposite.
    unused: bool
    staff_touched: bool


@dataclass
class OpposedPair:
    campers: list[OpposedCamper]
    sides: list[Side]
    # What Optimize will do, see `_pair_code`.
    code: str
    # The family, on the form or typed in by hand, or staff's field says apart. Only notes saying it is advice.
    to_settle: bool
    # How many campers the friend group has that holds both.
    friend_group: int | None


@dataclass
class OpposedAges:
    camper: OpposedCamper
    sides: list[Side]
    code: str
    # Neither counts because the family also names a friend who can be placed.
    friend_first: bool


@dataclass
class OpposedRequests:
    pairs: list[OpposedPair] = field(default_factory=list)
    ages: list[OpposedAges] = field(default_factory=list)


def _decoded(value: Any) -> Any:
    """What a JSON column holds. Older rows have it as text."""
    if not isinstance(value, str):
        return value
    try:
        return json.loads(value)
    except ValueError:
        return None


def _fields(row: Any) -> list[str]:
    """Every field the request stands for, its own first. Only a merged request has the list."""
    own = row.source_field or ""
    behind = _decoded(getattr(row, "source_fields", None)) or []
    return [own, *(name for name in behind if name != own)]


def _in_force(requests: Iterable[Any], report: ImpossibilityReport) -> list[Any]:
    """Approved, not merged away and possible. One that only clashes with its own family's words stays in."""
    dead = {item.request_id for item in report.flat if item.reason_code != "self_conflict"}
    return [
        row
        for row in requests
        if row.status == "resolved" and not getattr(row, "merged_into", None) and row.id not in dead
    ]


def _opposed_pairs(rows: Iterable[Any], roster: Collection[int]) -> list[list[Any]]:
    between: defaultdict[frozenset[int], list[Any]] = defaultdict(list)
    for row in rows:
        both = frozenset({row.requester_id, row.requestee_id})
        if row.request_type in (TOGETHER, APART) and len(both) == 2 and all(c in roster for c in both):
            between[both].append(row)
    return [pair for pair in between.values() if {row.request_type for row in pair} == {TOGETHER, APART}]


def _opposed_ages(rows: Iterable[Any], roster: Collection[int]) -> list[list[Any]]:
    asked: defaultdict[int, list[Any]] = defaultdict(list)
    for row in rows:
        way = getattr(row, "age_preference_target", None)
        if row.request_type == AGE and way in ("older", "younger") and row.requester_id in roster:
            asked[row.requester_id].append(row)
    return [mine for mine in asked.values() if len({row.age_preference_target for row in mine}) == 2]


def answers_to_read(
    requests: Iterable[Any], persons: Sequence[DirectPerson], report: ImpossibilityReport
) -> set[AnswerKey]:
    """The stored answers `find_opposed_requests` needs: each note of a pair, and every field of a merged request.

    A note's own days stand only there. The request has the day the note was last read, often one day for all.
    A merged request has the words of one of its fields and does not say which.
    """
    pairs = _opposed_pairs(_in_force(requests, report), {p.campminder_person_id for p in persons})
    return {
        (row.requester_id, name)
        for pair in pairs
        for row in pair
        for fields in [_fields(row)]
        for name in fields
        if name in _NOTES or len(fields) > 1
    }


def _typed_in_behind(row: Any) -> dict[str, Any] | None:
    """What the sync kept of a request typed in by hand that it put behind this one."""
    behind = (_decoded(getattr(row, "metadata", None)) or {}).get("merged_sources") or []
    return next((source for source in behind if source.get("source_field") == SourceField.MANUAL), None)


def typed_in_to_read(requests: Iterable[Any], persons: Sequence[DirectPerson], report: ImpossibilityReport) -> set[str]:
    """The requests of a pair that staff merged a typed-in one into: what was written down stands on that one alone."""
    pairs = _opposed_pairs(_in_force(requests, report), {p.campminder_person_id for p in persons})
    return {
        row.id
        for pair in pairs
        for row in pair
        if SourceField.MANUAL in _fields(row)[1:] and _typed_in_behind(row) is None
    }


def _written(stamp: str | None) -> datetime | None:
    """When staff wrote a note line. The stamp is camp time already."""
    found = _STAMP.search(stamp or "")
    if not found:
        return None
    month, day, year, clock = found.groups()
    try:
        return datetime.strptime(f"{month} {day} {year} {clock or '12:00AM'}", "%b %d %Y %I:%M%p")
    except ValueError:
        return None


def _note_lines(name: str, note: str) -> list[Answer]:
    """Every line, the newest entry first and one without a day last: a later entry often takes an earlier one back.

    The signature closes an entry, so the lines above it have its day and stay in the order they were written.
    """
    lines: list[tuple[datetime | None, str]] = []
    when = None
    for line in reversed(parse_multi_staff_notes(note)):
        if line["timestamp"]:
            when = _written(line["timestamp"])
        if line["content"]:
            lines.append((when, line["content"]))
    lines.reverse()
    lines.sort(key=lambda line: line[0].isoformat() if line[0] else "", reverse=True)
    return [Answer(name, when.date().isoformat() if when else None, text) for when, text in lines]


def _typed_in_words(row: Any, typed_in: Mapping[str, str]) -> str:
    """What staff wrote down when they typed in what a family told them. The request's own text is only the app's."""
    if row.source_field == SourceField.MANUAL:
        note = getattr(row, "parse_notes", None)
    else:
        behind = _typed_in_behind(row)
        note = behind.get("parse_notes") if behind else typed_in.get(row.id)
    return "" if not note or note == _NO_NOTE else note


def _answers(row: Any, stored: Mapping[AnswerKey, str], typed_in: Mapping[str, str]) -> list[Answer]:
    own = row.source_field or ""
    made = pacific_day(row.created)
    words = row.original_text or getattr(row, "source_fragment", None) or ""
    found: list[Answer] = []
    notes: list[Answer] = []
    for name in _fields(row):
        kept = stored.get((row.requester_id, name), "")
        instead = words if name == own else ""
        if name in _NOTES:
            notes += _note_lines(name, kept) or [Answer(name, None, instead)]
        elif name == SourceField.MANUAL:
            # Behind another request its own day is not known here.
            day = made.isoformat() if made and name == own else None
            found.append(Answer(name, day, _typed_in_words(row, typed_in)))
        else:
            found.append(Answer(name, made.isoformat() if made else None, kept or instead))
    # Two notes behind one request: by day, whichever field a line stands in.
    return found + sorted(notes, key=lambda line: line.day or "", reverse=True)


def _side(
    row: Any, stored: Mapping[AnswerKey, str], unused: Collection[str], typed_in: Mapping[str, str] = _NONE
) -> Side:
    return Side(
        request_id=row.id,
        requester_cm_id=row.requester_id,
        requestee_cm_id=row.requestee_id or None,
        request_type=row.request_type,
        source_field=row.source_field or "",
        source_fields=_fields(row),
        direction=getattr(row, "age_preference_target", None) or None,
        fragment=getattr(row, "source_fragment", None) or None,
        answers=_answers(row, stored, typed_in),
        unused=row.id in unused,
        staff_touched=bool(getattr(row, "staff_touched", False)),
    )


def _pair_code(pair: Sequence[Any], unused: Collection[str], locked: Collection[int]) -> str:
    """What Optimize does with the pair, by the field the solver itself goes by. The first that fits."""
    apart = [row for row in pair if row.request_type == APART]
    together = [row for row in pair if row.request_type == TOGETHER]

    def family(rows: list[Any]) -> bool:
        return any(is_material_parent_request(row) for row in rows)

    def only_notes(rows: list[Any]) -> bool:
        return all(row.source_field in _NOTES for row in rows)

    # A run leaves a locked cabin as it is, and with it every request about a camper in there.
    if any(row.requester_id in locked or row.requestee_id in locked for row in pair):
        return "locked"
    if any(is_hard_separation(row.source_field or "", APART) for row in apart):
        return "hard_apart"
    if any(row.id in unused for row in pair):
        return "neither"
    if family(together) and only_notes(apart):
        return "likely_together"
    if family(apart) and only_notes(together):
        return "likely_apart"
    return "one_of_two"


def _ages_code(mine: Sequence[Any], material: Collection[str]) -> str:
    """The family's request counts, on the form or typed in by hand, the others never do. With a friend of theirs who can
    be placed it does not either."""
    counted = {row.age_preference_target for row in mine if row.id in material}
    return {0: "none_counts", 1: "form_counts"}.get(len(counted), "one_of_two")


def find_opposed_requests(
    requests: Sequence[Any],
    persons: Sequence[DirectPerson],
    report: ImpossibilityReport,
    *,
    answers: Mapping[AnswerKey, str],
    typed_in: Mapping[str, str] = _NONE,
    friend_groups: Iterable[Collection[int]] = (),
    cabin_of: Mapping[int, str] | None = None,
    locked: Collection[int] = (),
    all_gender: Collection[int] = (),
) -> OpposedRequests:
    """One entry per pair of campers, however many requests, and one per camper asked older and younger.

    ``requests`` are the raw request rows of the board. ``report`` is the whole one, before
    `filter_immaterial_requests`. ``answers`` holds what `answers_to_read` names, ``typed_in`` what staff wrote
    down for those of `typed_in_to_read`, ``locked`` the campers in locked cabins, ``all_gender`` those in an all-gender
    session.
    """
    roster = {p.campminder_person_id: p for p in persons}
    cabins = cabin_of or {}
    unused = {item.request_id for item in report.flat if item.reason_code == "self_conflict"}
    rows = _in_force(requests, report)
    groups = [set(group) for group in friend_groups]

    def camper(cm_id: int) -> OpposedCamper:
        p = roster[cm_id]
        name = f"{p.first_name} {p.last_name}".strip()
        return OpposedCamper(cm_id, name, p.grade, p.gender, cabins.get(cm_id))

    pairs: list[OpposedPair] = []
    for pair in _opposed_pairs(rows, roster):
        asks = [row.requester_id for row in pair]
        both = {row.requester_id for row in pair} | {row.requestee_id for row in pair}
        # The camper on whose record most of it stands comes first.
        campers = sorted((camper(c) for c in both), key=lambda c: (-asks.count(c.cm_id), c.grade, c.name))
        pairs.append(
            OpposedPair(
                campers=campers,
                sides=[
                    _side(row, answers, unused, typed_in) for row in sorted(pair, key=lambda r: r.request_type == APART)
                ],
                code=_pair_code(pair, unused, locked),
                to_settle=any(set(_fields(row)) - _NOTES for row in pair if row.request_type == APART),
                friend_group=next((len(group) for group in groups if both <= group), None),
            )
        )
    pairs.sort(key=lambda p: (_ORDER.index(p.code), min(c.grade for c in p.campers), [c.name for c in p.campers]))

    by_person: defaultdict[int, list[Any]] = defaultdict(list)
    for row in requests:
        # A run drops every request about a camper in a locked cabin, so such a friend does not come before an age.
        if row.requester_id not in locked and row.requestee_id not in locked:
            by_person[row.requester_id].append(row)
    material = compute_material_request_ids(by_person, {item.request_id for item in report.flat})
    ages: list[OpposedAges] = []
    for mine in _opposed_ages(rows, roster):
        # A run leaves a locked cabin as it is, and enrolment alone fills an all-gender one.
        is_placed = mine[0].requester_id not in locked and mine[0].requester_id not in all_gender
        code = _ages_code(mine, material) if is_placed else "none_counts"
        familys = [row for row in mine if is_material_parent_request(row)]
        # The form, then what was typed in by hand, then the others: the order a run has them in.
        in_order = sorted(mine, key=lambda row: (row not in familys, row.source_field == SourceField.MANUAL))
        ages.append(
            OpposedAges(
                camper=camper(mine[0].requester_id),
                sides=[_side(row, {}, ()) for row in in_order],
                code=code,
                friend_first=is_placed and code == "none_counts" and bool(familys),
            )
        )
    ages.sort(key=lambda a: (a.code == "form_counts", a.camper.grade, a.camper.name))
    return OpposedRequests(pairs, ages)
