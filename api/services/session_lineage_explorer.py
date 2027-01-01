"""What the session lineage explorer shows: every session of every season with its link, its state and what to look at.

The read rule is never restated: what a session is and what it continues come from `SessionLineages`, `linked_to` and
`holder_ids`. This adds only what a page needs around them (tabs, frames, order, to-dos).
"""

from __future__ import annotations

import os
import re
from collections.abc import Collection, Iterable, Mapping, Sequence
from itertools import chain, count
from typing import Any, Final, Literal

from api.schemas.session_lineages import (
    ExplorerRider,
    ExplorerSession,
    ExplorerTab,
    LineageMove,
    LineagePlanResponse,
    LineagePriceMove,
    LineageRowOp,
    SessionLineageExplorerResponse,
)
from api.services.financial_aid_program_labels import BMITZVAH_FALLBACK, FAMILY_WORDS
from api.utils.cancelled import is_cancelled
from bunking.session_lineage import (
    FOLD_TYPES,
    ROLE_DUPLICATE,
    SCOPE_TYPES,
    SessionLineages,
    _day,
    _is_retired,
    session_order,
)
from bunking.session_lineage_edits import EditPlan, Ref, StoredRow, holder_ids, linked_to, unlinkable

EXPLORER_FIRST_SEASON: Final = 2022

_TABS: Final[Mapping[str, tuple[str, tuple[str, ...]]]] = {
    "summer": (FAMILY_WORDS["summer"], ("main", "embedded")),
    "quest": (FAMILY_WORDS["quest"], ("quest",)),
    "teen": (FAMILY_WORDS["teen"], ("tli", "scit", "teen")),
    "family": (FAMILY_WORDS["family_camp"], ("family",)),
    "adult": (FAMILY_WORDS["adult_weekend"], ("adult",)),
    "bmitzvah": (BMITZVAH_FALLBACK, ("bmitzvah",)),
}
_TAB_OF: Final[Mapping[str, str]] = {type_: key for key, (_, types) in _TABS.items() for type_ in types}
_TAB_ORDER: Final[Mapping[str, int]] = {key: i for i, key in enumerate(_TABS)}

_GROUP_NAME_MIN: Final = 8


def _id(ref: Ref) -> str:
    return f"{ref[0]}:{ref[1]}"


def _ref(session: Any) -> Ref:
    return (int(session.year), int(session.cm_id))


def _parent(session: Any) -> Ref:
    """The session CampMinder files it under; an id of 0 when there is none."""
    return (int(session.year), int(getattr(session, "parent_id", 0) or 0))


def _iso(value: Any) -> str | None:
    day = _day(value)
    return day.isoformat() if day else None


