"""AuthMiddleware renews its PocketBase admin token once, and cheaply (kindred#3197).

The middleware trusts its cached superuser token for a minute
(`_PB_ADMIN_TOKEN_TTL_SECONDS`). Measured on the #3197 bench, the first page
load after a quiet minute sent 4-6 concurrent `_superusers/auth-with-password`
requests, one per in-flight API call, each a bcrypt check on PocketBase: up to
85% of a warm board's PocketBase time. Two changes, both pinned here:

* single-flight: concurrent callers share ONE renewal, and its outcome;
* an expired token is renewed with `auth-refresh` (no bcrypt), falling back to
  a password sign-in only when the refresh is refused or fails.

The refresh keeps the minute-long trust bound of
test_auth_middleware_pb_reauth.py: a token whose superuser's tokenKey changed is
refused by `auth-refresh` exactly as it is by a record read.

Mocked at the HTTP boundary with ``httpx.MockTransport``. Never imports
api.main (it poisons auth for the whole xdist run).
"""

import asyncio
import time
from collections.abc import Callable, Iterator
from typing import Any
from unittest.mock import MagicMock, patch

import httpx
import pytest

from bunking.auth_middleware import AuthMiddleware, AuthUser

SIGN_IN_PATH = "/api/collections/_superusers/auth-with-password"
REFRESH_PATH = "/api/collections/_superusers/auth-refresh"
USERS_PATH = "/api/collections/users/records"
_RealAsyncClient = httpx.AsyncClient


@pytest.fixture
def middleware() -> AuthMiddleware:
    app = MagicMock()
    with patch("bunking.auth_middleware._is_docker_environment", return_value=False):
        with patch.dict("os.environ", {"OIDC_ISSUER": "https://test.example.com"}):
            with patch("bunking.auth_middleware.JWTValidator"):
                with patch("bunking.auth_middleware.PocketBaseTokenValidator"):
                    return AuthMiddleware(app, "production", "admin")


@pytest.fixture(autouse=True)
def _pb_env() -> Iterator[None]:
    with patch.dict(
        "os.environ",
        {
            "POCKETBASE_URL": "http://pocketbase:8090",
            "POCKETBASE_ADMIN_EMAIL": "admin@example.com",
            "POCKETBASE_ADMIN_PASSWORD": "fictional-password",
        },
    ):
        yield


class FakePocketBase:
    """Answers sign-ins with `signin-N`, refreshes with `refreshed-N`, after `delay` seconds.

    The delay keeps every caller's request in flight at once, so a missing
    single-flight shows up as more than one renewal.
    """

    def __init__(
        self,
        *,
        refresh: Callable[[httpx.Request], httpx.Response] | None = None,
        users: Callable[[httpx.Request], httpx.Response] | None = None,
        delay: float = 0.05,
    ) -> None:
        self.refresh = refresh
        self.users = users
        self.delay = delay
        self.sign_ins = 0
        self.refreshes: list[str | None] = []
        self.user_lookups: list[str | None] = []

    async def handler(self, request: httpx.Request) -> httpx.Response:
        await asyncio.sleep(self.delay)
        if request.url.path == SIGN_IN_PATH:
            self.sign_ins += 1
            return httpx.Response(200, json={"token": f"signin-{self.sign_ins}", "record": {"id": "su0000000000001"}})
        if request.url.path == REFRESH_PATH:
            self.refreshes.append(request.headers.get("Authorization"))
            if self.refresh is not None:
                return self.refresh(request)
            return httpx.Response(
                200, json={"token": f"refreshed-{len(self.refreshes)}", "record": {"id": "su0000000000001"}}
            )
        if request.url.path == USERS_PATH and self.users is not None:
            self.user_lookups.append(request.headers.get("Authorization"))
            return self.users(request)
        return httpx.Response(404, json={})


def _install(fake: FakePocketBase) -> Any:
    def factory(*args: Any, **kwargs: Any) -> httpx.AsyncClient:
        kwargs["transport"] = httpx.MockTransport(fake.handler)
        return _RealAsyncClient(*args, **kwargs)

    return patch.object(httpx, "AsyncClient", factory)


def _seed(mw: AuthMiddleware, token: str, *, expires_in: float) -> None:
    mw._pb_admin_token = token
    mw._pb_admin_token_expires = time.time() + expires_in


def _user(n: int) -> AuthUser:
    return AuthUser(
        username=f"staff{n}", email=f"staff{n}@example.com", display_name="Riley Sam", groups=[], is_admin=False
    )


