"""Season facts routes (#3236): the aid application deadline, the session fees, the sessions' short names and which
sessions camp cancelled, edited on Manage > Registration.

Readable by whoever may edit it or see the Camperships rules; writable with registration.manage only. The deadline and
the fees already set are refused (409) once the camp's own Round 1 has posted (a grant's match alone does not count).
Each save lands in Manage > Audit Log under the person who made it.
"""

from __future__ import annotations

from decimal import Decimal
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Path, Request

from api.schemas.season_facts import (
    AidDeadlineIn,
    SeasonCancellationsIn,
    SeasonCancellationsOut,
    SeasonFactsOut,
    SeasonSessionNamesIn,
    SeasonSessionNamesOut,
    SessionNamesRow,
    SessionPricesIn,
)
from api.services.financial_aid_rules_service import AidRulesRepository, FinancialAidRulesService
from api.services.season_cancellations_service import (
    CancellationError,
    SeasonCancellationsRepository,
    SeasonCancellationsService,
)
from api.services.season_facts_repository import Editor, SeasonFactsRepository
from api.services.season_facts_service import (
    PriceValidationError,
    SeasonFactsService,
    SeasonLockedError,
    approved_not_running,
)
from api.services.session_names_service import SessionNamesRepository, SessionNamesService
from api.utils.pb_error import PocketBaseRoute
from bunking.auth_middleware import AuthUser
from bunking.financial_aid.rules.season_facts import SessionPrice
from bunking.rbac.dependencies import require_any_permission, require_permission
from bunking.rbac.permissions import Permission
from bunking.session_names import Names, SessionNamesError

from ..dependencies import pb
from .metrics import invalidate_server_caches

router = APIRouter(prefix="/api/season-facts", tags=["season-facts"], route_class=PocketBaseRoute)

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


def _names_service() -> SessionNamesService:
    return SessionNamesService(SessionNamesRepository(pb))


@router.get("/{year}/session-names", response_model=SeasonSessionNamesOut)
async def read_session_names(
    year: _Year,
    user: AuthUser = Depends(require_permission(Permission.REGISTRATION_MANAGE)),
) -> SeasonSessionNamesOut:
    """The season's sessions with what each one's two boxes hold; one with a blank short name still needs one."""
    return SeasonSessionNamesOut(
        year=year,
        names=[
            SessionNamesRow(
                cm_id=b.session.cm_id,
                name=b.session.name,
                session_type=b.session.session_type,
                short_name=b.names.short,
                tiny_name=b.names.tiny,
                named_as=b.named_as,
            )
            for b in await _names_service().boxes(year)
        ],
    )


@router.put("/{year}/session-names", status_code=204)
async def set_session_names(
    year: _Year,
    body: SeasonSessionNamesIn,
    request: Request,
    user: AuthUser = Depends(require_permission(Permission.REGISTRATION_MANAGE)),
) -> None:
    """The short and tiny names of the sessions named here; every other session keeps its own. Round 1 locks no name."""
    names = {n.cm_id: Names(n.short_name, n.tiny_name) for n in body.names}
    if len(names) < len(body.names):
        raise HTTPException(status_code=422, detail="A session is named twice in this save.")
    try:
        await _names_service().save(year, names, _editor(user, request))
    except SessionNamesError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


def _cancellations_service() -> SeasonCancellationsService:
    # None names no sync, so every cache clears: figures, weekends, graphs and aid all leave a cancelled session out.
    return SeasonCancellationsService(
        SeasonCancellationsRepository(pb), invalidate=lambda: invalidate_server_caches(None)
    )


@router.get("/{year}/cancelled-sessions", response_model=SeasonCancellationsOut)
async def read_cancelled_sessions(
    year: _Year,
    user: AuthUser = Depends(require_permission(Permission.REGISTRATION_MANAGE)),
) -> SeasonCancellationsOut:
    """Every session of the season with its mark and how many people are still enrolled."""
    return await _cancellations_service().read(year)


@router.put("/{year}/cancelled-sessions", status_code=204)
async def set_cancelled_sessions(
    year: _Year,
    body: SeasonCancellationsIn,
    request: Request,
    user: AuthUser = Depends(require_permission(Permission.REGISTRATION_MANAGE)),
) -> None:
    """Mark the sessions named here as cancelled by camp, or take the mark off; every other session keeps its own."""
    marks = {s.cm_id: s.cancelled for s in body.sessions}
    if len(marks) < len(body.sessions):
        raise HTTPException(status_code=422, detail="A session is named twice in this save.")
    try:
        await _cancellations_service().save(year, marks, _editor(user, request))
    except CancellationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
