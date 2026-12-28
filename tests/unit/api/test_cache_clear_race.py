"""A result whose computation started before a cache clear is never stored after it.

A route reads its cache, misses, computes and stores. A clear that lands while it computes (a finished sync, a saved
session link) means the result may hold figures read before the change. The caller in flight still gets it; the cache
must not keep it, or everybody reads it until the TTL. These are the three caches `invalidate_server_caches` clears
that store this way: the metrics responses, geo's person ids and the social graphs. The others store through
`read_through` or `AidSeasonCache`, whose own tests cover the same rule.
"""

import ast
import asyncio
import threading
from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import networkx as nx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.services import geo_service
from api.services.geo_service import GeoService, clear_person_id_cache
from api.services.metrics_cache import MetricsCache
from api.utils.session_metrics import Picked
from bunking.auth_middleware import AuthUser, get_current_user
from bunking.graph.graph_cache_manager import GraphCacheManager

WAIT = 10  # seconds before a test that would otherwise hang fails; never slept through
SESSION, OTHER_SESSION, BUNK, YEAR = 1000001, 1000002, 1000003, 2026


def _admin() -> AuthUser:
    return AuthUser("staff", email="test@example.com", display_name="Staff", groups=[], is_admin=True)


def _graph(*people: int) -> nx.DiGraph:
    graph = nx.DiGraph()
    graph.add_nodes_from(people or (1,))
    return graph


# ------------------------------------------------------------ metrics: the cache


def test_metrics_result_started_before_a_clear_is_not_stored() -> None:
    cache = MetricsCache()
    assert cache.get("retention", year=YEAR) is None
    cache.invalidate_all()
    cache.set("retention", "old", year=YEAR)
    assert cache.get("retention", year=YEAR) is None


def test_metrics_result_started_after_the_clear_is_stored() -> None:
    cache = MetricsCache()
    cache.invalidate_all()
    assert cache.get("retention", year=YEAR) is None
    cache.set("retention", "new", year=YEAR)
    assert cache.get("retention", year=YEAR) == "new"


def test_metrics_clear_with_nothing_held_still_stops_a_result_in_flight() -> None:
    """The first load after a restart: the clear drops 0 entries, and must still count."""
    cache = MetricsCache()
    cache.get("retention", year=YEAR)
    assert cache.invalidate_all() == 0
    cache.set("retention", "old", year=YEAR)
    assert cache.get_stats()["cache_size"] == 0


def test_metrics_clear_leaves_another_cache_alone() -> None:
    cache, other = MetricsCache(), MetricsCache()
    cache.get("retention", year=YEAR)
    other.invalidate_all()
    cache.set("retention", "kept", year=YEAR)
    assert cache.get("retention", year=YEAR) == "kept"


@pytest.mark.asyncio
async def test_a_reader_after_the_clear_does_not_vouch_for_the_one_before_it() -> None:
    """Same key, both in flight: the later reader's start must not make the earlier result storable."""
    cache = MetricsCache()
    release = {"old": asyncio.Event(), "new": asyncio.Event()}
    started = {"old": asyncio.Event(), "new": asyncio.Event()}

    async def load(value: str) -> None:
        assert cache.get("retention", year=YEAR) is None
        started[value].set()
        await release[value].wait()
        cache.set("retention", value, year=YEAR)

    old = asyncio.create_task(load("old"))
    await started["old"].wait()
    cache.invalidate_all()
    new = asyncio.create_task(load("new"))
    await started["new"].wait()

    release["old"].set()
    await old
    assert cache.get("retention", year=YEAR) is None
    release["new"].set()
    await new
    assert cache.get("retention", year=YEAR) == "new"


def test_metrics_clear_from_another_thread_stops_a_result_in_flight() -> None:
    """The start is this caller's own, but the clear counts whichever thread or task it comes from."""
    cache = MetricsCache()
    missed, cleared = threading.Event(), threading.Event()

    def load() -> None:
        cache.get("retention", year=YEAR)
        missed.set()
        assert cleared.wait(WAIT)
        cache.set("retention", "old", year=YEAR)

    with ThreadPoolExecutor(1) as pool:
        done = pool.submit(load)
        assert missed.wait(WAIT)
        cache.invalidate_all()
        cleared.set()
        done.result(WAIT)
    assert cache.get("retention", year=YEAR) is None


