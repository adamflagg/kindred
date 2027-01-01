"""
Solver Runner Service - Functions for running the bunking solver.

This service handles running solver tasks in background.
Main + AG sessions are automatically fetched together via read_related_session_ids.
"""

import asyncio
import json
import traceback
from datetime import UTC, datetime
from typing import Any

from fastapi import HTTPException
from pocketbase.errors import ClientResponseError

from api.utils.pb_error import pb_error_to_http
from api.utils.pb_filters import pb_escape
from bunking.config import ConfigLoader, current_settings, snapshot_config
from bunking.logging_config import get_logger
from pocketbase import PocketBase

from ..constants.collections import CAMP_SESSIONS, SOLVER_RUNS
from ..dependencies import authenticate_task_pb, create_task_pb_client, prune_solver_runs, solver_runs
from ..settings import get_settings
from .config_snapshot import record_settings
from .data_fetcher import (
    fetch_historical_bunking,
    fetch_lock_groups,
    fetch_session_data_v2,
    prepare_direct_solver_input,
)
from .run_tagging import build_run_details, compose_minimal_run_details
from .solve_executor import run_solve_in_subprocess, solve_and_diagnose

logger = get_logger(__name__)


async def _persist_run_record(
    task_pb: PocketBase, run_id: str, payload: dict[str, Any], *, sweep_id: str | None
) -> Any:
    """Persist the final solver_runs record.

    Sweep children have a pre-created row from /run-sweep (status='pending')
    so we update that row by run_id rather than create a duplicate. Solo
    runs (sweep_id=None) keep the legacy CREATE behavior — no pre-created
    row exists for them. A sweep child whose pre-created row was deleted
    (snapshot rollback raced a child write) falls back to CREATE so the
    record is still persisted instead of silently lost.
    """
    if sweep_id is not None:
        try:
            existing = await asyncio.to_thread(
                task_pb.collection(SOLVER_RUNS).get_first_list_item,
                f'run_id = "{pb_escape(run_id)}"',
            )
        except ClientResponseError as e:
            # Only treat 404 as "pre-created row missing → fall back to CREATE".
            # Transient errors (503, timeout, etc.) re-raise so we don't write
            # a duplicate row when the lookup might have succeeded server-side.
            if e.status != 404:
                raise
            logger.warning(
                "No pre-created PB row for sweep child %s (%s); creating fresh",
                run_id,
                sweep_id,
            )
        else:
            return await asyncio.to_thread(task_pb.collection(SOLVER_RUNS).update, existing.id, payload)
    return await asyncio.to_thread(task_pb.collection(SOLVER_RUNS).create, payload)


async def resolve_session_relation(pb: PocketBase, session_cm_id: int, year: int) -> str | None:
    """Look up the camp_sessions PB id for a (cm_id, year) pair.

    Returns the PB record id if a matching row exists, else None.
    A 404 means no match — non-fatal; callers store NULL relation and
    the row still records via session_id numeric + details.source_label.
    Non-404 errors propagate so writes don't silently drop real failures.
    """
    try:
        rec = await asyncio.to_thread(
            pb.collection(CAMP_SESSIONS).get_first_list_item,
            f"cm_id = {int(session_cm_id)} && year = {int(year)}",
        )
    except ClientResponseError as e:
        if e.status == 404:
            return None
        raise
    return str(rec.id)


def resolve_locked_bunk_occupants(
    locked_bunk_cm_ids: list[int], assignments: list[tuple[int, int]]
) -> dict[int, list[int]]:
    """Map each locked bunk cm_id to the person cm_ids currently assigned to it.

    Pure: builds the freeze map for partial cabin re-solve (#1609) from the current
    board state (``assignments`` = (person_cm_id, bunk_cm_id) pairs). A locked bunk with
    no current occupants maps to an empty list — it stays frozen (admits no one), and a
    non-empty ``locked_bunks`` is what switches the solver into partial-resolve mode.
    """
    locked = set(locked_bunk_cm_ids)
    result: dict[int, list[int]] = {bunk_cm_id: [] for bunk_cm_id in locked_bunk_cm_ids}
    for person_cm_id, bunk_cm_id in assignments:
        if bunk_cm_id in locked:
            result[bunk_cm_id].append(person_cm_id)
    return result


