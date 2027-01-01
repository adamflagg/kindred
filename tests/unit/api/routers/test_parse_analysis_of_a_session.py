"""Debug > Parse Analysis: with a session picked, the list and Clear mean the results of that session's campers.

A saved result carries no session, so both asked for something no row has: the list was empty and Clear removed
nothing. They now go through the camper, by the same read as the page's own list (original-requests-grouped), so Clear
never removes a result the page does not show.
"""

import re
from collections.abc import Iterator
from types import SimpleNamespace
from typing import Any
from unittest.mock import patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pocketbase.client import ClientResponseError  # type: ignore[attr-defined]

from bunking.auth_middleware import AuthUser, get_current_user
from bunking.logging_config import redact_sensitive_query_values

URL = "/api/debug/parse-analysis"
GROUPED = "/api/debug/original-requests-grouped"
MAIN, ALL_GENDER, OTHER = 1000001, 1000002, 1000003
BOTH = f"year=2026&session_cm_id={MAIN}&session_cm_id={ALL_GENDER}"
CLAUSE = re.compile(r"""([\w.]+) = ["']?([^"'\s)]+)["']?""")

PILAR = SimpleNamespace(cm_id=101, first_name="Pilar", last_name="Birdsong", preferred_name="", grade=5, school="")
SHILOH = SimpleNamespace(cm_id=102, first_name="Shiloh", last_name="Achterberg", preferred_name="", grade=5, school="")
TARIQ = SimpleNamespace(cm_id=103, first_name="Tariq", last_name="Castellanos", preferred_name="", grade=5, school="")
CEDRIC = SimpleNamespace(cm_id=104, first_name="Cedric", last_name="Lomax", preferred_name="", grade=5, school="")
KATYA = SimpleNamespace(cm_id=105, first_name="Katya", last_name="Popescu", preferred_name="", grade=5, school="")


def _session(cm_id: int, kind: str, year: int = 2026) -> SimpleNamespace:
    return SimpleNamespace(
        id=f"session{cm_id}{year}", cm_id=cm_id, name=f"Session {cm_id}", session_type=kind, year=year
    )


def _enrolled(person: SimpleNamespace, cm_id: int, year: int = 2026, status: str = "enrolled") -> SimpleNamespace:
    session = SimpleNamespace(cm_id=cm_id, name="")
    return SimpleNamespace(year=year, status=status, expand={"person": person, "session": session})


def _answer(key: str, person: SimpleNamespace, field: str = "bunking_notes", year: int = 2026) -> SimpleNamespace:
    return SimpleNamespace(
        id=f"answer_{key}",
        requester=f"person_{person.cm_id}",
        year=year,
        field=field,
        content="With Quiana",
        processed="",
        created="",
        updated="",
        expand={"requester": person},
    )


