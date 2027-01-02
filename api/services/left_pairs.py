"""The pairs staff left as they are in Pre-Check (left_pairs, migration 1500000307).

A pair is two campers on one session's board in one season, in every scenario of it. What is stored is who left it,
when, and `OpposedPair.said` of that moment, so Pre-Check can tell when one side says something else by now. Leaving a
pair changes no request, and Optimize never reads this table.
"""

import asyncio
from typing import Any

from pocketbase.client import ClientResponseError  # type: ignore[attr-defined]

from bunking.camp_time import pacific_day
from pocketbase import PocketBase

from ..constants.collections import LEFT_PAIRS
from ..constants.paging import PB_PAGE_SIZE
from .opposed_requests import CamperPair, Left, LeftPair
from .pb_read import pb_read


async def _rows(pb: PocketBase, where: dict[str, int]) -> list[Any]:
    rows = await pb_read(
        pb.collection(LEFT_PAIRS).get_full_list,
        batch=PB_PAGE_SIZE,
        query_params={"filter": " && ".join(f"{name} = {int(value)}" for name, value in where.items()), "sort": "id"},
    )
    return list(rows)


def _key(session_cm_id: int, year: int, campers: CamperPair) -> dict[str, int]:
    low, high = sorted(campers)
    return {"session_cm_id": session_cm_id, "year": year, "camper_low_cm_id": low, "camper_high_cm_id": high}


def _mark(row: Any) -> LeftPair:
    day = pacific_day(row.updated)
    return LeftPair(said=row.said, by=row.left_by, day=day.isoformat() if day else None)


async def fetch_left_pairs(pb: PocketBase, *, session_cm_id: int, year: int) -> dict[CamperPair, LeftPair]:
    """Every pair left on this board, the changed ones too: `find_opposed_requests` compares what was said."""
    rows = await _rows(pb, {"session_cm_id": session_cm_id, "year": year})
    return {(row.camper_low_cm_id, row.camper_high_cm_id): _mark(row) for row in rows}


async def leave_pair(pb: PocketBase, *, session_cm_id: int, year: int, campers: CamperPair, said: str, by: str) -> Left:
    """Remember the pair as it stands. One row per pair: who left it first stands, until a side says something else."""
    key = _key(session_cm_id, year, campers)
    data = {**key, "said": said, "left_by": by[:200]}
    rows = await _rows(pb, key)
    if not rows:
        try:
            created = await asyncio.to_thread(pb.collection(LEFT_PAIRS).create, data)
            return _mark(created)
        except ClientResponseError as exc:
            # Two staff at once: both find nothing, and the unique index refuses the second one's row with a 400.
            rows = await _rows(pb, key) if exc.status == 400 else []
            if not rows:
                raise
    row = rows[0]
    if row.said != said:
        row = await asyncio.to_thread(pb.collection(LEFT_PAIRS).update, row.id, data)
    return _mark(row)


async def forget_left_pair(pb: PocketBase, *, session_cm_id: int, year: int, campers: CamperPair) -> None:
    """Undo: the pair asks again. One that somebody else already took back is fine."""
    for row in await _rows(pb, _key(session_cm_id, year, campers)):
        try:
            await asyncio.to_thread(pb.collection(LEFT_PAIRS).delete, row.id)
        except ClientResponseError as exc:
            if exc.status != 404:
                raise
