"""A write-in push, its undo, and a friend group save everything or nothing (kindred#2865), on a real PocketBase.

The unit tests run the same operations against a fake that copies PocketBase's rules. Here PocketBase itself checks
the unique indexes and does the rolling back. A failure in the middle of a save is a SQLite trigger that refuses one
row, so it happens where a real one would: inside the database, after some of the writes have been made.
"""

from collections.abc import Callable, Iterator
from contextlib import contextmanager
from itertools import count
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi import HTTPException

from api.schemas.lodging import PushExecuteRequest, PushExecuteResponse
from api.schemas.lodging_friend_groups import FriendGroupCreateRequest, FriendGroupUpdateRequest
from api.services.lodging_friend_group_service import LodgingFriendGroupRepository, LodgingFriendGroupService
from api.services.lodging_repository import LodgingRepository
from api.services.lodging_write_service import LodgingWriteService
from tests.integration.pocketbase.conftest import ScratchPocketBase

pytestmark = pytest.mark.asyncio

YEAR = 2026
STAFF = "staff@example.com"
TABLES = ("lodging_write_ins", "lodging_write_in_pushes", "lodging_friend_groups", "lodging_friend_group_members")
_weekends = count(1000001)

# Fictional household CampMinder ids: the Johnsons, the Garcias, the Chens.
JOHNSON, GARCIA, CHEN = 2000001, 2000002, 2000003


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


@pytest.fixture
def weekend(scratch_pocketbase: ScratchPocketBase) -> Weekend:
    return Weekend(scratch_pocketbase)


@pytest.fixture
def mixed(weekend: Weekend) -> Weekend:
    """A conflict in cedar (same occupant, new party size), a remove in fern, two adds in aspen."""
    weekend.write_in("cedar", "Emma Johnson", party_size=1, note="late arrival", write_in_key="key-live")
    weekend.write_in("fern", "Liam Garcia", note="needs a crib")
    weekend.write_in("cedar", "Emma Johnson", scenario=True, party_size=3, write_in_key="key-draft")
    weekend.write_in("aspen", "Olivia Chen", scenario=True, party_size=2)
    weekend.write_in("aspen", "Riley Sam", scenario=True)
    return weekend


BEFORE = [("cedar", "Emma Johnson", 1, "late arrival", "key-live"), ("fern", "Liam Garcia", 0, "needs a crib", "")]
AFTER = [
    ("aspen", "Olivia Chen", 2, "", ""),
    ("aspen", "Riley Sam", 0, "", ""),
    ("cedar", "Emma Johnson", 3, "", "key-draft"),
]


class TestPush:
    async def test_a_push_and_its_undo_round_trip(self, mixed: Weekend) -> None:
        out = await mixed.push()

        assert (out.added, out.removed, out.replaced, out.no_op) == (3, 2, 1, False)
        assert mixed.live() == AFTER
        [record] = mixed.pushes()
        assert (record.id, record.pushed_by, record.unpushed_at) == (out.push_id, STAFF, "")
        assert sorted(change["action"] for change in record.changes) == ["add", "add", "add", "remove", "remove"]

        assert await mixed.undo(out.push_id) == (3, 2)
        assert mixed.live() == BEFORE
        [record] = mixed.pushes()
        assert record.unpushed_at != ""

    @pytest.mark.parametrize("occupant", ["Emma Johnson", "Olivia Chen", "Riley Sam"])
    async def test_a_push_that_fails_part_way_changes_nothing(self, mixed: Weekend, occupant: str) -> None:
        before = mixed.everything()

        with (
            mixed.refusing("INSERT", "lodging_write_ins", f"NEW.occupant_name = '{occupant}'"),
            pytest.raises(HTTPException) as exc,
        ):
            await mixed.push()

        assert exc.value.status_code == 400
        assert mixed.everything() == before

        out = await mixed.push()
        assert (out.added, out.removed) == (3, 2)
        assert mixed.live() == AFTER
        assert len(mixed.pushes()) == 1

    @pytest.mark.parametrize(
        ("event", "table", "when"),
        [
            ("INSERT", "lodging_write_ins", "NEW.occupant_name = 'Liam Garcia'"),
            ("DELETE", "lodging_write_ins", "OLD.occupant_name = 'Riley Sam'"),
            ("UPDATE", "lodging_write_in_pushes", "NEW.unpushed_at != ''"),
        ],
        ids=["a recreate", "a delete", "the stamp"],
    )
    async def test_an_undo_that_fails_part_way_changes_nothing(
        self, mixed: Weekend, event: str, table: str, when: str
    ) -> None:
        push_id = (await mixed.push()).push_id
        before = mixed.everything()

        with mixed.refusing(event, table, when), pytest.raises(HTTPException) as exc:
            await mixed.undo(push_id)

        assert exc.value.status_code == 400
        assert mixed.everything() == before

        assert await mixed.undo(push_id) == (3, 2)
        assert mixed.live() == BEFORE

    async def test_a_name_taken_after_the_checks_is_a_conflict(
        self, mixed: Weekend, monkeypatch: pytest.MonkeyPatch
    ) -> None:
        """Somebody writes the same person into the same cabin after the push has read the board."""
        read_the_board = mixed.writes._live_rows_with_ids

        async def then_somebody_else_writes(year: int, session_cm_id: int) -> Any:
            rows = await read_the_board(year, session_cm_id)
            mixed.write_in("aspen", "Riley Sam", party_size=5)
            return rows

        monkeypatch.setattr(mixed.writes, "_live_rows_with_ids", then_somebody_else_writes)
        with pytest.raises(HTTPException) as exc:
            await mixed.push()

        assert exc.value.status_code == 409
        assert mixed.live() == [("aspen", "Riley Sam", 5, "", ""), *BEFORE]
        assert mixed.pushes() == []


