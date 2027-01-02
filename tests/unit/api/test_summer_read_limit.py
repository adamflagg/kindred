"""Summer reads PocketBase through the shared limit, 1,000 rows at a time, in an order no page edge breaks.

The real routes and the SDK's own request code run over a PocketBase that pages as the real one does, so what is
counted is what the server would see.
"""

import ast
import asyncio
import re
import threading
from collections.abc import AsyncIterator, Awaitable, Callable
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, MagicMock

import httpx
import pytest
import pytest_asyncio

from api.constants.paging import PB_PAGE_SIZE
from api.dependencies import graph_cache, solver_runs
from api.main import app
from api.routers import debug, internal, satisfaction, scenarios, social_graph, validation
from api.services import pb_read, run_tagging, solver_runner, sweep_runner
from api.services.data_fetcher import fetch_session_data_v2
from api.services.id_cache import IDLookupCache
from api.services.pb_read import PB_READ_CONCURRENCY
from api.services.summer_assignment_service import DraftWrite, SummerAssignmentService
from bunking.auth_middleware import AuthUser, get_current_user
from bunking.config import ConfigLoader
from pocketbase import PocketBase
from tests.unit.api.services.test_pb_read import bare_to_thread_calls
from tests.unit.api.test_analytics_read_limit import PagingPocketBase, ends_on_id

YEAR = 2026
SESSION, AG_SESSION = 1000001, 1000002
CABIN, OTHER_CABIN = 7000001, 7000002
CAMPER, FRIEND = 9000001, 9000002
SCENARIO, ANSWER, TRACE = "scenario0000001", "answer000000001", "trace0000000001"
RUN_ID = "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6"
CREATED = "2026-02-01 12:00:00.000Z"


def _session(row_id: str, cm_id: int, kind: str, parent: int) -> dict[str, Any]:
    names = {"name": "Session 2", "short_name": "", "tiny_name": "", "start_date": "", "end_date": ""}
    return {"id": row_id, "cm_id": cm_id, "year": YEAR, "session_type": kind, "parent_id": parent} | names


def _person(row_id: str, cm_id: int, first: str, last: str) -> dict[str, Any]:
    about = {"preferred_name": "", "gender": "F", "grade": 5, "birthdate": "2015-03-01", "years_at_camp": 1}
    return {"id": row_id, "cm_id": cm_id, "year": YEAR, "first_name": first, "last_name": last} | about


MAIN = _session("session00000001", SESSION, "main", 0)
AG = _session("session00000002", AG_SESSION, "ag", SESSION)
PILAR = _person("person000000001", CAMPER, "Pilar", "Birdsong")
QUIANA = _person("person000000002", FRIEND, "Quiana", "Voss")
OAK: dict[str, Any] = {
    "id": "cabin0000000001",
    "cm_id": CABIN,
    "year": YEAR,
    "name": "G-1",
    "gender": "F",
    "max_size": 12,
}
ELM: dict[str, Any] = {
    "id": "cabin0000000002",
    "cm_id": OTHER_CABIN,
    "year": YEAR,
    "name": "G-2",
    "gender": "F",
    "max_size": 12,
}


def _placed(row_id: str, person: dict[str, Any], bunk: dict[str, Any]) -> dict[str, Any]:
    ids = {"person": person["id"], "bunk": bunk["id"], "session": MAIN["id"], "scenario": SCENARIO}
    return {"id": row_id, "year": YEAR, **ids, "expand": {"person": person, "bunk": bunk, "session": MAIN}}


