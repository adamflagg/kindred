#!/usr/bin/env python3
"""Process Bunk Requests - Main entry point for V2 bunk request processing

This script provides a clean interface to the three-phase bunk request processor.
It handles configuration, initialization, and execution of the request processing pipeline."""

import argparse
import asyncio
import json
import logging
import os
import sys
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

from api.services.camp_calendar import default_season_year
from bunking.logging_config import TRACE, get_logger, install_sensitive_query_redaction

# Add parent directories to path
sys.path.insert(0, str(Path(__file__).parent.parent.parent.parent))

from uuid import uuid4

from pocketbase import PocketBase

from .data.data_access_context import DataAccessContext
from .data.pocketbase_wrapper import PocketBaseWrapper
from .data.repositories import SessionRepository
from .debug.trace_collector import NoOpTraceCollector, TraceCollector
from .integration.openai_provider import OpenAIProvider
from .orchestrator import RequestOrchestrator
from .orchestrator.answers_read import report_answers
from .orchestrator.orchestrator import EnrollmentLoadError
from .orchestrator.target_enrollment_reconcile import reconcile_targets
from .shared.constants import ALL_PROCESSING_FIELDS, validate_source_fields
from .shared.own_thread import on_own_thread

# Setup logging
logger = get_logger(__name__)

# Run source for a processing run. Mirrors the debug_pipeline_runs.trigger
# PocketBase select field (see pb_migrations/1500000111). Kept here as the
# single source of truth so the API boundary and the processor agree.
TriggerType = Literal["upload", "scheduled", "manual"]

FORCE_WITH_DRY_RUN = "--force cannot be combined with --dry-run: it clears the answers' 'processed' flags, a write"


def load_configuration() -> dict[str, Any]:
    """Load configuration from environment and config files.

    Required environment variables:
    - POCKETBASE_ADMIN_EMAIL: Admin email for PocketBase authentication
    - POCKETBASE_ADMIN_PASSWORD: Admin password for PocketBase authentication

    AI settings are not here: ConfigLoader.get_ai_config is their one source.
    """
    config: dict[str, Any] = {
        "pb_url": os.getenv("POCKETBASE_URL", "http://127.0.0.1:8090"),
        "pb_email": os.getenv("POCKETBASE_ADMIN_EMAIL"),
        "pb_password": os.getenv("POCKETBASE_ADMIN_PASSWORD"),
        "year": int(os.environ["CURRENT_YEAR"]) if os.getenv("CURRENT_YEAR") else default_season_year(),
    }

    # Validate required configuration
    if not config["pb_email"] or not config["pb_password"]:
        raise ValueError(
            "Missing required PocketBase credentials. "
            "Set POCKETBASE_ADMIN_EMAIL and POCKETBASE_ADMIN_PASSWORD environment variables."
        )

    return config


class AIModelUnavailableError(RuntimeError):
    """The configured AI model cannot serve this run, so the run stops before touching any answer."""


async def check_ai_model(orchestrator: RequestOrchestrator) -> str | None:
    """Stop the run if its AI model is gone; return a warning to report if it is about to go.

    Without this, a retired model fails every Phase 1 parse with an error that is not retried, and
    the run marks every answer processed anyway. Only the OpenAI provider has a model to check.
    """
    provider = orchestrator.ai_provider
    if not isinstance(provider, OpenAIProvider):
        return None
    # OpenAI's shutdown dates are calendar days in UTC, not camp days (which start at 9am Pacific).
    check = await provider.check_model(datetime.now(UTC).date())
    if not check.available:
        raise AIModelUnavailableError(check.message or f"AI model {provider.model} is not available")
    if check.warning:
        logger.warning(check.warning)
    return check.warning


