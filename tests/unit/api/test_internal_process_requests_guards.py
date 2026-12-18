"""
Guards on POST /api/internal/process-requests: the year is limited to the synced seasons, one run per season at a
time, and a run puts the process-wide log levels back when it ends.

Lives under tests/unit/api/ so this dir's conftest applies AUTH_MODE=bypass before the app is built.
"""

import asyncio
import logging
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi.testclient import TestClient

import api.dependencies as dependencies
from api.main import app
from api.routers import internal
from api.services.aid_season_state import SeasonYearUnknownError
from bunking.logging_config import TRACE
from tests.unit.api.conftest import INTERNAL_HEADERS

client = TestClient(app)

_RESULT = {
    "success": True,
    "statistics": {"requests_created": 0, "phase1_failed": 0, "phase1_successful": 0, "phase1_first_error": None},
    "already_processed": 0,
}


def _post(year: int) -> Any:
    return client.post(
        "/api/internal/process-requests", json={"year": year, "session": "all"}, headers=INTERNAL_HEADERS
    )


class TestYearLimit:
    def test_a_synced_season_runs(self, monkeypatch):
        async def synced() -> list[int]:
            return [2027, 2026]

        monkeypatch.setattr(dependencies, "synced_seasons", synced)
        with patch("api.routers.internal.run_process_requests", new=AsyncMock(return_value=_RESULT)) as run:
            assert _post(2027).status_code == 200
            assert _post(2026).status_code == 200
        assert run.await_count == 2

    def test_a_year_outside_the_synced_seasons_is_refused_and_nothing_runs(self, monkeypatch):
        async def synced() -> list[int]:
            return [2027, 2026]

        monkeypatch.setattr(dependencies, "synced_seasons", synced)
        with patch("api.routers.internal.run_process_requests", new=AsyncMock(return_value=_RESULT)) as run:
            r = _post(2019)
        assert r.status_code == 422
        assert "2027" in r.json()["detail"]
        assert "2026" in r.json()["detail"]
        run.assert_not_awaited()

    def test_unreadable_status_is_503_and_nothing_runs(self, monkeypatch):
        async def synced() -> list[int]:
            raise SeasonYearUnknownError("status unreadable")

        monkeypatch.setattr(dependencies, "synced_seasons", synced)
        with patch("api.routers.internal.run_process_requests", new=AsyncMock(return_value=_RESULT)) as run:
            r = _post(2026)
        assert r.status_code == 503
        run.assert_not_awaited()


@pytest.mark.asyncio
async def test_synced_seasons_reads_the_status_strictly():
    from api.services.aid_season_state import strict_synced_years

    pb = MagicMock()
    pb.send = MagicMock(return_value={"_synced_years": [2027, 2026]})
    assert await strict_synced_years(pb) == [2027, 2026]

    pb.send = MagicMock(return_value={})
    with pytest.raises(SeasonYearUnknownError):
        await strict_synced_years(pb)

    pb.send = MagicMock(side_effect=RuntimeError("down"))
    with pytest.raises(SeasonYearUnknownError):
        await strict_synced_years(pb)


class TestOneRunPerSeason:
    @pytest.mark.asyncio
    async def test_a_second_run_for_the_same_season_is_a_409_and_the_first_finishes(self):
        gate = asyncio.Event()
        calls = 0

        async def slow(**kwargs):
            nonlocal calls
            calls += 1
            await gate.wait()
            return _RESULT

        body = internal.ProcessRequestsRequest(year=2026)
        with (
            patch("api.routers.internal.run_process_requests", new=slow),
            patch.object(dependencies, "synced_seasons", AsyncMock(return_value=[2026, 2025])),
        ):
            first = asyncio.create_task(internal.process_requests(body))
            await asyncio.sleep(0.01)
            second = await internal.process_requests(body)
            assert second.status_code == 409
            assert b"already running for 2026" in second.body
            gate.set()
            assert (await first).status_code == 200
        assert calls == 1

    @pytest.mark.asyncio
    async def test_different_seasons_run_in_parallel(self):
        gate = asyncio.Event()
        started: list[int] = []

        async def slow(**kwargs):
            started.append(kwargs["year"])
            await gate.wait()
            return _RESULT

        with (
            patch("api.routers.internal.run_process_requests", new=slow),
            patch.object(dependencies, "synced_seasons", AsyncMock(return_value=[2026, 2025])),
        ):
            a = asyncio.create_task(internal.process_requests(internal.ProcessRequestsRequest(year=2026)))
            b = asyncio.create_task(internal.process_requests(internal.ProcessRequestsRequest(year=2025)))
            await asyncio.sleep(0.01)
            assert sorted(started) == [2025, 2026]
            gate.set()
            assert (await a).status_code == 200
            assert (await b).status_code == 200

    @pytest.mark.asyncio
    async def test_the_lock_is_released_when_a_run_fails(self):
        body = internal.ProcessRequestsRequest(year=2026)
        with patch.object(dependencies, "synced_seasons", AsyncMock(return_value=[2026, 2025])):
            with patch("api.routers.internal.run_process_requests", new=AsyncMock(side_effect=RuntimeError("boom"))):
                assert (await internal.process_requests(body)).status_code == 500
            with patch("api.routers.internal.run_process_requests", new=AsyncMock(return_value=_RESULT)):
                assert (await internal.process_requests(body)).status_code == 200


class TestLogLevelRestore:
    @pytest.fixture(autouse=True)
    def _run_doubles(self):
        with (
            patch(
                "api.routers.internal.load_configuration",
                return_value={"pb_url": "x", "pb_email": "e", "pb_password": "p"},
            ),
            patch("api.routers.internal.PocketBase"),
            patch("api.routers.internal.SessionRepository") as repo,
        ):
            repo.return_value.resolve_session_cm_ids.return_value = []
            yield

    async def _run(self, **kw):
        return await internal.run_process_requests(
            year=2026,
            session="all",
            source_fields=None,
            limit=0,
            clear_existing=False,
            force=False,
            debug=False,
            trace=kw.get("trace", False),
            collect_traces=False,
        )

    @pytest.mark.asyncio
    async def test_levels_return_to_the_baseline_after_a_trace_run(self):
        names = ["bunking", "httpx", "httpcore", "openai"]
        before = {n: logging.getLogger(n).level for n in names}
        seen: dict[str, int] = {}

        async def during(**kwargs):
            seen["bunking"] = logging.getLogger("bunking").level
            return _RESULT

        with patch("api.routers.internal.process_bunk_requests", new=during):
            await self._run(trace=True)
        assert seen["bunking"] == TRACE
        assert {n: logging.getLogger(n).level for n in names} == before

    @pytest.mark.asyncio
    async def test_levels_return_to_the_baseline_when_the_run_raises(self):
        before = logging.getLogger("bunking").level
        with patch("api.routers.internal.process_bunk_requests", new=AsyncMock(side_effect=RuntimeError("boom"))):
            with pytest.raises(RuntimeError):
                await self._run(trace=True)
        assert logging.getLogger("bunking").level == before

    @pytest.mark.asyncio
    async def test_overlapping_runs_restore_only_when_the_last_one_ends(self):
        before = logging.getLogger("bunking").level
        gate = asyncio.Event()

        async def slow(**kwargs):
            await gate.wait()
            return _RESULT

        with patch("api.routers.internal.process_bunk_requests", new=slow):
            a = asyncio.create_task(self._run(trace=True))
            b = asyncio.create_task(self._run(trace=False))
            await asyncio.sleep(0.01)
            gate.set()
            await asyncio.gather(a, b)
        assert logging.getLogger("bunking").level == before
