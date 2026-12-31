"""The server refuses what no page shows to the person asking (owner rulings 305 and 309).

FastAPI reads PocketBase as the service account, so a table's own rule never sees the caller: each route asks here.
Every route is tried as each kind of user: signed out, no role, each permission alone, and an admin.
"""

from collections.abc import Callable
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from api.schemas.lodging import RosterCounts, WeekendRosterResponse, WeekendSummaryResponse
from bunking.auth_middleware import AuthUser, get_current_user
from bunking.rbac.permissions import ALL_PERMISSIONS, Permission

SIGNED_OUT = "signed out"
NO_ROLE = "no role"
ADMIN = "admin"
EVERY_PERMISSION = "every permission"
READERS = [SIGNED_OUT, NO_ROLE, *sorted(ALL_PERMISSIONS), EVERY_PERMISSION, ADMIN]

ROSTER = "/api/lodging/roster?year=2026&session_cm_id=1000001"
SUMMARY = "/api/lodging/summary?year=2026"
PLAN = "&scenario=scn000000000001"


def _signed_in(reader: str) -> Callable[[], AuthUser]:
    def current() -> AuthUser:
        if reader == SIGNED_OUT:
            raise HTTPException(status_code=401, detail="Not authenticated")
        user = AuthUser(
            username="emma",
            email="emma.johnson@example.com",
            display_name="Emma Johnson",
            groups=[],
            is_admin=reader == ADMIN,
        )
        held = {EVERY_PERMISSION: set(ALL_PERMISSIONS), NO_ROLE: set(), ADMIN: set()}
        user.permissions = held.get(reader, {reader})
        return user

    return current


def _client(router: Any, reader: str) -> TestClient:
    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[get_current_user] = _signed_in(reader)
    return TestClient(app)


def _refusal(reader: str) -> int:
    return 401 if reader == SIGNED_OUT else 403


class TestAWeekendPlanNeedsBunkingManage:
    """Ruling 305: a plan that is not final is for bunking staff, as summer's is; the CampMinder board is for all."""

    def _get(self, url: str, reader: str) -> tuple[int, MagicMock]:
        from api.routers.lodging import router

        service = MagicMock()
        service.build_roster = AsyncMock(
            return_value=WeekendRosterResponse(
                year=2026,
                session_cm_id=1000001,
                session_name="Family Camp 1",
                parties=[],
                units=[],
                counts=RosterCounts(),
            )
        )
        service.build_summary = AsyncMock(return_value=WeekendSummaryResponse(year=2026, weekends=[]))
        with patch("api.routers.lodging._service", return_value=service):
            return _client(router, reader).get(url).status_code, service

    @pytest.mark.parametrize("url", [ROSTER, SUMMARY])
    @pytest.mark.parametrize("reader", READERS)
    def test_the_plan(self, url: str, reader: str) -> None:
        status, service = self._get(url + PLAN, reader)
        if reader in {Permission.BUNKING_MANAGE, EVERY_PERMISSION, ADMIN}:
            assert status == 200
            return
        assert status == _refusal(reader)
        service.build_roster.assert_not_called()
        service.build_summary.assert_not_called()

    @pytest.mark.parametrize("url", [ROSTER, SUMMARY, f"{ROSTER}&scenario=", f"{SUMMARY}&scenario="])
    @pytest.mark.parametrize("reader", READERS)
    def test_the_campminder_board_stays_open(self, url: str, reader: str) -> None:
        status, _ = self._get(url, reader)
        assert status == (401 if reader == SIGNED_OUT else 200)


class TestSolverLogsAreForAdmins:
    """Ruling 309. The routes stay: an admin reads them by hand."""

    @pytest.mark.parametrize("url", ["/api/solver/logs", "/api/solver/logs/1000001"])
    @pytest.mark.parametrize("reader", READERS)
    def test_who_reads_them(self, url: str, reader: str, tmp_path: Any, monkeypatch: pytest.MonkeyPatch) -> None:
        from api.routers.solver import router

        logs = tmp_path / "logs" / "solver"
        logs.mkdir(parents=True)
        (logs / "session_1000001_solver_log_20260601.json").write_text('{"timestamp": "2026-06-01", "summary": {}}')
        monkeypatch.chdir(tmp_path)

        status = _client(router, reader).get(url).status_code
        assert status == (200 if reader == ADMIN else _refusal(reader))
