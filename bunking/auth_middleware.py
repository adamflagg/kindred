"""
Authentication middleware v2 - supports both JWT validation and legacy modes.
"""

import asyncio
import hmac
import json
import os
import time
from pathlib import Path
from typing import Any
from urllib.parse import quote, urlparse

import aiohttp
import httpx
from fastapi import HTTPException, Request
from starlette.middleware.base import BaseHTTPMiddleware, RequestResponseEndpoint
from starlette.responses import JSONResponse, Response

from api.settings import _allow_auth_bypass, get_settings
from api.utils.pb_filters import pb_escape
from bunking.logging_config import get_logger

from .jwt_auth import JWTValidator, PocketBaseTokenValidator, TokenCheckUnavailableError, extract_bearer_token
from .rbac.view_as import VIEW_AS_HEADER, decide_view_as

logger = get_logger(__name__)

INTERNAL_SECRET_HEADER = "x-kindred-internal-secret"  # noqa: S105 -- a header name, not a secret
# A shorter value is a placeholder, not a secret: the routes stay closed (503) until a real one is set.
INTERNAL_SECRET_MIN_LENGTH = 32
_internal_secret_unset_logged = False


def configured_internal_secret() -> str:
    """The shared secret for /api/internal/*, or "" when unset or too short to be one."""
    value = get_settings().internal_api_secret.get_secret_value()
    return value if len(value) >= INTERNAL_SECRET_MIN_LENGTH else ""


# How long the admin token for the permissions lookup is trusted. A token dies
# early when its superuser's tokenKey changes. Our PocketBase then answers 401
# (pocketbase/rbac/dead_token.go), which is retried below. One without that check
# answers it as a guest: the users lookup comes back 200 with no items, so the
# staff member silently gets no permissions and nothing errors. That case can
# only be bounded by not trusting the token for long.
#
# Once this expires the token is renewed with `auth-refresh`, which PocketBase
# refuses for a dead token exactly as it refuses a record read, so the bound
# holds; a refused or failed refresh falls back to a password sign-in. The
# refresh is the cheap half (kindred#3197): a sign-in is a bcrypt check, and on
# the bench the first page load after a quiet minute sent 4-6 of them at once,
# up to 85% of a warm board's PocketBase time. `_get_pb_admin_token` also lets
# only one renewal run at a time.
_PB_ADMIN_TOKEN_TTL_SECONDS = 60


def _is_docker_environment() -> bool:
    """Detect if running inside a Docker container."""
    # Check for .dockerenv file (most reliable)
    if Path("/.dockerenv").exists():
        return True
    # Check for explicit env var
    if os.getenv("DOCKER_CONTAINER") == "true":
        return True
    # Check cgroup (works on most Linux systems)
    try:
        with open("/proc/1/cgroup") as f:
            return "docker" in f.read()
    except FileNotFoundError, PermissionError:
        pass
    return False


class AuthUser:
    """Represents an authenticated user."""

    def __init__(
        self,
        username: str,
        email: str,
        display_name: str,
        groups: list[str],
        is_admin: bool,
        *,
        oidc_subject: str | None = None,
    ):
        self.username = username
        self.email = email
        self.display_name = display_name
        self.groups = groups
        self.is_admin = is_admin
        self.permissions: set[str] = set()
        # Set only for a user who came in through the OIDC JWT door: the token's sub, which
        # binds them to a users record through its oidc external-auth link. None means a
        # PocketBase token, whose email is the authenticated users record's own.
        self.oidc_subject = oidc_subject

    def to_dict(self) -> dict[str, Any]:
        """Convert user to dictionary for JSON serialization."""
        return {
            "username": self.username,
            "email": self.email,
            "display_name": self.display_name,
            "groups": self.groups,
            "is_admin": self.is_admin,
            "permissions": sorted(self.permissions),
        }


_MAX_CONCURRENT_TOKEN_CHECKS = 4


