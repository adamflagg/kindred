"""
Geo Router - Geographic data management endpoints.

This router provides endpoints for:
- Viewing gaps in geographic data (missing coordinates)
- Searching canonical entries with source metadata
- Inspecting raw value sources for a canonical name
- Managing geo overrides (CRUD)
- Listing the merges, mappings and renames staff saved, and undoing one
- The hand-saved spots the Geographic map draws
"""

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from starlette.responses import Response

from api.constants.geo import GeoCategory
from api.utils.session_metrics import DURATION_DESCRIPTION, SessionLength
from api.utils.validators import check_duration_session_exclusive, parse_summer_session_types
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
from ..services.season_facts_repository import Editor

router = APIRouter(prefix="/api/geo", tags=["geo"])


def _get_service() -> GeoService:
    """Create a GeoService instance with the shared PocketBase client."""
    return GeoService(pb)


# ============================================================================
# Gaps Endpoint
# ============================================================================


@router.get("/gaps", response_model=GapsResponse)
async def get_gaps(
    category: GeoCategory = Query(..., description="Category: city, school, or congregation"),
    year: int = Query(..., description="Year scope (e.g. 2025)", ge=2000, le=2100),
    active_only: bool = Query(False, description="Filter to active enrolled attendees only"),
    session_types: str | None = Query(None, description="Comma-separated session types (e.g. main,embedded,ag)"),
    session_cm_id: int | None = Query(None, description="Specific session CampMinder ID"),
    duration: SessionLength | None = Query(None, description=DURATION_DESCRIPTION),
    user: AuthUser = Depends(require_permission(Permission.METRICS_GEO)),
) -> GapsResponse:
    """Get three-tier gap classification for normalized values missing coordinates."""
    check_duration_session_exclusive(duration, session_cm_id)

    service = _get_service()
    types_list = parse_summer_session_types(session_types)
    return await service.get_gaps(category, year, active_only, types_list, session_cm_id, duration=duration)


# ============================================================================
# Canonical Search Endpoint
# ============================================================================


@router.get("/canonicals", response_model=CanonicalSearchResponse)
async def search_canonicals(
    category: GeoCategory = Query(..., description="Category: city, school, or congregation"),
    q: str = Query("", description="Search query (case-insensitive substring match). Empty returns in-use entries."),
    year: int = Query(..., description="Year scope (e.g. 2025)", ge=2000, le=2100),
    in_use: bool = Query(False, description="If true, only return entries with camper_count > 0"),
    active_only: bool = Query(False, description="Filter to active enrolled attendees only"),
    session_types: str | None = Query(None, description="Comma-separated session types (e.g. main,embedded,ag)"),
    session_cm_id: int | None = Query(None, description="Specific session CampMinder ID"),
    duration: SessionLength | None = Query(None, description=DURATION_DESCRIPTION),
    user: AuthUser = Depends(require_permission(Permission.METRICS_GEO)),
) -> CanonicalSearchResponse:
    """Search canonical entries by name, city, or state."""
    check_duration_session_exclusive(duration, session_cm_id)

    service = _get_service()
    types_list = parse_summer_session_types(session_types)
    return await service.search_canonicals(
        category,
        q,
        year,
        in_use_only=in_use,
        active_only=active_only,
        session_types=types_list,
        session_cm_id=session_cm_id,
        duration=duration,
    )


# ============================================================================
# Source Inspection Endpoint
# ============================================================================


