"""Debug Router - Debug tools for pipeline analysis, Phase 1 AI parse iteration, and on-demand phase execution."""

import asyncio
import os
import re
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Query
from pocketbase.client import ClientResponseError  # type: ignore[attr-defined]

from api.utils.pb_error import PocketBaseRoute
from bunking.auth_middleware import AuthUser
from bunking.households.family_name import called_full_name
from bunking.logging_config import get_logger
from bunking.pb_ids import PBRecordId
from bunking.rbac.dependencies import require_admin
from bunking.sync.bunk_request_processor.core.models import ParseRequest
from bunking.sync.bunk_request_processor.data.data_access_context import DataAccessContext
from bunking.sync.bunk_request_processor.data.repositories.debug_parse_repository import (
    DebugParseRepository,
)
from bunking.sync.bunk_request_processor.debug.phase_runner import PHASE_ORDER, PhaseRunner
from bunking.sync.bunk_request_processor.debug.trace_collector import TraceCollector
from bunking.sync.bunk_request_processor.debug.trace_models import TraceData
from bunking.sync.bunk_request_processor.integration.batch_processor import BatchProcessor
from bunking.sync.bunk_request_processor.integration.original_requests_loader import (
    OriginalRequest,
    OriginalRequestsLoader,
)
from bunking.sync.bunk_request_processor.integration.provider_factory import ProviderFactory
from bunking.sync.bunk_request_processor.orchestrator import RequestOrchestrator
from bunking.sync.bunk_request_processor.prompts.loader import (
    clear_cache as clear_prompt_cache,
)
from bunking.sync.bunk_request_processor.services.context_builder import ContextBuilder
from bunking.sync.bunk_request_processor.services.phase1_debug_service import (
    Phase1DebugService,
    answers_being_read,
)
from bunking.sync.bunk_request_processor.services.phase1_parse_service import Phase1ParseService

from ..constants.collections import (
    ATTENDEES,
    DEBUG_PIPELINE_RUNS,
    DEBUG_PIPELINE_SUMMARY,
    DEBUG_PIPELINE_TRACES,
    ORIGINAL_BUNK_REQUESTS,
)
from ..constants.filters import ACTIVE_ENROLLED_FILTER
from ..dependencies import pb
from ..schemas.debug import (
    AnswersReadNowResponse,
    CamperGroupedRequests,
    ClearAnalysisResponse,
    DualSourceParseResult,
    FieldParseResult,
    GroupedRequestsResponse,
    OriginalRequestItem,
    OriginalRequestsListResponse,
    OriginalRequestsWithParseResponse,
    OriginalRequestWithStatus,
    ParseAnalysisDetailItem,
    ParseAnalysisItem,
    ParseAnalysisListResponse,
    ParsedIntent,
    ParseResultData,
    ParseResultWithSource,
    Phase1OnlyRequest,
    Phase1OnlyResponse,
    PromptContentResponse,
    PromptListItem,
    PromptListResponse,
    PromptUpdateRequest,
    PromptUpdateResponse,
    SourceFieldType,
)
from ..schemas.pipeline_debug import (
    PersonSearchItem,
    PersonSearchResponse,
    PhaseRunResponse,
    PinToggleResponse,
    PipelineRunItem,
    PipelineRunsResponse,
    PipelineSummaryItem,
    PipelineSummaryResponse,
    PipelineTraceItem,
    PipelineTraceResponse,
    PipelineTracesByCamperResponse,
    RunFromPhaseRequest,
    RunFullTraceRequest,
    RunPhase1Request,
    RunPhase2Request,
    RunPhase3Request,
)
from ..services.camp_calendar import default_season_year
from ..services.pb_read import pb_read, pb_read_all
from ..utils.cancelled import RUNNING_SIGN_UPS_FILTER
from ..utils.pb_error import pb_error_to_http
from ..utils.pb_filters import named_filter, pb_escape, words_of
from ..utils.retired import LIVE_FILTER
from ..utils.session_metrics import get_person_from_expand, get_session_from_expand

logger = get_logger(__name__)

router = APIRouter(prefix="/api/debug", tags=["debug"], route_class=PocketBaseRoute)


def _build_parsed_intent(intent: dict[str, Any]) -> ParsedIntent:
    """Build a ParsedIntent schema from a raw intent dict.

    Centralizes the repeated ParsedIntent construction pattern used
    across 8 call sites in this module.

    Args:
        intent: Dictionary with intent fields from AI parse results.

    Returns:
        ParsedIntent schema instance with defaults for missing fields.
    """
    return ParsedIntent(
        request_type=intent.get("request_type", "unknown"),
        target_name=intent.get("target_name"),
        keywords_found=intent.get("keywords_found", []),
        parse_notes=intent.get("parse_notes", ""),
        reasoning=intent.get("reasoning", ""),
        list_position=intent.get("list_position", 0),
        needs_clarification=intent.get("needs_clarification", False),
        temporal_info=intent.get("temporal_info"),
    )


# Prompts directory - relative to project root
PROMPTS_DIR = Path(__file__).parent.parent.parent / "config" / "prompts"

# Valid prompt name pattern (alphanumeric with underscores only)
VALID_PROMPT_NAME_PATTERN = re.compile(r"^[a-zA-Z0-9_]+$")


# Dependency functions for repository injection (mockable in tests)
def get_debug_parse_repository() -> DebugParseRepository:
    """Get a DebugParseRepository instance."""
    return DebugParseRepository(pb)


def get_original_requests_loader() -> OriginalRequestsLoader:
    """A loader for reading answers by ID, which needs no season. Its enrollments are not loaded: call
    for_year(answer.year) for those.
    """
    return OriginalRequestsLoader(pb, default_season_year())


async def get_phase1_debug_service() -> Phase1DebugService:
    """Get a Phase1DebugService instance.

    Note: This lazily creates the service with all dependencies.
    In production, you might want to cache this or use proper DI.
    """
    # Create AI provider from environment config. No reasoning summaries: this service's saved record
    # and response have no place for one, so asking would only spend output tokens.
    provider_factory = ProviderFactory()
    ai_service = provider_factory.create_from_env()

    # Create context builder
    context_builder = ContextBuilder()

    # Create batch processor
    batch_processor = BatchProcessor(ai_service)

    # Create Phase 1 service
    phase1_service = Phase1ParseService(
        ai_service=ai_service,
        context_builder=context_builder,
        batch_processor=batch_processor,
    )

    # Create debug dependencies
    debug_repo = get_debug_parse_repository()
    loader = get_original_requests_loader()

    # Get prompt version from environment or use default
    prompt_version = os.environ.get("PROMPT_VERSION", "v1.0.0")

    return Phase1DebugService(
        debug_repo=debug_repo,
        original_requests_loader=loader,
        phase1_service=phase1_service,
        prompt_version=prompt_version,
    )


def _loaded_loader(year: int, session_cm_ids: list[int] | None = None) -> OriginalRequestsLoader:
    """A loader that knows the season's enrollments. Waits for PocketBase: run it through `pb_read`."""
    loader = OriginalRequestsLoader(pb, year, session_cm_ids=session_cm_ids)
    loader.load_persons_cache()
    return loader


# AI-processed fields only (excludes socialize_with which is dropdown-based)
AI_PARSED_FIELDS = {"bunk_request_form", "staff_not_bunk_with", "bunking_notes", "internal_notes"}


def _load_ai_answers(
    year: int, session_cm_ids: list[int] | None, source_field: SourceFieldType | None
) -> list[OriginalRequest]:
    """A season's answers that the AI parses, of the campers enrolled in these sessions. A failed read raises."""
    loader = _loaded_loader(year)
    # limit=0 reads all of them
    records = loader.load_by_filter(session_cm_id=session_cm_ids, source_field=source_field, limit=0)
    return [r for r in records if r.field in AI_PARSED_FIELDS]


