"""One staff edit of a session's lineage, planned as row changes (docs/reference/session-lineages.md). Pure: no I/O.

Staff say "Session B 2027 continues Session A 2026". The table stores keys, so one edit can need several rows, and
rows it does not touch can resolve differently because of it. `plan_edit` answers both: the exact rows to write, and
every other session whose link or place on the price table moves. The read rule is never restated here: every question
about what a session is goes to `SessionLineages`.

What the read rule cannot say, and this module adds:

  - Later sessions follow a re-keyed session. The later rows of its lineage move to its new key, so changing an older
    link never silently breaks a newer one. When the session has a sibling part, they stay with the sibling. A session
    with no row is never given a link: it keeps following its own id, wherever that leads. `also_moves` reports every
    link that changes, and every two sessions that newly count as one.
  - A placeholder carries forward to seasons where its id has no row (`holder_ids`), but the read rule calls those
    seasons members. A carried placeholder is not a link (`linked_to` looks past it, as past one with a row) and is
    never counted as a part; where it would sit in the way it gets a `placeholder` row of its own. Metrics still pair
    with it, through `prior`, so `pairs` follows `prior` as it is.
  - An `ID:` key pairs one session type. When a lineage would hold two, it gets a name instead (`_mint`).

An edit that is already true (linking the current target again, clearing a marker that is not there) has no ops.
"""

from __future__ import annotations

import re
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass, fields, replace
from itertools import chain
from typing import Any, Final, Literal

from api.utils.cancelled import is_cancelled
from bunking.session_lineage import (
    ID_KEY_PREFIX,
    ROLE_DUPLICATE,
    ROLE_MEMBER,
    ROLE_PART,
    ROLE_PLACEHOLDER,
    TARGET_ROLES,
    Lineage,
    LineageRow,
    SessionLineages,
    _day,
    _field,
    _is_retired,
    rows_from_records,
)

Ref = tuple[int, int]  # (year, cm_id)
Action = Literal[
    "link", "new", "unlink", "undo_new", "keep", "mark_placeholder", "mark_duplicate", "clear_marker", "set_season"
]

KEY_MAX: Final = 64
REVIEWED_NAME_MAX: Final = 200
_WINTER_MONTHS: Final = (1, 2)
_KEY_PREFIXES: Final[Mapping[str, str]] = {
    "main": "SUM",
    "embedded": "SUM",
    "quest": "QST",
    "tli": "TEEN",
    "scit": "TEEN",
    "teen": "TEEN",
    "family": "FC",
    "adult": "AW",
    "bmitzvah": "BM",
}

# The page shows these words as they are.
_NOT_LIVE: Final = "This session is not in CampMinder any more, or its type has no history."
_BAD_TARGET: Final = "That session can't be linked to: it is a placeholder, a duplicate, or gone from CampMinder."
_NOT_EARLIER: Final = "A session can only continue one from an earlier season."
_BY_RULE: Final = 'This link comes from the CampMinder id, not from a person. Use "Not the same session".'
_NOT_NEW: Final = "This session is not marked as new."
_NO_LINK: Final = "This session has no link to keep."
_SEASON_BEFORE_ONLY: Final = "It can only count toward the season before."
_WINTER_ONLY: Final = "Only a January or February session can count toward the season before."


@dataclass(frozen=True)
class StoredRow(LineageRow):
    """A row as stored, with the name a person checked and its version (`updated`, compared as text)."""

    reviewed_name: str = ""
    updated: str = ""


@dataclass(frozen=True)
class EditRequest:
    """`new` is also "Not the same session". `target` is for `link`; `lineage_season` is for `set_season`."""

    action: Action
    year: int
    cm_id: int
    target: Ref | None = None
    lineage_season: int | None = None


@dataclass(frozen=True)
class RowOp:
    """One row change, field for field what the Go edit route takes. `expect` None: the row must be absent."""

    op: Literal["upsert", "delete"]
    year: int
    session_cm_id: int
    lineage_key: str
    role: str
    lineage_season: int | None
    note: str
    reviewed_name: str
    expect: str | None


