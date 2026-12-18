"""CS-5's award-type write and its preview: casework only, the caller as the actor, body validation, and the error
mapping (a refused type, season or round is a 422). Builds a bare FastAPI app (persona_client)."""

from __future__ import annotations

from typing import Any
from unittest.mock import AsyncMock, patch

import pytest

from api.schemas.financial_aid_decisions import AwardTypeIn, AwardTypePreviewIn, AwardTypePreviewOut, DecisionWriteOut
from api.services.financial_aid_decisions_service import DecisionNotFoundError, DecisionRefusedError
from bunking.rbac.permissions import Permission
from tests.unit.rbac.permission_personas import PERSONA_REGISTRAR, PERSONAS, persona_client, persona_user

REQ = "reqemma00000001"
WRITE = DecisionWriteOut(year=2027, written=1, unchanged=0, operation_id="o" * 15)
PREVIEW = AwardTypePreviewOut(round1_before=446.0, round1_after=1575.0, label="Full-cost program")
BODY = {"type_key": "full_cost_program", "note": "On the partner's list"}
WRITE_URL = f"/api/financial-aid/requests/{REQ}/award-type"
PREVIEW_URL = f"/api/financial-aid/requests/{REQ}/award-type/preview"


def _client(persona: str = PERSONA_REGISTRAR) -> Any:
    from api.routers.financial_aid import router

    return persona_client(router, persona)


def _stub() -> Any:
    service = patch("api.routers.financial_aid.FinancialAidDecisionsService").start().return_value
    service.set_award_type = AsyncMock(return_value=WRITE)
    service.preview_award_type = AsyncMock(return_value=PREVIEW)
    return service


@pytest.fixture(autouse=True)
def _stop_patches() -> Any:
    yield
    patch.stopall()


@pytest.mark.parametrize("persona", sorted(PERSONAS))
@pytest.mark.parametrize(("url", "body"), [(WRITE_URL, BODY), (PREVIEW_URL, {"type_key": "full_cost_program"})])
def test_the_award_type_is_casework(persona: str, url: str, body: dict[str, Any]) -> None:
    _stub()
    expected = 200 if Permission.FINANCIAL_AID_CASEWORK in PERSONAS[persona] else 403
    assert _client(persona).post(url, json=body).status_code == expected, (persona, url)


def test_the_caller_is_the_actor_and_the_body_reaches_the_service() -> None:
    service = _stub()
    _client().post(WRITE_URL, json=BODY)
    email = persona_user(PERSONA_REGISTRAR).email
    assert service.set_award_type.call_args.args == (REQ, AwardTypeIn.model_validate(BODY), email)


def test_normal_tables_is_a_null_type_and_the_preview_body_reaches_the_service() -> None:
    service = _stub()
    client = _client()
    assert client.post(WRITE_URL, json={"type_key": None, "note": "Wrong camper"}).status_code == 200
    assert service.set_award_type.call_args.args[1].type_key is None
    client.post(PREVIEW_URL, json={"type_key": "full_cost_program"})
    assert service.preview_award_type.call_args.args == (REQ, AwardTypePreviewIn(type_key="full_cost_program"))


def test_a_note_is_required_by_the_body() -> None:
    _stub()
    assert _client().post(WRITE_URL, json={"type_key": "full_cost_program", "note": " "}).status_code == 422


@pytest.mark.parametrize(
    ("error", "status"), [(DecisionNotFoundError("no such request"), 404), (DecisionRefusedError("no"), 422)]
)
def test_the_errors_map_like_the_other_request_writes(error: Exception, status: int) -> None:
    service = _stub()
    service.set_award_type = AsyncMock(side_effect=error)
    service.preview_award_type = AsyncMock(side_effect=error)
    assert _client().post(WRITE_URL, json=BODY).status_code == status
    assert _client().post(PREVIEW_URL, json={"type_key": None}).status_code == status
