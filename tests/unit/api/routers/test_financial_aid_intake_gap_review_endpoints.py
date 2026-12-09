"""OD-19 gap rows' Mark Reviewed and its undo: casework permission, the closed-season gate, the service's arguments and
its refusals. Builds a bare FastAPI app rather than importing api.main (it poisons auth for the whole xdist run).
Fictional ids only."""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.schemas.financial_aid_form_intake import IntakeGapReviewOut
from api.services.financial_aid_casework_service import CaseworkValidationError
from bunking.auth_middleware import AuthUser, get_current_user
from bunking.rbac.permissions import Permission
from tests.unit.api.routers.test_financial_aid_closed_season_gate import _gated, _key, _write_routes
from tests.unit.rbac.permission_personas import (
    PERSONA_FINANCE,
    PERSONA_REGISTRAR,
    assert_persona_access,
    assert_requires_permission,
    persona_user,
)

JOHNSON, EMMA, WINTER, FAMILY_CAMP = 1000001, 1000011, 1000501, 1000202
URL = "/api/financial-aid/intake/2027/gaps/review"
BODY = {"household_cm_id": JOHNSON, "person_cm_id": EMMA, "session_cm_ids": [WINTER]}
QUERY: dict[str, Any] = {"household_cm_id": JOHNSON, "person_cm_id": EMMA, "session_cm_id": [WINTER, FAMILY_CAMP]}
OUT = IntakeGapReviewOut(
    year=2027, household_cm_id=JOHNSON, person_cm_id=EMMA, session_cm_ids=[WINTER], written=1, operation_id="o" * 15
)


def _stub() -> MagicMock:
    stub = MagicMock()
    stub.review = AsyncMock(return_value=OUT)
    stub.reopen = AsyncMock(return_value=OUT)
    return stub


@contextmanager
def _client(user: AuthUser, stub: MagicMock) -> Iterator[TestClient]:
    from api.routers import financial_aid

    app = FastAPI()
    app.include_router(financial_aid.router)
    app.dependency_overrides[get_current_user] = lambda: user
    with patch.object(financial_aid, "_gap_reviews", return_value=stub):
        yield TestClient(app)


def test_both_writes_need_casework() -> None:
    from api.routers import financial_aid as r

    assert_requires_permission(r.review_intake_gaps, Permission.FINANCIAL_AID_CASEWORK)
    assert_requires_permission(r.reopen_intake_gaps, Permission.FINANCIAL_AID_CASEWORK)


@pytest.mark.parametrize(
    ("method", "json", "params"), [("POST", BODY, None), ("DELETE", None, QUERY)], ids=["review", "undo"]
)
def test_exactly_the_casework_personas_get_through(method: str, json: Any, params: Any) -> None:
    from api.routers import financial_aid

    with patch.object(financial_aid, "_gap_reviews", return_value=_stub()):
        assert_persona_access(
            financial_aid.router, method, URL, allowed={PERSONA_REGISTRAR, PERSONA_FINANCE}, json=json, params=params
        )


@pytest.mark.parametrize("method", ["POST", "DELETE"])
def test_both_writes_are_refused_in_a_done_season(method: str) -> None:
    route = next(r for r in _write_routes() if _key(r) == (method, "/api/financial-aid/intake/{year}/gaps/review"))
    assert _gated(route)


def test_mark_reviewed_reaches_the_service_with_the_callers_email() -> None:
    stub = _stub()
    user = persona_user(PERSONA_REGISTRAR)
    with _client(user, stub) as client:
        response = client.post(URL, json=BODY)
    assert response.status_code == 200
    assert response.json()["written"] == 1
    stub.review.assert_awaited_once_with(2027, JOHNSON, EMMA, [WINTER], user.email)


def test_undo_reaches_the_service_with_every_session_named() -> None:
    stub = _stub()
    user = persona_user(PERSONA_FINANCE)
    with _client(user, stub) as client:
        response = client.delete(URL, params=QUERY)
    assert response.status_code == 200
    stub.reopen.assert_awaited_once_with(2027, JOHNSON, EMMA, [WINTER, FAMILY_CAMP], user.email)


def test_a_household_row_is_person_zero() -> None:
    stub = _stub()
    with _client(persona_user(PERSONA_REGISTRAR), stub) as client:
        response = client.post(URL, json={**BODY, "person_cm_id": 0, "session_cm_ids": [FAMILY_CAMP]})
    assert response.status_code == 200
    assert stub.review.await_args.args[2:4] == (0, [FAMILY_CAMP])


def test_a_session_that_is_not_a_gap_is_a_422() -> None:
    stub = _stub()
    stub.review = AsyncMock(side_effect=CaseworkValidationError("that session is not one of this row's gaps"))
    with _client(persona_user(PERSONA_REGISTRAR), stub) as client:
        response = client.post(URL, json=BODY)
    assert response.status_code == 422


@pytest.mark.parametrize(
    "body",
    [
        pytest.param({**BODY, "session_cm_ids": []}, id="no-session"),
        pytest.param({**BODY, "household_cm_id": 0}, id="no-household"),
        pytest.param({**BODY, "person_cm_id": -1}, id="negative-person"),
        pytest.param({**BODY, "session_cm_ids": [0]}, id="session-zero"),
    ],
)
def test_a_malformed_review_is_a_422_before_the_service(body: dict[str, Any]) -> None:
    stub = _stub()
    with _client(persona_user(PERSONA_REGISTRAR), stub) as client:
        assert client.post(URL, json=body).status_code == 422
    stub.review.assert_not_awaited()


def test_an_undo_naming_no_session_is_a_422() -> None:
    stub = _stub()
    with _client(persona_user(PERSONA_REGISTRAR), stub) as client:
        response = client.delete(URL, params={"household_cm_id": JOHNSON, "person_cm_id": EMMA})
    assert response.status_code == 422
    stub.reopen.assert_not_awaited()
