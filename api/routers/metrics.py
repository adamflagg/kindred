"""
Metrics Router - Registration and retention metrics endpoints.

This router provides endpoints for analyzing historical registration data,
retention rates, and historical trends.
"""

import os
from collections.abc import Coroutine
from datetime import date
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query

from api.constants.sync_job_writes import sync_writes_any
from api.services.aid_season_cache import sync_changes_aid_season
from api.services.aid_sync_inputs import AID_SYNC_INPUT_TABLES, schedule_aid_warm
from api.services.bunk_staff_service import bunk_staff
from api.services.camp_calendar import get_camp_today
from api.services.cancellation_service import CancellationService
from api.services.day1_service import Day1Service
from api.services.drilldown_service import PLACE_BREAKDOWNS, DrilldownService
from api.services.financial_aid_development_repository import DEVELOPMENT_HISTORY_TABLES
from api.services.financial_aid_form_intake_cache import sync_changes_form_intake
from api.services.forecast_programs import ForecastProgramsService
from api.services.forecast_service import ForecastService
from api.services.geo_service import clear_person_id_cache
from api.services.historical_service import HistoricalService
from api.services.lodging_cache_warm import schedule_lodging_warm, sync_invalidates_lodging_cache
from api.services.metrics_repository import METRICS_READ_TABLES, MetricsRepository
from api.services.metrics_sql_connection import run_in_metrics_thread
from api.services.metrics_sql_repository import MetricsSQLRepository
from api.services.not_compared_service import read_not_compared
from api.services.other_answers import (
    reads_every_answer,
    registration_for,
    retention_for,
    synagogues_shown,
    trends_for,
)
from api.services.overview_pairs_service import overview_pairs
from api.services.registration_service import RegistrationService
from api.services.retention_service import RetentionService
from api.services.retention_trends_service import RetentionTrendsService
from api.services.session_lineage_loader import load_session_lineages
from api.services.session_lineage_map import lineage_entries
from api.services.today_service import TodayService
from api.services.velocity_service import VelocityService
from api.services.waitlist_service import WaitlistService
from api.services.warm_settle import SYNC_WARM_SETTLE_SECONDS
from api.utils.pb_error import PocketBaseRoute
from api.utils.session_metrics import (
    DISPLAY_SESSION_TYPES,
    DURATION_DESCRIPTION,
    WHOLE_TYPES_DESCRIPTION,
    Picked,
    SessionLength,
)
from api.utils.validators import parse_summer_session_types, read_picked
from bunking.auth_middleware import AuthUser, get_current_user
from bunking.camp_time import pacific_today
from bunking.graph.social_graph_builder import SocialGraphBuilder
from bunking.rbac.dependencies import require_any_permission, require_permission
from bunking.rbac.permissions import Permission

from ..dependencies import (
    aid_inputs_cache,
    aid_past_seasons_cache,
    aid_season_cache,
    development_history_cache,
    form_intake_cache,
    graph_cache,
    lodging_cache,
    metrics_cache,
    pb,
)
from ..schemas.day1 import Day1Response
from ..schemas.forecast import ForecastProgramsResponse, ForecastResponse, Opening, WeekOption
from ..schemas.metrics import (
    BunkStaffResponse,
    CancellationMetricsResponse,
    DrilldownAttendee,
    HistoricalTrendsResponse,
    RegistrationMetricsResponse,
    RetentionMetricsResponse,
    RetentionTrendsResponse,
    SessionLineagesResponse,
    WaitlistMetricsResponse,
)
from ..schemas.not_compared import SeasonsNotCompared
from ..schemas.overview_pairs import OverviewPairsResponse
from ..schemas.today import RecentSignupsResponse, TodaySessionsResponse
from ..schemas.velocity import GenderBasis, VelocityResponse

router = APIRouter(prefix="/api/metrics", tags=["metrics"], route_class=PocketBaseRoute)


BESIDE_DESCRIPTION = (
    "The season shown beside this one (Compare on). A session it cancelled is then in no figure of this year either, so "
    "the two seasons count the same sessions. same_point_of says it already for the earlier season"
)


def _create_repository() -> Any:
    """Create the appropriate metrics repository based on configuration.

    Uses direct SQLite by default (METRICS_SQL_ENABLED=true) for performance.
    Falls back to PocketBase HTTP API when disabled.
    """
    if os.environ.get("METRICS_SQL_ENABLED", "true").lower() == "true":
        return MetricsSQLRepository()
    return MetricsRepository(pb)


async def compute_off_loop[T](repository: Any, work: Coroutine[Any, Any, T]) -> T:
    """Await `work`, a computation that reads through `repository`, without blocking the event loop.

    The SQL repository's reads block, so its computations run on a metrics thread. The PocketBase one already sends
    each read to a thread and awaits it here. A route calls this between its cache `get` and `set`, never around them.
    """
    if isinstance(repository, MetricsSQLRepository):
        return await run_in_metrics_thread(work)
    return await work


# ============================================================================
# Retention Endpoint
# ============================================================================


