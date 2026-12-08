"""Integration tests for GET /api/satisfaction.

Auth override pattern mirrors test_bunk_graph_satisfaction_fields.py:
- Build a minimal FastAPI app with just the satisfaction router.
- Override get_current_user with an admin user (is_admin=True passes the
  router's scenario check, which short-circuits on is_admin). The access tests
  at the bottom of this file swap in non-admin users via _client_as.
- Patch module-level deps (build_session_context, session_satisfaction) so
  no real PB or network calls occur.
"""

from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from bunking.auth_middleware import AuthUser, get_current_user
from bunking.satisfaction.api_shape import (
    BucketCount,
    CamperSatisfaction,
    SatisfactionFlags,
    SatisfactionResponse,
)
from bunking.satisfaction.bucket import RequestBucket


def _admin_user() -> AuthUser:
    return AuthUser(
        username="TestAdmin",
        email="test@example.com",
        display_name="Test Admin",
        groups=["admin"],
        is_admin=True,
    )


def _plain_user(permissions: set[str] | None = None) -> AuthUser:
    """A signed-in, non-admin user. Defaults to no permissions at all."""
    user = AuthUser(
        username="TestStaff",
        email="staff@example.com",
        display_name="Test Staff",
        groups=[],
        is_admin=False,
    )
    user.permissions = permissions or set()
    return user


def _empty_camper(cm_id: int) -> CamperSatisfaction:
    return CamperSatisfaction(
        person_cm_id=cm_id,
        per_request=[],
        counted_totals={
            RequestBucket.MATERIAL_PARENT: BucketCount(satisfied=0, total=0),
            RequestBucket.STAFF: BucketCount(satisfied=0, total=0),
        },
        immaterial=BucketCount(satisfied=0, total=0),
        flags=SatisfactionFlags(
            parent_min_one_violation=False,
            staff_unsatisfied_alert=False,
            has_any_counted_request=False,
        ),
    )


@pytest.fixture
def client() -> TestClient:
    from api.routers import satisfaction

    app = FastAPI()
    app.include_router(satisfaction.router)
    app.dependency_overrides[get_current_user] = _admin_user
    return TestClient(app)


@patch("api.routers.satisfaction.session_satisfaction")
@patch("api.routers.satisfaction.build_session_context", new_callable=AsyncMock)
def test_endpoint_widens_to_related_sessions(
    mock_build_ctx: AsyncMock,
    mock_session_sat: MagicMock,
    client: TestClient,
) -> None:
    """SessionContext.related_session_ids is forwarded to session_satisfaction."""
    ctx = MagicMock()
    ctx.related_session_ids = [999, 998]
    mock_build_ctx.return_value = ctx

    mock_session_sat.return_value = SatisfactionResponse(
        campers={1: _empty_camper(1)},
        session_cm_id=999,
        year=2026,
        scenario_id=None,
    )

    response = client.get("/api/satisfaction?session=999&year=2026")
    assert response.status_code == 200, response.text

    body = response.json()
    assert body["session_cm_id"] == 999
    assert "campers" in body

    # Verify session_satisfaction was called with the WIDENED id list
    mock_session_sat.assert_called_once()
    call_kwargs = mock_session_sat.call_args.kwargs
    assert call_kwargs["session_cm_ids"] == [999, 998]
    assert call_kwargs["year"] == 2026
    assert call_kwargs["scenario_id"] is None


@patch("api.routers.satisfaction.session_satisfaction")
@patch("api.routers.satisfaction.build_session_context", new_callable=AsyncMock)
def test_endpoint_passes_scenario_through(
    mock_build_ctx: AsyncMock,
    mock_session_sat: MagicMock,
    client: TestClient,
) -> None:
    """scenario query param is forwarded to session_satisfaction as scenario_id."""
    ctx = MagicMock()
    ctx.related_session_ids = [999]
    mock_build_ctx.return_value = ctx

    mock_session_sat.return_value = SatisfactionResponse(
        campers={},
        session_cm_id=999,
        year=2026,
        scenario_id="abc123def456789",
    )

    response = client.get("/api/satisfaction?session=999&year=2026&scenario=abc123def456789")
    assert response.status_code == 200, response.text

    mock_session_sat.assert_called_once()
    call_kwargs = mock_session_sat.call_args.kwargs
    assert call_kwargs["scenario_id"] == "abc123def456789"


@patch("api.routers.satisfaction.session_satisfaction")
@patch("api.routers.satisfaction.build_session_context", new_callable=AsyncMock)
def test_endpoint_no_scenario_passes_none(
    mock_build_ctx: AsyncMock,
    mock_session_sat: MagicMock,
    client: TestClient,
) -> None:
    """Omitting scenario query param results in scenario_id=None."""
    ctx = MagicMock()
    ctx.related_session_ids = [42]
    mock_build_ctx.return_value = ctx

    mock_session_sat.return_value = SatisfactionResponse(
        campers={},
        session_cm_id=42,
        year=2025,
        scenario_id=None,
    )

    response = client.get("/api/satisfaction?session=42&year=2025")
    assert response.status_code == 200, response.text

    mock_session_sat.assert_called_once()
    call_kwargs = mock_session_sat.call_args.kwargs
    assert call_kwargs["scenario_id"] is None


