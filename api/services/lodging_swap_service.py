"""Everyone in two weekend spaces trades places inside a scenario (kindred#3667).

`POST /api/lodging/swap` names two spaces; the scenario's own rows say who is in each. Every write goes to
`lodging_assignments_draft` or `lodging_write_ins_draft` in one PocketBase transaction, so everyone moves or
nobody does. The CampMinder mirror is never read or written.

A SPACE IS A UNIT AND EVERYTHING BENEATH IT, which is what the board draws on one card. So a combined building
sends everyone placed on it or on any of its rooms, and the people coming back are placed on the building as a
whole, as a drag onto its card places them.

ONLY THE TWO SPACES CHANGE. A party that also holds a room outside the swap keeps it, and a party standing in
both spaces stays in both. A write-in on the building ABOVE a space covers its other rooms too, and one row names
one unit, so it can neither follow one room nor stay behind unseen: that swap is refused.

Nothing here judges fit. A drag onto a space that is too small is allowed and the board flags it; so is this.

The last write wins, as with a drag: a change somebody else saves between the read here and the write is not
detected, unless it deleted a row or took a name. One person works a weekend at a time.
"""

from __future__ import annotations

import asyncio
from collections import Counter
from typing import TYPE_CHECKING, Any

from api.constants.collections import LODGING_ASSIGNMENTS_DRAFT, LODGING_WRITE_INS_DRAFT
from api.schemas.lodging import SpaceSwapRequest, SpaceSwapResponse
from api.services.lodging_roster_service import SessionNotFoundError
from api.services.lodging_write_service import STAFF_SOURCE
from api.utils.pb_error import batch_error_to_http
from bunking.pocketbase_batch import BatchError, BatchRequest, send_batch

if TYPE_CHECKING:
    from api.services.lodging_repository import LodgingRepository


class SwapRefusedError(RuntimeError):
    """This swap cannot be made as asked, and nothing was written. The message is shown to staff."""


def _text(record: Any, field: str) -> str:
    return str(getattr(record, field, "") or "")


class _TwoSpaces:
    """Which side of the swap each registry unit is on."""

    def __init__(self, units: list[Any], a: str, b: str) -> None:
        self.a = a
        self.b = b
        self._units = {_text(unit, "id"): unit for unit in units}
        self._children: dict[str, list[str]] = {}
        for uid, unit in self._units.items():
            self._children.setdefault(_text(unit, "parent_unit"), []).append(uid)

        if a not in self._units or b not in self._units:
            raise SwapRefusedError("One of these spaces is no longer in this season's housing. Reload the board.")
        above_a, above_b = self._above(a), self._above(b)
        if a in above_b or b in above_a:
            raise SwapRefusedError("One of these spaces is inside the other, so they can't swap.")
        self._over = above_a | above_b

    def name(self, uid: str) -> str:
        return _text(self._units[uid], "name")

    def is_closed(self, uid: str) -> bool:
        return not getattr(self._units[uid], "is_active", False)

    def is_staff_housing(self, uid: str) -> bool:
        return _text(self._units[uid], "inventory_class") == "staff_default"

    def is_above(self, uid: str) -> bool:
        """The unit is a building that holds one of the two spaces and other rooms besides."""
        return uid in self._over

    def other_side(self, uid: str) -> str | None:
        """Where somebody on this unit goes, or None when the unit is in neither space."""
        chain = self._above(uid) | {uid}
        if self.a in chain:
            return self.b
        return self.a if self.b in chain else None

    def after(self, unit_ids: list[str]) -> list[str] | None:
        """A placement's units once the two spaces have traded, or None when it does not change."""
        rooms = [room for uid in unit_ids if uid in self._units for room in self._rooms(uid)]
        sides = {self.other_side(room) for room in rooms} - {None}
        if len(sides) != 1:
            return None
        return list(dict.fromkeys(self.other_side(room) or room for room in rooms))

    def _above(self, uid: str) -> set[str]:
        seen: set[str] = set()
        cursor = _text(self._units.get(uid), "parent_unit")
        while cursor in self._units and cursor not in seen:
            seen.add(cursor)
            cursor = _text(self._units[cursor], "parent_unit")
        return seen

    def _rooms(self, uid: str) -> list[str]:
        """The unit itself, unless it is a building above a swapped space: then the rooms it is made of, so the
        swapped one can be told from the rest."""
        found: list[str] = []
        seen: set[str] = set()
        queue = [uid]
        while queue:
            node = queue.pop(0)
            if node in seen:
                continue
            seen.add(node)
            if not self.is_above(node):
                found.append(node)
            else:
                queue.extend(self._children.get(node, []))
        return found


