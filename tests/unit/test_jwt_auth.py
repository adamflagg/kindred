"""Tests for jwt_auth module - JWT validation with PyJWT.

These tests verify the JWTValidator class correctly validates OIDC tokens
using the PyJWT library. Written as TDD before migration from python-jose.
"""

import base64
import json
import time
from typing import Any
from unittest.mock import MagicMock, patch

import httpx
import pytest

from bunking.jwt_auth import (
    JWTValidator,
    PocketBaseTokenValidator,
    TokenCheckUnavailableError,
    _decode_jwt_claims_unsafe,
    extract_bearer_token,
)

# =============================================================================
# Test Fixtures and Helpers
# =============================================================================


def create_mock_token(
    payload: dict[str, Any],
    header: dict[str, Any] | None = None,
) -> str:
    """Create a mock JWT token (unsigned, for testing parsing only)."""
    if header is None:
        header = {"alg": "RS256", "typ": "JWT", "kid": "test-key-id"}

    def encode_part(data: dict[str, Any]) -> str:
        json_bytes = json.dumps(data).encode()
        return base64.urlsafe_b64encode(json_bytes).rstrip(b"=").decode()

    header_b64 = encode_part(header)
    payload_b64 = encode_part(payload)
    # Fake signature
    signature = base64.urlsafe_b64encode(b"fake-signature").rstrip(b"=").decode()

    return f"{header_b64}.{payload_b64}.{signature}"


@pytest.fixture
def mock_jwks() -> dict[str, Any]:
    """Mock JWKS response with RSA public key."""
    return {
        "keys": [
            {
                "kty": "RSA",
                "kid": "test-key-id",
                "use": "sig",
                "alg": "RS256",
                "n": "0vx7agoebGcQSuuPiLJXZptN9nndrQmbXEps2aiAFbWhM78LhWx4cbbfAAtVT86zwu1RK7aPFFxuhDR1L6tSoc_BJECPebWKRXjBZCiFV4n3oknjhMstn64tZ_2W-5JsGY4Hc5n9yBXArwl93lqt7_RN5w6Cf0h4QyQ5v-65YGjQR0_FDW2QvzqY368QQMicAtaSqzs8KJZgnYb9c7d0zgdAZHzu6qMQvRL5hajrn1n91CbOpbISD08qNLyrdkt-bFTWhAI4vMQFh6WeZu0fM4lFd2NcRwr3XPksINHaQ-G_xBniIqbw0Ls1jF44-csFCur-kEgU8awapJzKnqDKgw",
                "e": "AQAB",
            }
        ]
    }


@pytest.fixture
def mock_oidc_discovery() -> dict[str, Any]:
    """Mock OIDC discovery document."""
    return {
        "issuer": "https://auth.example.com",
        "jwks_uri": "https://auth.example.com/.well-known/jwks.json",
        "authorization_endpoint": "https://auth.example.com/authorize",
        "token_endpoint": "https://auth.example.com/token",
    }


# =============================================================================
# Tests for _decode_jwt_claims_unsafe
# =============================================================================


class TestDecodeJWTClaimsUnsafe:
    """Tests for _decode_jwt_claims_unsafe helper function."""

    def test_decode_valid_token(self) -> None:
        """Test decoding a valid JWT token without verification."""
        payload = {"sub": "user-123", "email": "user@example.com", "exp": 9999999999}
        token = create_mock_token(payload)

        result = _decode_jwt_claims_unsafe(token)

        assert result["sub"] == "user-123"
        assert result["email"] == "user@example.com"

    def test_decode_invalid_token_format(self) -> None:
        """Test decoding invalid token format returns empty dict."""
        result = _decode_jwt_claims_unsafe("not-a-jwt-token")
        assert result == {}

    def test_decode_token_with_two_parts(self) -> None:
        """Test decoding token with wrong number of parts."""
        result = _decode_jwt_claims_unsafe("header.payload")
        assert result == {}

    def test_decode_token_with_invalid_base64(self) -> None:
        """Test decoding token with invalid base64 payload."""
        result = _decode_jwt_claims_unsafe("header.!!!invalid-base64!!!.signature")
        assert result == {}


