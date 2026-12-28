"""GET /api/requests/nightly-declines: whom a camper can't be put with on a Bunk With, because the nightly sync would
decline it, and the sentence that says so.

Every answer here is compared with what the sync itself does to that request once it is saved.
"""

import re
from collections.abc import Iterator
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

import api.routers.requests as requests_router
from api.services import nightly_declines
from api.utils.retired import LIVE_FILTER
from bunking.auth_middleware import AuthUser, get_current_user
from bunking.sync.bunk_request_processor.orchestrator.target_enrollment_reconcile import run_target_reconcile_phase

YEAR = 2026
MAIN, AG, AG_OLDER, LATER = 100, 110, 120, 200
SESSIONS: dict[int, dict[str, Any]] = {
    MAIN: {"cm_id": MAIN, "session_type": "main", "parent_id": 0, "end_date": "2099-07-01 00:00:00.000Z"},
    AG: {"cm_id": AG, "session_type": "ag", "parent_id": MAIN, "end_date": "2099-07-01 00:00:00.000Z"},
    AG_OLDER: {"cm_id": AG_OLDER, "session_type": "ag", "parent_id": MAIN, "end_date": "2099-07-01 00:00:00.000Z"},
    LATER: {"cm_id": LATER, "session_type": "main", "parent_id": 0, "end_date": "2099-08-01 00:00:00.000Z"},
}
PILAR, TARIQ, SHILOH, BLAIR = 1001, 1002, 1003, 1004
NAMES = {
    PILAR: ("Pilar", "Birdsong"),
    TARIQ: ("Tariq", "Castellanos"),
    SHILOH: ("Shiloh", "Achterberg"),
    BLAIR: ("Blair", "Pettigrew"),
}


class FakePocketBase:
    """The attendees of one season, answering the filters this route and the sync ask with."""

    def __init__(self, enrolled: dict[int, set[int]], over: set[int] | None = None, waitlisted: int = 0) -> None:
        self.attendees = [
            SimpleNamespace(
                person_id=person,
                status_id=8 if person == waitlisted else 2,
                expand={
                    "session": SESSIONS[s] | ({"end_date": "2020-07-01 00:00:00.000Z"} if s in (over or ()) else {}),
                    "person": {"first_name": NAMES[person][0], "last_name": NAMES[person][1]},
                },
            )
            for person, sessions in enrolled.items()
            for s in sorted(sessions)
        ]
        self.requests: list[Any] = []
        self.saved: list[dict[str, Any]] = []

    def collection(self, name: str) -> Any:
        table = MagicMock()
        table.get_full_list.side_effect = lambda query_params: (
            self._matching(query_params["filter"]) if name == "attendees" else self.requests
        )
        table.get_list.return_value = SimpleNamespace(items=[], total_items=0)
        table.update.side_effect = lambda _id, values: self.saved.append(values)
        return table

    def _matching(self, wanted: str) -> list[Any]:
        assert f"year = {YEAR}" in wanted
        assert LIVE_FILTER in wanted
        rows = [a for a in self.attendees if a.status_id == 2 or "status_id = 2" not in wanted]
        if person := re.search(r"person_id = (\d+)", wanted):
            return [a for a in rows if a.person_id == int(person[1])]
        named = {int(s) for s in re.findall(r"session\.cm_id = (\d+)", wanted)}
        parents = {int(s) for s in re.findall(r'session\.parent_id = (\d+) && session\.session_type = "ag"', wanted)}
        if not named and not parents:
            return rows
        return [
            a
            for a in rows
            if (s := a.expand["session"])["cm_id"] in named or (s["parent_id"] in parents and s["session_type"] == "ag")
        ]

    def nightly(self, requester: int, requestee: int, session: int, request_type: str = "bunk_with") -> str:
        """The status the sync leaves such a request in, saved by staff today."""
        self.saved = []
        self.requests = [
            SimpleNamespace(
                id="new",
                requester_id=requester,
                requestee_id=requestee,
                session_id=session,
                request_type=request_type,
                status="resolved",
                disposition_reason="",
                confidence_score=1.0,
                staff_touched=False,
                metadata=None,
                source_field="manual",
            )
        ]
        run_target_reconcile_phase(self, YEAR)
        return next((values["status"] for values in self.saved), "resolved")


@pytest.fixture
def app() -> Iterator[FastAPI]:
    app = FastAPI()
    app.include_router(requests_router.router)
    app.dependency_overrides[get_current_user] = lambda: AuthUser(
        username="staff", email="staff@example.com", display_name="Staff", groups=[], is_admin=True
    )
    with patch.object(nightly_declines, "synced_season_years", AsyncMock(return_value=[YEAR, YEAR - 1])):
        yield app


