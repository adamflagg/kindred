"""The summer reads open to every signed-in user carry no words of a bunk request.

Owner ruling, 2026-12-26: the sentence behind a request needs `bunking.manage`.
PocketBase holds it back itself (pocketbase/main_bunk_request_words_migrations_test.go).
FastAPI reads as a superuser, so it gets every word; these three routes take the
requests and are open to anyone signed in. Every column that can hold words is
marked here, and no reply may carry the mark.
"""

from collections.abc import Generator
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock, patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from bunking.auth_middleware import AuthUser, get_current_user

YEAR = 2026
SESSION = 1000001
BUNK = 1000101
ASKING, ASKED = 1000011, 1000012

# In every column of the request that can hold words, and nowhere else.
MARK = "PRIVATE-WORDS"


def _person(cm_id: int, first: str, last: str) -> SimpleNamespace:
    return SimpleNamespace(
        id=f"person_{cm_id}",
        cm_id=cm_id,
        first_name=first,
        last_name=last,
        preferred_name="",
        grade=5,
        age=10,
        years_at_camp=2,
        household_id=cm_id + 1000,
        gender="F",
        birthdate="2015-05-01",
        year=YEAR,
    )


def _tables() -> dict[str, list[Any]]:
    people = [_person(ASKING, "Pilar", "Birdsong"), _person(ASKED, "Tariq", "Castellanos")]
    session = SimpleNamespace(
        id="sess_1", cm_id=SESSION, name="Session 2", session_type="main", parent_id=None, year=YEAR
    )
    bunk = SimpleNamespace(id="bunk_1", cm_id=BUNK, name="G-1", year=YEAR)
    text = (
        "original_text",
        "source_fragment",
        "source_detail",
        "parse_notes",
        "manual_review_reason",
        "resolution_notes",
    )
    structured = ("metadata", "keywords_found", "ai_p1_reasoning", "ai_p3_reasoning", "confidence_explanation")
    words: dict[str, Any] = dict.fromkeys(text, MARK) | {key: {"original_text": MARK} for key in structured}
    return {
        "camp_sessions": [session],
        "bunks": [bunk],
        "persons": people,
        "attendees": [
            SimpleNamespace(
                id=f"att_{p.cm_id}",
                person_id=p.cm_id,
                person=p.id,
                session=session.id,
                status="enrolled",
                status_id=2,
                is_active=1,
                year=YEAR,
                expand={"person": p, "session": session},
            )
            for p in people
        ],
        "bunk_assignments": [
            SimpleNamespace(
                id=f"asg_{p.cm_id}",
                person=p.id,
                session=session.id,
                bunk=bunk.id,
                year=YEAR,
                expand={"person": p, "session": session, "bunk": bunk},
            )
            for p in people
        ],
        "bunk_requests": [
            SimpleNamespace(
                id="req_1",
                requester_id=ASKING,
                requestee_id=ASKED,
                requested_person_name="Tariq Castellanos",
                request_type="bunk_with",
                status="resolved",
                year=YEAR,
                session_id=SESSION,
                source_field="internal_notes",
                source_fields=[],
                confidence_score=0.9,
                is_reciprocal=False,
                is_first_requested=True,
                merged_into="",
                age_preference_target="",
                disposition_reason="exact_match",
                resolution_method="exact",
                csv_position=1,
                priority_keyword_detected=False,
                **words,
            )
        ],
    }


def _pb(tables: dict[str, list[Any]]) -> MagicMock:
    def collection(name: str) -> MagicMock:
        rows = tables.get(name, [])
        handle = MagicMock()
        handle.get_full_list.return_value = rows
        handle.get_list.return_value = SimpleNamespace(items=rows, total_items=len(rows), total_pages=1)
        handle.get_first_list_item.side_effect = lambda *_, **__: rows[0]
        return handle

    client = MagicMock()
    client.collection.side_effect = collection
    return client


@pytest.fixture
def no_role() -> Generator[TestClient]:
    from api.dependencies import graph_cache
    from api.routers.satisfaction import router as satisfaction
    from api.routers.social_graph import router as social_graph

    fake = _pb(_tables())
    app = FastAPI()
    app.include_router(satisfaction)
    app.include_router(social_graph)
    app.dependency_overrides[get_current_user] = lambda: AuthUser(
        username="TestStaff", email="staff@example.com", display_name="Test Staff", groups=[], is_admin=False
    )
    with patch("api.routers.satisfaction.pb", fake), patch("api.routers.social_graph.pb", fake):
        graph_cache.clear()
        yield TestClient(app)
        graph_cache.clear()


@pytest.mark.parametrize(
    ("path", "proof"),
    [
        (f"/api/satisfaction?session={SESSION}&year={YEAR}", '"request_id":"req_1"'),
        (f"/api/sessions/{SESSION}/social-graph?year={YEAR}", '"request_type":"bunk_with"'),
        (f"/api/bunks/{BUNK}/social-graph?session_cm_id={SESSION}&year={YEAR}", '"request_type":"bunk_with"'),
    ],
)
def test_no_word_of_a_request_reaches_someone_with_no_role(no_role: TestClient, path: str, proof: str) -> None:
    response = no_role.get(path)
    assert response.status_code == 200, response.text
    assert proof in response.text, "the request itself is not in the reply, so this proved nothing"
    assert MARK not in response.text