# =============================================================================
# Tests for extract_bearer_token
# =============================================================================


class TestExtractBearerToken:
    """Tests for extract_bearer_token helper function."""

    def test_extract_valid_bearer_token(self) -> None:
        """Test extracting a valid bearer token."""
        result = extract_bearer_token("Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature")
        assert result == "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature"

    def test_extract_bearer_token_lowercase(self) -> None:
        """Test extracting bearer token with lowercase 'bearer'."""
        result = extract_bearer_token("bearer some-token")
        assert result == "some-token"

    def test_extract_bearer_token_none_header(self) -> None:
        """Test extracting from None header."""
        result = extract_bearer_token(None)
        assert result is None

    def test_extract_bearer_token_empty_header(self) -> None:
        """Test extracting from empty header."""
        result = extract_bearer_token("")
        assert result is None

    def test_extract_bearer_token_wrong_scheme(self) -> None:
        """Test extracting with wrong auth scheme."""
        result = extract_bearer_token("Basic dXNlcjpwYXNz")
        assert result is None

    def test_extract_bearer_token_no_token(self) -> None:
        """Test extracting with scheme but no token."""
        result = extract_bearer_token("Bearer")
        assert result is None

    def test_extract_bearer_token_too_many_parts(self) -> None:
        """Test extracting with too many parts."""
        result = extract_bearer_token("Bearer token extra")
        assert result is None


# =============================================================================
# Tests for JWTValidator
# =============================================================================


class TestJWTValidatorInit:
    """Tests for JWTValidator initialization."""

    def test_init_discovers_jwks_uri(self, mock_oidc_discovery: dict[str, Any]) -> None:
        """Test that initialization discovers JWKS URI from OIDC config."""
        with patch("httpx.get") as mock_get:
            mock_response = MagicMock()
            mock_response.json.return_value = mock_oidc_discovery
            mock_response.raise_for_status = MagicMock()
            mock_get.return_value = mock_response

            validator = JWTValidator("https://auth.example.com")

            assert validator.jwks_uri == "https://auth.example.com/.well-known/jwks.json"
            assert validator.issuer == "https://auth.example.com"

    def test_init_strips_trailing_slash(self, mock_oidc_discovery: dict[str, Any]) -> None:
        """Test that issuer trailing slash is stripped."""
        with patch("httpx.get") as mock_get:
            mock_response = MagicMock()
            mock_response.json.return_value = mock_oidc_discovery
            mock_response.raise_for_status = MagicMock()
            mock_get.return_value = mock_response

            validator = JWTValidator("https://auth.example.com/")

            assert validator.issuer == "https://auth.example.com"

    def test_init_fallback_jwks_uri_on_discovery_failure(self) -> None:
        """Test fallback JWKS URI when discovery fails."""
        with patch("httpx.get") as mock_get:
            mock_get.side_effect = Exception("Network error")

            validator = JWTValidator("https://auth.example.com")

            # Should use fallback
            assert validator.jwks_uri == "https://auth.example.com/.well-known/jwks.json"


