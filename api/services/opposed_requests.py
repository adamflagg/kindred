"""Requests that go against each other: two campers asked for together and apart, one camper asked older and younger.

The one place that finds them. It reads nothing and knows no screen, so every screen that lists them can call it.

It only tells. What `self_conflict` (bunking/solver/constraints) returns is thrown out of the run, so that one stays
narrow on purpose; this list may be wide, because nothing it finds changes who is matched or placed.
"""

from __future__ import annotations

import hashlib
import json
import re
from collections import defaultdict
from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

from bunking.camp_time import pacific_day
from bunking.models_v2 import DirectPerson
from bunking.satisfaction.bucket import compute_material_request_ids
from bunking.satisfaction.request_registry import is_hard_separation
from bunking.solver.impossibility import ImpossibilityReport
from bunking.sync.bunk_request_processor.services.staff_note_parser import parse_multi_staff_notes
from bunking.sync.bunk_request_processor.shared.constants import SourceField, strip_na_prefix

TOGETHER = "bunk_with"
APART = "not_bunk_with"
AGE = "age_preference"

_NOTES = frozenset({SourceField.BUNKING_NOTES, SourceField.INTERNAL_NOTES})
_ORDER = ("hard_apart", "neither", "one_of_two", "likely_together", "likely_apart", "locked")
_STAMP = re.compile(r"([A-Za-z]{3})[a-z]*\s+(\d{1,2})\s+(\d{4})(?:\s+(\d{1,2}:\d{2}[AP]M))?")

# (the camper asked about, the field): one answer as CampMinder holds it.
AnswerKey = tuple[int, str]
# Two campers, the lower id first.
CamperPair = tuple[int, int]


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
    # Optimize throws it out, because the same family's form says the opposite.
    unused: bool
    staff_touched: bool


@dataclass(frozen=True)
class Left:
    """Who left a pair as it is, and the West Coast day."""

    by: str
    day: str | None


@dataclass(frozen=True)
class LeftPair(Left):
    """A stored decision to leave a pair as it is. It holds as long as both sides say what they said then."""

    said: str


@dataclass
class OpposedPair:
    campers: list[OpposedCamper]
    sides: list[Side]
    # What Optimize will do, see `_pair_code`.
    code: str
    # A form, staff's field or a request typed by staff says apart. Only notes saying it is advice.
    to_settle: bool
    # How many campers the friend group has that holds both.
    friend_group: int | None
    # What the two sides say, see `_said`. Stored with "Leave both".
    said: str
    # Staff left it as it is, and nothing but a note has changed since.
    left: Left | None


@dataclass
class OpposedAges:
    camper: OpposedCamper
    sides: list[Side]
    code: str
    # Neither counts because the form also names a friend who can be placed.
    friend_first: bool


@dataclass
class OpposedRequests:
    pairs: list[OpposedPair] = field(default_factory=list)
    ages: list[OpposedAges] = field(default_factory=list)


def _fields(row: Any) -> list[str]:
    """Every field the request stands for, its own first. Only a merged request has the list."""
    own = row.source_field or ""
    behind = getattr(row, "source_fields", None) or []
    if isinstance(behind, str):  # older rows hold the list as text
        try:
            behind = json.loads(behind)
        except ValueError:
            behind = []
    return [own, *(name for name in behind if name != own)]


def _in_force(requests: Iterable[Any], report: ImpossibilityReport) -> list[Any]:
    """Approved, not merged away and possible. One that only clashes with its own family's form stays in."""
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


def _answers(row: Any, stored: Mapping[AnswerKey, str]) -> list[Answer]:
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
        else:
            found.append(Answer(name, made.isoformat() if made else None, kept or instead))
    # Two notes behind one request: by day, whichever field a line stands in.
    return found + sorted(notes, key=lambda line: line.day or "", reverse=True)


def _side(row: Any, stored: Mapping[AnswerKey, str], unused: Collection[str]) -> Side:
    return Side(
        request_id=row.id,
        requester_cm_id=row.requester_id,
        requestee_cm_id=row.requestee_id or None,
        request_type=row.request_type,
        source_field=row.source_field or "",
        source_fields=_fields(row),
        direction=getattr(row, "age_preference_target", None) or None,
        fragment=getattr(row, "source_fragment", None) or None,
        answers=_answers(row, stored),
        unused=row.id in unused,
        staff_touched=bool(getattr(row, "staff_touched", False)),
    )


def _words(answer: Answer) -> str:
    """An answer's words for `_said`: without what differs between two readings of the same answer."""
    if answer.source_field == SourceField.MANUAL:
        return ""
    words = " ".join(answer.text.split())
    if answer.source_field == SourceField.BUNK_REQUEST_FORM:
        # A request's own text has lost the form's "N/A," already, the stored answer of a merged one has not.
        words = strip_na_prefix(words) or words
    return words.casefold()


