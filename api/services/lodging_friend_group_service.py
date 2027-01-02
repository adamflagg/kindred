"""Weekend friend groups: read, author, edit, dissolve (kindred#1913 half 1).

A friend group is a STAFF-AUTHORED set of households -- "lock these households
together," full stop, per the owner's ruling. It is not derived from
anything: no free-text parsing, no name resolution, no solver. The staff
member is the resolver. NOR does it carry an `intent`: whether a placement
means the same cabin or merely nearby is a property of whatever later
consumes the group, not of the group itself -- see
`api/schemas/lodging_friend_groups.py` for the fuller argument.

WHAT THE "SEAM" IS, AND WHAT IT IS NOT. The issue asks for somewhere a later
solver or "processed requests" pipeline can plug in, while explicitly not
building one. That is `source` and nothing else -- a proposer creates rows in
the same table with `source="proposed"`, and every reader here already handles
it. There is deliberately no proposal queue, no accept/reject state and no
confidence column: each of those is a decision about a pipeline that does not
exist, and inventing them now would fix the shape of one before anybody has
had to live with it.

Its own service and its own repository, rather than more methods on
`LodgingRosterService` / `LodgingWriteService`. Those two are about placements
and the registry behind them; a group is an input to placement and shares no
logic with either. What it DOES share is weekend resolution, so it borrows
`LodgingRepository.fetch_session` rather than growing a second copy of the
session lookup and its type filter.
"""

from __future__ import annotations

import asyncio
from collections import defaultdict
from types import SimpleNamespace
from typing import TYPE_CHECKING, Any, TypeGuard

from pocketbase.client import ClientResponseError  # type: ignore[attr-defined]

from api.constants.collections import LODGING_FRIEND_GROUP_MEMBERS, LODGING_FRIEND_GROUPS
from api.constants.paging import PB_PAGE_SIZE
from api.schemas.lodging_friend_groups import (
    FriendGroup,
    FriendGroupCreateRequest,
    FriendGroupDeleteResponse,
    FriendGroupListResponse,
    FriendGroupMember,
    FriendGroupUpdateRequest,
)
from api.services.lodging_roster_service import SessionNotFoundError
from api.services.pb_read import pb_read
from api.utils.pb_error import batch_error_to_http, pb_error_to_http
from api.utils.pb_filters import pb_escape
from bunking.financial_aid.change_log import new_record_id
from bunking.logging_config import get_logger
from bunking.pocketbase_batch import BatchError, BatchRequest, BatchRequestFailedError, BatchResult, send_batch

if TYPE_CHECKING:
    from api.services.lodging_repository import LodgingRepository
    from pocketbase import PocketBase

logger = get_logger(__name__)

# Reads with no meaningful display order pin the record id, which is stable and
# indexed. `get_full_list` walks LIMIT/OFFSET without an ORDER BY unless given
# one, and SQLite may then return a different row order per request -- silently
# dropping a member from a group.
STABLE_SORT = "id"


class FriendGroupNotFoundError(LookupError):
    """A group id that resolves to nothing. The router answers 404."""


def _s(record: Any, field: str) -> str:
    value = getattr(record, field, "")
    return str(value) if value is not None else ""


def _i(record: Any, field: str) -> int:
    value = getattr(record, field, 0)
    try:
        return int(value)
    except TypeError, ValueError:
        return 0


class LodgingFriendGroupRepository:
    """PocketBase access for the two friend-group collections.

    Mirrors `LodgingRepository`'s shape so the service is testable against a
    mock: every paged read goes through `_page`, which is the only place
    `get_full_list` is named.
    """

    def __init__(self, pb: PocketBase) -> None:
        self.pb = pb

    async def _page(self, collection: str, query_params: dict[str, Any]) -> list[Any]:
        return await pb_read(
            self.pb.collection(collection).get_full_list,
            batch=PB_PAGE_SIZE,
            query_params=query_params,
        )

    async def fetch_groups(self, year: int, session_pb_id: str) -> list[Any]:
        """Every group on one weekend, oldest first.

        Creation order, not name order: the colour palette rotates by group
        count, so the list reads as the sequence staff built it in.
        """
        return await self._page(
            LODGING_FRIEND_GROUPS,
            query_params={"filter": f'year = {year} && session = "{pb_escape(session_pb_id)}"', "sort": "created,id"},
        )

    async def fetch_members(self, group_ids: list[str]) -> list[Any]:
        """Members of the named groups, in one read rather than one per group."""
        if not group_ids:
            return []
        clause = " || ".join(f'group = "{pb_escape(group_id)}"' for group_id in group_ids)
        return await self._page(
            LODGING_FRIEND_GROUP_MEMBERS,
            query_params={"filter": clause, "sort": STABLE_SORT},
        )

    async def find_group(self, group_id: str) -> Any | None:
        try:
            return await pb_read(self.pb.collection(LODGING_FRIEND_GROUPS).get_one, group_id)
        except ClientResponseError as exc:
            if exc.status == 404:
                return None
            raise

    async def delete_group(self, record_id: str) -> None:
        await asyncio.to_thread(self.pb.collection(LODGING_FRIEND_GROUPS).delete, record_id)