@router.get("/retention", response_model=RetentionMetricsResponse)
async def get_retention_metrics(
    base_year: int = Query(..., description="Base year (e.g., 2025)", ge=2000, le=2100),
    compare_year: int = Query(..., description="Comparison year (e.g., 2026)", ge=2000, le=2100),
    session_types: str | None = Query(
        None, description="Comma-separated session types to filter (e.g., 'main,embedded')"
    ),
    session_cm_id: list[int] | None = Query(
        None, description="Filter to specific sessions (repeat it for several) by CampMinder ID"
    ),
    duration: list[SessionLength] | None = Query(None, description=DURATION_DESCRIPTION),
    whole_types: str | None = Query(None, description=WHOLE_TYPES_DESCRIPTION),
    include_teen_pipeline: bool = Query(
        False,
        description="Credit grade-10 campers who continue into a summer teen program (main->teen bridge)",
    ),
    same_point_of: int | None = Query(
        None,
        ge=2000,
        le=2100,
        description=(
            "Read compare_year as a comparison for this season (decision 7): while that season is live, as it "
            "stood at the registration day it has reached (who was enrolled then); after "
            "it, as it stands now. The response's prior_basis says which"
        ),
    ),
    picked_in: int | None = Query(
        None,
        ge=2000,
        le=2100,
        description=(
            "The season session_cm_id was picked in (default compare_year). base_year's campers are those of the sessions it compares with there: "
            "its match by session lineage, plus the embedded sessions added to it, each camper once. added_in names "
            "what was added"
        ),
    ),
    user: AuthUser = Depends(get_current_user),
) -> RetentionMetricsResponse:
    """Get retention metrics comparing two years.

    Calculates what percentage of campers from base_year returned in compare_year,
    broken down by gender, grade, session, and years at camp.
    """
    picked = read_picked(session_cm_id, duration, whole_types, picked_in=picked_in)
    # A same-point read moves every camp day, and a season's own read says whether it is still registering
    camp_today = get_camp_today()

    cache_params = {
        "base_year": base_year,
        "compare_year": compare_year,
        "session_types": session_types,
        "picked": picked,
        "include_teen_pipeline": include_teen_pipeline,
        "same_point_of": same_point_of,
        "camp_today": camp_today,
    }
    cached: RetentionMetricsResponse | None = metrics_cache.get("retention", **cache_params)
    if cached is not None:
        return await retention_for(user, pb, cached)

    type_filter = parse_summer_session_types(session_types)
    repository = _create_repository()
    service = RetentionService(repository)
    result = await compute_off_loop(
        repository,
        service.calculate_retention(
            base_year=base_year,
            compare_year=compare_year,
            session_types=type_filter,
            picked=picked,
            include_teen_pipeline=include_teen_pipeline,
            same_point_of=same_point_of,
            today=camp_today,
            with_season_live=same_point_of is None,
        ),
    )
    metrics_cache.set("retention", result, **cache_params)
    return await retention_for(user, pb, result)


@router.get("/bunk-staff", response_model=BunkStaffResponse, response_model_exclude_none=True)
async def get_bunk_staff(
    year: int = Query(..., description="Season (e.g., 2025)", ge=2000, le=2100),
    user: AuthUser = Depends(require_permission(Permission.STAFF_HIRING)),
) -> BunkStaffResponse:
    """Who staffed each cabin that season: names and cabins, never pay or anything else of a staff record.

    Only an admin, who can read the staff table itself, also gets whether somebody resigned or was dismissed.
    """
    return await bunk_staff(pb, year, with_status=user.is_admin)


# ============================================================================
# Registration Endpoint
# ============================================================================


@router.get("/registration", response_model=RegistrationMetricsResponse)
async def get_registration_metrics(
    year: int = Query(..., description="Year to get registration metrics for", ge=2000, le=2100),
    session_types: str | None = Query(
        "main,embedded,ag,quest",
        description="Comma-separated session types to filter (default: summer camp sessions)",
    ),
    statuses: str | None = Query(
        "enrolled",
        description="Comma-separated statuses to include (default: enrolled). Options: enrolled, applied, waitlisted, left_early, cancelled, dismissed, inquiry, withdrawn, incomplete, unknown",
    ),
    session_cm_id: list[int] | None = Query(
        None,
        description="Filter to specific sessions (repeat it for several) by CampMinder ID. AG sessions with matching parent_id are included.",
    ),
    duration: list[SessionLength] | None = Query(None, description=DURATION_DESCRIPTION),
    whole_types: str | None = Query(None, description=WHOLE_TYPES_DESCRIPTION),
    same_point_of: int | None = Query(
        None,
        ge=2000,
        le=2100,
        description=(
            "Read this year as a comparison for that season (decision 7): while it is live, at the same "
            "registration day (who was enrolled then); after it, as this year stands now. "
            "The response's prior_basis says which; 'unavailable' when that season's registration dates can't be read "
            "or are not set (MG-8). Enrolled status only"
        ),
    ),
    same_point_all_year: bool = Query(
        False,
        description=(
            "Today's rule (PM-8 A): read at the same registration day even after that season is over, never at "
            "its final; with no anchor to read a day from, prior_basis is 'unavailable'. Needs same_point_of"
        ),
    ),
    all_parts: bool = Query(
        False,
        description=(
            "Today, Overview and Geo: a picked session that runs in parts (by its session lineage) counts every part, each camper "
            "once. False: the picked session alone. Needs session_cm_id"
        ),
    ),
    picked_in: int | None = Query(
        None,
        ge=2000,
        le=2100,
        description=(
            "The season session_cm_id was picked in, when it is not this year. This year is then read for the sessions the "
            "pick compares with: its match by session lineage, every part, plus the embedded sessions added to it "
            "(added_in names them). all_parts then has nothing to add"
        ),
    ),
    beside: int | None = Query(None, ge=2000, le=2100, description=BESIDE_DESCRIPTION),
    user: AuthUser = Depends(get_current_user),
) -> RegistrationMetricsResponse:
    """Get registration breakdown metrics for a specific year.

    Returns enrollment counts broken down by gender, grade, session,
    session length, years at camp, and new vs returning status.

    The statuses parameter controls which registration statuses are included
    in the enrollment counts and breakdowns. Multiple statuses can be combined
    for flexible dashboard views.
    """
    picked = read_picked(session_cm_id, duration, whole_types, picked_in=picked_in, all_parts=all_parts)

    status_filter = [s.strip() for s in (statuses or "enrolled").split(",")]
    if same_point_of is not None and status_filter != ["enrolled"]:
        raise HTTPException(status_code=422, detail="same_point_of reads enrolled campers only")
    if same_point_all_year and same_point_of is None:
        raise HTTPException(status_code=422, detail="same_point_all_year needs same_point_of")
    # A same-point read moves every camp day, so the day is part of its cache key
    camp_today = get_camp_today() if same_point_of is not None else None

    cache_params = {
        "year": year,
        "session_types": session_types,
        "statuses": statuses,
        "picked": picked,
        "beside": beside,
        "same_point_of": same_point_of,
        "same_point_all_year": same_point_all_year,
        "camp_today": camp_today,
    }
    cached: RegistrationMetricsResponse | None = metrics_cache.get("registration", **cache_params)
    if cached is not None:
        return await registration_for(user, pb, cached)

    type_filter = parse_summer_session_types(session_types)
    repository = _create_repository()
    service = RegistrationService(repository)
    result = await compute_off_loop(
        repository,
        service.calculate_registration(
            year,
            type_filter,
            status_filter,
            picked=picked,
            beside=beside,
            same_point_of=same_point_of,
            today=camp_today,
            all_year=same_point_all_year,
        ),
    )
    metrics_cache.set("registration", result, **cache_params)
    return await registration_for(user, pb, result)