class TestJWTValidatorFetchJWKS:
    """Tests for JWTValidator._fetch_jwks method."""

    def test_fetch_jwks_success(self, mock_oidc_discovery: dict[str, Any], mock_jwks: dict[str, Any]) -> None:
        """Test successful JWKS fetch."""
        with patch("httpx.get") as mock_get:
            # First call for discovery, second for JWKS
            discovery_response = MagicMock()
            discovery_response.json.return_value = mock_oidc_discovery
            discovery_response.raise_for_status = MagicMock()

            jwks_response = MagicMock()
            jwks_response.json.return_value = mock_jwks
            jwks_response.raise_for_status = MagicMock()

            mock_get.side_effect = [discovery_response, jwks_response]

            validator = JWTValidator("https://auth.example.com")
            result = validator._fetch_jwks()

            assert "keys" in result
            assert len(result["keys"]) == 1
            assert result["keys"][0]["kid"] == "test-key-id"

    def test_fetch_jwks_caching(self, mock_oidc_discovery: dict[str, Any], mock_jwks: dict[str, Any]) -> None:
        """Test that JWKS is cached."""
        with patch("httpx.get") as mock_get:
            discovery_response = MagicMock()
            discovery_response.json.return_value = mock_oidc_discovery
            discovery_response.raise_for_status = MagicMock()

            jwks_response = MagicMock()
            jwks_response.json.return_value = mock_jwks
            jwks_response.raise_for_status = MagicMock()

            mock_get.side_effect = [discovery_response, jwks_response]

            validator = JWTValidator("https://auth.example.com")

            # First fetch
            result1 = validator._fetch_jwks()
            # Second fetch should use cache
            result2 = validator._fetch_jwks()

            assert result1 == result2
            # Only 2 calls: discovery + first JWKS fetch
            assert mock_get.call_count == 2

    def test_fetch_jwks_cache_expires(self, mock_oidc_discovery: dict[str, Any], mock_jwks: dict[str, Any]) -> None:
        """Test that JWKS cache expires after TTL."""
        with patch("httpx.get") as mock_get:
            discovery_response = MagicMock()
            discovery_response.json.return_value = mock_oidc_discovery
            discovery_response.raise_for_status = MagicMock()

            jwks_response = MagicMock()
            jwks_response.json.return_value = mock_jwks
            jwks_response.raise_for_status = MagicMock()

            mock_get.side_effect = [discovery_response, jwks_response, jwks_response]

            validator = JWTValidator("https://auth.example.com")
            validator.jwks_cache_ttl = 1  # 1 second TTL

            # First fetch
            validator._fetch_jwks()

            # Simulate cache expiry
            validator.jwks_cache_time = time.time() - 2

            # Second fetch should refetch
            validator._fetch_jwks()

            # Should have 3 calls: discovery + 2 JWKS fetches
            assert mock_get.call_count == 3


class TestJWTValidatorGetSigningKey:
    """Tests for JWTValidator._get_signing_key method."""

    def test_get_signing_key_success(self, mock_oidc_discovery: dict[str, Any], mock_jwks: dict[str, Any]) -> None:
        """Test successful signing key retrieval."""
        with patch("httpx.get") as mock_get:
            discovery_response = MagicMock()
            discovery_response.json.return_value = mock_oidc_discovery
            discovery_response.raise_for_status = MagicMock()

            jwks_response = MagicMock()
            jwks_response.json.return_value = mock_jwks
            jwks_response.raise_for_status = MagicMock()

            mock_get.side_effect = [discovery_response, jwks_response]

            validator = JWTValidator("https://auth.example.com")

            payload = {"sub": "user-123", "iss": "https://auth.example.com"}
            token = create_mock_token(payload, {"alg": "RS256", "typ": "JWT", "kid": "test-key-id"})

            key = validator._get_signing_key(token)

            # Key should be constructed (not None)
            assert key is not None

    def test_get_signing_key_missing_kid(self, mock_oidc_discovery: dict[str, Any], mock_jwks: dict[str, Any]) -> None:
        """Test signing key retrieval with missing kid in token."""
        with patch("httpx.get") as mock_get:
            discovery_response = MagicMock()
            discovery_response.json.return_value = mock_oidc_discovery
            discovery_response.raise_for_status = MagicMock()

            mock_get.return_value = discovery_response

            validator = JWTValidator("https://auth.example.com")

            payload = {"sub": "user-123"}
            # Token without kid in header
            token = create_mock_token(payload, {"alg": "RS256", "typ": "JWT"})

            key = validator._get_signing_key(token)

            assert key is None

    def test_get_signing_key_kid_not_in_jwks(
        self, mock_oidc_discovery: dict[str, Any], mock_jwks: dict[str, Any]
    ) -> None:
        """Test signing key retrieval with kid not found in JWKS."""
        with patch("httpx.get") as mock_get:
            discovery_response = MagicMock()
            discovery_response.json.return_value = mock_oidc_discovery
            discovery_response.raise_for_status = MagicMock()

            jwks_response = MagicMock()
            jwks_response.json.return_value = mock_jwks
            jwks_response.raise_for_status = MagicMock()

            mock_get.side_effect = [discovery_response, jwks_response]

            validator = JWTValidator("https://auth.example.com")

            payload = {"sub": "user-123"}
            # Token with different kid
            token = create_mock_token(payload, {"alg": "RS256", "typ": "JWT", "kid": "unknown-key-id"})

            key = validator._get_signing_key(token)

            assert key is None


