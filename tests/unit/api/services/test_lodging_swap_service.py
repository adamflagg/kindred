"""LodgingSwapService: everyone in two weekend spaces trades places in one save (kindred#3667).

The service runs against `FakeDrafts`, which applies the batch it is sent row by row and enforces the write-in
table's unique index after each one, as PocketBase does inside its transaction. So these tests read the rows
that are left, not the requests that were made.
"""

import copy
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

import api.services.lodging_swap_service as swap_module
from api.schemas.lodging import SpaceSwapRequest
from api.services.lodging_roster_service import SessionNotFoundError
from api.services.lodging_swap_service import LodgingSwapService, SwapRefusedError
from bunking.pocketbase_batch import BatchRequest, BatchRequestFailedError, BatchTransportError

PLACEMENTS = "lodging_assignments_draft"
WRITE_INS = "lodging_write_ins_draft"

type Row = dict[str, Any]


def _unit(
    uid: str, *, parent: str = "", container: bool = False, active: bool = True, inventory: str = "family_pool"
) -> SimpleNamespace:
    return SimpleNamespace(
        id=uid,
        code=uid,
        name=uid.title(),
        parent_unit=parent,
        is_container=container,
        is_active=active,
        inventory_class=inventory,
    )


# Two cabins, and a house of two rooms inside a block that also holds a third room.
UNITS = [
    _unit("cabin1"),
    _unit("cabin2"),
    _unit("block", container=True),
    _unit("house", parent="block", container=True),
    _unit("room1", parent="house"),
    _unit("room2", parent="house"),
    _unit("room3", parent="block"),
    _unit("retired", active=False),
    _unit("staff", inventory="staff_default"),
]


class FakeDrafts:
    def __init__(self, placements: dict[str, list[str]], write_ins: list[Row]) -> None:
        self.rows: dict[str, dict[str, Row]] = {
            PLACEMENTS: {
                f"p{name}": {"id": f"p{name}", "units": units, "source": "sync", "staff_touched": False}
                for name, units in placements.items()
            },
            WRITE_INS: {
                f"w{i}": {"id": f"w{i}", "note": "", "party_size": 0, "write_in_key": "", **row}
                for i, row in enumerate(write_ins)
            },
        }
        self.before = copy.deepcopy(self.rows)
        self.batches: list[list[BatchRequest]] = []

    def read(self, table: str) -> list[SimpleNamespace]:
        return [SimpleNamespace(**copy.deepcopy(row)) for row in self.rows[table].values()]

    def send(self, _pb: Any, requests: list[BatchRequest]) -> None:
        self.batches.append(requests)
        for request in requests:
            assert request.method == "PATCH", "a swap only ever updates rows that exist"
            _, _, _, table, _, record_id = request.url.split("/")
            self.rows[table][record_id].update(request.body or {})
            keys = [(row["unit"], row["occupant_name"]) for row in self.rows[WRITE_INS].values()]
            assert len(keys) == len(set(keys)), f"the unique index refuses {request}"

    def placed(self) -> dict[str, list[str]]:
        return {row["id"][1:]: row["units"] for row in self.rows[PLACEMENTS].values()}

    def written_in(self) -> list[tuple[str, str]]:
        return sorted((row["unit"], row["occupant_name"]) for row in self.rows[WRITE_INS].values())


@pytest.fixture
def swap(monkeypatch: pytest.MonkeyPatch) -> Any:
    """`await swap(a, b, placements, write_ins)` runs one swap and returns (drafts, response)."""

    async def run(
        a: str, b: str, placements: dict[str, list[str]] | None = None, write_ins: list[Row] | None = None
    ) -> Any:
        drafts = FakeDrafts(placements or {}, write_ins or [])
        run.drafts = drafts  # type: ignore[attr-defined]
        monkeypatch.setattr(swap_module, "send_batch", drafts.send)
        repo = MagicMock()
        repo.fetch_session = AsyncMock(return_value=SimpleNamespace(id="sess_1"))
        repo.fetch_units = AsyncMock(return_value=UNITS)
        repo.fetch_draft_assignments = AsyncMock(return_value=drafts.read(PLACEMENTS))
        repo.fetch_draft_write_ins = AsyncMock(return_value=drafts.read(WRITE_INS))
        response = await LodgingSwapService(repo).swap(_request(unit_id=a, with_unit_id=b))
        repo.fetch_draft_assignments.assert_awaited_once_with(2026, 1000001, "scn_1")
        repo.fetch_draft_write_ins.assert_awaited_once_with(2026, 1000001, "scn_1")
        return drafts, response

    return run


