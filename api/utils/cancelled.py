"""Cancelled sessions: camp never ran the session, and staff marked it on `camp_sessions.cancelled_at`.

The field is a PocketBase date, '' while the session runs (migration 1500000306). CampMinder has no such field, so the
sync never writes it. An all-gender session and an Adult Registration carry the date of the session they belong to, so
no reader has to look that up.

A cancelled session and its people are left out everywhere but Manage > Registration: a list of sessions reads with
`RUNNING_FILTER`, a list of sign-ups (or of any row with a `session` relation) with `RUNNING_SIGN_UPS_FILTER`. What keeps
reading it is on a list with the reason: tests/unit/api/test_cancelled_session_readers.py.

The same answer in Go is pocketbase/sync/session_cancelled.go, and in the screens frontend/src/utils/cancelled.ts.
"""

from __future__ import annotations

from collections.abc import Iterable
from typing import Any, Final, Literal

# For a filter on camp_sessions. In SQL it follows the table's alias: f"cs.{RUNNING_FILTER}".
RUNNING_FILTER: Final = "cancelled_at = ''"
# For a filter on attendees, bunk_assignments and any other table with a `session` relation.
RUNNING_SIGN_UPS_FILTER: Final = f"session.{RUNNING_FILTER}"

# The session types staff call a weekend: Family Camp, the adult weekends and their Adult Registration.
_WEEKEND_TYPES: Final = frozenset({"family", "adult", "family_adult"})


def cancelled_marks(sessions: Iterable[Any]) -> dict[int, str]:
    """The cancelled sessions among `sessions` by CampMinder id, with when each was marked, as stored."""
    return {int(s.cm_id): s.cancelled_at for s in sessions if is_cancelled(s)}


def is_cancelled(session: Any) -> bool:
    """Whether staff marked the session cancelled. False when the read did not carry the field."""
    value = getattr(session, "cancelled_at", "")
    return isinstance(value, str) and value.strip() != ""


def closed_words(session: Any | None, year: int, *, kind: Literal["weekend", "session"] = "session") -> str:
    """What staff read when a board is asked for a session that is not open: it was cancelled, or `year` has none of
    that number (`session` is None or not marked, and `kind` says what to call it).

    The screens know both by their words: frontend/src/utils/cancelled.ts and checkFailure.ts."""
    if not is_cancelled(session):
        return f"This {kind} was not found for year {year}."
    kind = "weekend" if getattr(session, "session_type", "") in _WEEKEND_TYPES else "session"
    return f"This {kind} was cancelled, so its board can't be changed."
