"""Check Bunking tells a session with no requests at all from one whose requests were all declined or merged away.

The route leaves both of those out of what it checks, so an empty list alone can't say whether the request file was
uploaded (owner, 2026-12-27).

Fictional session, cabin and camper, built in-test.
"""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from api.routers.validation import validate_bunking
from api.schemas import ValidateBunkingRequest

YEAR = 2026
SESSION = 9100002
SESSION_FILTER = f"session_id = {SESSION}"


class _Requests:
    """`bunk_requests` with rows the route leaves out: they answer only a read that asks for every status."""

    def __init__(self, live: list[Any], left_out: int) -> None:
        self.live, self.left_out = live, left_out
        self.asked_for_every_status: list[str] = []

    def get_full_list(self, batch: int | None = None, query_params: dict[str, Any] | None = None) -> list[Any]:
        wanted = (query_params or {})["filter"]
        if "status" in wanted:
            return list(self.live)
        self.asked_for_every_status.append(wanted)
        return [*self.live, *[SimpleNamespace(id=f"old{n}") for n in range(self.left_out)]]


async def _score(requests: _Requests) -> str:
    session = SimpleNamespace(id="s1", cm_id=SESSION, name="Session A", session_type="main", year=YEAR)
    cabin = SimpleNamespace(id="b1", cm_id=20001, name="B-1", gender="M")
    rows: dict[str, list[Any]] = {
        "bunks": [cabin],
        "bunk_plans": [SimpleNamespace(id="p1", expand={"bunk": cabin, "session": session})],
        "attendees": [SimpleNamespace(id="at1", person_id=5001, expand={"session": session, "person": None})],
        "persons": [
            SimpleNamespace(
                id="pe1", cm_id=5001, first_name="Tariq", last_name="Castellanos", grade=6, birthdate="2014-05-03"
            )
        ],
        "bunk_assignments": [
            SimpleNamespace(
                id="as1", year=YEAR, expand={"person": SimpleNamespace(cm_id=5001), "session": session, "bunk": cabin}
            )
        ],
        "camp_sessions": [session],
    }
    pb = SimpleNamespace(
        collection=lambda name: (
            requests
            if name == "bunk_requests"
            else SimpleNamespace(get_full_list=lambda batch=None, query_params=None: list(rows.get(name, [])))
        )
    )
    ctx = SimpleNamespace(
        session_pb_id="s1",
        session_cm_id=SESSION,
        session_name="Session A",
        session_type="main",
        year=YEAR,
        related_session_ids=[SESSION],
        session_pb_id_filter='session = "s1"',
        session_id_filter=SESSION_FILTER,
    )
    with (
        patch("api.routers.validation.pb", pb),
        patch("api.routers.validation.build_session_context", AsyncMock(return_value=ctx)),
        patch("api.routers.validation.fetch_session_data_v2", AsyncMock(side_effect=RuntimeError("not under test"))),
        patch("api.routers.validation.load_session_lineages", AsyncMock(side_effect=RuntimeError("not under test"))),
        patch("api.routers.validation.fetch_prior_year_bunking", AsyncMock(return_value=[])),
    ):
        result = await validate_bunking(ValidateBunkingRequest(session_cm_id=SESSION, year=YEAR), user=MagicMock())
    return str(result["statistics"]["request_score"])


@pytest.mark.asyncio
@pytest.mark.parametrize(("left_out", "expected"), [(0, "no_requests"), (3, "none_count")])
async def test_a_declined_request_is_a_request(left_out: int, expected: str) -> None:
    requests = _Requests([], left_out)
    assert await _score(requests) == expected
    assert requests.asked_for_every_status == [f"({SESSION_FILTER}) && year = {YEAR}"]


@pytest.mark.asyncio
async def test_a_session_with_requests_is_not_asked_about_twice() -> None:
    waiting = SimpleNamespace(
        id="r1",
        requester_id=5001,
        requestee_id=None,
        request_type="bunk_with",
        status="pending",
        session_id=SESSION,
        year=YEAR,
        source_field="bunk_request_form",
        original_text="",
    )
    requests = _Requests([waiting], 0)
    assert await _score(requests) == "none_count"
    assert requests.asked_for_every_status == []
