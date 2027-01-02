"""
Internal Router - Service-to-service endpoints for Go → Python calls.

These endpoints take no user. The auth middleware guards the /api/internal/ prefix with a shared
secret instead: the X-Kindred-Internal-Secret header must equal INTERNAL_API_SECRET (503 when none is
configured, 401 when the header is missing or wrong). They are only reachable on the Docker internal
network, and Caddy blocks external access.
"""

import asyncio
import contextlib
import logging
from collections.abc import Iterator
from dataclasses import asdict
from typing import Any

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from api.constants.geo import GeoCategory
from api.routers.metrics import invalidate_server_caches
from api.schemas.financial_aid_decisions import LedgerTicksOut
from api.services.aid_season_state import SeasonYearUnknownError, season_done
from api.services.financial_aid_casework_service import FinancialAidCaseworkService
from api.services.financial_aid_decisions_repository import FinancialAidDecisionsRepository
from api.services.financial_aid_decisions_service import FinancialAidDecisionsService
from api.services.financial_aid_grant_placements import FIRST_PLACEMENT_SEASON
from api.services.financial_aid_grants_repository import GrantsRepository
from api.services.financial_aid_grants_service import GrantsService
from api.services.financial_aid_intake_repository import FinancialAidIntakeRepository
from api.services.financial_aid_intake_service import INTAKE_CLOSED_SEASON, FinancialAidIntakeService, IntakeReport
from api.services.financial_aid_rules_service import AidRulesRepository, FinancialAidRulesService
from api.services.geo_service import GeoService
from api.services.pb_read import pb_read
from api.services.season_facts_repository import SeasonFactsRepository
from api.services.season_facts_rules import SeasonFactsRules
from api.services.session_names_service import SessionNamesRepository, SessionNamesService
from bunking.financial_aid.errors import FinancialAidError
from bunking.geo_normalizer.normalizer import KnownName, KnownNameKind, normalize_values
from bunking.geo_normalizer.school_levels import school_near
from bunking.geo_normalizer.shared_congregations import congregation_near
from bunking.logging_config import TRACE, get_logger
from bunking.sync.bunk_request_processor.data.repositories import SessionRepository
from bunking.sync.bunk_request_processor.process_requests import (
    TriggerType,
    load_configuration,
    process_bunk_requests,
    run_totals,
)
from bunking.sync.bunk_request_processor.shared.constants import validate_source_fields
from pocketbase import PocketBase

from .. import dependencies
from ..dependencies import aid_inputs_cache, pb

logger = get_logger(__name__)

router = APIRouter(prefix="/api/internal", tags=["internal"])


# --- Cache invalidate ---


@router.post("/metrics/cache/invalidate")
async def invalidate_caches(
    sync_type: str | None = Query(
        None,
        description="The sync job that just finished; scopes the lodging and social graph cache clears.",
    ),
) -> dict[str, int]:
    """Clear the server caches. Called by PocketBase after every sync job that may have written
    (a no-op run of an hourly job skips it, kindred#3197) and on registration-config changes.
    The browser uses the authenticated `POST /api/metrics/cache/invalidate` instead (this
    prefix is blocked at the edge)."""
    return invalidate_server_caches(sync_type)


# --- Geo Normalize ---


class GeoValue(BaseModel):
    value: str
    state: str = ""
    country: str = ""


class GeoKnownName(BaseModel):
    name: str
    kind: KnownNameKind
    country: str = ""


class GeoNormalizeRequest(BaseModel):
    category: GeoCategory
    values: list[GeoValue]
    names: list[GeoKnownName] = []  # what groups already go by: staff's names, and last season's


