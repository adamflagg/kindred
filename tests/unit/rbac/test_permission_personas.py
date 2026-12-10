"""Self-tests for tests/unit/rbac/permission_personas.py.

The helper is the specification later sub-projects' route tests are written
against, so it gets its own proof: it must pass a correctly gated route, and it
must FAIL on a route gated with the wrong permission. A helper that cannot fail
is how an ungated route ships green.
"""

import re
from collections.abc import Callable
from typing import cast

import pytest
from fastapi import APIRouter, Depends, FastAPI
from starlette.middleware.base import BaseHTTPMiddleware

from bunking.auth_middleware import AuthUser, get_current_user
from bunking.rbac.dependencies import require_any_permission, require_permission
from bunking.rbac.permissions import ALL_PERMISSIONS, Permission
from tests.unit.rbac.permission_personas import (
    _PERSONA_APPS,
    FINANCIAL_AID_PERMISSIONS,
    PERSONA_DEVELOPMENT,
    PERSONA_EXEC_WITHOUT_FINANCE,
    PERSONA_FINANCE,
    PERSONA_NONE,
    PERSONA_REGISTRAR,
    PERSONAS,
    assert_persona_access,
    assert_requires_any_permission,
    assert_requires_permission,
    persona_client,
    persona_user,
)

router = APIRouter()


@router.get("/demo/view")
def demo_view(user: AuthUser = Depends(require_permission(Permission.FINANCIAL_AID_VIEW))) -> dict[str, str]:
    return {"ok": "view"}


@router.get("/demo/summary")
def demo_summary(
    user: AuthUser = Depends(require_any_permission(Permission.FINANCIAL_AID_SUMMARY, Permission.FINANCIAL_AID_VIEW)),
) -> dict[str, str]:
    return {"ok": "summary"}


@router.get("/demo/explodes")
def demo_explodes(user: AuthUser = Depends(require_permission(Permission.FINANCIAL_AID_VIEW))) -> dict[str, str]:
    raise RuntimeError("handler failed after the gate let the caller in")


class TestPersonas:
    def test_exactly_the_five_personas(self):
        assert set(PERSONAS) == {
            PERSONA_NONE,
            PERSONA_EXEC_WITHOUT_FINANCE,
            PERSONA_REGISTRAR,
            PERSONA_FINANCE,
            PERSONA_DEVELOPMENT,
        }

    def test_financial_aid_permissions_are_the_five(self):
        """Spec §14.1's four, financial_aid.grantors (owner ruling 2026-10-01, D160) and D100's Funding sources edit
        (D100's Funding sources edit folded into grantors, owner ruling 2026-10-09: back to five)."""
        assert {
            "financial_aid.view",
            "financial_aid.casework",
            "financial_aid.grantors",
            "financial_aid.rules",
            "financial_aid.summary",
        } == FINANCIAL_AID_PERMISSIONS

    def test_none_holds_nothing(self):
        assert PERSONAS[PERSONA_NONE] == frozenset()

    def test_exec_without_finance_holds_everything_but_financial_aid(self):
        """The prod exec role as migration 1500000185 leaves it (spec §2 item 12):
        every permission, users.manage included, and none of the financial aid ones."""
        assert PERSONAS[PERSONA_EXEC_WITHOUT_FINANCE] == ALL_PERMISSIONS - FINANCIAL_AID_PERMISSIONS
        assert Permission.USERS_MANAGE in PERSONAS[PERSONA_EXEC_WITHOUT_FINANCE]

    def test_registrar_matches_the_role_grant(self):
        held = PERSONAS[PERSONA_REGISTRAR]
        assert held & FINANCIAL_AID_PERMISSIONS == {Permission.FINANCIAL_AID_VIEW, Permission.FINANCIAL_AID_CASEWORK}

    def test_finance_holds_all_five(self):
        assert PERSONAS[PERSONA_FINANCE] >= FINANCIAL_AID_PERMISSIONS

    def test_development_holds_summary_and_grantors(self):
        """D65's summary and the grantor directory (migration 1500000227, D160), which also carries Set a Group
        since 2026-10-09: still no family-level read, and never rules."""
        assert PERSONAS[PERSONA_DEVELOPMENT] == {
            Permission.FINANCIAL_AID_SUMMARY,
            Permission.FINANCIAL_AID_GRANTORS,
        }

    def test_registrar_does_not_hold_grantors(self):
        assert Permission.FINANCIAL_AID_GRANTORS not in PERSONAS[PERSONA_REGISTRAR]

    def test_persona_user_is_never_admin(self):
        """is_admin bypasses every gate, so an admin persona would prove nothing."""
        for persona in PERSONAS:
            user = persona_user(persona)
            assert user.is_admin is False
            assert user.permissions == set(PERSONAS[persona])
            assert user.email.endswith("@example.com")

    def test_unknown_persona_is_refused(self):
        with pytest.raises(KeyError, match="unknown persona"):
            persona_user("treasurer")


