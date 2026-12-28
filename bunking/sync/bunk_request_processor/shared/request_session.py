"""Which session a request that names another camper counts in.

A request belongs to one session, and the solver reads only the session it is solving. A camper can be in two, so the
one their answer was read under need not be the one they share with the friend (owner, 2026-12-23: count it there).
"""

from collections.abc import Collection
from datetime import date
from typing import Any


def session_to_count_in(
    filed: int, requester_sessions: Collection[int], friend_sessions: Collection[int], over: Collection[int]
) -> int:
    """The session `filed`, or another one both campers are enrolled in when the friend is not in that.

    Never one in `over`: the requests of a session that has ended are the record of it.
    """
    if filed in friend_sessions:
        return filed
    return min((s for s in requester_sessions if s in friend_sessions and s not in over), default=filed)


def session_is_over(session: Any, today: date) -> bool:
    """Whether a session record ended before `today`, the West Coast day. One with no end date has not.

    Mirrors campersWhoseSummerIsOver in pocketbase/sync/bunk_requests.go, which asks it of a camper's last session.
    """
    end = session.get("end_date") if isinstance(session, dict) else getattr(session, "end_date", None)
    day = str(end or "")[:10]
    return bool(day) and day < today.isoformat()
