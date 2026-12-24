"""Single-flight serialization tests for /api/solver/run.

Guards against concurrent duplicate solves for the same session_cm_id.

Decision from issue #1178:
  - Reject a second run if any solver_runs[*]['status'] is 'pending' or 'running'
    for the SAME session_cm_id.
  - Return HTTP 409 with JSON body:
      {"detail": "Solver already running for session X", "in_progress_run_id": "..."}
  - A run for a DIFFERENT session must succeed (per-session lock, not global).
"""

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any
from unittest.mock import patch

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.testclient import TestClient

from bunking.auth_middleware import AuthUser, get_current_user
from bunking.rbac.permissions import ALL_PERMISSIONS

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


# Every solver-run endpoint requires a scenario (kindred#2467): production bunk
# assignments are read-only for the solver, so a scenario-less run has nowhere to
# land and is refused with a 422 before the single-flight guard is even consulted.
# These tests are about the guard, so every request body carries one.
SCENARIO_ID = "scn_singleflight"


def _mock_admin_user() -> AuthUser:
    user = AuthUser(
        username="TestAdmin",
        email="test@example.com",
        display_name="Test Admin",
        groups=["admin"],
        is_admin=True,
    )
    user.permissions = set(ALL_PERMISSIONS)
    return user


def _make_app(router: Any) -> FastAPI:
    """Minimal FastAPI app with global exception handler and patched solver_runs."""
    app = FastAPI()

    @app.exception_handler(Exception)
    async def _unhandled(request: Request, exc: Exception) -> JSONResponse:
        return JSONResponse(status_code=500, content={"detail": "Internal server error"})

    app.include_router(router)
    app.dependency_overrides[get_current_user] = _mock_admin_user
    return app


@contextmanager
def _solver_client(solver_runs_state: dict[str, Any]) -> Iterator[TestClient]:
    """Return a TestClient for the solver router with patched solver_runs."""
    from api.routers.solver import router

    app = _make_app(router)
    with (
        patch("api.routers.solver.solver_runs", solver_runs_state),
        # Prevent real background tasks from executing
        patch("api.routers.solver.run_solver_task_v2"),
    ):
        # Phase 2 cabin-capacity cleanup: solver.py no longer imports
        # ConfigLoader (the only consumer was the cabin_capacity.standard
        # read for pre-validate, which now uses the DEFAULT_BUNK_CAPACITY
        # constant). The previous patch.object("ConfigLoader") and the
        # mock_cfg.get_int(60) assertion are obsolete.
        yield TestClient(app, raise_server_exceptions=False)


# ---------------------------------------------------------------------------
# /api/solver/run — single-flight guard
# ---------------------------------------------------------------------------