# Enough for every read to happen: two campers in two cabins, one asking for the other, a counselor, an all-gender
# session, a scenario with a friend group, and one answer with its saved reading and trace.
ROWS: dict[str, list[dict[str, Any]]] = {
    "camp_sessions": [MAIN, AG],
    "persons": [PILAR, QUIANA],
    "bunks": [OAK, ELM],
    "bunk_plans": [
        {"id": f"plan0000000000{n}", "year": YEAR, "expand": {"bunk": bunk, "session": MAIN}}
        for n, bunk in enumerate((OAK, ELM))
    ],
    "attendees": [
        {
            "id": f"attendee000000{n}",
            "person_id": person["cm_id"],
            "person": person["id"],
            "session": MAIN["id"],
            "year": YEAR,
            "status_id": 2,
            "is_active": True,
            "expand": {"person": person, "session": MAIN},
        }
        for n, person in enumerate((PILAR, QUIANA), 10)
    ],
    "bunk_assignments": [_placed("placed000000001", PILAR, OAK), _placed("placed000000002", QUIANA, ELM)],
    "bunk_assignments_draft": [_placed("draft0000000001", PILAR, OAK), _placed("draft0000000002", QUIANA, ELM)],
    "bunk_requests": [
        {
            "id": "request00000001",
            "requester_id": CAMPER,
            "requestee_id": FRIEND,
            "request_type": "bunk_with",
            "status": "resolved",
            "session_id": SESSION,
            "year": YEAR,
            "source_field": "bunk_request_form",
            "is_first_requested": True,
            "confidence_score": 0.9,
        }
    ],
    "staff": [{"id": "staff0000000001", "person_id": 9000009, "year": YEAR}],
    "saved_scenarios": [{"id": SCENARIO, "name": "Plan", "year": YEAR, "is_active": True, "expand": {"session": MAIN}}],
    "locked_groups": [{"id": "group0000000001", "name": "Friends", "session": MAIN["id"], "year": YEAR}],
    "locked_group_members": [{"id": "member000000001", "group": "group0000000001", "attendee": "attendee0000010"}],
    "solver_runs": [{"id": "run000000000001", "run_id": "run-1", "status": "pending"}],
    "original_bunk_requests": [
        {
            "id": ANSWER,
            "requester": PILAR["id"],
            "field": "bunk_request_form",
            "content": "Quiana please",
            "year": YEAR,
            "processed": "",
            "expand": {"requester": PILAR},
        }
    ],
    "config": [{"id": "config000000001", "value": "1"}],
    "debug_parse_results": [
        {
            "id": "parse0000000001",
            "original_request": ANSWER,
            "parsed_intents": [],
            "is_valid": True,
            "created": CREATED,
        }
    ],
    "debug_pipeline_runs": [{"id": "pipeline0000001", "run_id": RUN_ID, "year": YEAR, "created": CREATED}],
    "debug_pipeline_summary": [{"id": "summary00000001", "run_id": RUN_ID, "created": CREATED}],
    "debug_pipeline_traces": [
        {
            "id": TRACE,
            "run_id": RUN_ID,
            "year": YEAR,
            "session_cm_id": SESSION,
            "requester_cm_id": CAMPER,
            "original_request": ANSWER,
            "created": CREATED,
            "trace_data": {},
        }
    ],
}


class SummerPocketBase(PagingPocketBase):
    """Also answers a read of one row by its id, and notes what ran on the event loop's own thread."""

    def __init__(self, release: threading.Event | None = None) -> None:
        super().__init__(ROWS, release)
        self.on_the_loop: list[str] = []

    def send(self, path: str, req_config: dict[str, Any]) -> Any:
        if threading.current_thread() is threading.main_thread():
            self.on_the_loop.append(f"{req_config['method']} {path}")
        if req_config["method"] != "GET":
            self.saved.append(path)
            return {"id": "saved0000000001"}
        params = req_config.get("params") or {}
        by_id = "perPage" not in params
        if by_id:
            req_config = req_config | {"params": params | {"page": 1, "perPage": 1}}
        page = super().send(path, req_config)
        return page["items"][0] if by_id else page


ROUTERS = (debug, satisfaction, scenarios, social_graph, validation)
type Read = Callable[[httpx.AsyncClient, SummerPocketBase], Awaitable[Any]]


def _route(method: str, url: str, body: Any = None) -> Read:
    async def read(client: httpx.AsyncClient, _pb: SummerPocketBase) -> Any:
        answer = await client.request(method, url, json=body)
        assert answer.status_code == 200, answer.text
        return answer.json()

    return read