class _Explorer:
    def __init__(self, rows: Sequence[StoredRow], sessions: Sequence[Any]) -> None:
        self.rows: Final[dict[Ref, StoredRow]] = {(row.year, row.session_cm_id): row for row in rows}
        self.lineages = SessionLineages(rows, sessions)
        self.live: Final[dict[Ref, Any]] = {_ref(s): s for s in self.lineages.live_sessions()}
        self.holders = {year: holder_ids(rows, sessions, year) for year in {year for year, _ in self.live}}
        # Every link is read before the seasons under the first shown are dropped, or a link to one would read as new.
        self.links = {
            ref: linked_to(self.lineages, ref, has_row=ref in self.rows, is_holder=self.is_holder) for ref in self.live
        }
        self.season = {ref: lineage.position for ref in self.live if (lineage := self.lineages.lineage_of(*ref))}
        # A cancelled session is hidden. Its link stays, and a later session's is shown running on over it.
        self.cancelled = {ref for ref, session in self.live.items() if is_cancelled(session)}
        self.shown = [
            ref for ref in self.live if self.season[ref] >= EXPLORER_FIRST_SEASON and ref not in self.cancelled
        ]
        self.newest = max((self.season[ref] for ref in self.shown), default=EXPLORER_FIRST_SEASON)

    def came_from(self, ref: Ref) -> tuple[Ref, ...]:
        """What the page shows a session linked to: past a cancelled one, whatever that one was linked to."""
        found = ([other] if other not in self.cancelled else self.came_from(other) for other in self.links[ref])
        return tuple(dict.fromkeys(chain.from_iterable(found)))

    def is_holder(self, ref: Ref) -> bool:
        return ref[1] in self.holders[ref[0]]

    def last_season(self, ref: Ref) -> Any | None:
        """Last season's session with the same CampMinder id and type: the one the rule takes a history from."""
        before = self.live.get((ref[0] - 1, ref[1]))
        return before if before is not None and before.session_type == self.live[ref].session_type else None

    def by_id(self, ref: Ref) -> bool:
        """It is linked to the same id's own last season: what the rule itself would link to."""
        before = self.last_season(ref)
        return before is not None and _ref(before) in self.links[ref]

    def to_another_id(self) -> list[Ref]:
        """The sessions shown with a saved link that is not a kept one: the links the page can offer Unlink for."""
        return [ref for ref in self.shown if self.state(ref) == "linked" and ref in self.rows and not self.by_id(ref)]

    # -- one session's facts -----------------------------------------------------------------------------------------

    def state(self, ref: Ref) -> Literal["first", "linked", "to_link", "new", "marker"]:
        if self.is_holder(ref):
            return "marker"
        if self.season[ref] == EXPLORER_FIRST_SEASON:
            return "first"
        if self.links[ref]:
            return "linked"
        return "new" if ref in self.rows else "to_link"

    def marker(self, ref: Ref) -> Literal["placeholder", "duplicate"] | None:
        if not self.is_holder(ref):
            return None
        row = self.rows.get(ref)
        return "duplicate" if row is not None and row.role == ROLE_DUPLICATE else "placeholder"

    def check(self, ref: Ref) -> Literal["renamed", "inherited_offset"] | None:
        """What the Go audit (pocketbase/lineage/audit.go) would ask a person to look at, for a linked session of the
        two newest seasons. A rename from longer ago is history, not a to-do."""
        if self.season[ref] < self.newest - 1:
            return None
        name, row, before = str(self.live[ref].name), self.rows.get(ref), self.last_season(ref)
        if row is not None:
            return "renamed" if row.reviewed_name and row.reviewed_name != name else None
        # Past a cancelled one, as the link shown is (`came_from`), while the history is its id's own.
        while before is not None and (hidden := _ref(before)) in self.cancelled:
            before = self.last_season(hidden) if self.by_id(hidden) else None
        if before is None:
            return None
        if str(before.name) != name:
            return "renamed"
        last_row = self.rows.get(_ref(before))
        return "inherited_offset" if last_row is not None and last_row.lineage_season else None

    def not_same(self, ref: Ref) -> str | None:
        """The session a "new" one would be linked to by its id if nobody had said otherwise. None when it is hidden."""
        before = self.last_season(ref)
        if before is None or _ref(before) in self.cancelled or self.is_holder(_ref(before)):
            return None
        if self.season[_ref(before)] != self.season[ref] - 1:
            return None
        return str(before.name)

    def hint(self, ref: Ref) -> str | None:
        """The newest earlier session with the same id and type, when it can be linked to and is on the page. The
        planner refuses a link past a session that already continues it, so that one is no hint."""
        earlier = [
            other
            for other in self.shown
            if other[1] == ref[1]
            and self.season[other] < self.season[ref]
            and self.live[other].session_type == self.live[ref].session_type
            and not self.is_holder(other)
        ]
        if not earlier:
            return None
        found = max(earlier)
        between = (
            _ref(other)
            for season in range(self.season[found] + 1, self.season[ref])
            for other in self.lineages.same_session_in(*found, season)
        )
        return _id(found) if all(self.is_holder(other) for other in between) else None

    # -- frames and order --------------------------------------------------------------------------------------------

    def parent(self, ref: Ref) -> Ref | None:
        """The session it is filed under, when that one is beside it: the same season and tab."""
        session = self.live[ref]
        parent = _parent(session)
        if parent == ref or parent not in self.live or parent in self.cancelled:
            return None
        if self.season[parent] != self.season[ref]:
            return None
        return parent if _TAB_OF[self.live[parent].session_type] == _TAB_OF[session.session_type] else None

    def root(self, ref: Ref) -> Ref:
        seen = {ref}
        while (parent := self.parent(ref)) is not None and parent not in seen:
            seen.add(parent)
            ref = parent
        return ref

    def ordered(self) -> list[Ref]:
        """By season, tab, then start date and name, with everything filed under a session right after it."""

        def by_date(ref: Ref) -> tuple[Any, ...]:
            start = _iso(getattr(self.live[ref], "start_date", None))
            return (start is None, start or "", str(self.live[ref].name), ref)

        def place(ref: Ref) -> tuple[Any, ...]:
            root = self.root(ref)
            tab = _TAB_ORDER[_TAB_OF[self.live[ref].session_type]]
            return (self.season[ref], tab, by_date(root), ref != root, by_date(ref))

        return sorted(self.shown, key=place)

    def groups(self, order: Iterable[Ref]) -> dict[Ref, str]:
        """The name of the frame each session sits in: its parent's, or one for the parts of one session. Parts share one
        frame together with whatever is filed under any of them."""
        in_order = list(order)
        frames: dict[Ref, list[Ref]] = {}
        for ref in in_order:
            frames.setdefault(self.root(ref), []).append(ref)
        filed = {
            root: root for root, refs in frames.items() if len(refs) > 1
        }  # a frame's key -> the parent it is named by
        frame_of = {ref: root for root, refs in frames.items() for ref in refs}
        for ref in in_order:
            if self.is_holder(ref):
                continue
            for other in map(_ref, self.lineages.same_session_in(*ref, self.season[ref])):
                if other in self.cancelled:
                    continue
                into, from_ = frame_of[ref], frame_of[other]
                if into == from_ or self.is_holder(other):
                    continue
                frames[into] += frames.pop(from_)
                frame_of.update(dict.fromkeys(frames[into], into))
                if (parent := filed.pop(from_, None)) is not None:
                    filed.setdefault(into, parent)

        named: dict[Ref, str] = {}
        taken: dict[int, set[str]] = {}
        # Frames named by a parent first: those are names staff know, so a clash renames the other kind.
        for root in sorted(frames, key=lambda root: root not in filed):
            refs = frames[root]
            if len(refs) == 1:
                continue
            names = [str(self.live[filed[root]].name)] if root in filed else self._parts_names(refs)
            used = taken.setdefault(self.season[root], set())
            numbered = (f"{names[-1]} ({n})" for n in count(2))
            name = next(name for name in chain(names, numbered) if name not in used)
            used.add(name)
            named.update(dict.fromkeys(refs, name))
        return named

    def _parts_names(self, parts: Sequence[Ref]) -> list[str]:
        """What to call parts, best first: the start their names share, cut back to whole words, or the lowest id's name."""
        names = [str(self.live[ref].name) for ref in parts]
        common = os.path.commonprefix(names)  # noqa: RUF071 (names, not paths)
        if common[-1:].isalpha() and any(name[len(common) :][:1].isalpha() for name in names):
            common = re.sub(r"[^\W\d_]+$", "", common)
        common = common.rstrip(" -:,.(/&$#")
        lowest = str(self.live[min(parts, key=lambda ref: ref[1])].name)
        return [common, lowest] if len(common) >= _GROUP_NAME_MIN else [lowest]