def _requester_name(answer: OriginalRequest) -> str:
    return called_full_name(answer.first_name, answer.preferred_name, answer.last_name)


def _answers_in_view(
    year: int | None,
    session_cm_ids: list[int] | None,
    source_field: SourceFieldType | None,
    search: str | None,
) -> list[str] | None:
    """The answers whose saved results a filter means, or None for every season's.

    Through the camper, by the same read as the page's list: a saved result carries no session, and a camper can be in
    two. CampMinder reuses session IDs, so a session or a name without a season means the current one.
    """
    if year is None:
        if session_cm_ids is None and search is None:
            return None
        year = default_season_year()
    name = (search or "").strip().lower()
    answers = _load_ai_answers(year, session_cm_ids, source_field)
    return [answer.id for answer in answers if name in _requester_name(answer).lower()]


@router.get("/parse-analysis", response_model=ParseAnalysisListResponse)
async def list_parse_analysis(
    year: int | None = Query(default=None, description="Filter by season", ge=2000, le=2100),
    session_cm_id: list[int] | None = Query(default=None, description="Filter by session CM ID(s)"),
    source_field: SourceFieldType | None = Query(default=None, description="Filter by source field"),
    search: str | None = Query(default=None, description="Filter by a part of the camper's name"),
    limit: int = Query(default=50, ge=1, le=500, description="Maximum results"),
    offset: int = Query(default=0, ge=0, description="Pagination offset"),
    user: AuthUser = Depends(require_admin),
) -> ParseAnalysisListResponse:
    """List Phase 1 parse analysis results.

    Returns cached debug results, sorted by creation time (newest first). A session means the
    results of the campers enrolled in it; pass its all-gender sessions along to include them.
    """
    debug_repo = get_debug_parse_repository()

    original_request_ids = await pb_read(_answers_in_view, year, session_cm_id, source_field, search)
    items, total = await pb_read(
        debug_repo.list_with_originals,
        limit=limit,
        offset=offset,
        original_request_ids=original_request_ids,
        source_field=source_field,
    )

    # Convert to response model
    response_items = []
    for item in items:
        # Convert parsed_intents to proper model
        parsed_intents = [_build_parsed_intent(intent) for intent in item.get("parsed_intents", [])]

        response_items.append(
            ParseAnalysisItem(
                id=item.get("id", ""),
                original_request_id=item.get("original_request_id", ""),
                requester_name=item.get("requester_name"),
                requester_cm_id=item.get("requester_cm_id"),
                source_field=item.get("source_field"),
                original_text=item.get("original_text"),
                parsed_intents=parsed_intents,
                is_valid=item.get("is_valid", True),
                error_message=item.get("error_message"),
                token_count=item.get("token_count"),
                processing_time_ms=item.get("processing_time_ms"),
                prompt_version=item.get("prompt_version"),
                created=_parse_pb_datetime(item.get("created")),
            )
        )

    return ParseAnalysisListResponse(items=response_items, total=total)


@router.get("/parse-analysis/{item_id}", response_model=ParseAnalysisDetailItem)
async def get_parse_analysis_detail(
    item_id: PBRecordId, user: AuthUser = Depends(require_admin)
) -> ParseAnalysisDetailItem:
    """Get detailed parse analysis result including raw AI response."""
    debug_repo = get_debug_parse_repository()
    item = await pb_read(debug_repo.get_by_id, item_id)

    if not item:
        raise HTTPException(status_code=404, detail="Parse analysis result not found")

    # Convert parsed_intents
    parsed_intents = [_build_parsed_intent(intent) for intent in item.get("parsed_intents", [])]

    return ParseAnalysisDetailItem(
        id=item.get("id", ""),
        original_request_id=item.get("original_request_id", ""),
        requester_name=item.get("requester_name"),
        requester_cm_id=item.get("requester_cm_id"),
        source_field=item.get("source_field"),
        original_text=item.get("original_text"),
        parsed_intents=parsed_intents,
        is_valid=item.get("is_valid", True),
        error_message=item.get("error_message"),
        token_count=item.get("token_count"),
        processing_time_ms=item.get("processing_time_ms"),
        prompt_version=item.get("prompt_version"),
        created=_parse_pb_datetime(item.get("created")),
        ai_raw_response=item.get("ai_raw_response"),
    )


@router.post("/parse-phase1-only", response_model=Phase1OnlyResponse)
async def parse_phase1_only(request: Phase1OnlyRequest, user: AuthUser = Depends(require_admin)) -> Phase1OnlyResponse:
    """Run Phase 1 parsing only on selected original_bunk_requests.

    This endpoint runs the AI parsing phase in isolation without
    name resolution (Phase 2) or disambiguation (Phase 3).

    Use this to:
    - Test prompt changes
    - Debug specific parsing issues
    - Iterate on AI prompt without running full pipeline
    """
    debug_service = await get_phase1_debug_service()

    results = await debug_service.parse_selected_records(
        request.original_request_ids,
        force_reparse=request.force_reparse,
    )

    # Calculate total tokens
    total_tokens = sum(r.get("token_count", 0) or 0 for r in results)

    # Convert to response model
    response_items = []
    for item in results:
        parsed_intents = [_build_parsed_intent(intent) for intent in item.get("parsed_intents", [])]

        response_items.append(
            ParseAnalysisItem(
                id=item.get("id", ""),
                original_request_id=item.get("original_request_id", ""),
                requester_name=item.get("requester_name"),
                requester_cm_id=item.get("requester_cm_id"),
                source_field=item.get("source_field"),
                original_text=item.get("original_text"),
                parsed_intents=parsed_intents,
                is_valid=item.get("is_valid", True),
                error_message=item.get("error_message"),
                token_count=item.get("token_count"),
                processing_time_ms=item.get("processing_time_ms"),
                prompt_version=item.get("prompt_version"),
                created=None,
            )
        )

    return Phase1OnlyResponse(results=response_items, total_tokens=total_tokens)


@router.get("/parse-phase1-only", response_model=AnswersReadNowResponse)
async def answers_read_now(user: AuthUser = Depends(require_admin)) -> AnswersReadNowResponse:
    """Which answers are being read now: what a page whose connection broke can't know by itself."""
    return AnswersReadNowResponse(original_request_ids=answers_being_read())


@router.delete("/parse-analysis/by-original/{original_request_id}", response_model=ClearAnalysisResponse)
async def clear_single_parse_analysis(
    original_request_id: PBRecordId, user: AuthUser = Depends(require_admin)
) -> ClearAnalysisResponse:
    """Clear debug parse result for a single original request.

    Args:
        original_request_id: ID of the original_bunk_requests record
    """
    debug_repo = get_debug_parse_repository()
    deleted = await asyncio.to_thread(debug_repo.delete_by_original_request, original_request_id)

    return ClearAnalysisResponse(deleted_count=1 if deleted else 0)


@router.delete("/parse-analysis", response_model=ClearAnalysisResponse)
async def clear_parse_analysis(
    year: int | None = Query(default=None, description="Filter by season", ge=2000, le=2100),
    session_cm_id: list[int] | None = Query(default=None, description="Filter by session CM ID(s)"),
    source_field: SourceFieldType | None = Query(default=None, description="Filter by source field"),
    search: str | None = Query(default=None, description="Filter by a part of the camper's name"),
    user: AuthUser = Depends(require_admin),
) -> ClearAnalysisResponse:
    """Clear debug parse analysis results.

    Without filters, clears ALL debug results, of every season.
    With filters, only clears what GET /parse-analysis lists for the same ones.
    """
    debug_repo = get_debug_parse_repository()

    original_request_ids = await pb_read(_answers_in_view, year, session_cm_id, source_field, search)

    if original_request_ids is not None or source_field is not None:
        deleted_count = await asyncio.to_thread(
            debug_repo.clear_by_filter,
            original_request_ids=original_request_ids,
            source_field=source_field,
        )
    else:
        # No filters - clear all
        deleted_count = await asyncio.to_thread(debug_repo.clear_all)

    if deleted_count < 0:
        logger.error("clear_parse_analysis: repository returned error sentinel (deleted_count=%d)", deleted_count)
        raise RuntimeError("debug_repo.clear returned error sentinel")

    return ClearAnalysisResponse(deleted_count=deleted_count)


