"""A solver run must never change the saved solver settings.

Solver settings live in PocketBase's `config` collection, which only an admin may
write. The run endpoint is open to bunking.manage and the run executes through the
API's superuser client, so a request body must have no way to reach that table: a
`config` key in the body is ignored, and the background runner takes no settings to
apply.
"""

from __future__ import annotations

import inspect
from collections.abc import Mapping
from typing import Any
from unittest.mock import MagicMock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from bunking.auth_middleware import AuthUser, get_current_user
from bunking.rbac.permissions import Permission

OVERRIDE = {"constraint.age_spread.preferred_bonus": 6123}


def _bunking_staff() -> AuthUser:
    user = AuthUser(username="Jordan", email="jordan.lee@example.com", display_name="Jordan", groups=[], is_admin=False)
    user.permissions = {Permission.BUNKING_MANAGE}
    return user


def _all_values(args: tuple[Any, ...], kwargs: Mapping[str, Any]) -> list[Any]:
    return [*args, *kwargs.values()]


def test_a_config_key_in_the_run_request_never_reaches_the_runner() -> None:
    from api.routers.solver import router

    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[get_current_user] = _bunking_staff
    runner = MagicMock()
    with (
        patch("api.routers.solver.solver_runs", {}),
        patch("api.routers.solver.run_solver_task_v2", runner),
    ):
        resp = TestClient(app).post(
            "/api/solver/run",
            json={"session_cm_id": 1000001, "year": 2026, "scenario": "scn_settings", "config": OVERRIDE},
        )
    assert resp.status_code == 200, resp.text
    runner.assert_called_once()
    assert OVERRIDE not in _all_values(runner.call_args.args, runner.call_args.kwargs)
    assert "config_overrides" not in runner.call_args.kwargs


def test_the_runner_takes_no_settings_to_save() -> None:
    from api.services.solver_runner import run_solver_task_v2

    assert "config_overrides" not in inspect.signature(run_solver_task_v2).parameters


def test_the_run_request_has_no_settings_field() -> None:
    from api.schemas.solver import SolverRequest

    assert "config" not in SolverRequest.model_fields
