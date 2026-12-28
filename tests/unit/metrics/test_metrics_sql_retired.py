"""Owner ruling OD-08 = (a): a past-season drill-down keeps a person CampMinder stopped returning, and its CSV says
since when, so the SQL repository reads the person's `retired_at` (as stored, '' while live), as the PocketBase
repository does. Nothing is filtered: a past season's count never moves. The rows wear no chip (owner, 2026-12-08: "i
dont think we need the chip on ... the drilldown modal").

A session's `retired_at` is read too: Today, Forecast and Velocity say one CampMinder no longer returns, with nobody in
it, did not run. Fictional seed (conftest)."""

from __future__ import annotations

import sqlite3
from datetime import date
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from api.services.forecast_service import ForecastService
from api.services.metrics_repository import MetricsRepository
from api.services.metrics_sql_repository import MetricsSQLRepository
from api.services.today_service import TodayService
from api.services.velocity_service import VelocityService
from api.utils.session_metrics import Picked

PERSON_GONE = "2026-11-04 02:00:00.000Z"
SESSION_GONE = "2025-02-01 02:00:00.000Z"
DAY = date(2025, 3, 1)
CAMP = ["main", "embedded", "ag"]


@pytest.mark.asyncio
async def test_the_sql_repository_reads_retired_at_for_persons(sql_db: sqlite3.Connection) -> None:
    sql_db.execute("UPDATE persons SET retired_at = ? WHERE cm_id = 1001 AND year = 2025", (PERSON_GONE,))
    repo = MetricsSQLRepository(conn=sql_db)
    persons = await repo.fetch_persons(2025)
    assert (persons[1001].retired_at, persons[1002].retired_at) == (PERSON_GONE, "")


def _add_empty_session(conn: sqlite3.Connection, cm_id: int, name: str, session_type: str, retired_at: str) -> None:
    """A week in August 2025 nobody signed up for; an all-gender cabin is Session 2's."""
    conn.execute(
        "INSERT INTO camp_sessions (id, cm_id, name, session_type, parent_id, start_date, end_date, year, retired_at)"
        " VALUES (?, ?, ?, ?, ?, '2025-08-03', '2025-08-09', 2025, ?)",
        (f"ses_{cm_id}", cm_id, name, session_type, 1000002 if session_type == "ag" else None, retired_at),
    )


@pytest.mark.asyncio
async def test_both_repositories_read_a_sessions_retired_at(sql_db: sqlite3.Connection) -> None:
    sql_db.execute("UPDATE camp_sessions SET retired_at = ? WHERE cm_id = 1000002 AND year = 2025", (SESSION_GONE,))
    stored = [SimpleNamespace(**dict(r)) for r in sql_db.execute("SELECT * FROM camp_sessions WHERE year = 2025")]
    pb = MagicMock()
    pb.collection.return_value.get_full_list.return_value = stored

    for repo in (MetricsSQLRepository(conn=sql_db), MetricsRepository(pb)):
        sessions = await repo.fetch_sessions(2025)
        assert (sessions[1000002].retired_at, sessions[1000001].retired_at) == (SESSION_GONE, ""), type(repo)


# Session 2's goal is 120. A live all-gender cabin with no goal of its own blanks it; one that never ran does not.
GOALS = pytest.mark.parametrize(("retired_at", "goal"), [(SESSION_GONE, 120), ("", None)], ids=["gone", "live"])


@pytest.mark.asyncio
@GOALS
async def test_today_leaves_a_sessions_goal_alone_when_its_empty_cabin_is_gone(
    sql_db: sqlite3.Connection, retired_at: str, goal: int | None
) -> None:
    _add_empty_session(sql_db, 1000013, "AG Session 2", "ag", retired_at)
    service = TodayService(MetricsSQLRepository(conn=sql_db))  # type: ignore[arg-type]
    result = await service.session_fill(2025, CAMP, today=DAY)
    assert {r.session_cm_id: r.goal for r in result.rows}[1000002] == goal


@pytest.mark.asyncio
@GOALS
async def test_forecast_drops_an_empty_cabin_that_is_gone_and_keeps_its_sessions_goal(
    sql_db: sqlite3.Connection, retired_at: str, goal: int | None
) -> None:
    sql_db.execute("ALTER TABLE camp_sessions ADD COLUMN price REAL DEFAULT 0")
    sql_db.execute("ALTER TABLE camp_sessions ADD COLUMN family_rate_standard REAL DEFAULT 0")
    _add_empty_session(sql_db, 1000013, "AG Session 2", "ag", retired_at)
    service = ForecastService(MetricsSQLRepository(conn=sql_db))  # type: ignore[arg-type]
    result = await service.calculate_forecast(2025, session_types=CAMP, today=DAY)
    goals = {r.session_cm_id: r.participant_goal for r in result.sessions}
    assert (goals[1000002], 1000013 in goals) == (goal, retired_at == "")


@pytest.mark.asyncio
@pytest.mark.parametrize("retired_at", [SESSION_GONE, ""], ids=["gone", "live"])
async def test_velocity_says_a_length_did_not_run_when_its_one_session_is_gone(
    sql_db: sqlite3.Connection, retired_at: str
) -> None:
    _add_empty_session(sql_db, 1000014, "Session 3", "main", retired_at)
    service = VelocityService(MetricsSQLRepository(conn=sql_db))  # type: ignore[arg-type]
    result = await service.get_velocity(2025, session_types=CAMP, picked=Picked(duration="1-week"), today=DAY)
    assert result.length_not_run is (retired_at != "")