@dataclass(frozen=True)
class Move:
    """Another session the edit changes: its link to an earlier season, or something about it that `words` says. With
    `joins`, numbers now add it to those sessions; each such pair is said once. With `before` equal to `after` and no
    `joins`, it keeps its hand link, but the two stop being compared, or are compared again, because the seasons they
    count toward moved apart or back together."""

    ref: Ref
    before: tuple[Ref, ...]
    after: tuple[Ref, ...]
    joins: tuple[Ref, ...] = ()
    words: str = ""


@dataclass(frozen=True)
class PriceMove:
    """A session that joins (`listed`) or leaves the season's price table."""

    ref: Ref
    listed: bool


@dataclass(frozen=True)
class EditPlan:
    ops: tuple[RowOp, ...]
    also_moves: tuple[Move, ...]
    price_moves: tuple[PriceMove, ...]
    also_reviewed: tuple[Ref, ...]  # other sessions nobody had looked at that get a row
    pairs: tuple[tuple[int, int], ...]  # (older, newer) seasons whose comparison may change
    revision: str


class EditRefused(ValueError):  # noqa: N818 (the name the API slice imports)
    """The edit cannot be made; `rule` is the sentence staff read."""

    def __init__(self, rule: str) -> None:
        super().__init__(rule)
        self.rule = rule


def stored_rows_from_records(records: Iterable[Any]) -> list[StoredRow]:
    """`session_lineages` records as rows with their version. Read them through SQL: PocketBase's Python client cuts
    the milliseconds off `updated`, and the version would never match."""
    found = list(records)
    return [
        StoredRow(
            **{f.name: getattr(row, f.name) for f in fields(LineageRow)},
            reviewed_name=str(_field(record, "reviewed_name") or ""),
            updated=str(_field(record, "updated") or ""),
        )
        for record, row in zip(found, rows_from_records(found), strict=True)
    ]


def table_revision(rows: Sequence[StoredRow]) -> str:
    """The whole table's version, `<row count>:<newest updated>`: the string the Go edit route computes."""
    return f"{len(rows)}:{max((row.updated for row in rows), default='')}"


def holder_ids(rows: Iterable[Any], sessions: Iterable[Any], year: int) -> frozenset[int]:
    """The year's holder sessions: they never take a price and Manage › Registration never lists them.

    A session is a holder in a season when a row marks it `placeholder` or `duplicate` for that season, or, with no
    row of its own that season, when last season's session with the same CampMinder id and the same session type was a
    placeholder (owner, round 5 on #3549: "agreed w the carryforward"). It chains: a placeholder marked once stays one
    each season CampMinder keeps the id and type, until a row of its own says otherwise. A `duplicate` marks its own
    season only: it is a second copy that season, and CampMinder reuses the id for the real session the next, so
    carrying it would hide a running session. Rows and sessions of later seasons are ignored.
    """
    own: dict[int, dict[int, str]] = {}
    for r in rows:
        if int(r.year) <= year:
            own.setdefault(int(r.year), {})[int(r.session_cm_id)] = str(r.role)
    placeholders = {y: {cm_id for cm_id, role in by_id.items() if role == ROLE_PLACEHOLDER} for y, by_id in own.items()}
    first = min((y for y, ids in placeholders.items() if ids), default=year)
    types: dict[int, dict[int, str]] = {}
    for s in sessions:
        types.setdefault(int(s.year), {})[int(s.cm_id)] = str(getattr(s, "session_type", "") or "")
    carrying: set[int] = set()
    for y in range(first, year + 1):
        this_types = types.get(y, {})
        last_types = types.get(y - 1, {})
        carried = {
            cm_id
            for cm_id in carrying
            if cm_id not in own.get(y, {}) and cm_id in this_types and this_types[cm_id] == last_types.get(cm_id)
        }
        carrying = placeholders.get(y, set()) | carried
    duplicates = {cm_id for cm_id, role in own.get(year, {}).items() if role == ROLE_DUPLICATE}
    return frozenset(carrying | duplicates)


def _ref(session: Any) -> Ref:
    return (int(session.year), int(session.cm_id))


