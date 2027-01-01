"""Session availability router — availability matrix endpoint."""

from fastapi import APIRouter, Depends, Query

from api.services.session_availability_service import SessionAvailabilityService
from api.utils.pb_error import PocketBaseRoute
from api.utils.session_metrics import DURATION_DESCRIPTION, WHOLE_TYPES_DESCRIPTION, SessionLength
from api.utils.validators import parse_summer_session_types, read_picked
from bunking.auth_middleware import AuthUser, get_current_user
from bunking.camp_time import pacific_today
from bunking.logging_config import get_logger

from ..schemas.session_availability import SessionAvailabilityResponse
from .metrics import _create_repository, compute_off_loop

logger = get_logger(__name__)

router = APIRouter(prefix="/api/metrics", tags=["metrics"], route_class=PocketBaseRoute)


@router.get("/session-availability", response_model=SessionAvailabilityResponse)
async def get_session_availability(
    year: int = Query(..., description="Year to get availability for", ge=2000, le=2100),
    session_types: str | None = Query(
        "main,embedded,ag,quest",
        description="Comma-separated session types to filter (default: summer camp sessions)",
    ),
    session_cm_id: list[int] | None = Query(
        None,
        description="Filter to specific sessions (repeat it for several) by CampMinder ID. AG sessions with matching parent_id are included.",
    ),
    duration: list[SessionLength] | None = Query(None, description=DURATION_DESCRIPTION),
    whole_types: str | None = Query(None, description=WHOLE_TYPES_DESCRIPTION),
    user: AuthUser = Depends(get_current_user),
) -> SessionAvailabilityResponse:
    """Get session availability matrix.

    Returns per-session, per-gender enrollment counts, capacity,
    and availability status (open/limited/waitlist).
    """
    picked = read_picked(session_cm_id, duration, whole_types)

    type_filter = parse_summer_session_types(session_types)
    repository = _create_repository()
    service = SessionAvailabilityService(repository)
    return await compute_off_loop(
        repository,
        service.calculate_availability(
            year=year,
            session_types=type_filter,
            picked=picked,
            today=pacific_today(),
        ),
    )