class TestJWTValidatorValidateToken:
    """Tests for JWTValidator.validate_token method."""

    def test_validate_token_returns_none_without_signing_key(self, mock_oidc_discovery: dict[str, Any]) -> None:
        """Test that validation returns None when no signing key found."""
        with patch("httpx.get") as mock_get:
            discovery_response = MagicMock()
            discovery_response.json.return_value = mock_oidc_discovery
            discovery_response.raise_for_status = MagicMock()

            jwks_response = MagicMock()
            jwks_response.json.return_value = {"keys": []}  # Empty JWKS
            jwks_response.raise_for_status = MagicMock()

            mock_get.side_effect = [discovery_response, jwks_response]

            validator = JWTValidator("https://auth.example.com", audience="test-client")

            payload = {"sub": "user-123"}
            token = create_mock_token(payload)

            result = validator.validate_token(token)

            assert result is None

    def test_validate_token_expired(self, mock_oidc_discovery: dict[str, Any], mock_jwks: dict[str, Any]) -> None:
        """Test that expired tokens return None."""
        with patch("httpx.get") as mock_get:
            discovery_response = MagicMock()
            discovery_response.json.return_value = mock_oidc_discovery
            discovery_response.raise_for_status = MagicMock()

            jwks_response = MagicMock()
            jwks_response.json.return_value = mock_jwks
            jwks_response.raise_for_status = MagicMock()

            mock_get.side_effect = [discovery_response, jwks_response]

            validator = JWTValidator("https://auth.example.com", audience="test-client")

            # Create expired token - we'll mock the decode to raise ExpiredSignatureError
            payload = {"sub": "user-123", "exp": int(time.time()) - 3600}  # Expired 1 hour ago
            token = create_mock_token(payload)

            # Mock jwt.decode to simulate PyJWT behavior
            with patch("bunking.jwt_auth.jwt.decode") as mock_decode:
                # Import the correct exception class from PyJWT
                import jwt as pyjwt

                mock_decode.side_effect = pyjwt.ExpiredSignatureError("Token expired")

                result = validator.validate_token(token)

            assert result is None

    def test_validate_token_invalid_issuer(
        self, mock_oidc_discovery: dict[str, Any], mock_jwks: dict[str, Any]
    ) -> None:
        """Test that tokens with wrong issuer return None."""
        with patch("httpx.get") as mock_get:
            discovery_response = MagicMock()
            discovery_response.json.return_value = mock_oidc_discovery
            discovery_response.raise_for_status = MagicMock()

            jwks_response = MagicMock()
            jwks_response.json.return_value = mock_jwks
            jwks_response.raise_for_status = MagicMock()

            mock_get.side_effect = [discovery_response, jwks_response]

            validator = JWTValidator("https://auth.example.com", audience="test-client")

            payload = {"sub": "user-123", "iss": "https://wrong-issuer.com"}
            token = create_mock_token(payload)

            # Mock jwt.decode to simulate PyJWT behavior for invalid issuer
            with patch("bunking.jwt_auth.jwt.decode") as mock_decode:
                import jwt as pyjwt

                mock_decode.side_effect = pyjwt.InvalidIssuerError("Invalid issuer")

                result = validator.validate_token(token)

            assert result is None

    def test_validate_token_invalid_signature(
        self, mock_oidc_discovery: dict[str, Any], mock_jwks: dict[str, Any]
    ) -> None:
        """Test that tokens with invalid signature return None."""
        with patch("httpx.get") as mock_get:
            discovery_response = MagicMock()
            discovery_response.json.return_value = mock_oidc_discovery
            discovery_response.raise_for_status = MagicMock()

            jwks_response = MagicMock()
            jwks_response.json.return_value = mock_jwks
            jwks_response.raise_for_status = MagicMock()

            mock_get.side_effect = [discovery_response, jwks_response]

            validator = JWTValidator("https://auth.example.com", audience="test-client")

            payload = {"sub": "user-123"}
            token = create_mock_token(payload)

            # Mock jwt.decode to simulate PyJWT behavior for invalid signature
            with patch("bunking.jwt_auth.jwt.decode") as mock_decode:
                import jwt as pyjwt

                mock_decode.side_effect = pyjwt.InvalidSignatureError("Invalid signature")

                result = validator.validate_token(token)

            assert result is None

    def test_validate_token_success(self, mock_oidc_discovery: dict[str, Any], mock_jwks: dict[str, Any]) -> None:
        """Test successful token validation."""
        with patch("httpx.get") as mock_get:
            discovery_response = MagicMock()
            discovery_response.json.return_value = mock_oidc_discovery
            discovery_response.raise_for_status = MagicMock()

            jwks_response = MagicMock()
            jwks_response.json.return_value = mock_jwks
            jwks_response.raise_for_status = MagicMock()

            mock_get.side_effect = [discovery_response, jwks_response]

            validator = JWTValidator("https://auth.example.com", audience="test-client")

            expected_claims = {
                "sub": "user-123",
                "email": "user@example.com",
                "iss": "https://auth.example.com",
                "exp": int(time.time()) + 3600,
            }

            token = create_mock_token(expected_claims)

            # Mock successful decode
            with patch("bunking.jwt_auth.jwt.decode") as mock_decode:
                mock_decode.return_value = expected_claims

                result = validator.validate_token(token)

            assert result is not None
            assert result["sub"] == "user-123"
            assert result["email"] == "user@example.com"

    def test_validate_token_checks_required_scopes(
        self, mock_oidc_discovery: dict[str, Any], mock_jwks: dict[str, Any]
    ) -> None:
        """Test that required scopes are checked."""
        with patch("httpx.get") as mock_get:
            discovery_response = MagicMock()
            discovery_response.json.return_value = mock_oidc_discovery
            discovery_response.raise_for_status = MagicMock()

            jwks_response = MagicMock()
            jwks_response.json.return_value = mock_jwks
            jwks_response.raise_for_status = MagicMock()

            mock_get.side_effect = [discovery_response, jwks_response]

            validator = JWTValidator("https://auth.example.com", audience="test-client")

            claims = {
                "sub": "user-123",
                "scope": "openid profile",  # Missing 'admin' scope
            }

            token = create_mock_token(claims)

            with patch("bunking.jwt_auth.jwt.decode") as mock_decode:
                mock_decode.return_value = claims

                result = validator.validate_token(token, required_scopes=["admin"])

            assert result is None  # Missing required scope

    def test_validate_token_passes_with_required_scopes(
        self, mock_oidc_discovery: dict[str, Any], mock_jwks: dict[str, Any]
    ) -> None:
        """Test that tokens with required scopes pass."""
        with patch("httpx.get") as mock_get:
            discovery_response = MagicMock()
            discovery_response.json.return_value = mock_oidc_discovery
            discovery_response.raise_for_status = MagicMock()

            jwks_response = MagicMock()
            jwks_response.json.return_value = mock_jwks
            jwks_response.raise_for_status = MagicMock()

            mock_get.side_effect = [discovery_response, jwks_response]

            validator = JWTValidator("https://auth.example.com", audience="test-client")

            claims = {
                "sub": "user-123",
                "scope": "openid profile admin",  # Has 'admin' scope
            }

            token = create_mock_token(claims)

            with patch("bunking.jwt_auth.jwt.decode") as mock_decode:
                mock_decode.return_value = claims

                result = validator.validate_token(token, required_scopes=["admin"])

            assert result is not None
            assert result["sub"] == "user-123"