def _refs(sessions: Iterable[Any]) -> tuple[Ref, ...]:
    return tuple(_ref(session) for session in sessions)


def _same_lineage_refs(lineages: SessionLineages, ref: Ref, lineage: Lineage) -> list[Ref]:
    same = lineages._same_lineage(*ref, lineage)
    found = ((session, lineages.lineage_of(*_ref(session))) for session in lineages.live_sessions())
    return [_ref(session) for session, other in found if other is not None and same(session, other)]


def linked_to(
    lineages: SessionLineages, ref: Ref, *, has_row: bool, is_holder: Callable[[Ref], bool]
) -> tuple[Ref, ...]:
    """The sessions `ref` is linked to: last season's, or for a row, whose link a person made, the newest earlier
    ones when the lineage skipped a season. An id that comes back after a gap with no row is not linked. A placeholder
    is never one of them, also when it was carried from last season with no row, where the read rule says member."""

    def real(sessions: Iterable[Any]) -> tuple[Ref, ...]:
        return tuple(found for found in _refs(sessions) if not is_holder(found))

    prior = real(lineages.prior(*ref))
    lineage = lineages.lineage_of(*ref)
    if prior or not has_row or lineage is None or lineage.role not in TARGET_ROLES:
        return prior
    others = (lineages.lineage_of(*other) for other in _same_lineage_refs(lineages, ref, lineage))
    earlier = {other.position for other in others if other is not None and other.position < lineage.position}
    for position in sorted(earlier, reverse=True):
        if found := real(lineages.same_session_in(*ref, position)):
            return found
    return ()


