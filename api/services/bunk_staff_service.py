"""Who staffed each cabin in a season, for the people who hold Staff retention (owner rulings 262, 281).

The staff table is admin only: it holds pay, contracts and why somebody left. This reads it for the holders, and asks
PocketBase only for the names and for the status an admin's answer carries, so nothing else of it can get out.
"""

from __future__ import annotations

from itertools import batched
from typing import TYPE_CHECKING, Any

from api.constants.collections import BUNK_ASSIGNMENTS, CAMP_SESSIONS, STAFF
from api.schemas.metrics import BunkStaffCabin, BunkStaffMember, BunkStaffResponse
from api.services.pb_read import pb_read_all
from api.utils.cancelled import RUNNING_SIGN_UPS_FILTER
from api.utils.pb_filters import pb_escape
from bunking.households.family_name import called_full_name

if TYPE_CHECKING:
    from pocketbase import PocketBase

_STAFF_FIELDS = (
    "person,status,expand.person.cm_id,expand.person.first_name,expand.person.last_name,"
    "expand.person.preferred_name,expand.person.retired_at"
)
_ASSIGNMENT_FIELDS = "person,expand.bunk.name,expand.session.name,expand.session.session_type,expand.session.parent_id"
# Counselors named in one filter: it travels in the address.
_BATCH = 50


def _member(person: Any, status: str | None) -> BunkStaffMember | None:
    name = called_full_name(person.first_name, person.preferred_name, person.last_name)
    if not name:
        return None
    # A counselor CampMinder no longer returns keeps the row, marked (OD-08).
    return BunkStaffMember(person_id=person.cm_id, name=name, status=status, retired_at=person.retired_at or None)


async def bunk_staff(pb: PocketBase, year: int, *, with_status: bool) -> BunkStaffResponse:
    """`with_status` adds whether somebody resigned or was let go, which only an admin may read."""

    async def rows(collection: str, query: dict[str, str]) -> list[Any]:
        return await pb_read_all(pb.collection(collection), query | {"sort": "id"})

    members: dict[str, BunkStaffMember] = {}
    for record in await rows(
        STAFF, {"filter": f"bunk_staff = true && year = {year}", "expand": "person", "fields": _STAFF_FIELDS}
    ):
        person = record.expand.get("person")
        member = _member(person, (record.status or None) if with_status else None) if person else None
        if member:
            members[record.person] = member
    if not members:
        return BunkStaffResponse(year=year, cabins=[])

    sessions = await rows(CAMP_SESSIONS, {"filter": f"year = {year}", "fields": "cm_id,name"})
    session_names = {int(s.cm_id): s.name for s in sessions}

    # (session, bunk) -> its counselors by person, each once.
    cabins: dict[tuple[str, str], dict[int, BunkStaffMember]] = {}
    for some in batched(members, _BATCH, strict=False):
        named = " || ".join(f'person = "{pb_escape(pb_id)}"' for pb_id in some)
        for record in await rows(
            BUNK_ASSIGNMENTS,
            {
                "filter": f"year = {year} && ({named}) && {RUNNING_SIGN_UPS_FILTER}",
                "expand": "session,bunk",
                "fields": _ASSIGNMENT_FIELDS,
            },
        ):
            session, bunk = record.expand.get("session"), record.expand.get("bunk")
            if not session or not bunk or not bunk.name:
                continue
            # An all-gender session goes under its parent, as the retention figures these names join have it.
            parent = session.parent_id if session.session_type == "ag" else None
            name = session_names.get(int(parent), session.name) if parent else session.name
            if not name:
                continue
            member = members[record.person]
            cabins.setdefault((name, bunk.name), {})[member.person_id] = member

    return BunkStaffResponse(
        year=year,
        cabins=[
            BunkStaffCabin(session=session, bunk=bunk, staff=list(staff.values()))
            for (session, bunk), staff in cabins.items()
        ],
    )