async def run_solver_task_v2(
    run_id: str,
    session_cm_id: int,
    year: int,
    time_limit: int,
    scenario: str | None = None,
    debug_constraints: dict[str, Any] | None = None,
    respect_locks: bool = True,
    locked_bunk_cm_ids: list[int] | None = None,
    scenario_name: str | None = None,
    sweep_id: str | None = None,
    sweep_label: str | None = None,
    frozen_input: Any = None,
    frozen_config: ConfigLoader | None = None,
) -> None:
    """Background task to run the solver with direct bunk_requests data."""
    # Minimal details available even if the run fails before tagging. Includes
    # git_sha + source_label + source_kind (no PocketBase needed) so failed
    # sweep children render the same column set as their successful siblings
    # in the impact-analysis sweep view — not blank rows alongside.
    # session_attendee_count and config_snapshot are filled in below, as soon
    # as the run has its campers and its settings.
    minimal_details: dict[str, Any] = compose_minimal_run_details(
        # Raw cm_id form matches _lookup_session_short_name's PB-failure
        # fallback, so failed-run rows align with successful siblings in the
        # sweep impact-analysis UI. No PB available here (pre-auth).
        session_label=f"{session_cm_id}",
        scenario_id=scenario,
        scenario_name=scenario_name,
        sweep_id=sweep_id,
        sweep_label=sweep_label,
        time_limit_seconds=time_limit,
    )

    # Create a new PocketBase client for this background task
    task_pb = create_task_pb_client()
    settings = get_settings()

    try:
        # Authenticate the task-specific client
        logger.info("Authenticating task-specific PocketBase client...")
        await authenticate_task_pb(task_pb)
        logger.info("Task PocketBase client authenticated successfully")

        solver_runs[run_id]["started_at"] = datetime.now(UTC)
        solver_runs[run_id]["status"] = "running"

        # If a sweep pre-resolved inputs and froze them at sweep kickoff,
        # reuse that snapshot so each child run sees identical inputs
        # regardless of mid-sweep PB writes (sync, etc.). Otherwise resolve
        # PB freshly.
        #
        # Defensive deepcopy: this function mutates solver_input in place
        # (existing_assignments / lock_groups_data when respect_locks=False)
        # so without a copy, the frozen snapshot would be corrupted for
        # subsequent sweep children. model_copy(deep=True) is microseconds
        # for the typical session size — far cheaper than re-fetching from PB.
        last_year_unread = False
        if frozen_input is not None:
            logger.info(f"Reusing frozen solver input from sweep {sweep_id}")
            solver_input = frozen_input.model_copy(deep=True)
        else:
            logger.info(f"Fetching data for session CM ID {session_cm_id} year {year} scenario={scenario}")
            attendees_data, bunks_data, requests_data, assignments_data, bunk_plans_data = await fetch_session_data_v2(
                session_cm_id, year, task_pb, scenario=scenario
            )
            historical_bunking = await fetch_historical_bunking(session_cm_id, year, task_pb)
            last_year_unread = historical_bunking is None
            solver_input = prepare_direct_solver_input(
                attendees_data,
                bunks_data,
                requests_data,
                assignments_data,
                bunk_plans_data,
                year=year,
                historical_bunking=historical_bunking,
            )

        minimal_details["session_attendee_count"] = len(solver_input.persons)

        # Fetch lock groups if running in scenario mode and the run keeps them (skip if
        # frozen_input was passed — the sweep snapshotter is responsible for including them).
        if scenario and respect_locks and frozen_input is None:
            lock_groups = await fetch_lock_groups(
                scenario=scenario,
                session_cm_id=session_cm_id,
                year=year,
                pb_client=task_pb,
            )
            solver_input.lock_groups_data = lock_groups

        # Stream C: the solver now ignores input.allow_overflow — it always
        # auto-runs pass 2 with overflow + lex penalty when pass 1 (strict
        # 12-cap) returns INFEASIBLE. No checkbox, no explicit gate.

        # Partial cabin re-solve (#1609): freeze the selected cabins' current rosters.
        # Resolve occupants from existing_assignments BEFORE any respect_locks clearing so
        # the cabin lock is independent of the friend-group toggle.
        if locked_bunk_cm_ids:
            assignment_pairs = [(a.person_cm_id, a.bunk_cm_id) for a in solver_input.existing_assignments]
            solver_input.locked_bunks = resolve_locked_bunk_occupants(locked_bunk_cm_ids, assignment_pairs)

        # If respect_locks is disabled, clear existing assignments and group locks
        # so the solver is free to reassign all campers from scratch
        if not respect_locks:
            solver_input.existing_assignments = []
            solver_input.lock_groups_data = {}
            logger.info("respect_locks=False: cleared existing assignments and group locks")

        # Run solver
        logger.info(
            f"Running direct solver with {len(solver_input.persons)} persons and {len(solver_input.requests)} requests"
        )

        # One copy for the whole run, and the record is of that copy: a setting saved while it solves is for the next.
        config_service = frozen_config or await asyncio.to_thread(current_settings)
        minimal_details["config_snapshot"] = record_settings(config_service)

        # Run solver (main + AG sessions are automatically fetched together).
        # The compute block (solve + failure diagnostics) lives in
        # solve_executor; by default it executes in a throwaway spawn child so
        # the CP-SAT memory high-water mark returns to the OS when the run
        # ends (prod swap incident 2026-06-12). SOLVER_SUBPROCESS=false falls
        # back to the legacy in-thread path — still off the event loop, which
        # must stay responsive for status polls / health checks.
        if settings.solver_subprocess:
            config_values = snapshot_config(config_service)
            logger.info(f"Running solver in subprocess ({len(config_values)} config keys snapshotted)")
            outcome = await run_solve_in_subprocess(solver_input, time_limit, debug_constraints, config_values)
        else:
            logger.info("Running solver in-thread (SOLVER_SUBPROCESS disabled)")
            outcome = await asyncio.to_thread(
                solve_and_diagnose, solver_input, time_limit, debug_constraints, config_service
            )

        if outcome.result is None:
            # Diagnostics are best-effort: absent fields stay absent in
            # solver_runs, matching the legacy key-absent semantics (#1638).
            if outcome.impossibility_report is not None:
                solver_runs[run_id]["impossibility_report"] = outcome.impossibility_report
            if outcome.infeasibility_cause is not None:
                solver_runs[run_id]["infeasibility_cause"] = outcome.infeasibility_cause
            if outcome.parent_paramount_iis is not None:
                solver_runs[run_id]["parent_paramount_iis"] = outcome.parent_paramount_iis
            if outcome.localization is not None:
                solver_runs[run_id]["localization"] = outcome.localization
            raise ValueError("Solver failed to find a solution")

        result = outcome.result

        # Build bunk name map for results
        bunk_cm_to_name = {b.campminder_id: b.name for b in solver_input.bunks}

        # Calculate assignments_changed by comparing existing vs new
        # Build map of existing: person_cm_id → bunk_cm_id
        existing_assignments_map = {}
        for existing in solver_input.existing_assignments:
            existing_assignments_map[existing.person_cm_id] = existing.bunk_cm_id

        # Count changes
        assignments_changed = 0
        new_assignments = 0
        for assignment in result.assignments:
            old_bunk = existing_assignments_map.get(assignment.person_cm_id)
            if old_bunk is None:
                new_assignments += 1
            elif old_bunk != assignment.bunk_cm_id:
                assignments_changed += 1

        logger.info(
            f"Solver produced {len(result.assignments)} assignments: {assignments_changed} changed, {new_assignments} new"
        )

        # Store results
        solver_runs[run_id]["status"] = "completed"
        solver_runs[run_id]["completed_at"] = datetime.now(UTC)

        # Merge calculated stats into result.stats
        stats_with_changes = {
            **(result.stats or {}),
            "assignments_changed": assignments_changed,
            "new_assignments": new_assignments,
            "last_year_unread": last_year_unread,
        }

        results_data: dict[str, Any] = {
            "assignments": {
                str(assignment.person_cm_id): bunk_cm_to_name.get(assignment.bunk_cm_id, str(assignment.bunk_cm_id))
                for assignment in result.assignments
            },
            "stats": stats_with_changes,
            "satisfied_requests": {
                str(person_cm_id): request_ids for person_cm_id, request_ids in result.satisfied_requests.items()
            },
        }

        solver_runs[run_id]["results"] = results_data
        solver_runs[run_id]["scenario"] = scenario
        # Stream C: keep overflow_used in the in-memory run too (not just pb_data)
        # so GET /solver/run/{id} surfaces it and the frontend overflow toast fires.
        solver_runs[run_id]["overflow_used"] = result.overflow_used
        # Stream D: True when break-glass relaxed the request layer to place everyone.
        solver_runs[run_id]["break_glass_used"] = result.break_glass_used

        # Compose run-tagging details (git SHA, config snapshot, source labels,
        # scenario_id_at_run, attendee count, sweep grouping). Best-effort —
        # if it fails, fall back to the minimal details computed at function entry
        # so persistence still happens with consistent keys.
        try:
            details = await build_run_details(
                pb=task_pb,
                session_cm_id=session_cm_id,
                year=year,
                scenario_id=scenario,
                scenario_name=scenario_name,
                session_attendee_count=len(solver_input.persons),
                sweep_id=sweep_id,
                sweep_label=sweep_label,
                config_snapshot=minimal_details["config_snapshot"],
            )
        except Exception as tag_error:
            logger.warning(f"Run tagging failed: {tag_error}")
            details = dict(minimal_details)
        details["time_limit_seconds"] = time_limit

        # Record in PocketBase. Sweep children have a pre-created row written
        # at /run-sweep kickoff so the frontend can show the in-progress banner
        # across page refreshes — for those, update the existing row rather
        # than create a duplicate. Solo runs keep CREATE.
        try:
            pb_data: dict[str, Any] = {
                "run_id": run_id,
                "session": await resolve_session_relation(task_pb, session_cm_id, year),
                "session_id": session_cm_id,
                "year": year,
                "status": "success",
                "started_at": solver_runs[run_id]["started_at"].strftime("%Y-%m-%d %H:%M:%S.000Z"),
                "completed_at": solver_runs[run_id]["completed_at"].strftime("%Y-%m-%d %H:%M:%S.000Z"),
                "result": json.dumps(solver_runs[run_id]["results"]),
                "stats": json.dumps(stats_with_changes),
                "details": json.dumps(details),
                # Stream C: number of bunks at 13-cap; 0 on a clean 12-cap solve.
                "overflow_used": result.overflow_used,
                # Stream D: True when break-glass relaxed the request layer to place everyone.
                "break_glass_used": result.break_glass_used,
            }
            if scenario:
                pb_data["scenario"] = scenario
            logger.debug(f"Attempting to save to PocketBase with data: {pb_data}")

            pb_record = await _persist_run_record(task_pb, run_id, pb_data, sweep_id=sweep_id)
            logger.info(f"Persisted PocketBase record: {pb_record.id}")
        except Exception as pb_error:
            logger.error(f"Failed to save to PocketBase: {type(pb_error).__name__}: {pb_error}")
            logger.error(f"Traceback: {traceback.format_exc()}")

        logger.info(f"Solver run {run_id} completed successfully")
        prune_solver_runs()

    except Exception as e:
        logger.error(f"Solver run {run_id} failed: {e}", exc_info=True)
        # Staff read this one: str() of an HTTPException puts the status code in front, and str() of a
        # ClientResponseError is a dump with PocketBase's own address in it.
        shown = pb_error_to_http(e) if isinstance(e, ClientResponseError) else e
        message = str(shown.detail) if isinstance(shown, HTTPException) else str(shown)
        solver_runs[run_id]["status"] = "failed"
        solver_runs[run_id]["error_message"] = message
        solver_runs[run_id]["completed_at"] = datetime.now(UTC)

        # Record failure in PocketBase. Persist `details` (with sweep_id /
        # sweep_label / scenario_id_at_run / time_limit_seconds) so failed
        # sweep children group correctly with their successful siblings in
        # the impact-analysis UI rather than appearing as orphans.
        try:
            try:
                failure_session_relation = await resolve_session_relation(task_pb, session_cm_id, year)
            except Exception:
                failure_session_relation = None
            failure_payload = {
                "run_id": run_id,
                "session": failure_session_relation,
                "session_id": session_cm_id,
                "year": year,
                "status": "failed",
                "started_at": solver_runs[run_id]
                .get("started_at", datetime.now(UTC))
                .strftime("%Y-%m-%d %H:%M:%S.000Z"),
                "completed_at": solver_runs[run_id]["completed_at"].strftime("%Y-%m-%d %H:%M:%S.000Z"),
                "error": json.dumps({"message": message}),
                "details": json.dumps(minimal_details),
                # Stream C: actionable diagnosis if the orchestrator provided one
                # (e.g., "Locked group G spans 36 months — split or override").
                "infeasibility_diagnosis": solver_runs[run_id].get("infeasibility_cause", "") or "",
            }
            await _persist_run_record(task_pb, run_id, failure_payload, sweep_id=sweep_id)
        except Exception:  # noqa: S110 — intentional silent handling
            pass
        prune_solver_runs()