class TestOneRenewalAtATime:
    @pytest.mark.asyncio
    async def test_concurrent_callers_with_no_token_share_one_sign_in(self, middleware: AuthMiddleware) -> None:
        fake = FakePocketBase()

        with _install(fake):
            tokens = await asyncio.gather(*(middleware._get_pb_admin_token() for _ in range(6)))

        assert fake.sign_ins == 1
        assert tokens == ["signin-1"] * 6

    @pytest.mark.asyncio
    async def test_concurrent_callers_with_an_expired_token_share_one_refresh(self, middleware: AuthMiddleware) -> None:
        fake = FakePocketBase()
        _seed(middleware, "old-token", expires_in=-1)

        with _install(fake):
            tokens = await asyncio.gather(*(middleware._get_pb_admin_token() for _ in range(6)))

        assert fake.refreshes == ["old-token"]
        assert fake.sign_ins == 0
        assert tokens == ["refreshed-1"] * 6

    @pytest.mark.asyncio
    async def test_a_failed_renewal_is_shared_not_retried_by_every_waiter(self, middleware: AuthMiddleware) -> None:
        # PocketBase refusing the sign-in: the callers that were waiting on that
        # one attempt get its answer, instead of queueing up a sign-in each.
        fake = FakePocketBase()

        async def refused(request: httpx.Request) -> httpx.Response:
            await asyncio.sleep(fake.delay)
            fake.sign_ins += 1
            return httpx.Response(400, json={"message": "Failed to authenticate."})

        fake.handler = refused  # type: ignore[method-assign]

        with _install(fake):
            tokens = await asyncio.gather(*(middleware._get_pb_admin_token() for _ in range(6)))

        assert tokens == [None] * 6
        assert fake.sign_ins == 1

    @pytest.mark.asyncio
    async def test_the_next_expiry_starts_a_new_renewal(self, middleware: AuthMiddleware) -> None:
        fake = FakePocketBase()
        now = time.time()

        with _install(fake), patch("bunking.auth_middleware.time.time", return_value=now):
            assert await middleware._get_pb_admin_token() == "signin-1"
            assert await middleware._get_pb_admin_token() == "signin-1"
        with _install(fake), patch("bunking.auth_middleware.time.time", return_value=now + 61):
            assert await middleware._get_pb_admin_token() == "refreshed-1"

        assert fake.sign_ins == 1
        assert fake.refreshes == ["signin-1"]

    @pytest.mark.asyncio
    async def test_a_cancelled_caller_does_not_cancel_the_renewal_others_wait_on(
        self, middleware: AuthMiddleware
    ) -> None:
        fake = FakePocketBase(delay=0.1)

        with _install(fake):
            first = asyncio.ensure_future(middleware._get_pb_admin_token())
            await asyncio.sleep(0.01)
            second = asyncio.ensure_future(middleware._get_pb_admin_token())
            await asyncio.sleep(0.01)
            first.cancel()
            assert await second == "signin-1"

        assert fake.sign_ins == 1
        assert middleware._pb_admin_token == "signin-1"


class TestRenewWithAuthRefresh:
    @pytest.mark.asyncio
    async def test_an_expired_token_is_refreshed_not_signed_in_again(self, middleware: AuthMiddleware) -> None:
        fake = FakePocketBase()
        _seed(middleware, "old-token", expires_in=-1)

        with _install(fake):
            token = await middleware._get_pb_admin_token()

        assert token == "refreshed-1"
        assert fake.refreshes == ["old-token"]
        assert fake.sign_ins == 0
        assert middleware._pb_admin_token == "refreshed-1"
        # The refreshed token is trusted for the same minute as a signed-in one.
        assert 0 < middleware._pb_admin_token_expires - time.time() <= 60

    @pytest.mark.asyncio
    @pytest.mark.parametrize("status", [400, 401, 403, 404])
    async def test_a_refused_refresh_falls_back_to_a_sign_in(self, middleware: AuthMiddleware, status: int) -> None:
        # A token whose superuser's tokenKey changed is refused here, as it is
        # by every other read: the fallback is what keeps the minute-long bound.
        fake = FakePocketBase(refresh=lambda request: httpx.Response(status, json={"message": "no"}))
        _seed(middleware, "dead-token", expires_in=-1)

        with _install(fake):
            token = await middleware._get_pb_admin_token()

        assert token == "signin-1"
        assert fake.refreshes == ["dead-token"]
        assert fake.sign_ins == 1

    @pytest.mark.asyncio
    async def test_a_refresh_that_errors_falls_back_to_a_sign_in(self, middleware: AuthMiddleware) -> None:
        def broken(request: httpx.Request) -> httpx.Response:
            raise httpx.ConnectError("connection reset", request=request)

        fake = FakePocketBase(refresh=broken)
        _seed(middleware, "old-token", expires_in=-1)

        with _install(fake):
            token = await middleware._get_pb_admin_token()

        assert token == "signin-1"
        assert fake.sign_ins == 1

    @pytest.mark.asyncio
    async def test_a_refused_token_is_not_refreshed_again(self, middleware: AuthMiddleware) -> None:
        # Refused once, it is forgotten: when the sign-in fails too, the next
        # call goes straight to a sign-in rather than re-trying a dead token.
        fake = FakePocketBase(refresh=lambda request: httpx.Response(401, json={"message": "no"}))
        signed_in = iter([httpx.Response(400, json={}), None])

        async def handler(request: httpx.Request) -> httpx.Response:
            if request.url.path == SIGN_IN_PATH:
                fake.sign_ins += 1
                answer = next(signed_in)
                if answer is not None:
                    return answer
                return httpx.Response(200, json={"token": "signin-2", "record": {"id": "su0000000000001"}})
            return await FakePocketBase.handler(fake, request)

        fake.handler = handler  # type: ignore[method-assign]
        _seed(middleware, "dead-token", expires_in=-1)

        with _install(fake):
            assert await middleware._get_pb_admin_token() is None
            assert await middleware._get_pb_admin_token() == "signin-2"

        assert fake.refreshes == ["dead-token"]
        assert fake.sign_ins == 2

    @pytest.mark.asyncio
    async def test_no_password_still_means_no_token_and_no_request(self, middleware: AuthMiddleware) -> None:
        fake = FakePocketBase()
        _seed(middleware, "old-token", expires_in=-1)

        with patch.dict("os.environ", {"POCKETBASE_ADMIN_PASSWORD": ""}), _install(fake):
            assert await middleware._get_pb_admin_token() is None

        assert fake.refreshes == []
        assert fake.sign_ins == 0