@on_own_thread
async def process_bunk_requests(
    data_source: str,
    year: int,
    session_cm_ids: list[int],
    test_limit: int | None = None,
    clear_existing: bool = False,
    dry_run: bool = False,
    source_fields: list[str] | None = None,
    force: bool = False,
    debug: bool = False,
    collect_traces: bool = False,
    trigger: TriggerType = "manual",
) -> dict[str, Any]:
    """Process bunk requests from a data source.

    Args:
        data_source: Path to data file or 'database' for direct DB access
        year: Year to process
        session_cm_ids: List of Session CM IDs to process (including related sessions)
        test_limit: Optional limit for testing
        clear_existing: Whether to clear existing requests
        dry_run: If True, write no request and mark no answer read. The AI is still called, and paid for.
            Traces (`collect_traces`) are debug records and are still saved.
        source_fields: Optional list of source fields to filter by
        force: If True, clear processed flags before fetching (enables reprocessing)
        debug: If True, enable verbose AI parse logging
        collect_traces: If True, enable pipeline trace collection for debugging
        trigger: What initiated this processing run (e.g. 'manual', 'upload', 'scheduled')

    Returns:
        Processing results

    Raises:
        ValueError: On `force` with `dry_run`. Forcing means clearing the answers' `processed` flags, and
            without that a dry run would find nothing to read.
    """
    if force and dry_run:
        raise ValueError(FORCE_WITH_DRY_RUN)

    # Create trace collector based on flag
    trace_collector: TraceCollector
    if collect_traces:
        run_id = uuid4().hex
        trace_collector = TraceCollector(run_id=run_id, trigger=trigger)
    else:
        trace_collector = NoOpTraceCollector()

    # Create DataAccessContext - handles PocketBase connection and authentication
    # ConfigLoader (used by orchestrator) will load AI config from PocketBase
    data_context = DataAccessContext(year=year)
    data_context.initialize_sync()  # Initialize connection before use

    # Create orchestrator with data context (new pattern). Building it loads the season's
    # enrollments, and a failed load raises before the try/finally below can close the context.
    try:
        orchestrator = RequestOrchestrator(
            year=year,
            session_cm_ids=session_cm_ids,
            data_context=data_context,
            debug=debug,
            trace_collector=trace_collector,
        )
    except Exception:
        data_context.close()
        raise

    # Get pb reference for database loading (DataAccessContext provides it)
    pb = data_context.pb_client

    try:
        # Load data
        if data_source == "database":
            # Load from bunk_requests table
            raw_requests = await load_from_database(pb, year, session_cm_ids, test_limit, source_fields, force)
        else:
            # Load from file (CSV, etc.)
            raw_requests = await load_from_file(data_source, test_limit)

        # Extract already_processed count from metadata (if present)
        already_processed_count = 0
        if raw_requests:
            already_processed_count = raw_requests[0].get("_already_processed_count", 0)

        # Nothing to process: return before the model check, so an empty run never calls OpenAI
        if not raw_requests or (len(raw_requests) == 1 and raw_requests[0].get("_empty")):
            logger.info("No new requests to process (all already processed)")
            # Campers cancel, move and get in between uploads too, so their friends' requests are still checked.
            target_counts = {} if dry_run else reconcile_targets(pb, year)
            return {
                "success": True,
                "statistics": {"requests_created": 0, **target_counts},
                "already_processed": already_processed_count,
            }

        logger.info(f"Loaded {len(raw_requests)} requests to process")

        # Diagnostic: Log field breakdown
        field_counts: dict[str, int] = {}
        for row in raw_requests:
            for key in row.get("_original_request_ids", {}):
                field_counts[key] = field_counts.get(key, 0) + 1
        logger.info(f"Field breakdown: {field_counts}")

        # Diagnostic: Log AI config. No part of the key goes in a log, only whether there is one.
        ai_config = orchestrator.ai_config
        key_state = "set" if ai_config.get("api_key") else "not set"
        logger.info(
            f"AI config: provider={ai_config.get('provider')}, model={ai_config.get('model')}, api_key={key_state}"
        )

        # The model is checked only when some answer needs AI: dropdown answers are mapped without it.
        model_warnings: list[str] = []

        async def check_model_before_ai() -> None:
            warning = await check_ai_model(orchestrator)
            if warning:
                model_warnings.append(warning)

        # Reading an answer clears its "changed" mark, so the run's trace is what remembers it: the session board
        # shows it as "changed answer" for as long as this upload is the season's newest to be read.
        trace_collector.changed_answers = {
            row["_original_request_ids"][field] for row in raw_requests for field in row.get("_changed_fields", [])
        }

        # Process requests
        result = await orchestrator.process_requests(
            raw_requests=raw_requests,
            clear_existing=clear_existing,
            progress_callback=lambda current, total, message: logger.info(f"Progress: {current}/{total} - {message}"),
            before_ai_parse=check_model_before_ai,
            dry_run=dry_run,
        )

        # Every AI call failed: the model went away mid-run. Fail the run (the job reports it) and
        # mark nothing, so every answer is read on the next run.
        stats = result.get("statistics", {})
        api_errors = stats.get("phase1_api_errors", 0)
        if api_errors and api_errors == stats.get("ai_parse_requests"):
            raise AIModelUnavailableError(
                f"Every AI parse in this run ({api_errors}) failed with an API error; no answer was marked processed"
            )

        # Add already_processed count to result
        result["already_processed"] = already_processed_count
        if model_warnings:
            result.setdefault("warnings", []).extend(model_warnings)

        # Mark original_bunk_requests as processed (unless dry run)
        answers = result.pop("answers", [])
        if not dry_run and result.get("success") and raw_requests:
            if without_request := report_answers(answers):
                result.setdefault("warnings", []).extend(without_request)

            # Get loader from first row metadata
            loader = raw_requests[0].get("_loader")
            if loader:
                # Collect all original request IDs that were processed. An answer whose request
                # could not be saved stays unprocessed, so the next run retries it.
                failed_ids = set(result.get("failed_source_request_ids", []))
                processed_ids: list[str] = []
                for row in raw_requests:
                    ids = row.get("_original_request_ids", {})
                    processed_ids.extend(i for i in ids.values() if i not in failed_ids)
                if failed_ids:
                    logger.warning(f"Leaving {len(failed_ids)} original_bunk_requests unprocessed to retry next run")

                if processed_ids:
                    marked = loader.mark_as_processed(processed_ids)
                    logger.info(f"Marked {marked} original_bunk_requests as processed")
                    result["original_requests_marked"] = marked

        # Handle dry run
        if dry_run:
            logger.info("Dry run mode - not saving to database")
            result["dry_run"] = True

        return result

    finally:
        # Flush traces after processing (fire-and-forget on failure)
        # In finally block so partial traces are preserved even if processing fails
        if trace_collector.enabled:
            try:
                await trace_collector.flush(
                    data_context.pb_client,
                    run_metadata={
                        "year": year,
                        "session": ",".join(str(s) for s in session_cm_ids),
                        "source_fields": source_fields or [],
                        "limit": test_limit or 0,
                        "force": force,
                    },
                )
            except Exception as e:
                logger.warning("Failed to flush traces: %s", e, exc_info=True)

        # Clean up resources (closes AI provider HTTP client)
        await orchestrator.close()
        # DataAccessContext cleanup
        data_context.close()