def _ids(read: Callable[[IDLookupCache], Awaitable[Any]]) -> Read:
    return lambda _client, pb: read(IDLookupCache(pb, YEAR))


SEASON = f"year={YEAR}"
MOVE = {"session_cm_id": SESSION, "year": YEAR}
SCENARIO_ROUTES: dict[str, Read] = {
    "list of scenarios": _route("GET", f"/api/scenarios?session_id={SESSION}&{SEASON}"),
    "new scenario from CampMinder": _route("POST", "/api/scenarios", MOVE | {"name": "A"}),
    "new scenario from a scenario": _route(
        "POST", "/api/scenarios", MOVE | {"name": "B", "copy_from_scenario": SCENARIO}
    ),
    "rename": _route("PUT", f"/api/scenarios/{SCENARIO}", {"name": "C"}),
    "delete": _route("DELETE", f"/api/scenarios/{SCENARIO}"),
    "clear": _route("POST", f"/api/scenarios/{SCENARIO}/clear", {"year": YEAR}),
    "one move": _route(
        "PUT", f"/api/scenarios/{SCENARIO}/assignments", MOVE | {"person_id": CAMPER, "bunk_id": OTHER_CABIN}
    ),
}
BOARD_ROUTES: dict[str, Read] = {
    "check bunking": _route("POST", "/api/validate-bunking", MOVE),
    "check a scenario": _route("POST", "/api/validate-bunking", MOVE | {"scenario": SCENARIO}),
    "graph": _route("GET", f"/api/sessions/{SESSION}/social-graph?{SEASON}"),
    "graph of some cabins": _route("GET", f"/api/sessions/{SESSION}/social-graph?{SEASON}&bunks=G-1"),
    "cabin graph": _route("GET", f"/api/bunks/{CABIN}/social-graph?session_cm_id={SESSION}&{SEASON}&cross_scope=true"),
}
DEBUG_ROUTES: dict[str, Read] = {
    "saved readings": _route("GET", f"/api/debug/parse-analysis?{SEASON}"),
    "one saved reading": _route("GET", "/api/debug/parse-analysis/parse0000000001"),
    "clear one reading": _route("DELETE", f"/api/debug/parse-analysis/by-original/{ANSWER}"),
    "clear a season's readings": _route("DELETE", f"/api/debug/parse-analysis?{SEASON}"),
    "answers": _route("GET", f"/api/debug/original-requests?{SEASON}"),
    "a camper's answers": _route("GET", f"/api/debug/original-requests/by-camper/{CAMPER}?{SEASON}"),
    "search": _route("GET", f"/api/debug/search-persons?q=Pilar&{SEASON}"),
    "answers with status": _route("GET", f"/api/debug/original-requests-with-parse-status?{SEASON}"),
    "answers by camper": _route("GET", f"/api/debug/original-requests-grouped?{SEASON}"),
    "readings of answers": _route("POST", "/api/debug/parse-results-batch", [ANSWER]),
    "both readings of answers": _route("POST", "/api/debug/parse-results-batch-dual", [ANSWER]),
    "one reading": _route("GET", f"/api/debug/parse-result/{ANSWER}"),
    "runs": _route("GET", "/api/debug/pipeline-runs"),
    "pin": _route("POST", f"/api/debug/pipeline-runs/{RUN_ID}/pin"),
    "run summary": _route("GET", f"/api/debug/pipeline-runs/{RUN_ID}/summary"),
    "whole run summary": _route("GET", f"/api/debug/pipeline-runs/{RUN_ID}/summary?fetch_all=true"),
    "a camper's traces": _route("GET", f"/api/debug/pipeline-traces/by-camper/{CAMPER}"),
    "one trace": _route("GET", f"/api/debug/pipeline-traces/{TRACE}"),
    "phase 2": _route("POST", "/api/debug/run-phase2", {"trace_id": TRACE}),
    "phase 3": _route("POST", "/api/debug/run-phase3", {"trace_id": TRACE}),
    "from phase 2": _route(
        "POST",
        "/api/debug/run-from-phase/phase2",
        {"trace_id": TRACE, "year": YEAR, "session_cm_ids": [SESSION]},
    ),
    "full trace": _route(
        "POST",
        "/api/debug/run-full-trace",
        {"original_request_ids": [ANSWER], "year": YEAR, "session_cm_ids": [SESSION]},
    ),
}