# ------------------------------------------------------------ metrics: a real route


class _Lineages:
    """The repository of GET /session-lineages. Each load reads `sessions` first, then waits to be released."""

    def __init__(self) -> None:
        self.sessions: list[Any] = []
        self.loads = 0
        self.started: asyncio.Queue[asyncio.Event] = asyncio.Queue()
        self.hold = False

    async def fetch_session_lineage_rows(self) -> list[Any]:
        return []

    async def fetch_lineage_sessions(self) -> list[Any]:
        self.loads += 1
        read = list(self.sessions)
        if self.hold:
            release = asyncio.Event()
            await self.started.put(release)
            await release.wait()
        return read

    def add(self, cm_id: int, name: str) -> None:
        self.sessions.append(
            SimpleNamespace(
                cm_id=cm_id,
                year=YEAR,
                name=name,
                session_type="main",
                parent_id=None,
                start_date=f"{YEAR}-07-01",
                end_date=f"{YEAR}-07-14",
            )
        )


@pytest.fixture
def metrics_app() -> Iterator[tuple[FastAPI, _Lineages, MetricsCache]]:
    from api.routers.metrics import router

    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[get_current_user] = _admin
    repo, cache = _Lineages(), MetricsCache()
    with (
        patch("api.routers.metrics._create_repository", return_value=repo),
        patch("api.routers.metrics.metrics_cache", cache),
        patch("api.routers.metrics.schedule_lodging_warm"),
        patch("api.routers.metrics.schedule_aid_warm"),
    ):
        yield app, repo, cache


LINEAGES = "/api/metrics/session-lineages"


def _ids(response: httpx.Response) -> set[int]:
    assert response.status_code == 200, response.text
    return {entry["cm_id"] for entry in response.json()["entries"]}


@pytest.mark.asyncio
async def test_a_route_in_flight_across_a_clear_answers_but_is_not_cached(
    metrics_app: tuple[FastAPI, _Lineages, MetricsCache],
) -> None:
    app, repo, _ = metrics_app
    repo.add(9100001, "Session A")
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as http:
        repo.hold = True
        first = asyncio.create_task(http.get(LINEAGES))
        release = await asyncio.wait_for(repo.started.get(), WAIT)

        repo.add(9100002, "Session B")
        assert (await http.post("/api/metrics/cache/invalidate")).status_code == 200
        repo.hold = False
        release.set()
        assert _ids(await first) == {9100001}, "the caller in flight still gets what it read"

        assert _ids(await http.get(LINEAGES)) == {9100001, 9100002}
        assert _ids(await http.get(LINEAGES)) == {9100001, 9100002}
    assert repo.loads == 2, "the load that began after the clear is cached"


@pytest.mark.asyncio
async def test_two_readers_at_once_with_no_clear_store_as_before(
    metrics_app: tuple[FastAPI, _Lineages, MetricsCache],
) -> None:
    """This cache never shared a computation: both compute, either may store, and the next read is a hit."""
    app, repo, cache = metrics_app
    repo.add(9100001, "Session A")
    repo.hold = True
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as http:
        both = [asyncio.create_task(http.get(LINEAGES)) for _ in range(2)]
        for release in [await asyncio.wait_for(repo.started.get(), WAIT) for _ in both]:
            release.set()
        for response in await asyncio.gather(*both):
            assert _ids(response) == {9100001}
        assert _ids(await http.get(LINEAGES)) == {9100001}
    assert repo.loads == 2
    assert (cache.get_stats()["hit_count"], cache.get_stats()["miss_count"]) == (1, 2)


# ------------------------------------------------------------ geo's person ids


@pytest.fixture
def _empty_person_ids() -> Iterator[None]:
    clear_person_id_cache()
    yield
    clear_person_id_cache()


