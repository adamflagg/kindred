"""What the browser is told when PocketBase cannot check a session token.

A 401 makes the frontend drop the token and send the tab to sign in. So 401 is
only for a token PocketBase refused. When PocketBase is unreachable or failing,
nothing is known about the token and the answer is 503, which keeps the session.

Runs a small app behind the real middleware and the real validator, with
PocketBase mocked at the HTTP call. Never imports api.main.
"""

from collections.abc import Iterator
from typing import Any
from unittest.mock import AsyncMock, patch

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from bunking.auth_middleware import AuthMiddleware

PB_POST = "bunking.jwt_auth.httpx.post"
SIGNED_IN = {"Authorization": "Bearer a.b.c"}


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    monkeypatch.setenv("OIDC_ISSUER", "https://auth.example.com")
    monkeypatch.delenv("OIDC_CLIENT_ID", raising=False)
    monkeypatch.setenv("POCKETBASE_URL", "http://127.0.0.1:8090")

    app = FastAPI()
    app.add_middleware(AuthMiddleware, auth_mode="production", admin_group="admin")

    @app.get("/api/probe")
    def probe() -> dict[str, bool]:
        return {"ok": True}

    with patch("bunking.auth_middleware._is_docker_environment", return_value=False):
        with patch.object(AuthMiddleware, "_populate_user_permissions", new=AsyncMock()):
            with TestClient(app) as test_client:
                yield test_client


@pytest.mark.parametrize("status", [400, 401, 403, 404])
def test_a_token_pocketbase_refuses_is_401(client: TestClient, status: int) -> None:
    with patch(PB_POST, return_value=httpx.Response(status)):
        response = client.get("/api/probe", headers=SIGNED_IN)
    assert response.status_code == 401
    assert response.json() == {"detail": "Authentication required"}


def test_no_token_is_401(client: TestClient) -> None:
    with patch(PB_POST, side_effect=httpx.ConnectError("refused")):
        assert client.get("/api/probe").status_code == 401


@pytest.mark.parametrize(
    "outcome",
    [
        {"side_effect": httpx.ConnectError("refused")},
        {"side_effect": httpx.ReadTimeout("slow")},
        {"return_value": httpx.Response(503)},
        {"return_value": httpx.Response(500)},
        {"return_value": httpx.Response(429)},
    ],
    ids=["unreachable", "slow", "503", "500", "rate-limited"],
)
def test_a_token_nobody_could_check_is_503(client: TestClient, outcome: dict[str, Any]) -> None:
    with patch(PB_POST, **outcome):
        response = client.get("/api/probe", headers=SIGNED_IN)
    assert response.status_code == 503
    assert "ok" not in response.json()


def test_the_same_token_works_once_pocketbase_is_back(client: TestClient) -> None:
    with patch(PB_POST, side_effect=httpx.ConnectError("refused")):
        assert client.get("/api/probe", headers=SIGNED_IN).status_code == 503
    record = {"id": "user-123", "email": "pilar.birdsong@example.com"}
    with patch(PB_POST, return_value=httpx.Response(200, json={"record": record})):
        assert client.get("/api/probe", headers=SIGNED_IN).status_code == 200


def test_an_unexpected_validator_error_still_refuses(client: TestClient) -> None:
    """Only "could not check" is a 503. Any other failure keeps failing closed as a 401."""
    with patch(PB_POST, side_effect=RuntimeError("bug")):
        assert client.get("/api/probe", headers=SIGNED_IN).status_code == 401
