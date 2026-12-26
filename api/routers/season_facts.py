"""Season facts routes (#3236): the aid application deadline, edited on Manage > Registration.

Readable by whoever may edit it or see the Camperships rules; writable with registration.manage only, and refused
(409) once the camp's own Round 1 has posted (a grant's match alone does not count). Each save lands in Manage > Audit
Log under the person who made it.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, Request

from api.schemas.season_facts import AidDeadlineIn, SeasonFactsOut, SessionPricesIn
from api.services.financial_aid_rules_service import AidRulesRepository, FinancialAidRulesService
from api.services.season_facts_repository import Editor, SeasonFactsRepository
from api.services.season_facts_service import (
    PriceValidationError,
    SeasonFactsService,
    SeasonLockedError,
    approved_not_running,
)
from bunking.auth_middleware import AuthUser
from bunking.financial_aid.rules.season_facts import SessionPrice
from bunking.rbac.dependencies import require_any_permission, require_permission
from bunking.rbac.permissions import Permission

from ..dependencies import pb
from .metrics import invalidate_server_caches

router = APIRouter(prefix="/api/season-facts", tags=["season-facts"])

_Year = Annotated[int, Path(ge=2017, le=2100)]


def _editor(user: AuthUser, request: Request) -> Editor:
    return Editor(email=user.email, ip=request.client.host if request.client else "")


def _service(editor: Editor | None = None) -> SeasonFactsService:
    # `editor` is who a save is logged as; a read has none.
    # A price write clears the same caches the deadline's config hook does (None names no sync, so everything that
    # reads camp_sessions clears).
    # Which sessions are not running reads the RAW approved cost rules (not season facts), so a
    # registrar without the aid view permission still gets the rows.
    rules = FinancialAidRulesService(AidRulesRepository(pb, read_only=True))
    return SeasonFactsService(
        SeasonFactsRepository(pb, editor),
        invalidate=lambda: invalidate_server_caches(None),
        not_running=lambda year: approved_not_running(rules, year),
    )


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
    request: Request,
    user: AuthUser = Depends(require_permission(Permission.REGISTRATION_MANAGE)),
) -> SeasonFactsOut:
    try:
        return await _service(_editor(user, request)).set_deadline(year, body.application_deadline)
    except SeasonLockedError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


def _money(value: int | None) -> Decimal | None:
    return None if value is None else Decimal(value)


@router.put("/{year}/session-prices", response_model=SeasonFactsOut)
async def set_session_prices(
    year: _Year,
    body: SessionPricesIn,
    request: Request,
    user: AuthUser = Depends(require_permission(Permission.REGISTRATION_MANAGE)),
) -> SeasonFactsOut:
    prices = [
        SessionPrice(
            cm_id=p.cm_id,
            price=_money(p.price),
            family_rate_standard=_money(p.family_rate_standard),
            family_rate_infant=_money(p.family_rate_infant),
        )
        for p in body.prices
    ]
    try:
        return await _service(_editor(user, request)).set_prices(year, prices)
    except SeasonLockedError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except PriceValidationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