def run_totals(result: dict[str, Any]) -> dict[str, int]:
    """The created / updated / skipped / errors counts a processing run reports.

    - updated: stored requests the friend check changed (target_enrollment_reconcile.py).
    - skipped: answers the resolver left ambiguous, plus requests that already existed.
    - errors: requests that could not be saved, and one more when the run itself did not succeed.
    """
    stats = result.get("statistics", {})
    return {
        "created": stats.get("requests_created", 0),
        "updated": sum(stats.get(f"target_{what}_count", 0) for what in ("declined", "reopened", "updated")),
        "skipped": stats.get("phase2_ambiguous", 0) + stats.get("requests_skipped_existing", 0),
        "errors": stats.get("requests_save_failed", 0) + (0 if result.get("success") else 1),
    }


async def load_from_database(
    pb: PocketBase | PocketBaseWrapper,
    year: int,
    session_cm_ids: list[int],
    limit: int | None,
    source_fields: list[str] | None = None,
    force: bool = False,
) -> list[dict[str, Any]]:
    """Load raw request data from original_bunk_requests table.

    Fetches records that need processing:
    - processed IS NULL (never processed)
    - If force=True, first clears processed flags to enable reprocessing

    Only loads and marks as processed records for people in the target sessions.

    Filter order: Year → Source Field → Session → Limit
    """
    # Initialize loader with session filter
    from .integration.original_requests_loader import (  # noqa: PLC0415 — test patches integration.original_requests_loader.OriginalRequestsLoader; top-level binding bypasses the patch
        OriginalRequestsLoader,
    )

    try:
        loader = OriginalRequestsLoader(pb, year, session_cm_ids=session_cm_ids)
        loader.load_persons_cache()
    except Exception as e:
        raise EnrollmentLoadError(year, e) from e

    # Determine which fields to process
    # If source_fields provided, use those; otherwise use all
    fields_to_process = source_fields or ALL_PROCESSING_FIELDS

    # Force mode: clear processed flags to enable reprocessing (same logic as Go)
    if force:
        cleared = loader.clear_processed_flags(fields=fields_to_process, limit=limit)
        logger.info(f"Force mode: cleared {cleared} processed flags")

    # Count already processed records for visibility in stats
    already_processed_count = loader.count_already_processed(fields=fields_to_process)
    if already_processed_count > 0:
        logger.info(f"Found {already_processed_count} already processed records (skipped)")

    # Fetch requests needing processing
    # AI fields (bunk_with, not_bunk_with, bunking_notes, internal_notes) go to AI
    # Direct parse fields (socialize_with) are parsed without AI in orchestrator
    original_requests = loader.fetch_requests_needing_processing(fields=fields_to_process, limit=limit)

    if not original_requests:
        logger.info("No requests need processing")
        # Return empty list but with metadata for already_processed count
        return (
            [{"_already_processed_count": already_processed_count, "_empty": True}]
            if already_processed_count > 0
            else []
        )

    logger.info(f"Found {len(original_requests)} original_bunk_requests to process")

    # Convert to orchestrator format
    raw_requests = loader.convert_to_orchestrator_input(original_requests)
    logger.info(f"Converted to {len(raw_requests)} orchestrator rows")

    # Store loader reference and already_processed count as metadata
    if raw_requests:
        raw_requests[0]["_loader"] = loader
        raw_requests[0]["_already_processed_count"] = already_processed_count

    return raw_requests