@router.get("/original-requests", response_model=OriginalRequestsListResponse)
async def list_original_requests(
    year: int = Query(description="Year to filter by (required)", ge=2000, le=2100),
    session_cm_id: int | None = Query(default=None, description="Filter by session CM ID"),
    source_field: SourceFieldType | None = Query(default=None, description="Filter by source field"),
    limit: int = Query(default=50, ge=1, le=500, description="Maximum results"),
    user: AuthUser = Depends(require_admin),
) -> OriginalRequestsListResponse:
    """List original_bunk_requests for debug selection.

    Returns original requests that can be selected for Phase 1 parsing.
    Use this to browse available requests before running parse analysis.
    """
    # Create loader with specified year
    loader = await pb_read(_loaded_loader, year)

    records = await pb_read(
        loader.load_by_filter,
        session_cm_id=session_cm_id,
        source_field=source_field,
        limit=limit,
    )

    items = []
    for record in records:
        requester_name = _requester_name(record)

        items.append(
            OriginalRequestItem(
                id=record.id,
                requester_name=requester_name,
                requester_cm_id=record.requester_cm_id,
                source_field=record.field,
                original_text=record.content,
                year=record.year,
                processed=record.processed is not None,
            )
        )

    return OriginalRequestsListResponse(items=items, total=len(items))


@router.get("/original-requests/by-camper/{cm_id}", response_model=OriginalRequestsListResponse)
async def list_original_requests_by_camper(
    cm_id: int,
    year: int = Query(description="Camp year", ge=2000, le=2100),
    user: AuthUser = Depends(require_admin),
) -> OriginalRequestsListResponse:
    """List original_bunk_requests for a specific camper by CampMinder ID.

    Looks up the camper via attendees (enrollment is the source of truth,
    scoped by year) rather than persons directly. This ensures the correct
    year's person PB record is used for the original_bunk_requests join.
    """
    # Look up via attendees — enrollment is the source of truth (year-scoped)
    attendee_filter = f"year = {year} && {ACTIVE_ENROLLED_FILTER} && {LIVE_FILTER} && {RUNNING_SIGN_UPS_FILTER} && person.cm_id = {cm_id}"
    attendees = await pb_read(
        pb.collection(ATTENDEES).get_list, 1, 1, query_params={"filter": attendee_filter, "expand": "person"}
    )
    if not attendees.items:
        return OriginalRequestsListResponse(items=[], total=0)

    person = get_person_from_expand(attendees.items[0])
    if not person:
        return OriginalRequestsListResponse(items=[], total=0)
    person_pb_id = person.id

    # Query original_bunk_requests directly by requester relation + year
    pb_filter = f'requester = "{pb_escape(person_pb_id)}" && year = {year}'
    records = await pb_read_all(pb.collection(ORIGINAL_BUNK_REQUESTS), {"filter": pb_filter, "expand": "requester"})

    items = []
    for record in records:
        expand = getattr(record, "expand", {})
        expanded = expand.get("requester") if isinstance(expand, dict) else None
        requester_name = (
            called_full_name(expanded.first_name, expanded.preferred_name, expanded.last_name) if expanded else ""
        )

        items.append(
            OriginalRequestItem(
                id=record.id,
                requester_name=requester_name,
                requester_cm_id=cm_id,
                source_field=getattr(record, "field", ""),
                original_text=getattr(record, "content", ""),
                year=getattr(record, "year", year),
                processed=getattr(record, "processed", None) is not None,
            )
        )

    return OriginalRequestsListResponse(items=items, total=len(items))


@router.get("/search-persons", response_model=PersonSearchResponse)
async def search_persons(
    q: str = Query(min_length=1, description="Search query for first or last name"),
    year: int = Query(description="Camp year for enrollment filtering", ge=2000, le=2100),
    user: AuthUser = Depends(require_admin),
) -> PersonSearchResponse:
    """Search persons by name with autocomplete support.

    Every word typed is somewhere in the first name, the nickname or the last
    name of a camper enrolled in the given year. Returns up to 20 unique persons
    with their enrolled session CM IDs.
    """
    words = words_of(q)
    if not words:
        return PersonSearchResponse(items=[], total=0)

    # Query attendees directly — enrollment is the source of truth
    attendee_filter = " && ".join(
        [
            f"year = {year}",
            ACTIVE_ENROLLED_FILTER,
            LIVE_FILTER,
            RUNNING_SIGN_UPS_FILTER,
            *(named_filter(w, "person.") for w in words),
        ]
    )
    # Cap at 200 rows — enough for 20 unique persons × multiple sessions,
    # while bounding network/memory for broad queries like q=a.
    attendee_results = await pb_read(
        pb.collection(ATTENDEES).get_list,
        1,
        200,
        query_params={"filter": attendee_filter, "expand": "person,session"},
    )
    attendees = attendee_results.items

    # Group by person cm_id, collecting session CM IDs
    person_data: dict[int, PersonSearchItem] = {}
    for att in attendees:
        person = get_person_from_expand(att)
        session = get_session_from_expand(att)
        if not person:
            continue

        cm_id: int = getattr(person, "cm_id", 0)
        session_cm_id = getattr(session, "cm_id", 0) if session else 0
        if cm_id in person_data:
            if session_cm_id and session_cm_id not in person_data[cm_id].sessions:
                person_data[cm_id].sessions.append(session_cm_id)
        else:
            if len(person_data) >= 20:
                continue
            person_data[cm_id] = PersonSearchItem(
                cm_id=cm_id,
                first_name=getattr(person, "first_name", ""),
                last_name=getattr(person, "last_name", ""),
                preferred_name=getattr(person, "preferred_name", None),
                grade=getattr(person, "grade", None),
                sessions=[session_cm_id] if session_cm_id else [],
            )

    items = list(person_data.values())
    for item in items:
        item.sessions.sort()

    return PersonSearchResponse(items=items, total=len(items))


@router.get("/original-requests-with-parse-status", response_model=OriginalRequestsWithParseResponse)
async def list_original_requests_with_parse_status(
    year: int = Query(description="Year to filter by (required)", ge=2000, le=2100),
    session_cm_id: list[int] | None = Query(default=None, description="Filter by session CM ID(s)"),
    source_field: SourceFieldType | None = Query(default=None, description="Filter by source field"),
    limit: int = Query(default=100, ge=1, le=500, description="Maximum results"),
    user: AuthUser = Depends(require_admin),
) -> OriginalRequestsWithParseResponse:
    """List original_bunk_requests with their parse status flags.

    For each original request, indicates whether debug and/or production
    parse results exist. Use this to show the debug UI with status indicators.

    session_cm_id can be passed multiple times to filter by multiple sessions,
    e.g., ?session_cm_id=200&session_cm_id=201 to include main + AG sessions.
    """
    # Create loader with specified year
    loader = await pb_read(_loaded_loader, year)

    records = await pb_read(
        loader.load_by_filter,
        session_cm_id=session_cm_id,
        source_field=source_field,
        limit=limit,
    )

    debug_repo = get_debug_parse_repository()

    # Use batch status check for efficiency (2 queries instead of N*2)
    record_ids = [r.id for r in records]
    status_map = await pb_read(debug_repo.check_parse_status_batch, record_ids)

    items = []
    for record in records:
        requester_name = _requester_name(record)

        # Get status from batch result
        has_debug, has_production = status_map.get(record.id, (False, False))

        items.append(
            OriginalRequestWithStatus(
                id=record.id,
                requester_name=requester_name,
                requester_cm_id=record.requester_cm_id,
                source_field=record.field,
                original_text=record.content,
                year=record.year,
                has_debug_result=has_debug,
                has_production_result=has_production,
            )
        )

    return OriginalRequestsWithParseResponse(items=items, total=len(items))


