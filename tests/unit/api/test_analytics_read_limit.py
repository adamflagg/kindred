"""Analytics and Manage read PocketBase through the shared limit, 1,000 rows at a time, in an order no page edge breaks.

The real services and the SDK's own request code run over a PocketBase that pages as the real one does, so what is
counted is what the server would see.
"""

import asyncio
import copy
import re
import threading
import time
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any

import pytest

from api.constants.paging import PB_PAGE_SIZE
from api.services import metrics_repository, pb_read
from api.services.admin_audit_log_service import AdminAuditLogService
from api.services.bunk_staff_service import bunk_staff
from api.services.metrics_repository import MetricsRepository
from api.services.other_answers import synagogues_shown
from api.services.pb_read import PB_READ_CONCURRENCY, pb_read_all
from api.services.season_cancellations_service import SeasonCancellationsRepository
from api.services.season_facts_repository import SeasonFactsRepository
from api.services.session_names_service import SessionNamesRepository, SessionNamesService
from pocketbase import PocketBase
from tests.unit.api.services.test_pb_read import bare_to_thread_calls

YEAR = 2026
CREATED = "2026-02-01 12:00:00.000Z"


def _line(row_id: str, **fields: Any) -> dict[str, Any]:
    blank = dict.fromkeys(("actor_id", "actor_email", "actor_name", "collection", "record_id", "target_label"), "")
    line = {"id": row_id, "created": CREATED, "type": "view_as", "action": "view_as_start", "actor_kind": "user"}
    return line | blank | {"session_id": "s1", "ip": "", "fields": ""} | fields


# Enough for every read to happen: a camper whose town has no name yet, a form question, a counselor, an earlier
# season's holder session, and a preview in the Audit Log.
ROWS: dict[str, list[dict[str, Any]]] = {
    "persons": [{"id": "per1", "cm_id": 9000001, "address_city": "Ambervale", "normalized_city": ""}],
    "custom_field_defs": [{"id": "def1"}],
    "staff": [
        {
            "id": "st1",
            "person": "per1",
            "status": "",
            "expand": {
                "person": {
                    "id": "per1",
                    "cm_id": 9000001,
                    "first_name": "Pilar",
                    "last_name": "Birdsong",
                    "preferred_name": "",
                    "retired_at": "",
                }
            },
        }
    ],
    "session_lineages": [{"id": "lin1", "year": 2024, "session_cm_id": 1000001, "role": "placeholder", "note": ""}],
    "admin_audit_log": [_line("log1")],
}


