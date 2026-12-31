"""POST /api/internal/session-names/carry -- the Go sessions sync, after it stored a season's sessions."""

from __future__ import annotations

from unittest.mock import AsyncMock, patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.routers import internal


def _client() -> TestClient:
    app = FastAPI()
    app.include_router(internal.router)
    return TestClient(app)


def test_the_route_carries_the_seasons_names_and_counts_them() -> None:
    with patch.object(internal, "SessionNamesService") as service:
        service.return_value.carry = AsyncMock(return_value=3)
        response = _client().post("/api/internal/session-names/carry?year=2028")
    assert (response.status_code, response.json()) == (200, {"carried": 3})
    service.return_value.carry.assert_awaited_once_with(2028)


def test_the_route_needs_a_season() -> None:
    assert _client().post("/api/internal/session-names/carry").status_code == 422