class TestADeadTokenIsReplacedOnce:
    @pytest.mark.asyncio
    async def test_concurrent_denied_lookups_sign_in_once(self, middleware: AuthMiddleware) -> None:
        # The superuser's tokenKey changed under a cached token: every in-flight
        # permissions lookup is denied at once. One sign-in replaces it; a late
        # denial of the OLD token must not throw the new one away.
        def users(request: httpx.Request) -> httpx.Response:
            if request.headers.get("Authorization") == "dead-token":
                return httpx.Response(403, json={"status": 403, "message": "denied"})
            return httpx.Response(
                200, json={"items": [{"id": "u000000000001", "cached_permissions": ["bunking.manage"]}]}
            )

        fake = FakePocketBase(users=users)
        _seed(middleware, "dead-token", expires_in=30)
        staff = [_user(n) for n in range(5)]

        with _install(fake):
            await asyncio.gather(*(middleware._populate_user_permissions(user) for user in staff))

        assert fake.sign_ins == 1
        assert all(user.permissions == {"bunking.manage"} for user in staff)
        assert middleware._pb_admin_token == "signin-1"

    def test_dropping_a_token_spares_a_newer_one(self, middleware: AuthMiddleware) -> None:
        _seed(middleware, "new-token", expires_in=30)

        middleware._drop_pb_admin_token("dead-token")

        assert middleware._pb_admin_token == "new-token"

        middleware._drop_pb_admin_token("new-token")

        assert middleware._pb_admin_token is None


class TestADenialOfAnOlderTokenChecksTheNewerOne:
    """Request R0 starts its lookup with T1; meanwhile another request renews T1 to T2;
    then the superuser's tokenKey changes, killing both. R0 is denied with T1 and finds
    T2 cached. T2 may be just as dead, so it is checked with `auth-refresh` before the
    retry rather than trusted for the rest of its minute (code review on #3465)."""

    @staticmethod
    def _users_after_t2_is_cached(
        middleware: AuthMiddleware, dead: set[str]
    ) -> Callable[[httpx.Request], httpx.Response]:
        def users(request: httpx.Request) -> httpx.Response:
            token = request.headers.get("Authorization")
            if token == "t1":
                # Another request renewed while this lookup was in flight.
                _seed(middleware, "t2", expires_in=30)
            if token in dead:
                return httpx.Response(403, json={"status": 403, "message": "denied"})
            return httpx.Response(
                200, json={"items": [{"id": "u000000000001", "cached_permissions": ["bunking.manage"]}]}
            )

        return users

    @pytest.mark.asyncio
    async def test_a_dead_newer_token_is_replaced_before_the_retry(self, middleware: AuthMiddleware) -> None:
        fake = FakePocketBase(refresh=lambda request: httpx.Response(401, json={"message": "no"}))
        fake.users = self._users_after_t2_is_cached(middleware, dead={"t1", "t2"})
        _seed(middleware, "t1", expires_in=30)
        user = _user(1)

        with _install(fake):
            await middleware._populate_user_permissions(user)

        assert user.permissions == {"bunking.manage"}
        assert fake.user_lookups == ["t1", "signin-1"]
        assert fake.refreshes == ["t2"]
        assert fake.sign_ins == 1

    @pytest.mark.asyncio
    async def test_a_live_newer_token_costs_a_refresh_not_a_sign_in(self, middleware: AuthMiddleware) -> None:
        fake = FakePocketBase()
        fake.users = self._users_after_t2_is_cached(middleware, dead={"t1"})
        _seed(middleware, "t1", expires_in=30)
        user = _user(1)

        with _install(fake):
            await middleware._populate_user_permissions(user)

        assert user.permissions == {"bunking.manage"}
        assert fake.user_lookups == ["t1", "refreshed-1"]
        assert fake.refreshes == ["t2"]
        assert fake.sign_ins == 0
