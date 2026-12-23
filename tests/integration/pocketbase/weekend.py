"""One weekend on the scratch PocketBase, and the lodging services pointed at it.

Import this inside a fixture, never at the top of a test file. The api package reads its settings when it is
imported, and tests/unit/api/conftest.py has to set AUTH_MODE before that happens; pytest collects this folder first.
"""

from collections.abc import Iterator
from contextlib import contextmanager
from itertools import count
from typing import Any

import bunking  # noqa: F401 -- before any api module: importing api first runs into a cycle between the two
from api.schemas.lodging import PushExecuteRequest, PushExecuteResponse
from api.schemas.lodging_friend_groups import FriendGroup, FriendGroupCreateRequest, FriendGroupUpdateRequest
from api.services.lodging_friend_group_service import LodgingFriendGroupRepository, LodgingFriendGroupService
from api.services.lodging_repository import LodgingRepository
from api.services.lodging_write_service import LodgingWriteService
from tests.integration.pocketbase.conftest import ScratchPocketBase

YEAR = 2026
STAFF = "staff@example.com"
TABLES = ("lodging_write_ins", "lodging_write_in_pushes", "lodging_friend_groups", "lodging_friend_group_members")
_weekends = count(1000001)


class Weekend:
    """One weekend with three cabins and an empty scenario. Each test gets its own."""

    def __init__(self, scratch: ScratchPocketBase) -> None:
        self.scratch = scratch
        self.pb = scratch.pb
        self.cm_id = next(_weekends)
        self.session = self.create(
            "camp_sessions",
            cm_id=self.cm_id,
            name=f"Family weekend {self.cm_id}",
            year=YEAR,
            start_date="2026-09-04",
            end_date="2026-09-07",
            session_type="family",
        )
        self.scenario = self.create("saved_scenarios", name="Plan", session=self.session, year=YEAR)
        area = self.create("lodging_areas", name="Meadow", code=f"meadow-{self.cm_id}", year=YEAR)
        self.units = {
            name: self.create(
                "lodging_units",
                area=area,
                name=name,
                code=f"{name}-{self.cm_id}",
                year=YEAR,
                sleeps=4,
                is_active=True,
                inventory_class="family_pool",
            )
            for name in ("cedar", "fern", "aspen")
        }
        self.writes = LodgingWriteService(LodgingRepository(self.pb))
        self.groups = LodgingFriendGroupService(LodgingRepository(self.pb), LodgingFriendGroupRepository(self.pb))

    def create(self, table: str, **body: Any) -> str:
        return str(self.pb.collection(table).create(body).id)

    def write_in(self, unit: str, name: str, *, scenario: bool = False, **extra: Any) -> None:
        row = {"unit": self.units[unit], "session": self.session, "session_cm_id": self.cm_id, "year": YEAR}
        body = {**row, "occupant_name": name, **extra}
        if scenario:
            self.create("lodging_write_ins_draft", **body, scenario=self.scenario)
        else:
            self.create("lodging_write_ins", **body)

    def live(self) -> list[tuple[str, str, int, str, str]]:
        """(cabin, occupant, party size, note, Jotform link) for everyone on the live board."""
        cabins = {record_id: name for name, record_id in self.units.items()}
        rows: list[Any] = self.pb.collection("lodging_write_ins").get_full_list(
            query_params={"filter": f"session_cm_id = {self.cm_id}"}
        )
        return sorted((cabins[r.unit], r.occupant_name, r.party_size, r.note, r.write_in_key) for r in rows)

    def pushes(self) -> list[Any]:
        return list(
            self.pb.collection("lodging_write_in_pushes").get_full_list(
                query_params={"filter": f"session_cm_id = {self.cm_id}"}
            )
        )

    def everything(self) -> dict[str, dict[str, Any]]:
        """Every row in every table these saves touch, record ids and timestamps included."""
        return {
            table: {row.id: vars(row) for row in self.pb.collection(table).get_full_list(batch=1000)}
            for table in TABLES
        }

    async def push(self) -> PushExecuteResponse:
        """Push the scenario, taking its side of everything."""
        preview = await self.writes.preview_push(YEAR, self.cm_id, self.scenario)
        take: dict[str, Any] = {"conflict": "scenario", "remove": "remove"}
        decisions = {b.key: take[b.cls] for b in preview.buildings if b.cls in take}
        request = PushExecuteRequest(
            year=YEAR, session_cm_id=self.cm_id, scenario=self.scenario, digest=preview.digest, decisions=decisions
        )
        return await self.writes.execute_push(request, pushed_by=STAFF)

    async def undo(self, push_id: str) -> tuple[int, int]:
        out = await self.writes.unpush(push_id, YEAR, self.cm_id)
        return out.deleted, out.restored

    async def group(self, *households: int) -> str:
        request = FriendGroupCreateRequest(
            year=YEAR, session_cm_id=self.cm_id, name="Carpool", color="#22c55e", household_cm_ids=list(households)
        )
        return (await self.groups.create_group(request, STAFF)).group_id

    async def edit_group(self, group_id: str, **edit: Any) -> FriendGroup:
        return await self.groups.update_group(group_id, FriendGroupUpdateRequest(**edit), STAFF)

    async def saved_groups(self) -> list[tuple[str, list[int]]]:
        listed = await self.groups.list_groups(YEAR, self.cm_id)
        return [(g.name, sorted(m.household_cm_id for m in g.members)) for g in listed.groups]

    @contextmanager
    def refusing(self, event: str, table: str, when: str) -> Iterator[None]:
        """While this is open, the database refuses the one write described."""
        self.scratch.sql(
            f"CREATE TRIGGER scratch_refusal BEFORE {event} ON {table} WHEN {when} "
            "BEGIN SELECT RAISE(ABORT, 'refused by the test'); END"
        )
        try:
            yield
        finally:
            self.scratch.sql("DROP TRIGGER scratch_refusal")
