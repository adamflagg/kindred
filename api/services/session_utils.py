"""
Session utilities for the Bunking API.

This module provides session-related utility functions used across multiple routers.
"""

import asyncio

from fastapi import HTTPException

from api.utils.cancelled import is_cancelled
from bunking.logging_config import get_logger
from pocketbase import PocketBase

logger = get_logger(__name__)


def session_not_found(session_cm_id: int, year: int) -> HTTPException:
    """The answer for a session that does not exist. A cancelled one gets the same."""
    return HTTPException(
        status_code=404,
        detail=f"Session with CampMinder ID {session_cm_id} not found for year {year}",
    )


async def refuse_cancelled_session(session_cm_id: int, year: int, pb_client: PocketBase) -> None:
    """For a route that answers from memory before it reads anything: 404 when staff marked the session cancelled."""
    sessions = await asyncio.to_thread(
        pb_client.collection("camp_sessions").get_full_list,
        query_params={"filter": f"cm_id = {session_cm_id} && year = {year}"},
    )
    if any(is_cancelled(session) for session in sessions):
        raise session_not_found(session_cm_id, year)


async def read_related_session_ids(session_cm_id: int, year: int, pb_client: PocketBase) -> list[int]:
    """
    Get all related session IDs for a given session; a failed read raises.

    Only AG (All-Gender) sessions are considered "related" to their parent main session.
    Embedded sessions (2a, 2b, 3a) are fully independent and solved separately.

    Args:
        session_cm_id: The CampMinder ID of the main session
        year: The year to filter by (CampMinder reuses session IDs across years)
        pb_client: PocketBase client to use

    Returns:
        List of all related session CampMinder IDs (including the original)
    """
    related_ids = [session_cm_id]

    # Get the main session info - filter by year since cm_id is reused across years
    main_sessions = await asyncio.to_thread(
        pb_client.collection("camp_sessions").get_full_list,
        query_params={"filter": f"cm_id = {session_cm_id} && year = {year}"},
    )

    if not main_sessions:
        logger.warning(f"Session {session_cm_id} for year {year} not found")
        return related_ids

    main_session = main_sessions[0]
    session_name = getattr(main_session, "name", "")
    session_type = getattr(main_session, "session_type", "")

    # Only main sessions have related AG sessions
    # Embedded sessions are independent - they have no children
    if session_type != "main":
        logger.info(f"Session {session_cm_id} ({session_name}) is type '{session_type}' - no related sessions")
        return related_ids

    # Find AG sessions that have this session as their parent (for the same year)
    # AG sessions have session_type='ag' and parent_id pointing to main session's cm_id
    ag_sessions = await asyncio.to_thread(
        pb_client.collection("camp_sessions").get_full_list,
        query_params={"filter": f'session_type = "ag" && parent_id = {session_cm_id} && year = {year}'},
    )

    for session in ag_sessions:
        if is_cancelled(session):
            continue
        cm_id = getattr(session, "cm_id", None)
        if cm_id is None or cm_id <= 0:
            logger.warning(
                f"AG session linked to parent {session_cm_id} year {year} is missing a valid cm_id "
                f"(got {cm_id!r}) — skipping to avoid emitting session_id=0 in downstream filters"
            )
            continue
        related_ids.append(cm_id)

    logger.debug(f"Session {session_cm_id} ({session_name}) year {year} has related AG sessions: {related_ids}")

    return related_ids