class FakePocketBase:
    """Two seasons, and one saved result (r_<key>) per answer, each with no session. It honours `field = value`."""

    def __init__(self) -> None:
        self.broken: set[str] = set()
        self.undeletable: dict[str, int] = {}
        answers = [
            _answer("pilar", PILAR),
            _answer("pilar_form", PILAR, field="bunk_request_form"),
            _answer("shiloh", SHILOH),
            _answer("tariq", TARIQ),
            _answer("cedric_cancelled", CEDRIC),
            _answer("katya_2025", KATYA, year=2025),
        ]
        self.rows: dict[str, list[Any]] = {
            # CampMinder gave the main session's ID out in 2025 as well
            "camp_sessions": [
                _session(MAIN, "main"),
                _session(ALL_GENDER, "ag"),
                _session(OTHER, "main"),
                _session(MAIN, "main", year=2025),
            ],
            "attendees": [
                _enrolled(PILAR, MAIN),
                _enrolled(SHILOH, ALL_GENDER),
                _enrolled(TARIQ, OTHER),
                _enrolled(CEDRIC, MAIN, status="cancelled"),
                _enrolled(KATYA, MAIN, year=2025),
            ],
            "original_bunk_requests": answers,
            "debug_parse_results": [
                SimpleNamespace(
                    id=a.id.replace("answer", "r"),
                    original_request=a.id,
                    session="",
                    created=f"2026-02-0{day} 10:00:00.000Z",
                    expand={"original_request": a},
                )
                for day, a in enumerate(answers, start=1)
            ],
        }

    def saved(self) -> set[str]:
        return {row.id for row in self.rows["debug_parse_results"]}

    def collection(self, name: str) -> SimpleNamespace:
        def read(query_params: dict[str, Any] | None = None) -> list[Any]:
            if name in self.broken:
                raise ClientResponseError("sensitive PocketBase detail", url="", status=500, data={})
            params = query_params or {}
            wanted: dict[str, set[str]] = {}
            for field, value in CLAUSE.findall(params.get("filter", "")):
                wanted.setdefault(field, set()).add(value)
            rows = [r for r in self.rows.get(name, []) if all(_value(r, f) in v for f, v in wanted.items())]
            return sorted(rows, key=lambda r: r.created, reverse=True) if params.get("sort") == "-created" else rows

        def page(page: int = 1, per_page: int = 30, query_params: dict[str, Any] | None = None) -> SimpleNamespace:
            rows = read(query_params)
            return SimpleNamespace(items=rows[(page - 1) * per_page : page * per_page], total_items=len(rows))

        def delete(record_id: str) -> None:
            if status := self.undeletable.get(record_id):
                raise ClientResponseError("sensitive PocketBase detail", url="", status=status, data={})
            self.rows[name] = [r for r in self.rows[name] if r.id != record_id]

        return SimpleNamespace(get_full_list=read, get_list=page, delete=delete)


def _value(row: Any, path: str) -> str:
    *relations, field = path.split(".")
    for relation in relations:
        row = row.expand[relation]
    return str(getattr(row, field))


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


CASES = [
    pytest.param(BOTH, {"r_pilar", "r_pilar_form", "r_shiloh"}, id="a session and its all-gender one"),
    pytest.param(f"year=2026&session_cm_id={MAIN}", {"r_pilar", "r_pilar_form"}, id="one session"),
    pytest.param(f"year=2025&session_cm_id={MAIN}", {"r_katya_2025"}, id="the same session ID in another season"),
    pytest.param(f"{BOTH}&source_field=bunk_request_form", {"r_pilar_form"}, id="a session and a field"),
    pytest.param("year=2026&source_field=bunk_request_form", {"r_pilar_form"}, id="a field in a season"),
    pytest.param("year=2025&source_field=bunking_notes", {"r_katya_2025"}, id="a field in another season"),
    pytest.param(f"{BOTH}&search=ACHTER", {"r_shiloh"}, id="a session and a typed name"),
    pytest.param("year=2026&search=cedric lo", {"r_cedric_cancelled"}, id="a typed name"),
    pytest.param(
        "year=2026&search=%20Achterberg%20", {"r_shiloh"}, id="a typed name with spaces round it, as the page lists it"
    ),
    pytest.param(f"year=2026&session_cm_id={MAIN}&session_cm_id=999", {"r_pilar", "r_pilar_form"}, id="one unknown"),
]


@pytest.mark.parametrize(("query", "expected"), CASES)
def test_the_list_holds_the_results_of_the_campers_picked(client: TestClient, query: str, expected: set[str]) -> None:
    answer = client.get(f"{URL}?{query}").json()

    assert {item["id"] for item in answer["items"]} == expected
    assert answer["total"] == len(expected)


@pytest.mark.parametrize(("query", "expected"), CASES)
def test_clear_removes_those_results_and_no_others(
    client: TestClient, pocketbase: FakePocketBase, query: str, expected: set[str]
) -> None:
    before = pocketbase.saved()

    answer = client.delete(f"{URL}?{query}")

    assert before - pocketbase.saved() == expected
    assert answer.json() == {"deleted_count": len(expected)}


