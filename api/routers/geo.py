"""
Geo Router - Geographic data management endpoints.

This router provides endpoints for:
- Viewing gaps in geographic data (missing coordinates)
- Searching canonical entries with source metadata
- Inspecting raw value sources for a canonical name
- Saving choices about names, and spots
- Listing the choices staff saved about names, and undoing one
- The hand-saved spots the Geographic map draws
"""

from collections.abc import Awaitable
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pocketbase.errors import ClientResponseError
from starlette.responses import Response

from api.constants.geo import GeoCategory
from api.utils.pb_error import PocketBaseRoute, pb_error_to_http
from api.utils.session_metrics import DURATION_DESCRIPTION, WHOLE_TYPES_DESCRIPTION, SessionLength
from api.utils.validators import parse_summer_session_types, read_picked
from bunking.auth_middleware import AuthUser, get_current_user
from bunking.pb_ids import PBRecordId
from bunking.rbac.dependencies import require_permission
from bunking.rbac.permissions import Permission

from ..dependencies import pb
from ..schemas.geo import (
    ApproveRequest,
    BatchResolveResponse,
    CanonicalSearchResponse,
    GapsResponse,
    MergeRequest,
    MergeResponse,
    OverrideCreate,
    OverrideResponse,
    PlaceCoords,
    RejectRequest,
    RejectResponse,
    SavedNameItem,
    SourcesResponse,
    UndoSavedNameRequest,
)
from ..services.geo_saved_names import SavedNameChangedError, SavedNameGoneError
from ..services.geo_service import GeoService
from ..services.other_answers import places_for
from ..services.season_facts_repository import Editor

router = APIRouter(prefix="/api/geo", tags=["geo"], route_class=PocketBaseRoute)


def _get_service() -> GeoService:
    """Create a GeoService instance with the shared PocketBase client."""
    return GeoService(pb)


def _editor(request: Request, user: AuthUser) -> Editor:
    """Who a choice is logged as."""
    return Editor(email=user.email, ip=request.client.host if request.client else "")


# What the page says about a field that PocketBase does not take (pb_migrations/1500000065_geo_overrides.js).
_WRONG_FIELD = {
    "lat": "A latitude is a number from -90 to 90.",
    "lng": "A longitude is a number from -180 to 180.",
    "city": "The city is too long.",
    "state": "The state is too long.",
    **dict.fromkeys(("canonical_name", "raw_value", "merged_into"), "The name is empty or too long."),
}


async def _saved[T](save: Awaitable[T]) -> T:
    """What `save` answers. Every save on Geo Data goes through here, so a refusal by PocketBase keeps its status and
    says why in a sentence for staff. As a 500 it read as a fault that would pass."""
    try:
        return await save
    except ClientResponseError as exc:
        refused = pb_error_to_http(exc)
        if refused.status_code == 400:
            fields = exc.data.get("data") or {}
            words = next((words for field, words in _WRONG_FIELD.items() if field in fields), None)
            if not fields and "/api/custom/geo/" in exc.url:  # pocketbase/geonames words its refusals for staff
                words = exc.data.get("message")
            refused.detail = words or "It can't be saved as it is."
        elif refused.status_code == 404:
            refused.detail = "It isn't there any more. Reload the page."
        raise refused from exc


# ============================================================================
# Gaps Endpoint
# ============================================================================


@router.get("/gaps", response_model=GapsResponse)
async def get_gaps(
    category: GeoCategory = Query(..., description="Category: city, school, or congregation"),
    year: int = Query(..., description="Year scope (e.g. 2025)", ge=2000, le=2100),
    active_only: bool = Query(False, description="Filter to active enrolled attendees only"),
    session_types: str | None = Query(None, description="Comma-separated session types (e.g. main,embedded,ag)"),
    session_cm_id: list[int] | None = Query(None, description="Specific session CampMinder ID; repeat it for several"),
    duration: list[SessionLength] | None = Query(None, description=DURATION_DESCRIPTION),
    whole_types: str | None = Query(None, description=WHOLE_TYPES_DESCRIPTION),
    user: AuthUser = Depends(require_permission(Permission.METRICS_GEO)),
) -> GapsResponse:
    """Get three-tier gap classification for normalized values missing coordinates."""
    picked = read_picked(session_cm_id, duration, whole_types)

    service = _get_service()
    types_list = parse_summer_session_types(session_types)
    return await service.get_gaps(category, year, active_only, types_list, picked)


