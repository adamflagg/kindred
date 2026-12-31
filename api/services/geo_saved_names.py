"""The names staff merged, mapped, renamed, approved or rejected on Geographic Data, and what undoing a choice changes.

A saved row says "this name is now called that". Rows act together: a newer one replaces an older one about the same
name, and one can lead on to the next. So what an undo does is worked out by reading all the rows twice, with and
without the undone one.

`saves_for` and `NameRules` are a copy of the Normalize Geo sync's own rules (`savesFor`, `loadGeoOverrides` and
`followOverrides` in pocketbase/sync), which decide what Analytics reads. Change both together: both run the cases in
tests/fixtures/geo_saved_name_cases.json.
"""

from __future__ import annotations

from collections.abc import Collection, Iterable, Mapping, Sequence
from datetime import datetime
from typing import Any, Literal, NamedTuple

from api.schemas.geo import NameMove, SavedNameItem, UndoChange

SavedNameKind = Literal["merge", "mapping", "rename", "approval", "rejection"]


class SavedNameGoneError(Exception):
    """Somebody already undid this choice."""


class SavedNameChangedError(Exception):
    """The name was mapped again since the list was read, so its row now holds another choice."""


class SavedName(NamedTuple):
    """One saved row, as "`name` is now called `becomes`". An approval and a rejection keep the name."""

    kind: SavedNameKind
    name: str
    becomes: str
    row: Any


def saved_name(row: Any) -> SavedName | None:
    """`row` as a choice about a name, or None when it makes none: a spot on the map.

    `savedNameOf` in pocketbase/geonames/undo.go reads rows the same way. Change both together.
    """
    raw, name = row.raw_value, row.canonical_name
    match row.override_type:
        case "merge":
            choice = SavedName("merge", name, row.merged_into, row)
        case "alias":
            choice = SavedName("mapping", raw, name, row)
        case "rejected":
            return SavedName("rejection", name, name, row)
        case "canonical" if raw == name or not (raw or is_spot(row)):
            return SavedName("approval", name, name, row)
        case "canonical":
            choice = SavedName("rename", raw, name, row)
        case _:
            return None
    return choice if choice.name and choice.becomes and choice.name != choice.becomes else None


def counts_from(row: Any) -> int:
    """The first season `row` counts in: the one before the season it was saved in, or a comparison of the two would
    say that a place is gone when it only has a new name."""
    return int(row.year) - 1


def saves_for(season: int, rows: Iterable[Any]) -> list[Any]:
    """The rows that count in `season`, the one that decides last. `rows` are oldest save first.

    A later season's save beats an earlier one's. One for next season stands among the season's own by when it was
    saved, so staff who change only this season's name afterwards get what they chose.
    """
    return sorted((r for r in rows if counts_from(r) <= season), key=lambda r: min(r.year, season))


def is_spot(row: Any) -> bool:
    """A row that only says where a place is: typed by staff, or looked up by Auto-fill or the nightly."""
    return row.override_type == "canonical" and not row.raw_value and (_has_spot(row) or bool(_lookup(row)))


def is_nightly_spot(row: Any) -> bool:
    """What the nightly keeps of a town abroad it looked up. It says nothing about the name, where any other spot makes
    the name a known one: staff gave it, or Auto-fill did for a name that was listed or approved. Only the nightly
    keeps the country with a lookup.
    """
    return bool(_lookup(row) and getattr(row, "address_country", ""))


def _lookup(row: Any) -> str:
    return getattr(row, "nominatim_status", "") or ""


def _renames(rows: Iterable[Any]) -> list[SavedName]:
    """The rows that give a name another one."""
    return [saved for saved in filter(None, map(saved_name, rows)) if saved.name != saved.becomes]


class _Rule(NamedTuple):
    to: str
    row_id: str


class NameRules:
    """What the saved rows do together. `rows` are one season's, in the order of `saves_for`."""

    def __init__(self, rows: Iterable[Any]) -> None:
        self._aliases: dict[str, _Rule] = {}  # by lowercase name
        self._merges: dict[str, _Rule] = {}  # by exact name
        for saved in _renames(rows):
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

    def mapped(self, typed: str) -> str | None:
        """The name staff gave what a family typed. It goes before what the normalizer reads (`resolveValueKeyed`)."""
        rule = self._aliases.get(typed.lower())
        return self.lead(rule.to) if rule else None

    def uses(self, row_id: str) -> bool:
        return any(rule.row_id == row_id for rules in (self._aliases, self._merges) for rule in rules.values())


