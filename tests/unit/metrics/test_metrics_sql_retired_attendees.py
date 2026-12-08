"""Owner ruling NG-02 = D: the weekly all-seasons pass keeps a closed season's attendee row CampMinder stopped returning
and stamps `retired_at` instead of deleting it, and every enrollment count skips a retired row. The SQL repository
reads PocketBase's SQLite directly, so each attendees query skips it there, exactly as a deleted row was never read.

Fictional seed (conftest): in 2024 Emma (1001) and Liam (1002) were both enrolled; Liam's 2024 row is retired here.
"""

from __future__ import annotations

import sqlite3

import pytest

from api.services.metrics_sql_repository import MetricsSQLRepository

RETIRED_ON = "2026-11-07 12:00:00.000Z"
EMMA, LIAM = 1001, 1002


@pytest.fixture
def repo(sql_db: sqlite3.Connection) -> MetricsSQLRepository:
    sql_db.execute("UPDATE attendees SET retired_at = ? WHERE id = 'att_h2'", (RETIRED_ON,))
    return MetricsSQLRepository(conn=sql_db)


@pytest.mark.asyncio
async def test_enrolled_attendees_skip_a_retired_row(repo: MetricsSQLRepository) -> None:
    assert [a.person_id for a in await repo.fetch_attendees(2024)] == [EMMA]
    assert [a.person_id for a in await repo.fetch_attendees(2024, ["enrolled"], expand_person=True)] == [EMMA]
    assert [a.person_id for a in await repo.fetch_attendees(2024, "enrolled")] == [EMMA]


@pytest.mark.asyncio
async def test_enrollment_history_skips_a_retired_row(repo: MetricsSQLRepository) -> None:
    history = await repo.fetch_summer_enrollment_history({EMMA, LIAM}, 2025)
    assert sorted((a.person_id, a.year) for a in history) == [(EMMA, 2024), (EMMA, 2025), (LIAM, 2025)]


@pytest.mark.asyncio
async def test_attendees_with_persons_skip_a_retired_row(repo: MetricsSQLRepository) -> None:
    assert [a.person_id for a in await repo.fetch_attendees_with_persons(2024)] == [EMMA]
    assert [a.person_id for a in await repo.fetch_attendees_with_persons(2024, status_filter=["enrolled"])] == [EMMA]


@pytest.mark.asyncio
async def test_velocity_attendees_skip_a_retired_row(repo: MetricsSQLRepository) -> None:
    assert [a.person_id for a in await repo.fetch_attendees_with_dates(2024)] == [EMMA]


@pytest.mark.asyncio
async def test_a_retired_row_is_not_a_pre_anchor_enrollment(sql_db: sqlite3.Connection) -> None:
    sql_db.execute("UPDATE attendees SET retired_at = ? WHERE year = 2024", (RETIRED_ON,))
    repo = MetricsSQLRepository(conn=sql_db)
    assert await repo.has_pre_anchor_enrollments(2024, "2024-06-01") is False