def _nights(session: Any) -> int | None:
    try:
        return SessionLineages.nights(session)
    except ValueError:
        return None


def _riders(sessions: Iterable[Any]) -> dict[Ref, list[ExplorerRider]]:
    riders: dict[Ref, list[ExplorerRider]] = {}
    for s in sorted(sessions, key=lambda s: (str(s.name), session_order(s))):
        if s.session_type in FOLD_TYPES and not _is_retired(s) and not is_cancelled(s):
            riders.setdefault(_parent(s), []).append(ExplorerRider(name=str(s.name), session_type=s.session_type))
    return riders


def _untracked(sessions: Iterable[Any], seasons: Iterable[int], parents: Collection[Ref]) -> dict[int, dict[str, int]]:
    """Sessions with no history: another type, or one that rides with a parent and has none among `parents`."""
    counts: dict[int, dict[str, int]] = {season: {} for season in seasons}
    for s in sessions:
        type_ = str(s.session_type or "")
        if type_ in SCOPE_TYPES or _is_retired(s) or is_cancelled(s):
            continue
        if type_ in FOLD_TYPES and _parent(s) in parents:
            continue
        if (of := counts.get(int(s.year))) is not None:
            of[type_] = of.get(type_, 0) + 1
    return {season: dict(sorted(of.items())) for season, of in counts.items()}