class AuthMiddleware(BaseHTTPMiddleware):
    """
    Middleware for handling authentication.

    Supports two modes:
    - bypass: Always authenticate as DevAdmin (development only)
    - production: Validate PocketBase auth tokens (what the SPA sends) and, only when
      OIDC_CLIENT_ID is set, OIDC JWTs whose audience is that client id

    In production, is_admin and permissions come only from the PocketBase users record bound
    to the authenticated principal, never from token claims. No record means no access.
    """

    def __init__(self, app: Any, auth_mode: str, admin_group: str):
        super().__init__(app)
        self.auth_mode = auth_mode.lower()
        # Kept for the factory signature only. Admin is never read from token groups: it comes
        # from the users record, whose is_admin PocketBase sets from its ADMIN_GROUP_NAME.
        self.admin_group = admin_group
        self._userinfo_cache: dict[str, dict[str, Any]] = {}
        self._pb_admin_token: str | None = None
        self._pb_admin_token_expires: float = 0.0
        # The renewal in flight, shared by every caller that finds the token
        # expired while it runs (see `_get_pb_admin_token`).
        self._pb_admin_token_renewal: asyncio.Task[str | None] | None = None
        # Counts the tokens stored, so a denied request can tell whether the
        # cached token was renewed after its denial (see `_populate_user_permissions`).
        self._pb_admin_token_generation = 0
        self._permissions_cache: dict[str, dict[str, Any]] = {}
        # Token checks make blocking network calls, so they run in worker threads. At most
        # this many at once: an anonymous stream of bearer strings must not fill the default
        # thread pool that the routers' own to_thread calls share.
        self._token_check_slots = asyncio.Semaphore(_MAX_CONCURRENT_TOKEN_CHECKS)

        # Validate auth mode
        if self.auth_mode not in ["bypass", "production"]:
            raise ValueError(f"Invalid AUTH_MODE: {auth_mode}. Must be bypass or production")

        # Security: Block bypass mode in Docker containers (production deployments)
        # Exception: Allow bypass when explicitly permitted (CI or local testing)
        if self.auth_mode == "bypass" and _is_docker_environment():
            if _allow_auth_bypass():
                logger.warning(
                    "AUTH_MODE=bypass allowed in Docker (auth bypass explicitly permitted). "
                    "This is safe for CI/local testing but should never occur in production."
                )
            else:
                raise ValueError(
                    "SECURITY ERROR: AUTH_MODE=bypass is not allowed in Docker containers. "
                    "Docker deployments must use AUTH_MODE=production."
                )

        logger.info(f"Authentication middleware initialized in {self.auth_mode} mode")

        # Initialize JWT validator for production mode
        self.jwt_validator = None
        self.pb_token_validator = None
        if self.auth_mode == "production":
            issuer = os.getenv("OIDC_ISSUER")
            if not issuer:
                raise ValueError("OIDC_ISSUER must be set in production mode")
            # The OIDC JWT door opens only with a client id to check the audience against.
            # The SPA never uses it (it sends PocketBase tokens), so leaving the id unset
            # costs nothing: FastAPI then accepts PocketBase tokens only.
            audience = os.getenv("OIDC_CLIENT_ID", "").strip()
            if audience:
                self.jwt_validator = JWTValidator(issuer, audience=audience)
            else:
                logger.info("OIDC_CLIENT_ID is not set: accepting PocketBase tokens only")

            # Initialize PocketBase token validator as fallback
            # This handles tokens issued by PocketBase (not OIDC directly)
            pocketbase_url = os.getenv("POCKETBASE_URL", "http://127.0.0.1:8090")

            # Security: Validate POCKETBASE_URL is on trusted network
            # Use urlparse to prevent prefix-spoofing (e.g. http://127.0.0.1.evil.com)
            # Allow: localhost, 127.0.0.1, and any dotless hostname (Docker service names
            # like "pocketbase" or "kindred-pocketbase" never contain dots, while public
            # hostnames like "evil.example.com" always do)
            parsed = urlparse(pocketbase_url)
            hostname = parsed.hostname or ""
            is_trusted = hostname in ("127.0.0.1", "localhost") or ("." not in hostname and hostname != "")
            if not is_trusted:
                raise ValueError(f"POCKETBASE_URL must be on trusted network, got: {pocketbase_url}")

            self.pb_token_validator = PocketBaseTokenValidator(pocketbase_url)
            logger.info(f"PocketBase token validator initialized for {pocketbase_url}")

    async def _get_pb_admin_token(self) -> str | None:
        """Get a cached PocketBase admin token, renewing it if expired.

        Single-flight (kindred#3197): the first caller to find the token
        expired starts ONE renewal, and every caller that arrives while it runs
        awaits that same renewal and gets its answer -- a token, or None when it
        failed. Without this, each request of a page load ran its own bcrypt
        sign-in. The renewal is shielded, so a caller whose request is cancelled
        does not cancel it for the others.
        """
        if self._pb_admin_token and self._pb_admin_token_expires > time.time():
            return self._pb_admin_token

        renewal = self._pb_admin_token_renewal
        # A renewal from another event loop (a finished pytest loop) can never
        # complete on this one, so it must not be awaited here.
        if renewal is None or renewal.done() or renewal.get_loop() is not asyncio.get_running_loop():
            renewal = asyncio.ensure_future(self._renew_pb_admin_token())
            self._pb_admin_token_renewal = renewal
        return await asyncio.shield(renewal)

    async def _renew_pb_admin_token(self) -> str | None:
        """Refresh the expired token, or sign in when there is none or the refresh fails."""
        pb_url = os.getenv("POCKETBASE_URL", "http://127.0.0.1:8090")
        admin_email = os.getenv("POCKETBASE_ADMIN_EMAIL", "admin@camp.local")
        admin_password = os.getenv("POCKETBASE_ADMIN_PASSWORD", "")

        if not admin_password:
            logger.error("POCKETBASE_ADMIN_PASSWORD is not set, so nobody's permissions can be read")
            return None

        token: str | None = None
        stale = self._pb_admin_token
        if stale:
            token = await self._refresh_pb_admin_token(pb_url, stale)
            if token is None:
                # Refused or failed: never refresh this token again.
                self._drop_pb_admin_token(stale)
        if token is None:
            token = await self._sign_in_pb_admin(pb_url, admin_email, admin_password)
        if token:
            self._pb_admin_token = token
            self._pb_admin_token_expires = time.time() + _PB_ADMIN_TOKEN_TTL_SECONDS
            self._pb_admin_token_generation += 1
        return token

    async def _refresh_pb_admin_token(self, pb_url: str, token: str) -> str | None:
        """A fresh token for `token` from `auth-refresh`, or None if PocketBase refused it or the call failed."""
        try:
            async with httpx.AsyncClient(timeout=5.0) as client:
                response = await client.post(
                    f"{pb_url}/api/collections/_superusers/auth-refresh",
                    headers={"Authorization": token},
                )
                if response.status_code == 200:
                    refreshed = response.json().get("token")
                    return str(refreshed) if refreshed else None
                logger.debug(f"PB admin token refresh refused: {response.status_code}; signing in")
                return None
        except Exception:
            logger.debug("PB admin token refresh failed; signing in", exc_info=True)
            return None

    async def _sign_in_pb_admin(self, pb_url: str, admin_email: str, admin_password: str) -> str | None:
        try:
            async with httpx.AsyncClient(timeout=5.0) as client:
                response = await client.post(
                    f"{pb_url}/api/collections/_superusers/auth-with-password",
                    json={"identity": admin_email, "password": admin_password},
                )
                if response.status_code == 200:
                    signed_in = response.json().get("token")
                    return str(signed_in) if signed_in else None
                else:
                    logger.warning(f"PB admin auth failed: {response.status_code}")
                    return None
        except Exception:
            logger.debug("Failed to authenticate with PocketBase for permission fetch", exc_info=True)
            return None

    def _expire_pb_admin_token(self, token: str) -> None:
        """Stop trusting `token` without forgetting it, if it is still the cached one:
        the next `_get_pb_admin_token` checks it with `auth-refresh`."""
        if token == self._pb_admin_token:
            self._pb_admin_token_expires = 0.0

    def _drop_pb_admin_token(self, token: str | None = None) -> None:
        """Forget the cached token. Given `token`, only if it is still the cached one:
        a request denied with an old token must not throw away the new token another
        request already got in its place, or each denial would sign in again."""
        if token is not None and token != self._pb_admin_token:
            return
        self._pb_admin_token = None
        self._pb_admin_token_expires = 0.0

    async def _populate_user_permissions(self, user: AuthUser) -> None:
        """Fetch cached_permissions and is_admin from the user's PocketBase users record.

        This record is the only source of access. A PocketBase-token user is found by the
        email of the record PocketBase authenticated. An OIDC-token user is found through the
        oidc external-auth link for the token's sub, never by the token's email claim, which
        is only an assertion. When no record is found, the user keeps what they were built
        with: no permissions and is_admin False.

        Raises TokenCheckUnavailableError when the record could not be read, which says nothing
        about what the user may do. Nothing of a failed lookup is cached.
        """
        try:
            # Check permissions cache first (expires after 60s). OIDC users get their own key
            # space, so an email-keyed entry from a PocketBase sign-in is never reused for a
            # token that merely names the same email.
            if user.oidc_subject is not None:
                cache_key = f"perms:oidc:{user.oidc_subject}"
            else:
                cache_key = f"perms:{user.email}"
            cached = self._permissions_cache.get(cache_key)
            if cached and cached.get("expires", 0) > time.time():
                user.permissions = set(cached.get("permissions", []))
                user.is_admin = bool(cached.get("is_admin", user.is_admin))
                if user.oidc_subject is not None and cached.get("email"):
                    user.email = cached["email"]
                return

            admin_token = await self._get_pb_admin_token()
            if not admin_token:
                raise TokenCheckUnavailableError("no superuser token to read permissions with")

            pb_url = os.getenv("POCKETBASE_URL", "http://127.0.0.1:8090")

            async with httpx.AsyncClient(timeout=5.0) as client:

                async def lookup(token: str) -> tuple[int, dict[str, Any] | None]:
                    """(status, users record or None). Status 200 with None means no record."""
                    headers = {"Authorization": token}
                    if user.oidc_subject is None:
                        response = await client.get(
                            f"{pb_url}/api/collections/users/records",
                            params={"filter": f'email = "{pb_escape(user.email)}"', "perPage": 1},
                            headers=headers,
                        )
                        if response.status_code != 200:
                            return response.status_code, None
                        items = response.json().get("items", [])
                        return 200, (items[0] if items else None)

                    link = await client.get(
                        f"{pb_url}/api/collections/_externalAuths/records",
                        params={
                            "filter": f'provider = "oidc" && providerId = "{pb_escape(user.oidc_subject)}"',
                            "perPage": 1,
                        },
                        headers=headers,
                    )
                    if link.status_code != 200:
                        return link.status_code, None
                    links = link.json().get("items", [])
                    record_ref = links[0].get("recordRef") if links else None
                    if not record_ref:
                        return 200, None
                    # Read through the users collection, so a link to any other collection
                    # (a superuser, say) finds nothing.
                    response = await client.get(
                        f"{pb_url}/api/collections/users/records/{quote(record_ref, safe='')}",
                        headers=headers,
                    )
                    if response.status_code == 404:
                        return 200, None
                    if response.status_code != 200:
                        return response.status_code, None
                    return 200, response.json()

                status, record = await lookup(admin_token)
                if status in (401, 403):
                    # The cached token died early (its superuser's tokenKey
                    # changed). Drop it, sign in again, and retry once.
                    logger.warning(f"PB user lookup returned {status}; re-authenticating once")
                    generation = self._pb_admin_token_generation
                    self._drop_pb_admin_token(admin_token)
                    admin_token = await self._get_pb_admin_token()
                    if admin_token and self._pb_admin_token_generation == generation:
                        # No token was stored since the denial: this one is another request's
                        # renewal from BEFORE it, and whatever killed ours (a tokenKey change)
                        # may have killed it too. Check it with auth-refresh before the retry.
                        self._expire_pb_admin_token(admin_token)
                        admin_token = await self._get_pb_admin_token()
                    if not admin_token:
                        raise TokenCheckUnavailableError("no superuser token to read permissions with")
                    status, record = await lookup(admin_token)
                if status != 200:
                    raise TokenCheckUnavailableError(f"PB user lookup answered {status}")
                if record:
                    cached_perms = record.get("cached_permissions") or []
                    if isinstance(cached_perms, list):
                        user.permissions = set(cached_perms)
                    # Sync is_admin from PB record (authoritative, set by Go OIDC hook)
                    user.is_admin = bool(record.get("is_admin"))
                    # Routers record user.email as the actor on writes. For an OIDC user
                    # that must be the bound record's email, not the token's email claim.
                    if user.oidc_subject is not None and record.get("email"):
                        user.email = record["email"]

                    # Cache the result for 60 seconds
                    self._permissions_cache[cache_key] = {
                        "permissions": list(user.permissions),
                        "is_admin": user.is_admin,
                        "email": user.email,
                        "expires": time.time() + 60,
                    }
        except TokenCheckUnavailableError:
            raise
        except Exception as e:
            raise TokenCheckUnavailableError(f"PB user lookup failed: {type(e).__name__}") from e

    async def _extract_user_from_jwt(self, request: Request) -> AuthUser | None:
        """Extract user information from JWT token.

        None means there is no valid token. Raises TokenCheckUnavailableError when PocketBase
        could not be asked, so dispatch can answer 503 instead of signing the person out.
        """
        authorization = request.headers.get("Authorization")
        logger.debug(f"Authorization header present: {'Yes' if authorization else 'No'}")

        token = extract_bearer_token(authorization)

        if not token:
            logger.debug("No bearer token found in Authorization header")
            return None

        logger.debug(f"Token found, length: {len(token)}")

        # Try OIDC validation first (only built when OIDC_CLIENT_ID is set)
        claims: dict[str, Any] | None = None
        oidc_subject: str | None = None
        if self.jwt_validator is not None:
            try:
                async with self._token_check_slots:
                    claims = await asyncio.to_thread(self.jwt_validator.validate_token, token)
                if claims:
                    oidc_subject = str(claims.get("sub") or "")
                    if not oidc_subject:
                        # No subject, nothing to bind to a users record.
                        logger.warning("OIDC token has no sub claim; refusing it")
                        return None
                    logger.debug("Token validated via OIDC")
            except Exception as e:
                logger.debug(f"OIDC JWT validation error: {type(e).__name__}: {e}")

        # If OIDC validation failed, try PocketBase token validation
        if not claims and self.pb_token_validator:
            logger.debug("OIDC validation failed, trying PocketBase token validation")
            try:
                async with self._token_check_slots:
                    claims = await asyncio.to_thread(self.pb_token_validator.validate_token, token)
                if claims:
                    # Security: Reject admin tokens (_superusers collection) in production
                    # These should only be used for PocketBase admin UI, not API access
                    pb_record = claims.get("_pb_record", {})
                    collection_name = pb_record.get("collectionName", "")
                    if collection_name == "_superusers":
                        logger.warning(
                            "SECURITY: Rejected _superusers token in production mode. "
                            "Admin tokens cannot be used for API authentication."
                        )
                        return None

                    logger.debug("Token validated via PocketBase")
            except TokenCheckUnavailableError:
                raise
            except Exception as e:
                logger.error(f"PocketBase token validation error: {type(e).__name__}: {e}")

        if not claims:
            logger.warning("All token validation methods failed")
            return None

        # Debug logging for claims before userinfo
        logger.debug(
            f"JWT claims before userinfo: {json.dumps({k: v for k, v in claims.items() if k != '_pb_record'}, indent=2)}"
        )

        # Fetch additional claims from userinfo if needed
        claims = await self._fetch_userinfo_if_needed(token, claims)

        # Debug logging for claims after userinfo
        logger.debug(f"Final claims after userinfo: {json.dumps(claims, indent=2)}")

        # Extract user info from claims
        username = claims.get("preferred_username") or claims.get("sub", "")
        email = claims.get("email", "")
        display_name = claims.get("name", username)

        # Extract groups - can be in different claim names
        groups = []
        for claim_name in ["groups", "cognito:groups", "custom:groups", "resource_access", "realm_access"]:
            if claim_name in claims:
                claim_value = claims[claim_name]
                logger.debug(f"Found {claim_name} claim: {claim_value}")
                if isinstance(claim_value, list):
                    groups.extend(claim_value)
                elif isinstance(claim_value, str):
                    groups.extend([g.strip() for g in claim_value.split(",") if g.strip()])
                elif isinstance(claim_value, dict):
                    # Handle nested groups (e.g., Keycloak's resource_access)
                    if "roles" in claim_value:
                        groups.extend(claim_value["roles"])

        # Check for Pocket ID roles claim
        if "https://pocketid.app/roles" in claims:
            pocket_roles = claims["https://pocketid.app/roles"]
            logger.debug(f"Found Pocket ID roles: {pocket_roles}")
            if isinstance(pocket_roles, list):
                groups.extend(pocket_roles)
            elif isinstance(pocket_roles, str):
                groups.extend([r.strip() for r in pocket_roles.split(",") if r.strip()])

        # Log groups found
        logger.debug(f"User {username} groups: {groups}")

        # Never admin from token claims: _populate_user_permissions sets is_admin from the
        # bound users record (which PocketBase maintains from ADMIN_GROUP_NAME at sign-in),
        # and a user with no record stays non-admin.
        return AuthUser(
            username=username,
            email=email,
            display_name=display_name,
            groups=groups,
            is_admin=False,
            oidc_subject=oidc_subject,
        )

    async def _fetch_userinfo_if_needed(self, token: str, claims: dict[str, Any]) -> dict[str, Any]:
        """Fetch additional claims from userinfo endpoint if essential claims are missing."""
        # Check if we need to fetch userinfo
        if claims.get("email") and claims.get("groups"):
            return claims  # All essential claims present

        # Skip userinfo fetch for PocketBase tokens (they don't work with OIDC userinfo)
        if "_pb_record" in claims:
            logger.debug("Skipping userinfo fetch for PocketBase token")
            return claims

        # Use sub claim as cache key
        cache_key = f"userinfo:{claims.get('sub', 'unknown')}"

        # Check cache first
        if hasattr(self, "_userinfo_cache"):
            cached = self._userinfo_cache.get(cache_key, {})
            if cached.get("expires", 0) > time.time():
                logger.debug(f"Using cached userinfo for {cache_key}")
                claims.update(cached["data"])
                return claims

        # Fetch from userinfo endpoint
        if self.jwt_validator is None:
            return claims
        userinfo_url = f"{self.jwt_validator.issuer}/api/oidc/userinfo"
        logger.info(f"Fetching userinfo from {userinfo_url} for missing claims")

        try:
            async with (
                aiohttp.ClientSession() as session,
                session.get(
                    userinfo_url, headers={"Authorization": f"Bearer {token}"}, timeout=aiohttp.ClientTimeout(total=5)
                ) as response,
            ):
                if response.status == 200:
                    userinfo = await response.json()
                    logger.debug(f"Userinfo response keys: {list(userinfo.keys())}")

                    # Cache for 5 minutes
                    if not hasattr(self, "_userinfo_cache"):
                        self._userinfo_cache = {}

                    self._userinfo_cache[cache_key] = {"data": userinfo, "expires": time.time() + 300}

                    # Merge userinfo into claims
                    claims.update(userinfo)
                    logger.info(f"Successfully fetched userinfo for user {claims.get('sub')}")
                else:
                    logger.error(f"Userinfo endpoint returned {response.status}")
        except TimeoutError:
            logger.error("Userinfo request timed out after 5 seconds")
        except Exception as e:
            logger.error(f"Failed to fetch userinfo: {type(e).__name__}: {e}")

        return claims

    def _check_internal_secret(self, request: Request) -> Response | None:
        """Refuse an /api/internal/* call that lacks the shared secret. None means the caller may pass.

        Fails closed: no secret configured is 503 (a misconfigured server), a missing or wrong header is 401.
        The compare is constant-time and neither the header nor the secret is ever logged.
        """
        global _internal_secret_unset_logged
        expected = configured_internal_secret()
        if not expected:
            if not _internal_secret_unset_logged:
                _internal_secret_unset_logged = True
                logger.error("INTERNAL_API_SECRET is unset or too short: internal routes are refused")
            return JSONResponse(status_code=503, content={"detail": "Internal routes are not configured"})
        given = request.headers.get(INTERNAL_SECRET_HEADER, "")
        if not hmac.compare_digest(given.encode(), expected.encode()):
            client = request.client.host if request.client else "unknown"
            logger.warning(f"Internal route refused: path={request.url.path} client={client}")
            return JSONResponse(status_code=401, content={"detail": "Authentication required"})
        return None

    async def dispatch(self, request: Request, call_next: RequestResponseEndpoint) -> Response:
        """Process the request and add authentication context."""

        # Skip authentication for health check and config endpoints.
        # /api/config is used by the frontend to determine auth mode; /health by
        # Docker/load balancers. Only paths that have a route belong here: a route
        # added later at a dead entry would silently be public.
        if request.url.path in ["/health", "/api/config"]:
            response = await call_next(request)
            return response

        # Internal service-to-service endpoints (PocketBase -> FastAPI) carry no user. They are
        # guarded by a shared secret instead, whatever the auth mode. Caddy also blocks them at the edge.
        if request.url.path.startswith("/api/internal/"):
            refusal = self._check_internal_secret(request)
            if refusal is not None:
                return refusal
            return await call_next(request)

        user: AuthUser | None = None

        # Determine user based on auth mode
        if self.auth_mode == "bypass":
            # Always use DevAdmin
            user = AuthUser(
                username="DevAdmin",
                email="dev_admin@example.com",
                display_name="Dev Admin",
                groups=["admin"],
                is_admin=True,
            )
        else:  # production
            # Extract from JWT
            logger.debug(f"Production mode: extracting user from JWT for {request.url.path}")
            try:
                user = await self._extract_user_from_jwt(request)
                if user:
                    await self._populate_user_permissions(user)
            except TokenCheckUnavailableError as e:
                logger.warning(f"Could not check the session for {request.url.path}: {e}")
                # 503, never 401: on a 401 the frontend drops the token and goes to sign in. Never
                # 403 either: it would tell staff they may not see a page that is theirs.
                # Returned, not raised, for the same reason as the 401 below.
                return JSONResponse(
                    status_code=503,
                    content={"detail": "Could not check your sign-in just now. Please try again in a moment."},
                )

        # In bypass mode, is_admin=True already grants full access
        if user and self.auth_mode == "production":
            # Admin "view as" persona (bunking/rbac/view_as.py). After the
            # permissions are read, so the 60 s cache above only ever holds real access.
            decision = decide_view_as(user.is_admin, user.permissions, request.headers.get(VIEW_AS_HEADER))
            if decision.applied:
                user.is_admin = decision.is_admin
                user.permissions = set(decision.permissions)

        # Check if user is authenticated
        if not user:
            # Allow OPTIONS requests for CORS
            if request.method == "OPTIONS":
                response = await call_next(request)
                return response

            logger.warning(f"Unauthenticated request to {request.url.path} in {self.auth_mode} mode")
            # Return JSONResponse instead of raising HTTPException
            # (BaseHTTPMiddleware wraps raised exceptions causing 500 errors)
            return JSONResponse(status_code=401, content={"detail": "Authentication required"})

        # Add user to request state
        request.state.user = user

        # Log the authenticated request
        logger.debug(f"Authenticated request from {user.username} to {request.url.path}")

        final_response = await call_next(request)
        return final_response


def get_current_user(request: Request) -> AuthUser:
    """
    Dependency to get the current authenticated user.

    Usage:
        @app.get("/protected")
        async def protected_route(user: AuthUser = Depends(get_current_user)):
            return {"message": f"Hello {user.username}"}
    """
    if not hasattr(request.state, "user") or not request.state.user:
        raise HTTPException(status_code=401, detail="Not authenticated")

    user: AuthUser = request.state.user
    return user


def create_auth_middleware(app: Any, auth_mode: str, admin_group: str) -> AuthMiddleware:
    """Create auth middleware instance."""
    return AuthMiddleware(app, auth_mode, admin_group)