async def load_from_file(file_path: str, limit: int | None) -> list[dict[str, Any]]:
    """Load raw request data from a file"""
    # This would load from CSV or other file formats
    # For now, return empty list
    logger.warning("File loading not yet implemented")
    return []


def main() -> None:
    """Main entry point"""
    parser = argparse.ArgumentParser(description="Process bunk requests using V2 three-phase pipeline")
    parser.add_argument(
        "--year",
        type=int,
        default=None,
        help="Year to process (default: CURRENT_YEAR, else the configured season; never a hard-coded year)",
    )
    parser.add_argument(
        "--session",
        type=str,
        required=True,
        help=("Session to process. Use 'all' for all bunking sessions, or a numeric cm_id for a specific session."),
    )
    parser.add_argument(
        "--source-field",
        type=str,
        action="append",
        default=None,
        help=(
            f"Source field(s) to process (can specify multiple). "
            f"Options: {', '.join(ALL_PROCESSING_FIELDS)}. Default: all fields"
        ),
    )
    parser.add_argument("--source", default="database", help="Data source (database or file path)")
    parser.add_argument("--test-limit", type=int, help="Limit processing for testing")
    parser.add_argument("--clear-existing", action="store_true", help="Clear existing requests first")
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Write nothing: no request saved, cleared or updated, no answer marked read. Still calls the paid AI. "
        "Reads only answers not processed yet, so it cannot be combined with --force",
    )
    parser.add_argument("--stats-output", type=str, help="Write JSON stats to this file (for Go integration)")
    parser.add_argument("--debug", action="store_true", help="Enable debug logging")
    parser.add_argument("--trace", action="store_true", help="Enable trace logging (very verbose)")
    parser.add_argument(
        "--force",
        action="store_true",
        help=(
            "Force reprocessing by clearing 'processed' flags in original_bunk_requests "
            "(same logic as Go API). Use with --clear-existing for full reprocess."
        ),
    )

    args = parser.parse_args()
    if args.force and args.dry_run:
        parser.error(FORCE_WITH_DRY_RUN)

    # Setup logging - import TRACE level for trace mode
    if args.trace:
        log_level = TRACE
    elif args.debug:
        log_level = logging.DEBUG
    else:
        log_level = logging.INFO

    logging.basicConfig(
        level=log_level,
        format="%(asctime)s - %(name)s - %(levelname)s - %(message)s",
    )
    # Same catch-all as the API: a failed PocketBase name search logs its URL, filter and all.
    install_sensitive_query_redaction()
    # Suppress noisy HTTP client logging (unless trace mode)
    if not args.trace:
        logging.getLogger("httpx").setLevel(logging.WARNING)
        logging.getLogger("httpcore").setLevel(logging.WARNING)
        logging.getLogger("openai").setLevel(logging.WARNING)

    # Validate source fields if provided
    source_fields: list[str] | None = None
    if args.source_field:
        try:
            source_fields = validate_source_fields(args.source_field)
            logger.info(f"Filtering to source fields: {source_fields}")
        except ValueError as e:
            parser.error(str(e))

    # Run processing
    try:
        # Get all related sessions using existing function
        async def process_with_related_sessions() -> dict[str, Any]:
            # Initialize PocketBase and authenticate first
            config = load_configuration()
            year: int = args.year if args.year is not None else config["year"]
            pb = PocketBase(config["pb_url"])

            try:
                pb.collection("_superusers").auth_with_password(config["pb_email"], config["pb_password"])
                logger.info("Authenticated with PocketBase for session lookup")
            except Exception as e:
                logger.error(f"Failed to authenticate: {e}")
                raise

            # Resolve session using dynamic lookup (supports 1, 2, 2a, 3a, toc, all, etc.)
            session_repo = SessionRepository(pb)
            try:
                session_cm_ids = session_repo.resolve_session_cm_ids(args.session, year)
            except ValueError as e:
                logger.error(str(e))
                raise
            logger.info(f"Session '{args.session}' resolved to: {session_cm_ids}")

            return await process_bunk_requests(
                data_source=args.source,
                year=year,
                session_cm_ids=session_cm_ids,
                test_limit=args.test_limit,
                clear_existing=args.clear_existing,
                dry_run=args.dry_run,
                source_fields=source_fields,
                force=args.force,
                debug=args.debug,
            )

        result = asyncio.run(process_with_related_sessions())

        # Write stats to file if requested (for Go integration)
        if args.stats_output:
            stats_output = {
                "success": result.get("success", False),
                **run_totals(result),
                "already_processed": result.get("already_processed", 0),
            }
            with open(args.stats_output, "w") as f:
                json.dump(stats_output, f)
            logger.info(f"Wrote stats to {args.stats_output}")

        if not result["success"]:
            sys.exit(1)

    except Exception as e:
        logger.error(f"Fatal error: {e}")
        # Write error stats to file if requested
        if args.stats_output:
            with open(args.stats_output, "w") as f:
                json.dump({"success": False, "created": 0, "updated": 0, "skipped": 0, "errors": 1}, f)
        sys.exit(1)


if __name__ == "__main__":
    main()