class TestAssertPersonaAccess:
    def test_passes_a_correctly_gated_view_route(self):
        assert_persona_access(router, "GET", "/demo/view", allowed={PERSONA_REGISTRAR, PERSONA_FINANCE})

    def test_fails_when_the_expected_set_is_wrong(self):
        # Ruling P1: /demo/view is gated on FINANCIAL_AID_VIEW. registrar and
        # finance legitimately hold it and get a real 200; development does
        # not hold it, so it is the one that gets refused. The failure this
        # raises is "development: refused", not "registrar: refused".
        with pytest.raises(AssertionError, match="development: refused"):
            assert_persona_access(
                router, "GET", "/demo/view", allowed={PERSONA_REGISTRAR, PERSONA_FINANCE, "development"}
            )

    def test_fails_when_a_persona_is_let_through_unexpectedly(self):
        with pytest.raises(AssertionError, match="registrar: got 200, expected 403"):
            assert_persona_access(router, "GET", "/demo/view", allowed={PERSONA_FINANCE})

    def test_require_any_permission_route(self):
        assert_persona_access(
            router,
            "GET",
            "/demo/summary",
            allowed={PERSONA_REGISTRAR, PERSONA_FINANCE, PERSONA_DEVELOPMENT},
        )

    def test_a_handler_error_after_the_gate_counts_as_let_through(self):
        """Route tests patch services loosely; a 500 behind the gate still proves the gate opened."""
        assert_persona_access(router, "GET", "/demo/explodes", allowed={PERSONA_REGISTRAR, PERSONA_FINANCE})

    def test_unknown_persona_in_allowed_is_refused(self):
        with pytest.raises(AssertionError, match="unknown persona"):
            assert_persona_access(router, "GET", "/demo/view", allowed={"treasurer"})

    def test_persona_none_in_allowed_is_refused(self):
        """A route every persona can reach (PERSONA_NONE in allowed) has no gate
        for this helper to test: every persona would get a non-403, so the
        helper would pass vacuously without proving anything. Refuse it rather
        than silently pass an ungated route."""
        with pytest.raises(ValueError, match="no gate"):
            assert_persona_access(router, "GET", "/demo/view", allowed={PERSONA_NONE, PERSONA_FINANCE})


class TestGateIntrospection:
    def test_require_permission_found(self):
        assert_requires_permission(demo_view, Permission.FINANCIAL_AID_VIEW)

    def test_require_permission_wrong_permission_fails(self):
        with pytest.raises(AssertionError, match=re.escape("financial_aid.rules")):
            assert_requires_permission(demo_view, Permission.FINANCIAL_AID_RULES)

    def test_require_any_permission_found_in_any_order(self):
        assert_requires_any_permission(demo_summary, Permission.FINANCIAL_AID_VIEW, Permission.FINANCIAL_AID_SUMMARY)

    def test_require_any_permission_must_match_the_whole_set(self):
        with pytest.raises(AssertionError):
            assert_requires_any_permission(demo_summary, Permission.FINANCIAL_AID_SUMMARY)

    def test_an_any_gate_is_not_a_single_permission_gate(self):
        with pytest.raises(AssertionError):
            assert_requires_permission(demo_summary, Permission.FINANCIAL_AID_SUMMARY)


