"""FA program answer -> CampMinder session (campership sub-project 5, spec 9.1).

REGISTRATION FIRST (owner ruling 2026-09-27). The program question the family
answered (summer, family camp or B*Mitzvah) only says WHICH PROGRAM. The
camper's (or, for family camp, the household's) registration decides the
session, and only an ENROLLED registration (status_id 2) counts: waitlisted,
applied, cancelled and the rest never set one. The form's options are
hand-maintained labels ("Starter Camp" covers two sessions, one in-training
option covers two), so their text is not trusted to name a session.

For family camp an enrolled Adult Reg session (`family_adult`, kindred#3213) counts as
the weekend its parent_id names, so an adult-only household's request lands on that
weekend; an unpaired one names none. Among the enrolled sessions of the answer's program:

  * exactly one  -> it resolves, method "enrollment";
  * two or more  -> the option text breaks the tie among THOSE sessions only:
                    the exact tier (normalised text == normalised name), else
                    the contains tier (the text inside the name on word
                    boundaries; "Session 2" is never inside "Session 2a").
                    Exactly one hit resolves, method "enrollment_text";
                    otherwise UNMATCHED, listing the enrolled sessions;
  * none         -> UNMATCHED with no candidates.

A session Manage > Registration marked cancelled is never a candidate (owner, 377), though its people may still read
enrolled in CampMinder: a new answer resolves among the rest. `session_named_by` still names it: it is what they wrote. A request already on one is the planner's to keep
(financial_aid_intake_plan._session_choice).

There is never a first-match or a default, and only sessions of the answer's
own program are candidates, so a summer answer can never land on a
family-camp weekend. `session_named_by` reports the one session the text
names on its own, so staff see when registration and answer differ.

TEEN WINTER RETREAT BY NAME (OD-19, owner 2026-12-08), from
TWR_BY_NAME_FIRST_SEASON (2027). TWR (`teen`) is its own session
group, in December, but the summer form lists it as an option and covers it,
so it stays a summer session type (the filing bucket, Rules, staff's re-point).
As a CANDIDATE, though, a TWR session counts for an answer only when the
answer's text names it (the exact or contains tier above); otherwise it is
left out. "Specialist and Counselor In-Training" with SCIT and TWR enrolled
then resolves to SCIT instead of staying unmatched between them, and TWR has
no request until its own aid form answer, or staff, make one: an amount typed
at registration never does (owner 2026-12-25). Before 2027 nothing moves: TWR
stays an ordinary candidate.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Mapping, Sequence
from types import MappingProxyType
from typing import Final

from api.services.financial_aid_intake_types import (
    OPTION_TEXT_MAX_LENGTH,
    PROGRAM_ADULT_WEEKEND,
    PROGRAM_BMITZVAH,
    PROGRAM_FAMILY_CAMP,
    PROGRAM_SUMMER,
    RESOLUTION_UNMATCHED,
    SessionResolution,
    SessionRow,
)
from api.utils.session_metrics import SUMMER_PROGRAM_SESSION_TYPES, SUMMER_TEEN_TYPES

PROGRAM_SESSION_TYPES: Final[Mapping[str, frozenset[str]]] = MappingProxyType(
    {
        PROGRAM_SUMMER: frozenset({*SUMMER_PROGRAM_SESSION_TYPES, *SUMMER_TEEN_TYPES, "teen"}),
        PROGRAM_FAMILY_CAMP: frozenset({"family"}),  # Adult Reg counts via its weekend: counted_enrollments
        PROGRAM_BMITZVAH: frozenset({"bmitzvah"}),
        PROGRAM_ADULT_WEEKEND: frozenset({"adult"}),
    }
)

FAMILY_ADULT: Final = "family_adult"
TWR_SESSION_TYPE: Final = "teen"
TWR_BY_NAME_FIRST_SEASON: Final = 2027

_QUOTES: Final = str.maketrans({"‘": "'", "’": "'", "`": "'", "´": "'", "“": '"', "”": '"'})
_SPACES: Final = re.compile(r"\s+")


def normalize_option_text(text: str) -> str:
    """The option's key: typographic variants folded. Clipped to the length
    aid_requests.program_option_key holds, since NFKC can lengthen text that was
    clipped to that length already."""
    folded = unicodedata.normalize("NFKC", text).translate(_QUOTES).casefold()
    return _SPACES.sub(" ", folded).strip()[:OPTION_TEXT_MAX_LENGTH]


def _contains(haystack: str, needle: str) -> bool:
    return re.search(rf"(?<!\w){re.escape(needle)}(?!\w)", haystack) is not None


def _in_program(program_key: str, sessions: Sequence[SessionRow]) -> list[SessionRow]:
    return [s for s in sessions if s.session_type in PROGRAM_SESSION_TYPES[program_key]]


def _running(program_key: str, sessions: Sequence[SessionRow]) -> list[SessionRow]:
    return [s for s in _in_program(program_key, sessions) if not s.cancelled]


def signed_up_for(program_key: str, sessions: Sequence[SessionRow], enrolled: frozenset[int]) -> bool:
    """Whether any of these registrations is for the program, one for a cancelled session too: a family that signed up
    keeps its request though nothing is left to resolve it to."""
    counted = counted_enrollments(program_key, sessions, enrolled)
    return any(s.cm_id in counted for s in _in_program(program_key, sessions))


def _named(option_text: str, sessions: Sequence[SessionRow]) -> tuple[int, ...]:
    """The sessions the option text names: the exact tier, else the contains tier."""
    key = normalize_option_text(option_text)
    if not key:
        return ()
    names = {s.cm_id: normalize_option_text(s.name) for s in sessions}
    for found in (
        {cm_id for cm_id, name in names.items() if name == key},
        {cm_id for cm_id, name in names.items() if _contains(name, key)},
    ):
        if found:
            return tuple(sorted(found))
    return ()


def session_named_by(option_text: str, program_key: str, sessions: Sequence[SessionRow]) -> int:
    """The one in-program session the option text names on its own, or 0 when it names
    none or several. Information only: registration decides the session."""
    named = _named(option_text, _in_program(program_key, sessions))
    return named[0] if len(named) == 1 else 0


def counted_session(session_cm_id: int, sessions: Mapping[int, SessionRow]) -> int:
    """The session aid counts this one as: an Adult Reg session (`family_adult`) counts as the Family Camp weekend its
    parent_id names, since that is where its guests' requests are (owner ruling 2026-10-14). Any other session, and an
    Adult Reg one paired with no weekend (parent 0), is itself. `sessions` is the season's, by CampMinder id."""
    session = sessions.get(session_cm_id)
    if session is not None and session.session_type == FAMILY_ADULT and session.parent_cm_id > 0:
        return session.parent_cm_id
    return session_cm_id


