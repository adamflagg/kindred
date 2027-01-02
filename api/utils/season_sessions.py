"""One season's sessions as Analytics reads them: the running ones, which know when the summer was."""

from __future__ import annotations

from collections.abc import Collection, Iterable
from typing import Any, Final

from api.utils.cancelled import RUNNING_FILTER, is_cancelled
from api.utils.session_metrics import get_summer_window

# A PocketBase filter for what ``running_sessions`` needs to read: what runs, and every main session.
RUNNING_AND_MAIN_FILTER: Final = f'({RUNNING_FILTER} || session_type = "main")'


def running_sessions(filed: Iterable[Any], session_types: Collection[str] | None = None) -> dict[int, Any]:
    """A season's sessions that run, of ``session_types`` or of every type, by cm_id. Each carries the summer's first
    and last day (``summer_window``), which ``get_summer_window`` reads first.

    ``filed`` holds every main session of the season, the cancelled and the unasked ones too: they date the summer and
    are then left out. Without them a teen program beside a cancelled first or last session would count as off-season.
    """
    season = {int(getattr(s, "cm_id", 0)): s for s in filed}
    window = get_summer_window(season)
    found = {
        sid: s
        for sid, s in season.items()
        if not is_cancelled(s) and (not session_types or getattr(s, "session_type", None) in session_types)
    }
    for session in found.values():
        session.summer_window = window
    return found