# ============================================================================
# Historical Trends Endpoint
# ============================================================================


@router.get("/historical", response_model=HistoricalTrendsResponse)
async def get_historical_trends(
    years: str | None = Query(None, description="Comma-separated years (default: last 5 years from current year)"),
    session_types: str | None = Query("main,ag,embedded,quest", description="Comma-separated session types to filter"),
    session_cm_id: list[int] | None = Query(
        None,
        description="Filter to specific sessions (repeat it for several) by CampMinder ID, picked from the newest year's list. Matched in "
        "each other year by its session lineage, plus the embedded sessions added to it (added_in names them).",
    ),
    duration: list[SessionLength] | None = Query(None, description=DURATION_DESCRIPTION),
    whole_types: str | None = Query(None, description=WHOLE_TYPES_DESCRIPTION),
    user: AuthUser = Depends(get_current_user),
) -> HistoricalTrendsResponse:
    """Get historical trends across multiple years.

    Returns aggregated metrics for each year to enable line chart visualization.
    Default: last 5 years from current year (based on CAMPMINDER_SEASON_ID).

    When session_cm_id is provided, each year is matched with the shared session
    resolver: the pick is (the newest year holding the id, the id), and every year finds
    "the same session" by its session lineage (``docs/reference/session-lineages.md``), so a
    renamed session lines up through its lineage row. AG cabins are folded in through their parent. Every other year
    also counts the embedded sessions that ran inside the match and nothing continues, as Overview's compare year does.
    """
    picked = read_picked(session_cm_id, duration, whole_types)

    cache_params = {
        "years": years,
        "session_types": session_types,
        "picked": picked,
    }
    cached: HistoricalTrendsResponse | None = metrics_cache.get("historical", **cache_params)
    if cached is not None:
        return cached

    year_list = [int(y.strip()) for y in years.split(",")] if years else None
    type_filter = parse_summer_session_types(session_types)
    repository = _create_repository()
    service = HistoricalService(repository)
    result = await compute_off_loop(
        repository,
        service.calculate_historical_trends(
            years=year_list,
            session_types=type_filter,
            picked=picked,
        ),
    )
    metrics_cache.set("historical", result, **cache_params)
    return result


# ============================================================================
# Retention Trends Endpoint (3-Year View)
# ============================================================================


@router.get("/retention-trends", response_model=RetentionTrendsResponse)
async def get_retention_trends(
    current_year: int = Query(..., description="Current year (e.g., 2026)", ge=2000, le=2100),
    num_years: int = Query(3, description="Number of year-to-year transitions (default: 3)"),
    session_types: str | None = Query(
        "main,embedded,ag,quest",
        description="Comma-separated session types to filter (default: summer camp sessions)",
    ),
    session_cm_id: list[int] | None = Query(
        None,
        description="Filter to specific sessions (repeat it for several) by CampMinder ID, picked from the newest year's list. Each season "
        "counts its match by session lineage, plus the embedded sessions added to it (/historical names them in added_in).",
    ),
    duration: list[SessionLength] | None = Query(None, description=DURATION_DESCRIPTION),
    whole_types: str | None = Query(None, description=WHOLE_TYPES_DESCRIPTION),
    include_teen_pipeline: bool = Query(
        False,
        description="Credit grade-10 campers who continue into a summer teen program (SCIT/TLI) as retained.",
    ),
    user: AuthUser = Depends(get_current_user),
) -> RetentionTrendsResponse:
    """Get retention trends across multiple year transitions.

    Returns retention data for num_years year transitions. For example,
    with num_years=3 and current_year=2026:
    - 2023→2024 transition
    - 2024→2025 transition
    - 2025→2026 transition

    This enables line charts for overall retention and grouped bar charts
    for breakdown categories. While the newest season is live, each transition also
    carries its retention at the same registration day of its own season (decision 7).
    """
    picked = read_picked(session_cm_id, duration, whole_types)
    # The same-point series moves every camp day, so the day is part of the cache key
    camp_today = get_camp_today()

    cache_params = {
        "camp_today": camp_today,
        "current_year": current_year,
        "num_years": num_years,
        "session_types": session_types,
        "picked": picked,
        "include_teen_pipeline": include_teen_pipeline,
    }
    cached: RetentionTrendsResponse | None = metrics_cache.get("retention_trends", **cache_params)
    if cached is not None:
        return await trends_for(user, pb, cached)

    type_filter = parse_summer_session_types(session_types)
    repository = _create_repository()
    service = RetentionTrendsService(repository)
    result = await compute_off_loop(
        repository,
        service.calculate_retention_trends(
            current_year=current_year,
            num_years=num_years,
            session_types=type_filter,
            picked=picked,
            include_teen_pipeline=include_teen_pipeline,
            same_point=True,
            today=camp_today,
        ),
    )
    metrics_cache.set("retention_trends", result, **cache_params)
    return await trends_for(user, pb, result)


# ============================================================================
# Waitlist Analysis Endpoint
# ============================================================================