@router.post("/geo-normalize")
async def geo_normalize(body: GeoNormalizeRequest) -> dict[str, Any]:
    """Normalize geographic values using fuzzy matching.

    Called by PocketBase's normalize_geographic sync service.
    Replaces the former Python subprocess call.
    """
    if not body.values:
        return {}

    # Convert to the format expected by normalize_values
    values_list = [{"value": v.value, "state": v.state, "country": v.country} for v in body.values]

    logger.info(f"Normalizing {len(values_list)} {body.category} values")

    names = [KnownName(n.name, n.kind, n.country) for n in body.names]
    result = normalize_values(body.category, values_list, names)

    logger.info(f"Normalized {len(result)} values")
    return result


class TownAnswer(BaseModel):
    """A school or a synagogue, and where the family that wrote it lives."""

    value: str  # as the family typed it
    name: str  # what /geo-normalize stores it under
    town: str  # "City, ST"


class TownAnswersRequest(BaseModel):
    answers: list[TownAnswer]


class TownJoin(BaseModel):
    value: str
    town: str
    name: str


class TownJoinsResponse(BaseModel):
    joins: list[TownJoin]


@router.post("/school-levels")
def school_levels(body: TownAnswersRequest) -> TownJoinsResponse:
    """Which of these school answers are a listed school near the camper, with its level left off or added.

    Called by PocketBase's normalize_geographic sync after /geo-normalize, because it needs each
    camper's town. An answer that stays as it is, is not in the reply.
    """
    joins = [
        TownJoin(value=a.value, town=a.town, name=name)
        for a in body.answers
        if (name := school_near(a.value, a.name, a.town)) and name != a.name
    ]
    logger.info(f"Joined {len(joins)} of {len(body.answers)} school answers to a school near the camper")
    return TownJoinsResponse(joins=joins)


@router.post("/congregations-near")
def congregations_near(body: TownAnswersRequest) -> TownJoinsResponse:
    """Which of these synagogue answers mean another one than the name alone says, for a family in that town.

    Called by PocketBase's normalize_geographic sync, like /school-levels. The name in the reply is a
    listed synagogue near the family, or the family's words with their town when none is.
    """
    joins = [
        TownJoin(value=a.value, town=a.town, name=name)
        for a in body.answers
        if (name := congregation_near(a.value, a.name, a.town))
    ]
    logger.info(f"Changed {len(joins)} of {len(body.answers)} synagogue answers by the family's town")
    return TownJoinsResponse(joins=joins)


class TownsAbroadResponse(BaseModel):
    asked: int
    found: int
    no_answer: int
    waiting: int  # left for the next night


@router.post("/towns-abroad")
async def towns_abroad(year: int = Query(..., ge=2000, le=2100)) -> TownsAbroadResponse:
    """Find the spots of the season's new towns abroad on OpenStreetMap, each once.

    Called by PocketBase's normalize_geographic sync after it stored the season's names.
    """
    done = await GeoService(pb).find_towns_abroad(year)
    logger.info(f"Towns abroad of {year}: asked {done.asked}, found {done.found}, {done.waiting} wait")
    return TownsAbroadResponse(**done._asdict())


# --- Process Requests ---


class ProcessRequestsRequest(BaseModel):
    year: int
    session: str = "all"
    source_fields: list[str] | None = None
    limit: int = 0
    clear_existing: bool = False
    force: bool = False
    debug: bool = False
    trace: bool = False
    collect_traces: bool = False
    trigger: TriggerType = "manual"


class ProcessRequestsResponse(BaseModel):
    success: bool
    created: int = 0
    updated: int = 0
    skipped: int = 0
    errors: int = 0
    already_processed: int = 0
    error: str | None = None
    warnings: list[str] = []
    phase1_failed: int = 0


# One run per season at a time. uvicorn runs a single worker (Dockerfile.api), so an in-process lock is enough; with
# more workers it would have to move into PocketBase. PocketBase refuses a second staff request for a season the same
# way (markSyncRunningForYear); this also covers direct callers and a retry after the caller's HTTP timeout, which is
# shorter than a run.
_season_locks: dict[int, asyncio.Lock] = {}

