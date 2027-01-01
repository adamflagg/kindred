"""Debug > Parse Analysis: a read that failed is no empty list, and no "not found".

The repository and the loader behind these routes turned every error into an empty answer, so a PocketBase restart read
as "nothing was parsed" or "this result does not exist". Each case breaks ONE collection, so a route that reads several
is asked about each of them.
"""

from collections.abc import Iterator
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock, patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pocketbase.client import ClientResponseError  # type: ignore[attr-defined]
from pocketbase.models import Record

from bunking.auth_middleware import AuthUser, get_current_user

ORIGINAL_ID = "origreq45600000"
PARSED_ID = "debug1230000000"
SESSION = 1000001
PARSED, ORIGINALS, REQUESTS, SESSIONS = (
    "debug_parse_results",
    "original_bunk_requests",
    "bunk_requests",
    "camp_sessions",
)
READS = ("get_full_list", "get_list", "get_one", "get_first_list_item")


def _error(status: int) -> ClientResponseError:
    return ClientResponseError("sensitive PocketBase detail", url="", status=status, data={})


def _original() -> Record:
    original = Record(
        {
            "id": ORIGINAL_ID,
            "requester": "person000000001",
            "year": 2026,
            "field": "bunking_notes",
            "content": "With Quiana",
            "processed": "",
        }
    )
    original.expand = {
        "requester": SimpleNamespace(
            cm_id=12345, first_name="Pilar", last_name="Birdsong", preferred_name="", grade=5, school=""
        )
    }
    return original


class FakePocketBase:
    """One answer of one camper, never parsed by hand and with no request of the run. `broken` collections fail."""

    def __init__(self) -> None:
        self.broken: dict[str, ClientResponseError] = {}
        self.deleted: list[str] = []
        self.delete_error: ClientResponseError | None = None
        self.rows: dict[str, list[Any]] = {
            ORIGINALS: [_original()],
            SESSIONS: [SimpleNamespace(id="session00000001", cm_id=SESSION, name="Session 2", session_type="main")],
            "attendees": [
                SimpleNamespace(
                    expand={
                        "person": SimpleNamespace(cm_id=12345),
                        "session": SimpleNamespace(cm_id=SESSION, name="Session 2"),
                    }
                )
            ],
        }

    def collection(self, name: str) -> MagicMock:
        table = MagicMock()
        rows = self.rows.get(name, [])
        table.get_full_list.return_value = rows
        table.get_list.return_value = SimpleNamespace(items=rows, total_items=len(rows))
        if rows:
            table.get_one.return_value = rows[0]
        else:
            table.get_one.side_effect = _error(404)
        if name in self.broken:
            for read in READS:
                getattr(table, read).side_effect = self.broken[name]
        table.delete.side_effect = self.delete_error or self.deleted.append
        return table


@pytest.fixture
def pocketbase() -> FakePocketBase:
    return FakePocketBase()


@pytest.fixture
def client(pocketbase: FakePocketBase) -> Iterator[TestClient]:
    from api.routers import debug

    app = FastAPI()
    app.include_router(debug.router)
    app.dependency_overrides[get_current_user] = lambda: AuthUser(
        username="admin", email="test@example.com", display_name="Test", groups=[], is_admin=True
    )
    with patch.object(debug, "pb", pocketbase):
        yield TestClient(app, raise_server_exceptions=False)


LIST = ("GET", "/api/debug/parse-analysis", None)
OF_SESSION = ("GET", f"/api/debug/parse-analysis?session_cm_id={SESSION}", None)
ONE = ("GET", f"/api/debug/parse-analysis/{PARSED_ID}", None)
BY_REQUEST = ("GET", f"/api/debug/parse-result/{ORIGINAL_ID}", None)
MANY = ("POST", "/api/debug/parse-results-batch", [ORIGINAL_ID])
MANY_BOTH = ("POST", "/api/debug/parse-results-batch-dual", [ORIGINAL_ID])
BROWSE = ("GET", "/api/debug/original-requests?year=2026", None)
WITH_STATUS = ("GET", "/api/debug/original-requests-with-parse-status?year=2026", None)
GROUPED = ("GET", "/api/debug/original-requests-grouped?year=2026", None)
CLEAR_ONE = ("DELETE", f"/api/debug/parse-analysis/by-original/{ORIGINAL_ID}", None)