@router.get("/waitlist", response_model=WaitlistMetricsResponse)
async def get_waitlist_metrics(
    year: int = Query(..., description="Year to analyze", ge=2000, le=2100),
    session_types: str | None = Query(
        "main,embedded,ag,quest",
        description="Comma-separated session types to filter (default: summer camp sessions)",
    ),
    session_cm_id: list[int] | None = Query(
        None,
        description="Filter to specific sessions (repeat it for several) by CampMinder ID",
    ),
    duration: list[SessionLength] | None = Query(None, description=DURATION_DESCRIPTION),
    whole_types: str | None = Query(None, description=WHOLE_TYPES_DESCRIPTION),
    same_point_of: int | None = Query(
        None,
        ge=2000,
        le=2100,
        description="Read this year as a comparison for that season (PM-8 A). A past waitlist can't be rebuilt for a day: while that season is live, or its registration dates can't be read or are not set (MG-8), the response's prior_basis is 'unavailable'; after it, 'final'",
    ),
    picked_in: int | None = Query(
        None,
        ge=2000,
        le=2100,
        description=(
            "The season session_cm_id was picked in (default year). In another season this reads the sessions it compares with: "
            "its match by session lineage, plus the embedded sessions added to it, each camper once. added_in names "
            "what was added"
        ),
    ),
    beside: int | None = Query(None, ge=2000, le=2100, description=BESIDE_DESCRIPTION),
    user: AuthUser = Depends(get_current_user),
) -> WaitlistMetricsResponse:
    """Get waitlist analysis metrics.

    Returns four categories of waitlist data:
    - Currently waitlisted with no other enrolled sessions (highest priority)
    - Currently waitlisted but enrolled in other sessions
    - Previously waitlisted, now accepted (enrolled)
    - Previously waitlisted, declined (cancelled/withdrawn/dismissed)
    """
    picked = read_picked(session_cm_id, duration, whole_types, picked_in=picked_in)

    # A same-point read moves every camp day, so the day is part of its cache key
    camp_today = get_camp_today() if same_point_of is not None else None
    cache_params = {
        "year": year,
        "session_types": session_types,
        "picked": picked,
        "beside": beside,
        "same_point_of": same_point_of,
        "camp_today": camp_today,
    }
    cached: WaitlistMetricsResponse | None = metrics_cache.get("waitlist", **cache_params)
    if cached is not None:
        return cached

    type_filter = parse_summer_session_types(session_types)
    repository = _create_repository()
    service = WaitlistService(repository)
    result = await compute_off_loop(
        repository,
        service.calculate_waitlist(
            year=year,
            session_types=type_filter,
            picked=picked,
            beside=beside,
            same_point_of=same_point_of,
            today=camp_today,
        ),
    )
    metrics_cache.set("waitlist", result, **cache_params)
    return result


# ============================================================================
# Cancellation Analysis Endpoint
# ============================================================================


@router.get("/cancellations", response_model=CancellationMetricsResponse)
async def get_cancellation_metrics(
    year: int = Query(..., description="Year to analyze", ge=2000, le=2100),
    session_types: str | None = Query(
        "main,embedded,ag,quest",
        description="Comma-separated session types to filter (default: summer camp sessions)",
    ),
    session_cm_id: list[int] | None = Query(
        None,
        description="Filter to specific sessions (repeat it for several) by CampMinder ID",
    ),
    duration: list[SessionLength] | None = Query(None, description=DURATION_DESCRIPTION),
    whole_types: str | None = Query(None, description=WHOLE_TYPES_DESCRIPTION),
    same_point_of: int | None = Query(
        None,
        ge=2000,
        le=2100,
        description="Read this year as a comparison for that season (PM-8 A, decision 7): while it is live, at the same registration day (cancelled by then; enrolled elsewhere then); after it, as this year stands now. The response's prior_basis says which",
    ),
    picked_in: int | None = Query(
        None,
        ge=2000,
        le=2100,
        description=(
            "The season session_cm_id was picked in, when it is not this year. This year is then read for the sessions the "
            "pick compares with: its match by session lineage, every part, plus the embedded sessions added to it "
            "(added_in names them)"
        ),
    ),
    beside: int | None = Query(None, ge=2000, le=2100, description=BESIDE_DESCRIPTION),
    user: AuthUser = Depends(get_current_user),
) -> CancellationMetricsResponse:
    """Get cancellation analysis metrics.

    Returns cancellation data categorized by:
    - Was enrolled vs was waitlisted before cancelling
    - Has other sessions vs no other sessions remaining
    - Re-enrolled (cancelled then returned)
    """
    picked = read_picked(session_cm_id, duration, whole_types, picked_in=picked_in)

    # A same-point read moves every camp day, so the day is part of its cache key
    camp_today = get_camp_today() if same_point_of is not None else None
    cache_params = {
        "year": year,
        "session_types": session_types,
        "picked": picked,
        "beside": beside,
        "same_point_of": same_point_of,
        "camp_today": camp_today,
    }
    cached: CancellationMetricsResponse | None = metrics_cache.get("cancellations", **cache_params)
    if cached is not None:
        return cached

    type_filter = parse_summer_session_types(session_types)
    repository = _create_repository()
    service = CancellationService(repository)
    result = await compute_off_loop(
        repository,
        service.calculate_cancellations(
            year=year,
            session_types=type_filter,
            picked=picked,
            beside=beside,
            same_point_of=same_point_of,
            today=camp_today,
        ),
    )
    metrics_cache.set("cancellations", result, **cache_params)
    return result


# ============================================================================
# Drilldown Endpoint (Chart Click-Through)
# ============================================================================


