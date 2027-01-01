"""A cancelled session and its people are left out of everything Analytics reads (`camp_sessions.cancelled_at`), in both
repositories. The session lineages keep seeing it, with its mark: without it nothing could say that a session's match in
another season was cancelled. Fictional seed (conftest)."""

from __future__ import annotations

import sqlite3
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock

import pytest

from api.services.metrics_repository import MetricsRepository
from api.services.metrics_sql_repository import MetricsSQLRepository
from api.services.season_pairing import left_out
from api.services.session_lineage_loader import load_session_lineages
from api.utils.cancelled import RUNNING_FILTER, RUNNING_SIGN_UPS_FILTER

CANCELLED = "2024-12-20 20:00:00.000Z"
SESSION = 1000002


@pytest.fixture
def repo(sql_db: sqlite3.Connection) -> MetricsSQLRepository:
    sql_db.execute("UPDATE camp_sessions SET cancelled_at = ? WHERE cm_id = ? AND year = 2025", (CANCELLED, SESSION))
    return MetricsSQLRepository(conn=sql_db)


def _sessions_of(records: list[Any]) -> set[int]:
    return {int(r.expand["session"].cm_id) for r in records}


@pytest.mark.asyncio
async def test_a_cancelled_session_is_on_no_list_of_sessions(repo: MetricsSQLRepository) -> None:
    sessions = await repo.fetch_sessions(2025)
    assert sessions
    assert SESSION not in sessions
    assert SESSION not in await repo.fetch_sessions(2025, ["main"])


@pytest.mark.asyncio
async def test_its_sign_ups_are_on_no_list_of_sign_ups(sql_db: sqlite3.Connection, repo: MetricsSQLRepository) -> None:
    people = {
        int(r["person_id"])
        for r in sql_db.execute(
            "SELECT person_id FROM attendees a JOIN camp_sessions cs ON a.session = cs.id WHERE cs.cm_id = ?",
            (SESSION,),
        )
    }
    assert people
    every = ["enrolled", "cancelled", "waitlisted", "applied"]
    for records in (
        await repo.fetch_attendees(2025),
        await repo.fetch_attendees(2025, every),
        await repo.fetch_attendees_with_persons(2025, status_filter=every),
        await repo.fetch_attendees_with_dates(2025),
        [r for r in await repo.fetch_summer_enrollment_history(people, 2025) if r.year == 2025],  # 2024's ran
        await repo.fetch_bunk_assignments(2025),
        await repo.fetch_status_history(2025),
    ):
        assert SESSION not in _sessions_of(records)


@pytest.mark.asyncio
async def test_a_sign_up_for_it_is_not_one_before_registration_opened(
    sql_db: sqlite3.Connection, repo: MetricsSQLRepository
) -> None:
    sql_db.execute("UPDATE attendees SET effective_date = '2025-01-10' WHERE year = 2025")
    sql_db.execute(
        "UPDATE attendees SET effective_date = '2024-10-01' WHERE year = 2025"
        " AND session IN (SELECT id FROM camp_sessions WHERE cm_id = ? AND year = 2025)",
        (SESSION,),
    )
    assert not await repo.has_pre_anchor_enrollments(2025, "2024-11-01")


@pytest.mark.asyncio
async def test_the_lineages_still_see_it_with_its_mark(repo: MetricsSQLRepository) -> None:
    marks = {(s.year, s.cm_id): s.cancelled_at for s in await repo.fetch_lineage_sessions()}
    assert marks[(2025, SESSION)] == CANCELLED
    assert {mark for key, mark in marks.items() if key != (2025, SESSION)} == {""}


@pytest.mark.asyncio
async def test_a_cancelled_hebrew_season_is_known_to_be_cancelled(sql_db: sqlite3.Connection) -> None:
    """Hebrew has no lineage and matches by its type, yet its mark is found where every other one is."""
    for year, cancelled in ((2024, CANCELLED), (2025, "")):
        sql_db.execute(
            "INSERT INTO camp_sessions (id, cm_id, name, session_type, start_date, end_date, year, cancelled_at)"
            " VALUES (?, ?, 'Hebrew', 'hebrew', ?, ?, ?, ?)",
            (f"heb_{year}", 9200000 + year, f"{year}-10-08", f"{year}-12-03", year, cancelled),
        )
    repo = MetricsSQLRepository(conn=sql_db)
    lineages, season = await load_session_lineages(repo), await repo.fetch_sessions(2025)
    assert left_out(season, 2025, 2024, lineages) == {9202025: 9202025}


@pytest.mark.asyncio
async def test_the_pocketbase_repository_asks_for_the_same() -> None:
    asked: list[dict[str, Any]] = []

    def read(batch: int = 1000, query_params: dict[str, Any] | None = None) -> list[Any]:
        asked.append(query_params or {})
        return []

    pb = MagicMock()
    pb.collection.return_value.get_full_list.side_effect = read

    def page(*_args: Any, query_params: dict[str, Any]) -> SimpleNamespace:
        asked.append(query_params)
        return SimpleNamespace(items=[], total_items=0)

    pb.collection.return_value.get_list.side_effect = page
    repo = MetricsRepository(pb)

    await repo.fetch_sessions(2025, ["main", "quest"])
    assert RUNNING_FILTER in asked.pop()["filter"]
    for read_sign_ups in (
        repo.fetch_attendees(2025),
        repo.fetch_attendees_with_persons(2025),
        repo.fetch_attendees_with_dates(2025),
        repo.fetch_summer_enrollment_history({1}, 2025),
        repo.fetch_bunk_assignments(2025),
        repo.fetch_status_history(2025),
    ):
        await read_sign_ups
        assert RUNNING_SIGN_UPS_FILTER in asked.pop()["filter"]
    await repo.has_pre_anchor_enrollments(2025, "2024-11-01")
    assert len(asked) == 2
    assert all(RUNNING_SIGN_UPS_FILTER in query["filter"] for query in asked)

    asked.clear()
    await repo.fetch_lineage_sessions()
    assert 'session_type = "hebrew"' in asked[-1]["filter"]
    assert "cancelled_at" in asked[0]["fields"].split(",")
    assert "cancelled_at" not in asked[0]["filter"]