class TestFriendGroups:
    async def test_a_group_and_its_households_are_saved(self, weekend: Weekend) -> None:
        group_id = await weekend.group(JOHNSON, GARCIA)

        listed = await weekend.groups.list_groups(YEAR, weekend.cm_id)
        [group] = listed.groups
        assert (group.group_id, group.name, group.color, group.source) == (
            group_id,
            "Carpool",
            "#22c55e",
            "staff_manual",
        )
        assert sorted((m.household_cm_id, m.added_by) for m in group.members) == [(JOHNSON, STAFF), (GARCIA, STAFF)]

    async def test_a_create_that_fails_part_way_leaves_no_group(self, weekend: Weekend) -> None:
        before = weekend.everything()

        with (
            weekend.refusing("INSERT", "lodging_friend_group_members", f"NEW.household_cm_id = {GARCIA}"),
            pytest.raises(HTTPException) as exc,
        ):
            await weekend.group(JOHNSON, GARCIA)

        assert exc.value.status_code == 400
        assert weekend.everything() == before

        await weekend.group(JOHNSON, GARCIA)
        assert await weekend.saved_groups() == [("Carpool", [JOHNSON, GARCIA])]

    EDIT = FriendGroupUpdateRequest(name="Neighbours", household_cm_ids=[JOHNSON, CHEN])

    async def test_an_edit_that_fails_part_way_changes_nothing(self, weekend: Weekend) -> None:
        group_id = await weekend.group(JOHNSON, GARCIA)
        before = weekend.everything()

        with (
            weekend.refusing("INSERT", "lodging_friend_group_members", f"NEW.household_cm_id = {CHEN}"),
            pytest.raises(HTTPException) as exc,
        ):
            await weekend.groups.update_group(group_id, self.EDIT, STAFF)

        assert exc.value.status_code == 400
        assert weekend.everything() == before

        saved = await weekend.groups.update_group(group_id, self.EDIT, STAFF)
        assert (saved.group_id, saved.name, saved.color, saved.year, saved.session_cm_id) == (
            group_id,
            "Neighbours",
            "#22c55e",
            YEAR,
            weekend.cm_id,
        )
        assert await weekend.saved_groups() == [("Neighbours", [JOHNSON, CHEN])]

    @pytest.mark.parametrize(
        ("edit", "saved"),
        [
            (EDIT, ("Neighbours", [JOHNSON, CHEN])),
            (FriendGroupUpdateRequest(household_cm_ids=[JOHNSON]), ("Carpool", [JOHNSON])),
        ],
        ids=["among other changes", "alone"],
    )
    async def test_a_household_somebody_else_just_dropped_does_not_fail_the_edit(
        self,
        weekend: Weekend,
        monkeypatch: pytest.MonkeyPatch,
        edit: FriendGroupUpdateRequest,
        saved: tuple[str, list[int]],
    ) -> None:
        group_id = await weekend.group(JOHNSON, GARCIA)
        _after_the_members_are_read(
            monkeypatch,
            weekend.groups.groups,
            lambda member: member.household_cm_id == GARCIA,
        )

        await weekend.groups.update_group(group_id, edit, STAFF)

        assert await weekend.saved_groups() == [saved]


def _after_the_members_are_read(
    monkeypatch: pytest.MonkeyPatch, repository: LodgingFriendGroupRepository, drop: Callable[[SimpleNamespace], bool]
) -> None:
    """Another staff member drops these households between this edit's read and its save."""
    read = repository.fetch_members

    async def then_somebody_else_drops(group_ids: list[str]) -> list[Any]:
        members = await read(group_ids)
        for member in filter(drop, members):
            repository.pb.collection("lodging_friend_group_members").delete(member.id)
        return members

    monkeypatch.setattr(repository, "fetch_members", then_somebody_else_drops)
