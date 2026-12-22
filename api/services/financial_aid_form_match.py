"""Which of the three clues a person shares with an adult aid form response: name, birthdate, email.

The hourly pull matches responses in Go (pocketbase/aidform/match.go). Link…'s "Someone else" search finds people that
match never scored, so their clues are read here, on the server, by the same rules: only the clue's name goes to the
browser, never the birthdate or email it was read from. Change one reading and change both
(test_financial_aid_form_match.py holds match_test.go's cases).
"""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass
from datetime import date
from typing import Final

SIGNAL_NAME: Final = "name"
SIGNAL_BIRTHDATE: Final = "birthdate"
SIGNAL_EMAIL: Final = "email"

_DAY: Final = re.compile(r"\d{4}-\d{2}-\d{2}")
_NAME_PUNCTUATION: Final = str.maketrans(dict.fromkeys(',.;:()"', " "))


@dataclass(frozen=True)
class PersonEvidence:
    """What CampMinder holds about a person that a response can be matched on."""

    first: str
    preferred: str
    last: str
    birthdate: str  # YYYY-MM-DD, "" when CampMinder has none
    emails: tuple[str, ...]  # the primary one first


def _fold(text: str) -> str:
    """jotform.Fold: accents dropped, lower case, single spaces."""
    bare = "".join(c for c in unicodedata.normalize("NFKD", text) if unicodedata.category(c) != "Mn")
    return " ".join(unicodedata.normalize("NFC", bare).lower().split())


def _surname(text: str) -> str:
    return " ".join(_fold(text).replace("-", " ").split())


def _name_hit(typed: str, person: PersonEvidence) -> bool:
    """Any first/last boundary of the typed name: the last part is the surname, or one word of a two-part one; the
    first part is the first or preferred name."""
    tokens = _fold(typed.translate(_NAME_PUNCTUATION)).split()
    want = _surname(person.last)
    if not want:
        return False
    parts = want.split()
    firsts = {_surname(person.first), _surname(person.preferred)} - {""}
    for k in range(1, len(tokens)):
        last = _surname(" ".join(tokens[k:]))
        last_hit = last == want or (len(parts) > 1 and last in parts)
        if last_hit and _surname(" ".join(tokens[:k])) in firsts:
            return True
    return False


def _day(typed: str) -> str:
    text = typed.strip()
    if not _DAY.fullmatch(text):
        return ""
    try:
        date.fromisoformat(text)
    except ValueError:
        return ""
    return text


def match_signals(name: str, birthdate: str, email: str, person: PersonEvidence) -> list[str]:
    """The clues the response's typed name and birthdate and its respondent email share with `person`."""
    signals: list[str] = []
    if _name_hit(name, person):
        signals.append(SIGNAL_NAME)
    born = _day(birthdate)
    if born and person.birthdate[:10] == born:
        signals.append(SIGNAL_BIRTHDATE)
    address = _fold(email)
    if "@" in address and address in {_fold(e) for e in person.emails}:
        signals.append(SIGNAL_EMAIL)
    return signals
