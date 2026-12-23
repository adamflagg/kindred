"""A write-in push, its undo, and a friend group save everything or nothing (kindred#2865), on a real PocketBase.

The unit tests run the same operations against a fake that copies PocketBase's rules. Here PocketBase itself checks
the unique indexes and does the rolling back. A failure in the middle of a save is a SQLite trigger that refuses one
row, so it happens where a real one would: inside the database, after some of the writes have been made.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

import pytest
from fastapi import HTTPException

from tests.integration.pocketbase.conftest import ScratchPocketBase

if TYPE_CHECKING:
    from tests.integration.pocketbase.weekend import Weekend

pytestmark = pytest.mark.asyncio

YEAR = 2026
STAFF = "staff@example.com"

# Fictional household CampMinder ids: the Johnsons, the Garcias, the Chens.
JOHNSON, GARCIA, CHEN = 2000001, 2000002, 2000003


@pytest.fixture
def weekend(scratch_pocketbase: ScratchPocketBase) -> Weekend:
    from tests.integration.pocketbase.weekend import Weekend  # here, not above: see its docstring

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

    async def test_an_edit_that_fails_part_way_changes_nothing(self, weekend: Weekend) -> None:
        group_id = await weekend.group(JOHNSON, GARCIA)
        before = weekend.everything()

        with (
            weekend.refusing("INSERT", "lodging_friend_group_members", f"NEW.household_cm_id = {CHEN}"),
            pytest.raises(HTTPException) as exc,
        ):
            await weekend.edit_group(group_id, name="Neighbours", household_cm_ids=[JOHNSON, CHEN])

        assert exc.value.status_code == 400
        assert weekend.everything() == before

        saved = await weekend.edit_group(group_id, name="Neighbours", household_cm_ids=[JOHNSON, CHEN])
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
            ({"name": "Neighbours", "household_cm_ids": [JOHNSON, CHEN]}, ("Neighbours", [JOHNSON, CHEN])),
            ({"household_cm_ids": [JOHNSON]}, ("Carpool", [JOHNSON])),
        ],
        ids=["among other changes", "alone"],
    )
    async def test_a_household_somebody_else_just_dropped_does_not_fail_the_edit(
        self,
        weekend: Weekend,
        monkeypatch: pytest.MonkeyPatch,
        edit: dict[str, Any],
        saved: tuple[str, list[int]],
    ) -> None:
        group_id = await weekend.group(JOHNSON, GARCIA)
        read = weekend.groups.groups.fetch_members

        async def then_somebody_else_drops_garcia(group_ids: list[str]) -> list[Any]:
            members = await read(group_ids)
            for member in members:
                if member.household_cm_id == GARCIA:
                    weekend.pb.collection("lodging_friend_group_members").delete(member.id)
            return members

        monkeypatch.setattr(weekend.groups.groups, "fetch_members", then_somebody_else_drops_garcia)
        await weekend.edit_group(group_id, **edit)

        assert await weekend.saved_groups() == [saved]
