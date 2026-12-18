"""Builds the session lineage resolver from a metrics repository (session lineages PR1).

The resolver (`bunking.session_lineage.SessionLineages`) is pure; this is the one place that reads the table and the
sessions for it. It always reads ALL rows and ALL scope sessions of ALL seasons: inheritance walks back through earlier
seasons, so a partial set would read a kept id as new.
"""

from __future__ import annotations

from typing import Any

from api.utils.session_metrics import SessionPick
from bunking.logging_config import get_logger
from bunking.session_lineage import SessionLineages, rows_from_records

logger = get_logger(__name__)


async def load_session_lineages(repo: Any) -> SessionLineages:
    """The resolver for every season, from `repo` (a `MetricsRepository` or `MetricsSQLRepository`).

    An empty `session_lineages` table is not an error: the resolver then pairs by id continuity alone (a kept id in a
    new season), and a renamed session reads as new. That is a deployment with no private lineage file, or one whose
    file has not been loaded, so it logs ONE warning per load rather than a line per session.
    """
    records = await repo.fetch_session_lineage_rows()
    sessions = await repo.fetch_lineage_sessions()
    rows = rows_from_records(records)
    if not rows:
        logger.warning("session_lineages is empty: sessions pair by id continuity only, a renamed session reads as new")
    return SessionLineages(rows, sessions)


async def load_session_pick(repo: Any, picked_year: int, session_cm_id: int | None) -> SessionPick | None:
    """A summer metrics page's picked session, with the resolver loaded for it; None when nothing is picked.

    ``picked_year`` is the season whose session list the pick came from (each endpoint knows which: the viewed year).
    The table and every season's sessions are read only when a session is picked, once per request.
    """
    if session_cm_id is None:
        return None
    return SessionPick(year=picked_year, cm_id=int(session_cm_id), lineages=await load_session_lineages(repo))
