"""Moving campers between cabins in a summer scenario (`bunk_assignments_draft`).

One planner, two ways to save. `plan` turns moves into the exact record writes, and both routes in
`api/routers/scenarios.py` use it, so they cannot leave different rows:

- `PUT /{scenario_id}/assignments` moves one camper and saves with `write_one`.
- `PUT /{scenario_id}/assignments/batch` moves several (the board's cabin swap and lock-group drag) and
  saves with `write_all`: one PocketBase transaction, so everyone moves or nobody does (kindred#2865).

Applying a solver run (`api/routers/solver.py`) plans its own writes and saves them with `write_all` too.

THE CLIENT IS INJECTED, NEVER IMPORTED, for the reason `summer_scenario_write_service.py` gives: the router
passes its own `pb`, which is the object the router tests patch.
"""

from __future__ import annotations

import asyncio
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from itertools import batched
from typing import TYPE_CHECKING, Any, Literal

from fastapi import HTTPException

from api.constants.collections import BUNK_ASSIGNMENTS_DRAFT, BUNK_PLANS, BUNKS, PERSONS, SAVED_SCENARIOS
from api.constants.paging import PB_PAGE_SIZE
from api.utils.pb_filters import pb_escape
from bunking.logging_config import get_logger
from bunking.models import ScenarioAssignmentMove
from bunking.pocketbase_batch import BatchRequest, send_batch

if TYPE_CHECKING:
    from api.services.session_context import SessionContext
    from pocketbase import PocketBase

logger = get_logger(__name__)

# Ids per read. 100 `person = "<15-char id>"` terms come to about 3,000 characters, under PocketBase's
# 3,500-character filter limit.
_ID_CHUNK = 100


@dataclass(frozen=True)
class DraftWrite:
    """One write to `bunk_assignments_draft`. `record_id` is empty for a create, `body` for a delete."""

    action: Literal["create", "update", "delete"]
    record_id: str
    body: dict[str, Any]

    def to_batch_request(self) -> BatchRequest:
        if self.action == "create":
            return BatchRequest.create(BUNK_ASSIGNMENTS_DRAFT, self.body)
        if self.action == "update":
            return BatchRequest.update(BUNK_ASSIGNMENTS_DRAFT, self.record_id, self.body)
        return BatchRequest.delete(BUNK_ASSIGNMENTS_DRAFT, self.record_id)