# =============================================================================
# Tests for PocketBaseTokenValidator
# =============================================================================


class TestJWTValidatorLogLevels:
    """Tests for appropriate log levels in JWT validation."""

    def test_missing_kid_logs_at_debug_level(self, mock_oidc_discovery: dict[str, Any]) -> None:
        """Test that missing kid in token header logs at DEBUG, not WARNING."""
        with patch("httpx.get") as mock_get:
            discovery_response = MagicMock()
            discovery_response.json.return_value = mock_oidc_discovery
            discovery_response.raise_for_status = MagicMock()

            mock_get.return_value = discovery_response

            validator = JWTValidator("https://auth.example.com", audience="test-client")

            payload = {"sub": "user-123"}
            # Token without kid in header
            token = create_mock_token(payload, {"alg": "RS256", "typ": "JWT"})

            with patch("bunking.jwt_auth.logger") as mock_logger:
                validator._get_signing_key(token)

                # Should log at DEBUG, not WARNING
                mock_logger.debug.assert_any_call("No kid in token header")
                # Ensure WARNING was NOT called with this message
                for call in mock_logger.warning.call_args_list:
                    assert "No kid in token header" not in str(call)

    def test_no_signing_key_logs_at_debug_level(
        self, mock_oidc_discovery: dict[str, Any], mock_jwks: dict[str, Any]
    ) -> None:
        """Test that 'No signing key found' logs at DEBUG, not ERROR."""
        with patch("httpx.get") as mock_get:
            discovery_response = MagicMock()
            discovery_response.json.return_value = mock_oidc_discovery
            discovery_response.raise_for_status = MagicMock()

            jwks_response = MagicMock()
            jwks_response.json.return_value = {"keys": []}  # Empty JWKS
            jwks_response.raise_for_status = MagicMock()

            mock_get.side_effect = [discovery_response, jwks_response]

            validator = JWTValidator("https://auth.example.com", audience="test-client")

            payload = {"sub": "user-123"}
            token = create_mock_token(payload)

            with patch("bunking.jwt_auth.logger") as mock_logger:
                validator.validate_token(token)

                # Should log at DEBUG, not ERROR
                mock_logger.debug.assert_any_call("No signing key found")
                # Ensure ERROR was NOT called with this message
                for call in mock_logger.error.call_args_list:
                    assert "No signing key found" not in str(call)