@router.get("/original-requests-grouped", response_model=GroupedRequestsResponse)
async def list_original_requests_grouped(
    year: int = Query(description="Year to filter by (required)", ge=2000, le=2100),
    session_cm_id: list[int] | None = Query(default=None, description="Filter by session CM ID(s)"),
    source_field: SourceFieldType | None = Query(default=None, description="Filter by source field"),
    limit: int = Query(default=5000, ge=1, description="Maximum campers to return"),
    user: AuthUser = Depends(require_admin),
) -> GroupedRequestsResponse:
    """List original requests grouped by camper.

    Excludes socialize_with (not AI parsed).
    Each camper group contains all their AI-parseable fields.
    """
    ai_records = await pb_read(_load_ai_answers, year, session_cm_id, source_field)

    debug_repo = get_debug_parse_repository()

    # Use batch status check for efficiency
    record_ids = [r.id for r in ai_records]
    status_map = await pb_read(debug_repo.check_parse_status_batch, record_ids)

    # Group by camper (requester_cm_id) - build CamperGroupedRequests directly
    camper_groups: dict[int, CamperGroupedRequests] = {}
    for record in ai_records:
        cm_id = record.requester_cm_id
        if cm_id not in camper_groups:
            camper_groups[cm_id] = CamperGroupedRequests(
                requester_cm_id=cm_id,
                requester_name=_requester_name(record),
                fields=[],
            )

        has_debug, has_production = status_map.get(record.id, (False, False))
        camper_groups[cm_id].fields.append(
            FieldParseResult(
                original_request_id=record.id,
                source_field=record.field,
                original_text=record.content,
                has_debug_result=has_debug,
                has_production_result=has_production,
            )
        )

    # Apply camper limit
    items = list(camper_groups.values())[:limit]

    return GroupedRequestsResponse(items=items, total=len(items))


@router.post("/parse-results-batch", response_model=list[ParseResultWithSource])
async def get_parse_results_batch(
    original_request_ids: list[str],
    user: AuthUser = Depends(require_admin),
) -> list[ParseResultWithSource]:
    """Get Phase 1 parse results for multiple original requests in one call.

    This is optimized to use only 3 database queries regardless of how many
    IDs are requested, making it much faster than calling the single endpoint
    multiple times.

    Args:
        original_request_ids: List of original_bunk_requests record IDs

    Returns:
        List of ParseResultWithSource in the same order as input IDs
    """
    if not original_request_ids:
        return []

    debug_repo = get_debug_parse_repository()
    results_map = await pb_read(debug_repo.get_results_batch, original_request_ids)

    # Convert to response models, preserving input order
    responses: list[ParseResultWithSource] = []

    for rid in original_request_ids:
        data = results_map.get(rid, {})

        # Convert parsed_intents to proper model
        parsed_intents = [_build_parsed_intent(intent) for intent in data.get("parsed_intents", [])]

        responses.append(
            ParseResultWithSource(
                source=data.get("source", "none"),
                id=data.get("id"),
                parsed_intents=parsed_intents,
                is_valid=data.get("is_valid", True),
                error_message=data.get("error_message"),
                token_count=data.get("token_count"),
                processing_time_ms=data.get("processing_time_ms"),
                prompt_version=data.get("prompt_version"),
                created=_parse_pb_datetime(data.get("created")),
                original_request_id=data.get("original_request_id", rid),
                requester_name=data.get("requester_name", ""),
                requester_cm_id=data.get("requester_cm_id"),
                source_field=data.get("source_field", ""),
                original_text=data.get("original_text", ""),
            )
        )

    return responses


@router.post("/parse-results-batch-dual", response_model=list[DualSourceParseResult])
async def get_parse_results_batch_dual(
    original_request_ids: list[str],
    user: AuthUser = Depends(require_admin),
) -> list[DualSourceParseResult]:
    """Get BOTH debug and production parse results for multiple original requests.

    Unlike /parse-results-batch, this returns both sources separately,
    allowing the frontend to toggle between viewing debug and production results.

    Args:
        original_request_ids: List of original_bunk_requests record IDs

    Returns:
        List of DualSourceParseResult in the same order as input IDs
    """
    if not original_request_ids:
        return []

    debug_repo = get_debug_parse_repository()
    results_map = await pb_read(debug_repo.get_results_batch_dual, original_request_ids)

    # Convert to response models, preserving input order
    responses: list[DualSourceParseResult] = []

    for rid in original_request_ids:
        data = results_map.get(rid, {})

        # Convert debug_result if present
        debug_result_data: ParseResultData | None = None
        if data.get("debug_result"):
            dr = data["debug_result"]
            # Convert parsed_intents
            debug_intents = [_build_parsed_intent(intent) for intent in dr.get("parsed_intents", [])]

            debug_result_data = ParseResultData(
                id=dr.get("id"),
                parsed_intents=debug_intents,
                is_valid=dr.get("is_valid", True),
                error_message=dr.get("error_message"),
                token_count=dr.get("token_count"),
                processing_time_ms=dr.get("processing_time_ms"),
                prompt_version=dr.get("prompt_version"),
                created=_parse_pb_datetime(dr.get("created")),
            )

        # Convert production_result if present
        prod_result_data: ParseResultData | None = None
        if data.get("production_result"):
            pr = data["production_result"]
            # Convert parsed_intents
            prod_intents = [_build_parsed_intent(intent) for intent in pr.get("parsed_intents", [])]

            prod_result_data = ParseResultData(
                parsed_intents=prod_intents,
                is_valid=pr.get("is_valid", True),
            )

        responses.append(
            DualSourceParseResult(
                original_request_id=data.get("original_request_id", rid),
                requester_name=data.get("requester_name"),
                requester_cm_id=data.get("requester_cm_id"),
                source_field=data.get("source_field"),
                original_text=data.get("original_text"),
                has_debug=data.get("has_debug", False),
                has_production=data.get("has_production", False),
                debug_result=debug_result_data,
                production_result=prod_result_data,
            )
        )

    return responses