class TestPersonaClientAppCache:
    """persona_client reuses the bare app per (router, persona), and nothing else.

    Building the app is the expensive part (FastAPI builds a route's dependant
    on its first request to a new app). The cache is only safe while the app
    carries nothing but the one persona override, and while every call still
    gets a fresh client and a fresh user.
    """

    def test_same_router_and_persona_share_one_app(self) -> None:
        assert persona_client(router, PERSONA_FINANCE).app is persona_client(router, PERSONA_FINANCE).app

    def test_other_persona_or_router_gets_its_own_app(self) -> None:
        other_router = APIRouter()
        base = persona_client(router, PERSONA_FINANCE).app
        assert persona_client(router, PERSONA_NONE).app is not base
        assert persona_client(other_router, PERSONA_FINANCE).app is not base

    def test_every_call_gets_a_fresh_client(self) -> None:
        first = persona_client(router, PERSONA_FINANCE)
        second = persona_client(router, PERSONA_FINANCE)
        assert first is not second
        assert first.cookies is not second.cookies

    def test_cached_app_overrides_only_get_current_user(self) -> None:
        """No test may leak another override into a shared app."""
        for persona in PERSONAS:
            app = cast(FastAPI, persona_client(router, persona).app)
            assert set(app.dependency_overrides) == {get_current_user}

    def test_every_cached_app_in_this_process_overrides_only_get_current_user(self) -> None:
        """Any app another test in this worker built, not just this module's router."""
        for app, _router in _PERSONA_APPS.values():
            assert set(app.dependency_overrides) == {get_current_user}

    @pytest.mark.parametrize(
        "mutate",
        [
            pytest.param(lambda app: app.dependency_overrides.__setitem__(len, lambda: None), id="override"),
            pytest.param(lambda app: app.add_api_route("/extra", lambda: None), id="route"),
            pytest.param(lambda app: app.add_middleware(BaseHTTPMiddleware, dispatch=None), id="middleware"),
            pytest.param(lambda app: app.add_exception_handler(ValueError, lambda r, e: None), id="handler"),
            pytest.param(lambda app: setattr(app.state, "leaked", True), id="state"),
        ],
    )
    def test_reusing_a_mutated_cached_app_fails_loudly(self, mutate: Callable[[FastAPI], object]) -> None:
        """The leak is caught on the next reuse, in whatever worker and order it happens."""
        private_router = APIRouter()
        mutate(cast(FastAPI, persona_client(private_router, PERSONA_FINANCE).app))
        with pytest.raises(AssertionError, match="persona_client"):
            persona_client(private_router, PERSONA_FINANCE)

    def test_a_route_added_to_the_router_after_first_use_fails_loudly(self) -> None:
        """The cached app copied the router's routes; a later route would 404, so say so instead."""
        private_router = APIRouter()
        persona_client(private_router, PERSONA_FINANCE)
        private_router.add_api_route("/late", lambda: None)
        with pytest.raises(AssertionError, match="persona_client"):
            persona_client(private_router, PERSONA_FINANCE)

    def test_every_request_gets_a_fresh_user(self) -> None:
        app = cast(FastAPI, persona_client(router, PERSONA_FINANCE).app)
        override = app.dependency_overrides[get_current_user]
        first, second = override(), override()
        assert first is not second
        first.permissions.clear()
        assert second.permissions == set(PERSONAS[PERSONA_FINANCE])

    def test_unknown_persona_still_raises_on_a_cold_cache(self) -> None:
        with pytest.raises(KeyError):
            persona_client(APIRouter(), "no-such-persona")