class _Table:
    """The rows as the edit leaves them so far, and what every session resolves to with them."""

    def __init__(self, rows: Sequence[StoredRow], sessions: Sequence[Any]) -> None:
        self.stored: Final[dict[Ref, StoredRow]] = {(row.year, row.session_cm_id): row for row in rows}
        self.rows = dict(self.stored)
        self.sessions = sessions
        self.live: Final[dict[Ref, Any]] = {_ref(s): s for s in sessions if not _is_retired(s)}
        self._lineages: SessionLineages | None = None
        self._holders: dict[int, frozenset[int]] = {}

    @property
    def lineages(self) -> SessionLineages:
        if self._lineages is None:
            self._lineages = SessionLineages(self.rows.values(), self.sessions)
        return self._lineages

    def lineage(self, ref: Ref) -> Lineage:
        """`ref`'s lineage; only for a live session of a lineage type."""
        found = self.lineages.lineage_of(*ref)
        if found is None:
            raise EditRefused(_NOT_LIVE)
        return found

    def is_holder(self, ref: Ref) -> bool:
        year, cm_id = ref
        if year not in self._holders:
            self._holders[year] = holder_ids(self.rows.values(), self.sessions, year)
        return cm_id in self._holders[year]

    def is_carried(self, ref: Ref) -> bool:
        """A placeholder with no row of its own: the read rule alone calls it a member."""
        return ref not in self.rows and self.is_holder(ref)

    def _changed(self) -> None:
        self._lineages = None
        self._holders = {}

    def put(self, ref: Ref, key: str, role: str | None = None) -> None:
        """Give `ref` this key (and role), keeping whatever else its row says."""
        row = self.rows.get(ref)
        if row is None:
            before = self.stored.get(ref)
            row = StoredRow(
                *ref,
                lineage_key=key,
                role=ROLE_PLACEHOLDER if self.is_carried(ref) else ROLE_MEMBER,
                note=before.note if before else "",
                reviewed_name=before.reviewed_name if before else self._last_checked_name(ref),
            )
        self.rows[ref] = replace(row, lineage_key=key, role=role or row.role)
        self._changed()

    def put_subject(self, ref: Ref, key: str, role: str | None = None) -> None:
        """`put` for the session the person is looking at: they have seen the name it has now."""
        self.put(ref, key, role)
        self.rows[ref] = replace(self.rows[ref], reviewed_name=str(self.live[ref].name)[:REVIEWED_NAME_MAX])

    def set_season(self, ref: Ref, season: int | None) -> None:
        self.rows[ref] = replace(self.rows[ref], lineage_season=season)
        self._changed()

    def drop(self, ref: Ref) -> None:
        self.rows.pop(ref, None)
        self._changed()

    def _last_checked_name(self, ref: Ref) -> str:
        """The name to store for a session nobody looked at: last season's, so a rename still shows as one."""
        session, before = self.live[ref], self.live.get((ref[0] - 1, ref[1]))
        if before is not None and before.session_type == session.session_type:
            session = before
        return str(session.name)[:REVIEWED_NAME_MAX]

    # -- who shares a lineage ----------------------------------------------------------------------------------------

    def lineage_refs(self, ref: Ref) -> list[Ref]:
        """Every session of `ref`'s lineage at any position, markers included, by year then id."""
        return _same_lineage_refs(self.lineages, ref, self.lineage(ref))

    def continues(self, ref: Ref) -> tuple[Ref, ...]:
        """What `ref` is linked to (`linked_to`)."""
        return linked_to(self.lineages, ref, has_row=ref in self.rows, is_holder=self.is_holder)

    def compared(self, ref: Ref) -> tuple[Ref, ...]:
        """The season before's part of `continues`: what the numbers set `ref` beside, year over year."""
        return linked_to(self.lineages, ref, has_row=False, is_holder=self.is_holder)

    def siblings(self, ref: Ref) -> list[Ref]:
        """The other parts of `ref`'s lineage in its season."""
        found = _refs(self.lineages.same_session_in(*ref, self.lineage(ref).position))
        return [other for other in found if other != ref and not self.is_carried(other)]

    def at(self, key: str, position: int) -> list[Ref]:
        """The sessions holding this place, by key alone, as the checker counts them."""
        return [ref for ref in self.places().get((key, position), ()) if not self.is_carried(ref)]

    def places(self) -> dict[tuple[str, int], list[Ref]]:
        found: dict[tuple[str, int], list[Ref]] = {}
        for session in self.lineages.live_sessions():
            lineage = self.lineage(_ref(session))
            if lineage.role in TARGET_ROLES:
                found.setdefault((lineage.key, lineage.position), []).append(_ref(session))
        return found

    def followers(self, ref: Ref) -> dict[int, list[Ref]]:
        """The later sessions of `ref`'s lineage by position, markers included (a season with no row can inherit
        through one). None when `ref` is a marker, or has a sibling part for them to stay with."""
        found: dict[int, list[Ref]] = {}
        if self.is_holder(ref) or self.siblings(ref):
            return found
        start = self.lineage(ref).position
        for other in self.lineage_refs(ref):
            position = self.lineage(other).position
            if position > start:
                found.setdefault(position, []).append(other)
        return found

    def rowed(self, followers: Mapping[int, Sequence[Ref]]) -> list[Ref]:
        return [ref for refs in followers.values() for ref in refs if ref in self.rows]

    def can_share_id_key(self, key: str, subject: Ref, followers: Mapping[int, Sequence[Ref]]) -> bool:
        """An `ID:` key pairs one session type. With `subject` on it, whatever its own id carries along and the rows
        that follow it stay one type, and none lands beside another type (the same CampMinder id, reused)."""
        rowed = self.rowed(followers)
        probe = _Table(list(self.rows.values()), self.sessions)
        probe.put(subject, key, ROLE_MEMBER)
        probe.rekey(rowed, key)
        together = [refs for (k, _), refs in probe.places().items() if k == key]
        return all(len({self.live[ref].session_type for ref in refs}) == 1 for refs in ([subject, *rowed], *together))

    # -- the steps every edit shares ---------------------------------------------------------------------------------

    def rekey(self, refs: Iterable[Ref], key: str) -> None:
        """Give each of `refs` (by year) this key, writing a row only where it does not already resolve to it."""
        for ref in refs:
            if self.lineage(ref).key != key:
                self.put(ref, key)

    def move_followers(self, subject: Ref, followers: Mapping[int, Sequence[Ref]]) -> None:
        """Bring the rows among `followers` to the key `subject` has now, or refuse when another session holds their
        place there. A follower with no row follows its own id: along with `subject`, or not. Whatever comes after one
        that stays continues that one, so it stays too."""
        key = self.lineage(subject).key
        if key.startswith(ID_KEY_PREFIX) and not self.can_share_id_key(key, subject, followers):
            return  # they keep their lineage
        family = {subject, *(ref for refs in followers.values() for ref in refs)}
        for position in sorted(followers):
            moving = [ref for ref in followers[position] if self.lineage(ref).key != key]
            if any(ref not in self.rows and not self.is_carried(ref) for ref in moving):
                return
            for ref in (ref for ref in moving if ref in self.rows):
                occupant = next((other for other in self.at(key, position) if other not in family), None)
                if occupant is not None and self.lineage(ref).role in TARGET_ROLES:
                    raise EditRefused(
                        f"{self.live[ref].name} ({position}) continues this session, but that history already has "
                        f"{self.live[occupant].name} in {position}. Change one of them first."
                    )
                self.put(ref, key)

    def settle_roles(self, before: _Table) -> None:
        """Sessions sharing a place are parts, one alone is a member: in every place the edit changed. One pass is
        enough, because member against part never changes who shares a key or a position."""
        old_places = before.places()
        touched = {ref for ref in self.stored.keys() | self.rows.keys() if self.stored.get(ref) != self.rows.get(ref)}
        touched |= {ref for ref in self.live if before.is_carried(ref) != self.is_carried(ref)}
        for place, refs in self.places().items():
            if refs == old_places.get(place) and not touched.intersection(refs):
                continue
            key = place[0]
            real = [ref for ref in refs if not self.is_carried(ref)]
            if len(refs) > 1:
                for ref in refs:
                    if ref not in real:
                        self.put(ref, key, ROLE_PLACEHOLDER)
            role = ROLE_PART if len(real) > 1 else ROLE_MEMBER
            for ref in real:
                if self.lineage(ref).role != role:
                    self.put(ref, key, role)