@router.get("/parse-result/{original_request_id}", response_model=ParseResultWithSource)
async def get_parse_result_with_fallback(
    original_request_id: PBRecordId, user: AuthUser = Depends(require_admin)
) -> ParseResultWithSource:
    """Get Phase 1 parse result for an original request with fallback.

    Priority:
    1. debug_parse_results (if exists) - returns source="debug"
    2. bunk_requests via bunk_request_sources (fallback) - returns source="production"
    3. Neither exists - returns source="none" with empty parsed_intents

    IMPORTANT: Original request data (requester_name, source_field, original_text)
    is ALWAYS loaded from original_bunk_requests, regardless of whether debug
    or production results exist.
    """
    # 1. ALWAYS load original request first to get base data
    loader = get_original_requests_loader()
    originals = await pb_read(loader.load_by_ids, [original_request_id])
    if not originals:
        raise HTTPException(status_code=404, detail="Original request not found")

    orig = originals[0]

    # Build base response from original request (always populated)
    requester_name = _requester_name(orig)

    # Base data from original request (always populated)
    base_original_request_id = original_request_id
    base_requester_name = requester_name
    base_requester_cm_id = orig.requester_cm_id
    base_source_field = orig.field
    base_original_text = orig.content

    debug_repo = get_debug_parse_repository()

    # 2. Check for debug result
    debug_result = await pb_read(debug_repo.get_by_original_request, original_request_id)
    if debug_result:
        # Convert parsed_intents to proper model
        parsed_intents = [_build_parsed_intent(intent) for intent in debug_result.get("parsed_intents", [])]

        return ParseResultWithSource(
            source="debug",
            id=debug_result.get("id"),
            parsed_intents=parsed_intents,
            is_valid=debug_result.get("is_valid", True),
            error_message=debug_result.get("error_message"),
            token_count=debug_result.get("token_count"),
            processing_time_ms=debug_result.get("processing_time_ms"),
            prompt_version=debug_result.get("prompt_version"),
            created=_parse_pb_datetime(debug_result.get("created")),
            original_request_id=base_original_request_id,
            requester_name=base_requester_name,
            requester_cm_id=base_requester_cm_id,
            source_field=base_source_field,
            original_text=base_original_text,
        )

    # 3. Fallback to production data
    production_result = await pb_read(debug_repo.get_production_fallback, original_request_id)
    if production_result:
        # Convert parsed_intents to proper model
        parsed_intents = [_build_parsed_intent(intent) for intent in production_result.get("parsed_intents", [])]

        return ParseResultWithSource(
            source="production",
            parsed_intents=parsed_intents,
            is_valid=production_result.get("is_valid", True),
            original_request_id=base_original_request_id,
            requester_name=base_requester_name,
            requester_cm_id=base_requester_cm_id,
            source_field=base_source_field,
            original_text=base_original_text,
        )

    # 4. Neither debug nor production exists - still include original data
    return ParseResultWithSource(
        source="none",
        parsed_intents=[],
        original_request_id=base_original_request_id,
        requester_name=base_requester_name,
        requester_cm_id=base_requester_cm_id,
        source_field=base_source_field,
        original_text=base_original_text,
    )


# ============================================================================
# Prompt Editor Endpoints
# ============================================================================


def _safe_prompt_path(name: str) -> Path:
    """Validate prompt name and return a safe file path via directory listing.

    Prevents path traversal by validating the name pattern and then locating
    the file through a directory glob rather than constructing a path from
    user input.
    """
    if not VALID_PROMPT_NAME_PATTERN.match(name):
        raise HTTPException(
            status_code=400,
            detail="Invalid prompt name. Only alphanumeric characters and underscores allowed.",
        )
    # Look up by listing the directory — avoids constructing a path from user input
    if PROMPTS_DIR.exists():
        for candidate in PROMPTS_DIR.glob("*.txt"):
            if candidate.stem == name:
                return candidate
    raise HTTPException(status_code=404, detail=f"Prompt '{name}' not found")


def _get_file_modified_at(path: Path) -> datetime | None:
    """Get file modification time as datetime."""
    try:
        mtime = path.stat().st_mtime
        return datetime.fromtimestamp(mtime, tz=UTC)
    except OSError:
        return None


@router.get("/prompts", response_model=PromptListResponse)
async def list_prompts(user: AuthUser = Depends(require_admin)) -> PromptListResponse:
    """List available prompt files.

    Returns all .txt files in the config/prompts directory.
    """
    if not PROMPTS_DIR.exists():
        return PromptListResponse(prompts=[])

    prompts = sorted(
        [
            PromptListItem(
                name=file_path.stem,
                filename=file_path.name,
                modified_at=_get_file_modified_at(file_path),
            )
            for file_path in PROMPTS_DIR.glob("*.txt")
        ],
        key=lambda p: p.name,
    )
    return PromptListResponse(prompts=prompts)


@router.get("/prompts/{name}", response_model=PromptContentResponse)
async def get_prompt(name: str, user: AuthUser = Depends(require_admin)) -> PromptContentResponse:
    """Get the content of a specific prompt file.

    Args:
        name: Prompt name (without .txt extension)
    """
    file_path = _safe_prompt_path(name)  # raises 404 if not found

    content = file_path.read_text(encoding="utf-8")
    modified_at = _get_file_modified_at(file_path)

    return PromptContentResponse(
        name=name,
        content=content,
        modified_at=modified_at,
    )


@router.put("/prompts/{name}", response_model=PromptUpdateResponse)
async def update_prompt(
    name: str, request: PromptUpdateRequest, user: AuthUser = Depends(require_admin)
) -> PromptUpdateResponse:
    """Update a prompt file's content.

    Args:
        name: Prompt name (without .txt extension)
        request: Request body with new content
    """
    file_path = _safe_prompt_path(name)  # raises 404 if not found

    # Write the new content
    file_path.write_text(request.content, encoding="utf-8")

    # Clear the prompt cache so the new content is used
    clear_prompt_cache()

    return PromptUpdateResponse(name=name, success=True)


# =============================================================================
# Pipeline Debug Endpoints — Runs, Traces, Summaries
# =============================================================================


def _parse_pb_datetime(value: Any) -> datetime | None:
    """A PocketBase time as an aware datetime; None when blank or unreadable.

    The PocketBase client hands `created` back in UTC with no zone, and a browser reads a time with no zone as its own.
    """
    if not value:
        return None
    try:
        moment = datetime.fromisoformat(str(value))
    except ValueError, TypeError:
        return None
    return moment if moment.tzinfo is not None else moment.replace(tzinfo=UTC)


def _pb_record_to_run_item(record: Any) -> PipelineRunItem:
    """Convert a PB debug_pipeline_runs record to a PipelineRunItem."""
    return PipelineRunItem(
        id=getattr(record, "id", ""),
        run_id=getattr(record, "run_id", ""),
        year=getattr(record, "year", 0),
        session=getattr(record, "session", ""),
        source_fields=getattr(record, "source_fields", []) or [],
        limit_param=getattr(record, "limit_param", 0),
        force=getattr(record, "force", False),
        trace_count=getattr(record, "trace_count", 0),
        status_breakdown=getattr(record, "status_breakdown", {}) or {},
        pinned=getattr(record, "pinned", False),
        created=_parse_pb_datetime(getattr(record, "created", None)),
    )


def _pb_record_to_summary_item(record: Any) -> PipelineSummaryItem:
    """Convert a PB debug_pipeline_summary record to a PipelineSummaryItem."""
    return PipelineSummaryItem(
        id=getattr(record, "id", "") or "",
        run_id=getattr(record, "run_id", "") or "",
        trace_id=getattr(record, "trace", "") or "",
        original_request_id=getattr(record, "original_request", "") or "",
        bunk_request_id=getattr(record, "bunk_request", None) or None,
        requester_cm_id=getattr(record, "requester_cm_id", 0) or 0,
        requester_name=getattr(record, "requester_name", "") or "",
        target_name=getattr(record, "target_name", "") or "",
        source_field=getattr(record, "source_field", "") or "",
        session_cm_id=getattr(record, "session_cm_id", 0) or 0,
        request_type=getattr(record, "request_type", "") or "",
        final_status=getattr(record, "final_status", "") or "",
        final_confidence=getattr(record, "final_confidence", 0.0) or 0.0,
        resolution_method=getattr(record, "resolution_method", "") or "",
        phase3_triggered=getattr(record, "phase3_triggered", None) is True,
        ai_reasoning_summary=getattr(record, "ai_reasoning_summary", "") or "",
        pre_p1_action=getattr(record, "pre_p1_action", "") or "",
        year=getattr(record, "year", 0) or 0,
        disposition_reason=getattr(record, "disposition_reason", "") or "",
        is_reciprocal=getattr(record, "is_reciprocal", None) is True,
    )