def counted_enrollments(program_key: str, sessions: Sequence[SessionRow], enrolled: frozenset[int]) -> frozenset[int]:
    """The enrolled sessions as the program counts them. For family camp an Adult Reg
    enrollment (`family_adult`, kindred#3213, owner ruling 2026-10-14) counts as the
    weekend its parent_id names, so an adult-only household resolves to that weekend.
    An unpaired one (parent 0) names no weekend and is never itself the answer. The
    household builder records this set too, so the planner never reads the weekend
    as one the household is `not_enrolled` in."""
    if program_key != PROGRAM_FAMILY_CAMP:
        return enrolled
    by_id = {s.cm_id: s for s in sessions}
    return enrolled | {counted_session(sid, by_id) for sid in enrolled}


def _candidate(option_text: str, session: SessionRow, year: int) -> bool:
    """TWR by name (module docstring): from 2027 a TWR session is a candidate only when the text names it."""
    if session.session_type != TWR_SESSION_TYPE or year < TWR_BY_NAME_FIRST_SEASON:
        return True
    return bool(_named(option_text, (session,)))


def resolve_session(
    option_text: str,
    program_key: str,
    sessions: Sequence[SessionRow],
    enrolled_session_ids: frozenset[int],
    *,
    year: int,
) -> SessionResolution:
    """The answer's session for season `year` (module docstring); the season decides only TWR by name."""
    counted = counted_enrollments(program_key, sessions, enrolled_session_ids)
    in_program = [s for s in _running(program_key, sessions) if s.cm_id in counted and _candidate(option_text, s, year)]
    candidates = tuple(sorted(s.cm_id for s in in_program))
    if len(candidates) == 1:
        return SessionResolution(candidates[0], "enrollment", candidates)
    named = _named(option_text, in_program)
    if len(named) == 1:
        return SessionResolution(named[0], "enrollment_text", candidates)
    return SessionResolution(0, RESOLUTION_UNMATCHED, candidates)


def resolve_adult_session(sessions: Sequence[SessionRow], enrolled_session_ids: frozenset[int]) -> SessionResolution:
    """WW-FA names no weekend, so the adult's own ENROLLED weekend is the only source. The
    builder still creates the request for an adult who is only waitlisted or applied; it
    stays unmatched until they enroll."""
    candidates = tuple(
        sorted(s.cm_id for s in _running(PROGRAM_ADULT_WEEKEND, sessions) if s.cm_id in enrolled_session_ids)
    )
    if len(candidates) == 1:
        return SessionResolution(candidates[0], "enrollment", candidates)
    return SessionResolution(0, RESOLUTION_UNMATCHED, candidates)
