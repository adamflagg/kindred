"""Campers whose full name stands in an answer, but for whom no request was made of it.

Each waits for staff in Pending, unless any answer has a request for the camper already, whatever became of it. What the
words ask for is not judged: the camper may be a friend, someone to keep apart, or only mentioned (owner, 2027-01-01).
Staff's "not bunk with" answer has its own rule (staffs_field_answers.py).
"""

import re
from collections.abc import Iterable, Iterator, Sequence
from dataclasses import dataclass
from functools import lru_cache
from typing import Any

from ..core.models import ParsedRequest, ParseRequest, Person, RequestType
from ..disposition.stale_note import is_stale_dated_note
from ..services.staff_note_parser import parse_multi_staff_notes
from ..shared.constants import ONLY_NAMED, SourceField
from ..shared.name_utils import spellings
from ..shared.nickname_groups import find_nickname_variations, is_nickname_of

# Staff's "not bunk with" is left out on purpose, and the dropdown names nobody
ANSWERS_WITH_NAMES = (SourceField.BUNK_REQUEST_FORM, SourceField.BUNKING_NOTES, SourceField.INTERNAL_NOTES)

_spelled = lru_cache(maxsize=8192)(spellings)

# 'Cedric "Ced" Lomax' and "Cedric (Ced) Lomax" name Ced Lomax. A single quote joins a name already (name_utils).
_AROUND_A_NICKNAME_RE = re.compile(r"[\"\u201c\u201d()]")
# Where one entry of a note ends and the next begins
_ENTRY_RE = re.compile(r"\n|\s\|\s")


@dataclass(frozen=True)
class Named:
    """A full name in a text."""

    campers: tuple[int, ...]  # more than one when several have the name
    name: str


@lru_cache(maxsize=4096)
def _nicknames(first: str) -> tuple[str, ...]:
    """Not every name that shares a short form: a Christina is no Christopher."""
    return tuple(name for name in find_nickname_variations(first) if is_nickname_of(first, name))


def _plain(name: str | None) -> str:
    """Without quotes and brackets: CampMinder has preferred names like '"Ced"'."""
    return " ".join(_AROUND_A_NICKNAME_RE.sub(" ", name or "").split())


def _first_names(person: Person) -> Iterator[tuple[str, bool]]:
    """What the camper may be called, and whether that is a nickname nobody told us."""
    own = [name for name in map(_plain, (person.first_name, person.preferred_name)) if name]
    called = dict.fromkeys([*own, *(name.split()[0] for name in own)])  # "Mary" for "Mary Kate"
    yield from ((name, False) for name in called)
    yield from ((name.title(), True) for first in called for name in _nicknames(first))


def who_is_named(text: str, people: Iterable[Person]) -> list[Named]:
    """The people whose first name or nickname stands right before their full last name, in the order of the text.

    The longest name first, so that "Quiana Voss-Huckaby" does not name a Quiana Voss as well. A nickname counts only
    when nobody goes by that name.
    """
    whole = spellings(_AROUND_A_NICKNAME_RE.sub(" ", text))
    names: dict[tuple[str, str], tuple[str, dict[bool, list[int]]]] = {}
    for person in people:
        family = _plain(person.last_name)
        if not family or not any(last in whole[i] for i, last in enumerate(_spelled(family))):
            continue
        for first, guessed in _first_names(person):
            name = f"{first} {family}"
            _, campers = names.setdefault(_spelled(name), (name, {False: [], True: []}))
            if len(first) > 1 and person.cm_id not in campers[guessed]:
                campers[guessed].append(person.cm_id)

    rest = list(whole)
    found: dict[tuple[int, ...], tuple[int, str]] = {}
    for spelled, (name, campers) in sorted(names.items(), key=lambda one: -len(one[0][0])):
        meant = tuple(campers[False] or campers[True])
        for i, one in enumerate(spelled):
            if meant and one in rest[i]:
                place = whole[i].find(one)
                found[meant] = min(found.get(meant, (place, name)), (place, name))
                rest = [left.replace(also, " | ") for left, also in zip(rest, spelled, strict=True)]
                break
    return [Named(campers, name) for campers, (_, name) in sorted(found.items(), key=lambda one: one[1][0])]


def campers_left_out(
    text: str, asked: Sequence[tuple[str | None, int | None]], people: Sequence[Person]
) -> list[Named]:
    """The people named in full in the text whom none of the requests made of it is for.

    Args:
        asked: The name of each request and the camper it was matched with. A first or last name alone stands for one
            of those named, the matched one if that is one of them.
    """
    left = who_is_named(text, people)
    if not left:
        return []
    in_part: list[set[str]] = []
    for name, camper in asked:
        ids = {camper, *(one for named in who_is_named(name or "", people) for one in named.campers)}
        if meant := [named for named in left if ids & {*named.campers}]:
            left = [named for named in left if named not in meant]
        elif ids == {camper}:
            in_part.append({*_spelled(name or "")[0].split()} - {"|"})
    for words in in_part:
        stands_for = next((n for n in left if words and words <= {*_spelled(n.name)[0].split()}), None)
        left = [named for named in left if named is not stands_for]
    return left


def is_asked_for(named: Named, asked: Iterable[tuple[str | None, int | None]], people: Sequence[Person]) -> bool:
    """Whether one of the requests is for the camper, by the match or by the full name it was made for."""
    return any(
        {camper, *(one for n in who_is_named(name or "", people) for one in n.campers)} & {*named.campers}
        for name, camper in asked
    )


def _as_written(name: str, text: str) -> str:
    """The name as the text has it, which is what the Requests page marks. Empty when it is spelled differently."""
    words = (re.escape(word) for word in re.findall(r"\w+", name))
    opened = r"[(\"'\u2018\u201c](?=\w+[)\"'\u2019\u201d])"  # the one before a nickname, as in "(Ced) Lomax"
    found = re.search(rf"(?:{opened}|(?<!\w)){r'[\W_]*'.join(words)}(?!\w)", text, re.IGNORECASE)
    return found[0] if found else ""


def request_for_staff(answer: ParseRequest, name: str, position: int) -> ParsedRequest:
    return ParsedRequest(
        raw_text=answer.request_text,
        request_type=RequestType.BUNK_WITH,
        target_name=name,
        age_preference=None,
        source_field=answer.field_name,
        confidence=0.0,
        csv_position=position,
        metadata={"source_fragment": _as_written(name, answer.request_text), ONLY_NAMED: True},
    )


def current_text(answer: ParseRequest, year: int) -> str:
    """The answer without the entries of a note that are too old to count (stale_note.py).

    The dates staff sign a bunking note with are cut from its text before the AI reads it, so they come from the original.
    """
    if is_stale_dated_note(answer.field_name, answer.request_text, year, staff_metadata=answer.staff_metadata):
        return ""
    notes: list[dict[str, Any]] = [{"content": answer.request_text}]
    if answer.field_name == SourceField.BUNKING_NOTES:
        notes = parse_multi_staff_notes(answer.row_data.get(answer.field_name)) or notes
    return "\n".join(
        entry
        for note in notes
        for entry in _ENTRY_RE.split(note["content"])
        if not is_stale_dated_note(answer.field_name, entry, year, staff_metadata=note)
    )