def declines(app: FastAPI, store: FakePocketBase, requester: int, session: int, year: int = YEAR) -> dict[int, str]:
    with patch.object(requests_router, "pb", store):
        response = TestClient(app).get(
            "/api/requests/nightly-declines",
            params={"requester_id": requester, "session_id": session, "year": year},
        )
    assert response.status_code == 200, response.text
    return {int(person): words for person, words in response.json()["declines"].items()}


@pytest.mark.parametrize(
    ("enrolled", "requester", "session", "over", "expected"),
    [
        pytest.param(
            {PILAR: {MAIN}, TARIQ: {MAIN}, SHILOH: {AG}},
            PILAR,
            MAIN,
            set(),
            {SHILOH: "The nightly sync will decline this: Shiloh is in an all-gender cabin and Pilar is not."},
            id="asked for by somebody in another cabin",
        ),
        pytest.param(
            {PILAR: {MAIN}, SHILOH: {AG}, BLAIR: {AG}},
            SHILOH,
            AG,
            set(),
            {PILAR: "The nightly sync will decline this: Shiloh is in an all-gender cabin and Pilar is not."},
            id="asking for somebody in another cabin",
        ),
        pytest.param(
            {SHILOH: {AG}, BLAIR: {AG_OLDER}},
            SHILOH,
            AG,
            set(),
            {BLAIR: "The nightly sync will decline this: Shiloh and Blair are in different all-gender cabins."},
            id="two all-gender cabins",
        ),
        pytest.param(
            {PILAR: {MAIN, LATER}, SHILOH: {AG, LATER}},
            PILAR,
            MAIN,
            set(),
            {},
            id="another session they share: the sync moves the request there",
        ),
        pytest.param(
            {PILAR: {MAIN, LATER}, SHILOH: {AG, LATER}},
            PILAR,
            MAIN,
            {LATER},
            {SHILOH: "The nightly sync will decline this: Shiloh is in an all-gender cabin and Pilar is not."},
            id="the session they share has ended",
        ),
        pytest.param({PILAR: {MAIN, AG}, SHILOH: {AG}}, PILAR, MAIN, set(), {}, id="enrolled in both kinds of cabin"),
        pytest.param(
            {PILAR: {MAIN, AG}, BLAIR: {AG_OLDER}},
            PILAR,
            MAIN,
            set(),
            {BLAIR: "The nightly sync will decline this: Blair is in an all-gender cabin and Pilar is not."},
            id="enrolled in both kinds of cabin, asking for another all-gender one",
        ),
    ],
)
def test_it_says_what_the_nightly_sync_will_do(
    app: FastAPI,
    enrolled: dict[int, set[int]],
    requester: int,
    session: int,
    over: set[int],
    expected: dict[int, str],
) -> None:
    store = FakePocketBase(enrolled, over)

    assert declines(app, store, requester, session) == expected
    for other in enrolled.keys() - {requester}:
        assert (store.nightly(requester, other, session) == "declined") == (other in expected)


def test_the_sync_keeps_a_not_bunk_with_of_the_same_two() -> None:
    """Which is why the page asks only about a Bunk With."""
    store = FakePocketBase({PILAR: {MAIN}, SHILOH: {AG}})

    assert store.nightly(PILAR, SHILOH, MAIN, "not_bunk_with") == "resolved"
    assert store.nightly(PILAR, SHILOH, MAIN) == "declined"


def test_two_with_the_same_first_name_are_told_apart(app: FastAPI) -> None:
    with patch.dict(NAMES, {SHILOH: ("Pilar", "Achterberg")}):
        store = FakePocketBase({PILAR: {MAIN}, SHILOH: {AG}})

    assert declines(app, store, PILAR, MAIN) == {
        SHILOH: "The nightly sync will decline this: Pilar Achterberg is in an all-gender cabin and Pilar Birdsong is not."
    }


def test_a_season_the_nightly_sync_does_not_run_for_has_none(app: FastAPI) -> None:
    store = FakePocketBase({PILAR: {MAIN}, SHILOH: {AG}})

    assert declines(app, store, PILAR, MAIN, year=YEAR - 2) == {}


def test_a_requester_who_is_not_in_the_session_has_none(app: FastAPI) -> None:
    """Another rule declines everything they ask for there, whomever they name."""
    store = FakePocketBase({PILAR: {LATER}, TARIQ: {MAIN}, SHILOH: {AG}})

    assert declines(app, store, PILAR, MAIN) == {}
