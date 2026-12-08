"""Grants endpoints (sub-project 6-core): the permission matrix over SP2's personas, and the
service-error mapping. Builds a bare FastAPI app (SP2's persona_client) rather than importing
api.main, which poisons auth for xdist. Task 2 adds the directory routes; Tasks 3, 6, 7 and 8
extend ROUTES and _stub."""

from __future__ import annotations

from typing import Any
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.schemas.financial_aid_grants import CommitmentOut, GrantorOut, GrantorsResponse, GrantsResponse, PlaceGrantsOut
from bunking.auth_middleware import get_current_user
from bunking.financial_aid.change_log import CONFLICT_MESSAGE, AidWriteConflictError
from bunking.rbac.permissions import Permission
from tests.unit.rbac.permission_personas import (
    PERSONA_DEVELOPMENT,
    PERSONA_FINANCE,
    PERSONAS,
    persona_client,
    persona_user,
)

VIEW, CASEWORK = Permission.FINANCIAL_AID_VIEW, Permission.FINANCIAL_AID_CASEWORK
GRANTORS = Permission.FINANCIAL_AID_GRANTORS

GRANTOR = GrantorOut(
    key="regional_fund", name="Regional Fund", pays_after_camp_aid=False, retired_at="", descriptions=[]
)
PLACE_BODY = {"placements": [{"transaction_cm_id": 9001, "person_cm_id": 1001}]}

COMMITMENT = CommitmentOut(
    id="com000000000001",
    year=2031,
    grantor_key="regional_fund",
    household_cm_id=100,
    person_cm_id=1001,
    session_cm_id=0,
    program_family="summer",
    amount=750.0,
    committed_on="2031-01-20",
    status="open",
    withdrawn_at="",
    note="",
)
COMMITMENT_BODY = {
    "grantor_key": "regional_fund",
    "household_cm_id": 100,
    "person_cm_id": 1001,
    "amount": "750",
    "committed_on": "2031-01-20",
}

# (method, url, json body, permission required, success status)
# `needs` is one permission, or a tuple of any-of permissions (owner ruling 2026-10-01: the grantor list).
ROUTES: list[tuple[str, str, dict[str, Any] | None, str | tuple[str, ...], int]] = [
    ("GET", "/api/financial-aid/grantors", None, (VIEW, GRANTORS), 200),
    ("GET", "/api/financial-aid/grantors?include_retired=true", None, (VIEW, GRANTORS), 200),
    ("GET", "/api/financial-aid/grantors?year=2031", None, (VIEW, GRANTORS), 200),
    ("GET", "/api/financial-aid/grants/2031", None, VIEW, 200),
    ("POST", "/api/financial-aid/grants/2031/placements", PLACE_BODY, CASEWORK, 200),
    ("POST", "/api/financial-aid/grants/2031/commitments", COMMITMENT_BODY, CASEWORK, 201),
    ("PUT", "/api/financial-aid/grants/2031/commitments/com000000000001", COMMITMENT_BODY, CASEWORK, 200),
    (
        "POST",
        "/api/financial-aid/grants/2031/commitments/com000000000001/withdraw",
        {"reason": "Declined"},
        CASEWORK,
        200,
    ),
]


def _client(persona: str = PERSONA_FINANCE) -> TestClient:
    from api.routers.financial_aid import router

    return persona_client(router, persona)


def _stub() -> Any:
    service = patch("api.routers.financial_aid.GrantsService").start().return_value
    service.list_grantors = AsyncMock(return_value=GrantorsResponse(grantors=[GRANTOR]))
    service.read = AsyncMock(
        return_value=GrantsResponse(year=2031, grants=[], needs_camper=[], unmapped=[], waiting=[], expected=[])
    )
    # Slice 3 ask 10: GET /grants/{year} reads through GrantsRegisterService; it serves the same stubbed read.
    patch("api.routers.financial_aid.GrantsRegisterService").start().return_value.read = service.read
    service.place = AsyncMock(return_value=PlaceGrantsOut(year=2031, placed=1, unchanged=0, operation_id="o" * 15))
    service.create_commitment = AsyncMock(return_value=COMMITMENT)
    service.save_commitment = AsyncMock(return_value=COMMITMENT)
    service.withdraw_commitment = AsyncMock(return_value=COMMITMENT)
    return service


@pytest.fixture(autouse=True)
def _stop_patches() -> Any:
    yield
    patch.stopall()


@pytest.mark.parametrize("persona", sorted(PERSONAS))
@pytest.mark.parametrize(("method", "url", "body", "needs", "ok"), ROUTES)
def test_permission_matrix(
    persona: str, method: str, url: str, body: dict[str, Any] | None, needs: str | tuple[str, ...], ok: int
) -> None:
    _stub()
    response = _client(persona).request(method, url, json=body)
    accepted = (needs,) if isinstance(needs, str) else needs
    expected = ok if any(n in PERSONAS[persona] for n in accepted) else 403
    assert response.status_code == expected, (persona, method, url, response.text)