def _member_already_gone(exc: BatchError) -> TypeGuard[BatchRequestFailedError]:
    """The batch failed on a delete of a record that is not there. Only members are deleted in a batch here."""
    return (
        isinstance(exc, BatchRequestFailedError)
        and exc.status == 404
        and exc.request is not None
        and exc.request.method == "DELETE"
    )


def _new_member(group_id: str, household_cm_id: int, actor: str) -> BatchRequest:
    return BatchRequest.create(
        LODGING_FRIEND_GROUP_MEMBERS, {"group": group_id, "household_cm_id": household_cm_id, "added_by": actor}
    )


class LodgingFriendGroupService:
    def __init__(self, sessions: LodgingRepository, groups: LodgingFriendGroupRepository) -> None:
        self.sessions = sessions
        self.groups = groups

    async def _group_of_a_running_weekend(self, group_id: str) -> Any:
        """The group's row, or raise. One of a cancelled weekend stays as it is: a household or a group deleted while
        the mark is on would not come back when it is taken off. Unlike summer's, a new name or color is refused too: here
        it travels in the same request as the households."""
        row = await self.groups.find_group(group_id)
        if row is None:
            raise FriendGroupNotFoundError(group_id)
        await self._resolve_session_pb_id(_i(row, "year"), _i(row, "session_cm_id"))
        return row

    async def _resolve_session_pb_id(self, year: int, session_cm_id: int) -> str:
        """CampMinder id -> PocketBase record id, or raise.

        The same resolution every lodging write uses, borrowed rather than
        copied: `fetch_session` is type-filtered to the weekend session types,
        so a summer cm_id 404s here instead of silently authoring a group
        against a session this surface does not own.
        """
        session = await self.sessions.fetch_session(year, session_cm_id)
        if session is None:
            raise SessionNotFoundError(f"No weekend session {session_cm_id} in {year}")
        return str(getattr(session, "id", ""))

    async def _compose(self, year: int, session_cm_id: int, rows: list[Any]) -> list[FriendGroup]:
        """Attach members to group rows in ONE members read, not one per group."""
        group_ids = [_s(row, "id") for row in rows]
        members = await self.groups.fetch_members(group_ids)

        by_group: dict[str, list[FriendGroupMember]] = defaultdict(list)
        for member in members:
            by_group[_s(member, "group")].append(
                FriendGroupMember(
                    household_cm_id=_i(member, "household_cm_id"),
                    added_by=_s(member, "added_by"),
                )
            )

        return [
            FriendGroup(
                group_id=_s(row, "id"),
                year=_i(row, "year") or year,
                session_cm_id=_i(row, "session_cm_id") or session_cm_id,
                name=_s(row, "name"),
                color=_s(row, "color"),
                source=_s(row, "source") or "staff_manual",
                created_by=_s(row, "created_by"),
                members=by_group.get(_s(row, "id"), []),
            )
            for row in rows
        ]

    async def list_groups(self, year: int, session_cm_id: int) -> FriendGroupListResponse:
        session_pb_id = await self._resolve_session_pb_id(year, session_cm_id)
        rows = await self.groups.fetch_groups(year, session_pb_id)
        return FriendGroupListResponse(
            year=year,
            session_cm_id=session_cm_id,
            groups=await self._compose(year, session_cm_id, rows),
        )

    async def create_group(self, request: FriendGroupCreateRequest, actor: str) -> FriendGroup:
        """Author one group and its membership.

        ONE TRANSACTION (kindred#2865): the group and every household in it are
        saved together or not at all, so a failure leaves nothing to find or
        repair and the staff member can simply try again. The group's id is
        made here because its members name it in the same batch.
        """
        session_pb_id = await self._resolve_session_pb_id(request.year, request.session_cm_id)

        group_id = new_record_id()
        data: dict[str, Any] = {
            "id": group_id,
            "session": session_pb_id,
            # kindred#1879: the relation is for joins, this is the durable key.
            "session_cm_id": request.session_cm_id,
            "year": request.year,
            "name": request.name,
            "color": request.color,
            "source": request.source,
            "created_by": actor,
        }

        await self._save(
            [
                BatchRequest.create(LODGING_FRIEND_GROUPS, data),
                *(_new_member(group_id, household_cm_id, actor) for household_cm_id in request.household_cm_ids),
            ]
        )

        return FriendGroup(
            group_id=group_id,
            year=request.year,
            session_cm_id=request.session_cm_id,
            name=request.name,
            color=request.color,
            source=request.source,
            created_by=actor,
            members=[FriendGroupMember(household_cm_id=cm_id, added_by=actor) for cm_id in request.household_cm_ids],
        )

    async def update_group(self, group_id: str, request: FriendGroupUpdateRequest, actor: str) -> FriendGroup:
        """Rename, recolour, or replace the membership.

        `exclude_unset` is what makes this a PATCH rather than a PUT: a
        recolour must not blank the name, and a rename to "" is a real edit
        (blank means "fall back to the auto-name") that must not be confused
        with an omitted field.

        `exclude_none` is stacked alongside it, and closes a gap
        `exclude_unset` alone leaves open: it keys off `model_fields_set`, not
        the value, so an EXPLICIT `{"name": null}` on the wire is "set" and
        would survive into `changes` and write null over a live name. Every
        optional field here already means "leave it alone" at `None` --
        clearing the name is spelled `""`, not `null` -- so a field that is
        `None` is never a value worth writing, whether it arrived as the
        default or as an explicit null.

        Membership is replaced by DIFF, not by delete-all-then-recreate. A
        household that stays in the group keeps its row, its `added_by` and its
        creation time -- and the unique index cannot reject a re-add that races
        its own delete.

        The rename and the membership change are ONE TRANSACTION (kindred#2865),
        as in `create_group`.
        """
        row = await self._group_of_a_running_weekend(group_id)

        changes = request.model_dump(exclude_unset=True, exclude_none=True)
        household_cm_ids = changes.pop("household_cm_ids", None)

        requests: list[BatchRequest] = []
        if changes:
            requests.append(BatchRequest.update(LODGING_FRIEND_GROUPS, group_id, changes))
        if household_cm_ids is not None:
            requests += await self._replace_members(group_id, list(household_cm_ids), actor)
        saved = await self._save(requests)
        if changes:
            row = SimpleNamespace(**saved[0].body)

        year = _i(row, "year")
        session_cm_id = _i(row, "session_cm_id")
        composed = await self._compose(year, session_cm_id, [row])
        return composed[0]

    async def _replace_members(self, group_id: str, wanted: list[int], actor: str) -> list[BatchRequest]:
        """The writes that leave exactly `wanted` in the group: the households leaving, then those joining."""
        existing = await self.groups.fetch_members([group_id])
        by_household = {_i(member, "household_cm_id"): _s(member, "id") for member in existing}
        return [
            *(
                BatchRequest.delete(LODGING_FRIEND_GROUP_MEMBERS, record_id)
                for household_cm_id, record_id in by_household.items()
                if household_cm_id not in wanted
            ),
            *(
                _new_member(group_id, household_cm_id, actor)
                for household_cm_id in wanted
                if household_cm_id not in by_household
            ),
        ]

    async def _save(self, requests: list[BatchRequest]) -> list[BatchResult]:
        """Save every request in one transaction, or raise with nothing saved.

        A member already gone is the state the edit wanted, not a failure --
        two staff dropping the same household, or a double-click. Its 404 rolls
        the whole batch back, so the batch is sent again without that delete.
        The rest is sent as it was: working the membership out afresh would
        drop a household somebody else added in between.
        """
        while True:
            try:
                return await asyncio.to_thread(send_batch, self.groups.pb, requests)
            except BatchError as exc:
                if not _member_already_gone(exc):
                    raise batch_error_to_http(exc) from exc
                requests = [request for request in requests if request is not exc.request]

    async def delete_group(self, group_id: str) -> FriendGroupDeleteResponse:
        """Dissolve a group.

        ONE delete. `lodging_friend_group_members.group` cascades (1500000146),
        so PocketBase sweeps the membership server-side -- the same reason
        summer's draft relation was flipped to cascade, to delete an N+1
        client-side pre-delete loop rather than write one here.
        """
        await self._group_of_a_running_weekend(group_id)

        try:
            await self.groups.delete_group(group_id)
        except ClientResponseError as exc:
            if exc.status == 404:
                return FriendGroupDeleteResponse(group_id=group_id, deleted=False)
            raise pb_error_to_http(exc) from exc

        return FriendGroupDeleteResponse(group_id=group_id, deleted=True)