class TestJWTAlgorithmRestriction:
    """Tests for JWT algorithm restriction (security hardening).

    The JWTValidator should only accept RS256 tokens, not HS256.
    Accepting HS256 alongside RS256 opens an algorithm confusion attack
    where an attacker could sign a token with the RSA public key as an
    HMAC secret.
    """

    def test_validate_token_only_accepts_rs256(
        self, mock_oidc_discovery: dict[str, Any], mock_jwks: dict[str, Any]
    ) -> None:
        """Test that jwt.decode is called with only RS256, not HS256."""
        with patch("httpx.get") as mock_get:
            discovery_response = MagicMock()
            discovery_response.json.return_value = mock_oidc_discovery
            discovery_response.raise_for_status = MagicMock()

            jwks_response = MagicMock()
            jwks_response.json.return_value = mock_jwks
            jwks_response.raise_for_status = MagicMock()

            mock_get.side_effect = [discovery_response, jwks_response]

            validator = JWTValidator("https://auth.example.com", audience="test-client")

            payload = {"sub": "user-123", "iss": "https://auth.example.com"}
            token = create_mock_token(payload)

            with patch("bunking.jwt_auth.jwt.decode") as mock_decode:
                mock_decode.return_value = payload
                validator.validate_token(token)

                # Verify algorithms parameter only includes RS256
                call_kwargs = mock_decode.call_args
                algorithms = call_kwargs.kwargs.get("algorithms") or call_kwargs[1].get("algorithms")
                assert algorithms == ["RS256"], f"Expected only RS256, got {algorithms}"
                assert "HS256" not in algorithms