def _pb_record_to_trace_item(record: Any) -> PipelineTraceItem:
    """Convert a PB debug_pipeline_traces record to a PipelineTraceItem."""
    return PipelineTraceItem(
        id=getattr(record, "id", ""),
        run_id=getattr(record, "run_id", ""),
        original_request_id=getattr(record, "original_request", ""),
        requester_cm_id=getattr(record, "requester_cm_id", 0),
        year=getattr(record, "year", 0),
        session_cm_id=getattr(record, "session_cm_id", 0),
        source_field=getattr(record, "source_field", ""),
        trace_data=getattr(record, "trace_data", {}) or {},
        pinned=getattr(record, "pinned", False),
        created=_parse_pb_datetime(getattr(record, "created", None)),
    )


# Allowlists for PB filter injection prevention
VALID_RUN_ID_PATTERN = re.compile(r"^[0-9a-f]{32}$")
VALID_FINAL_STATUSES = {"RESOLVED", "PENDING", "DECLINED"}
VALID_RESOLUTION_METHODS = {
    # Resolution pipeline strategies
    "exact_match",
    "fuzzy_match",
    "phonetic_match",
    "school_disambiguation",
    # Phase 2 fast paths
    "prior_bunkmate_exact",
    "prior_bunkmate_first_name",
    "ai_id_validated",
    "ai_id_validated_normalized",
    "ai_id_partial_match",
    "ai_candidate_disambiguated",
    "staff_filtered",
    # Phase 3
    "ai_disambiguation",
    # Social graph
    "social_graph_auto",
    # Direct parse / special
    "age_preference",
    "placeholder",
    # Edge cases (can appear when resolution fails or is skipped)
    "age_preference_missing",
    "no_target_name",
    "no_resolution_needed",
    "no_resolution",
    "resolution_incomplete",
    "invalid_parse",
    "unresolved",
}
VALID_SOURCE_FIELDS = {
    "bunk_request_form",
    "staff_not_bunk_with",
    "bunking_notes",
    "internal_notes",
    "socialize_with",
}
VALID_PRE_P1_ACTIONS = {
    "parsed",
    "skipped_no_preference",
    "skipped_no_session",
    "skipped_already_processed",
    "skipped_staff",
    "socialize_direct_map",
}
VALID_CASCADE_PHASES = set(PHASE_ORDER)


def _validate_run_id(run_id: str) -> None:
    """Validate run_id matches expected UUID hex format to prevent PB filter injection."""
    if not VALID_RUN_ID_PATTERN.match(run_id):
        raise HTTPException(status_code=400, detail="Invalid run_id format")


def _validate_allowlist(value: str, allowlist: set[str], field_name: str) -> None:
    """Validate a string value against an allowlist to prevent PB filter injection."""
    if value not in allowlist:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid {field_name} value: '{value}'",
        )


@router.get("/pipeline-runs", response_model=PipelineRunsResponse)
async def list_pipeline_runs(
    user: AuthUser = Depends(require_admin),
) -> PipelineRunsResponse:
    """List all pipeline debug runs, newest first."""
    records = await pb_read_all(pb.collection(DEBUG_PIPELINE_RUNS), {"sort": "-created"})
    items = [_pb_record_to_run_item(r) for r in records]
    return PipelineRunsResponse(items=items, total=len(items))


@router.post("/pipeline-runs/{run_id}/pin", response_model=PinToggleResponse)
async def toggle_pipeline_run_pin(
    run_id: str,
    user: AuthUser = Depends(require_admin),
) -> PinToggleResponse:
    """Toggle the pinned status of a pipeline run."""
    _validate_run_id(run_id)
    # Find the run record by run_id
    records = await pb_read_all(pb.collection(DEBUG_PIPELINE_RUNS), {"filter": f'run_id = "{pb_escape(run_id)}"'})
    if not records:
        raise HTTPException(status_code=404, detail=f"Run '{run_id}' not found")

    record = records[0]
    current_pinned = getattr(record, "pinned", False)
    new_pinned = not current_pinned

    # Update the record
    await asyncio.to_thread(pb.collection(DEBUG_PIPELINE_RUNS).update, record.id, {"pinned": new_pinned})

    return PinToggleResponse(run_id=run_id, pinned=new_pinned)


@router.get("/pipeline-runs/{run_id}/summary", response_model=PipelineSummaryResponse)
async def get_pipeline_run_summary(
    run_id: str,
    page: int = Query(default=1, ge=1),
    per_page: int = Query(default=50, ge=1, le=500),
    final_status: str | None = Query(default=None),
    resolution_method: str | None = Query(default=None),
    source_field: str | None = Query(default=None),
    phase3_triggered: bool | None = Query(default=None),
    pre_p1_action: str | None = Query(default=None),
    session_cm_id: int | None = Query(default=None, ge=1),
    min_confidence: float | None = Query(default=None, ge=0.0, le=1.0),
    max_confidence: float | None = Query(default=None, ge=0.0, le=1.0),
    search: str | None = Query(default=None, max_length=100),
    fetch_all: bool = Query(default=False),
    user: AuthUser = Depends(require_admin),
) -> PipelineSummaryResponse:
    """Get summary rows for a run with PB-native filtering/pagination.

    When ``fetch_all=true``, returns every row for the run in a single
    response using PocketBase's ``get_full_list``, bypassing ``page`` and
    ``per_page``. This powers the client-side filter/sort/virtualized-scroll
    batch list UI (see PipelineBatchList.tsx). Server-side sort is fixed
    (``-final_confidence``) since the client re-sorts in memory anyway.
    """
    _validate_run_id(run_id)
    filter_parts = [f'run_id = "{pb_escape(run_id)}"']

    if final_status:
        _validate_allowlist(final_status, VALID_FINAL_STATUSES, "final_status")
        filter_parts.append(f'final_status = "{pb_escape(final_status)}"')
    if resolution_method:
        _validate_allowlist(resolution_method, VALID_RESOLUTION_METHODS, "resolution_method")
        filter_parts.append(f'resolution_method = "{pb_escape(resolution_method)}"')
    if source_field:
        _validate_allowlist(source_field, VALID_SOURCE_FIELDS, "source_field")
        filter_parts.append(f'source_field = "{pb_escape(source_field)}"')
    if phase3_triggered is not None:
        filter_parts.append(f"phase3_triggered = {'true' if phase3_triggered else 'false'}")
    if pre_p1_action:
        _validate_allowlist(pre_p1_action, VALID_PRE_P1_ACTIONS, "pre_p1_action")
        filter_parts.append(f'pre_p1_action = "{pb_escape(pre_p1_action)}"')
    if session_cm_id is not None:
        filter_parts.append(f"session_cm_id = {session_cm_id}")
    if min_confidence is not None:
        filter_parts.append(f"final_confidence >= {min_confidence}")
    if max_confidence is not None:
        filter_parts.append(f"final_confidence <= {max_confidence}")
    if search and search.strip():
        needle = search.strip()
        filter_parts.append(f'(requester_name ~ "{pb_escape(needle)}" || target_name ~ "{pb_escape(needle)}")')

    filter_str = " && ".join(filter_parts)

    if fetch_all:
        records = await pb_read_all(
            pb.collection(DEBUG_PIPELINE_SUMMARY), {"filter": filter_str, "sort": "-final_confidence"}
        )
        items = [_pb_record_to_summary_item(r) for r in records]
        return PipelineSummaryResponse(
            items=items,
            total=len(items),
            page=1,
            per_page=len(items) or 1,
        )

    result = await pb_read(
        pb.collection(DEBUG_PIPELINE_SUMMARY).get_list,
        page=page,
        per_page=per_page,
        # As `pb_read_all` orders ties: many rows share a confidence, and one at a page edge must not come back twice
        query_params={"filter": filter_str, "sort": "-final_confidence,@rowid,id"},
    )

    items = [_pb_record_to_summary_item(r) for r in result.items]
    return PipelineSummaryResponse(
        items=items,
        total=result.total_items,
        page=result.page,
        per_page=result.per_page,
    )


