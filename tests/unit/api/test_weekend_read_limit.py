"""Every weekend read of PocketBase goes through the shared limit, 1,000 rows at a time, and none can block another.

These run the real services and the SDK's own request code over a PocketBase that counts how many reads it is
answering at once, so what is counted is what the server would see.
"""

import asyncio
import inspect
import re
import threading
import time
from collections.abc import Awaitable, Callable
from types import ModuleType
from typing import Any

import pytest

from api.constants.paging import PB_PAGE_SIZE
from api.dependencies import lodging_cache
from api.services import (
    jotform_repository,
    lodging_cache_warm,
    lodging_friend_group_service,
    lodging_repository,
    lodging_swap_service,
    lodging_write_service,
    pb_read,
    subject_note_service,
)
from api.services.jotform_admin_service import JotformAdminService
from api.services.jotform_repository import JotformRepository
from api.services.lodging_attribution_service import LodgingAttributionService
from api.services.lodging_cache_warm import synced_season_years, warm_lodging_year
from api.services.lodging_friend_group_service import LodgingFriendGroupRepository
from api.services.lodging_repository import LodgingRepository
from api.services.lodging_roster_service import LodgingRosterService
from api.services.pb_read import PB_BACKGROUND_READS, PB_READ_CONCURRENCY
from api.services.subject_note_service import SubjectNoteService
from pocketbase import PocketBase
from tests.unit.api.services.test_pb_read import bare_to_thread_calls

FAMILY, ADULT = 1000001, 1000002


def _weekend(cm_id: int, session_type: str) -> dict[str, Any]:
    return {
        "id": f"s_{cm_id}",
        "cm_id": cm_id,
        "year": 2027,
        "session_type": session_type,
        "name": f"Weekend {cm_id}",
        "start_date": "2027-06-05 00:00:00.000Z",
        "end_date": "2027-06-07 00:00:00.000Z",
        "parent_id": 0,
        "sort_order": cm_id,
    }


# A family and an adult weekend, and eight more so the landing has something to fan out over.
WEEKENDS = [_weekend(FAMILY, "family"), _weekend(ADULT, "adult")] + [_weekend(1000003 + n, "family") for n in range(8)]


class CountingPocketBase(PocketBase):
    """Holds the weekends and nothing else. Each read takes a moment, or waits for `release` when one is given."""

    def __init__(self, release: threading.Event | None = None) -> None:
        super().__init__("http://pocketbase.invalid")
        self.release = release
        self.page_sizes: set[tuple[str, int]] = set()
        self.reads = self.reading = self.most_reading = 0
        self.saved: list[str] = []
        self._lock = threading.Lock()

    def send(self, path: str, req_config: dict[str, Any]) -> Any:
        if req_config["method"] != "GET":
            self.saved.append(path)
            return {}
        with self._lock:
            self.reads += 1
            self.reading += 1
            self.most_reading = max(self.most_reading, self.reading)
        if self.release is None:
            time.sleep(0.002)
        else:
            self.release.wait(5)
        with self._lock:
            self.reading -= 1
        if path == "/api/custom/sync/status":
            return {"_configured_year": 2027, "_synced_years": [2027, 2026]}
        params = req_config["params"]
        if params["perPage"] != 1:  # a count or an existence check asks for its one row
            self.page_sizes.add((path.split("/")[3], params["perPage"]))
        rows: list[dict[str, Any]] = []
        if "/camp_sessions/" in path:
            wanted = re.search(r"\bcm_id = (\d+)", params.get("filter", ""))
            rows = [dict(w) for w in WEEKENDS if not wanted or w["cm_id"] == int(wanted.group(1))]
        return {
            "page": 1,
            "perPage": params["perPage"],
            "totalItems": len(rows),
            "totalPages": 1,
            "items": rows,
        }


@pytest.fixture(autouse=True)
def _nothing_remembered() -> Any:
    lodging_cache.invalidate_all()
    yield
    lodging_cache.invalidate_all()


PAGES: dict[str, Callable[[PocketBase], Awaitable[Any]]] = {
    "landing": lambda pb: LodgingRosterService(LodgingRepository(pb)).build_summary(2027),
    "family board": lambda pb: LodgingRosterService(LodgingRepository(pb)).build_roster(2027, FAMILY),
    "adult board": lambda pb: LodgingRosterService(LodgingRepository(pb)).build_roster(
        2027, ADULT, include_bunking_request=True
    ),
    "conflicts": lambda pb: LodgingAttributionService(LodgingRepository(pb)).build_conflicts(2027),
    "jotform forms": lambda pb: JotformAdminService(JotformRepository(pb)).build_forms(2027),
    "jotform queue": lambda pb: JotformAdminService(JotformRepository(pb)).build_queue(2027),
    "friend groups": lambda pb: LodgingFriendGroupRepository(pb).fetch_groups(2027, "s_1000001"),
    "notes": lambda pb: SubjectNoteService(pb).list_for_board(session_cm_id=FAMILY, year=2027, scenario=""),
}