class TestRunSolverSingleFlight:
    """POST /api/solver/run rejects duplicate in-progress runs for the same session."""

    def test_409_when_pending_run_exists_for_same_session(self) -> None:
        """Returns 409 when a 'pending' run already exists for the same session_cm_id."""
        existing_run_id = "existing-run-abc"
        solver_runs_state: dict[str, Any] = {
            existing_run_id: {
                "id": existing_run_id,
                "session_cm_id": 1001,
                "status": "pending",
            }
        }

        with _solver_client(solver_runs_state) as client:
            resp = client.post(
                "/api/solver/run",
                json={"session_cm_id": 1001, "year": 2026, "scenario": SCENARIO_ID},
            )

        assert resp.status_code == 409, f"Expected 409, got {resp.status_code}: {resp.text}"
        body = resp.json()
        # HTTPException with a dict detail produces {"detail": {...}}
        detail = body["detail"]
        assert detail["detail"] == "Solver already running for session 1001"
        assert detail["in_progress_run_id"] == existing_run_id

    def test_409_when_running_run_exists_for_same_session(self) -> None:
        """Returns 409 when a 'running' run already exists for the same session_cm_id."""
        existing_run_id = "existing-run-xyz"
        solver_runs_state: dict[str, Any] = {
            existing_run_id: {
                "id": existing_run_id,
                "session_cm_id": 2002,
                "status": "running",
            }
        }

        with _solver_client(solver_runs_state) as client:
            resp = client.post(
                "/api/solver/run",
                json={"session_cm_id": 2002, "year": 2026, "scenario": SCENARIO_ID},
            )

        assert resp.status_code == 409, f"Expected 409, got {resp.status_code}: {resp.text}"
        body = resp.json()
        # HTTPException with a dict detail produces {"detail": {...}}
        detail = body["detail"]
        assert detail["detail"] == "Solver already running for session 2002"
        assert detail["in_progress_run_id"] == existing_run_id

    def test_200_when_completed_run_exists_for_same_session(self) -> None:
        """Returns 200 (success) when only a 'completed' run exists for the same session_cm_id.

        A completed run must NOT block new runs.
        """
        existing_run_id = "old-completed-run"
        solver_runs_state: dict[str, Any] = {
            existing_run_id: {
                "id": existing_run_id,
                "session_cm_id": 3003,
                "status": "completed",
            }
        }

        with _solver_client(solver_runs_state) as client:
            resp = client.post(
                "/api/solver/run",
                json={"session_cm_id": 3003, "year": 2026, "scenario": SCENARIO_ID},
            )

        assert resp.status_code == 200, f"Expected 200, got {resp.status_code}: {resp.text}"

    def test_200_when_failed_run_exists_for_same_session(self) -> None:
        """Returns 200 (success) when only a 'failed' run exists for the same session_cm_id.

        A failed run must NOT block new runs.
        """
        existing_run_id = "old-failed-run"
        solver_runs_state: dict[str, Any] = {
            existing_run_id: {
                "id": existing_run_id,
                "session_cm_id": 4004,
                "status": "failed",
            }
        }

        with _solver_client(solver_runs_state) as client:
            resp = client.post(
                "/api/solver/run",
                json={"session_cm_id": 4004, "year": 2026, "scenario": SCENARIO_ID},
            )

        assert resp.status_code == 200, f"Expected 200, got {resp.status_code}: {resp.text}"

    def test_200_when_running_run_exists_for_different_session(self) -> None:
        """Returns 200 (success) when a running run exists for a DIFFERENT session_cm_id.

        The lock is per-session, not global — concurrent solves for different
        sessions are valid.
        """
        existing_run_id = "other-session-run"
        solver_runs_state: dict[str, Any] = {
            existing_run_id: {
                "id": existing_run_id,
                "session_cm_id": 9999,  # Different session
                "status": "running",
            }
        }

        with _solver_client(solver_runs_state) as client:
            resp = client.post(
                "/api/solver/run",
                json={"session_cm_id": 5005, "year": 2026, "scenario": SCENARIO_ID},  # Different session
            )

        assert resp.status_code == 200, f"Expected 200, got {resp.status_code}: {resp.text}"

    def test_200_when_no_existing_runs(self) -> None:
        """Returns 200 (success) when no runs exist at all (empty solver_runs)."""
        solver_runs_state: dict[str, Any] = {}

        with _solver_client(solver_runs_state) as client:
            resp = client.post(
                "/api/solver/run",
                json={"session_cm_id": 6006, "year": 2026, "scenario": SCENARIO_ID},
            )

        assert resp.status_code == 200, f"Expected 200, got {resp.status_code}: {resp.text}"

    def test_409_response_shape(self) -> None:
        """409 response body has exactly the fields: detail, in_progress_run_id."""
        existing_run_id = "shape-check-run"
        solver_runs_state: dict[str, Any] = {
            existing_run_id: {
                "id": existing_run_id,
                "session_cm_id": 7007,
                "status": "pending",
            }
        }

        with _solver_client(solver_runs_state) as client:
            resp = client.post(
                "/api/solver/run",
                json={"session_cm_id": 7007, "year": 2026, "scenario": SCENARIO_ID},
            )

        assert resp.status_code == 409
        body = resp.json()
        # HTTPException with a dict detail produces {"detail": {...}}
        assert "detail" in body
        detail = body["detail"]
        # Both required keys must be present in the inner detail object
        assert "detail" in detail
        assert "in_progress_run_id" in detail
        assert detail["in_progress_run_id"] == existing_run_id