# ---------------------------------------------------------------------------
# Input validation tests (Task 19)
# ---------------------------------------------------------------------------


def test_session_zero_rejected(client: TestClient) -> None:
    r = client.get("/api/satisfaction?session=0&year=2026")
    assert r.status_code == 422


def test_session_negative_rejected(client: TestClient) -> None:
    r = client.get("/api/satisfaction?session=-5&year=2026")
    assert r.status_code == 422


def test_year_below_range_rejected(client: TestClient) -> None:
    r = client.get("/api/satisfaction?session=5&year=1900")
    assert r.status_code == 422


def test_scenario_id_format_rejected(client: TestClient) -> None:
    r = client.get("/api/satisfaction?session=5&year=2026&scenario=not-real")
    assert r.status_code == 422


@patch("api.routers.satisfaction.session_satisfaction")
@patch("api.routers.satisfaction.build_session_context", new_callable=AsyncMock)
def test_scenario_id_valid_format_accepted(
    mock_build_ctx: AsyncMock,
    mock_session_sat: MagicMock,
    client: TestClient,
) -> None:
    """A real-shaped 15-char alphanumeric scenario id should pass validation."""
    ctx = MagicMock()
    ctx.related_session_ids = [5]
    mock_build_ctx.return_value = ctx
    mock_session_sat.return_value = SatisfactionResponse(
        campers={},
        session_cm_id=5,
        year=2026,
        scenario_id="abc123def456789",
    )

    r = client.get("/api/satisfaction?session=5&year=2026&scenario=abc123def456789")
    assert r.status_code != 422


# ---------------------------------------------------------------------------
# Access: real placements are readable by any signed-in user; scenario (draft)
# reads stay behind bunking.manage. Mirrors the social-graph endpoint.
# ---------------------------------------------------------------------------


def _client_as(user: AuthUser) -> TestClient:
    from api.routers import satisfaction

    app = FastAPI()
    app.include_router(satisfaction.router)
    app.dependency_overrides[get_current_user] = lambda: user
    return TestClient(app)


def _stub_satisfaction(mock_build_ctx: AsyncMock, mock_session_sat: MagicMock, scenario_id: str | None) -> None:
    ctx = MagicMock()
    ctx.related_session_ids = [999]
    mock_build_ctx.return_value = ctx
    mock_session_sat.return_value = SatisfactionResponse(
        campers={}, session_cm_id=999, year=2026, scenario_id=scenario_id
    )


@patch("api.routers.satisfaction.session_satisfaction")
@patch("api.routers.satisfaction.build_session_context", new_callable=AsyncMock)
def test_real_placements_readable_without_bunking_manage(
    mock_build_ctx: AsyncMock,
    mock_session_sat: MagicMock,
) -> None:
    """A signed-in user with no permissions can read production satisfaction."""
    _stub_satisfaction(mock_build_ctx, mock_session_sat, None)

    r = _client_as(_plain_user()).get("/api/satisfaction?session=999&year=2026")

    assert r.status_code == 200, r.text
    mock_session_sat.assert_called_once()
    assert mock_session_sat.call_args.kwargs["scenario_id"] is None


@patch("api.routers.satisfaction.session_satisfaction")
@patch("api.routers.satisfaction.build_session_context", new_callable=AsyncMock)
def test_scenario_read_refused_without_bunking_manage(
    mock_build_ctx: AsyncMock,
    mock_session_sat: MagicMock,
) -> None:
    """Draft placements stay behind bunking.manage: 403, and nothing is computed."""
    _stub_satisfaction(mock_build_ctx, mock_session_sat, "abc123def456789")

    r = _client_as(_plain_user({"camperships.view"})).get(
        "/api/satisfaction?session=999&year=2026&scenario=abc123def456789"
    )

    assert r.status_code == 403
    assert "bunking.manage" in r.json()["detail"]
    mock_session_sat.assert_not_called()
    mock_build_ctx.assert_not_called()


@patch("api.routers.satisfaction.session_satisfaction")
@patch("api.routers.satisfaction.build_session_context", new_callable=AsyncMock)
def test_scenario_read_allowed_with_bunking_manage(
    mock_build_ctx: AsyncMock,
    mock_session_sat: MagicMock,
) -> None:
    _stub_satisfaction(mock_build_ctx, mock_session_sat, "abc123def456789")

    r = _client_as(_plain_user({"bunking.manage"})).get(
        "/api/satisfaction?session=999&year=2026&scenario=abc123def456789"
    )

    assert r.status_code == 200, r.text
    assert mock_session_sat.call_args.kwargs["scenario_id"] == "abc123def456789"


@patch("api.routers.satisfaction.session_satisfaction")
@patch("api.routers.satisfaction.build_session_context", new_callable=AsyncMock)
def test_scenario_read_allowed_for_admin(
    mock_build_ctx: AsyncMock,
    mock_session_sat: MagicMock,
    client: TestClient,
) -> None:
    _stub_satisfaction(mock_build_ctx, mock_session_sat, "abc123def456789")

    r = client.get("/api/satisfaction?session=999&year=2026&scenario=abc123def456789")

    assert r.status_code == 200, r.text