# The log levels a run sets are process-wide. Overlapping runs (two seasons) share one baseline: the first run in
# records it, the last one out puts it back.
_LOGGERS_TUNED = ("bunking", "httpx", "httpcore", "openai")
_active_runs = 0
_baseline_levels: dict[str, int] = {}


@contextlib.contextmanager
def _run_log_levels(*, trace: bool, debug: bool) -> Iterator[None]:
    """Apply a run's log levels (same as the process_requests.py CLI) and restore them when the last run ends.

    The levels are process-wide: while two seasons' runs overlap, the run that started last sets them."""
    global _active_runs
    if _active_runs == 0:
        _baseline_levels.update({name: logging.getLogger(name).level for name in _LOGGERS_TUNED})
    _active_runs += 1
    try:
        log_level = TRACE if trace else logging.DEBUG if debug else logging.INFO
        logging.getLogger("bunking").setLevel(log_level)
        if not trace:
            for name in ("httpx", "httpcore", "openai"):
                logging.getLogger(name).setLevel(logging.WARNING)
        yield
    finally:
        _active_runs -= 1
        if _active_runs == 0:
            for name, level in _baseline_levels.items():
                logging.getLogger(name).setLevel(level)


async def run_process_requests(
    *,
    year: int,
    session: str,
    source_fields: list[str] | None,
    limit: int,
    clear_existing: bool,
    force: bool,
    debug: bool,
    trace: bool,
    collect_traces: bool = False,
    trigger: TriggerType = "manual",
) -> dict[str, Any]:
    """Run the bunk request processor. Extracted for testability."""
    with _run_log_levels(trace=trace, debug=debug):
        # Validate source fields
        validated_fields = None
        if source_fields:
            validated_fields = validate_source_fields(source_fields)

        # Authenticate with PocketBase
        config = load_configuration()
        pb_client = PocketBase(config["pb_url"])
        await asyncio.to_thread(
            pb_client.collection("_superusers").auth_with_password, config["pb_email"], config["pb_password"]
        )

        session_repo = SessionRepository(pb_client)
        session_cm_ids = await pb_read(session_repo.resolve_session_cm_ids, session, year)

        return await process_bunk_requests(
            data_source="database",
            year=year,
            session_cm_ids=session_cm_ids,
            test_limit=limit if limit > 0 else None,
            clear_existing=clear_existing,
            force=force,
            source_fields=validated_fields,
            debug=debug,
            collect_traces=collect_traces,
            trigger=trigger,
        )


@router.post("/process-requests", response_model=ProcessRequestsResponse)
async def process_requests(body: ProcessRequestsRequest) -> JSONResponse:
    """Process bunk requests from original_bunk_requests → bunk_requests.

    Called by PocketBase's process_requests sync service.
    Replaces the former Python subprocess call. Long-running (up to 30 min).
    """
    logger.info(
        f"Processing requests: year={body.year}, session={body.session}, "
        f"limit={body.limit}, clear_existing={body.clear_existing}, force={body.force}"
    )

    try:
        synced = await dependencies.synced_seasons()
    except SeasonYearUnknownError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    if body.year not in synced:
        raise HTTPException(
            status_code=422,
            detail=f"process-requests covers the synced seasons {' and '.join(str(y) for y in synced)}",
        )

    lock = _season_locks.setdefault(body.year, asyncio.Lock())
    if lock.locked():
        return JSONResponse(
            status_code=409,
            content={"success": False, "error": f"process-requests is already running for {body.year}"},
        )

    try:
        async with lock:
            result = await run_process_requests(
                year=body.year,
                session=body.session,
                source_fields=body.source_fields,
                limit=body.limit,
                clear_existing=body.clear_existing,
                force=body.force,
                debug=body.debug,
                trace=body.trace,
                collect_traces=body.collect_traces,
                trigger=body.trigger,
            )

            stats = result.get("statistics", {})
            phase1_failed = stats.get("phase1_failed", 0)
            phase1_successful = stats.get("phase1_successful", 0)
            phase1_first_error = stats.get("phase1_first_error")

            # Build warnings for AI parse failures (denominator is AI-only, excludes pre-parsed)
            warnings: list[str] = list(result.get("warnings", []))
            if phase1_failed > 0 and phase1_first_error:
                ai_total = phase1_failed + phase1_successful
                warnings.append(f"{phase1_failed}/{ai_total} AI parse requests failed: {phase1_first_error}")

            return JSONResponse(
                status_code=200,
                content={
                    "success": result.get("success", False),
                    **run_totals(result),
                    "already_processed": result.get("already_processed", 0),
                    "warnings": warnings,
                    "phase1_failed": phase1_failed,
                },
            )

    except Exception as e:
        logger.error(f"Process requests failed: {e}", exc_info=True)
        return JSONResponse(
            status_code=500,
            content={
                "success": False,
                "error": str(e),
                "created": 0,
                "updated": 0,
                "skipped": 0,
                "errors": 1,
                "already_processed": 0,
            },
        )


