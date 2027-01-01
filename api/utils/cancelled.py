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

from typing import Any, Final

# For a filter on camp_sessions. In SQL it follows the table's alias: f"cs.{RUNNING_FILTER}".
RUNNING_FILTER: Final = "cancelled_at = ''"
# For a filter on attendees, bunk_assignments and any other table with a `session` relation.
RUNNING_SIGN_UPS_FILTER: Final = f"session.{RUNNING_FILTER}"


def is_cancelled(session: Any) -> bool:
    """Whether staff marked the session cancelled. False when the read did not carry the field."""
    value = getattr(session, "cancelled_at", "")
    return isinstance(value, str) and value.strip() != ""