class TestJWTAudienceVerification:
    """Tests for JWT audience verification (security hardening).

    The JWTValidator should verify the audience claim to prevent
    cross-app token reuse from the same OIDC provider.
    """

    def test_validate_token_verifies_audience(
        self, mock_oidc_discovery: dict[str, Any], mock_jwks: dict[str, Any]
    ) -> None:
        """Test that jwt.decode is called with verify_aud=True."""
        with patch("httpx.get") as mock_get:
            discovery_response = MagicMock()
            discovery_response.json.return_value = mock_oidc_discovery
            discovery_response.raise_for_status = MagicMock()

            jwks_response = MagicMock()
            jwks_response.json.return_value = mock_jwks
            jwks_response.raise_for_status = MagicMock()

            mock_get.side_effect = [discovery_response, jwks_response]

            validator = JWTValidator("https://auth.example.com", audience="my-client-id")

            payload = {
                "sub": "user-123",
                "iss": "https://auth.example.com",
                "aud": "my-client-id",
            }
            token = create_mock_token(payload)

            with patch("bunking.jwt_auth.jwt.decode") as mock_decode:
                mock_decode.return_value = payload
                validator.validate_token(token)

                # Verify audience verification is enabled
                call_kwargs = mock_decode.call_args
                options = call_kwargs.kwargs.get("options") or call_kwargs[1].get("options")
                assert options["verify_aud"] is True

                # Verify audience is passed
                audience = call_kwargs.kwargs.get("audience") or call_kwargs[1].get("audience")
                assert audience == "my-client-id"

    def test_validate_token_refuses_every_token_when_no_audience_configured(
        self, mock_oidc_discovery: dict[str, Any], mock_jwks: dict[str, Any]
    ) -> None:
        """With no audience to check, a token minted for any client would pass, so none does."""
        with patch("httpx.get") as mock_get:
            discovery_response = MagicMock()
            discovery_response.json.return_value = mock_oidc_discovery
            discovery_response.raise_for_status = MagicMock()

            jwks_response = MagicMock()
            jwks_response.json.return_value = mock_jwks
            jwks_response.raise_for_status = MagicMock()

            mock_get.side_effect = [discovery_response, jwks_response]

            # No audience configured
            validator = JWTValidator("https://auth.example.com")

            payload = {"sub": "user-123", "iss": "https://auth.example.com", "aud": "another-client"}
            token = create_mock_token(payload)

            with patch("bunking.jwt_auth.jwt.decode") as mock_decode:
                mock_decode.return_value = payload
                assert validator.validate_token(token) is None
                mock_decode.assert_not_called()


