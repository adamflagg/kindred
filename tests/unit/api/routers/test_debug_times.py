"""Every time a debug answer sends names its zone.

PocketBase stores a time in UTC ("2026-01-15 22:44:00.000Z"), but its Python client hands `created` back as a datetime
with no zone. Sent on like that, the browser took it for its own local time, so Debug > Pipeline showed a run eight
hours late in winter and seven in summer.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any
from unittest.mock import MagicMock, patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pocketbase.models.record import Record

from bunking.auth_middleware import AuthUser, get_current_user
from bunking.camp_time import CAMP_TZ
from bunking.sync.bunk_request_processor.data.repositories.debug_parse_repository import DebugParseRepository

RUN_ID = "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6"
ORIGINAL_ID = "origreq45600000"
RECORD_ID = "debug1230000000"

# As PocketBase sends it, and the clock at camp.
WINTER = ("2026-01-15 22:44:00.123Z", datetime(2026, 1, 15, 14, 44))
SUMMER = ("2026-07-15 21:44:00.123Z", datetime(2026, 7, 15, 14, 44))

# (method, path, body, where the answer keeps its time)
ANSWERS: dict[str, tuple[str, str, Any, Callable[[Any], Any]]] = {
    "the run list": ("GET", "/pipeline-runs", None, lambda a: a["items"][0]["created"]),
    "one trace": ("GET", f"/pipeline-traces/{RECORD_ID}", None, lambda a: a["trace"]["created"]),
    "a camper's traces": ("GET", "/pipeline-traces/by-camper/12345", None, lambda a: a["items"][0]["created"]),
    "the parse list": ("GET", "/parse-analysis", None, lambda a: a["items"][0]["created"]),
    "one parse": ("GET", f"/parse-analysis/{RECORD_ID}", None, lambda a: a["created"]),
    "a request's parse": ("GET", f"/parse-result/{ORIGINAL_ID}", None, lambda a: a["created"]),
    "many parses": ("POST", "/parse-results-batch", [ORIGINAL_ID], lambda a: a[0]["created"]),
    "many parses, both sources": (
        "POST",
        "/parse-results-batch-dual",
        [ORIGINAL_ID],
        lambda a: a[0]["debug_result"]["created"],
    ),
}


def _record(created: str) -> Record:
    """A record as the real client builds it from PocketBase's answer: `created` goes through the client's own parser."""
    return Record(
        {
            "id": RECORD_ID,
            "run_id": RUN_ID,
            "original_request": ORIGINAL_ID,
            "requester_cm_id": 12345,
            "year": 2026,
            "session": "1",
            "session_cm_id": 1000001,
            "source_field": "bunk_with",
            "created": created,
        }
    )


def _pocketbase(created: str) -> MagicMock:
    record = _record(created)
    page = MagicMock(items=[record], total_items=1)
    pb = MagicMock()

    def collection(name: str) -> MagicMock:
        rows = MagicMock()
        ours = name.startswith("debug_")
        rows.get_full_list.return_value = [record] if ours else []
        rows.get_list.return_value = page if ours else MagicMock(items=[], total_items=0)
        rows.get_one.return_value = record
        return rows

    pb.collection.side_effect = collection
    return pb


@pytest.fixture
def ask() -> Callable[[str, str], Any]:
    from api.routers import debug

    app = FastAPI()
    app.include_router(debug.router)
    app.dependency_overrides[get_current_user] = lambda: AuthUser(
        username="TestAdmin", email="test@example.com", display_name="Test Admin", groups=["admin"], is_admin=True
    )
    original = MagicMock(
        preferred_name="",
        first_name="Pilar",
        last_name="Birdsong",
        requester_cm_id=12345,
        field="bunk_with",
        content="With Quiana",
    )

    def _ask(answer: str, created: str) -> Any:
        method, path, body, time_of = ANSWERS[answer]
        pb = _pocketbase(created)
        loader = MagicMock()
        loader.load_by_ids.return_value = [original]
        with (
            patch.object(debug, "pb", pb),
            patch.object(debug, "get_debug_parse_repository", lambda: DebugParseRepository(pb)),
            patch.object(debug, "get_original_requests_loader", lambda: loader),
        ):
            response = TestClient(app).request(method, f"/api/debug{path}", json=body)
        assert response.status_code == 200, response.text
        return time_of(response.json())

    return _ask


@pytest.mark.parametrize("answer", ANSWERS)
@pytest.mark.parametrize(("stored", "at_camp"), [WINTER, SUMMER], ids=["winter", "summer"])
def test_a_debug_time_is_the_stored_moment(
    ask: Callable[[str, str], Any], answer: str, stored: str, at_camp: datetime
) -> None:
    sent = datetime.fromisoformat(ask(answer, stored))

    assert sent.tzinfo is not None, "a time with no zone is read as the browser's own"
    assert sent.astimezone(CAMP_TZ).replace(tzinfo=None) == at_camp


@pytest.mark.parametrize("stored", ["", "not a time"])
def test_a_blank_or_unreadable_time_is_sent_as_none(ask: Callable[[str, str], Any], stored: str) -> None:
    assert ask("the run list", stored) is None


def test_a_time_that_names_its_zone_keeps_its_moment() -> None:
    from api.routers.debug import _parse_pb_datetime

    assert _parse_pb_datetime("2026-01-15T14:44:00-08:00") == datetime(2026, 1, 15, 22, 44, tzinfo=UTC)