@router.get("/canonicals/{canonical_name}/sources", response_model=SourcesResponse)
async def get_sources(
    canonical_name: str,
    category: GeoCategory = Query(..., description="Category: city, school, or congregation"),
    year: int = Query(..., description="Year scope (e.g. 2025)", ge=2000, le=2100),
    active_only: bool = Query(False, description="Filter to active enrolled attendees only"),
    session_types: str | None = Query(None, description="Comma-separated session types (e.g. main,embedded,ag)"),
    session_cm_id: int | None = Query(None, description="Specific session CampMinder ID"),
    duration: SessionLength | None = Query(None, description=DURATION_DESCRIPTION),
    user: AuthUser = Depends(require_permission(Permission.METRICS_GEO)),
) -> SourcesResponse:
    """Get raw value variants that map to a canonical name."""
    check_duration_session_exclusive(duration, session_cm_id)

    service = _get_service()
    types_list = parse_summer_session_types(session_types)
    return await service.get_sources(
        category,
        canonical_name,
        year,
        active_only,
        types_list,
        session_cm_id,
        duration=duration,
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
    result = await service.batch_resolve_coords(category, year)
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
    """Name and spot of every place staff located by hand.

    Open to anyone signed in, like the Geographic page that draws them. The full rows
    (`/overrides`) need metrics.geo.
    """
    return await _get_service().place_coords(year)


@router.post("/overrides", response_model=OverrideResponse, status_code=201)
async def create_override(
    data: OverrideCreate,
    user: AuthUser = Depends(require_permission(Permission.METRICS_GEO)),
) -> OverrideResponse:
    """Create a new geo override."""
    service = _get_service()
    return await service.create_override(data)


@router.patch("/overrides/{override_id}", response_model=OverrideResponse)
async def update_override(
    override_id: PBRecordId,
    data: dict[str, Any],
    user: AuthUser = Depends(require_permission(Permission.METRICS_GEO)),
) -> OverrideResponse:
    """Update an existing geo override."""
    service = _get_service()
    return await service.update_override(override_id, data)


@router.delete("/overrides/{override_id}", status_code=204)
async def delete_override(
    override_id: PBRecordId,
    user: AuthUser = Depends(require_permission(Permission.METRICS_GEO)),
) -> Response:
    """Delete a geo override."""
    service = _get_service()
    await service.delete_override(override_id)
    return Response(status_code=204)


# ============================================================================
# Saved Names (what staff merged, mapped or renamed, and Undo)
# ============================================================================


@router.get("/saved-names", response_model=list[SavedNameItem])
async def list_saved_names(
    category: GeoCategory = Query(..., description="Category: city, school, or congregation"),
    year: int = Query(..., description="Season viewed; choices saved in earlier seasons still hold", ge=2000, le=2100),
    user: AuthUser = Depends(require_permission(Permission.METRICS_GEO)),
) -> list[SavedNameItem]:
    """The merges, mappings and renames staff saved, newest first, each with what undoing it changes."""
    return await _get_service().list_saved_names(category, year)


@router.post("/saved-names/{override_id}/undo", status_code=204)
async def undo_saved_name(
    override_id: PBRecordId,
    body: UndoSavedNameRequest,
    request: Request,
    user: AuthUser = Depends(require_permission(Permission.METRICS_GEO)),
) -> Response:
    """Undo one saved merge, mapping or rename. Campers' names follow at the next sync. Written to the Audit Log."""
    editor = Editor(email=user.email, ip=request.client.host if request.client else "")
    try:
        await _get_service().undo_saved_name(override_id, body.becomes, editor)
    except SavedNameGoneError as exc:
        raise HTTPException(status_code=404, detail="This was already undone") from exc
    except SavedNameChangedError as exc:
        raise HTTPException(status_code=409, detail="This name was changed again since the list loaded") from exc
    return Response(status_code=204)


# ============================================================================
# Canonical Action Endpoints (Merge, Approve, Reject)
# ============================================================================


@router.post("/canonicals/{canonical_name}/merge")
async def merge_canonical(
    canonical_name: str,
    body: MergeRequest,
    _: None = Depends(require_permission(Permission.METRICS_GEO)),
    service: GeoService = Depends(_get_service),
) -> MergeResponse:
    """Merge one canonical into another, reassigning all mappings."""
    count = await service.merge_canonical(canonical_name, body.target, body.category, body.year)
    return MergeResponse(merged_count=count)


@router.post("/canonicals/{canonical_name}/approve")
async def approve_suggested(
    canonical_name: str,
    body: ApproveRequest,
    _: None = Depends(require_permission(Permission.METRICS_GEO)),
    service: GeoService = Depends(_get_service),
) -> dict[str, str]:
    """Approve a suggested canonical by creating a canonical override."""
    await service.approve_suggested(canonical_name, body.category, body.year, body.city, body.state, body.country)
    return {"status": "approved"}


@router.post("/canonicals/{canonical_name}/reject")
async def reject_suggested(
    canonical_name: str,
    body: RejectRequest,
    _: None = Depends(require_permission(Permission.METRICS_GEO)),
    service: GeoService = Depends(_get_service),
) -> RejectResponse:
    """Reject a suggested canonical by dissolving its cluster."""
    count = await service.reject_suggested(canonical_name, body.category, body.year)
    return RejectResponse(dissolved_count=count)
