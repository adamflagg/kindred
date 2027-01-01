"""The Debug pages name a camper by the one rule (`called_full_name`): a last name typed into the nickname too prints
once, on every list. A trace is run with the name the nightly run sends the AI: first and last name, no nickname."""

from __future__ import annotations

from collections.abc import Iterator
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.routers import debug
from bunking.auth_middleware import AuthUser, get_current_user

TEDDY = {"first_name": "Theodore", "last_name": "Winterbourne", "preferred_name": "Teddy Winterbourne"}
REQUEST = {
    "id": "origreq45600000",
    "field": "bunk_request_form",
    "content": "With Emma",
    "year": 2025,
    "processed": None,
}


@pytest.fixture
def client() -> Iterator[TestClient]:
    original = SimpleNamespace(**REQUEST, **TEDDY, requester_cm_id=1000001, grade=5)
    loader = MagicMock()
    loader.load_by_filter.return_value = loader.load_by_ids.return_value = [original]
    loader.get_session_for_person.return_value = 1000002
    loader.build_row.return_value = {}
    repo = MagicMock()
    repo.check_parse_status_batch.return_value = {}
    repo.get_by_original_request.return_value = repo.get_production_fallback.return_value = None
    pb = MagicMock()
    person = SimpleNamespace(id="person100000000", cm_id=1000001, **TEDDY)
    pb.collection.return_value.get_list.return_value = SimpleNamespace(
        items=[SimpleNamespace(id="attendee1000000", expand={"person": person})]
    )
    pb.collection.return_value.get_full_list.return_value = [SimpleNamespace(**REQUEST, expand={"requester": person})]
    app = FastAPI()
    app.include_router(debug.router)
    app.dependency_overrides[get_current_user] = lambda: AuthUser(
        username="a", email="a@example.com", display_name="A", groups=["admin"], is_admin=True
    )
    with (
        patch.object(debug, "pb", pb),
        patch.object(debug, "OriginalRequestsLoader", return_value=loader),
        patch.object(debug, "get_original_requests_loader", return_value=loader),
        patch.object(debug, "get_debug_parse_repository", return_value=repo),
    ):
        yield TestClient(app)


@pytest.mark.parametrize(
    "url",
    [
        "original-requests?year=2025",
        "original-requests/by-camper/1000001?year=2025",
        "original-requests-with-parse-status?year=2025",
        "original-requests-grouped?year=2025",
        "parse-result/origreq45600000",
    ],
)
def test_a_list_writes_the_last_name_once(client: TestClient, url: str) -> None:
    response = client.get(f"/api/debug/{url}")
    assert response.status_code == 200, response.text
    body = response.json()
    (item,) = body.get("items", [body])
    assert item["requester_name"] == "Teddy Winterbourne"


def test_a_trace_is_run_with_the_name_the_nightly_run_sends(client: TestClient) -> None:
    runner = MagicMock(run_full_trace=AsyncMock(return_value={}))
    with patch.object(debug, "_create_phase_runner", return_value=runner):
        response = client.post(
            "/api/debug/run-full-trace",
            json={"original_request_ids": ["origreq45600000"], "year": 2025, "session_cm_ids": [1000002]},
        )
    assert response.json()["success"] is True, response.text
    (asked,) = runner.run_full_trace.call_args.args[0]
    assert asked.requester_name == "Theodore Winterbourne"
