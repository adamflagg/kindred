"""Both cache-invalidate routes: internal (service) and browser (registration.manage; admin passes).

Lives under tests/unit/api/ so the conftest applies AUTH_MODE=bypass before
`api.main` builds its app (avoids xdist auth pollution).
"""

from collections.abc import Iterator
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from api.main import app
from bunking.auth_middleware import AuthUser, get_current_user
from bunking.rbac.permissions import Permission
from tests.unit.api.conftest import INTERNAL_HEADERS

INTERNAL = "/api/internal/metrics/cache/invalidate"
BROWSER = "/api/metrics/cache/invalidate"


def _user(*, admin: bool = False, permissions: set[str] | None = None) -> AuthUser:
    u = AuthUser("test_user", "test@example.com", "Test User", [], admin)
    u.permissions = permissions or set()
    return u


@pytest.fixture
def client() -> Iterator[TestClient]:
    with patch("api.routers.metrics.schedule_lodging_warm"), patch("api.routers.metrics.schedule_aid_warm"):
        # The shared secret rides on every call; the browser route ignores it and answers on the user.
        yield TestClient(app, headers=INTERNAL_HEADERS)
    app.dependency_overrides.pop(get_current_user, None)


def test_internal_route_clears_caches_without_a_user(client: TestClient) -> None:
    with patch("api.routers.metrics.metrics_cache") as cache:
        cache.invalidate_all.return_value = 3
        r = client.post(INTERNAL)
    assert r.status_code == 200
    assert r.json()["metrics"] == 3


def test_internal_route_scopes_by_sync_type(client: TestClient) -> None:
    with (
        patch("api.routers.metrics.sync_invalidates_lodging_cache", return_value=False) as scoped,
        patch("api.routers.metrics.lodging_cache") as lodging,
    ):
        r = client.post(INTERNAL, params={"sync_type": "bunk_assignments"})
    assert r.status_code == 200
    scoped.assert_called_once_with("bunk_assignments")
    lodging.invalidate_all.assert_not_called()


def test_browser_route_refuses_user_without_permission(client: TestClient) -> None:
    app.dependency_overrides[get_current_user] = lambda: _user()
    with patch("api.routers.metrics.metrics_cache") as cache:
        r = client.post(BROWSER)
    assert r.status_code == 403
    cache.invalidate_all.assert_not_called()


def test_browser_route_refuses_bunking_manage(client: TestClient) -> None:
    """No screen that triggers the clear is gated on bunking.manage, so it grants nothing here."""
    app.dependency_overrides[get_current_user] = lambda: _user(permissions={Permission.BUNKING_MANAGE})
    with patch("api.routers.metrics.metrics_cache") as cache:
        r = client.post(BROWSER)
    assert r.status_code == 403
    cache.invalidate_all.assert_not_called()


def test_browser_route_allows_admin(client: TestClient) -> None:
    app.dependency_overrides[get_current_user] = lambda: _user(admin=True)
    r = client.post(BROWSER)
    assert r.status_code == 200


def test_browser_route_allows_registration_manage(client: TestClient) -> None:
    """Registrars save on ManageRegistrationPage and its callers clear this cache."""
    app.dependency_overrides[get_current_user] = lambda: _user(permissions={Permission.REGISTRATION_MANAGE})
    with patch("api.routers.metrics.metrics_cache") as cache:
        cache.invalidate_all.return_value = 2
        r = client.post(BROWSER)
    assert r.status_code == 200
    assert r.json()["metrics"] == 2


def test_browser_route_refuses_unrelated_permission(client: TestClient) -> None:
    app.dependency_overrides[get_current_user] = lambda: _user(permissions={Permission.SHEETS_EXPORT})
    r = client.post(BROWSER)
    assert r.status_code == 403


@pytest.mark.parametrize(("sync_type", "clears"), [("aid_postings", True), ("bunk_assignments", False)])
def test_both_routes_scope_the_camperships_season_cache(client: TestClient, sync_type: str, clears: bool) -> None:
    """The 2026 loader ends by POSTing the browser route with sync_type=aid_postings (#3230), which must still clear
    the priced season; the hourly bunk_assignments run, which writes nothing Camperships reads, must not."""
    app.dependency_overrides[get_current_user] = lambda: _user(admin=True)
    for route in (INTERNAL, BROWSER):
        with (
            patch("api.routers.metrics.aid_season_cache") as season,
            patch("api.routers.metrics.aid_past_seasons_cache") as past,  # Development's past seasons read the same
        ):
            r = client.post(route, params={"sync_type": sync_type})
        assert r.status_code == 200
        assert season.invalidate_all.called is clears
        assert past.invalidate_all.called is clears


@pytest.mark.parametrize(
    ("sync_type", "clears"),
    [(None, True), ("attendees", True), ("bunk_assignments", True), ("aid_postings", False), ("staff", False)],
)
def test_the_metrics_cache_clears_only_when_the_sync_writes_a_table_metrics_read(
    client: TestClient, sync_type: str | None, clears: bool
) -> None:
    """Every notify used to wipe the metrics cache, whatever the sync wrote: the ledger, staff and custom-value jobs
    write nothing a metrics read reads. A sync named nowhere, or no sync at all, still clears it (fail safe)."""
    with patch("api.routers.metrics.metrics_cache") as cache:
        cache.invalidate_all.return_value = 4
        r = client.post(INTERNAL, params={} if sync_type is None else {"sync_type": sync_type})
    assert r.status_code == 200
    assert cache.invalidate_all.called is clears
    assert r.json().get("metrics") == (4 if clears else None)


# CSTATE-MGL-G4: the answer used to be {"cleared": <metrics entries>} alone, so the 2026 loader's aid_postings clear
# answered {"cleared": 0} even as it cleared the Camperships season. It now names every cache it cleared, with how many
# entries each held, and "cleared" is their sum.


def test_an_aid_postings_clear_reports_the_camperships_season_cache_it_cleared(client: TestClient) -> None:
    app.dependency_overrides[get_current_user] = lambda: _user(admin=True)
    with (
        patch("api.routers.metrics.metrics_cache") as metrics,
        patch("api.routers.metrics.aid_season_cache") as season,
        patch("api.routers.metrics.form_intake_cache") as intake,
    ):
        season.invalidate_all.return_value = 2
        intake.invalidate_all.return_value = 1
        r = client.post(BROWSER, params={"sync_type": "aid_postings"})
    assert r.status_code == 200
    body = r.json()
    assert (body["aid_season"], body["form_intake"]) == (2, 1)
    assert "metrics" not in body  # aid_postings writes nothing a metrics read reads: not cleared, not reported
    metrics.invalidate_all.assert_not_called()
    assert body["cleared"] == sum(v for k, v in body.items() if k != "cleared")


def test_a_cleared_cache_that_held_nothing_is_still_named(client: TestClient) -> None:
    """A cold season cache cleared is still cleared: it answers 0, and its name says the call reached it."""
    with patch("api.routers.metrics.aid_season_cache") as season:
        season.invalidate_all.return_value = 0
        r = client.post(INTERNAL, params={"sync_type": "aid_postings"})
    assert r.json()["aid_season"] == 0


def test_a_clear_no_sync_names_reports_every_cache(client: TestClient) -> None:
    r = client.post(INTERNAL)
    assert set(r.json()) == {
        "cleared", "metrics", "lodging", "aid_inputs", "aid_season", "aid_past_seasons",
        "form_intake", "development_history", "graph",
    }  # fmt: skip