def explorer_payload(rows: Sequence[StoredRow], sessions: Sequence[Any]) -> SessionLineageExplorerResponse:
    """The whole page from every lineage row and every `camp_sessions` row, of every type and season."""
    page = _Explorer(rows, sessions)
    order = page.ordered()
    groups, riders = page.groups(order), _riders(sessions)
    seasons = list(range(EXPLORER_FIRST_SEASON, page.newest + 1))
    shown = set(page.shown)
    can_unlink = unlinkable(rows, sessions, page.to_another_id())
    placed = dict.fromkeys(seasons, 0)
    served: list[ExplorerSession] = []
    for ref in order:
        session, row, season = page.live[ref], page.rows.get(ref), page.season[ref]
        lineage = page.lineages.lineage_of(*ref)
        if lineage is None:  # pragma: no cover - a live session always has one
            continue
        state = page.state(ref)
        linked = state == "linked"
        links = page.came_from(ref) if linked else ()
        by_id = linked and page.by_id(ref)
        served.append(
            ExplorerSession(
                id=_id(ref),
                year=ref[0],
                season=season,
                cm_id=ref[1],
                name=str(session.name),
                session_type=session.session_type,
                tab=_TAB_OF[session.session_type],
                start_date=_iso(session.start_date),
                end_date=_iso(session.end_date),
                nights=_nights(session),
                group=groups.get(ref),
                order=placed[season],
                riders=riders.get(ref, []),
                prev=[_id(other) for other in links if other in shown],
                gap=any(page.season[other] < season - 1 for other in links),
                link="none" if not linked else "rule" if row is None else "hand",
                via=None if not linked or row is not None else "same_id" if by_id else "id_lineage",
                state=state,
                marker=page.marker(ref),
                kept=row is not None and by_id,
                can_unlink=ref in can_unlink,
                not_same=page.not_same(ref) if state == "new" else None,
                check=page.check(ref) if linked else None,
                role=lineage.role,
                key=lineage.key,
                note=row.note if row is not None else "",
                hint=page.hint(ref) if state == "to_link" else None,
            )
        )
        placed[season] += 1
    present = {session.tab for session in served}
    return SessionLineageExplorerResponse(
        seasons=seasons,
        first_season=EXPLORER_FIRST_SEASON,
        newest_season=page.newest,
        tabs=[ExplorerTab(key=key, label=label) for key, (label, _) in _TABS.items() if key in present],
        sessions=served,
        untracked=_untracked(sessions, seasons, page.live),
    )


def plan_response(plan: EditPlan) -> LineagePlanResponse:
    """The plan as JSON: nothing dropped, reordered or reworded."""
    return LineagePlanResponse(
        rows=[LineageRowOp(**vars(op)) for op in plan.ops],
        revision=plan.revision,
        also_moves=[
            LineageMove(
                id=_id(move.ref),
                before=[_id(ref) for ref in move.before],
                after=[_id(ref) for ref in move.after],
                joins=[_id(ref) for ref in move.joins],
                words=move.words,
            )
            for move in plan.also_moves
        ],
        price_moves=[LineagePriceMove(id=_id(move.ref), listed=move.listed) for move in plan.price_moves],
        also_reviewed=[_id(ref) for ref in plan.also_reviewed],
        pairs=list(plan.pairs),
    )