async def _orphan(_client: httpx.AsyncClient, pb: SummerPocketBase) -> None:
    solver_runs["run-1"] = {"status": "pending"}
    await sweep_runner._mark_remaining(["run-1"], 0, "failed", pb=pb)


OTHER_READS: dict[str, Read] = {
    "person's record id": _ids(lambda ids: ids.get_person_pb_id(CAMPER)),
    "cabin's record id": _ids(lambda ids: ids.get_bunk_pb_id(CABIN)),
    "session's record id": _ids(lambda ids: ids.get_session_pb_id(SESSION)),
    "person's CampMinder id": _ids(lambda ids: ids.get_person_cm_id(PILAR["id"])),
    "cabin's CampMinder id": _ids(lambda ids: ids.get_bunk_cm_id(OAK["id"])),
    "session's CampMinder id": _ids(lambda ids: ids.get_session_cm_id(MAIN["id"])),
    "a session's people": _ids(lambda ids: ids.batch_load_persons(SESSION, YEAR)),
    "a session's cabins": _ids(lambda ids: ids.batch_load_bunks(SESSION, YEAR)),
    "a cabin's plan": _ids(lambda ids: ids.get_bunk_plan_id(CABIN, SESSION, YEAR)),
    "a run's session": lambda _client, pb: solver_runner.resolve_session_relation(pb, SESSION, YEAR),
    "a run's record": lambda _client, pb: solver_runner._persist_run_record(pb, "run-1", {}, sweep_id="s1"),
    "a run's name": lambda _client, pb: run_tagging._lookup_session_short_name(pb, SESSION, YEAR),
    "a run that never started": _orphan,
}
READS = SCENARIO_ROUTES | BOARD_ROUTES | DEBUG_ROUTES | OTHER_READS
# A save never waits for a slot, and these read a little as part of one: the first two find the readings they delete,
# the others count the traced runs once theirs is saved, to delete the oldest.
SAVES_THAT_READ = {"clear one reading", "clear a season's readings", "from phase 2", "full trace"}
COUNTED = [read for name, read in READS.items() if name not in SAVES_THAT_READ]
# Its three reads run side by side inside one slot (`session_satisfaction`, in bunking/), so it is not counted here.
SATISFACTION = _route("GET", f"/api/satisfaction?session={SESSION}&{SEASON}")


