"""An Analytics figure that could not be read is never shown as an empty one, and a partial answer is never cached."""

import sqlite3
from contextlib import closing
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pocketbase.client import ClientResponseError  # type: ignore[attr-defined]

from api.routers import metrics, session_availability
from api.services.metrics_cache import MetricsCache
from api.services.metrics_repository import MetricsRepository
from api.services.metrics_sql_repository import MetricsSQLRepository
from bunking.auth_middleware import get_current_user
from bunking.rbac.permissions import ALL_PERMISSIONS
from tests.unit.api.routers.test_scenario_assignment_moves import _user

YEAR = 2027


def _down() -> ClientResponseError:
    return ClientResponseError("unavailable", url="", status=503, data={})


class _PocketBase:
    """Answers every read with no rows, and fails the reads of one collection."""

    def __init__(self, failing: str) -> None:
        self._failing = failing

    def collection(self, name: str) -> MagicMock:
        found = MagicMock()
        found.get_full_list.return_value = []
        found.get_list.return_value = SimpleNamespace(items=[], total_items=0, total_pages=1)
        if name == self._failing:
            found.get_full_list.side_effect = found.get_list.side_effect = _down()
        return found


@pytest.fixture
def client(monkeypatch: pytest.MonkeyPatch) -> TestClient:
    monkeypatch.setattr(metrics, "metrics_cache", MetricsCache(ttl_seconds=300, max_size=100))
    app = FastAPI()
    app.include_router(metrics.router)
    app.include_router(session_availability.router)
    app.dependency_overrides[get_current_user] = lambda: _user(ALL_PERMISSIONS)
    return TestClient(app, raise_server_exceptions=False)


@pytest.mark.parametrize(
    ("path", "params", "failing"),
    [
        ("waitlist", {"year": YEAR}, "attendee_status_history"),
        ("cancellations", {"year": YEAR}, "attendee_status_history"),
        ("today/recent", {"year": YEAR}, "attendee_status_history"),
        ("session-availability", {"year": YEAR}, "config"),
        ("forecast", {"year": YEAR}, "config"),
        ("forecast/week-options", {"year": YEAR}, "config"),
        ("today/sessions", {"year": YEAR}, "config"),
    ],
)
def test_a_read_pocketbase_failed_answers_502(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, path: str, params: dict[str, Any], failing: str
) -> None:
    monkeypatch.setattr(metrics, "_create_repository", lambda: MetricsRepository(_PocketBase(failing)))  # type: ignore[arg-type]
    monkeypatch.setattr(session_availability, "_create_repository", metrics._create_repository)

    answer = client.get(f"/api/metrics/{path}", params=params)

    assert answer.status_code == 502, answer.text


@pytest.mark.parametrize(
    ("read", "args"),
    [
        ("fetch_status_history", (YEAR,)),
        ("fetch_status_history_start", (YEAR,)),
        ("fetch_budget_config", (YEAR,)),
        ("fetch_session_prices", (YEAR,)),
        ("fetch_registration_dates", (YEAR,)),
        ("fetch_availability_config", (YEAR,)),
        ("has_pre_anchor_enrollments", (YEAR, "2026-11-11")),
    ],
)
@pytest.mark.asyncio
async def test_both_repositories_hand_a_failed_read_on(read: str, args: tuple[Any, ...]) -> None:
    pb = MagicMock()
    pb.collection.return_value.get_full_list.side_effect = pb.collection.return_value.get_list.side_effect = _down()
    with pytest.raises(ClientResponseError):
        await getattr(MetricsRepository(pb), read)(*args)

    with closing(sqlite3.connect(":memory:")) as conn, pytest.raises(sqlite3.OperationalError):  # it has no tables
        await getattr(MetricsSQLRepository(conn), read)(*args)


def _sqlite_error(code: int, kind: type[sqlite3.DatabaseError] = sqlite3.OperationalError) -> sqlite3.DatabaseError:
    error = kind("sensitive detail")
    error.sqlite_errorcode = code
    return error


@pytest.mark.parametrize(
    ("error", "status"),
    [
        (_sqlite_error(sqlite3.SQLITE_BUSY), 502),
        (_sqlite_error(sqlite3.SQLITE_CANTOPEN), 502),
        (_sqlite_error(sqlite3.SQLITE_IOERR_READ), 502),
        (_sqlite_error(sqlite3.SQLITE_NOTADB, sqlite3.DatabaseError), 502),
        # Our own query is wrong: asking again does not mend it
        (_sqlite_error(sqlite3.SQLITE_ERROR), 500),
        (_sqlite_error(sqlite3.SQLITE_MISMATCH, sqlite3.IntegrityError), 500),
        (sqlite3.ProgrammingError("Incorrect number of bindings supplied"), 500),
    ],
)
def test_a_read_of_the_database_file_that_failed_answers_502(
    client: TestClient, monkeypatch: pytest.MonkeyPatch, error: Exception, status: int
) -> None:
    conn = MagicMock()
    conn.execute.side_effect = error
    monkeypatch.setattr(metrics, "_create_repository", lambda: MetricsSQLRepository(conn))

    answer = client.get("/api/metrics/waitlist", params={"year": YEAR})

    assert answer.status_code == status, answer.text
    assert "sensitive" not in answer.text


@pytest.mark.parametrize(
    ("answer", "whole"),
    [
        (SimpleNamespace(prior_unavailable_reason=None, not_loaded=[]), True),
        (SimpleNamespace(prior_unavailable_reason="no_registration_anchor"), True),
        (SimpleNamespace(prior_unavailable_reason="season_dates_unreadable"), False),
        (SimpleNamespace(prior_unavailable_reason="registration_dates_unreadable"), False),
        (SimpleNamespace(not_loaded=["prior"]), False),
        (SimpleNamespace(prior_unavailable_reason=None, dates_unread=[2025]), False),
        (SimpleNamespace(years=[SimpleNamespace(has_cancellation_data=True)]), True),
        (
            SimpleNamespace(
                years=[SimpleNamespace(has_cancellation_data=True), SimpleNamespace(has_cancellation_data=False)]
            ),
            False,
        ),
    ],
)
def test_an_answer_with_a_part_missing_is_never_kept(answer: Any, whole: bool) -> None:
    """The next look reads the database again, instead of the gap for as long as the cache holds."""
    cache = MetricsCache(ttl_seconds=300, max_size=100)
    assert cache.get("forecast", year=YEAR) is None
    cache.set("forecast", answer, year=YEAR)
    assert cache.get("forecast", year=YEAR) is (answer if whole else None)