# ============================================================================
# Canonical Search Endpoint
# ============================================================================


@router.get("/canonicals", response_model=CanonicalSearchResponse)
async def search_canonicals(
    category: GeoCategory = Query(..., description="Category: city, school, or congregation"),
    q: str = Query("", description="Search query (case-insensitive substring match). Empty returns in-use entries."),
    year: int = Query(..., description="Year scope (e.g. 2025)", ge=2000, le=2100),
    in_use: bool = Query(False, description="If true, only return names on a sign-up this year, whatever its status"),
    active_only: bool = Query(False, description="Filter to active enrolled attendees only"),
    session_types: str | None = Query(None, description="Comma-separated session types (e.g. main,embedded,ag)"),
    session_cm_id: list[int] | None = Query(None, description="Specific session CampMinder ID; repeat it for several"),
    duration: list[SessionLength] | None = Query(None, description=DURATION_DESCRIPTION),
    whole_types: str | None = Query(None, description=WHOLE_TYPES_DESCRIPTION),
    user: AuthUser = Depends(require_permission(Permission.METRICS_GEO)),
) -> CanonicalSearchResponse:
    """Search canonical entries by name, city, or state."""
    picked = read_picked(session_cm_id, duration, whole_types)

    service = _get_service()
    types_list = parse_summer_session_types(session_types)
    return await service.search_canonicals(
        category,
        q,
        year,
        in_use_only=in_use,
        active_only=active_only,
        session_types=types_list,
        picked=picked,
    )


# ============================================================================
# Source Inspection Endpoint
# ============================================================================


@router.get("/canonicals/{canonical_name:path}/sources", response_model=SourcesResponse)
async def get_sources(
    canonical_name: str,
    category: GeoCategory = Query(..., description="Category: city, school, or congregation"),
    year: int = Query(..., description="Year scope (e.g. 2025)", ge=2000, le=2100),
    active_only: bool = Query(False, description="Filter to active enrolled attendees only"),
    session_types: str | None = Query(None, description="Comma-separated session types (e.g. main,embedded,ag)"),
    session_cm_id: list[int] | None = Query(None, description="Specific session CampMinder ID; repeat it for several"),
    duration: list[SessionLength] | None = Query(None, description=DURATION_DESCRIPTION),
    whole_types: str | None = Query(None, description=WHOLE_TYPES_DESCRIPTION),
    user: AuthUser = Depends(require_permission(Permission.METRICS_GEO)),
) -> SourcesResponse:
    """Get raw value variants that map to a canonical name."""
    picked = read_picked(session_cm_id, duration, whole_types)

    service = _get_service()
    types_list = parse_summer_session_types(session_types)
    return await service.get_sources(
        category,
        canonical_name,
        year,
        active_only,
        types_list,
        picked,
    )


# ============================================================================
# Batch Resolve Coords Endpoint
# ============================================================================


@router.post("/batch-resolve-coords", response_model=BatchResolveResponse)
async def batch_resolve_coords(
    category: GeoCategory = Query(..., description="Category: city, school, or congregation"),
    year: int = Query(..., description="Year scope (e.g. 2025)", ge=2000, le=2100),
    user: AuthUser = Depends(require_permission(Permission.METRICS_GEO)),
) -> BatchResolveResponse:
    """Batch auto-resolve coordinates for unambiguous canonical entries."""
    service = _get_service()
    result = await _saved(service.batch_resolve_coords(category, year))
    return BatchResolveResponse(**result)


# ============================================================================
# Override CRUD Endpoints
# ============================================================================


@router.get("/overrides", response_model=list[OverrideResponse])
async def list_overrides(
    category: GeoCategory = Query(..., description="Category: city, school, or congregation"),
    year: int = Query(..., description="Year scope (e.g. 2025)", ge=2000, le=2100),
    user: AuthUser = Depends(require_permission(Permission.METRICS_GEO)),
) -> list[OverrideResponse]:
    """List all geo overrides for a category and year."""
    service = _get_service()
    return await service.list_overrides(category, year)


