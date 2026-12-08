"""Owner ruling OD-08 = (a): a past-season drill-down MARKS a person or session CampMinder stopped returning, so the SQL
repository reads `retired_at` (as stored, '' while live) for the drill-down's persons and attendee sessions, as the
PocketBase repository does. Nothing is filtered: a past season's count never moves. Fictional seed (conftest)."""

from __future__ import annotations

import sqlite3

import pytest

from api.services.metrics_sql_repository import MetricsSQLRepository

PERSON_GONE = "2026-11-04 02:00:00.000Z"
SESSION_GONE = "2026-09-14 02:00:00.000Z"


@pytest.mark.asyncio
async def test_the_sql_repository_reads_retired_at_for_persons_and_attendee_sessions(
    sql_db: sqlite3.Connection,
) -> None:
    sql_db.execute("UPDATE persons SET retired_at = ? WHERE cm_id = 1001 AND year = 2025", (PERSON_GONE,))
    sql_db.execute("UPDATE camp_sessions SET retired_at = ? WHERE id = 'ses_s1'", (SESSION_GONE,))
    repo = MetricsSQLRepository(conn=sql_db)
    persons = await repo.fetch_persons(2025)
    assert (persons[1001].retired_at, persons[1002].retired_at) == (PERSON_GONE, "")
    sessions = {a.expand["session"].cm_id: a.expand["session"].retired_at for a in await repo.fetch_attendees(2025)}
    assert sessions == {1000001: SESSION_GONE, 1000002: ""}
    assert (await repo.fetch_sessions(2025))[1000001].retired_at == SESSION_GONE


@pytest.mark.asyncio
async def test_a_bunk_assignments_session_carries_its_retired_at(sql_db: sqlite3.Connection) -> None:
    """The column the bunk-assignment read selects reaches the session it builds, as on the PocketBase path."""
    sql_db.execute("UPDATE camp_sessions SET retired_at = ? WHERE id = 'ses_s1'", (SESSION_GONE,))
    rows = await MetricsSQLRepository(conn=sql_db).fetch_bunk_assignments(2025)
    assert rows, "the fictional seed has 2025 bunk assignments"
    stamps = {r.expand["session"].cm_id: r.expand["session"].retired_at for r in rows}
    assert stamps.get(1000001) == SESSION_GONE
    assert all(v == "" for k, v in stamps.items() if k != 1000001)