def _request(**overrides: Any) -> SpaceSwapRequest:
    fields: dict[str, Any] = {
        "year": 2026,
        "session_cm_id": 1000001,
        "scenario": "scn_1",
        "unit_id": "cabin1",
        "with_unit_id": "cabin2",
    }
    return SpaceSwapRequest(**{**fields, **overrides})


def _write_in(unit: str, name: str, **extra: Any) -> Row:
    return {"unit": unit, "occupant_name": name, **extra}


class TestEveryoneTradesPlaces:
    @pytest.mark.asyncio
    async def test_both_spaces_empty_into_each_other_in_one_batch(self, swap: Any) -> None:
        drafts, response = await swap(
            "cabin1",
            "cabin2",
            {"johnson": ["cabin1"], "garcia": ["cabin1"], "chen": ["cabin2"], "sam": ["room3"]},
            [_write_in("cabin1", "Olivia Chen"), _write_in("cabin2", "Riley Sam")],
        )

        assert drafts.placed() == {
            "johnson": ["cabin2"],
            "garcia": ["cabin2"],
            "chen": ["cabin1"],
            "sam": ["room3"],
        }
        assert drafts.written_in() == [("cabin1", "Riley Sam"), ("cabin2", "Olivia Chen")]
        assert len(drafts.batches) == 1
        assert response.moved == 5

    @pytest.mark.asyncio
    async def test_an_empty_destination_makes_it_a_plain_move(self, swap: Any) -> None:
        drafts, response = await swap("cabin1", "cabin2", {"johnson": ["cabin1"]}, [_write_in("cabin1", "Riley Sam")])

        assert drafts.placed() == {"johnson": ["cabin2"]}
        assert drafts.written_in() == [("cabin2", "Riley Sam")]
        assert response.moved == 2

    @pytest.mark.asyncio
    async def test_a_moved_row_is_marked_as_a_staff_decision_and_nobody_else_is(self, swap: Any) -> None:
        """What a drag writes, so the two gestures leave the same row."""
        drafts, _ = await swap("cabin1", "cabin2", {"johnson": ["cabin1"], "sam": ["room3"]})

        rows = drafts.rows[PLACEMENTS]
        assert (rows["pjohnson"]["source"], rows["pjohnson"]["staff_touched"]) == ("staff_manual", True)
        assert rows["psam"] == drafts.before[PLACEMENTS]["psam"]

    @pytest.mark.asyncio
    async def test_a_write_in_keeps_everything_but_its_space(self, swap: Any) -> None:
        """The Jotform link lives in `write_in_key`: losing it returns the filing to the unmatched queue."""
        details = {"note": "Arriving Friday", "party_size": 2, "write_in_key": "wik_1"}
        drafts, _ = await swap("cabin1", "cabin2", {}, [_write_in("cabin1", "Riley Sam", **details)])

        assert drafts.rows[WRITE_INS]["w0"] == {
            "id": "w0",
            "unit": "cabin2",
            "occupant_name": "Riley Sam",
            **details,
        }

    @pytest.mark.asyncio
    @pytest.mark.parametrize("units", [("cabin1", "cabin2"), ("room1", "cabin2"), ("cabin1", "room1")])
    async def test_one_name_written_in_on_both_sides_still_trades(self, swap: Any, units: tuple[str, str]) -> None:
        """The index forbids both rows on one space even for a moment, wherever in each space the row sits."""
        here, there = units
        a, b = ("house" if u == "room1" else u for u in units)
        drafts, _ = await swap(
            a,
            b,
            {},
            [
                _write_in(here, "Riley Sam", note="here", write_in_key="wik_here"),
                _write_in(there, "Riley Sam", note="there", write_in_key="wik_there"),
            ],
        )

        rows = drafts.rows[WRITE_INS]
        assert (rows["w0"]["unit"], rows["w0"]["note"], rows["w0"]["write_in_key"]) == (b, "here", "wik_here")
        assert (rows["w1"]["unit"], rows["w1"]["note"], rows["w1"]["write_in_key"]) == (a, "there", "wik_there")
        assert {row["occupant_name"] for row in rows.values()} == {"Riley Sam"}


