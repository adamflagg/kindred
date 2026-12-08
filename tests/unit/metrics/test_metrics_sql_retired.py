"""Owner ruling OD-08 = (a): a past-season drill-down keeps a person CampMinder stopped returning, and its CSV says
since when, so the SQL repository reads the person's `retired_at` (as stored, '' while live), as the PocketBase
repository does. Nothing is filtered: a past season's count never moves. The rows wear no chip, so sessions carry no
stamp (owner, 2026-12-08: "i dont think we need the chip on ... the drilldown modal"). Fictional seed (conftest)."""

from __future__ import annotations

import sqlite3

import pytest

from api.services.metrics_sql_repository import MetricsSQLRepository

PERSON_GONE = "2026-11-04 02:00:00.000Z"


@pytest.mark.asyncio
async def test_the_sql_repository_reads_retired_at_for_persons_only(sql_db: sqlite3.Connection) -> None:
    sql_db.execute("UPDATE persons SET retired_at = ? WHERE cm_id = 1001 AND year = 2025", (PERSON_GONE,))
    repo = MetricsSQLRepository(conn=sql_db)
    persons = await repo.fetch_persons(2025)
    assert (persons[1001].retired_at, persons[1002].retired_at) == (PERSON_GONE, "")