def _placement_writes(spaces: _TwoSpaces, placements: list[Any]) -> list[BatchRequest]:
    writes = []
    for row in placements:
        units = spaces.after([str(uid) for uid in getattr(row, "units", None) or []])
        if units is not None:
            # The same three fields a drag writes (`LodgingWriteService.place_party`).
            body = {"units": units, "source": STAFF_SOURCE, "staff_touched": True}
            writes.append(BatchRequest.update(LODGING_ASSIGNMENTS_DRAFT, str(row.id), body))
    return writes


def _write_in_moves(spaces: _TwoSpaces, write_ins: list[Any]) -> list[tuple[Any, str]]:
    """(row, the unit it goes to) for every write-in in the two spaces."""
    moves: list[tuple[Any, str]] = []
    for row in write_ins:
        unit_id = _text(row, "unit")
        if spaces.is_above(unit_id):
            raise SwapRefusedError(
                f"{_text(row, 'occupant_name') or 'Someone'} is written in for all of {spaces.name(unit_id)}, "
                "so one of its rooms can't swap on its own."
            )
        target = spaces.other_side(unit_id)
        if target is not None:
            moves.append((row, target))

    landing = Counter((target, _text(row, "occupant_name")) for row, target in moves)
    for (target, name), count in landing.items():
        if count > 1:
            raise SwapRefusedError(
                f"{count} write-ins named {name or '(no name)'} would land in {spaces.name(target)} together. "
                "Rename one first."
            )
    return moves


def _refuse_hidden_spaces(spaces: _TwoSpaces, placed: list[BatchRequest], moves: list[tuple[Any, str]]) -> None:
    """Nobody goes where the board would not draw them. `spaceSwap.ts` leaves these spaces out of the list; this is
    for a board loaded before the space changed."""
    write_ins_into = {target for _, target in moves}
    anybody_into = write_ins_into | {uid for write in placed for uid in (write.body or {})["units"]}
    for uid in (spaces.a, spaces.b):
        if uid in anybody_into and spaces.is_closed(uid):
            raise SwapRefusedError(f"{spaces.name(uid)} is deactivated, so nobody can be moved into it.")
        if uid in write_ins_into and spaces.is_staff_housing(uid):
            raise SwapRefusedError(f"{spaces.name(uid)} is staff housing, so a write-in can't be moved into it.")


def _write_in_writes(spaces: _TwoSpaces, moves: list[tuple[Any, str]]) -> list[BatchRequest]:
    """The write-in updates, in an order the (unit, occupant_name) unique index accepts at every step.

    The index is checked after each write, not at the end. A name written in on both sides would meet itself
    halfway, so its first row steps aside under a placeholder until the other has left. Only `unit` changes:
    the note, the size and the Jotform link (`write_in_key`) stay on the row.
    """
    to_b = [(row, target) for row, target in moves if target == spaces.b]
    to_a = [(row, target) for row, target in moves if target == spaces.a]
    on_both_sides = {_text(row, "occupant_name") for row, _ in to_a} & {_text(row, "occupant_name") for row, _ in to_b}

    aside: list[BatchRequest] = []
    last: list[BatchRequest] = []
    for row, target in to_b:
        body: dict[str, Any] = {"unit": target}
        name = _text(row, "occupant_name")
        if name in on_both_sides:
            aside.append(BatchRequest.update(LODGING_WRITE_INS_DRAFT, str(row.id), {"occupant_name": f"swap:{row.id}"}))
            body["occupant_name"] = name
        last.append(BatchRequest.update(LODGING_WRITE_INS_DRAFT, str(row.id), body))
    first = [BatchRequest.update(LODGING_WRITE_INS_DRAFT, str(row.id), {"unit": target}) for row, target in to_a]
    return [*aside, *first, *last]


class LodgingSwapService:
    def __init__(self, repository: LodgingRepository) -> None:
        self.repository = repository

    async def swap(self, request: SpaceSwapRequest) -> SpaceSwapResponse:
        year, session_cm_id = request.year, request.session_cm_id
        if await self.repository.fetch_session(year, session_cm_id) is None:
            raise SessionNotFoundError(f"No weekend session {session_cm_id} in {year}")
        units, placements, write_ins = await asyncio.gather(
            self.repository.fetch_units(year),
            self.repository.fetch_draft_assignments(year, session_cm_id, request.scenario),
            self.repository.fetch_draft_write_ins(year, session_cm_id, request.scenario),
        )

        spaces = _TwoSpaces(units, request.unit_id, request.with_unit_id)
        moves = _write_in_moves(spaces, write_ins)
        placed = _placement_writes(spaces, placements)
        moved = len(placed) + len(moves)
        if moved == 0:
            raise SwapRefusedError("Nobody would move: these two spaces hold the same people, or no one.")
        _refuse_hidden_spaces(spaces, placed, moves)

        try:
            await asyncio.to_thread(send_batch, self.repository.pb, [*placed, *_write_in_writes(spaces, moves)])
        except BatchError as exc:
            raise batch_error_to_http(exc) from exc
        return SpaceSwapResponse(moved=moved)