# --- Financial-aid intake (campership sub-project 5) ---


class FinancialAidIntakeRun(BaseModel):
    year: int = Field(ge=2017, le=2100)


@router.post("/financial-aid/intake")
async def run_financial_aid_intake(body: FinancialAidIntakeRun) -> dict[str, int | str | list[str]]:
    """Rebuild aid_applications / aid_requests for one season from the FA mirror.

    Called by the Go FinancialAidApplicationsSync after every non-dry-run write,
    so intake is as fresh as the mirror. Idempotent: an unchanged season writes
    nothing. Every write is logged in aid_change_log under one operation_id,
    which the report returns (sub-project 4a). `warnings` lists season-level
    notes (a weighted yes/no answer no applicant gave); they never hold a request.
    """
    # CLOSED-SEASONS-DONE (owner ruling NG-01, CSD-8): nothing changes a closed season's requests, so a replay of one
    # (a historical sync, a named job for an old year) rebuilds nothing. A 200 with the skip, as the intake floor
    # answers, so the Go sync logs no failure. The read's fallback (the Oct 15 rule) means a sync-status blip never
    # refuses an open season's nightly build.
    if await season_done(body.year, lambda: dependencies.dashboard_season()):
        logger.info("Financial-aid intake skipped: closed season year=%s", body.year)
        return asdict(IntakeReport(body.year, 0, 0, 0, 0, 0, 0, 0, 0, 0, skipped_reason=INTAKE_CLOSED_SEASON))
    # Never a warm layer 1 (aid_sync_inputs). The Go FA sync calls this right after writing the mirror and BEFORE its
    # job-completion cache clear, so the season layer 1 holds could predate the mirror this rebuild must see: a new
    # applicant would reach intake a sync late and a deleted row would linger. Clearing the season's fill first makes
    # the build read the mirror as it is now; the generation bump also keeps a fill already in flight, holding the
    # old mirror, from being stored.
    aid_inputs_cache.invalidate_read("load", body.year)
    service = FinancialAidIntakeService(FinancialAidIntakeRepository(pb))
    report = asdict(await service.build(body.year))
    return {**report, "raised_holds": await _date_raised_holds(body.year)}


async def _date_raised_holds(year: int) -> int:
    """#3155: after the build, date each calculator hold the first time it is seen (Today's Holds line clock). A
    clock beside the intake, never part of it: a failure here is logged and the next run records what this one missed,
    so the sync's intake call still succeeds. Prices the season fresh (no cache: it must see the requests this build
    just wrote) and writes nothing a season prices, so no cache is cleared."""
    try:
        return await FinancialAidDecisionsService(
            FinancialAidDecisionsRepository(pb),
            _pricing_rules(),  # the season's facts (#3236, #3048): the holds staff reads show, from the same prices
            GrantsService(GrantsRepository(pb)).register_rows,
        ).record_raised_holds(year)
    except Exception:
        logger.exception("Financial-aid intake: dating the raised holds failed year=%s", year)
        return 0


