"""The shared secret on /api/internal/*: the auth middleware refuses every internal call that lacks it.

Fails closed: no secret configured (or a short placeholder) answers 503, a missing or wrong header 401, and the
right header reaches the handler. The check does not depend on AUTH_MODE.
"""

import logging
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi.testclient import TestClient

from api.main import create_app
from api.settings import get_settings
from bunking.auth_middleware import AuthMiddleware

HEADER = "X-Kindred-Internal-Secret"
SECRET = "s" * 40
ROUTE = "/api/internal/process-requests"
BODY = {"year": 2026, "session": "all"}
_RESULT = {
    "success": True,
    "statistics": {
        "requests_created": 0,
        "phase2_ambiguous": 0,
        "phase1_failed": 0,
        "phase1_successful": 0,
        "phase1_first_error": None,
    },
    "already_processed": 0,
}


def _set_secret(monkeypatch: pytest.MonkeyPatch, value: str | None) -> None:
    if value is None:
        monkeypatch.delenv("INTERNAL_API_SECRET", raising=False)
    else:
        monkeypatch.setenv("INTERNAL_API_SECRET", value)
    get_settings.cache_clear()


@pytest.fixture
def client() -> TestClient:
    return TestClient(create_app())


def _post(client: TestClient, headers: dict[str, str] | None = None) -> tuple[Any, AsyncMock]:
    with patch("api.routers.internal.run_process_requests", new=AsyncMock(return_value=_RESULT)) as run:
        response = client.post(ROUTE, json=BODY, headers=headers or {})
    return response, run


def test_secret_unset_answers_503(client, monkeypatch):
    _set_secret(monkeypatch, None)
    response, run = _post(client, {HEADER: SECRET})
    assert response.status_code == 503
    run.assert_not_called()


def test_short_secret_counts_as_unset(client, monkeypatch):
    _set_secret(monkeypatch, "changeme")
    response, run = _post(client, {HEADER: "changeme"})
    assert response.status_code == 503
    run.assert_not_called()


def test_missing_header_answers_401(client, monkeypatch):
    _set_secret(monkeypatch, SECRET)
    response, run = _post(client)
    assert response.status_code == 401
    run.assert_not_called()


def test_wrong_header_answers_401(client, monkeypatch):
    _set_secret(monkeypatch, SECRET)
    response, run = _post(client, {HEADER: "x" * 40})
    assert response.status_code == 401
    run.assert_not_called()


def test_right_header_reaches_the_handler(client, monkeypatch):
    _set_secret(monkeypatch, SECRET)
    response, run = _post(client, {HEADER: SECRET})
    assert response.status_code == 200
    run.assert_awaited_once()


@pytest.mark.asyncio
async def test_check_applies_in_production_auth_mode_too(monkeypatch):
    """The check is the same whatever AUTH_MODE is: no header, no pass, and the handler chain never runs."""
    _set_secret(monkeypatch, SECRET)
    with patch("bunking.auth_middleware._is_docker_environment", return_value=False):
        with patch.dict("os.environ", {"OIDC_ISSUER": "https://test.example.com"}):
            with patch("bunking.auth_middleware.JWTValidator"):
                with patch("bunking.auth_middleware.PocketBaseTokenValidator"):
                    middleware = AuthMiddleware(MagicMock(), "production", "admin")
    request = MagicMock()
    request.url.path = "/api/internal/process-requests"
    request.method = "POST"
    request.headers = {}
    call_next = AsyncMock(return_value=MagicMock())
    response = await middleware.dispatch(request, call_next)
    assert response.status_code == 401
    call_next.assert_not_called()

    request.headers = {HEADER.lower(): SECRET}
    await middleware.dispatch(request, call_next)
    call_next.assert_called_once()


def test_similar_prefix_is_not_an_internal_path(client, monkeypatch):
    """/api/internalize is an ordinary path: the secret neither guards nor opens it."""
    _set_secret(monkeypatch, SECRET)
    response = client.get("/api/internalize", headers={HEADER: SECRET})
    assert response.status_code == 404  # bypass-mode auth admits it; there is simply no such route


def test_non_internal_routes_do_not_need_the_secret(client, monkeypatch):
    _set_secret(monkeypatch, None)
    assert client.get("/health").status_code == 200


def test_every_internal_route_refuses_a_call_without_the_header(monkeypatch):
    """Route walk: a route added under /api/internal/ later is covered by the middleware automatically."""
    _set_secret(monkeypatch, SECRET)
    app = create_app()
    client = TestClient(app)
    # app.routes holds lazy router wrappers on this FastAPI; the OpenAPI schema lists every real path.
    paths = [
        (method.upper(), path)
        for path, item in app.openapi()["paths"].items()
        if path.startswith("/api/internal/")
        for method in item
    ]
    assert len(paths) >= 6
    for method, path in paths:
        assert client.request(method, path).status_code == 401, (method, path)


def test_secret_value_never_reaches_the_logs(client, monkeypatch, caplog):
    _set_secret(monkeypatch, SECRET)
    with caplog.at_level(logging.DEBUG):
        _post(client, {HEADER: "w" * 40})
        _post(client, {HEADER: SECRET})
    assert SECRET not in caplog.text
    assert "w" * 40 not in caplog.text