@pytest_asyncio.fixture
async def client(monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[httpx.AsyncClient]:
    runner = MagicMock()
    for run in ("run_phase2", "run_phase3", "run_from_phase", "run_full_trace"):
        setattr(runner, run, AsyncMock(return_value={}))
    monkeypatch.setattr(debug, "_create_phase_runner", lambda **_: runner)
    monkeypatch.setitem(
        app.dependency_overrides, get_current_user, lambda: AuthUser("a", "admin@example.com", "Admin", [], True)
    )
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as made:
        yield made


@pytest.fixture
def serve(monkeypatch: pytest.MonkeyPatch) -> Callable[[SummerPocketBase], SummerPocketBase]:
    def use(pb: SummerPocketBase) -> SummerPocketBase:
        graph_cache.clear()
        monkeypatch.setattr(ConfigLoader, "_instance", ConfigLoader(pb_client=pb))
        monkeypatch.setattr(ConfigLoader, "_initialized", True)
        for router in ROUTERS:
            monkeypatch.setattr(router, "pb", pb)

        async def read_apart(session_cm_id: int, year: int, _pb: PocketBase, *, scenario: str | None) -> Any:
            return await fetch_session_data_v2(session_cm_id, year, SummerPocketBase(), scenario=scenario)

        # Pre-Check also reads through data_fetcher.py, which is NOT_YET: that part is not counted.
        monkeypatch.setattr(validation, "fetch_session_data_v2", read_apart)
        return pb

    return use


@pytest.mark.asyncio
async def test_all_together_read_no_more_than_four_at_once(client: httpx.AsyncClient, serve: Any) -> None:
    pb = serve(SummerPocketBase())
    await asyncio.gather(*(read(client, pb) for read in COUNTED))
    assert len(pb.asked) > 100
    assert pb.most_reading == PB_READ_CONCURRENCY


@pytest.mark.asyncio
@pytest.mark.parametrize("name", READS | {"satisfaction": SATISFACTION})
async def test_nothing_calls_pocketbase_on_the_event_loop(name: str, client: httpx.AsyncClient, serve: Any) -> None:
    """While it did, every other request of every page waited for it."""
    pb = serve(SummerPocketBase())
    await (READS | {"satisfaction": SATISFACTION})[name](client, pb)
    assert pb.asked
    assert pb.on_the_loop == []


# A route of Summer > Debug also reads through bunking/'s loader and repository, which page by themselves.
OWN_PAGES = {
    "saved readings", "clear one reading", "clear a season's readings", "answers", "answers with status",
    "answers by camper", "readings of answers", "both readings of answers", "one reading", "from phase 2", "full trace",
}  # fmt: skip


@pytest.mark.asyncio
@pytest.mark.parametrize("name", sorted(READS.keys() - OWN_PAGES - {"graph", "graph of some cabins", "cabin graph"}))
async def test_each_read_asks_for_a_thousand_rows_in_an_order_that_ends_on_id(
    name: str, client: httpx.AsyncClient, serve: Any
) -> None:
    pb = serve(SummerPocketBase())
    await READS[name](client, pb)
    whole = [(table, params) for table, params in pb.asked if params["perPage"] not in {1, 50, 200}]
    assert {params["perPage"] for _, params in whole} <= {PB_PAGE_SIZE}
    assert [(table, params.get("sort")) for table, params in whole if not ends_on_id(params.get("sort"))] == []


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("name", "placed", "placed_order"),
    [
        ("check bunking", "bunk_assignments", "person,session,bunk,@rowid,id"),
        ("check a scenario", "bunk_assignments_draft", "@rowid,id"),
    ],
)
async def test_check_bunking_gets_its_rows_in_the_order_it_always_did(
    name: str, placed: str, placed_order: str, client: httpx.AsyncClient, serve: Any
) -> None:
    """The issues on the panel follow the order of the rows, so each read names the order SQLite gave it unasked."""
    pb = serve(SummerPocketBase())
    await READS[name](client, pb)
    asked = {(table, params["sort"]) for table, params in pb.asked if params.get("expand") != "bunk,person,session"}
    assert asked >= {
        ("bunk_plans", "bunk,session,cm_id,@rowid,id"),
        ("bunks", "cm_id,@rowid,id"),
        ("attendees", "session,@rowid,id"),
        ("persons", "cm_id,@rowid,id"),
        ("bunk_requests", "session_id,@rowid,id"),
        (placed, placed_order),
    }


@pytest.mark.asyncio
async def test_a_page_of_a_runs_summary_orders_the_rows_that_tie(client: httpx.AsyncClient, serve: Any) -> None:
    pb = serve(SummerPocketBase())
    await READS["run summary"](client, pb)
    assert [params["sort"] for _, params in pb.asked] == ["-final_confidence,@rowid,id"]


