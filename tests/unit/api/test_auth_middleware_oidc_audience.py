"""FastAPI accepts only credentials issued to Kindred, and admin comes only from the users record.

Two doors lead into FastAPI's auth middleware: the PocketBase-token door (the only one the
SPA uses) and an OIDC JWT door. The OIDC door must:

- stay closed when OIDC_CLIENT_ID is unset, so FastAPI accepts PocketBase tokens only;
- when open, accept a token only if its audience is Kindred's client id;
- never take is_admin or permissions from the token's claims. Both come from the PocketBase
  users record linked to the token's subject (the oidc external-auth link), and a token with
  no linked record gets nothing.

End-to-end through a small FastAPI app: real RS256 tokens signed by a locally generated key,
the IdP's discovery and JWKS served by a patched ``httpx.get``, and PocketBase answered by an
``httpx.MockTransport``. Never imports api.main (it poisons auth for the whole xdist run).
"""

import time
from collections.abc import Iterator
from typing import Any
from unittest.mock import MagicMock, patch
from urllib.parse import unquote

import httpx
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from jwt.algorithms import RSAAlgorithm

from bunking.auth_middleware import AuthMiddleware, AuthUser
from bunking.jwt_auth import JWTValidator
from bunking.rbac.dependencies import require_admin, require_permission

ISSUER = "https://idp.example.test"
KINDRED_CLIENT = "kindred-client"
OTHER_CLIENT = "some-other-relying-party"
KID = "k1"
PB_URL = "http://pocketbase:8090"

_PRIVATE_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
_JWK = {**RSAAlgorithm.to_jwk(_PRIVATE_KEY.public_key(), as_dict=True), "kid": KID, "alg": "RS256", "use": "sig"}

# Fictional PocketBase state. Emma has a users row holding financial_aid.manage and an oidc
# external-auth link from subject "sub-emma". Noah has no users row at all.
EMMA: dict[str, Any] = {
    "id": "u0000000000emma",
    "email": "emma.johnson@example.test",
    "cached_permissions": ["financial_aid.manage"],
    "is_admin": False,
}
OLIVIA_ADMIN: dict[str, Any] = {
    "id": "u000000000olivia",
    "email": "olivia.chen@example.test",
    "cached_permissions": [],
    "is_admin": True,
}
EXTERNAL_AUTHS = {"sub-emma": EMMA["id"], "sub-olivia": OLIVIA_ADMIN["id"]}
USERS_BY_ID = {EMMA["id"]: EMMA, OLIVIA_ADMIN["id"]: OLIVIA_ADMIN}
USERS_BY_EMAIL = {EMMA["email"]: EMMA, OLIVIA_ADMIN["email"]: OLIVIA_ADMIN}
PB_TOKENS = {"pb-token-emma": EMMA}

_RealAsyncClient = httpx.AsyncClient


def _idp_token(*, sub: str, email: str, groups: list[str], aud: str = KINDRED_CLIENT) -> str:
    now = int(time.time())
    claims = {
        "iss": ISSUER,
        "aud": aud,
        "sub": sub,
        "email": email,
        "email_verified": True,
        "groups": groups,
        "iat": now,
        "nbf": now,
        "exp": now + 600,
    }
    return jwt.encode(claims, _PRIVATE_KEY, algorithm="RS256", headers={"kid": KID})


def _idp_get(url: str, *args: Any, **kwargs: Any) -> httpx.Response:
    request = httpx.Request("GET", url)
    if url == f"{ISSUER}/.well-known/openid-configuration":
        return httpx.Response(200, json={"issuer": ISSUER, "jwks_uri": f"{ISSUER}/jwks"}, request=request)
    if url == f"{ISSUER}/jwks":
        return httpx.Response(200, json={"keys": [_JWK]}, request=request)
    return httpx.Response(404, json={}, request=request)


def _pb_auth_refresh(url: str, *args: Any, headers: dict[str, str] | None = None, **kwargs: Any) -> httpx.Response:
    """PocketBaseTokenValidator's auth-refresh call (synchronous httpx.post)."""
    request = httpx.Request("POST", url)
    token = (headers or {}).get("Authorization", "").removeprefix("Bearer ")
    record = PB_TOKENS.get(token)
    if url == f"{PB_URL}/api/collections/users/auth-refresh" and record:
        return httpx.Response(
            200, json={"token": token, "record": {**record, "collectionName": "users"}}, request=request
        )
    return httpx.Response(401, json={"message": "invalid token"}, request=request)


