"""Checking a bearer token never blocks the API's one event loop.

Both token validators make blocking network calls (PocketBase auth-refresh, the
issuer's key set). The middleware runs them in worker threads, behind a small
cap, and the key-set fetch does not retry on every request while the issuer is
failing. Mocked at the validator boundary; never imports api.main.
"""

import asyncio
import threading
import time
from typing import Any
from unittest.mock import MagicMock, patch

import httpx
import pytest

from bunking.auth_middleware import AuthMiddleware
from bunking.jwt_auth import JWTValidator


def _middleware() -> AuthMiddleware:
    with patch("bunking.auth_middleware._is_docker_environment", return_value=False):
        with patch.dict("os.environ", {"OIDC_ISSUER": "https://test.example.com"}):
            with patch("bunking.auth_middleware.JWTValidator"):
                with patch("bunking.auth_middleware.PocketBaseTokenValidator"):
                    return AuthMiddleware(MagicMock(), "production", "admin")


def _request(token: str = "a.b.c") -> Any:
    request = MagicMock()
    request.headers = {"Authorization": f"Bearer {token}"}
    return request


@pytest.mark.asyncio
async def test_slow_pocketbase_validation_does_not_stall_the_loop() -> None:
    middleware = _middleware()

    def slow_validate(token: str) -> None:
        time.sleep(0.5)

    middleware.pb_token_validator.validate_token.side_effect = slow_validate  # type: ignore[union-attr]
    middleware.jwt_validator = None

    ticks: list[float] = []

    async def heartbeat() -> None:
        for _ in range(40):
            start = time.monotonic()
            await asyncio.sleep(0.02)
            ticks.append(time.monotonic() - start)

    beat = asyncio.create_task(heartbeat())
    await asyncio.sleep(0.03)
    await middleware._extract_user_from_jwt(_request())
    await beat
    assert max(ticks) < 0.2, f"event loop stalled for {max(ticks):.2f}s"


@pytest.mark.asyncio
async def test_slow_oidc_validation_does_not_stall_the_loop() -> None:
    middleware = _middleware()
    middleware.pb_token_validator = None
    middleware.jwt_validator = MagicMock()

    def slow_validate(token: str) -> None:
        time.sleep(0.5)

    middleware.jwt_validator.validate_token.side_effect = slow_validate  # type: ignore[union-attr]

    ticks: list[float] = []

    async def heartbeat() -> None:
        for _ in range(40):
            start = time.monotonic()
            await asyncio.sleep(0.02)
            ticks.append(time.monotonic() - start)

    beat = asyncio.create_task(heartbeat())
    await asyncio.sleep(0.03)
    await middleware._extract_user_from_jwt(_request())
    await beat
    assert max(ticks) < 0.2, f"event loop stalled for {max(ticks):.2f}s"


@pytest.mark.asyncio
async def test_concurrent_validations_are_capped() -> None:
    middleware = _middleware()
    middleware.jwt_validator = None
    lock = threading.Lock()
    state = {"now": 0, "peak": 0}

    def validate(token: str) -> None:
        with lock:
            state["now"] += 1
            state["peak"] = max(state["peak"], state["now"])
        time.sleep(0.05)
        with lock:
            state["now"] -= 1

    middleware.pb_token_validator.validate_token.side_effect = validate  # type: ignore[union-attr]
    await asyncio.gather(*(middleware._extract_user_from_jwt(_request(f"a.b.{i}")) for i in range(40)))
    assert 1 <= state["peak"] <= 8


def _validator() -> JWTValidator:
    with patch("bunking.jwt_auth.httpx.get") as get:
        get.return_value = MagicMock(json=lambda: {"jwks_uri": "https://test.example.com/jwks"})
        return JWTValidator("https://test.example.com", audience="client")


def test_failing_jwks_fetch_is_not_retried_on_every_token() -> None:
    validator = _validator()
    with patch("bunking.jwt_auth.httpx.get", side_effect=httpx.ConnectError("down")) as get:
        for _ in range(3):
            with pytest.raises(Exception):
                validator._fetch_jwks()
    assert get.call_count == 1
