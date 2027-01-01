"""One answer to "the same session in another season", for every program (spec: session lineages §3).

CampMinder ids are not stable: a summer session is renamed and gets a new id, a weekend keeps an id but is renumbered,
an id is reused by another program. A lineage is the stable name for "the same session" across seasons; the
`session_lineages` table (staff data; the database is its master copy) holds only the exceptions, and this module
reads it. Pure: it takes rows and sessions and does no I/O, so every consumer (the metrics services, the solver
input, the lodging card, the semantic checker) gets the same answer. `tests/fixtures/session_lineage_cases.json` pins it
case by case.

Scope. `main, embedded, quest, scit, tli, teen, bmitzvah, family, adult` are lineages. `ag` and `family_adult` fold into a
parent session (they ride with `parent_id`, not a lineage); `hebrew`, `school`, `other` are out of scope. A RETIRED
session (`retired_at` set: CampMinder stopped returning it) is out of scope too: it is never a target, never inherited
from, never audited. None of them has a lineage.

`lineage_of(year, cm_id)` reads, in this order:

  1. a row for `(year, cm_id)`: its key and role, at position `lineage_season or year`;
  2. else the same `cm_id` as a scope session of the SAME `session_type` in `year - 1`: inherit its key, role
     `member`, position `year` (a kept id carries a named lineage forward with no row; the same-type condition keeps
     an id CampMinder reuses for another program apart);
  3. else `ID:<cm_id>`, `member`, position `year`.

Inheritance never crosses a season where the id is absent (or retired): the id's lineage starts over there. An unrowed
id that returns after a gap therefore resolves to the same `ID:<cm_id>` key on both sides, each at its own year, so
`prior` over the gap is empty while `same_session_in` still finds the earlier run. `lineage_season` is used only for a
winter retreat filed one season later than the winter it belongs to; no row joins a gap. There is no theme dimension
(Family Camp chains by number only; a `theme` key in a record is ignored).
`same_session_in` looks at every scope session of the lineage whose POSITION is the asked season, and the sessions it
returns carry their own `year`, which can differ from the season asked (a January retreat filed one season later):
consumers read each result's own `(year, cm_id)`, never `year = season`. Several results are parts of one lineage-season
and are summed.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from typing import Any, Final

# Types that are a lineage. `main` and `embedded` are the summer sessions; the rest are single-program lineages.
SCOPE_TYPES: Final[frozenset[str]] = frozenset(
    {"main", "embedded", "quest", "scit", "tli", "teen", "bmitzvah", "family", "adult"}
)
# Types that fold into a parent session and are never a lineage of their own.
FOLD_TYPES: Final[frozenset[str]] = frozenset({"ag", "family_adult"})

ROLE_MEMBER: Final = "member"
ROLE_PART: Final = "part"
ROLE_PLACEHOLDER: Final = "placeholder"
ROLE_DUPLICATE: Final = "duplicate"
# The roles a session pairs as, and is paired to. A placeholder or duplicate is an empty shell: it asks for nothing
# and is never a target (but a later kept id still inherits its key; see `lineage_of`).
TARGET_ROLES: Final[frozenset[str]] = frozenset({ROLE_MEMBER, ROLE_PART})

ID_KEY_PREFIX: Final = "ID:"

# Length tolerance: a session over this many nights on both sides may differ by up to LONG_TOLERANCE_NIGHTS (a
# season-long program runs 271-273 by the calendar); anything shorter must match exactly.
LONG_SESSION_NIGHTS: Final = 100
LONG_TOLERANCE_NIGHTS: Final = 2

_NO_DATE: Final = "9999-99-99"


@dataclass(frozen=True)
class LineageRow:
    """One `session_lineages` row, as the resolver reads it (a blank `lineage_season` is None)."""

    year: int
    session_cm_id: int
    lineage_key: str
    role: str = ROLE_MEMBER
    lineage_season: int | None = None
    note: str = ""


@dataclass(frozen=True)
class Lineage:
    """What a session is in its lineage: the key, its role, the season it occupies in the chain."""

    key: str
    role: str
    position: int


def _field(record: Any, name: str) -> Any:
    if isinstance(record, Mapping):
        return record.get(name)
    return getattr(record, name, None)


def _blank_int(value: Any) -> int | None:
    """A stored number where 0 / None / '' mean 'not set'."""
    if value is None or value == "":
        return None
    return int(float(value)) or None


def rows_from_records(records: Iterable[Any]) -> list[LineageRow]:
    """`session_lineages` records (PocketBase records, namespaces or dicts) as rows.

    A blank `lineage_season` (0, None, '' or '0': PocketBase stores an unset number as 0, the direct-SQLite read may
    give NULL) reads as None. A `theme` key, if a record still carries one, is ignored.
    """
    return [
        LineageRow(
            year=int(float(_field(record, "year"))),
            session_cm_id=int(float(_field(record, "session_cm_id"))),
            lineage_key=str(_field(record, "lineage_key")),
            role=str(_field(record, "role") or ROLE_MEMBER),
            lineage_season=_blank_int(_field(record, "lineage_season")),
            note=str(_field(record, "note") or ""),
        )
        for record in records
    ]


def _day(value: Any) -> date | None:
    """The date part of an ISO date or a PocketBase `YYYY-MM-DD HH:MM:SS.sssZ`, None when blank or unreadable."""
    text = str(value or "").strip()
    try:
        return date.fromisoformat(text[:10])
    except ValueError:
        return None


def _is_retired(session: Any) -> bool:
    return bool(str(getattr(session, "retired_at", "") or "").strip())


def _longest_nights(sessions: Sequence[Any]) -> int | None:
    """The most nights any dated session in `sessions` runs, None when none has both dates."""
    longest: int | None = None
    for session in sessions:
        start, end = _day(getattr(session, "start_date", None)), _day(getattr(session, "end_date", None))
        if start is None or end is None:
            continue
        nights = (end - start).days
        longest = nights if longest is None else max(longest, nights)
    return longest


def session_order(session: Any) -> tuple[str, int, int]:
    """Start date (its date part; undated last), then cm_id, then year: a stable order for parts."""
    start = _day(getattr(session, "start_date", None))
    return (start.isoformat() if start else _NO_DATE, int(session.cm_id), int(session.year))


# A program matched by its type instead, every session of it together, on top of SCIT and TLI: it has no lineage.
TYPED_PROGRAMS: Final[frozenset[str]] = frozenset({"hebrew"})
# What a season beside another one reads to find a session's match, or that it was cancelled.
LINEAGE_READ_TYPES: Final[frozenset[str]] = SCOPE_TYPES | TYPED_PROGRAMS


class SessionLineages:
    """Resolves lineages from rows plus every scope session of every season.

    Build it from ALL rows and ALL sessions: inheritance walks back through earlier seasons, so a partial year set
    reads a kept id as new. Sessions are session-like objects (`year, cm_id, name, session_type, start_date, end_date`
    and optionally `retired_at`); a non-scope type or a retired session is ignored.
    """

    def __init__(self, rows: Iterable[LineageRow], sessions: Iterable[Any]) -> None:
        sessions = list(sessions)
        self._rows: dict[tuple[int, int], LineageRow] = {(r.year, r.session_cm_id): r for r in rows}
        self._sessions: dict[tuple[int, int], Any] = {
            (int(s.year), int(s.cm_id)): s
            for s in sessions
            if getattr(s, "session_type", None) in SCOPE_TYPES and not _is_retired(s)
        }
        self._typed = [s for s in sessions if getattr(s, "session_type", None) in TYPED_PROGRAMS and not _is_retired(s)]
        self._by_year: dict[int, list[Any]] = {}
        for session in self._sessions.values():
            self._by_year.setdefault(int(session.year), []).append(session)
        self._memo: dict[tuple[int, int], Lineage] = {}

    def filed_in(self, year: int) -> list[Any]:
        """Every session filed in `year` that is not retired, a cancelled one included: the scope types', and those of
        the programs matched by their type (`TYPED_PROGRAMS`)."""
        return [*self._by_year.get(year, ()), *(s for s in self._typed if int(s.year) == year)]

    def live_sessions(self) -> list[Any]:
        """Every session the resolver reads (scope type, not retired), by year then cm_id."""
        return [self._sessions[key] for key in sorted(self._sessions)]

    # -- the read rule -----------------------------------------------------------------------------------------------

    def lineage_of(self, year: int, cm_id: int) -> Lineage | None:
        """What `(year, cm_id)` is in its lineage; None for a session that is not a live scope session."""
        start = (year, cm_id)
        if start not in self._sessions:
            return None
        # Walk back through the consecutive seasons the id keeps its type, to the first one that has an answer (a
        # row, a memoised result, or the end of the run); then fill forward. Iterative: a long run cannot overflow
        # the stack.
        pending: list[tuple[int, int]] = []
        current = start
        while True:
            known = self._memo.get(current)
            if known is not None:
                base = known
                break
            row = self._rows.get(current)
            if row is not None:
                base = Lineage(row.lineage_key, row.role, row.lineage_season or current[0])
                self._memo[current] = base
                break
            earlier = (current[0] - 1, cm_id)
            if self._inherits_from(current, earlier):
                pending.append(current)
                current = earlier
                continue
            base = Lineage(f"{ID_KEY_PREFIX}{cm_id}", ROLE_MEMBER, current[0])
            self._memo[current] = base
            break
        for key in reversed(pending):
            base = Lineage(base.key, ROLE_MEMBER, key[0])
            self._memo[key] = base
        return self._memo[start]

    def _inherits_from(self, current: tuple[int, int], earlier: tuple[int, int]) -> bool:
        """Read rule 2: the id is a live scope session last season, of the same type."""
        before = self._sessions.get(earlier)
        return before is not None and before.session_type == self._sessions[current].session_type

    # -- pairing -----------------------------------------------------------------------------------------------------

    def same_session_in(self, year: int, cm_id: int, season: int) -> list[Any]:
        """Every member/part session of `(year, cm_id)`'s lineage at position `season`, by start date then cm_id.

        Empty when `(year, cm_id)` is not a scope session or is itself a placeholder or duplicate. The results are the
        session objects, each with its own `year`, which can differ from `season`; candidates are the sessions filed in
        `season - 1 .. season + 1`.
        """
        source = self.lineage_of(year, cm_id)
        if source is None or source.role not in TARGET_ROLES:
            return []
        return self._at_position(season, self._same_lineage(year, cm_id, source))

    def prior(self, year: int, cm_id: int) -> list[Any]:
        """The same session one season earlier in its lineage (several results are parts to sum)."""
        source = self.lineage_of(year, cm_id)
        if source is None or source.role not in TARGET_ROLES:
            return []
        return self._at_position(source.position - 1, self._same_lineage(year, cm_id, source))

    def _same_lineage(self, year: int, cm_id: int, source: Lineage) -> Callable[[Any, Lineage], bool]:
        """Same key; and for an `ID:` key also the same session type (CampMinder reuses ids across programs, and
        an unrowed id is `ID:<id>` whatever its type, so the key alone would pair a quest with a later weekend)."""
        source_type = self._sessions[(year, cm_id)].session_type
        by_id = source.key.startswith(ID_KEY_PREFIX)
        return lambda session, lineage: lineage.key == source.key and (not by_id or session.session_type == source_type)

    def _at_position(self, season: int, accept: Callable[[Any, Lineage], bool]) -> list[Any]:
        found: list[Any] = []
        for filed in range(season - 1, season + 2):
            for session in self._by_year.get(filed, ()):
                lineage = self.lineage_of(filed, int(session.cm_id))
                if (
                    lineage is not None
                    and lineage.position == season
                    and lineage.role in TARGET_ROLES
                    and accept(session, lineage)
                ):
                    found.append(session)
        return sorted(found, key=session_order)

    # -- length ------------------------------------------------------------------------------------------------------

    @staticmethod
    def nights(session: Any) -> int:
        """`end_date - start_date` in days, from the date parts (ISO, or PocketBase's `YYYY-MM-DD HH:MM:SS.sssZ`)."""
        start, end = _day(getattr(session, "start_date", None)), _day(getattr(session, "end_date", None))
        if start is None:
            raise ValueError("session has no usable start_date")
        if end is None:
            raise ValueError("session has no usable end_date")
        return (end - start).days

    @staticmethod
    def length_change(a: Sequence[Any], b: Sequence[Any]) -> tuple[int, int] | None:
        """`(nights a, nights b)` when the two sides differ in length, else None.

        Each side is its longest dated session (parts compare as the longest part). Both sides over
        `LONG_SESSION_NIGHTS` may differ by `LONG_TOLERANCE_NIGHTS`; anything shorter must match exactly. A side with
        no dated session cannot change, so the answer is None.
        """
        nights_a, nights_b = _longest_nights(a), _longest_nights(b)
        if nights_a is None or nights_b is None:
            return None
        tolerance = LONG_TOLERANCE_NIGHTS if min(nights_a, nights_b) > LONG_SESSION_NIGHTS else 0
        return None if abs(nights_a - nights_b) <= tolerance else (nights_a, nights_b)