READ_BY = [
    (LIST, PARSED),
    *((OF_SESSION, table) for table in (SESSIONS, "attendees", ORIGINALS, PARSED)),
    (ONE, PARSED),
    *((BY_REQUEST, table) for table in (ORIGINALS, PARSED, REQUESTS)),
    *((MANY, table) for table in (ORIGINALS, PARSED, REQUESTS)),
    *((MANY_BOTH, table) for table in (ORIGINALS, PARSED, REQUESTS)),
    (BROWSE, ORIGINALS),
    *((WITH_STATUS, table) for table in (ORIGINALS, PARSED, REQUESTS)),
    *((GROUPED, table) for table in (ORIGINALS, PARSED, REQUESTS)),
    (CLEAR_ONE, PARSED),
]


# PocketBase answering a 5xx, and PocketBase not answering at all (the library gives that status 0).
@pytest.mark.parametrize("status", [500, 0])
@pytest.mark.parametrize(("call", "table"), READ_BY, ids=[f"{c[0]} {c[1]} {t}" for c, t in READ_BY])
def test_a_failed_read_answers_502(
    client: TestClient, pocketbase: FakePocketBase, call: tuple[str, str, Any], table: str, status: int
) -> None:
    pocketbase.broken[table] = _error(status)
    method, path, body = call

    answer = client.request(method, path, json=body)

    assert answer.status_code == 502, answer.text
    assert answer.json() == {"detail": "Upstream service error"}


def test_what_was_read_and_is_empty_stays_empty(client: TestClient) -> None:
    assert client.get(LIST[1]).json() == {"items": [], "total": 0}
    assert client.get(BY_REQUEST[1]).json()["source"] == "none"
    assert client.post(MANY[1], json=MANY[2]).json()[0]["source"] == "none"
    both = client.post(MANY_BOTH[1], json=MANY_BOTH[2]).json()[0]
    assert (both["has_debug"], both["has_production"]) == (False, False)
    assert len(client.get(GROUPED[1]).json()["items"]) == 1
    assert client.delete(CLEAR_ONE[1]).json() == {"deleted_count": 0}


def test_a_result_that_is_really_missing_is_404(client: TestClient, pocketbase: FakePocketBase) -> None:
    answer = client.get(ONE[1])
    assert (answer.status_code, answer.json()["detail"]) == (404, "Parse analysis result not found")

    pocketbase.rows[ORIGINALS] = []
    answer = client.get(BY_REQUEST[1])
    assert (answer.status_code, answer.json()["detail"]) == (404, "Original request not found")


def test_a_request_removed_between_two_reads_has_no_saved_result(pocketbase: FakePocketBase) -> None:
    from bunking.sync.bunk_request_processor.data.repositories.debug_parse_repository import DebugParseRepository

    pocketbase.broken[ORIGINALS] = _error(404)
    assert DebugParseRepository(pocketbase).get_production_fallback(ORIGINAL_ID) is None  # type: ignore[arg-type]


def test_clearing_one_session_clears_nothing_when_the_session_could_not_be_read(
    client: TestClient, pocketbase: FakePocketBase
) -> None:
    """Without its session the filter was empty, and an empty filter clears every saved result."""
    pocketbase.rows[PARSED] = [SimpleNamespace(id=PARSED_ID)]
    pocketbase.broken[SESSIONS] = _error(500)

    answer = client.delete(f"/api/debug/parse-analysis?session_cm_id={SESSION}")

    assert pocketbase.deleted == []
    assert answer.status_code == 502, answer.text


@pytest.mark.parametrize("session_cm_id", [SESSION, 0])
def test_a_session_that_does_not_exist_has_no_saved_results(
    client: TestClient, pocketbase: FakePocketBase, session_cm_id: int
) -> None:
    """Without its session the filter was empty here too: every result was listed, and a clear removed them all."""
    pocketbase.rows[PARSED] = [SimpleNamespace(id=PARSED_ID, original_request=ORIGINAL_ID)]
    pocketbase.rows[SESSIONS] = []
    url = f"/api/debug/parse-analysis?session_cm_id={session_cm_id}"

    assert client.get(url).json() == {"items": [], "total": 0}
    assert client.delete(url).json() == {"deleted_count": 0}
    assert pocketbase.deleted == []


def test_a_result_somebody_else_just_cleared_is_cleared(client: TestClient, pocketbase: FakePocketBase) -> None:
    pocketbase.rows[PARSED] = [SimpleNamespace(id=PARSED_ID)]
    pocketbase.delete_error = _error(404)

    answer = client.delete(CLEAR_ONE[1])

    assert (answer.status_code, answer.json()) == (200, {"deleted_count": 1})


def test_a_result_that_could_not_be_cleared_answers_502(client: TestClient, pocketbase: FakePocketBase) -> None:
    pocketbase.rows[PARSED] = [SimpleNamespace(id=PARSED_ID)]
    pocketbase.delete_error = _error(500)

    assert client.delete(CLEAR_ONE[1]).status_code == 502
