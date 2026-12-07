"""A record-id path parameter addresses one record, never its collection.

Starlette decodes a path segment of ``%2E%2E`` to ``..``. Typed as a bare ``str``, that value reached the PocketBase
SDK, which kept it in ``records/..``, and httpx removed the dot segment -- so FastAPI's superuser client sent a
PATCH or DELETE to ``/api/collections/<collection>``, a collection-schema change, on behalf of a user who only holds a
record-level permission. Every route that takes a record id now types it (``bunking.pb_ids``), so such an id is a
422 at the router boundary and no PocketBase request is made at all.

The route-table walk below fails when a new route takes a string path parameter that is neither refused this way nor
allow-listed with a reason.
"""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

import api.dependencies as dependencies

BAD_IDS = ["%2E%2E", ".%2E", "%2e%2e", "%2E"]
A_RECORD_ID = "abcdefghij12345"

# String path parameters that are not record ids, each with why it is safe. Keyed (path template, parameter).
NOT_RECORD_IDS: dict[tuple[str, str], str] = {
    ("/api/debug/prompts/{name}", "name"): "a prompt file name; _safe_prompt_path confines it to the prompts dir",
    ("/api/debug/run-from-phase/{phase}", "phase"): "a pipeline phase name, checked against the known phases",
    ("/api/debug/pipeline-runs/{run_id}/pin", "run_id"): "a pipeline run's UUID, validated in the handler, filter only",
    ("/api/debug/pipeline-runs/{run_id}/summary", "run_id"): "a pipeline run's UUID, validated, filter only",
    ("/api/geo/canonicals/{canonical_name}/sources", "canonical_name"): "a place name, escaped into a filter",
    ("/api/geo/canonicals/{canonical_name}/merge", "canonical_name"): "a place name, escaped into a filter",
    ("/api/geo/canonicals/{canonical_name}/approve", "canonical_name"): "a place name, escaped into a filter",
    ("/api/geo/canonicals/{canonical_name}/reject", "canonical_name"): "a place name, escaped into a filter",
    ("/api/jotform/submissions/{submission_id}/link", "submission_id"): "Jotform's own id, escaped into a filter",
    ("/api/jotform/submissions/{submission_id}/ignore", "submission_id"): "Jotform's own id, escaped into a filter",
    ("/api/jotform/submissions/{submission_id}/unlink", "submission_id"): "Jotform's own id, escaped into a filter",
    ("/api/jotform/submissions/{submission_id}/write-in", "submission_id"): "Jotform's own id, escaped into a filter",
    ("/api/financial-aid/rules/{year}/sections/{section}", "section"): "a rules section name, checked against the set",
}