class TestBuildingsAndSeveralRooms:
    @pytest.mark.asyncio
    async def test_a_combined_building_sends_everyone_under_it_and_receives_as_a_whole(self, swap: Any) -> None:
        drafts, _ = await swap(
            "house",
            "cabin1",
            {"johnson": ["room1"], "garcia": ["room1", "room2"], "chen": ["house"], "sam": ["cabin1"]},
            [_write_in("room2", "Riley Sam"), _write_in("cabin1", "Olivia Chen")],
        )

        assert drafts.placed() == {
            "johnson": ["cabin1"],
            "garcia": ["cabin1"],
            "chen": ["cabin1"],
            "sam": ["house"],
        }
        assert drafts.written_in() == [("cabin1", "Riley Sam"), ("house", "Olivia Chen")]

    @pytest.mark.asyncio
    async def test_a_party_in_several_rooms_keeps_the_rooms_outside_the_swap(self, swap: Any) -> None:
        drafts, _ = await swap("room1", "cabin1", {"garcia": ["room1", "room3"]})

        assert drafts.placed() == {"garcia": ["cabin1", "room3"]}

    @pytest.mark.asyncio
    async def test_a_party_on_the_whole_building_gives_up_only_the_swapped_room(self, swap: Any) -> None:
        """Split back into rooms, a building's party stands on each of them; the others stay theirs."""
        drafts, _ = await swap("room1", "cabin1", {"garcia": ["block"], "chen": ["cabin1"]})

        assert sorted(drafts.placed()["garcia"]) == ["cabin1", "room2", "room3"]
        assert drafts.placed()["chen"] == ["room1"]

    @pytest.mark.asyncio
    async def test_a_party_in_both_spaces_stays_in_both(self, swap: Any) -> None:
        drafts, response = await swap("room1", "room2", {"garcia": ["house"], "chen": ["room1"]})

        assert drafts.placed() == {"garcia": ["house"], "chen": ["room2"]}
        assert drafts.rows[PLACEMENTS]["pgarcia"] == drafts.before[PLACEMENTS]["pgarcia"]
        assert response.moved == 1


class TestRefusals:
    """Each is refused whole, before anything is sent, with a sentence staff can act on."""

    async def _refused(self, swap: Any, *args: Any) -> str:
        with pytest.raises(SwapRefusedError) as caught:
            await swap(*args)
        assert swap.drafts.batches == []
        return str(caught.value)

    @pytest.mark.asyncio
    async def test_nobody_to_move(self, swap: Any) -> None:
        assert "Nobody" in await self._refused(swap, "cabin1", "cabin2", {"sam": ["room3"]})

    @pytest.mark.asyncio
    async def test_one_party_holding_both_spaces_is_nobody_to_move(self, swap: Any) -> None:
        assert "Nobody" in await self._refused(swap, "room1", "room2", {"sam": ["room1", "room2"]})

    @pytest.mark.asyncio
    async def test_a_write_in_on_the_building_above(self, swap: Any) -> None:
        """One row names one unit, so it cannot follow one room and stay on the others."""
        message = await self._refused(swap, "cabin1", "room1", {"sam": ["cabin1"]}, [_write_in("block", "Olivia Chen")])
        assert "Olivia Chen" in message
        assert "Block" in message

    @pytest.mark.asyncio
    async def test_two_write_ins_of_one_name_cannot_land_in_one_space(self, swap: Any) -> None:
        message = await self._refused(
            swap, "house", "cabin1", {}, [_write_in("room1", "Riley Sam"), _write_in("room2", "Riley Sam")]
        )
        assert "Riley Sam" in message

    @pytest.mark.asyncio
    async def test_a_space_inside_the_other(self, swap: Any) -> None:
        assert "inside" in await self._refused(swap, "room1", "block", {"sam": ["room1"]})

    @pytest.mark.asyncio
    async def test_a_space_the_season_does_not_have(self, swap: Any) -> None:
        assert "Reload" in await self._refused(swap, "cabin1", "gone", {"sam": ["cabin1"]})

    def test_a_space_with_itself_is_not_a_request(self) -> None:
        with pytest.raises(ValidationError):
            _request(with_unit_id="cabin1")

    def test_the_campminder_board_is_not_a_request(self) -> None:
        with pytest.raises(ValidationError):
            _request(scenario="")


