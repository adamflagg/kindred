"""Season facts routes (#3236): the aid application deadline, edited on Manage > Registration.

Readable by whoever may edit it or see the Camperships rules; writable with registration.manage only, and refused
(409) once the season's Round 1 has posted.
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path

from api.schemas.season_facts import AidDeadlineIn, SeasonFactsOut
from api.services.season_facts_repository import SeasonFactsRepository
from api.services.season_facts_service import SeasonFactsService, SeasonLockedError
from bunking.auth_middleware import AuthUser
from bunking.rbac.dependencies import require_any_permission, require_permission
from bunking.rbac.permissions import Permission

from ..dependencies import pb

router = APIRouter(prefix="/api/season-facts", tags=["season-facts"])

_Year = Annotated[int, Path(ge=2017, le=2100)]


def _service() -> SeasonFactsService:
    return SeasonFactsService(SeasonFactsRepository(pb))


@router.get("/{year}", response_model=SeasonFactsOut)
async def read_season_facts(
    year: _Year,
    user: AuthUser = Depends(require_any_permission(Permission.REGISTRATION_MANAGE, Permission.FINANCIAL_AID_VIEW)),
) -> SeasonFactsOut:
    return await _service().read(year)


@router.put("/{year}/aid-deadline", response_model=SeasonFactsOut)
async def set_aid_deadline(
    year: _Year,
    body: AidDeadlineIn,
    user: AuthUser = Depends(require_permission(Permission.REGISTRATION_MANAGE)),
) -> SeasonFactsOut:
    try:
        return await _service().set_deadline(year, body.application_deadline)
    except SeasonLockedError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