def _said(sides: Iterable[Side]) -> str:
    """What the two sides say, as one short code: the same answers read again give the same one.

    Its parts are every answer that is not a note: the camper asked about, together or apart, the field, the words.
    Not in it is what reading an answer again can change: ids, days, the marked part, how many requests were made or
    merged, their order, spaces and letter case. A note is advice, so it never counts. A request typed by staff has no
    words of theirs. A code and not the words, so that no family's words stand in one more table.
    """
    said = {
        (side.requester_cm_id, side.request_type, answer.source_field, _words(answer))
        for side in sides
        for answer in side.answers
        if answer.source_field not in _NOTES
    }
    return hashlib.sha256(json.dumps(sorted(said)).encode()).hexdigest()


def _left(campers: Collection[int], said: str, left_pairs: Mapping[CamperPair, LeftPair]) -> Left | None:
    low, high = sorted(campers)
    kept = left_pairs.get((low, high))
    return Left(kept.by, kept.day) if kept and kept.said == said else None


def _pair_code(pair: Sequence[Any], unused: Collection[str], locked: Collection[int]) -> str:
    """What Optimize does with the pair, by the field the solver itself goes by. The first that fits."""
    apart = [row for row in pair if row.request_type == APART]
    together = [row for row in pair if row.request_type == TOGETHER]

    def form(rows: list[Any]) -> bool:
        return any(row.source_field == SourceField.BUNK_REQUEST_FORM for row in rows)

    def only_notes(rows: list[Any]) -> bool:
        return all(row.source_field in _NOTES for row in rows)

    # A run leaves a locked cabin as it is, and with it every request about a camper in there.
    if any(row.requester_id in locked or row.requestee_id in locked for row in pair):
        return "locked"
    if any(is_hard_separation(row.source_field or "", APART) for row in apart):
        return "hard_apart"
    if any(row.id in unused for row in pair):
        return "neither"
    if form(together) and only_notes(apart):
        return "likely_together"
    if form(apart) and only_notes(together):
        return "likely_apart"
    return "one_of_two"


def _ages_code(mine: Sequence[Any], material: Collection[str]) -> str:
    """The form's wish counts, the others never do. With a friend on the form who can be placed it does not either."""
    counted = {row.age_preference_target for row in mine if row.id in material}
    return {0: "none_counts", 1: "form_counts"}.get(len(counted), "one_of_two")


def find_opposed_requests(
    requests: Sequence[Any],
    persons: Sequence[DirectPerson],
    report: ImpossibilityReport,
    *,
    answers: Mapping[AnswerKey, str],
    friend_groups: Iterable[Collection[int]] = (),
    cabin_of: Mapping[int, str] | None = None,
    locked: Collection[int] = (),
    left_pairs: Mapping[CamperPair, LeftPair] | None = None,
) -> OpposedRequests:
    """One entry per pair of campers, however many requests, and one per camper asked older and younger.

    ``requests`` are the raw request rows of the board. ``report`` is the whole one, before
    `filter_immaterial_requests`. ``answers`` holds what `answers_to_read` names, ``locked`` the campers in locked cabins,
    ``left_pairs`` what staff left as it is on this board, in any scenario.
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
        sides = [_side(row, answers, unused) for row in sorted(pair, key=lambda r: r.request_type == APART)]
        said = _said(sides)
        pairs.append(
            OpposedPair(
                campers=campers,
                sides=sides,
                code=_pair_code(pair, unused, locked),
                to_settle=any(set(_fields(row)) - _NOTES for row in pair if row.request_type == APART),
                friend_group=next((len(group) for group in groups if both <= group), None),
                said=said,
                left=_left(both, said, left_pairs or {}),
            )
        )
    pairs.sort(key=lambda p: (_ORDER.index(p.code), min(c.grade for c in p.campers), [c.name for c in p.campers]))

    by_person: defaultdict[int, list[Any]] = defaultdict(list)
    for row in requests:
        by_person[row.requester_id].append(row)
    material = compute_material_request_ids(by_person, {item.request_id for item in report.flat})
    ages: list[OpposedAges] = []
    for mine in _opposed_ages(rows, roster):
        code = _ages_code(mine, material)
        forms = [row for row in mine if row.source_field == SourceField.BUNK_REQUEST_FORM]
        ages.append(
            OpposedAges(
                camper=camper(mine[0].requester_id),
                sides=[_side(row, {}, ()) for row in sorted(mine, key=lambda row: row not in forms)],
                code=code,
                friend_first=code == "none_counts" and bool(forms),
            )
        )
    ages.sort(key=lambda a: (a.code == "form_counts", a.camper.grade, a.camper.name))
    return OpposedRequests(pairs, ages)