GEO_READS = {
    "active": lambda service: service._fetch_active_person_pb_ids(YEAR),
    "duration": lambda service: service._fetch_duration_person_pb_ids(YEAR, Picked(duration="1-week")),
}


@pytest.mark.usefixtures("_empty_person_ids")
@pytest.mark.parametrize("read", GEO_READS.values(), ids=GEO_READS)
@pytest.mark.asyncio
async def test_geo_ids_read_before_a_clear_are_not_stored(read: Callable[[GeoService], Any]) -> None:
    people, reads = ["p1"], 0
    reading, release = threading.Event(), threading.Event()

    def attendees(**_: Any) -> list[Any]:
        nonlocal reads
        reads += 1
        answer = [MagicMock(person=p) for p in people]
        reading.set()
        assert release.wait(WAIT)
        return answer

    pb = MagicMock()
    pb.collection.return_value.get_full_list.side_effect = attendees
    service = GeoService(pb)
    with patch.object(GeoService, "_resolve_scope_cm_ids", AsyncMock(return_value={SESSION})):
        first = asyncio.create_task(read(service))
        assert await asyncio.to_thread(reading.wait, WAIT)
        people.append("p2")
        clear_person_id_cache()
        release.set()
        assert await first == {"p1"}

        assert await read(service) == {"p1", "p2"}
        assert await read(service) == {"p1", "p2"}
    assert reads == 2


@pytest.mark.usefixtures("_empty_person_ids")
@pytest.mark.parametrize(
    "read",
    [lambda s: s._fetch_active_person_pb_ids(YEAR, ["main"]), GEO_READS["duration"]],
    ids=["active", "duration"],
)
@pytest.mark.asyncio
async def test_geo_empty_scope_found_before_a_clear_is_not_stored(read: Callable[[GeoService], Any]) -> None:
    """The early return for a scope that matches no session stores too."""

    async def no_sessions(*_: Any) -> set[int]:
        clear_person_id_cache()
        return set()

    with patch.object(GeoService, "_resolve_scope_cm_ids", side_effect=no_sessions):
        assert await read(GeoService(MagicMock())) == set()
    assert geo_service._PERSON_ID_CACHE == {}


# ------------------------------------------------------------ social graphs


def test_session_graph_started_before_a_clear_is_not_stored() -> None:
    cache = GraphCacheManager()
    assert cache.get_session_graph(SESSION, YEAR) is None
    cache.clear()
    cache.cache_session_graph(SESSION, YEAR, _graph())
    assert cache.get_session_graph(SESSION, YEAR) is None
    cache.cache_session_graph(SESSION, YEAR, _graph())
    assert cache.get_session_graph(SESSION, YEAR) is not None


def test_bunk_graph_started_before_a_clear_is_not_stored() -> None:
    cache = GraphCacheManager()
    assert cache.get_bunk_graph(BUNK, SESSION, YEAR) is None
    cache.clear()
    cache.cache_bunk_graph(BUNK, SESSION, YEAR, _graph())
    assert cache.get_bunk_graph(BUNK, SESSION, YEAR) is None
    cache.cache_bunk_graph(BUNK, SESSION, YEAR, _graph())
    assert cache.get_bunk_graph(BUNK, SESSION, YEAR) is not None


def test_an_empty_graph_served_from_the_cache_still_marks_the_rebuild() -> None:
    """The session route rebuilds when the cached graph has no nodes, so that hit is the start of a computation."""
    cache = GraphCacheManager()
    cache.cache_session_graph(SESSION, YEAR, nx.DiGraph())
    assert cache.get_session_graph(SESSION, YEAR) is not None
    cache.clear()
    cache.cache_session_graph(SESSION, YEAR, _graph())
    assert cache.get_session_graph(SESSION, YEAR) is None