def _mint(table: _Table, ref: Ref) -> str:
    """A key no row has, named after `ref`: `PREFIX:slug`, then `-<year>`, then `-<year>-2` and so on."""
    session = table.live[ref]
    prefix = f"{_KEY_PREFIXES[session.session_type]}:"
    slug = re.sub(r"[^a-z0-9]+", "-", str(session.name).lower()).strip("-") or str(ref[1])
    taken = {row.lineage_key for row in (*table.stored.values(), *table.rows.values())}
    suffix, count = "", 1
    while True:
        key = prefix + slug[: KEY_MAX - len(prefix) - len(suffix)].rstrip("-") + suffix
        if key not in taken:
            return key
        suffix = f"-{ref[0]}" if count == 1 else f"-{ref[0]}-{count}"
        count += 1


# -- the edits --------------------------------------------------------------------------------------------------------


def _link(table: _Table, subject: Ref, target: Ref | None) -> None:
    if target == subject:
        raise EditRefused(_NOT_EARLIER)
    to = table.lineages.lineage_of(*target) if target is not None else None
    if target is None or to is None or to.role not in TARGET_ROLES or table.is_holder(target):
        raise EditRefused(_BAD_TARGET)
    position = table.lineage(subject).position
    if to.position >= position:
        raise EditRefused(_NOT_EARLIER)
    carried_between: list[Ref] = []
    for season in range(to.position + 1, position):
        for ref in _refs(table.lineages.same_session_in(*target, season)):
            if is_cancelled(table.live[ref]):
                continue  # the page does not show it, and shows a later link running on over it
            if not table.is_carried(ref):
                raise EditRefused(f"{table.live[ref].name} ({season}) already continues it. Link to that one instead.")
            carried_between.append(ref)

    followers = table.followers(subject)
    key = to.key
    other_type = table.live[target].session_type != table.live[subject].session_type
    if key.startswith(ID_KEY_PREFIX) and (other_type or not table.can_share_id_key(key, subject, followers)):
        run = table.lineage_refs(target)
        key = _mint(table, run[0])
        table.rekey(run, key)
    for ref in carried_between:
        table.put(ref, key, ROLE_PLACEHOLDER)
    table.put_subject(subject, key, ROLE_MEMBER)
    table.move_followers(subject, followers)