@router.get("/drilldown", response_model=list[DrilldownAttendee])
async def get_drilldown_attendees(
    year: int = Query(..., description="Year to get attendees for", ge=2000, le=2100),
    breakdown_type: str = Query(
        ...,
        description="Type of breakdown: session, gender, grade, age_band, school, years_at_camp, status, "
        "waitlist_no_enrollment, waitlist_has_enrollment, waitlist_accepted, waitlist_declined, "
        "cancellation_was_applied, cancellation_other_prior",
    ),
    breakdown_value: str = Query(
        ...,
        description="The value to filter by (e.g., 'Non-binary' or 'not given' for gender, the gender identity label; "
        "'5' for grade, '1000' for session cm_id)",
    ),
    session_cm_id: list[int] | None = Query(
        None,
        description="Optional: Filter to specific session by CampMinder ID",
    ),
    session_types: str | None = Query(
        None,
        description="Comma-separated session types to filter (e.g., 'main,embedded,ag')",
    ),
    status_filter: str | None = Query(
        None,
        description="Comma-separated statuses to include (default: enrolled)",
    ),
    compare_year: int | None = Query(
        None,
        description="Compare year for retention drilldowns. When set, is_returning reflects "
        "whether camper returned to the compare year instead of years_at_camp > 1.",
        ge=2000,
        le=2100,
    ),
    duration: list[SessionLength] | None = Query(None, description=DURATION_DESCRIPTION),
    whole_types: str | None = Query(None, description=WHOLE_TYPES_DESCRIPTION),
    include_teen_pipeline: bool = Query(
        False,
        description="Credit grade-10 campers who continue into a summer teen program (main->teen bridge). "
        "Mirrors the retention card so drilldown lists reconcile with it.",
    ),
    all_parts: bool = Query(
        False,
        description=(
            "Today, Overview and Geo: a picked session that runs in parts (by its session lineage) counts every part, each camper "
            "once. False: the picked session alone. Needs session_cm_id"
        ),
    ),
    returned_only: bool = Query(
        False,
        description="Retention's Returning Campers by Gender: only the campers who returned to compare_year, which it "
        "needs. False: the whole group, with is_returning saying who did",
    ),
    as_of: date | None = Query(
        None,
        description="Geographic's other season (city, school and synagogue lists only): the day that season is counted "
        "at, its as_of_date. The list then holds who had a spot on that day. Enrolled campers only",
    ),
    picked_in: int | None = Query(
        None,
        ge=2000,
        le=2100,
        description="Geographic's other season (city, school and synagogue lists only): the season session_cm_id was "
        "picked in, when it is not this year. The list then reads the sessions the pick compares with, as the number does",
    ),
    beside: int | None = Query(None, ge=2000, le=2100, description=BESIDE_DESCRIPTION),
    user: AuthUser = Depends(get_current_user),
) -> list[DrilldownAttendee]:
    """Get attendee list for a specific breakdown value.

    Click a chart segment (e.g., "Grade 5" bar) to see all matching campers.
    Returns individual attendee records with person details for modal display.
    """
    picked = read_picked(session_cm_id, duration, whole_types, picked_in=picked_in, all_parts=all_parts)

    session_types_list = parse_summer_session_types(session_types)
    status_list = status_filter.split(",") if status_filter else None
    if (as_of is not None or picked_in is not None) and breakdown_type not in PLACE_BREAKDOWNS:
        raise HTTPException(status_code=422, detail="as_of and picked_in read city, school and synagogue lists only")
    if as_of is not None and (compare_year is not None or status_list not in (None, ["enrolled"])):
        raise HTTPException(status_code=422, detail="as_of lists enrolled campers only")

    synagogue_shown = None
    if breakdown_type == "synagogue" and not reads_every_answer(user):
        synagogue_shown = (await synagogues_shown(pb, [year]))[year]

    repository = _create_repository()
    service = DrilldownService(repository, synagogue_shown=synagogue_shown)

    return await compute_off_loop(
        repository,
        service.get_attendees_for_breakdown(
            year=year,
            breakdown_type=breakdown_type,
            breakdown_value=breakdown_value,
            picked=picked,
            session_types=session_types_list,
            status_filter=status_list,
            compare_year=compare_year,
            include_teen_pipeline=include_teen_pipeline,
            returned_only=returned_only,
            beside=beside,
            as_of=as_of,
        ),
    )


# ============================================================================
# Velocity Endpoint
# ============================================================================


@router.get("/velocity", response_model=VelocityResponse)
async def get_velocity(
    year: int = Query(..., description="Year to analyze", ge=2000, le=2100),
    compare_years: str | None = Query(None, description="Comma-separated prior years to overlay"),
    session_cm_id: list[int] | None = Query(None, description="Filter to specific sessions (repeat it for several)"),
    session_types: str | None = Query("main,embedded,ag", description="Session types"),
    split_by_gender: bool = Query(False, description="Split the curves by gender (gender_basis says which)"),
    gender_basis: GenderBasis = Query(
        "field",
        description=(
            "What the split reads (#2898 answer #78): 'field' is the binary Gender field cabins fill by (default); "
            "'identity' is gender identity in five groups"
        ),
    ),
    metric: str = Query("enrollment", description="'enrollment' or 'cancellation'"),
    duration: list[SessionLength] | None = Query(None, description=DURATION_DESCRIPTION),
    whole_types: str | None = Query(None, description=WHOLE_TYPES_DESCRIPTION),
    user: AuthUser = Depends(get_current_user),
) -> VelocityResponse:
    """Get registration velocity curves with week-over-week data."""
    picked = read_picked(session_cm_id, duration, whole_types)

    # The camp day is in the key: the current week's partial-week flag moves with it, and since the sync notify is
    # scoped (METRICS_READ_TABLES) no unrelated sync clears this at the day's boundary.
    camp_today = get_camp_today()
    cache_params = {
        "year": year,
        "camp_today": camp_today,
        "compare_years": compare_years,
        "picked": picked,
        "session_types": session_types,
        "split_by_gender": split_by_gender,
        "gender_basis": gender_basis,
        "metric": metric,
    }
    cached: VelocityResponse | None = metrics_cache.get("velocity", **cache_params)
    if cached is not None:
        return cached

    compare_year_list = [int(y.strip()) for y in compare_years.split(",")] if compare_years else None
    type_filter = parse_summer_session_types(session_types)
    repository = _create_repository()
    service = VelocityService(repository)
    result = await compute_off_loop(
        repository,
        service.get_velocity(
            year=year,
            picked=picked,
            compare_years=compare_year_list,
            session_types=type_filter,
            split_by_gender=split_by_gender,
            metric=metric,
            today=camp_today,
            gender_basis=gender_basis,
        ),
    )
    metrics_cache.set("velocity", result, **cache_params)
    return result


# ============================================================================
# Forecast Endpoint
# ============================================================================


@router.get("/forecast/week-options")
async def get_forecast_week_options(
    year: int = Query(..., description="Year to get week options for", ge=2000, le=2100),
    user: AuthUser = Depends(get_current_user),
) -> list[WeekOption]:
    """Forecast's menu: every week from Week 0 to today, or to the season's last program and then Final."""
    repository = _create_repository()
    service = ForecastService(repository)
    return await compute_off_loop(repository, service.get_week_options(year))


@router.get("/forecast", response_model=ForecastResponse)
async def get_forecast(
    year: int = Query(..., description="Year to forecast", ge=2000, le=2100),
    session_types: str | None = Query("main,embedded,ag,quest", description="Session types"),
    session_cm_id: list[int] | None = Query(None, description="Filter to specific sessions (repeat it for several)"),
    day_offset: int | None = Query(
        None, ge=-1, description="Days since registration anchor (week-relative mode); -1 for Week 0"
    ),
    opening: Opening | None = Query(
        None, description="Day 1 of an opening, instead of day_offset: each season at the end of the day after its own"
    ),
    duration: list[SessionLength] | None = Query(None, description=DURATION_DESCRIPTION),
    whole_types: str | None = Query(None, description=WHOLE_TYPES_DESCRIPTION),
    user: AuthUser = Depends(get_current_user),
) -> ForecastResponse:
    """Get registration forecast with budget goals and revenue projections."""
    picked = read_picked(session_cm_id, duration, whole_types)
    _check_one_day(day_offset, opening)
    return await _forecast(year, get_camp_today(), session_types, picked, day_offset=day_offset, opening=opening)