@router.get("/pipeline-traces/by-camper/{cm_id}", response_model=PipelineTracesByCamperResponse)
async def get_traces_by_camper(
    cm_id: int,
    user: AuthUser = Depends(require_admin),
) -> PipelineTracesByCamperResponse:
    """Get all traces for a camper across all runs."""
    records = await pb_read_all(
        pb.collection(DEBUG_PIPELINE_TRACES), {"filter": f"requester_cm_id = {cm_id}", "sort": "-created"}
    )
    items = [_pb_record_to_trace_item(r) for r in records]
    return PipelineTracesByCamperResponse(items=items, total=len(items))


@router.get("/pipeline-traces/{trace_id}", response_model=PipelineTraceResponse)
async def get_pipeline_trace(
    trace_id: PBRecordId,
    user: AuthUser = Depends(require_admin),
) -> PipelineTraceResponse:
    """Get full trace JSON for drill-down."""
    try:
        record = await pb_read(pb.collection(DEBUG_PIPELINE_TRACES).get_one, trace_id)
    except ClientResponseError as e:
        if e.status == 404:
            raise HTTPException(status_code=404, detail=f"Trace '{trace_id}' not found") from e
        raise pb_error_to_http(e) from e

    return PipelineTraceResponse(trace=_pb_record_to_trace_item(record))


# =============================================================================
# Pipeline Debug Endpoints — On-Demand Phase Execution
# =============================================================================


def _create_phase_runner(
    year: int = 2025,
    session_cm_ids: list[int] | None = None,
    trace_collector: TraceCollector | None = None,
) -> Any:
    """Create a PhaseRunner backed by a real orchestrator.

    This function is defined at module level so it can be patched in tests.
    Initializes a DataAccessContext and RequestOrchestrator, then wraps
    them in a PhaseRunner for on-demand phase execution.

    Args:
        year: Camp year for data context initialization.
        session_cm_ids: Session CM IDs to scope the orchestrator to.
        trace_collector: Optional TraceCollector for debug instrumentation.

    Returns:
        PhaseRunner instance (or mock in tests).
    """
    data_context = DataAccessContext(year=year)
    data_context.initialize_sync()
    orchestrator = RequestOrchestrator(
        year=year,
        session_cm_ids=session_cm_ids or [],
        data_context=data_context,
        trace_collector=trace_collector,
        reasoning_summary=True,
    )
    return PhaseRunner(orchestrator)


def _load_original_row(trace_record: Any, year: int) -> dict[str, Any]:
    """The row the nightly run would build for a trace's answer, for the session the trace was run for."""
    loader = _loaded_loader(year)
    originals = loader.load_by_ids([trace_record.original_request])
    return loader.build_row(originals, trace_record.session_cm_id) if originals else {}


def _load_trace_record(trace_id: str) -> Any:
    """Load a full PB trace record by ID.

    Args:
        trace_id: PocketBase record ID for the trace.

    Returns:
        The PocketBase record object.

    Raises:
        HTTPException: If trace not found.
    """
    try:
        return pb.collection(DEBUG_PIPELINE_TRACES).get_one(trace_id)
    except ClientResponseError as e:
        if e.status == 404:
            raise HTTPException(status_code=404, detail=f"Trace '{trace_id}' not found") from e
        raise pb_error_to_http(e) from e


def _load_trace_data(trace_id: str) -> dict[str, Any]:
    """Load trace_data JSON from a PB trace record.

    Args:
        trace_id: PocketBase record ID for the trace.

    Returns:
        The trace_data dict.

    Raises:
        HTTPException: If trace not found.
    """
    record = _load_trace_record(trace_id)
    return getattr(record, "trace_data", {}) or {}


# No screen calls run-phase1, 2 or 3: they are run by hand.
@router.post("/run-phase1", response_model=PhaseRunResponse)
async def run_phase1(
    body: RunPhase1Request,
    user: AuthUser = Depends(require_admin),
) -> PhaseRunResponse:
    """Run Phase 1 AI parsing on selected original_bunk_requests.

    Delegates to Phase1DebugService.parse_selected_records() which handles
    loading, parsing, and caching. Always dry-run — Phase 1 never writes
    bunk_requests to production.
    """
    try:
        debug_service = await get_phase1_debug_service()
        results = await debug_service.parse_selected_records(body.original_request_ids)
        # With the AI away it stops early, so a failed one is any that did not come back read
        parsed = {r["original_request_id"] for r in results if r["is_valid"]}

        return PhaseRunResponse(
            success=True,
            phase="phase1",
            dry_run=True,
            results={
                "parsed_count": len(parsed),
                "failed_count": len(set(body.original_request_ids) - parsed),
                "total_tokens": sum(r.get("token_count", 0) or 0 for r in results),
            },
        )
    except Exception:
        logger.exception("Phase 1 execution failed")
        return PhaseRunResponse(
            success=False,
            phase="phase1",
            dry_run=True,
            error="Phase execution failed",
        )


@router.post("/run-phase2", response_model=PhaseRunResponse)
async def run_phase2(
    body: RunPhase2Request,
    user: AuthUser = Depends(require_admin),
) -> PhaseRunResponse:
    """Run Phase 2 in isolation using prior Phase 1 output from a trace.

    Always dry-run — single phase re-runs never write to production.
    """
    # Load full trace record for year/session context
    trace_record = await pb_read(_load_trace_record, body.trace_id)
    trace_data_dict = getattr(trace_record, "trace_data", {}) or {}
    year = getattr(trace_record, "year", 2025)
    session_cm_id = getattr(trace_record, "session_cm_id", None)
    session_cm_ids = [session_cm_id] if session_cm_id else []

    try:
        trace_data = TraceData(**trace_data_dict)
        runner = await pb_read(_create_phase_runner, year=year, session_cm_ids=session_cm_ids)
        result = await runner.run_phase2(runner._reconstruct_parse_results_from_trace(trace_data))
        return PhaseRunResponse(
            success=True,
            phase="phase2",
            dry_run=True,
            results={"resolution_count": len(result)},
        )
    except Exception:
        logger.exception("Phase 2 execution failed")
        return PhaseRunResponse(
            success=False,
            phase="phase2",
            dry_run=True,
            error="Phase execution failed",
        )


@router.post("/run-phase3", response_model=PhaseRunResponse)
async def run_phase3(
    body: RunPhase3Request,
    user: AuthUser = Depends(require_admin),
) -> PhaseRunResponse:
    """Run Phase 3 in isolation using prior Phase 2 output from a trace.

    Always dry-run — single phase re-runs never write to production.
    """
    # Load full trace record for year/session context
    trace_record = await pb_read(_load_trace_record, body.trace_id)
    trace_data_dict = getattr(trace_record, "trace_data", {}) or {}
    year = getattr(trace_record, "year", 2025)
    session_cm_id = getattr(trace_record, "session_cm_id", None)
    session_cm_ids = [session_cm_id] if session_cm_id else []

    try:
        trace_data = TraceData(**trace_data_dict)
        runner = await pb_read(_create_phase_runner, year=year, session_cm_ids=session_cm_ids)
        result = await runner.run_phase3(runner._reconstruct_ambiguous_from_trace(trace_data))
        return PhaseRunResponse(
            success=True,
            phase="phase3",
            dry_run=True,
            results={"disambiguation_count": len(result)},
        )
    except Exception:
        logger.exception("Phase 3 execution failed")
        return PhaseRunResponse(
            success=False,
            phase="phase3",
            dry_run=True,
            error="Phase execution failed",
        )