@pytest.mark.parametrize("query", [BOTH, f"year=2026&session_cm_id={OTHER}", "year=2026&source_field=bunking_notes"])
def test_clear_removes_exactly_what_the_page_shows(client: TestClient, pocketbase: FakePocketBase, query: str) -> None:
    shown = {
        field["original_request_id"]
        for camper in client.get(f"{GROUPED}?{query}").json()["items"]
        for field in camper["fields"]
        if field["has_debug_result"]
    }
    before = {row.original_request for row in pocketbase.rows["debug_parse_results"]}

    client.delete(f"{URL}?{query}")

    after = {row.original_request for row in pocketbase.rows["debug_parse_results"]}
    assert shown
    assert before - after == shown


def test_a_session_without_a_season_means_the_current_one(client: TestClient, pocketbase: FakePocketBase) -> None:
    """CampMinder reuses session IDs: without a season the ID alone would reach last year's campers."""
    with patch("api.routers.debug.default_season_year", return_value=2025):
        assert client.delete(f"{URL}?session_cm_id={MAIN}").json() == {"deleted_count": 1}
    assert "r_katya_2025" not in pocketbase.saved()


def test_a_page_of_a_sessions_results_is_the_newest_first(client: TestClient) -> None:
    first = client.get(f"{URL}?{BOTH}&limit=2").json()
    second = client.get(f"{URL}?{BOTH}&limit=2&offset=2").json()

    assert [item["id"] for item in first["items"]] == ["r_shiloh", "r_pilar_form"]
    assert [item["id"] for item in second["items"]] == ["r_pilar"]
    assert (first["total"], second["total"]) == (3, 3)


def test_more_answers_than_fit_in_one_question_are_all_cleared(client: TestClient, pocketbase: FakePocketBase) -> None:
    for n in range(120):
        answer = _answer(f"many_{n}", PILAR)
        pocketbase.rows["original_bunk_requests"].append(answer)
        pocketbase.rows["debug_parse_results"].append(
            SimpleNamespace(id=f"r_many_{n}", original_request=answer.id, session="", created="", expand={})
        )

    assert client.delete(f"{URL}?{BOTH}").json() == {"deleted_count": 123}


def test_without_a_filter_every_result_of_every_season_goes(client: TestClient, pocketbase: FakePocketBase) -> None:
    assert client.get(URL).json()["total"] == 6
    assert client.delete(URL).json() == {"deleted_count": 6}
    assert pocketbase.saved() == set()


@pytest.mark.parametrize("table", ["camp_sessions", "attendees", "original_bunk_requests"])
def test_campers_that_could_not_be_read_clear_nothing(
    client: TestClient, pocketbase: FakePocketBase, table: str
) -> None:
    before = pocketbase.saved()
    pocketbase.broken.add(table)

    assert client.get(f"{URL}?{BOTH}").status_code == 502
    assert client.delete(f"{URL}?{BOTH}").status_code == 502
    assert pocketbase.saved() == before


def test_a_clear_whose_deletes_fail_does_not_say_it_worked(client: TestClient, pocketbase: FakePocketBase) -> None:
    pocketbase.undeletable = {"r_shiloh": 500}

    assert client.delete(f"{URL}?{BOTH}").status_code == 502
    assert "r_shiloh" in pocketbase.saved()


def test_a_result_somebody_else_just_deleted_does_not_stop_a_clear(
    client: TestClient, pocketbase: FakePocketBase
) -> None:
    pocketbase.undeletable = {"r_pilar": 404}

    assert client.delete(f"{URL}?{BOTH}").json() == {"deleted_count": 2}


def test_the_name_typed_stays_out_of_the_access_log(client: TestClient) -> None:
    address = f"{URL}?year=2026&search=Achterberg"

    assert [item["id"] for item in client.get(address).json()["items"]] == ["r_shiloh"]
    assert "Achterberg" not in redact_sensitive_query_values(f"DELETE {address} HTTP/1.1")