class PagingPocketBase(PocketBase):
    """Answers each read with one page after a moment, or once `release` is set when one is given."""

    def __init__(self, rows: dict[str, list[dict[str, Any]]] | None = None, release: threading.Event | None = None):
        super().__init__("http://pocketbase.invalid")
        self.rows = ROWS if rows is None else rows
        self.release = release
        self.asked: list[tuple[str, dict[str, Any]]] = []
        self.saved: list[str] = []
        self.reading = self.most_reading = 0
        self._lock = threading.Lock()

    def send(self, path: str, req_config: dict[str, Any]) -> Any:
        if req_config["method"] != "GET":
            self.saved.append(path)
            return {}
        table, params = path.split("/")[3], req_config["params"]
        with self._lock:
            self.asked.append((table, params))
            self.reading += 1
            self.most_reading = max(self.most_reading, self.reading)
        if self.release is None:
            time.sleep(0.002)
        else:
            self.release.wait(5)
        with self._lock:
            self.reading -= 1
        rows, per_page = self.rows.get(table, []), min(params["perPage"], 1000)
        if params.get("sort", "").split(",")[-1].lstrip("-") == "id":
            rows = sorted(rows, key=lambda row: str(row["id"]))
        elif params["page"] > 1:
            # Rows that tie on the sort come back in whatever order this request's query plan gave.
            rows = list(reversed(rows))
        first = (params["page"] - 1) * per_page
        return {
            "page": params["page"],
            "perPage": per_page,
            "totalItems": len(rows),
            "totalPages": -(-len(rows) // per_page),
            "items": copy.deepcopy(rows[first : first + per_page]),
        }

    def whole_reads(self) -> list[tuple[str, dict[str, Any]]]:
        """The reads that ask for every row, not for one row or for one screen of the Audit Log."""
        return [(table, params) for table, params in self.asked if params["perPage"] not in {1, 50}]


def _metrics(read: Callable[[MetricsRepository], Awaitable[Any]]) -> Callable[[PocketBase], Awaitable[Any]]:
    return lambda pb: read(MetricsRepository(pb))


METRICS_READS: dict[str, Callable[[MetricsRepository], Awaitable[Any]]] = {
    "fetch_attendees": lambda repo: repo.fetch_attendees(YEAR, expand_person=True),
    "fetch_persons": lambda repo: repo.fetch_persons(YEAR),
    "fetch_drilldown_households": lambda repo: repo.fetch_drilldown_households(YEAR),
    "fetch_sessions": lambda repo: repo.fetch_sessions(YEAR),
    "fetch_session_lineage_rows": lambda repo: repo.fetch_session_lineage_rows(),
    "fetch_lineage_sessions": lambda repo: repo.fetch_lineage_sessions(),
    "fetch_bunk_assignments": lambda repo: repo.fetch_bunk_assignments(YEAR),
    "fetch_summer_enrollment_history": lambda repo: repo.fetch_summer_enrollment_history({9000001}, YEAR),
    "fetch_attendees_with_persons": lambda repo: repo.fetch_attendees_with_persons(YEAR),
    "fetch_status_history": lambda repo: repo.fetch_status_history(YEAR),
    "fetch_attendees_with_dates": lambda repo: repo.fetch_attendees_with_dates(YEAR),
    "fetch_application_times": lambda repo: repo.fetch_application_times(YEAR),
    "fetch_sent_in_times": lambda repo: repo.fetch_sent_in_times(YEAR),
    "fetch_cleared_forms": lambda repo: repo.fetch_cleared_forms(YEAR),
    "fetch_first_charges": lambda repo: repo.fetch_first_charges(YEAR),
    "fetch_total_adults_answers": lambda repo: repo.fetch_total_adults_answers(YEAR),
    "fetch_additional_adults_answers": lambda repo: repo.fetch_additional_adults_answers(YEAR),
    "fetch_family_camp_adult_names": lambda repo: repo.fetch_family_camp_adult_names(YEAR),
    "fetch_billed_infants": lambda repo: repo.fetch_billed_infants(YEAR),
    "fetch_budget_config": lambda repo: repo.fetch_budget_config(YEAR),
    "fetch_session_prices": lambda repo: repo.fetch_session_prices(YEAR),
    "fetch_family_rates": lambda repo: repo.fetch_family_rates(YEAR),
    "fetch_registration_dates": lambda repo: repo.fetch_registration_dates(YEAR, strict=True),
    "fetch_availability_config": lambda repo: repo.fetch_availability_config(YEAR),
}
ONE_ROW_READS: dict[str, Callable[[MetricsRepository], Awaitable[Any]]] = {
    "fetch_status_history_start": lambda repo: repo.fetch_status_history_start(YEAR),
    "has_pre_anchor_enrollments": lambda repo: repo.has_pre_anchor_enrollments(YEAR, "2026-01-01"),
}


def _audit_page(q: str | None = None) -> Callable[[PocketBase], Awaitable[Any]]:
    return lambda pb: AdminAuditLogService(pb).list_page(types=[], actor=None, q=q, sign_ins=True, page=1, per_page=50)


MANAGE_READS: dict[str, Callable[[PocketBase], Awaitable[Any]]] = {
    "season facts": lambda pb: SeasonFactsRepository(pb).fetch(YEAR),
    "season holders": lambda pb: SeasonFactsRepository(pb).fetch_holder_cm_ids(YEAR),
    "cancellation mode sessions": lambda pb: SeasonCancellationsRepository(pb).sessions(YEAR),
    "cancellation mode sign-ups": lambda pb: SeasonCancellationsRepository(pb).enrolled(YEAR),
    "session names": lambda pb: SessionNamesService(SessionNamesRepository(pb)).boxes(YEAR),
    "audit log": _audit_page(),
    "audit log people": lambda pb: AdminAuditLogService(pb).list_actors(),
    "other answers": lambda pb: synagogues_shown(pb, [YEAR]),
    "bunk staff": lambda pb: bunk_staff(pb, YEAR, with_status=True),
}
WHOLE_READS = {name: _metrics(read) for name, read in METRICS_READS.items()} | MANAGE_READS
# A search finds its lines through AuditLogLines, which has read through the limit all along at a page size of its own.
ALL_READS = (
    WHOLE_READS
    | {name: _metrics(read) for name, read in ONE_ROW_READS.items()}
    | {"audit log search": _audit_page("preview")}
)


def test_every_read_of_the_repository_is_here() -> None:
    fetches = {name for name in vars(MetricsRepository) if re.match(r"(fetch|has)_", name)}
    assert fetches == METRICS_READS.keys() | ONE_ROW_READS.keys()


@pytest.mark.asyncio
async def test_all_together_read_no_more_than_four_at_once() -> None:
    pb = PagingPocketBase()
    await asyncio.gather(*(read(pb) for read in ALL_READS.values()))
    assert len(pb.asked) > 40
    assert pb.most_reading == PB_READ_CONCURRENCY


@pytest.mark.asyncio
@pytest.mark.parametrize("name", WHOLE_READS)
async def test_each_read_asks_for_a_thousand_rows_in_an_order_that_ends_on_id(name: str) -> None:
    pb = PagingPocketBase()
    await WHOLE_READS[name](pb)
    reads = pb.whole_reads()
    assert reads
    assert {params["perPage"] for _, params in reads} == {PB_PAGE_SIZE}
    assert [(table, params.get("sort")) for table, params in reads if not ends_on_id(params.get("sort"))] == []


def ends_on_id(sort: str | None) -> bool:
    return (sort or "").split(",")[-1].lstrip("-") == "id"


@pytest.mark.asyncio
async def test_a_row_at_a_page_edge_comes_back_once() -> None:
    rows = [{"id": f"at{n:04d}", "person_id": n} for n in range(2500)]
    found = await MetricsRepository(PagingPocketBase({"attendees": rows})).fetch_attendees(YEAR)
    assert sorted(a.person_id for a in found) == list(range(2500))


@pytest.mark.asyncio
async def test_a_read_keeps_the_order_it_asked_for_and_else_the_order_the_rows_were_stored_in() -> None:
    """A page that shows one of somebody's sign-ups takes the first, so a change of order would change what it shows."""
    pb = PagingPocketBase()
    await pb_read_all(pb.collection("geo_overrides"), {"filter": "year = 2026", "sort": "updated"})
    await pb_read_all(pb.collection("geo_overrides"))
    await pb_read_all(pb.collection("geo_overrides"), {"sort": "-created,-id"})
    asked = [(params.get("filter"), params["sort"]) for _, params in pb.asked]
    assert asked == [("year = 2026", "updated,@rowid,id"), (None, "@rowid,id"), (None, "-created,-id")]


@pytest.mark.asyncio
async def test_a_cabins_staff_stay_in_the_order_of_their_ids() -> None:
    pb = PagingPocketBase()
    await bunk_staff(pb, YEAR, with_status=False)
    assert {params["sort"] for _, params in pb.asked} == {"id"}


@pytest.mark.asyncio
async def test_nothing_waits_for_ever_with_one_slot_for_everything(monkeypatch: pytest.MonkeyPatch) -> None:
    """A read that waited for a slot while holding one would stop here for good."""
    monkeypatch.setattr(pb_read, "PB_READ_CONCURRENCY", 1)
    pb = PagingPocketBase()
    await asyncio.wait_for(asyncio.gather(*(read(pb) for read in ALL_READS.values())), 20)
    assert pb.most_reading == 1


@pytest.mark.asyncio
async def test_a_save_does_not_wait_behind_reads() -> None:
    release = threading.Event()
    pb = PagingPocketBase(release=release)
    reads = [asyncio.create_task(MetricsRepository(pb).fetch_attendees(YEAR)) for _ in range(PB_READ_CONCURRENCY + 1)]
    try:
        async with asyncio.timeout(4):  # the reads give up waiting for `release` after five
            while pb.reading < PB_READ_CONCURRENCY:
                await asyncio.sleep(0.005)
        await asyncio.sleep(0.05)  # time for a read past the limit to show itself
        assert pb.reading == PB_READ_CONCURRENCY
        await asyncio.wait_for(SessionNamesRepository(pb).write("s1", "One", "1", "One"), 2)
        assert len(pb.saved) == 1
    finally:
        release.set()
        await asyncio.gather(*reads)


SERVICES = Path(metrics_repository.__file__).parent
FILES = [
    SERVICES / f"{name}.py"
    for name in (
        "metrics_repository",
        "season_facts_repository",
        "session_names_service",
        "admin_audit_log_service",
        "other_answers",
        "bunk_staff_service",
    )
]
SAVES = r"self\.pb\.send|collection\.(create|update|delete)|self\.pb\.collection\(\w+\)\.update"


@pytest.mark.parametrize("path", FILES, ids=lambda p: p.stem)
def test_only_saves_run_outside_the_shared_limit(path: Path) -> None:
    """A read added later can't forget the limit, the page size or the order: `pb_read_all` holds all three."""
    assert [(line, call) for line, call in bare_to_thread_calls(path) if not re.fullmatch(SAVES, call)] == []
    source = path.read_text()
    assert not re.search(r"\.get_full_list\b", source), "a whole list is read with pb_read_all"
    assert not re.search(r"^PAGE_SIZE\b", source, re.MULTILINE), "the page size is api/constants/paging.py's"