@pytest.mark.asyncio
async def test_weekend_pages_together_read_no_more_than_four_at_once() -> None:
    pb = CountingPocketBase()
    # Not the notes: they look the session up through the reader Summer uses, which is not behind the limit yet.
    await asyncio.gather(*(open_page(pb) for name, open_page in PAGES.items() if name != "notes"))
    assert pb.reads > 40
    assert pb.most_reading == PB_READ_CONCURRENCY


@pytest.mark.asyncio
@pytest.mark.parametrize("page", ["landing", "family board", "adult board"])
async def test_one_page_alone_reads_no_more_than_four_at_once(page: str) -> None:
    """The landing reads six tables for each weekend, all weekends together: the shared limit is all that holds it."""
    pb = CountingPocketBase()
    await PAGES[page](pb)
    assert pb.most_reading == PB_READ_CONCURRENCY


@pytest.mark.asyncio
@pytest.mark.parametrize("page", PAGES)
async def test_each_page_asks_for_a_thousand_rows(page: str) -> None:
    pb = CountingPocketBase()
    await PAGES[page](pb)
    # The notes look the session up through the reader Summer uses, which still asks for 100.
    sizes = {size for table, size in pb.page_sizes if (page, table) != ("notes", "camp_sessions")}
    assert sizes == {PB_PAGE_SIZE}


@pytest.mark.asyncio
async def test_nothing_waits_for_ever_with_one_slot_for_everything(monkeypatch: pytest.MonkeyPatch) -> None:
    """A read that waited for a slot while holding one would stop here for good: every page, and two warms, on one slot."""
    monkeypatch.setattr(pb_read, "PB_READ_CONCURRENCY", 1)
    monkeypatch.setattr(pb_read, "PB_BACKGROUND_READS", 1)
    pb = CountingPocketBase()
    await asyncio.wait_for(
        asyncio.gather(
            warm_lodging_year(2027, pb=pb),
            warm_lodging_year(2027, pb=pb),
            synced_season_years(pb),
            *(open_page(pb) for open_page in PAGES.values()),
        ),
        20,
    )


@pytest.mark.asyncio
async def test_two_warms_at_once_share_the_background_slots() -> None:
    """The six-hour refresh doesn't go through the one-warm-at-a-time guard, so it can overlap a sync's warm."""
    pb = CountingPocketBase()
    await asyncio.gather(warm_lodging_year(2027, pb=pb), warm_lodging_year(2026, pb=pb))
    assert pb.reads > 20
    assert pb.most_reading == PB_BACKGROUND_READS


@pytest.mark.asyncio
async def test_a_page_read_goes_past_a_warm_that_is_stuck() -> None:
    release = threading.Event()
    stuck = CountingPocketBase(release)
    warm = asyncio.create_task(warm_lodging_year(2027, pb=stuck))
    try:
        await asyncio.sleep(0.05)
        assert stuck.reading == PB_BACKGROUND_READS
        await asyncio.wait_for(LodgingRepository(CountingPocketBase()).fetch_units(2027), 1)
    finally:
        release.set()
        await warm


@pytest.mark.asyncio
async def test_a_save_does_not_wait_behind_reads() -> None:
    release = threading.Event()
    pb = CountingPocketBase(release)
    repo = LodgingRepository(pb)
    reads = [asyncio.create_task(repo.fetch_units(2027)) for _ in range(PB_READ_CONCURRENCY + 1)]
    try:
        await asyncio.sleep(0.05)
        assert pb.reading == PB_READ_CONCURRENCY
        await asyncio.wait_for(repo.create_draft_assignment({"year": 2027}), 2)
        assert len(pb.saved) == 1
    finally:
        release.set()
        await asyncio.gather(*reads)


SAVES = r"send_batch|collection\.(create|update)|self\.(pb\.collection\(\w+\)|_collection\(\))\.(create|update|delete)"


@pytest.mark.parametrize(
    "module",
    [
        jotform_repository,
        lodging_cache_warm,
        lodging_friend_group_service,
        lodging_repository,
        lodging_swap_service,
        lodging_write_service,
        subject_note_service,
    ],
    ids=lambda m: m.__name__.rsplit(".", 1)[-1],
)
def test_only_saves_run_outside_the_shared_limit(module: ModuleType) -> None:
    """A read added later can't forget the limit or the page size: at most one place in a file asks for a full list."""
    path = inspect.getsourcefile(module)
    assert path
    assert [(line, call) for line, call in bare_to_thread_calls(path) if not re.fullmatch(SAVES, call)] == []
    source = inspect.getsource(module)
    assert len(re.findall(r"\.get_full_list\b(?!`)", source)) <= 1
    assert not re.search(r"^PAGE_SIZE\b", source, re.MULTILINE), "the page size is api/constants/paging.py's"