# --- Campership ledger ticks (sub-project 10b, D78) ---


def _pricing_rules() -> SeasonFactsRules:
    """The approved rules with the season's facts (#3236) written over them, as every staff read prices."""
    return SeasonFactsRules(FinancialAidRulesService(AidRulesRepository(pb)), SeasonFactsRepository(pb))


class FinancialAidLedgerTicksRun(BaseModel):
    year: int = Field(ge=2017, le=2100)


@router.post("/financial-aid/ledger-ticks", response_model=LedgerTicksOut)
async def run_financial_aid_ledger_ticks(body: FinancialAidLedgerTicksRun) -> LedgerTicksOut:
    """Tick Posted where the CampMinder ledger holds camp aid a request's ticks don't cover yet (D78).

    Called by the Go aid-ledger sync (AidPostingsSync) after it writes a season, so the tick sees
    the fresh ledger. First the match job (spec A v2): a match CampMinder posted before Kindred knew is recorded on the
    camper's request, or makes a match-only request. Idempotent: a re-run the same night ticks nothing new. Every tick is one logged
    operation as system:ledger (sub-project 4a). A refusal maps to 422: the Go caller counts any
    failed call as an aid-ledger warning, never a red run."""
    # Never the season cache (layer 2). The Go aid-ledger sync calls this right after writing aid_postings and
    # BEFORE its job-completion cache clear, so a cached season could predate the ledger this tick must see, and
    # the Posted ticks that ledger owes would be missed. It builds fresh; its own ticks commit through
    # commit_aid_writes, whose listener clears the cached season for staff. The match job before the tick (spec A v2)
    # makes a match-only request through casework's own Add a Request planner, over the same repository.
    repository = FinancialAidDecisionsRepository(pb)
    service = FinancialAidDecisionsService(
        repository,
        _pricing_rules(),
        GrantsService(GrantsRepository(pb)).register_rows,
        match_intake=FinancialAidCaseworkService(repository),
    )
    try:
        return await service.ledger_ticks(body.year)
    except FinancialAidError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


# --- Grant placements (campership 3c-2) ---


class GrantPlacementsRun(BaseModel):
    # No season before the first with aid requests: the register has no request to place a grant on.
    year: int = Field(ge=FIRST_PLACEMENT_SEASON, le=2100)


@router.post("/financial-aid/grant-placements")
async def record_grant_placements(body: GrantPlacementsRun) -> dict[str, int]:
    """Record where the grants register places each grant this season, so a past date can replay it (3c-2).

    Called by the Go grant_placements sync step after the aid ledger, for each synced season; never in a dry run
    (Go skips the call). Owner ruling 2026-10-16: this step and the warm after a staff write record placements, and
    an interactive read never does. Idempotent: nothing moved, nothing written. A failure is a 500, which the Go step
    counts as an error, so its card goes FAILED. Register-only: nothing is priced, and no cache is cleared (the
    record commits as system:grant-placement, which changes nothing a season prices)."""
    service = FinancialAidDecisionsService(
        FinancialAidDecisionsRepository(pb),
        _pricing_rules(),
        GrantsService(GrantsRepository(pb)).register_rows,
    )
    return asdict(await service.record_placements(body.year))


# --- Session names ---


@router.post("/session-names/carry")
async def carry_session_names(year: int = Query(ge=2017, le=2100)) -> dict[str, int]:
    """Give each new session of the season the short and tiny names of the session it continues.

    Called by the Go sessions sync after it stored the season, never in a dry run. Idempotent: a session that has names,
    or whose names staff cleared, is left alone. A failure is a 500, which the sync counts as an error."""
    return {"carried": await SessionNamesService(SessionNamesRepository(pb)).carry(year)}
