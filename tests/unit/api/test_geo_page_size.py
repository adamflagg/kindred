"""Geo Data asks PocketBase for 1,000 rows at a time, through the shared read limit, and answers as it always did.

These run the SDK's own `get_full_list` over a PocketBase that pages as the real one does, so what is counted is the
requests that would go out.
"""

import asyncio
import inspect
import re
import threading
import time
from collections.abc import Awaitable, Callable, Generator
from typing import Any
from unittest.mock import AsyncMock, patch

import pytest

from api.constants.paging import PB_PAGE_SIZE
from api.services import geo_service
from api.services.geo_service import GeoService, clear_person_id_cache
from api.services.pb_read import PB_READ_CONCURRENCY
from api.services.season_facts_repository import Editor
from api.utils.session_metrics import Picked
from pocketbase import PocketBase
from tests.unit.api.services.test_pb_read import bare_to_thread_calls

MAPPINGS = "normalized_mappings"
OVERRIDES = "geo_overrides"
NAMES = ["Ambergrove Elementary", "Bluestem Elementary", "Copperleaf Elementary"]
EDITOR = Editor(email="pilar.birdsong@example.com", ip="203.0.113.7")

type Rows = dict[str, list[dict[str, Any]]]


def signups(count: int) -> list[dict[str, Any]]:
    """`count` sign-ups, a camper each, going round three names; the first name takes the one left over."""
    return [
        {
            "id": f"map{n:012d}",
            "person": f"per{n:012d}",
            "category": "school",
            "year": 2026,
            "normalized_value": NAMES[n % len(NAMES)],
            "original_value": NAMES[n % len(NAMES)].lower(),
            "confidence": 0.9,
            "address_city": "Ambervale",
            "address_state": "CA",
            "address_country": "US",
        }
        for n in range(count)
    ]


def enrolled(count: int) -> list[dict[str, Any]]:
    return [{"person": f"per{n:012d}"} for n in range(count)]


class PagingPocketBase(PocketBase):
    """Answers a list read with one page, as PocketBase does: never more than 1,000 rows, and the total beside them."""

    def __init__(self, rows: Rows, answer_time: float = 0) -> None:
        super().__init__("http://pocketbase.invalid")
        self.rows = rows
        self.answer_time = answer_time
        self.pages: list[tuple[str, int]] = []
        self.sent: list[str] = []
        self.reading = 0
        self.most_reading = 0
        self._lock = threading.Lock()

    def send(self, path: str, req_config: dict[str, Any]) -> Any:
        if req_config["method"] != "GET":
            with self._lock:
                self.sent.append(path)
            return {}
        params = req_config["params"]
        name = path.split("/")[3]
        with self._lock:
            self.pages.append((name, params["perPage"]))
            self.reading += 1
            self.most_reading = max(self.most_reading, self.reading)
        time.sleep(self.answer_time)
        with self._lock:
            self.reading -= 1
        per_page = min(params["perPage"], 1000)
        rows = self.rows.get(name, [])
        first = (params["page"] - 1) * per_page
        return {
            "page": params["page"],
            "perPage": per_page,
            "totalItems": len(rows),
            "totalPages": -(-len(rows) // per_page),
            "items": [dict(row) for row in rows[first : first + per_page]],
        }

    def requests_for(self, name: str) -> int:
        return sum(read == name for read, _ in self.pages)


@pytest.fixture(autouse=True)
def _nothing_remembered() -> Generator[None]:
    clear_person_id_cache()
    yield
    clear_person_id_cache()


@pytest.fixture(autouse=True)
def _no_lists() -> Generator[None]:
    with (
        patch("api.services.geo_service._load_static_lookup", return_value={}),
        patch("api.services.geo_service._load_static_coords", return_value={}),
        patch("api.services.geo_service._load_static_location", return_value={}),
        patch("api.services.geo_service.synced_season_years", AsyncMock(return_value=[2026, 2025])),
    ):
        yield


async def both_lists(service: GeoService, active_only: bool) -> tuple[dict[str, int], dict[str, int]]:
    gaps = await service.get_gaps("school", 2026, active_only)
    found = await service.search_canonicals("school", "", 2026, in_use_only=True, active_only=active_only)
    tiers = [*gaps.canonical_no_coords, *gaps.non_canonical_grouped, *gaps.non_canonical_ungrouped]
    return {gap.name: gap.count for gap in tiers}, {each.canonical_name: each.camper_count for each in found.results}


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("rows", "counts", "requests"),
    [
        (999, [333, 333, 333], 1),
        (1000, [334, 333, 333], 1),
        (1001, [334, 334, 333], 2),
        (2503, [835, 834, 834], 3),
    ],
)
@pytest.mark.parametrize("active_only", [True, False])
async def test_every_camper_is_counted_whatever_the_number_of_pages(
    rows: int, counts: list[int], requests: int, active_only: bool
) -> None:
    pb = PagingPocketBase({MAPPINGS: signups(rows), "attendees": enrolled(rows)})
    left, right = await both_lists(GeoService(pb), active_only)
    assert left == right == dict(zip(NAMES, counts, strict=True))
    # Two lists read the sign-ups; who is enrolled is read once and remembered.
    assert (pb.requests_for(MAPPINGS), pb.requests_for("attendees")) == (2 * requests, requests if active_only else 0)