@router.get("/forecast/programs", response_model=ForecastProgramsResponse)
async def get_forecast_programs(
    year: int = Query(..., description="Year to forecast", ge=2000, le=2100),
    day_offset: int | None = Query(None, ge=-1, description="As on /forecast"),
    opening: Opening | None = Query(None, description="As on /forecast"),
    user: AuthUser = Depends(get_current_user),
) -> ForecastProgramsResponse:
    """Forecast's Weekend and Bay Area sections (#3696). Nothing in them is in a summer number."""
    _check_one_day(day_offset, opening)
    camp_today = get_camp_today()
    cache_params = {"year": year, "camp_today": camp_today, "day_offset": day_offset, "opening": opening}
    cached: ForecastProgramsResponse | None = metrics_cache.get("forecast_programs", **cache_params)
    if cached is not None:
        return cached

    # All of summer, as the page asks /forecast for it, so the two share one cache entry
    summer = await _forecast(year, camp_today, ",".join(DISPLAY_SESSION_TYPES), day_offset=day_offset, opening=opening)
    repository = _create_repository()
    service = ForecastProgramsService(repository)
    result = await compute_off_loop(
        repository,
        service.calculate_programs(year, summer=summer, day_offset=day_offset, opening=opening, today=camp_today),
    )
    metrics_cache.set("forecast_programs", result, **cache_params)
    return result


def _check_one_day(day_offset: int | None, opening: Opening | None) -> None:
    if opening is not None and day_offset is not None:
        raise HTTPException(status_code=422, detail="opening and day_offset are mutually exclusive")


async def _forecast(
    year: int,
    camp_today: date,
    session_types: str | None,
    picked: Picked = Picked(),
    *,
    day_offset: int | None,
    opening: Opening | None,
) -> ForecastResponse:
    """The summer forecast, from the cache when it holds it."""
    # The camp day is in the key: the forecast's current point moves with it (see get_velocity).
    cache_params = {
        "year": year,
        "camp_today": camp_today,
        "session_types": session_types,
        "picked": picked,
        "day_offset": day_offset,
        "opening": opening,
    }
    cached: ForecastResponse | None = metrics_cache.get("forecast", **cache_params)
    if cached is not None:
        return cached

    type_filter = parse_summer_session_types(session_types)
    repository = _create_repository()
    service = ForecastService(repository)
    result = await compute_off_loop(
        repository,
        service.calculate_forecast(
            year=year,
            session_types=type_filter,
            picked=picked,
            day_offset=day_offset,
            opening=opening,
            today=camp_today,
        ),
    )
    metrics_cache.set("forecast", result, **cache_params)
    return result


# ============================================================================
# Analytics Today (#3207 PR 8)
# ============================================================================

_SCOPE_TYPES_DESCRIPTION = "Comma-separated session types (default: summer camp sessions)"


@router.get("/today/sessions", response_model=TodaySessionsResponse)
async def get_today_sessions(
    year: int = Query(..., description="Season", ge=2000, le=2100),
    session_types: str | None = Query("main,embedded,ag,quest", description=_SCOPE_TYPES_DESCRIPTION),
    session_cm_id: list[int] | None = Query(
        None, description="The sessions (AG cabins included); repeat it for several"
    ),
    duration: list[SessionLength] | None = Query(None, description=DURATION_DESCRIPTION),
    whole_types: str | None = Query(None, description=WHOLE_TYPES_DESCRIPTION),
    user: AuthUser = Depends(get_current_user),
) -> TodaySessionsResponse:
    """Today's Session fill: this year's sessions in session order, each with beds, goal, waitlist and its own
    match last year read at the same registration day (rulings #14, #15; decision 7)."""
    picked = read_picked(session_cm_id, duration, whole_types)
    camp_today = get_camp_today()
    cache_params = {
        "year": year,
        "session_types": session_types,
        "picked": picked,
        "camp_today": camp_today,
    }
    cached: TodaySessionsResponse | None = metrics_cache.get("today_sessions", **cache_params)
    if cached is not None:
        return cached
    repository = _create_repository()
    service = TodayService(repository)
    result = await compute_off_loop(
        repository,
        service.session_fill(
            year,
            parse_summer_session_types(session_types),
            picked=picked,
            today=camp_today,
        ),
    )
    metrics_cache.set("today_sessions", result, **cache_params)
    return result


@router.get("/session-pairs", response_model=OverviewPairsResponse)
async def get_session_pairs(
    year: int = Query(..., description="Season", ge=2000, le=2100),
    compare_year: int = Query(..., description="The season Overview compares with", ge=2000, le=2100),
    user: AuthUser = Depends(get_current_user),
) -> OverviewPairsResponse:
    """Overview's Session Details with no session picked: the sessions a split or a merge links to several of last
    year's, with Today's figures for them (each camper once), read as Overview's own comparison reads last year."""
    camp_today = get_camp_today()
    cache_params = {"year": year, "compare_year": compare_year, "camp_today": camp_today}
    cached: OverviewPairsResponse | None = metrics_cache.get("session_pairs", **cache_params)
    if cached is not None:
        return cached
    repository = _create_repository()
    result = await compute_off_loop(repository, overview_pairs(repository, year, compare_year, today=camp_today))
    metrics_cache.set("session_pairs", result, **cache_params)
    return result