def _new(table: _Table, subject: Ref) -> None:
    key = table.lineage(subject).key
    already = (
        subject in table.rows
        and not key.startswith(ID_KEY_PREFIX)  # an id would link again if CampMinder returned the session it names
        and not table.is_holder(subject)
        and not table.continues(subject)
        and not table.siblings(subject)
    )
    followers = table.followers(subject)
    table.put_subject(subject, key if already else _mint(table, subject), ROLE_MEMBER)
    table.move_followers(subject, followers)


def _drop_row(table: _Table, subject: Ref) -> None:
    """Back to the read rule, for a link a person made or a session marked new."""
    followers = table.followers(subject)
    table.drop(subject)
    table.move_followers(subject, followers)


def _linked_by_kept_id(before: _Table, after: _Table, subject: Ref) -> bool:
    """The rule gives the same history without the row, whose lineage season alone made the link look different."""
    year, cm_id = subject
    last = before.live.get((year - 1, cm_id))
    return (
        before.rows[subject].lineage_season is not None
        and bool(before.compared(subject))
        and last is not None
        and last.session_type == before.live[subject].session_type
        and before.lineage(subject).key == after.lineage(subject).key
    )


def _keep(table: _Table, subject: Ref) -> None:
    if table.is_holder(subject) or not table.continues(subject):
        raise EditRefused(_NO_LINK)
    table.put_subject(subject, table.lineage(subject).key)


def _mark(table: _Table, subject: Ref, role: str) -> None:
    lineage = table.lineages.lineage_of(*subject)
    row = table.rows.get(subject)
    key = lineage.key if lineage else row.lineage_key if row else f"{ID_KEY_PREFIX}{subject[1]}"
    table.put_subject(subject, key, role)


def _clear_marker(table: _Table, subject: Ref) -> None:
    if not table.is_holder(subject):
        return
    row = table.rows.get(subject)
    lineage = table.lineages.lineage_of(*subject)
    table.drop(subject)
    if lineage is None:
        # A type with no lineage can hold no member row, so nothing could stop last season's placeholder carrying on.
        if table.is_holder(subject):
            raise EditRefused(_NOT_LIVE)
        return
    said_more = row is not None and (row.note or row.lineage_season or table.lineage(subject).key != row.lineage_key)
    if said_more or table.is_holder(subject):
        if row is not None:
            table.rows[subject] = row
        table.put_subject(subject, lineage.key, ROLE_MEMBER)


def _set_season(table: _Table, subject: Ref, season: int | None) -> None:
    year = subject[0]
    if season is not None and season != year - 1:
        raise EditRefused(_SEASON_BEFORE_ONLY)
    row = table.rows.get(subject)
    current = row.lineage_season if row else None
    if season == current:
        return
    start = _day(getattr(table.live[subject], "start_date", None))
    if season is not None and (start is None or start.month not in _WINTER_MONTHS):
        raise EditRefused(_WINTER_ONLY)
    key = table.lineage(subject).key
    position = season or year
    run = table.lineage_refs(subject)
    there = [ref for ref in table.at(key, position) if ref != subject]
    if occupant := next((ref for ref in there if ref in run), None):
        raise EditRefused(f"{table.live[occupant].name} already counts toward {position}. Change that one first.")
    if there:  # another program had the same CampMinder id that season
        key = _mint(table, run[0])
        table.rekey(run, key)
    table.put_subject(subject, key)
    table.set_season(subject, season)


def plan_edit(rows: Sequence[StoredRow], sessions: Sequence[Any], edit: EditRequest) -> EditPlan:
    """The row changes for one edit and everything else they move. `sessions` is every `camp_sessions` row, of every
    type and season. Raises `EditRefused` with the words staff read."""
    before = _Table(rows, sessions)
    return _difference(before, _edited(before, edit), (edit.year, edit.cm_id), table_revision(rows))


