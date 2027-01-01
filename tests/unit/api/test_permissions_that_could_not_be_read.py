"""A permissions lookup that failed is not an account without permissions.

FastAPI reads who may do what from the users record in PocketBase. When that read failed, staff got an empty set, and
every page told them they may not see it. They are still refused, but with the 503 an unchecked token gets: the browser
asks a read once more and the session stays.

Runs a small app behind the real middleware, with PocketBase mocked at the HTTP call. Never imports api.main.
"""

import time
from collections.abc import Callable, Iterator
from typing import Any
from unittest.mock import patch

import httpx
import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient

from bunking.auth_middleware import AuthMiddleware, AuthUser
from bunking.rbac.dependencies import require_permission
from bunking.rbac.permissions import Permission

SIGNED_IN = {"Authorization": "Bearer a.b.c"}
SIGN_IN_PATH = "/api/collections/_superusers/auth-with-password"
REFRESH_PATH = "/api/collections/_superusers/auth-refresh"
USERS_PATH = "/api/collections/users/records"
RECORD = {"id": "u000000000001", "email": "pilar.birdsong@example.com"}
COULD_NOT_CHECK = {"detail": "Could not check your sign-in just now. Please try again in a moment."}
_RealAsyncClient = httpx.AsyncClient

Answer = Callable[[httpx.Request], httpx.Response]


def _ok(body: dict[str, Any]) -> Answer:
    return lambda request: httpx.Response(200, json=body)


def _status(status: int) -> Answer:
    return lambda request: httpx.Response(status, json={"message": "no"})


def _unreachable(request: httpx.Request) -> httpx.Response:
    raise httpx.ConnectError("refused")


def _slow(request: httpx.Request) -> httpx.Response:
    raise httpx.ReadTimeout("slow")


GOOD_SIGN_IN = _ok({"token": "superuser-token"})
MANAGER = _ok({"items": [{**RECORD, "cached_permissions": [Permission.BUNKING_MANAGE], "is_admin": False}]})


class FakePocketBase:
    """Answers each path as told; change an answer to let it fall over or come back."""

    def __init__(self) -> None:
        self.answers: dict[str, Answer] = {
            SIGN_IN_PATH: GOOD_SIGN_IN,
            REFRESH_PATH: GOOD_SIGN_IN,
            USERS_PATH: MANAGER,
        }

    def client(self, *args: Any, **kwargs: Any) -> httpx.AsyncClient:
        kwargs["transport"] = httpx.MockTransport(lambda request: self.answers[request.url.path](request))
        return _RealAsyncClient(*args, **kwargs)


@pytest.fixture
def pocketbase() -> FakePocketBase:
    return FakePocketBase()


@pytest.fixture
def served() -> list[str]:
    """The routes that ran."""
    return []


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch, pocketbase: FakePocketBase, served: list[str]) -> Iterator[TestClient]:
    monkeypatch.setenv("OIDC_ISSUER", "https://auth.example.com")
    monkeypatch.delenv("OIDC_CLIENT_ID", raising=False)
    monkeypatch.setenv("POCKETBASE_URL", "http://127.0.0.1:8090")
    monkeypatch.setenv("POCKETBASE_ADMIN_EMAIL", "admin@example.com")
    monkeypatch.setenv("POCKETBASE_ADMIN_PASSWORD", "fictional-password")

    app = FastAPI()
    app.add_middleware(AuthMiddleware, auth_mode="production", admin_group="admin")

    @app.get("/api/anyone")
    def anyone() -> dict[str, bool]:
        served.append("anyone")
        return {"ok": True}

    @app.get("/api/managers")
    def managers(user: AuthUser = Depends(require_permission(Permission.BUNKING_MANAGE))) -> dict[str, bool]:
        served.append("managers")
        return {"ok": True}

    with (
        patch("bunking.auth_middleware._is_docker_environment", return_value=False),
        # The token itself is good: PocketBase said so a moment before.
        patch("bunking.jwt_auth.httpx.post", return_value=httpx.Response(200, json={"record": RECORD})),
        patch.object(httpx, "AsyncClient", pocketbase.client),
        TestClient(app) as test_client,
    ):
        yield test_client


@pytest.mark.parametrize("path", ["/api/managers", "/api/anyone"])
@pytest.mark.parametrize(
    ("broken", "answer"),
    [
        (USERS_PATH, _unreachable),
        (USERS_PATH, _slow),
        (USERS_PATH, _status(500)),
        (USERS_PATH, _status(503)),
        (USERS_PATH, _status(429)),
        # Denied twice: with the cached superuser token and with the new one.
        (USERS_PATH, _status(403)),
        (USERS_PATH, lambda request: httpx.Response(200, text="<html>a proxy's page</html>")),
        # No superuser token, so the record could not be asked for at all.
        (SIGN_IN_PATH, _unreachable),
        (SIGN_IN_PATH, _status(500)),
    ],
    ids=["unreachable", "slow", "500", "503", "429", "denied", "not-json", "sign-in-unreachable", "sign-in-500"],
)
def test_a_lookup_that_failed_is_503_and_lets_nobody_in(
    client: TestClient, pocketbase: FakePocketBase, served: list[str], broken: str, answer: Answer, path: str
) -> None:
    pocketbase.answers[broken] = answer

    response = client.get(path, headers=SIGNED_IN)

    assert (response.status_code, response.json()) == (503, COULD_NOT_CHECK)
    assert served == []


def test_the_failed_answer_is_not_kept(client: TestClient, pocketbase: FakePocketBase) -> None:
    pocketbase.answers[USERS_PATH] = _status(500)
    assert client.get("/api/managers", headers=SIGNED_IN).status_code == 503

    pocketbase.answers[USERS_PATH] = MANAGER
    assert client.get("/api/managers", headers=SIGNED_IN).status_code == 200


def test_the_last_good_answer_is_not_used_past_its_minute(client: TestClient, pocketbase: FakePocketBase) -> None:
    """Somebody's access may have been taken away meanwhile."""
    assert client.get("/api/managers", headers=SIGNED_IN).status_code == 200

    pocketbase.answers[USERS_PATH] = _status(500)
    assert client.get("/api/managers", headers=SIGNED_IN).status_code == 200
    with patch("bunking.auth_middleware.time.time", return_value=time.time() + 61):
        assert client.get("/api/managers", headers=SIGNED_IN).status_code == 503


@pytest.mark.parametrize(
    "answer",
    [_ok({"items": []}), _ok({"items": [{**RECORD, "cached_permissions": [], "is_admin": False}]})],
    ids=["no-record", "no-permissions"],
)
def test_an_account_that_was_read_and_has_no_permissions_is_still_403(
    client: TestClient, pocketbase: FakePocketBase, answer: Answer
) -> None:
    pocketbase.answers[USERS_PATH] = answer

    assert client.get("/api/managers", headers=SIGNED_IN).status_code == 403
    assert client.get("/api/anyone", headers=SIGNED_IN).status_code == 200