def seasons_changed(row: Any, synced: Collection[int]) -> list[int]:
    """The seasons an undo of `row` reaches by itself, newest first. The sync keeps only `synced` current; a save for a
    season it has not reached yet waits for that season's first run."""
    reached = {year for year in synced if year >= counts_from(row)}
    if row.year > max(synced):
        reached.add(row.year)
    return sorted(reached, reverse=True)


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
    savers: Mapping[str, str],
) -> list[SavedNameItem]:
    """Every choice about a name that counts in the `viewed` season, newest first, each with what undoing it changes.

    `rows` are one category's, oldest save first, with all that count in a season that is viewed or synced. `listed` names are
    known without staff, `located` ones have a spot without them. `savers` names who saved a row, by its id.
    """
    names = list(dict.fromkeys(saved.name for saved in _renames(rows)))
    in_view = saves_for(viewed, rows)
    shown = NameRules(in_view)

    def kept_name(saved: SavedName) -> SavedNameItem:
        """An approval or a rejection. Undoing one gives nobody another name."""
        row = saved.row
        others = [choice for r in rows if r.id != row.id and (choice := saved_name(r))]
        seasons = seasons_changed(row, synced)
        is_approval = saved.kind == "approval"
        gone, spot_stays = [row], False
        if is_approval:
            keepers = [o.row for o in others if o.becomes == saved.name and o.kind in ("approval", "rename")]
            # `dropSpots` in pocketbase/geonames/undo.go takes the spots too, unless another choice makes the name one.
            # A spot that stays makes it one as well, from its own season on, unless the nightly found it.
            spots = [r for r in rows if is_spot(r) and r.canonical_name == saved.name]
            if keepers:
                spot_stays = any(map(_has_spot, [*keepers, *spots]))
                keepers.extend(r for r in spots if not is_nightly_spot(r))
            else:
                gone.extend(spots)
        else:
            keepers = [o.row for o in others if o.kind == "rejection" and o.name.lower() == saved.name.lower()]
        kept_from = min(map(counts_from, keepers), default=None)
        split = kept_from or seasons[0] + 1
        parts = [s for s in seasons if s >= split], [s for s in seasons if s < split]
        newest = next(r for r in reversed(in_view) if _is_about(r, saved.name) and not is_nightly_spot(r))
        return SavedNameItem(
            id=row.id,
            kind=saved.kind,
            name=saved.name,
            becomes=saved.becomes,
            year=row.year,
            counts_from=counts_from(row),
            saved_at=_saved_at(row),
            saved_by=savers.get(row.id),
            replaced=saved.kind == "approval" and newest.override_type != "canonical",
            kept_from=kept_from,
            changes=[UndoChange(seasons=part, moves=[]) for part in parts if part],
            unchanged_seasons=list(range(counts_from(row), seasons[-1])),
            stays=[],
            drops_name=is_approval and saved.name not in listed and (kept_from is None or kept_from > counts_from(row)),
            drops_spot=is_approval and saved.name not in located and any(map(_has_spot, gone)) and not spot_stays,
        )

    def item(saved: SavedName) -> SavedNameItem:
        if saved.name == saved.becomes:
            return kept_name(saved)
        row = saved.row
        others = [r for r in rows if r.id != row.id]
        seasons = seasons_changed(row, synced)
        changes: list[UndoChange] = []
        for season in seasons:
            moves = _moves(
                [saved.name, *(n for n in names if n != saved.name)],
                NameRules(saves_for(season, rows)),
                NameRules(saves_for(season, others)),
            )
            if changes and changes[-1].moves == moves:
                changes[-1].seasons.append(season)
            else:
                changes.append(UndoChange(seasons=[season], moves=moves))

        left = NameRules(saves_for(seasons[0], others))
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
            counts_from=counts_from(row),
            saved_at=_saved_at(row),
            saved_by=savers.get(row.id),
            kept_from=None,
            replaced=not shown.uses(row.id),
            changes=changes,
            unchanged_seasons=list(range(counts_from(row), seasons[-1])),
            stays=[n for n in names if n not in moved and left.lead(n) == target] if moved else [],
            drops_name=is_rename and saved.becomes not in listed and not made,
            drops_spot=is_rename
            and _has_spot(row)
            and saved.becomes not in located
            and not any(_has_spot(r) for r in made),
        )

    # Reversed first: `updated` comes back in whole seconds, and a tie keeps this order.
    saved_rows = [saved for r in reversed(rows) if counts_from(r) <= viewed and (saved := saved_name(r))]
    return [item(saved) for saved in sorted(saved_rows, key=lambda s: _saved_at(s.row), reverse=True)]


def _is_about(row: Any, name: str) -> bool:
    """Whether `row` decides if `name` is a known one. A mapping only points at the name it gives."""
    return bool(row.canonical_name == name and row.override_type != "alias")


def _has_spot(row: Any) -> bool:
    return bool(row.lat or row.lng)