def unlinkable(rows: Sequence[StoredRow], sessions: Sequence[Any], refs: Iterable[Ref]) -> frozenset[Ref]:
    """Those of `refs` whose Unlink `plan_edit` would take.

    Each is tried with only the ids it can touch: an Unlink writes no new key, so nothing outside the ids joined to its
    own by a row's key can change the answer. The whole table for every one would take seconds.
    """
    ids_of: dict[str, set[int]] = {}  # a key -> every id joined to it; joined keys share one set
    for cm_id, key in chain(
        ((int(s.cm_id), f"{ID_KEY_PREFIX}{int(s.cm_id)}") for s in sessions),
        ((row.session_cm_id, row.lineage_key) for row in rows),
    ):
        ids = ids_of.setdefault(f"{ID_KEY_PREFIX}{cm_id}", {cm_id})
        ids.add(cm_id)
        others = ids_of.setdefault(key, ids)
        if others is not ids:
            ids |= others
            ids_of.update({k: ids for k, found in ids_of.items() if found is others})

    found: set[Ref] = set()
    tables: dict[int, _Table] = {}
    for ref in refs:
        ids = ids_of[f"{ID_KEY_PREFIX}{ref[1]}"]
        if (before := tables.get(id(ids))) is None:
            before = tables[id(ids)] = _Table(
                [row for row in rows if row.session_cm_id in ids], [s for s in sessions if int(s.cm_id) in ids]
            )
        try:
            _edited(before, EditRequest("unlink", *ref))
        except EditRefused:
            continue
        found.add(ref)
    return frozenset(found)


def _edited(before: _Table, edit: EditRequest) -> _Table:
    """The table with the edit made, `before` left as it was. Raises `EditRefused`."""
    subject: Ref = (edit.year, edit.cm_id)
    table = _Table(list(before.stored.values()), before.sessions)
    was = before.lineages.lineage_of(*subject)
    marker_edit = edit.action in ("mark_placeholder", "mark_duplicate", "clear_marker")
    if subject not in table.live or (was is None and not marker_edit):
        raise EditRefused(_NOT_LIVE)

    match edit.action:
        case "link":
            _link(table, subject, edit.target)
        case "new":
            _new(table, subject)
        case "unlink":
            if subject not in table.rows or table.is_holder(subject) or not table.continues(subject):
                raise EditRefused(_BY_RULE)
            _drop_row(table, subject)
        case "undo_new":
            if subject not in table.rows or table.is_holder(subject) or table.continues(subject):
                raise EditRefused(_NOT_NEW)
            _drop_row(table, subject)
        case "keep":
            _keep(table, subject)
        case "mark_placeholder":
            _mark(table, subject, ROLE_PLACEHOLDER)
        case "mark_duplicate":
            _mark(table, subject, ROLE_DUPLICATE)
        case "clear_marker":
            _clear_marker(table, subject)
        case "set_season":
            _set_season(table, subject, edit.lineage_season)
    table.settle_roles(before)

    # Without its row the session can still be the same thing: the rule, or a part beside it, says so.
    now = table.lineages.lineage_of(*subject)
    if edit.action == "unlink" and (
        before.continues(subject) == table.continues(subject) or _linked_by_kept_id(before, table, subject)
    ):
        raise EditRefused(_BY_RULE)
    if edit.action == "undo_new" and subject in table.rows and was and now and was.key == now.key:
        raise EditRefused(_NOT_NEW)
    return table