Clear = Callable[[GraphCacheManager], object]
EVERY_GRAPH = {"session prod", "session abc", "bunk abc", "other session", "other session abc"}
# What each scoped clear stops from being stored, of these graphs in flight.
SCOPED_CLEARS: dict[str, tuple[Clear, set[str]]] = {
    # Whatever session it was opened from: a board draws its all-gender sessions' cabins too.
    "scenario": (lambda c: c.invalidate_scenario(YEAR, "abc"), {"session abc", "bunk abc", "other session abc"}),
    "session": (lambda c: c.invalidate_session(SESSION, YEAR), {"session prod", "session abc", "bunk abc"}),
    "bunk": (lambda c: c.invalidate_bunk(BUNK), {"bunk abc"}),
    # Who is in a graph still being built is unknown, so a person's clear stops them all.
    "person": (lambda c: c.invalidate_for_person(1), EVERY_GRAPH),
    "everything": (lambda c: c.clear(), EVERY_GRAPH),
}


@pytest.mark.parametrize(("clear", "dropped"), SCOPED_CLEARS.values(), ids=SCOPED_CLEARS)
def test_a_scoped_clear_stops_only_the_graphs_it_covers(clear: Clear, dropped: set[str]) -> None:
    cache = GraphCacheManager()
    reads: dict[str, Callable[[], nx.DiGraph | None]] = {
        "session prod": lambda: cache.get_session_graph(SESSION, YEAR),
        "session abc": lambda: cache.get_session_graph(SESSION, YEAR, scenario_id="abc"),
        "bunk abc": lambda: cache.get_bunk_graph(BUNK, SESSION, YEAR, scenario_id="abc"),
        "other session": lambda: cache.get_session_graph(OTHER_SESSION, YEAR),
        "other session abc": lambda: cache.get_session_graph(OTHER_SESSION, YEAR, scenario_id="abc"),
    }
    assert [read() for read in reads.values()] == [None] * len(EVERY_GRAPH)
    clear(cache)
    cache.cache_session_graph(SESSION, YEAR, _graph())
    cache.cache_session_graph(SESSION, YEAR, _graph(), scenario_id="abc")
    cache.cache_bunk_graph(BUNK, SESSION, YEAR, _graph(), scenario_id="abc")
    cache.cache_session_graph(OTHER_SESSION, YEAR, _graph())
    cache.cache_session_graph(OTHER_SESSION, YEAR, _graph(), scenario_id="abc")
    assert {name for name, read in reads.items() if read() is None} == dropped


def test_what_a_scoped_clear_leaves_behind_goes_with_the_next_full_clear() -> None:
    """One number per scenario edited since the last full clear, not one per scenario ever edited."""
    cache = GraphCacheManager()
    for n in range(5):
        cache.invalidate_scenario(YEAR, f"scenario{n}")
    assert len(cache._clears._scoped) == 5
    cache.clear()
    assert cache._clears._scoped == {}


def test_a_session_graph_route_in_flight_across_a_scenario_clear_is_not_cached() -> None:
    """The build runs in a worker thread; the clear is what moving a camper in that scenario sends."""
    from api.routers.social_graph import router

    building, release = threading.Event(), threading.Event()
    builds: list[int] = []

    def build(*_: Any, **__: Any) -> nx.DiGraph:
        builds.append(1)
        graph = _graph(*range(1, len(builds) + 1))
        building.set()
        assert release.wait(WAIT)
        return graph

    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[get_current_user] = _admin
    pb = MagicMock()
    pb.collection.return_value.get_list.return_value = MagicMock(total_items=1)
    pb.collection.return_value.get_full_list.return_value = []
    cache = GraphCacheManager()
    params: dict[str, str | int] = {"year": YEAR, "layout": "none", "scenario_id": "abc"}
    with (
        patch("api.routers.social_graph.pb", pb),
        patch("api.routers.social_graph.graph_cache", cache),
        patch("api.routers.social_graph.OptimizedSocialGraphBuilder") as builder,
        TestClient(app) as client,
        ThreadPoolExecutor(1) as pool,
    ):
        builder.return_value.build_social_network.side_effect = build

        def nodes() -> int:
            response = client.get(f"/api/sessions/{SESSION}/social-graph", params=params)
            assert response.status_code == 200, response.text
            return len(response.json()["nodes"])

        first = pool.submit(nodes)
        assert building.wait(WAIT)
        cache.invalidate_scenario(YEAR, "abc")
        release.set()
        assert first.result(WAIT) == 1
        assert nodes() == 2
        assert nodes() == 2
    assert len(builds) == 2