@router.get("/not-compared", response_model=SeasonsNotCompared)
async def get_not_compared(
    year: int = Query(..., description="The season shown", ge=2000, le=2100),
    compare_year: int = Query(..., description="The season beside it", ge=2000, le=2100),
    session_types: str | None = Query("main,embedded,ag,quest", description="The page's session types"),
    session_cm_id: list[int] | None = Query(None, description="The sessions picked in `year`, by CampMinder ID"),
    duration: list[SessionLength] | None = Query(None, description=DURATION_DESCRIPTION),
    whole_types: str | None = Query(None, description=WHOLE_TYPES_DESCRIPTION),
    user: AuthUser = Depends(get_current_user),
) -> SeasonsNotCompared:
    """What two seasons beside each other leave out of a page's view, because camp cancelled the same session in the
    other one: the facts of the page's note. Names only; the page's own answers hold the numbers."""
    picked = read_picked(session_cm_id, duration, whole_types, all_parts=True)
    cache_params = {"year": year, "compare_year": compare_year, "session_types": session_types, "picked": picked}
    cached: SeasonsNotCompared | None = metrics_cache.get("not_compared", **cache_params)
    if cached is not None:
        return cached
    repository = _create_repository()
    result = await compute_off_loop(
        repository, read_not_compared(repository, year, compare_year, parse_summer_session_types(session_types), picked)
    )
    metrics_cache.set("not_compared", result, **cache_params)
    return result


@router.get("/today/recent", response_model=RecentSignupsResponse)
async def get_today_recent(
    year: int = Query(..., description="Season", ge=2000, le=2100),
    session_types: str | None = Query("main,embedded,ag,quest", description=_SCOPE_TYPES_DESCRIPTION),
    session_cm_id: list[int] | None = Query(
        None, description="The sessions (AG cabins included); repeat it for several"
    ),
    duration: list[SessionLength] | None = Query(None, description=DURATION_DESCRIPTION),
    whole_types: str | None = Query(None, description=WHOLE_TYPES_DESCRIPTION),
    user: AuthUser = Depends(get_current_user),
) -> RecentSignupsResponse:
    """Today's Recent sign-ups: the last 7 days by Enrolled on, one line per camper per day, newest first, at
    most 6 lines, the window's enrollment count (decisions 37, 40) and the campers who joined a waitlist in it (OQ-122)."""
    picked = read_picked(session_cm_id, duration, whole_types)
    # A line's day is the calendar day, so the window ends on the calendar day too, not on the 9am camp day
    today = pacific_today()
    cache_params = {
        "year": year,
        "session_types": session_types,
        "picked": picked,
        "today": today,
    }
    cached: RecentSignupsResponse | None = metrics_cache.get("today_recent", **cache_params)
    if cached is not None:
        return cached
    repository = _create_repository()
    service = TodayService(repository)
    result = await compute_off_loop(
        repository,
        service.recent_signups(
            year,
            parse_summer_session_types(session_types),
            picked=picked,
            today=today,
        ),
    )
    metrics_cache.set("today_recent", result, **cache_params)
    return result


# ============================================================================
# Day 1 Registration Endpoint
# ============================================================================


@router.get("/registration/day1", response_model=Day1Response)
async def get_day1(
    year: int = Query(description="Camp year", ge=2000, le=2100),
    session_types: str | None = Query(None, description="Comma-separated session types to filter (e.g., 'main,quest')"),
    session_cm_id: list[int] | None = Query(
        None, description="Filter to specific sessions (repeat it for several) by CampMinder ID"
    ),
    duration: list[SessionLength] | None = Query(None, description=DURATION_DESCRIPTION),
    whole_types: str | None = Query(None, description=WHOLE_TYPES_DESCRIPTION),
    user: AuthUser = Depends(get_current_user),
) -> Day1Response:
    """Get Day 1 (first 24 hours) registration counts by tier."""
    picked = read_picked(session_cm_id, duration, whole_types)
    cache_params = {
        "year": year,
        "session_types": session_types,
        "picked": picked,
    }
    cached: Day1Response | None = metrics_cache.get("day1", **cache_params)
    if cached is not None:
        return cached

    type_filter = parse_summer_session_types(session_types)
    repository = _create_repository()
    service = Day1Service(repository)
    result = await compute_off_loop(
        repository,
        service.get_day1(year, session_types=type_filter, picked=picked),
    )

    metrics_cache.set("day1", result, **cache_params)
    return result


# ============================================================================
# Cache Management Endpoints
# ============================================================================