@pytest.mark.parametrize(
    ("method", "url", "body", "needs", "ok"),
    [r for r in ROUTES if GRANTORS not in ((r[3],) if isinstance(r[3], str) else r[3])],
)
def test_development_reaches_no_family_level_grants_route(
    method: str, url: str, body: dict[str, Any] | None, needs: str | tuple[str, ...], ok: int
) -> None:
    """D57: development sees aggregates only, never a family's grants. The directory's read is the one exception
    (owner ruling 2026-10-01: financial_aid.grantors), proven below; its writes are Money › Funders' /funds routes."""
    _stub()
    assert _client(PERSONA_DEVELOPMENT).request(method, url, json=body).status_code == 403


GRANTOR_READS = [r for r in ROUTES if r[3] == (VIEW, GRANTORS)]


@pytest.mark.parametrize("persona", [PERSONA_DEVELOPMENT, "grantors_only"])
@pytest.mark.parametrize(("method", "url", "body", "needs", "ok"), GRANTOR_READS)
def test_grantors_without_view_read_the_grantor_list(
    persona: str, method: str, url: str, body: dict[str, Any] | None, needs: Any, ok: int
) -> None:
    """Owner ruling 2026-10-01: financial_aid.grantors alone reads the list it edits, contacts included."""
    _stub()
    if persona == "grantors_only":
        from api.routers.financial_aid import router

        app = FastAPI()
        app.include_router(router)
        user = persona_user(PERSONA_DEVELOPMENT)
        user.permissions = {GRANTORS}
        app.dependency_overrides[get_current_user] = lambda: user
        client = TestClient(app, raise_server_exceptions=False)
    else:
        assert VIEW not in PERSONAS[persona]
        client = _client(persona)
    assert client.request(method, url, json=body).status_code == ok


def test_the_directory_hides_retired_grantors_unless_asked() -> None:
    service = _stub()
    client = _client()
    assert client.get("/api/financial-aid/grantors").status_code == 200
    assert service.list_grantors.call_args.kwargs == {"include_retired": False}
    assert client.get("/api/financial-aid/grantors", params={"include_retired": "true"}).status_code == 200
    assert service.list_grantors.call_args.kwargs == {"include_retired": True}


def test_the_actor_is_the_callers_email() -> None:
    service = _stub()
    client = _client()
    client.post("/api/financial-aid/grants/2031/placements", json=PLACE_BODY)
    email = persona_user(PERSONA_FINANCE).email
    assert service.place.call_args.args[2] == email


@pytest.mark.parametrize(
    ("method", "url"),
    [
        ("POST", "/api/financial-aid/grantors"),
        ("PUT", "/api/financial-aid/grantors/regional_fund"),
        ("POST", "/api/financial-aid/grantors/regional_fund/retire"),
        ("POST", "/api/financial-aid/grantors/regional_fund/unretire"),
    ],
)
def test_the_old_directory_writes_are_gone(method: str, url: str) -> None:
    """Who-pays PR 3: the Funders tab's /funds routes create, rename, archive and restore a fund under the season lock,
    with the money check and the camp-side rules (§9). The old directory writes, which had neither, are removed; the
    directory is read-only, for the pickers."""
    _stub()
    body = {"key": "regional_fund", "name": "Regional Fund", "note": "n", "reason": "r"}
    assert _client().request(method, url, json=body).status_code in (404, 405)


def test_a_year_out_of_range_is_422() -> None:
    _stub()
    assert _client().get("/api/financial-aid/grants/1999").status_code == 422


def test_a_withdrawal_needs_a_reason() -> None:
    _stub()
    url = "/api/financial-aid/grants/2031/commitments/com000000000001/withdraw"
    assert _client().post(url, json={"reason": "  "}).status_code == 422


@pytest.mark.parametrize(
    ("method", "url", "body", "service_method"),
    [
        ("POST", "/api/financial-aid/grants/2031/placements", PLACE_BODY, "place"),
        ("POST", "/api/financial-aid/grants/2031/commitments", COMMITMENT_BODY, "create_commitment"),
    ],
)
def test_a_grants_write_that_lost_a_race_is_409_in_g6s_words(
    method: str, url: str, body: dict[str, Any], service_method: str
) -> None:
    """Slice 3 PR-B: a race is G6's conflict (nothing written; reload), never a 422 or a 500."""
    service = _stub()
    setattr(
        service, service_method, AsyncMock(side_effect=AidWriteConflictError(collection="aid_grantors", record_id=""))
    )
    response = _client().request(method, url, json=body)
    assert (response.status_code, response.json()["detail"]) == (409, CONFLICT_MESSAGE)


def test_the_directory_counts_a_season_only_when_asked() -> None:
    service = _stub()
    client = _client()
    assert client.get("/api/financial-aid/grantors", params={"year": "2031"}).status_code == 200
    assert service.list_grantors.call_args.kwargs == {"include_retired": False, "year": 2031}
    assert client.get("/api/financial-aid/grantors", params={"year": "1999"}).status_code == 422
