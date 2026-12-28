"""Builds the session lineage resolver from a metrics repository (session lineages PR1).

The resolver (`bunking.session_lineage.SessionLineages`) is pure; this is the one place that reads the table and the
sessions for it. It always reads ALL rows and ALL scope sessions of ALL seasons: inheritance walks back through earlier
seasons, so a partial set would read a kept id as new.
"""

from __future__ import annotations

from typing import Any

from api.utils.session_metrics import Picked
from bunking.logging_config import get_logger
from bunking.session_lineage import SessionLineages, rows_from_records

logger = get_logger(__name__)


async def load_session_lineages(repo: Any) -> SessionLineages:
    """The resolver for every season, from `repo` (a `MetricsRepository` or `MetricsSQLRepository`).

    An empty `session_lineages` table is not an error: the resolver then pairs by id continuity alone (a kept id in a
    new season), and a renamed session reads as new. That is a database nobody has linked sessions in yet, so it logs
    ONE warning per load rather than a line per session.
    """
    records = await repo.fetch_session_lineage_rows()
    sessions = await repo.fetch_lineage_sessions()
    rows = rows_from_records(records)
    if not rows:
        logger.warning("session_lineages is empty: sessions pair by id continuity only, a renamed session reads as new")
    return SessionLineages(rows, sessions)


async def load_lineages_if_picked(repo: Any, picked: Picked) -> SessionLineages | None:
    """The resolver for a page that needs it only to find a picked session; None, with nothing read, when none is."""
    return None if picked.session_cm_id is None else await load_session_lineages(repo)