READS: dict[str, Callable[[GeoService], Awaitable[Any]]] = {
    "gaps": lambda s: s.get_gaps("school", 2026, active_only=True),
    "gaps of a length": lambda s: s.get_gaps("school", 2026, picked=Picked(duration="1-week")),
    "names": lambda s: s.search_canonicals("school", "", 2026),
    "spellings": lambda s: s.get_sources("school", NAMES[0], 2026),
    "map spots": lambda s: s.place_coords(2026),
    "saves": lambda s: s.list_overrides("school", 2026),
    "saved names": lambda s: s.list_saved_names("school", 2026),
    "look up places": lambda s: s.batch_resolve_coords("school", 2026),
    "merge": lambda s: s.merge_canonical(NAMES[0], NAMES[1], "school", 2026, EDITOR),
    "reject": lambda s: s.reject_suggested(NAMES[0], "school", 2026, EDITOR),
}


@pytest.mark.asyncio
@pytest.mark.parametrize("read", READS.values(), ids=READS.keys())
async def test_each_read_asks_for_a_thousand_rows(read: Callable[[GeoService], Awaitable[Any]]) -> None:
    session = {"cm_id": 1000001, "year": 2026, "session_type": "main", "start_date": "2026-06-14 00:00:00.000Z"}
    session |= {"end_date": "2026-06-20 00:00:00.000Z", "name": "Session 1", "parent_id": 0}
    pb = PagingPocketBase({"camp_sessions": [session]})
    await read(GeoService(pb))
    assert pb.pages
    assert {size for _, size in pb.pages} == {PB_PAGE_SIZE}


@pytest.mark.asyncio
async def test_a_busy_page_reads_no_more_than_four_at_once() -> None:
    pb = PagingPocketBase({MAPPINGS: signups(5)}, answer_time=0.02)
    await asyncio.gather(*(GeoService(pb).get_gaps("school", 2026, active_only=True) for _ in range(4)))
    assert pb.most_reading == PB_READ_CONCURRENCY


@pytest.mark.asyncio
async def test_a_save_does_not_wait_behind_reads() -> None:
    release = threading.Event()

    class Stuck(PagingPocketBase):
        def send(self, path: str, req_config: dict[str, Any]) -> Any:
            if req_config["method"] == "GET":
                release.wait(5)
            return super().send(path, req_config)

    pb = Stuck({})
    reads = [asyncio.create_task(GeoService(pb).get_gaps("school", 2026)) for _ in range(PB_READ_CONCURRENCY)]
    try:
        await asyncio.sleep(0.05)
        await asyncio.wait_for(GeoService(pb).approve_suggested(NAMES[0], "school", 2026, EDITOR), 2)
        assert pb.sent == [geo_service.SAVE_NAME_ROUTE]
    finally:
        release.set()
        await asyncio.gather(*reads)


def test_only_saves_run_outside_the_shared_limit() -> None:
    """A read added later can't forget the page size or the limit: one place in the file asks for a full list."""
    path = inspect.getsourcefile(geo_service)
    assert path
    calls = [first for _, first in bare_to_thread_calls(path)]
    saves = r"self\.pb\.send|change|self\.pb\.collection\(\w+\)\.(create|update)"
    assert calls
    assert [first for first in calls if not re.fullmatch(saves, first)] == []
    assert inspect.getsource(geo_service).count(".get_full_list") == 1