class FakePocketBase:
    """The superuser-side reads the middleware makes to load a user's access."""

    def __init__(self, *, admin_login_ok: bool = True) -> None:
        self.admin_login_ok = admin_login_ok
        self.paths: list[str] = []

    def handler(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path
        self.paths.append(path)
        if path == "/api/collections/_superusers/auth-with-password":
            if not self.admin_login_ok:
                return httpx.Response(400, json={"message": "failed"})
            return httpx.Response(200, json={"token": "su-token", "record": {"id": "su0000000000001"}})
        if request.headers.get("Authorization") != "su-token":
            return httpx.Response(403, json={"message": "superuser only"})
        filt = unquote(request.url.params.get("filter", ""))
        if path == "/api/collections/_externalAuths/records":
            items = [
                {"provider": "oidc", "providerId": sub, "recordRef": ref, "collectionRef": "_pb_users_auth_"}
                for sub, ref in EXTERNAL_AUTHS.items()
                if f'providerId = "{sub}"' in filt and 'provider = "oidc"' in filt
            ]
            return httpx.Response(200, json={"items": items[:1]})
        if path == "/api/collections/users/records":
            items = [row for email, row in USERS_BY_EMAIL.items() if f'email = "{email}"' in filt]
            return httpx.Response(200, json={"items": items[:1]})
        if path.startswith("/api/collections/users/records/"):
            row = USERS_BY_ID.get(path.rsplit("/", 1)[-1])
            return httpx.Response(200, json=row) if row else httpx.Response(404, json={"message": "not found"})
        return httpx.Response(404, json={})


def _build_app() -> FastAPI:
    app = FastAPI()
    app.add_middleware(AuthMiddleware, auth_mode="production", admin_group="admin")

    @app.get("/api/admin-only")
    def admin_only(user: AuthUser = Depends(require_admin)) -> dict[str, Any]:
        return user.to_dict()

    @app.get("/api/aid")
    def aid(user: AuthUser = Depends(require_permission("financial_aid.manage"))) -> dict[str, Any]:
        return user.to_dict()

    return app


def _client(env: dict[str, str], fake: FakePocketBase) -> Iterator[TestClient]:
    def async_client(*args: Any, **kwargs: Any) -> httpx.AsyncClient:
        kwargs["transport"] = httpx.MockTransport(fake.handler)
        return _RealAsyncClient(*args, **kwargs)

    base_env = {
        "OIDC_ISSUER": ISSUER,
        "POCKETBASE_URL": PB_URL,
        "POCKETBASE_ADMIN_EMAIL": "service@example.test",
        "POCKETBASE_ADMIN_PASSWORD": "fictional-password",
        **env,
    }
    with (
        patch("bunking.auth_middleware._is_docker_environment", return_value=False),
        patch.dict("os.environ", base_env, clear=True),
        patch.object(httpx, "get", _idp_get),
        patch.object(httpx, "post", _pb_auth_refresh),
        patch.object(httpx, "AsyncClient", async_client),
    ):
        yield TestClient(_build_app())


@pytest.fixture
def fake_pb() -> FakePocketBase:
    return FakePocketBase()


@pytest.fixture
def with_client_id(fake_pb: FakePocketBase) -> Iterator[TestClient]:
    yield from _client({"OIDC_CLIENT_ID": KINDRED_CLIENT}, fake_pb)


@pytest.fixture
def without_client_id(fake_pb: FakePocketBase) -> Iterator[TestClient]:
    yield from _client({}, fake_pb)


def _bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


# --- audience ---------------------------------------------------------------------------------


def test_token_minted_for_another_client_is_refused(with_client_id: TestClient) -> None:
    token = _idp_token(sub="sub-emma", email=EMMA["email"], groups=["staff"], aud=OTHER_CLIENT)
    assert with_client_id.get("/api/aid", headers=_bearer(token)).status_code == 401


def test_token_minted_for_kindred_is_accepted(with_client_id: TestClient) -> None:
    token = _idp_token(sub="sub-emma", email=EMMA["email"], groups=["staff"])
    response = with_client_id.get("/api/aid", headers=_bearer(token))
    assert response.status_code == 200
    assert response.json()["permissions"] == ["financial_aid.manage"]


def test_without_client_id_the_oidc_door_is_closed(without_client_id: TestClient) -> None:
    """No audience to check against means no IdP token is accepted, whatever its aud."""
    for aud in (KINDRED_CLIENT, OTHER_CLIENT):
        token = _idp_token(sub="sub-emma", email=EMMA["email"], groups=["staff"], aud=aud)
        assert without_client_id.get("/api/aid", headers=_bearer(token)).status_code == 401


def test_without_client_id_the_validator_is_never_built() -> None:
    with (
        patch("bunking.auth_middleware._is_docker_environment", return_value=False),
        patch.dict("os.environ", {"OIDC_ISSUER": ISSUER, "POCKETBASE_URL": PB_URL}, clear=True),
        patch("bunking.auth_middleware.JWTValidator") as validator,
        patch("bunking.auth_middleware.PocketBaseTokenValidator"),
    ):
        middleware = AuthMiddleware(MagicMock(), "production", "admin")
    validator.assert_not_called()
    assert middleware.jwt_validator is None
    assert middleware.pb_token_validator is not None


def test_jwt_validator_without_audience_refuses_every_token() -> None:
    with patch.object(httpx, "get", _idp_get):
        validator = JWTValidator(ISSUER)
        token = _idp_token(sub="sub-emma", email=EMMA["email"], groups=["staff"])
        assert validator.validate_token(token) is None


def test_jwt_validator_checks_audience() -> None:
    with patch.object(httpx, "get", _idp_get):
        validator = JWTValidator(ISSUER, audience=KINDRED_CLIENT)
        foreign = _idp_token(sub="sub-emma", email=EMMA["email"], groups=["staff"], aud=OTHER_CLIENT)
        ours = _idp_token(sub="sub-emma", email=EMMA["email"], groups=["staff"])
        assert validator.validate_token(foreign) is None
        claims = validator.validate_token(ours)
        assert claims is not None
        assert claims["sub"] == "sub-emma"


# --- admin and permissions come only from the bound users record ------------------------------


def test_admin_group_claim_without_a_users_row_is_not_admin(with_client_id: TestClient) -> None:
    token = _idp_token(sub="sub-noah", email="noah.smith@example.test", groups=["admin"])
    response = with_client_id.get("/api/admin-only", headers=_bearer(token))
    assert response.status_code == 403


def test_admin_group_claim_is_not_admin_when_the_lookup_fails() -> None:
    fake = FakePocketBase(admin_login_ok=False)
    for client in _client({"OIDC_CLIENT_ID": KINDRED_CLIENT}, fake):
        token = _idp_token(sub="sub-olivia", email=OLIVIA_ADMIN["email"], groups=["admin"])
        # Refused, as a check that could not be made (test_permissions_that_could_not_be_read.py).
        assert client.get("/api/admin-only", headers=_bearer(token)).status_code == 503


def test_admin_comes_from_the_linked_users_record(with_client_id: TestClient) -> None:
    token = _idp_token(sub="sub-olivia", email=OLIVIA_ADMIN["email"], groups=["staff"])
    response = with_client_id.get("/api/admin-only", headers=_bearer(token))
    assert response.status_code == 200
    assert response.json()["is_admin"] is True


def test_token_email_alone_does_not_borrow_a_users_row(with_client_id: TestClient) -> None:
    """A subject with no oidc link gets nothing, even when its email claim names a staff member."""
    token = _idp_token(sub="sub-unlinked", email=EMMA["email"], groups=["staff"])
    assert with_client_id.get("/api/aid", headers=_bearer(token)).status_code == 403


def test_identity_comes_from_the_linked_users_record_not_the_email_claim(with_client_id: TestClient) -> None:
    """Write endpoints record user.email as the actor, so it must be the bound record's email.

    Checked twice: the second request is answered from the permissions cache.
    """
    token = _idp_token(sub="sub-emma", email="liam.garcia@example.test", groups=["staff"])
    for _ in range(2):
        response = with_client_id.get("/api/aid", headers=_bearer(token))
        assert response.status_code == 200
        assert response.json()["email"] == EMMA["email"]


def test_oidc_and_pocketbase_access_never_share_a_cache_entry(
    with_client_id: TestClient, fake_pb: FakePocketBase
) -> None:
    """A PocketBase sign-in caches Emma's access by email; an unlinked IdP token naming her email must not reuse it."""
    assert with_client_id.get("/api/aid", headers=_bearer("pb-token-emma")).status_code == 200
    token = _idp_token(sub="sub-unlinked", email=EMMA["email"], groups=["staff"])
    assert with_client_id.get("/api/aid", headers=_bearer(token)).status_code == 403


# --- the PocketBase-token door is unchanged ---------------------------------------------------


@pytest.mark.parametrize("env", [{}, {"OIDC_CLIENT_ID": KINDRED_CLIENT}])
def test_pocketbase_token_still_works(env: dict[str, str]) -> None:
    fake = FakePocketBase()
    for client in _client(env, fake):
        response = client.get("/api/aid", headers=_bearer("pb-token-emma"))
        assert response.status_code == 200
        body = response.json()
        assert body["email"] == EMMA["email"]
        assert body["permissions"] == ["financial_aid.manage"]
        assert body["is_admin"] is False
        assert "/api/collections/users/records" in fake.paths


def test_unknown_bearer_is_refused(without_client_id: TestClient) -> None:
    assert without_client_id.get("/api/aid", headers=_bearer("not-a-token")).status_code == 401
