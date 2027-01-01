"""A route whose PocketBase read fails answers 502, so the browser asks once more by itself.

`frontend/src/utils/queryRetry.ts` tries a read again on 502, 503 and 504 only. These routes used to answer 500, which
is final, so a PocketBase restart left the page on its error.
"""

import importlib
import pkgutil
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import APIRouter, FastAPI
from fastapi.testclient import TestClient
from pocketbase.client import ClientResponseError  # type: ignore[attr-defined]

import api.routers
from api.services.lodging_roster_service import LodgingRosterService
from api.utils.pb_error import PocketBaseRoute
from bunking.auth_middleware import get_current_user
from bunking.config.errors import DatabaseUnavailableError
from bunking.rbac.permissions import ALL_PERMISSIONS
from tests.unit.api.routers.test_scenario_assignment_moves import _user
from tests.unit.api.routers.test_solver_apply_all_or_nothing import RESULT, RUN, Board
from tests.unit.api.services.test_lodging_roster_service import FAMILY_SESSION, _repo


def _error(status: int) -> ClientResponseError:
    return ClientResponseError("sensitive PocketBase detail", url="", status=status, data={})


def _pb(error: Exception) -> MagicMock:
    """A PocketBase whose every read fails with `error`."""
    pb = MagicMock()
    for read in ("get_full_list", "get_list", "get_one", "get_first_list_item"):
        getattr(pb.collection.return_value, read).side_effect = error
    return pb


def _client(router: APIRouter) -> TestClient:
    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[get_current_user] = lambda: _user(ALL_PERMISSIONS)
    return TestClient(app, raise_server_exceptions=False)


# PocketBase answering a 5xx, and PocketBase not answering at all (the library gives that status 0).
@pytest.mark.parametrize("status", [500, 503, 0])
@pytest.mark.parametrize(
    ("module", "path", "params"),
    [
        ("satisfaction", "/api/satisfaction", {"session": 1000001}),
        ("scenarios", "/api/scenarios", {"session_id": 1000001}),
        ("social_graph", "/api/sessions/1000001/social-graph", {}),
        ("social_graph", "/api/bunks/2001/social-graph", {"session_cm_id": 1000001}),
    ],
)
def test_a_failed_read_on_the_summer_board_answers_502(
    module: str, path: str, params: dict[str, Any], status: int
) -> None:
    router = importlib.import_module(f"api.routers.{module}").router
    with patch(f"api.routers.{module}.pb", _pb(_error(status))):
        resp = _client(router).get(path, params={"year": 2026, **params})

    assert resp.status_code == 502, resp.text
    assert resp.json() == {"detail": "Upstream service error"}


def test_apply_whose_session_read_fails_answers_502_and_saves_nobody() -> None:
    board = Board()
    board.pb.failing_reads = {"camp_sessions"}

    resp = board.apply(RESULT)

    assert resp.status_code == 502, resp.text
    assert board.pb.batches == []


@pytest.mark.parametrize(("method", "path"), [("GET", f"/api/solver/run/{RUN}"), ("POST", f"/api/solver/apply/{RUN}")])
@pytest.mark.parametrize(("status", "answer"), [(500, 502), (0, 502), (404, 404)])
def test_a_run_that_could_not_be_read_is_not_called_missing(method: str, path: str, status: int, answer: int) -> None:
    from api.routers.solver import router

    with patch("api.routers.solver.pb", _pb(_error(status))), patch("api.routers.solver.solver_runs", {}):
        resp = _client(router).request(method, path)

    assert resp.status_code == answer, resp.text
    if answer == 404:
        assert resp.json() == {"detail": "Solver run not found"}


def _unreadable_settings(cause: Exception | None) -> DatabaseUnavailableError:
    """What the settings loader raises: it gives every failure of its read this one name, with the real one as cause."""
    error = DatabaseUnavailableError("down")
    error.__cause__ = cause
    return error


@pytest.mark.parametrize(
    ("cause", "answer"),
    [
        (None, 502),
        (_error(500), 502),
        (_error(0), 502),
        # The loader never managed to sign in, so PocketBase showed it an empty table.
        (_unreadable_settings(_error(404)), 502),
        (_error(400), 500),
        (_error(403), 500),
        (ValueError("a bug of ours"), 500),
    ],
    ids=["no-cause", "500", "no-answer", "never-signed-in", "400", "403", "bug"],
)
def test_the_score_answers_502_only_when_an_outage_kept_the_settings_from_being_read(
    cause: Exception | None, answer: int
) -> None:
    from api.routers.scenarios import router

    with (
        patch("api.routers.scenarios.snapshot_session_input", AsyncMock(return_value=SimpleNamespace())),
        patch("api.routers.scenarios.current_settings", side_effect=_unreadable_settings(cause)),
    ):
        resp = _client(router).get("/api/scenarios/score", params={"session_id": 1000001, "year": 2026})

    assert resp.status_code == answer, resp.text


def _roster(error: Exception) -> Any:
    from api.routers.lodging import router

    with patch("api.routers.lodging._service") as service:
        service.return_value.build_roster = AsyncMock(side_effect=error)
        return _client(router).get("/api/lodging/roster", params={"year": 2026, "session_cm_id": 1000001})


@pytest.mark.parametrize("path", ["sessions", "summary"])
def test_weekends_whose_status_could_not_be_read_answer_502(path: str) -> None:
    """Without it a cancelled weekend read as a running one, on the list and on the lander."""
    from api.routers.lodging import router

    repo = _repo(fetch_weekend_sessions=[FAMILY_SESSION])
    repo.fetch_session_statuses = AsyncMock(side_effect=_error(500))
    with patch("api.routers.lodging._service", return_value=LodgingRosterService(repo)):
        resp = _client(router).get(f"/api/lodging/{path}", params={"year": 2026})

    assert resp.status_code == 502, resp.text


def test_a_failed_read_among_several_at_once_answers_502() -> None:
    """The weekend board reads in a TaskGroup, which wraps what its reads raise in an ExceptionGroup."""
    nested = ExceptionGroup("outer", [_error(500), ExceptionGroup("inner", [_error(0)])])
    assert _roster(nested).status_code == 502


@pytest.mark.parametrize(
    "error",
    [
        # What a retry cannot mend: PocketBase refused the query itself.
        *(_error(status) for status in (400, 401, 403, 404)),
        ValueError("a bug of ours"),
        ExceptionGroup("both", [_error(500), ValueError("a bug of ours")]),
    ],
    ids=["400", "401", "403", "404", "bug", "bug-beside-a-failed-read"],
)
def test_anything_else_stays_a_500(error: Exception) -> None:
    assert _roster(error).status_code == 500


def test_every_router_maps_a_failed_read() -> None:
    """A new router has to say `route_class=PocketBaseRoute`, or be listed here with its reason.

    - financial_aid: a failed build of the priced season stays a 500, which the browser does not ask for again
      (queryRetry.ts).
    - internal: only the sync calls it, and it reads any failure the same way.
    """
    left_out = {"financial_aid", "internal"}
    unmapped = {
        info.name
        for info in pkgutil.iter_modules(api.routers.__path__)
        if importlib.import_module(f"api.routers.{info.name}").router.route_class is not PocketBaseRoute
    }
    assert unmapped == left_out