@pytest.fixture
def pb_requests(monkeypatch: pytest.MonkeyPatch) -> Iterator[list[tuple[str, str]]]:
    """Every request FastAPI's shared superuser client puts on the wire, answered 404."""
    sent: list[tuple[str, str]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        sent.append((request.method, request.url.path))
        return httpx.Response(404, json={"status": 404, "message": "The requested resource wasn't found."})

    pb = dependencies.pb
    monkeypatch.setattr(pb, "http_client", httpx.Client(base_url=pb.base_url, transport=httpx.MockTransport(handler)))
    token, record = pb.auth_store.token, pb.auth_store.model
    pb.auth_store.save("superuser-token", None)
    yield sent
    pb.auth_store.save(token, record)


@pytest.fixture(scope="module")
def client() -> TestClient:
    from api.main import create_app

    return TestClient(create_app(), raise_server_exceptions=False)


def _string_path_params() -> list[tuple[str, str, str, list[dict[str, Any]]]]:
    from api.main import create_app

    found = []
    for path, ops in create_app().openapi()["paths"].items():
        for method, op in ops.items():
            params = [p for p in op.get("parameters", []) if p["in"] == "path"]
            for p in params:
                if p["schema"].get("type") == "string":
                    found.append((method.upper(), path, p["name"], params))
    return found


def _url(path: str, params: list[dict[str, Any]], target: str, value: str) -> str:
    url = path
    for p in params:
        if p["name"] == target:
            filled = value
        elif p["schema"].get("type") == "integer":
            filled = "2026"
        else:
            filled = A_RECORD_ID
        url = url.replace("{" + p["name"] + "}", filled)
    return url


def _refused_at_the_path(response: Any, param: str) -> bool:
    if response.status_code != 422:
        return False
    return any(list(e.get("loc", []))[:2] == ["path", param] for e in response.json().get("detail", []))


RECORD_ID_PARAMS = [
    pytest.param(method, path, name, params, id=f"{method} {path} {name}")
    for method, path, name, params in _string_path_params()
    if (path, name) not in NOT_RECORD_IDS
]


def test_the_walk_finds_the_routes_the_finding_named() -> None:
    walked = {(method, path) for method, path, _, _ in _string_path_params()}
    assert ("PATCH", "/api/geo/overrides/{override_id}") in walked
    assert ("PATCH", "/api/lodging/friend-groups/{group_id}") in walked
    assert ("PUT", "/api/scenarios/{scenario_id}") in walked


def test_every_allow_listed_parameter_still_exists() -> None:
    walked = {(path, name) for _, path, name, _ in _string_path_params()}
    assert set(NOT_RECORD_IDS) <= walked


@pytest.mark.parametrize("bad_id", BAD_IDS)
@pytest.mark.parametrize(("method", "path", "name", "params"), RECORD_ID_PARAMS)
def test_a_dot_id_is_refused_before_pocketbase_is_called(
    client: TestClient,
    pb_requests: list[tuple[str, str]],
    method: str,
    path: str,
    name: str,
    params: list[dict[str, Any]],
    bad_id: str,
) -> None:
    response = client.request(method, _url(path, params, name, bad_id), json={})

    assert _refused_at_the_path(response, name), (response.status_code, response.text[:300])
    assert pb_requests == []


@pytest.mark.parametrize("bad_id", BAD_IDS)
def test_the_geo_override_schema_patch_is_refused(
    client: TestClient, pb_requests: list[tuple[str, str]], bad_id: str
) -> None:
    response = client.patch(f"/api/geo/overrides/{bad_id}", json={"listRule": "", "viewRule": ""})

    assert response.status_code == 422
    assert pb_requests == []


@pytest.mark.parametrize("bad_id", BAD_IDS)
def test_the_geo_override_collection_delete_is_refused(
    client: TestClient, pb_requests: list[tuple[str, str]], bad_id: str
) -> None:
    response = client.delete(f"/api/geo/overrides/{bad_id}")

    assert response.status_code == 422
    assert pb_requests == []


@pytest.mark.parametrize("bad_id", BAD_IDS)
def test_the_friend_group_collection_rename_is_refused(
    client: TestClient, pb_requests: list[tuple[str, str]], bad_id: str
) -> None:
    response = client.patch(f"/api/lodging/friend-groups/{bad_id}", json={"name": "renamed"})

    assert response.status_code == 422
    assert pb_requests == []


def test_a_record_id_still_reaches_its_record(client: TestClient, pb_requests: list[tuple[str, str]]) -> None:
    """The control: the harness does see PocketBase traffic, and a real id addresses one record."""
    client.patch(f"/api/geo/overrides/{A_RECORD_ID}", json={"canonical_name": "Riverside"})

    assert pb_requests == [("PATCH", f"/api/collections/geo_overrides/records/{A_RECORD_ID}")]


# --- Body fields that reach get_one / update / delete ----------------------------------------------------------------

A_MERGE = {"request_ids": [A_RECORD_ID, "bcdefghij123456"], "keep_target_from": A_RECORD_ID, "final_type": "bunk_with"}
A_SPLIT = {
    "request_id": A_RECORD_ID,
    "split_sources": [{"original_request_id": "bcdefghij123456", "new_type": "bunk_with"}],
}

BODY_ID_FIELDS = [
    pytest.param(
        "/api/requests/merge",
        {**A_MERGE, "request_ids": ["..", A_RECORD_ID]},
        ["body", "request_ids", 0],
        id="merge request_ids",
    ),
    pytest.param(
        "/api/requests/merge",
        {**A_MERGE, "keep_target_from": ".."},
        ["body", "keep_target_from"],
        id="merge keep_target_from",
    ),
    pytest.param("/api/requests/split", {**A_SPLIT, "request_id": ".."}, ["body", "request_id"], id="split request_id"),
    pytest.param(
        "/api/requests/split",
        {**A_SPLIT, "split_sources": [{"original_request_id": "..", "new_type": "bunk_with"}]},
        ["body", "split_sources", 0, "original_request_id"],
        id="split original_request_id",
    ),
    pytest.param("/api/debug/run-phase2", {"trace_id": ".."}, ["body", "trace_id"], id="run-phase2 trace_id"),
    pytest.param("/api/debug/run-phase3", {"trace_id": ".."}, ["body", "trace_id"], id="run-phase3 trace_id"),
    pytest.param(
        "/api/debug/run-from-phase/phase2",
        {"trace_id": "..", "year": 2026, "session_cm_ids": [1000001]},
        ["body", "trace_id"],
        id="run-from-phase trace_id",
    ),
    pytest.param(
        "/api/solver/run-sweep",
        {"scenario_id": "..", "time_budgets": [10]},
        ["body", "scenario_id"],
        id="run-sweep scenario_id",
    ),
    pytest.param(
        "/api/scenarios",
        {"name": "Copy", "session_cm_id": 1000001, "year": 2026, "copy_from_scenario": ".."},
        ["body", "copy_from_scenario"],
        id="create scenario copy_from_scenario",
    ),
]


@pytest.mark.parametrize(("url", "body", "loc"), BODY_ID_FIELDS)
def test_a_dot_id_in_a_body_is_refused_before_pocketbase_is_called(
    client: TestClient, pb_requests: list[tuple[str, str]], url: str, body: dict[str, Any], loc: list[Any]
) -> None:
    response = client.post(url, json=body)

    assert response.status_code == 422, response.text[:300]
    assert any(list(e.get("loc", []))[: len(loc)] == loc for e in response.json()["detail"]), response.text[:500]
    assert pb_requests == []