class TestWhenTheSaveFails:
    async def _status(self, error: Exception, monkeypatch: pytest.MonkeyPatch) -> int:
        monkeypatch.setattr(swap_module, "send_batch", MagicMock(side_effect=error))
        repo = MagicMock()
        drafts = FakeDrafts({"johnson": ["cabin1"]}, [])
        repo.fetch_session = AsyncMock(return_value=SimpleNamespace(id="sess_1"))
        repo.fetch_units = AsyncMock(return_value=UNITS)
        repo.fetch_draft_assignments = AsyncMock(return_value=drafts.read(PLACEMENTS))
        repo.fetch_draft_write_ins = AsyncMock(return_value=[])
        with pytest.raises(HTTPException) as caught:
            await LodgingSwapService(repo).swap(_request())
        return caught.value.status_code

    @pytest.mark.asyncio
    async def test_a_row_deleted_under_it_is_a_conflict(self, monkeypatch: pytest.MonkeyPatch) -> None:
        error = BatchRequestFailedError(
            index=0, total=1, request=None, status=404, message="", field_errors={}, response=None
        )
        assert await self._status(error, monkeypatch) == 409

    @pytest.mark.asyncio
    async def test_a_lost_connection_is_an_unknown_outcome(self, monkeypatch: pytest.MonkeyPatch) -> None:
        assert await self._status(BatchTransportError("lost"), monkeypatch) == 504

    @pytest.mark.asyncio
    async def test_an_unknown_weekend(self) -> None:
        repo = MagicMock()
        repo.fetch_session = AsyncMock(return_value=None)
        with pytest.raises(SessionNotFoundError):
            await LodgingSwapService(repo).swap(_request())


class TestASpaceTheBoardMayNotDraw:
    """The board leaves these out of its list. One loaded before the space changed can still ask."""

    @pytest.mark.asyncio
    async def test_nobody_is_sent_into_a_deactivated_space(self, swap: Any) -> None:
        with pytest.raises(SwapRefusedError, match="Retired is deactivated"):
            await swap("cabin1", "retired", {"johnson": ["cabin1"]})
        assert swap.drafts.batches == []
        with pytest.raises(SwapRefusedError, match="Retired is deactivated"):
            await swap("retired", "cabin1", {}, [_write_in("cabin1", "Riley Sam")])

    @pytest.mark.asyncio
    async def test_the_people_still_in_one_can_leave_it(self, swap: Any) -> None:
        drafts, _ = await swap("retired", "cabin1", {"johnson": ["retired"]}, [_write_in("retired", "Riley Sam")])
        assert drafts.placed() == {"johnson": ["cabin1"]}
        assert drafts.written_in() == [("cabin1", "Riley Sam")]

    @pytest.mark.asyncio
    async def test_no_write_in_is_sent_into_a_staff_cabin(self, swap: Any) -> None:
        with pytest.raises(SwapRefusedError, match="Staff is staff housing"):
            await swap("cabin1", "staff", {"johnson": ["cabin1"]}, [_write_in("cabin1", "Riley Sam")])
        assert swap.drafts.batches == []

    @pytest.mark.asyncio
    async def test_a_family_can_go_into_a_staff_cabin(self, swap: Any) -> None:
        drafts, _ = await swap("cabin1", "staff", {"johnson": ["cabin1"]}, [_write_in("staff", "Riley Sam")])
        assert drafts.placed() == {"johnson": ["staff"]}
        assert drafts.written_in() == [("cabin1", "Riley Sam")]