@router.post("/run-from-phase/{phase}", response_model=PhaseRunResponse)
async def run_from_phase(
    phase: str,
    body: RunFromPhaseRequest,
    user: AuthUser = Depends(require_admin),
) -> PhaseRunResponse:
    """Cascade from a specified phase through all remaining phases.

    Dry-run only; production writes are supported exclusively via
    ``/run-full-trace``. ``body.dry_run`` is accepted for API compatibility
    and forwarded to the runner, but this endpoint does not write to
    production regardless of its value.
    """
    if phase not in VALID_CASCADE_PHASES:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid phase '{phase}'. Must be one of: {', '.join(sorted(VALID_CASCADE_PHASES))}",
        )

    trace_record = await pb_read(_load_trace_record, body.trace_id)
    trace_data_dict = getattr(trace_record, "trace_data", {}) or {}

    try:
        trace_data = TraceData(**trace_data_dict)

        # Create trace collector for this run
        trace_collector = TraceCollector(run_id=uuid4().hex)

        # Record pre-phase1 from existing trace data so the collector has context
        pre = trace_data.pre_phase1
        req_info = pre.requester_info
        trace_collector.record_pre_phase1(
            key=getattr(trace_record, "original_request", "") or body.trace_id,
            action=pre.action or "replayed",
            original_text=pre.original_text,
            requester_cm_id=req_info.cm_id or getattr(trace_record, "requester_cm_id", 0),
            year=getattr(trace_record, "year", 0) or body.year,
            session_cm_id=getattr(trace_record, "session_cm_id", 0),
            source_field=getattr(trace_record, "source_field", ""),
            cleaned_text=pre.cleaned_text,
            na_prefix_stripped=pre.na_prefix_stripped,
            staff_metadata=pre.staff_metadata,
            field_path=pre.field_path,
            socialize_mapped_value=pre.socialize_mapped_value,
            session_cm_ids=pre.session_cm_ids,
            requester_name=req_info.name,
            requester_grade=req_info.grade,
            skip_reason=pre.skip_reason,
        )

        runner = await pb_read(
            _create_phase_runner, year=body.year, session_cm_ids=body.session_cm_ids, trace_collector=trace_collector
        )
        original_row = await pb_read(_load_original_row, trace_record, body.year) if phase == "phase2" else None
        result = await runner.run_from_phase(
            phase=phase,
            trace_data=trace_data,
            dry_run=body.dry_run,
            stop_at_phase=body.stop_at_phase,
            original_row=original_row,
        )

        # Flush traces and get trace_id
        trace_id = None
        if trace_collector.enabled:
            try:
                await trace_collector.flush(
                    pb,
                    run_metadata={
                        "year": body.year,
                        "session": str(body.session_cm_ids),
                        "source_fields": [],
                        "limit": 1,
                        "force": False,
                    },
                )
                traces = await pb_read(
                    pb.collection(DEBUG_PIPELINE_TRACES).get_list,
                    1,
                    1,
                    query_params={"filter": f'run_id = "{pb_escape(trace_collector.run_id)}"'},
                )
                if traces.items:
                    trace_id = traces.items[0].id
            except Exception as e:
                logger.warning("Failed to flush debug traces: %s", e)

        return PhaseRunResponse(
            success=True,
            phase=phase,
            dry_run=body.dry_run,
            trace_id=trace_id,
            results=result,
        )
    except ValueError as e:
        # Invalid stop_at_phase ordering
        raise HTTPException(status_code=422, detail=str(e)) from e
    except Exception:
        logger.exception("Phase execution failed for phase=%s", phase)
        return PhaseRunResponse(
            success=False,
            phase=phase,
            dry_run=body.dry_run,
            error="Phase execution failed",
        )


@router.post("/run-full-trace", response_model=PhaseRunResponse)
async def run_full_trace(
    body: RunFullTraceRequest,
    user: AuthUser = Depends(require_admin),
) -> PhaseRunResponse:
    """Run full pipeline for selected records with tracing enabled.

    Loads original_bunk_requests by ID, converts to ParseRequest objects,
    then runs the full Phase 1 -> 2 -> 3 pipeline via PhaseRunner.

    Supports dry_run (default True). When dry_run=False, writes to production.
    """
    try:
        # Create trace collector for this run
        trace_collector = TraceCollector(run_id=uuid4().hex)

        runner = await pb_read(
            _create_phase_runner, year=body.year, session_cm_ids=body.session_cm_ids, trace_collector=trace_collector
        )

        # Load original requests and convert to ParseRequest objects
        loader = await pb_read(_loaded_loader, body.year, session_cm_ids=body.session_cm_ids)
        original_records = await pb_read(loader.load_by_ids, body.original_request_ids)

        if not original_records:
            return PhaseRunResponse(
                success=True,
                phase="full",
                dry_run=body.dry_run,
                results={"parsed_count": 0, "message": "No original requests found for the given IDs"},
            )

        # Convert OriginalRequest objects to ParseRequest format
        parse_requests: list[ParseRequest] = []
        for orig in original_records:
            # As in the nightly run, no nickname: the AI must be asked the same here
            requester_name = f"{orig.first_name} {orig.last_name}".strip()
            session_cm_id = loader.get_session_for_person(orig.requester_cm_id) or 0

            parse_req = ParseRequest(
                request_text=orig.content,
                field_name=orig.field,  # V2: field IS the source field name
                requester_name=requester_name,
                requester_cm_id=orig.requester_cm_id,
                requester_grade=str(orig.grade) if orig.grade else "",
                session_cm_id=session_cm_id,
                session_name="",  # as in the nightly run: the matching step finds the name in the row
                year=orig.year,
                row_data=loader.build_row([orig], session_cm_id),
            )
            parse_requests.append(parse_req)

        # Record pre-phase1 traces for each original record
        for orig, parse_req in zip(original_records, parse_requests, strict=True):
            trace_collector.record_pre_phase1(
                key=orig.id,
                action="parsed",
                original_text=orig.content,
                requester_cm_id=orig.requester_cm_id,
                year=orig.year,
                session_cm_id=parse_req.session_cm_id,
                source_field=parse_req.field_name,
                requester_name=parse_req.requester_name,
                requester_grade=parse_req.requester_grade,
            )

        result = await runner.run_full_trace(parse_requests, dry_run=body.dry_run, stop_at_phase=body.stop_at_phase)

        # Flush traces to PocketBase (only if collector is enabled)
        trace_id = None
        if trace_collector.enabled:
            try:
                await trace_collector.flush(
                    pb,
                    run_metadata={
                        "year": body.year,
                        "session": str(body.session_cm_ids),
                        "source_fields": [],
                        "limit": len(body.original_request_ids),
                        "force": False,
                    },
                )
                # Get the first trace record ID for navigation
                traces = await pb_read(
                    pb.collection(DEBUG_PIPELINE_TRACES).get_list,
                    1,
                    1,
                    query_params={"filter": f'run_id = "{pb_escape(trace_collector.run_id)}"'},
                )
                if traces.items:
                    trace_id = traces.items[0].id
            except Exception as e:
                logger.warning("Failed to flush debug traces: %s", e)

        return PhaseRunResponse(
            success=True,
            phase="full",
            dry_run=body.dry_run,
            trace_id=trace_id,
            results=result,
        )
    except Exception:
        logger.exception("Full trace execution failed")
        return PhaseRunResponse(
            success=False,
            phase="full",
            dry_run=body.dry_run,
            error="Phase execution failed",
        )