# ------------------------------------------------------------ new call sites

ROOT = Path(__file__).parents[3]
# Each store, the read that must come before it, and how many leading arguments name the entry (every keyword does too).
STORES = {
    "metrics_cache.set": ("metrics_cache.get", 1),
    "cache_session_graph": ("get_session_graph", 2),
    "cache_bunk_graph": ("get_bunk_graph", 3),
    "_store_person_ids": ("_cached_person_ids", 1),
}
READS = dict(STORES.values())


def _calls(function: ast.AST) -> Iterator[tuple[str, str, int]]:
    """(cache method, the entry it names, line) for each. A nested function is read as its own."""
    pending = list(ast.iter_child_nodes(function))
    while pending:
        node = pending.pop()
        if isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef | ast.Lambda):
            continue
        pending.extend(ast.iter_child_nodes(node))
        if not isinstance(node, ast.Call):
            continue
        owner, _, name = ast.unparse(node.func).rpartition(".")
        if owner.endswith("metrics_cache"):
            name = f"metrics_cache.{name}"
        if name in STORES or name in READS:
            leading = STORES[name][1] if name in STORES else READS[name]
            entry = [ast.unparse(arg) for arg in node.args[:leading]]
            entry += sorted(ast.unparse(keyword) for keyword in node.keywords)
            yield name, ", ".join(entry), node.lineno


def _stores(source: str) -> tuple[set[str], list[str]]:
    """The kinds of store in `source`, and each store its function does not read first."""
    kinds, unread = set(), []
    for function in ast.walk(ast.parse(source)):
        if not isinstance(function, ast.FunctionDef | ast.AsyncFunctionDef):
            continue
        calls = list(_calls(function))
        for name, entry, line in calls:
            if name not in STORES:
                continue
            kinds.add(name)
            read = STORES[name][0]
            if not any((other, named) == (read, entry) and at < line for other, named, at in calls):
                unread.append(f"{function.name}:{line} stores without {read}({entry}) first")
    return kinds, unread


def test_every_store_follows_its_own_read_of_the_entry() -> None:
    kinds: set[str] = set()
    unread: list[str] = []
    for path in [*(ROOT / "api").rglob("*.py"), *(ROOT / "bunking").rglob("*.py")]:
        found, bad = _stores(path.read_text())
        kinds |= found
        unread += [f"{path.relative_to(ROOT)}:{b}" for b in bad]
    assert unread == []
    assert kinds == set(STORES), "the scan no longer sees every kind of store it is meant to check"


@pytest.mark.parametrize(
    ("body", "missing"),
    [
        ("metrics_cache.get('a', **p); metrics_cache.set('a', 1, **p)", None),
        ("dependencies.metrics_cache.get('a'); dependencies.metrics_cache.set('a', 1)", None),
        ("graph_cache.get_session_graph(s, y, scenario_id=x); c.cache_session_graph(s, y, g, scenario_id=x)", None),
        ("metrics_cache.set('a', 1)", "metrics_cache.get('a')"),
        ("metrics_cache.get('b'); metrics_cache.set('a', 1)", "metrics_cache.get('a')"),
        ("metrics_cache.get('a', **p); metrics_cache.set('a', 1, **p, day=d)", "metrics_cache.get('a', **p, day=d)"),
        ("look = lambda: metrics_cache.get('a'); metrics_cache.set('a', 1)", "metrics_cache.get('a')"),
        (
            "c.get_session_graph(s, y); c.cache_session_graph(s, y, g, scenario_id=x)",
            "get_session_graph(s, y, scenario_id=x)",
        ),
    ],
)
def test_the_scan_catches_a_store_that_did_not_read_its_entry(body: str, missing: str | None) -> None:
    source = "def route():\n" + "".join(f"    {line}\n" for line in body.split("; "))
    assert [bad.partition("without ")[2] for bad in _stores(source)[1]] == ([f"{missing} first"] if missing else [])