class TestPocketBaseTokenValidator:
    """Tests for PocketBaseTokenValidator class."""

    def test_init(self) -> None:
        """Test validator initialization."""
        validator = PocketBaseTokenValidator("http://localhost:8090")
        assert validator.pocketbase_url == "http://localhost:8090"

    def test_init_strips_trailing_slash(self) -> None:
        """Test that trailing slash is stripped from URL."""
        validator = PocketBaseTokenValidator("http://localhost:8090/")
        assert validator.pocketbase_url == "http://localhost:8090"

    def test_validate_rejects_superuser_token(self) -> None:
        """Test that _superusers tokens are rejected."""
        validator = PocketBaseTokenValidator("http://localhost:8090")

        # Create a token with _superusers collection ID
        payload = {"sub": "admin", "collectionId": "_superusers"}
        token = create_mock_token(payload)

        result = validator.validate_token(token)

        assert result is None

    def test_validate_rejects_pbc_superuser_token(self) -> None:
        """Test that pbc_3142635823 (superuser collection) tokens are rejected."""
        validator = PocketBaseTokenValidator("http://localhost:8090")

        # Create a token with PocketBase's internal superuser collection ID
        payload = {"sub": "admin", "collectionId": "pbc_3142635823"}
        token = create_mock_token(payload)

        result = validator.validate_token(token)

        assert result is None

    def test_validate_success(self) -> None:
        """Test successful PocketBase token validation."""
        validator = PocketBaseTokenValidator("http://localhost:8090")

        payload = {"sub": "user-123", "collectionId": "users"}
        token = create_mock_token(payload)

        with patch("httpx.post") as mock_post:
            mock_response = MagicMock()
            mock_response.status_code = 200
            mock_response.json.return_value = {
                "record": {
                    "id": "user-123",
                    "email": "user@example.com",
                    "username": "testuser",
                    "name": "Test User",
                    "verified": True,
                }
            }
            mock_post.return_value = mock_response

            result = validator.validate_token(token)

        assert result is not None
        assert result["sub"] == "user-123"
        assert result["email"] == "user@example.com"
        assert result["preferred_username"] == "testuser"

    def test_validate_caches_result(self) -> None:
        """Test that validation results are cached."""
        validator = PocketBaseTokenValidator("http://localhost:8090")

        payload = {"sub": "user-123", "collectionId": "users"}
        token = create_mock_token(payload)

        with patch("httpx.post") as mock_post:
            mock_response = MagicMock()
            mock_response.status_code = 200
            mock_response.json.return_value = {
                "record": {
                    "id": "user-123",
                    "email": "user@example.com",
                    "username": "testuser",
                }
            }
            mock_post.return_value = mock_response

            # First call
            result1 = validator.validate_token(token)
            # Second call should use cache
            result2 = validator.validate_token(token)

        assert result1 == result2
        # Only one HTTP call should have been made
        assert mock_post.call_count == 1

    @pytest.mark.parametrize("status", [400, 401, 403, 404])
    def test_validate_returns_none_when_pocketbase_refuses_the_token(self, status: int) -> None:
        """PocketBase answered, and the answer is no: the token is invalid."""
        validator = PocketBaseTokenValidator("http://localhost:8090")
        token = create_mock_token({"sub": "user-123", "collectionId": "users"})

        with patch("httpx.post", return_value=httpx.Response(status)):
            assert validator.validate_token(token) is None

    @pytest.mark.parametrize("status", [429, 500, 502, 503, 504])
    def test_validate_raises_when_pocketbase_cannot_answer(self, status: int) -> None:
        """A failing or rate-limiting PocketBase said nothing about the token."""
        validator = PocketBaseTokenValidator("http://localhost:8090")
        token = create_mock_token({"sub": "user-123", "collectionId": "users"})

        with patch("httpx.post", return_value=httpx.Response(status)):
            with pytest.raises(TokenCheckUnavailableError):
                validator.validate_token(token)

    @pytest.mark.parametrize(
        "error",
        [
            httpx.ConnectTimeout("slow"),
            httpx.ReadTimeout("slow"),
            httpx.ConnectError("refused"),
            httpx.ReadError("reset"),
            httpx.RemoteProtocolError("closed mid-answer"),
        ],
        ids=lambda e: type(e).__name__,
    )
    def test_validate_raises_when_pocketbase_is_unreachable(self, error: httpx.HTTPError) -> None:
        """No answer is not a refusal."""
        validator = PocketBaseTokenValidator("http://localhost:8090")
        token = create_mock_token({"sub": "user-123", "collectionId": "users"})

        with patch("httpx.post", side_effect=error):
            with pytest.raises(TokenCheckUnavailableError):
                validator.validate_token(token)

    def test_validate_raises_when_a_200_cannot_be_read(self) -> None:
        """A 200 that is not JSON came from something other than a working PocketBase."""
        validator = PocketBaseTokenValidator("http://localhost:8090")
        token = create_mock_token({"sub": "user-123", "collectionId": "users"})

        with patch("httpx.post", return_value=httpx.Response(200, text="<html>starting</html>")):
            with pytest.raises(TokenCheckUnavailableError):
                validator.validate_token(token)

    def test_validate_returns_none_for_a_token_no_header_can_carry(self) -> None:
        """The token is what is broken here, so it is refused and PocketBase is never asked.

        Nothing listens on port 9: a token that did reach the network would raise instead.
        """
        validator = PocketBaseTokenValidator("http://127.0.0.1:9")
        assert validator.validate_token("caf\u00e9.b.c") is None

    def test_validate_returns_none_when_the_token_breaks_the_request(self) -> None:
        """LocalProtocolError is a transport error, but it means our request was illegal, not that PocketBase is down."""
        validator = PocketBaseTokenValidator("http://localhost:8090")
        with patch("httpx.post", side_effect=httpx.LocalProtocolError("Illegal header value")):
            assert validator.validate_token("a\x00.b.c") is None

    def test_a_failed_check_is_not_remembered(self) -> None:
        """The next request asks again, so staff are back in as soon as PocketBase is."""
        validator = PocketBaseTokenValidator("http://localhost:8090")
        token = create_mock_token({"sub": "user-123", "collectionId": "users"})

        with patch("httpx.post", side_effect=httpx.ConnectError("refused")):
            with pytest.raises(TokenCheckUnavailableError):
                validator.validate_token(token)
        with patch("httpx.post", return_value=httpx.Response(200, json={"record": {"id": "user-123"}})):
            claims = validator.validate_token(token)

        assert claims is not None
        assert claims["sub"] == "user-123"