@pytest.mark.asyncio
async def test_nothing_waits_for_ever_with_one_slot_for_everything(
    client: httpx.AsyncClient, serve: Any, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A read that waited for a slot while holding one would stop here for good."""
    monkeypatch.setattr(pb_read, "PB_READ_CONCURRENCY", 1)
    pb = serve(SummerPocketBase())
    await asyncio.wait_for(asyncio.gather(*(read(client, pb) for read in COUNTED)), 60)
    assert pb.most_reading == 1
    await asyncio.wait_for(SATISFACTION(client, pb), 20)


@pytest.mark.asyncio
async def test_a_save_does_not_wait_behind_reads(client: httpx.AsyncClient, serve: Any) -> None:
    release = threading.Event()
    pb = serve(SummerPocketBase(release))
    reads = [asyncio.ensure_future(READS["cabin's record id"](client, pb)) for _ in range(PB_READ_CONCURRENCY + 1)]
    try:
        async with asyncio.timeout(4):  # the reads give up waiting for `release` after five
            while pb.reading < PB_READ_CONCURRENCY:
                await asyncio.sleep(0.005)
        move = DraftWrite("update", "draft0000000001", {"bunk": ELM["id"]})
        await asyncio.wait_for(SummerAssignmentService(pb).write_one(move), 2)
        assert len(pb.saved) == 1
    finally:
        release.set()
        await asyncio.gather(*reads)


ROOT = Path(pb_read.__file__).parents[2]
FILES = [
    "bunking/graph/bunk_cross_scope.py",
    *(
        f"api/routers/{name}.py"
        for name in ("scenarios", "validation", "social_graph", "satisfaction", "internal", "debug")
    ),
    *(
        f"api/services/{name}.py"
        for name in (
            "id_cache",
            "session_context",
            "session_utils",
            "summer_assignment_service",
            "summer_scenario_write_service",
            "bunking_reads",
            "config_snapshot",
            "run_tagging",
            "solver_runner",
            "sweep_runner",
        )
    ),
]
# The rest of Summer, still to do (kindred#3175). Take a file off when it moves up.
NOT_YET = [
    "api/routers/solver.py",
    "api/routers/requests.py",
    "api/services/data_fetcher.py",
    "api/services/geo_service.py",
]
# A save, or work that is not a read: a solve, a score, a sign-in, a clean-up that deletes what it finds.
NOT_A_READ = re.compile(
    r".+\.(create|update|delete|auth_with_password)|send_batch|evaluate_solver_input|solve_and_diagnose"
    r"|debug_repo\.(delete_by_original_request|clear_by_filter|clear_all)"
)
SDK_READS = {"get_full_list", "get_list", "get_one", "get_first_list_item"}


def reads_outside_the_limit(source: str) -> list[int]:
    """Lines that call an SDK read themselves, or hand `get_full_list` on without `pb_read_all`."""
    return sorted(
        node.lineno
        for node in ast.walk(ast.parse(source))
        if (isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute) and node.func.attr in SDK_READS)
        or (isinstance(node, ast.Attribute) and node.attr == "get_full_list")
    )


def test_a_planted_read_is_found() -> None:
    assert reads_outside_the_limit("pb.collection(X).get_one(i)\npb_read(pb.collection(X).get_one, i)") == [1]
    assert reads_outside_the_limit("x = 1\npb_read(pb.collection(X).get_full_list, batch=1000)") == [2]


@pytest.mark.parametrize("path", FILES)
def test_only_saves_run_outside_the_shared_limit(path: str) -> None:
    """A read added later can't forget the limit, the page size or the order: `pb_read_all` holds all three."""
    bare = bare_to_thread_calls(ROOT / path)
    assert [(line, call) for line, call in bare if not NOT_A_READ.fullmatch(call)] == []
    # One reader is a plain function, run through `pb_read` where it is used.
    allowed = {"api/routers/debug.py": 1}.get(path, 0)
    assert len(reads_outside_the_limit((ROOT / path).read_text())) == allowed


@pytest.mark.parametrize("path", NOT_YET)
def test_a_file_still_to_do_is_not_done(path: str) -> None:
    """Fails once the file reads through the limit alone: move it up to FILES then."""
    bare = [call for _, call in bare_to_thread_calls(ROOT / path) if not NOT_A_READ.fullmatch(call)]
    assert bare or reads_outside_the_limit((ROOT / path).read_text())


def test_the_request_run_reads_its_sessions_through_the_limit() -> None:
    assert "pb_read(session_repo.resolve_session_cm_ids" in Path(internal.__file__).read_text()
