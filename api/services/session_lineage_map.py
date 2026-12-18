"""The session lineage map the frontend pairs seasons with (session lineages PR3).

The resolver (``bunking.session_lineage.SessionLineages``) stays on the server; the frontend receives what it
resolved for every scope session, ``(year, cm_id) -> key, role, position``, and pairs two sessions when the keys are
equal and the position is the season asked. That rule over these entries is ``same_session_in`` exactly
(``tests/unit/api/routers/test_session_lineages_route.py`` checks it case by case), so no TypeScript copy of the
read rule exists to drift. The lineage file's free text (``note``, ``reviewed_name``) is never served.
"""

from __future__ import annotations

from api.schemas.metrics import SessionLineageEntry
from bunking.session_lineage import ID_KEY_PREFIX, SessionLineages, session_order


def lineage_entries(lineages: SessionLineages) -> list[SessionLineageEntry]:
    """One entry per live scope session, in the resolver's result order (start date, then cm_id, then year).

    An ``ID:`` key pairs only sessions of one ``session_type`` (CampMinder reuses ids across programs), so its
    served key carries the type: equal served keys then mean exactly what ``same_session_in`` accepts.
    """
    entries: list[SessionLineageEntry] = []
    for session in sorted(lineages.live_sessions(), key=session_order):
        year, cm_id = int(session.year), int(session.cm_id)
        lineage = lineages.lineage_of(year, cm_id)
        if lineage is None:  # pragma: no cover - live_sessions are exactly the sessions with a lineage
            continue
        key = f"{lineage.key}|{session.session_type}" if lineage.key.startswith(ID_KEY_PREFIX) else lineage.key
        entries.append(
            SessionLineageEntry(year=year, cm_id=cm_id, key=key, role=lineage.role, position=lineage.position)
        )
    return entries