def invalidate_server_caches(sync_type: str | None) -> dict[str, int]:
    """Invalidate cached metrics responses + geo person-id cache + lodging year cache + social graph cache + the
    Camperships caches.

    Shared by two routes, which differ only in who may call them:
    - `POST /api/internal/metrics/cache/invalidate` (api/routers/internal.py),
      unauthenticated and blocked at the edge by Caddy: PocketBase's sync
      orchestrator after every job it finishes, naming the job (kindred#2803) --
      except a successful run of one of the five hourly jobs that wrote nothing
      (kindred#3197, `skipsNotifyAsNoOp` in pocketbase/sync) -- and its hook on
      registration config changes; neither carries a user
    - `POST /api/metrics/cache/invalidate` below, `registration.manage`, admin passes (whoever can edit a screen that
      triggers the clear): the browser, on sync completion (redundant with the orchestrator's call, kept
      because a second clear is harmless; it still fires after a no-op run the orchestrator skips, but
      only while an admin has the Sync tab open) and after admin config saves

    This used to be one unauthenticated route on the middleware's skip list,
    which let anyone who could reach the API clear every cache and trigger a
    lodging warm.

    metrics_cache, the metrics responses, is scoped against
    METRICS_READ_TABLES (`api/services/metrics_repository.py`), every table
    either metrics repository reads. It used to clear on every job; the
    ledger, staff and custom-value jobs write none of those tables. A call
    naming no sync, or a name neither SYNC_JOB_WRITES nor EDIT_WRITES lists,
    still clears it. EDIT_WRITES names staff edits that clear through this same
    call: a saved session lineage edit clears this cache and none of the scoped
    ones below (Geo's, next, is cleared by every call).

    Geo's _PERSON_ID_CACHE piggybacks on the same signal — CampMinder sync
    changes attendee status_id, which feeds _fetch_active_person_pb_ids.

    lodging_cache (kindred#1963) piggybacks here too (kindred#2142), but SCOPED
    (kindred#2803): the frontend names the completed sync, and the lodging
    cache is cleared only when that sync writes a table one of its cached reads
    depends on -- see `api/services/lodging_cache_warm.py`. The hourly
    `bunk_assignments` sync writes none of them and used to clear it every
    hour. A call naming no sync (the config hook, the registration-dates
    panel) clears it as before. Every clear is followed by a background warm,
    so the next weekend load does not pay for the re-read.

    Both warms this function asks for SETTLE (kindred#3199, `warm_settle.py`):
    one sync run finishes several clearing jobs seconds apart, so the warm
    starts only once no further sync has asked for one for
    SYNC_WARM_SETTLE_SECONDS, and runs once per run instead of once per job.
    The clears themselves are immediate; only the prefill waits.

    aid_inputs_cache, the Camperships sync-input cache (layer 1,
    `api/services/aid_sync_inputs.py`), is scoped the same way, against
    AID_SYNC_INPUT_TABLES: only a sync writes those tables, so this call is
    what keeps it current, and its TTL is only the fallback. Every clear is
    followed by a background warm of every synced season.

    aid_season_cache, the priced Camperships season (layer 2,
    `api/services/aid_season_cache.py`), is scoped too, by
    `sync_changes_aid_season`: wider than layer 1, because the season also
    reads the ledger the `aid_postings` job writes (aid_postings, aid_sources,
    aid_household_links) and dates it from the aid_postings and
    financial_transactions rows of sync_runs -- every job writes its own
    sync_runs row, but the season reads only those two services'. Layer 1's
    tables are a subset, so a layer-1 clear always clears it. A warm of both
    synced seasons follows its clear. Unscoped, the hourly bunk_assignments
    run (and its N-1 pass from Oct 15) rebuilt both live seasons every hour.

    aid_past_seasons_cache, what Reports › Development's past columns came to
    (`PastSeason`), clears with it: a past season is built from the same tables.
    The warm that follows rebuilds them last, for the primary season's report.

    form_intake_cache, Requests › Form intake's explained season and the
    responses built from it (`api/services/financial_aid_form_intake_cache.py`),
    is scoped by `sync_changes_form_intake`: the tables its reads read (layer
    1's, the sessions and registrations, the aid_postings job's ledger tables).
    No warm follows: its next read (the Requests band or Today) rebuilds it.

    development_history_cache, Reports › Development's past-seasons attendance
    (`api/services/financial_aid_development_repository.py`), is scoped like
    layer 1, against DEVELOPMENT_HISTORY_TABLES (attendees, persons,
    camp_sessions): only a sync writes them. No warm follows its clear: the
    report is opened rarely, and its next open pays one read per season it prices (two in all).

    The answer names each cache the call cleared, with the entries it held, and "cleared" is their sum. It used to be
    the metrics cache's count alone, so the 2026 loader's aid_postings clear answered {"cleared": 0} even as it
    cleared the Camperships season (CSTATE-MGL-G4); that clear now answers with "aid_season" in it.
    """
    # A named sync's warm settles; a clear no sync asked for (the registration-config hook) warms at once.
    settle = SYNC_WARM_SETTLE_SECONDS if sync_type else 0.0
    # What this call cleared: each cache it cleared, by name, with the entries it held (CSTATE-MGL-G4). A cache it
    # left alone is absent; a cleared cache that held nothing answers 0.
    report: dict[str, int] = {}
    # Scoped like the lodging cache: a sync that writes nothing a metrics read reads (the ledger, staff, custom
    # values) leaves every metrics figure as it was.
    if sync_writes_any(sync_type, METRICS_READ_TABLES):
        report["metrics"] = metrics_cache.invalidate_all()
    clear_person_id_cache()
    if sync_invalidates_lodging_cache(sync_type):
        report["lodging"] = lodging_cache.invalidate_all()
        schedule_lodging_warm(settle=settle)
    if sync_writes_any(sync_type, AID_SYNC_INPUT_TABLES):
        report["aid_inputs"] = aid_inputs_cache.invalidate_all()
    if sync_writes_any(sync_type, DEVELOPMENT_HISTORY_TABLES):
        report["development_history"] = development_history_cache.invalidate_all()  # no warm: see the docstring
    if sync_changes_aid_season(sync_type):
        report["aid_season"] = aid_season_cache.invalidate_all()
        report["aid_past_seasons"] = aid_past_seasons_cache.invalidate_all()  # the same warm refills it
        schedule_aid_warm(settle=settle)  # layer 2, and layer 1 when this sync cleared it too
    if sync_changes_form_intake(sync_type):
        report["form_intake"] = form_intake_cache.invalidate_all()
    # graph_cache (kindred#2803): until now only scenario, solver and position
    # writes cleared it, so a sync rewriting attendees or bunk assignments left
    # the production graph stale for its whole 15-minute TTL. Scoped the same
    # way as the lodging cache, against the tables the builder declares.
    if sync_writes_any(sync_type, SocialGraphBuilder.READ_TABLES):
        report["graph"] = graph_cache.clear()
    return {"cleared": sum(report.values()), **report}


@router.get("/session-lineages", response_model=SessionLineagesResponse)
async def get_session_lineages(
    user: AuthUser = Depends(get_current_user),
) -> SessionLineagesResponse:
    """Every scope session of every season with its lineage key, role and position (session lineages PR3).

    The frontend pairs a session with another season's through this map (equal key, the asked position, role member
    or part) instead of by name. Gated like the metrics pages that read it. Cached with the metrics cache, which a
    sync clears, and so does each saved edit of the links (`EDIT_WRITES`).
    """
    cached: SessionLineagesResponse | None = metrics_cache.get("session_lineages")
    if cached is not None:
        return cached
    repository = _create_repository()

    async def read_map() -> SessionLineagesResponse:
        return SessionLineagesResponse(entries=lineage_entries(await load_session_lineages(repository)))

    result = await compute_off_loop(repository, read_map())
    metrics_cache.set("session_lineages", result)
    return result


@router.post("/cache/invalidate")
async def invalidate_metrics_cache(
    sync_type: str | None = Query(
        None,
        description=(
            "The sync job whose completion triggered this call. Scopes the lodging year cache and the "
            "social graph cache: each is cleared when this job writes a table it reads, or when no job is named."
        ),
    ),
    user: AuthUser = Depends(require_any_permission(Permission.REGISTRATION_MANAGE)),
) -> dict[str, int]:
    """Clear the server caches (browser callers). Requires `registration.manage` (admin passes): whoever edits a screen that triggers the clear; see `invalidate_server_caches`."""
    return invalidate_server_caches(sync_type)
