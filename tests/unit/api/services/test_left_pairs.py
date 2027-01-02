"""The pairs staff left as they are (left_pairs, migration 1500000307), against an in-memory table."""

import re
from types import SimpleNamespace
from typing import Any

import pytest
from pocketbase.client import ClientResponseError  # type: ignore[attr-defined]

from api.services.left_pairs import fetch_left_pairs, forget_left_pair, leave_pair
from api.services.opposed_requests import LeftPair

SESSION, YEAR = 1000001, 2026
TOBIAS, WALTER, STELLAN = 11, 12, 13
SAID, SAID_LATER = "a" * 64, "b" * 64
KEY = ("session_cm_id", "year", "camper_low_cm_id", "camper_high_cm_id")


class _Table:
    """One PocketBase collection with the unique index of left_pairs."""

    def __init__(self) -> None:
        self.rows: list[SimpleNamespace] = []
        self.hide_once = False
        self.clock = "2026-06-03 02:00:00.000Z"

    def get_full_list(self, batch: int = 0, query_params: dict[str, str] | None = None) -> list[SimpleNamespace]:
        if self.hide_once:
            self.hide_once = False
            return []
        wanted = re.findall(r"(\w+) = (\d+)", (query_params or {})["filter"])
        return [r for r in self.rows if all(getattr(r, name) == int(value) for name, value in wanted)]

    def create(self, data: dict[str, Any]) -> SimpleNamespace:
        if any(all(getattr(r, name) == data[name] for name in KEY) for r in self.rows):
            raise ClientResponseError("not unique", status=400)
        row = SimpleNamespace(id=f"row{len(self.rows)}", updated=self.clock, **data)
        self.rows.append(row)
        return row

    def update(self, record_id: str, data: dict[str, Any]) -> SimpleNamespace:
        [row] = [r for r in self.rows if r.id == record_id]
        row.__dict__.update(data, updated=self.clock)
        return row

    def delete(self, record_id: str) -> bool:
        if record_id not in [r.id for r in self.rows]:
            raise ClientResponseError("gone", status=404)
        self.rows = [r for r in self.rows if r.id != record_id]
        return True


@pytest.fixture
def table() -> _Table:
    return _Table()


@pytest.fixture
def pb(table: _Table) -> Any:
    def collection(name: str) -> _Table:
        assert name == "left_pairs"
        return table

    return SimpleNamespace(collection=collection)


async def _leave(pb: Any, campers: tuple[int, int] = (TOBIAS, WALTER), said: str = SAID, by: str = "Robin") -> Any:
    return await leave_pair(pb, session_cm_id=SESSION, year=YEAR, campers=campers, said=said, by=by)


@pytest.mark.asyncio
async def test_a_pair_left_is_read_back_with_who_and_the_west_coast_day(pb: Any) -> None:
    left = await _leave(pb, campers=(WALTER, TOBIAS))
    assert (left.by, left.day) == ("Robin", "2026-06-02")
    assert await fetch_left_pairs(pb, session_cm_id=SESSION, year=YEAR) == {
        (TOBIAS, WALTER): LeftPair(said=SAID, by="Robin", day="2026-06-02")
    }


@pytest.mark.asyncio
async def test_another_session_or_year_does_not_see_it(pb: Any) -> None:
    await _leave(pb)
    assert await fetch_left_pairs(pb, session_cm_id=1000002, year=YEAR) == {}
    assert await fetch_left_pairs(pb, session_cm_id=SESSION, year=2025) == {}


@pytest.mark.asyncio
async def test_two_staff_at_once_give_one_row_and_the_first_one_stands(pb: Any, table: _Table) -> None:
    await _leave(pb, by="Robin")
    table.hide_once = True  # the second one looked before the first row was there
    left = await _leave(pb, campers=(WALTER, TOBIAS), by="Jordan")
    assert left.by == "Robin"
    assert [r.left_by for r in table.rows] == ["Robin"]


@pytest.mark.asyncio
async def test_leaving_it_again_after_a_change_takes_the_new_answers_and_the_new_name(pb: Any, table: _Table) -> None:
    await _leave(pb, by="Robin")
    table.clock = "2026-06-10 20:00:00.000Z"
    left = await _leave(pb, said=SAID_LATER, by="Jordan")
    assert (left.by, left.day) == ("Jordan", "2026-06-10")
    assert [(r.said, r.left_by) for r in table.rows] == [(SAID_LATER, "Jordan")]


@pytest.mark.asyncio
async def test_a_refusal_that_is_not_a_second_row_is_an_error(pb: Any, table: _Table) -> None:
    def refuse(data: dict[str, Any]) -> SimpleNamespace:
        raise ClientResponseError("bad", status=400)

    table.create = refuse  # type: ignore[method-assign]
    with pytest.raises(ClientResponseError):
        await _leave(pb)


@pytest.mark.asyncio
async def test_undo_forgets_this_pair_only_and_twice_is_fine(pb: Any, table: _Table) -> None:
    await _leave(pb)
    await _leave(pb, campers=(TOBIAS, STELLAN))
    for _ in range(2):
        await forget_left_pair(pb, session_cm_id=SESSION, year=YEAR, campers=(WALTER, TOBIAS))
    assert [r.camper_high_cm_id for r in table.rows] == [STELLAN]
