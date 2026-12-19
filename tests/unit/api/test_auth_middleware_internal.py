"""Tests for the internal endpoints' auth contract.

The /api/internal/ path prefix is used for service-to-service calls between
PocketBase (Go) and FastAPI. These endpoints take no user (the caller has none); a
shared secret guards them instead. External access is also blocked by Caddy.
"""

from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from bunking.auth_middleware import AuthMiddleware
from tests.unit.api.conftest import TEST_INTERNAL_SECRET

INTERNAL_HEADERS_LOWER = {"x-kindred-internal-secret": TEST_INTERNAL_SECRET}


@pytest.fixture
def production_middleware():
    """Create a production mode middleware for testing auth enforcement."""
    app = MagicMock()
    with patch("bunking.auth_middleware._is_docker_environment", return_value=False):
        with patch.dict("os.environ", {"OIDC_ISSUER": "https://test.example.com"}):
            with patch("bunking.auth_middleware.JWTValidator"):
                with patch("bunking.auth_middleware.PocketBaseTokenValidator"):
                    middleware = AuthMiddleware(app, "production", "admin")
    return middleware


class TestInternalEndpointSecret:
    """Tests for the shared secret on /api/internal/ (the contract; the full matrix is in test_internal_secret.py)."""

    @pytest.mark.asyncio
    async def test_internal_path_without_secret_is_refused(self, production_middleware):
        """Requests to /api/internal/* with no secret header never reach the handler."""
        request = MagicMock()
        request.url.path = "/api/internal/normalize-geographic"
        request.method = "POST"
        request.headers = {}

        call_next = AsyncMock(return_value=MagicMock())

        response = await production_middleware.dispatch(request, call_next)

        assert response.status_code == 401
        call_next.assert_not_called()

    @pytest.mark.asyncio
    async def test_internal_subpath_with_secret_passes_without_a_user(self, production_middleware):
        """Nested /api/internal/ subpaths pass on the secret alone: the caller has no user context."""
        request = MagicMock()
        request.url.path = "/api/internal/process-requests/run"
        request.method = "POST"
        request.headers = INTERNAL_HEADERS_LOWER

        call_next = AsyncMock(return_value=MagicMock())

        await production_middleware.dispatch(request, call_next)

        call_next.assert_called_once_with(request)

    @pytest.mark.asyncio
    async def test_non_internal_path_requires_auth(self, production_middleware):
        """Requests to non-internal paths must still enforce authentication."""
        request = MagicMock()
        request.url.path = "/api/scenarios"
        request.method = "GET"
        request.headers = {}  # No Authorization header

        call_next = AsyncMock(return_value=MagicMock())

        # Mock JWT extraction to return None (no valid token)
        production_middleware._extract_user_from_jwt = AsyncMock(return_value=None)

        response = await production_middleware.dispatch(request, call_next)

        # Without auth, should return 401, not pass to call_next
        assert response.status_code == 401

    @pytest.mark.asyncio
    async def test_internal_prefix_not_confused_with_similar_paths(self, production_middleware):
        """Paths that start with /api/internal but lack the trailing slash are not guarded by the secret."""
        # /api/internalize or similar should NOT get the bypass
        request = MagicMock()
        request.url.path = "/api/internalize"
        request.method = "GET"
        request.headers = {}  # No Authorization header

        call_next = AsyncMock(return_value=MagicMock())
        production_middleware._extract_user_from_jwt = AsyncMock(return_value=None)

        response = await production_middleware.dispatch(request, call_next)

        # This path should NOT bypass auth — must return 401
        assert response.status_code == 401