class SummerAssignmentService:
    def __init__(self, pb: PocketBase) -> None:
        self.pb = pb

    async def plan(
        self,
        ctx: SessionContext,
        scenario_id: str,
        moves: Sequence[ScenarioAssignmentMove],
        *,
        locked: bool | None = None,
    ) -> list[DraftWrite]:
        """The writes that carry out ``moves``; a camper already unassigned needs none, so there may be fewer.

        Reads only. An id that does not resolve raises an HTTPException naming it, so a caller that writes after
        this returns never writes part of a request that had a bad id in it.

        ``locked`` None leaves an existing row's lock alone and creates a row unlocked.
        """
        await asyncio.to_thread(self.pb.collection(SAVED_SCENARIOS).get_one, scenario_id)

        session_pb_ids = await self._sessions(ctx, {move.session_cm_id for move in moves})
        people = await self._by_cm_id(PERSONS, "Person", [move.person_id for move in moves], ctx.year)
        existing = await self._existing_rows(scenario_id, [person.id for person in people.values()], ctx.year)
        bunks = await self._by_cm_id(BUNKS, "Bunk", [m.bunk_id for m in moves if m.bunk_id is not None], ctx.year)

        writes: list[DraftWrite] = []
        bunk_plans: dict[tuple[int, int], str] = {}
        for move in moves:
            person_pb_id = people[move.person_id].id
            session_pb_id = session_pb_ids[move.session_cm_id]
            rows = existing.get(person_pb_id, {})
            # The row already under this session, if any: moving another one onto it would break the unique index,
            # and one refused row refuses everyone's save. Solver apply picks the same way.
            row_id = rows.get(session_pb_id) or next(iter(rows.values()), None)
            if move.bunk_id is None:
                if row_id is not None:
                    writes.append(DraftWrite("delete", row_id, {}))
                continue

            # An update needs the plan too: a row whose session has no plan for its cabin is emptied by the nightly
            # clean-up. A swap or a group touches one or two cabins, so this is one read per cabin and session.
            bunk = bunks[move.bunk_id]
            key = (move.bunk_id, move.session_cm_id)
            if key not in bunk_plans:
                bunk_plans[key] = await self._bunk_plan(*key, getattr(bunk, "name", ""), ctx.year)
            # The session as well: a camper who changed session has a row under the old one, which the board, reading
            # by session, would never show in the new cabin.
            body: dict[str, Any] = {"bunk": bunk.id, "session": session_pb_id, "bunk_plan": bunk_plans[key]}
            if row_id is not None:
                if locked is not None:
                    body["assignment_locked"] = locked
                writes.append(DraftWrite("update", row_id, body))
                continue

            body |= {
                "scenario": scenario_id,
                "person": person_pb_id,
                "year": ctx.year,
                "assignment_locked": bool(locked),
            }
            writes.append(DraftWrite("create", "", body))
        return writes

    async def write_one(self, write: DraftWrite) -> None:
        drafts = self.pb.collection(BUNK_ASSIGNMENTS_DRAFT)
        if write.action == "create":
            await asyncio.to_thread(drafts.create, write.body)
        elif write.action == "update":
            await asyncio.to_thread(drafts.update, write.record_id, write.body)
        else:
            await asyncio.to_thread(drafts.delete, write.record_id)

    async def write_all(self, writes: Sequence[DraftWrite]) -> None:
        """Save every write in one transaction. Raises `BatchError`; see `send_batch` for what each kind means."""
        await asyncio.to_thread(send_batch, self.pb, [write.to_batch_request() for write in writes])

    async def _sessions(self, ctx: SessionContext, cm_ids: Iterable[int]) -> dict[int, str]:
        """CampMinder session id -> record id. A board shows its AG sessions' campers beside its own."""
        resolved = {ctx.session_cm_id: ctx.session_pb_id}
        for cm_id in sorted(set(cm_ids) - {ctx.session_cm_id}):
            pb_id = await ctx.id_cache.get_session_pb_id(cm_id)
            if pb_id is None:
                raise HTTPException(
                    status_code=404, detail=f"Session with CampMinder ID {cm_id} not found for year {ctx.year}"
                )
            resolved[cm_id] = pb_id
        return resolved

    async def _by_cm_id(self, collection: str, label: str, cm_ids: Iterable[int], year: int) -> dict[int, Any]:
        """CampMinder id -> record for every id given, or a 404 naming the first that has none this year."""
        wanted = sorted(set(cm_ids))
        found: dict[int, Any] = {}
        for chunk in batched(wanted, _ID_CHUNK, strict=False):
            terms = " || ".join(f"cm_id = {int(cm_id)}" for cm_id in chunk)
            rows = await asyncio.to_thread(
                self.pb.collection(collection).get_full_list,
                batch=PB_PAGE_SIZE,
                query_params={"filter": f"({terms}) && year = {year}"},
            )
            found |= {int(getattr(row, "cm_id", 0)): row for row in rows}
        for cm_id in wanted:
            if cm_id not in found:
                raise HTTPException(status_code=404, detail=f"{label} with cm_id {cm_id} not found for year {year}")
        return found

    async def _existing_rows(
        self, scenario_id: str, person_pb_ids: Iterable[str], year: int
    ) -> dict[str, dict[str, str]]:
        """Person record id -> their rows in this scenario, as session record id -> row id.

        Not narrowed to a session: a camper should have one row per scenario, whichever session it was made under.
        """
        found: dict[str, dict[str, str]] = {}
        for chunk in batched(sorted(person_pb_ids), _ID_CHUNK, strict=False):
            terms = " || ".join(f'person = "{pb_escape(pb_id)}"' for pb_id in chunk)
            rows = await asyncio.to_thread(
                self.pb.collection(BUNK_ASSIGNMENTS_DRAFT).get_full_list,
                batch=PB_PAGE_SIZE,
                query_params={"filter": f'scenario = "{pb_escape(scenario_id)}" && ({terms}) && year = {year}'},
            )
            for row in rows:
                found.setdefault(getattr(row, "person", ""), {})[getattr(row, "session", "")] = row.id
        return found

    async def _bunk_plan(self, bunk_cm_id: int, session_cm_id: int, bunk_name: str, year: int) -> str:
        plans = await asyncio.to_thread(
            self.pb.collection(BUNK_PLANS).get_full_list,
            batch=PB_PAGE_SIZE,
            query_params={
                "filter": f"bunk.cm_id = {int(bunk_cm_id)} && session.cm_id = {int(session_cm_id)} && year = {year}"
            },
        )
        if not plans:
            logger.warning(f"No bunk_plan found: bunk_cm_id={bunk_cm_id}, session_cm_id={session_cm_id}, year={year}")
            # The board shows a 409's text to staff as it is, so it holds no CampMinder ids.
            raise HTTPException(status_code=409, detail=f"{bunk_name} is not set up for their session.")
        plan_id: str = plans[0].id
        return plan_id