def _difference(before: _Table, after: _Table, subject: Ref, revision: str) -> EditPlan:
    joins = _joins(before, after, subject)
    moves: list[Move] = []
    positions: set[int] = set()
    for session in before.lineages.live_sessions():
        ref = _ref(session)
        if ref != subject:
            old, new = _links(before, after, ref)
            beside = tuple(joins.get(ref, ()))
            compared, compares = bool(before.compared(ref)), bool(after.compared(ref))
            sentences = [_joins_words(after, ref, beside)] if beside else []
            if old == new and compared != compares:
                words = _compared_again_words if compares else _not_compared_words
                sentences.append(words(after, ref, new))
            if old != new or sentences:
                moves.append(Move(ref, old, new, beside, ". ".join(sentences)))
            elif _refs(before.lineages.prior(*ref)) == _refs(after.lineages.prior(*ref)):
                continue
            # else only a carried placeholder came or went: no link moved, but the metrics did pair with it
        positions |= {before.lineage(ref).position, after.lineage(ref).position}
    ops = _ops(before.rows, after.rows)
    return EditPlan(
        ops=ops,
        also_moves=tuple(moves),
        # The price table never lists a retired session, so one never joins or leaves it.
        price_moves=tuple(
            PriceMove(ref, listed=not after.is_holder(ref))
            for ref in sorted(before.live)
            if before.is_holder(ref) != after.is_holder(ref)
        ),
        also_reviewed=tuple(
            ref
            for ref in ((op.year, op.session_cm_id) for op in ops)
            if ref != subject and ref not in before.rows and not before.lineages.prior(*ref)
        ),
        pairs=tuple(sorted((position - 1, position) for position in positions)),
        revision=revision,
    )


def _links(before: _Table, after: _Table, ref: Ref) -> tuple[tuple[Ref, ...], tuple[Ref, ...]]:
    """What `ref` continued and continues. A row this edit wrote for it is not a link, so without a row before, only
    the season before counts."""
    if ref in before.rows:
        return before.continues(ref), after.continues(ref)
    return before.compared(ref), after.compared(ref)


def _joins(before: _Table, after: _Table, subject: Ref) -> dict[Ref, list[Ref]]:
    """Every pair of sessions that newly counts as one, once: under the session `subject` lands beside, or under the
    one of the two that moved."""

    def company(table: _Table, ref: Ref) -> set[Ref]:
        return set() if table.is_holder(ref) else set(table.siblings(ref))

    def moved(ref: Ref) -> bool:
        was, now = before.lineage(ref), after.lineage(ref)
        return (was.key, was.position) != (now.key, now.position) or before.is_holder(ref)

    found: dict[Ref, list[Ref]] = {}
    for ref in (ref for refs in after.places().values() if len(refs) > 1 for ref in refs):
        for other in sorted(company(after, ref) - company(before, ref)):
            if ref < other:
                teller = other if ref == subject or (other != subject and moved(other)) else ref
                found.setdefault(teller, []).append(ref if teller == other else other)
    return found


def _joins_words(table: _Table, ref: Ref, joins: Sequence[Ref]) -> str:
    return f"{_said(table, ref)} will count together with {_names(table, joins)} as parts of one session"


def _not_compared_words(table: _Table, ref: Ref, link: Sequence[Ref]) -> str:
    return (
        f"{_said(table, ref)} stays linked to {_names(table, link)}, but the two won't be compared year over year any "
        "more, because they'd be more than one season apart."
    )


def _compared_again_words(table: _Table, ref: Ref, link: Sequence[Ref]) -> str:
    return f"{_said(table, ref)} will be compared with {_names(table, link)} year over year again."


def _said(table: _Table, ref: Ref) -> str:
    return f"{table.live[ref].name} ({table.lineage(ref).position})"


def _names(table: _Table, refs: Sequence[Ref]) -> str:
    return " and ".join(str(table.live[ref].name) for ref in refs)


def _ops(before: Mapping[Ref, StoredRow], after: Mapping[Ref, StoredRow]) -> tuple[RowOp, ...]:
    """The rows that differ, in (year, id) order, each expecting the version it was read at."""
    ops: list[RowOp] = []
    for ref in sorted(before.keys() | after.keys()):
        old, new = before.get(ref), after.get(ref)
        row = new or old
        if row is None or (old and new and old == new):
            continue
        ops.append(
            RowOp(
                op="upsert" if new else "delete",
                year=row.year,
                session_cm_id=row.session_cm_id,
                lineage_key=row.lineage_key,
                role=row.role,
                lineage_season=row.lineage_season,
                note=row.note,
                reviewed_name=row.reviewed_name,
                expect=old.updated if old else None,
            )
        )
    return tuple(ops)