@router.get("/place-coords", response_model=list[PlaceCoords])
async def get_place_coords(
    year: int = Query(..., description="Season; spots saved in earlier seasons carry over", ge=2000, le=2100),
    user: AuthUser = Depends(get_current_user),
) -> list[PlaceCoords]:
    """Name and spot of every place staff located by hand, and of each school whose name several towns have.

    Open to anyone signed in, like the Geographic page that draws them. The full rows
    (`/overrides`) need metrics.geo, and so does a synagogue's name that is a sentence about a family.
    """
    return await places_for(user, pb, year, await _get_service().place_coords(year))


@router.post("/overrides", response_model=OverrideResponse, status_code=201)
async def create_override(
    data: OverrideCreate,
    request: Request,
    user: AuthUser = Depends(require_permission(Permission.METRICS_GEO)),
) -> OverrideResponse:
    """Save a mapping, a new name or a spot. A choice about a name is written to the Audit Log."""
    service = _get_service()
    return await _saved(service.create_override(data, _editor(request, user)))


@router.patch("/overrides/{override_id}", response_model=OverrideResponse)
async def update_override(
    override_id: PBRecordId,
    data: dict[str, Any],
    user: AuthUser = Depends(require_permission(Permission.METRICS_GEO)),
) -> OverrideResponse:
    """Update an existing geo override."""
    service = _get_service()
    return await _saved(service.update_override(override_id, data))


# ============================================================================
# Saved Names (what staff chose about names, and Undo)
# ============================================================================


@router.get("/saved-names", response_model=list[SavedNameItem])
async def list_saved_names(
    category: GeoCategory = Query(..., description="Category: city, school, or congregation"),
    year: int = Query(..., description="Season viewed; choices saved in earlier seasons still hold", ge=2000, le=2100),
    user: AuthUser = Depends(require_permission(Permission.METRICS_GEO)),
) -> list[SavedNameItem]:
    """The choices staff saved about names, newest first, each with what undoing it changes."""
    return await _get_service().list_saved_names(category, year)


@router.post("/saved-names/{override_id}/undo", status_code=204)
async def undo_saved_name(
    override_id: PBRecordId,
    body: UndoSavedNameRequest,
    request: Request,
    user: AuthUser = Depends(require_permission(Permission.METRICS_GEO)),
) -> Response:
    """Undo one saved choice about a name. Campers' names follow at the next sync. Written to the Audit Log."""
    try:
        await _saved(_get_service().undo_saved_name(override_id, body.becomes, _editor(request, user)))
    except SavedNameGoneError as exc:
        raise HTTPException(status_code=404, detail="This was already undone") from exc
    except SavedNameChangedError as exc:
        raise HTTPException(status_code=409, detail="This name was changed again since the list loaded") from exc
    return Response(status_code=204)


# ============================================================================
# Canonical Action Endpoints (Merge, Approve, Reject)
# ============================================================================


@router.post("/canonicals/{canonical_name:path}/merge")
async def merge_canonical(
    canonical_name: str,
    body: MergeRequest,
    request: Request,
    user: AuthUser = Depends(require_permission(Permission.METRICS_GEO)),
) -> MergeResponse:
    """Merge one canonical into another, reassigning all mappings. Written to the Audit Log, as the two below are."""
    count = await _saved(
        _get_service().merge_canonical(canonical_name, body.target, body.category, body.year, _editor(request, user))
    )
    return MergeResponse(merged_count=count)


@router.post("/canonicals/{canonical_name:path}/approve")
async def approve_suggested(
    canonical_name: str,
    body: ApproveRequest,
    request: Request,
    user: AuthUser = Depends(require_permission(Permission.METRICS_GEO)),
) -> dict[str, str]:
    """Save that a name is right as it is. A town gets its spot on the map with it, if the lookup finds one."""
    await _saved(
        _get_service().approve_suggested(
            canonical_name, body.category, body.year, _editor(request, user), body.city, body.state, body.country
        )
    )
    return {"status": "approved"}


@router.post("/canonicals/{canonical_name:path}/reject")
async def reject_suggested(
    canonical_name: str,
    body: RejectRequest,
    request: Request,
    user: AuthUser = Depends(require_permission(Permission.METRICS_GEO)),
) -> RejectResponse:
    """Reject a suggested canonical by dissolving its cluster."""
    count = await _saved(
        _get_service().reject_suggested(canonical_name, body.category, body.year, _editor(request, user))
    )
    return RejectResponse(dissolved_count=count)
