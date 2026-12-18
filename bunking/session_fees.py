"""An AG session's fee is its parent's: the one rule every read of a session's fee for pricing goes through.

Owner, 2026-12-18: "AG sessions should always just auto inherit their parents fee". An AG session
(`session_type = "ag"`) rides with its main session (`camp_sessions.parent_id`), so wherever a fee prices something
(Camperships' cost, the forecast's revenue, the season-facts read) the AG session's fee is its parent's, and the
price stored on the AG row is ignored. An AG session with no parent, or whose parent has no fee, has no fee.

Nothing writes an AG fee any more (the prices endpoint refuses one); fees already stored on AG rows are left as they
are and never read.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from typing import Final

AG_SESSION_TYPE: Final = "ag"


def ag_fee_parents(sessions: Iterable[tuple[int, str | None, int | None]]) -> dict[int, int | None]:
    """Each AG session's fee source, by cm_id: its parent's cm_id, or None when it has none (a 0 is none).

    `sessions` is (cm_id, session_type, parent_id) per session; every other type is left out."""
    return {cm_id: parent_id or None for cm_id, session_type, parent_id in sessions if session_type == AG_SESSION_TYPE}


def inherit_ag_fees[V](fees: Mapping[int, V], ag_parents: Mapping[int, int | None]) -> dict[int, V]:
    """`fees` (by cm_id; a session with no fee is absent) with each AG session's own fee dropped and its parent's
    put in its place. An AG session with no parent, or whose parent has no fee, is left out: it has no fee."""
    inherited = {cm_id: fee for cm_id, fee in fees.items() if cm_id not in ag_parents}
    for cm_id, parent_id in ag_parents.items():
        if parent_id is not None and parent_id in inherited:
            inherited[cm_id] = inherited[parent_id]
    return inherited
