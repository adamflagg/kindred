"""An Analytics page being computed never blocks the API's one event loop.

The metrics repository reads SQLite with plain blocking calls and the services then work through a season's rows in
Python. Both used to run on the event loop, so one cold page held up every other request until it was done. The
routes hand the whole computation to a worker thread; the cache's `get` and `set` stay on the loop.
"""

import asyncio
import sqlite3
import threading
import time
from collections.abc import Iterator
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import patch

import httpx
import pytest
from fastapi import FastAPI
from fastapi.routing import APIRoute

from api.routers import metrics, session_availability, session_lineages
from api.services import metrics_sql_connection
from api.services.metrics_cache import MetricsCache
from api.services.metrics_sql_repository import MetricsSQLRepository
from bunking.auth_middleware import AuthUser, get_current_user

WAIT = 10  # seconds before a test that would otherwise hang fails; never slept through
READ_SECONDS = 0.3
TICK_SECONDS = 0.02
# About 15 ticks fit in one slow read. A blocked loop gets none, so 3 tells the two apart on a slow runner too.
MIN_TICKS = 3

ROUTERS = (session_availability.router, session_lineages.router, metrics.router)
# Every GET route of these routers, with a query that reaches its reads.
READS = {
    "/api/metrics/retention": "base_year=2025&compare_year=2026",
    "/api/metrics/registration": "year=2026",
    "/api/metrics/historical": "years=2025,2026",
    "/api/metrics/retention-trends": "current_year=2026",
    "/api/metrics/waitlist": "year=2026",
    "/api/metrics/cancellations": "year=2026",
    "/api/metrics/drilldown": "year=2026&breakdown_type=gender&breakdown_value=F",
    "/api/metrics/velocity": "year=2026",
    "/api/metrics/forecast/week-options": "year=2026",
    "/api/metrics/forecast": "year=2026",
    "/api/metrics/forecast/programs": "year=2026",
    "/api/metrics/today/sessions": "year=2026",
    "/api/metrics/session-pairs": "year=2026&compare_year=2025",
    "/api/metrics/not-compared": "year=2026&compare_year=2025",
    "/api/metrics/today/recent": "year=2026",
    "/api/metrics/registration/day1": "year=2026",
    "/api/metrics/session-lineages": "",
    "/api/metrics/session-availability": "year=2026",
    "/api/session-lineages/explorer": "",
    "/api/metrics/bunk-staff": "year=2025",  # reads PocketBase, not the metrics repository
}


class SlowReads:
    """Stands in for `MetricsSQLRepository._query` and for the PocketBase client: the first read blocks its thread, and
    no table holds a row."""

    def __init__(self) -> None:
        self.windows: list[tuple[float, float]] = []

    def __call__(self, _sql: str, _params: Any = ()) -> list[sqlite3.Row]:
        if not self.windows:
            start = time.monotonic()
            time.sleep(READ_SECONDS)
            self.windows.append((start, time.monotonic()))
        return []

    def collection(self, name: str) -> SimpleNamespace:
        return SimpleNamespace(get_full_list=lambda **_query: self(name))


@pytest.fixture
def cache() -> MetricsCache:
    return MetricsCache()


@pytest.fixture
def app(cache: MetricsCache, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[FastAPI]:
    with sqlite3.connect(tmp_path / "data.db") as conn:
        conn.execute("PRAGMA journal_mode=WAL")
    conn.close()
    metrics_sql_connection.close_connection()  # one another test left open reads another file
    monkeypatch.setenv("PB_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("METRICS_SQL_ENABLED", "true")
    monkeypatch.setattr(metrics, "metrics_cache", cache)
    app = FastAPI()
    for router in ROUTERS:
        app.include_router(router)
    app.dependency_overrides[get_current_user] = lambda: AuthUser(
        "staff", email="test@example.com", display_name="Staff", groups=[], is_admin=True
    )
    yield app
    metrics_sql_connection.close_connection()


def _client(app: FastAPI) -> httpx.AsyncClient:
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")


async def _ticks_during_the_read(app: FastAPI, method: str, url: str, **kwargs: Any) -> int:
    """How often another task on the loop ran while the request sat in its slow read."""
    reads = SlowReads()
    ticks: list[float] = []

    async def tick() -> None:
        while True:
            await asyncio.sleep(TICK_SECONDS)
            ticks.append(time.monotonic())

    ticker = asyncio.create_task(tick())
    try:
        with patch.object(MetricsSQLRepository, "_query", staticmethod(reads)), patch.object(metrics, "pb", reads):
            async with _client(app) as http:
                response = await http.request(method, url, **kwargs)
    finally:
        ticker.cancel()
    assert response.status_code in (200, 422), response.text
    assert reads.windows, "the request never reached a read"
    start, end = reads.windows[0]
    return sum(start <= t <= end for t in ticks)


@pytest.mark.asyncio
@pytest.mark.parametrize("path", READS)
async def test_a_slow_read_leaves_the_loop_free(app: FastAPI, path: str) -> None:
    ticks = await _ticks_during_the_read(app, "GET", f"{path}?{READS[path]}")
    assert ticks >= MIN_TICKS, f"{path} blocked the event loop: {ticks} ticks during a {READ_SECONDS}s read"


@pytest.mark.asyncio
async def test_planning_a_lineage_edit_leaves_the_loop_free(app: FastAPI) -> None:
    body = {"action": "unlink", "year": 2026, "cm_id": 9100001}
    ticks = await _ticks_during_the_read(app, "POST", "/api/session-lineages/plan", json=body)
    assert ticks >= MIN_TICKS, f"the plan blocked the event loop: {ticks} ticks during a {READ_SECONDS}s read"


def test_every_metrics_read_route_is_covered_above() -> None:
    """A new page is added to READS, so it cannot compute on the loop unnoticed."""
    routes = {
        r.path for router in ROUTERS for r in router.routes if isinstance(r, APIRoute) and "GET" in (r.methods or ())
    }
    assert routes == READS.keys()


@pytest.mark.asyncio
async def test_a_page_computed_across_a_clear_answers_but_is_not_cached(app: FastAPI, cache: MetricsCache) -> None:
    """The clear guard still holds with the computation on another thread: `get` and `set` share the request."""
    reading, release = threading.Event(), threading.Event()
    computed = 0

    def query(_sql: str, _params: Any = ()) -> list[sqlite3.Row]:
        nonlocal computed
        if not reading.is_set():
            computed += 1
            reading.set()
            assert release.wait(WAIT)
        return []

    url = "/api/metrics/session-lineages"
    with patch.object(MetricsSQLRepository, "_query", staticmethod(query)):
        async with _client(app) as http:
            first = asyncio.create_task(http.get(url))
            assert await asyncio.to_thread(reading.wait, WAIT)
            cache.invalidate_all()
            release.set()
            assert (await first).status_code == 200
            assert cache.get_stats()["cache_size"] == 0

            reading.clear()
            assert (await http.get(url)).status_code == 200
            assert cache.get_stats()["cache_size"] == 1
            reading.clear()
            assert (await http.get(url)).status_code == 200
    assert computed == 2, "the page computed after the clear is served from the cache"
