"""The names staff merged, mapped or renamed on Geographic Data, and what undoing one of them changes.

A saved row says "this name is now called that". Rows act together: a newer one replaces an older one about the same
name, and one can lead on to the next. So what an undo does is worked out by reading all the rows twice, with and
without the undone one.

`NameRules` is a copy of the Normalize Geo sync's own rules (`loadGeoOverrides` and `followOverrides` in
pocketbase/sync/normalize_geographic.go), which decide what Analytics reads. Change both together: both run the cases in
tests/fixtures/geo_saved_name_cases.json.
"""

from __future__ import annotations

from collections.abc import Collection, Iterable, Sequence
from datetime import datetime
from typing import Any, Literal, NamedTuple

from api.schemas.geo import NameMove, SavedNameItem, UndoChange

SavedNameKind = Literal["merge", "mapping", "rename"]
_KINDS: dict[str, SavedNameKind] = {"merge": "merge", "alias": "mapping", "canonical": "rename"}


class SavedNameGoneError(Exception):
    """Somebody already undid this choice."""


class SavedNameChangedError(Exception):
    """The name was mapped again since the list was read, so its row now holds another choice."""


class SavedName(NamedTuple):
    """One saved row, as "`name` is now called `becomes`"."""

    kind: SavedNameKind
    name: str
    becomes: str
    row: Any


def saved_name(row: Any) -> SavedName | None:
    """`row` as a changed name, or None when it changed none: an approval, a rejection, a spot on the map."""
    kind = _KINDS.get(row.override_type)
    if kind is None:
        return None
    name, becomes = (row.canonical_name, row.merged_into) if kind == "merge" else (row.raw_value, row.canonical_name)
    return SavedName(kind, name, becomes, row) if name and becomes and name != becomes else None


class _Rule(NamedTuple):
    to: str
    row_id: str


class NameRules:
    """What the saved rows do together. `rows` are oldest save first."""

    def __init__(self, rows: Iterable[Any]) -> None:
        self._aliases: dict[str, _Rule] = {}  # by lowercase name
        self._merges: dict[str, _Rule] = {}  # by exact name
        for saved in filter(None, map(saved_name, rows)):
            self._forget(saved.name)
            if self.lead(saved.becomes).lower() == saved.name.lower():
                self._forget(saved.becomes)
            rule = _Rule(saved.becomes, saved.row.id)
            if saved.kind == "merge":
                self._merges[saved.name] = rule
            else:
                self._aliases[saved.name.lower()] = rule

    def _forget(self, name: str) -> None:
        alias = self._aliases.get(name.lower())
        if alias and alias.to != name:  # one that only fixed the name's capitals leads to it, so it stays
            del self._aliases[name.lower()]
        self._merges.pop(name, None)

    def lead(self, name: str) -> str:
        """The name `name` ends up under."""
        passed = {name}
        while True:
            rule = self._aliases.get(name.lower())
            if rule is None or rule.to == name:
                rule = self._merges.get(name)
            if rule is None or rule.to in passed:
                return name
            name = rule.to
            passed.add(name)

    def uses(self, row_id: str) -> bool:
        return any(rule.row_id == row_id for rules in (self._aliases, self._merges) for rule in rules.values())


def seasons_changed(saved_in: int, synced: Collection[int]) -> list[int]:
    """The seasons an undo reaches by itself, newest first. The sync keeps only `synced` current; a save for a season
    it has not reached yet waits for that season's first run."""
    return sorted((year for year in synced if year >= saved_in), reverse=True) or [saved_in]


def _saved_at(row: Any) -> str:
    """The SDK reads `updated` as a naive UTC datetime."""
    value = row.updated
    return value.strftime("%Y-%m-%dT%H:%M:%SZ") if isinstance(value, datetime) else str(value or "")


def _moves(names: Sequence[str], before: NameRules, after: NameRules) -> list[NameMove]:
    moved = [(name, before.lead(name), after.lead(name)) for name in names]
    return [NameMove(name=n, now=now, after=None if then == n else then) for n, now, then in moved if now != then]


def list_items(
    rows: Sequence[Any],
    *,
    viewed: int,
    synced: Collection[int],
    listed: Collection[str],
    located: Collection[str],
) -> list[SavedNameItem]:
    """Every name changed up to the `viewed` season, newest save first, each with what undoing it changes.

    `rows` are one category's, oldest save first, up to the newest season that is viewed or synced. `listed` names are
    known without staff, `located` ones have a spot without them.
    """
    names = list(dict.fromkeys(saved.name for saved in filter(None, map(saved_name, rows))))
    shown = NameRules(r for r in rows if r.year <= viewed)

    def item(saved: SavedName) -> SavedNameItem:
        row = saved.row
        others = [r for r in rows if r.id != row.id]
        seasons = seasons_changed(row.year, synced)
        changes: list[UndoChange] = []
        for season in seasons:
            moves = _moves(
                [saved.name, *(n for n in names if n != saved.name)],
                NameRules(r for r in rows if r.year <= season),
                NameRules(r for r in others if r.year <= season),
            )
            if changes and changes[-1].moves == moves:
                changes[-1].seasons.append(season)
            else:
                changes.append(UndoChange(seasons=[season], moves=moves))

        left = NameRules(r for r in others if r.year <= seasons[0])
        target = left.lead(saved.becomes)
        moved = {move.name for move in changes[0].moves}
        made = [r for r in others if r.override_type == "canonical" and r.canonical_name == saved.becomes]
        is_rename = saved.kind == "rename"
        return SavedNameItem(
            id=row.id,
            kind=saved.kind,
            name=saved.name,
            becomes=saved.becomes,
            year=row.year,
            saved_at=_saved_at(row),
            replaced=not shown.uses(row.id),
            changes=changes,
            unchanged_seasons=list(range(row.year, seasons[-1])),
            stays=[n for n in names if n not in moved and left.lead(n) == target] if moved else [],
            drops_name=is_rename and saved.becomes not in listed and not made,
            drops_spot=is_rename
            and _has_spot(row)
            and saved.becomes not in located
            and not any(_has_spot(r) for r in made),
        )

    # Reversed first: `updated` comes back in whole seconds, and a tie keeps this order.
    saved_rows = [saved for r in reversed(rows) if r.year <= viewed and (saved := saved_name(r))]
    return [item(saved) for saved in sorted(saved_rows, key=lambda s: _saved_at(s.row), reverse=True)]


def _has_spot(row: Any) -> bool:
    return bool(row.lat or row.lng)
