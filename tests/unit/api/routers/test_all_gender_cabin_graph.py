"""An all-gender cabin's graph shows who is joined, as the dots on the board do.

The board opens every cabin's graph with the main session's id, an all-gender cabin's too. Its campers and their
requests are filed under the all-gender session, so the graph has to read both, as ``/api/satisfaction`` does.
"""

from __future__ import annotations

from collections.abc import Iterator
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock, patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from bunking.auth_middleware import AuthUser, get_current_user
from bunking.graph.graph_cache_manager import GraphCacheManager
from bunking.satisfaction import session_satisfaction

YEAR = 2026
MAIN, ALL_GENDER, OTHER_MAIN, OTHER_ALL_GENDER = 101, 111, 102, 112
AG_CABIN, AG_CABIN_2, GIRLS_CABIN = 501, 502, 503
SCENARIO = "scenario0000001"
PILAR, TARIQ, SHILOH, MARLOWE, QUIANA = 1, 2, 3, 4, 5


def _matches(filter_str: str, row: dict[str, Any]) -> bool:
    """PocketBase's answer to a filter these reads send: every ``&&`` part holds, a part being one term or a group of ``||``."""

    def holds(term: str) -> bool:
        field, operator, value = term.split(" ", 2)
        value = "" if value == "null" else value.strip("'\"")
        return (str(row.get(field, "")) == value) == (operator == "=")

    return all(any(holds(term) for term in part.strip("()").split(" || ")) for part in filter_str.split(" && "))


class FakeCamp:
    """Two main sessions with an all-gender session each, read through PocketBase's filters."""

    def __init__(self) -> None:
        self.unreadable = ""  # a table whose reads fail, as in a PocketBase timeout
        self.unreadable_year: int | None = None  # with it, only the reads of that season fail
        self.tables: dict[str, list[dict[str, Any]]] = {
            "camp_sessions": [
                {"cm_id": cm_id, "session_type": kind, "parent_id": parent, "year": YEAR, "name": name}
                for cm_id, kind, parent, name in (
                    (MAIN, "main", 0, "Session 2"),
                    (ALL_GENDER, "ag", MAIN, "All-Gender Cabin-Session 2"),
                    (OTHER_MAIN, "main", 0, "Session 3"),
                    (OTHER_ALL_GENDER, "ag", OTHER_MAIN, "All-Gender Cabin-Session 3"),
                )
            ],
            "bunks": [
                {"cm_id": AG_CABIN, "name": "AG-8", "year": YEAR},
                {"cm_id": AG_CABIN_2, "name": "AG-10", "year": YEAR},
                {"cm_id": GIRLS_CABIN, "name": "G-4", "year": YEAR},
            ],
            "persons": [
                {
                    "id": f"p{cm_id}",
                    "cm_id": cm_id,
                    "first_name": first,
                    "last_name": last,
                    "grade": 7,
                    "gender": "F",
                    "year": YEAR,
                }
                for cm_id, first, last in (
                    (PILAR, "Pilar", "Birdsong"),
                    (TARIQ, "Tariq", "Castellanos"),
                    (SHILOH, "Shiloh", "Achterberg"),
                    (MARLOWE, "Marlowe", "Vukovic"),
                    (QUIANA, "Quiana", "Voss"),
                )
            ],
            "attendees": [],
            "bunk_assignments": [],
            "bunk_assignments_draft": [],
            "bunk_requests": [],
        }

    def place(self, person: int, session: int, bunk: int | None, scenario: str = "") -> None:
        self.tables["attendees"].append(
            {
                "person_id": person,
                "session.cm_id": session,
                "session.session_type": "main" if session in (MAIN, OTHER_MAIN) else "ag",
                "status_id": 2,
                "year": YEAR,
            }
        )
        who = next(p for p in self.tables["persons"] if p["cm_id"] == person)
        self.tables["bunk_assignments_draft" if scenario else "bunk_assignments"].append(
            {
                "person": f"p{person}",
                "bunk": f"b{bunk}" if bunk else "",
                "bunk.cm_id": bunk or 0,
                "session.cm_id": session,
                "scenario": scenario,
                "year": YEAR,
                "expand": {
                    "person": SimpleNamespace(**who),
                    "session": SimpleNamespace(cm_id=session),
                    **({"bunk": SimpleNamespace(cm_id=bunk)} if bunk else {}),
                },
            }
        )

    def was_in(self, person: int, session_name: str, bunk_name: str) -> None:
        """Where they were last summer: a person row and a cabin of that season."""
        self.tables["persons"].append({"id": f"last{person}", "cm_id": person, "year": YEAR - 1})
        self.tables["bunk_assignments"].append(
            {
                "id": f"a{person}",
                "person": f"last{person}",
                "session.session_type": "main",
                "year": YEAR - 1,
                "expand": {
                    "session": SimpleNamespace(name=session_name, session_type="main"),
                    "bunk": SimpleNamespace(name=bunk_name),
                },
            }
        )

    def ask(self, requester: int, requestee: int, session: int, request_type: str = "bunk_with") -> None:
        self.tables["bunk_requests"].append(
            {
                "id": f"r{len(self.tables['bunk_requests'])}",
                "requester_id": requester,
                "requestee_id": requestee,
                "session_id": session,
                "request_type": request_type,
                "source_field": "bunk_request_form",
                "status": "resolved",
                "confidence_score": 1.0,
                "year": YEAR,
            }
        )

    def collection(self, name: str) -> MagicMock:
        def read(*_: Any, query_params: dict[str, Any], **__: Any) -> list[SimpleNamespace]:
            season = self.unreadable_year
            if name == self.unreadable and (season is None or f"year = {season}" in query_params["filter"]):
                raise TimeoutError(name)
            return [
                SimpleNamespace(**{k: v for k, v in row.items() if "." not in k})
                for row in self.tables[name]
                if _matches(query_params["filter"], row)
            ]

        def first(filter_str: str, *_: Any, **__: Any) -> SimpleNamespace:
            return read(query_params={"filter": filter_str})[0]

        def page(*_: Any, query_params: dict[str, Any]) -> SimpleNamespace:
            return SimpleNamespace(total_items=len(read(query_params=query_params)))

        table = MagicMock()
        table.get_full_list.side_effect = read
        table.get_first_list_item.side_effect = first
        table.get_list.side_effect = page
        return table


@pytest.fixture
def camp() -> FakeCamp:
    return FakeCamp()


@pytest.fixture
def client(camp: FakeCamp) -> Iterator[TestClient]:
    from api.routers.social_graph import router

    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[get_current_user] = lambda: AuthUser(
        username="staff", email="staff@example.com", display_name="Staff", groups=["admin"], is_admin=True
    )
    with (
        patch("api.routers.social_graph.pb", camp),
        patch("api.routers.social_graph.graph_cache", GraphCacheManager()),
        TestClient(app) as client,
    ):
        yield client


def _graph(client: TestClient, bunk: int = AG_CABIN, session: int = MAIN, **params: Any) -> dict[str, Any]:
    response = client.get(f"/api/bunks/{bunk}/social-graph", params={"session_cm_id": session, "year": YEAR, **params})
    assert response.status_code == 200, response.text
    return dict(response.json())


def _tab(client: TestClient) -> dict[str, Any]:
    """The Graph tab's graph of the main session."""
    response = client.get(f"/api/sessions/{MAIN}/social-graph", params={"year": YEAR})
    assert response.status_code == 200, response.text
    return dict(response.json())


def _campers(graph: dict[str, Any]) -> list[int]:
    return sorted(node["id"] for node in graph["nodes"])


def _joined(graph: dict[str, Any]) -> list[tuple[int, int, bool]]:
    return sorted((edge["source"], edge["target"], edge["reciprocal"]) for edge in graph["edges"])


def _dots(camp: FakeCamp, scenario: str | None = None) -> set[int]:
    """The campers the board's dots show with a request that came true."""
    campers = session_satisfaction([MAIN, ALL_GENDER], YEAR, scenario, camp).campers
    return {person for person, camper in campers.items() if any(r.satisfied for r in camper.per_request)}


def test_requests_filed_under_the_all_gender_session_join_its_campers(camp: FakeCamp, client: TestClient) -> None:
    for camper in (PILAR, TARIQ, SHILOH):
        camp.place(camper, ALL_GENDER, AG_CABIN)
    camp.ask(PILAR, TARIQ, ALL_GENDER)

    graph = _graph(client)

    assert _campers(graph) == [PILAR, TARIQ, SHILOH]
    assert _joined(graph) == [(PILAR, TARIQ, False)]
    assert _dots(camp) == {PILAR}
    status = {node["id"]: node["parent_satisfaction_status"] for node in graph["nodes"]}
    assert status[PILAR] == "satisfied"


def test_a_scenario_reads_its_own_cabins_and_the_same_requests(camp: FakeCamp, client: TestClient) -> None:
    camp.place(SHILOH, ALL_GENDER, AG_CABIN)
    for camper in (PILAR, TARIQ):
        camp.place(camper, ALL_GENDER, AG_CABIN, scenario=SCENARIO)
    camp.ask(PILAR, TARIQ, ALL_GENDER)

    graph = _graph(client, scenario_id=SCENARIO)

    assert _campers(graph) == [PILAR, TARIQ]
    assert _joined(graph) == [(PILAR, TARIQ, False)]
    assert _dots(camp, SCENARIO) == {PILAR}


def test_a_request_from_before_the_camper_moved_to_the_all_gender_session_counts(
    camp: FakeCamp, client: TestClient
) -> None:
    for camper in (PILAR, TARIQ, SHILOH):
        camp.place(camper, ALL_GENDER, AG_CABIN)
    camp.ask(PILAR, TARIQ, MAIN)
    camp.ask(TARIQ, PILAR, ALL_GENDER)
    camp.ask(SHILOH, PILAR, MAIN)

    assert _joined(_graph(client)) == [(PILAR, TARIQ, True), (SHILOH, PILAR, False)]
    assert _dots(camp) == {PILAR, TARIQ, SHILOH}


def test_a_request_for_another_summer_session_does_not_join_them_here(camp: FakeCamp, client: TestClient) -> None:
    for camper in (PILAR, TARIQ):
        camp.place(camper, ALL_GENDER, AG_CABIN)
    camp.ask(PILAR, TARIQ, OTHER_ALL_GENDER)
    camp.ask(TARIQ, PILAR, OTHER_MAIN)

    assert _joined(_graph(client)) == []
    assert _dots(camp) == set()


def test_an_all_gender_cabin_still_empty_here_does_not_show_another_sessions_campers(
    camp: FakeCamp, client: TestClient
) -> None:
    """One cabin serves several sessions in a summer; the board draws it empty."""
    camp.place(PILAR, OTHER_ALL_GENDER, AG_CABIN)

    assert _campers(_graph(client)) == []


def test_a_cabin_with_only_counselors_answers_as_an_empty_cabin(camp: FakeCamp, client: TestClient) -> None:
    empty = _graph(client, bunk=GIRLS_CABIN, cross_scope=True)
    camp.place(PILAR, MAIN, GIRLS_CABIN)
    camp.place(TARIQ, MAIN, GIRLS_CABIN)
    camp.tables["attendees"].clear()  # placed, and not enrolled: counselors

    assert _graph(client, bunk=GIRLS_CABIN, cross_scope=True) == empty

    camp.place(SHILOH, MAIN, GIRLS_CABIN)  # the first camper: the empty answer was not kept
    assert _campers(_graph(client, bunk=GIRLS_CABIN)) == [SHILOH]


def test_a_counselor_who_is_a_camper_in_another_session_is_left_out(camp: FakeCamp, client: TestClient) -> None:
    """The cabin's card on the board counts who is enrolled in the board's own sessions, and so does its graph."""
    camp.place(PILAR, MAIN, GIRLS_CABIN)
    camp.place(TARIQ, MAIN, GIRLS_CABIN)
    camp.tables["attendees"][-1]["session.cm_id"] = OTHER_MAIN  # placed here, enrolled there

    assert _campers(_graph(client, bunk=GIRLS_CABIN)) == [PILAR]


def test_every_camper_the_board_draws_in_the_cabin_is_in_its_graph(camp: FakeCamp, client: TestClient) -> None:
    """A camper placed under the main session does not hide the ones placed under the all-gender session."""
    camp.place(PILAR, MAIN, AG_CABIN)
    camp.place(TARIQ, ALL_GENDER, AG_CABIN)
    camp.ask(TARIQ, PILAR, ALL_GENDER)

    graph = _graph(client)

    assert _campers(graph) == [PILAR, TARIQ]
    assert _joined(graph) == [(TARIQ, PILAR, False)]


@pytest.mark.parametrize(
    ("friends_session", "friends_cabin", "name"),
    [(ALL_GENDER, AG_CABIN_2, "AG-10"), (MAIN, GIRLS_CABIN, "G-4")],
    ids=["another all-gender cabin", "a cabin of the main session"],
)
def test_a_friend_in_another_cabin_is_drawn_whichever_session_they_are_in(
    camp: FakeCamp, client: TestClient, friends_session: int, friends_cabin: int, name: str
) -> None:
    camp.place(PILAR, ALL_GENDER, AG_CABIN)
    camp.place(QUIANA, friends_session, friends_cabin)
    camp.ask(PILAR, QUIANA, ALL_GENDER)

    here = _graph(client, cross_scope=True)
    there = _graph(client, bunk=friends_cabin, cross_scope=True)

    assert [(e["source"], e["target"]) for e in here["cross_scope_edges"]] == [(PILAR, QUIANA)]
    assert [(n["id"], n["bunk_name"]) for n in here["cross_scope_nodes"]] == [(QUIANA, name)]
    assert [(n["id"], n["bunk_name"]) for n in there["cross_scope_nodes"]] == [(PILAR, "AG-8")]


def test_a_camper_unassigned_in_one_session_is_drawn_in_the_cabin_of_the_other(
    camp: FakeCamp, client: TestClient
) -> None:
    """A camper in both sessions has a row in each, and is read once: one request is one line."""
    camp.place(PILAR, ALL_GENDER, AG_CABIN)
    camp.place(QUIANA, MAIN, None)
    camp.place(QUIANA, ALL_GENDER, AG_CABIN_2)
    camp.ask(QUIANA, PILAR, ALL_GENDER)

    graph = _graph(client, cross_scope=True)

    assert [(n["id"], n["bunk_name"]) for n in graph["cross_scope_nodes"]] == [(QUIANA, "AG-10")]
    assert len(graph["cross_scope_edges"]) == 1


def test_the_whole_session_graph_keeps_its_own_campers(camp: FakeCamp, client: TestClient) -> None:
    """The Graph tab reads one session. Opening a cabin's graph first, or after, does not change either."""
    camp.place(PILAR, ALL_GENDER, AG_CABIN)
    camp.place(QUIANA, MAIN, GIRLS_CABIN)
    camp.ask(PILAR, QUIANA, ALL_GENDER)
    camp.ask(QUIANA, PILAR, MAIN)

    assert [n["id"] for n in _graph(client, cross_scope=True)["cross_scope_nodes"]] == [QUIANA]
    assert _campers(_tab(client)) == [QUIANA]
    assert [n["id"] for n in _graph(client, cross_scope=True)["cross_scope_nodes"]] == [QUIANA]


@pytest.mark.parametrize("table", ["camp_sessions", "bunk_assignments", "bunk_requests"])
def test_a_failed_read_is_an_error_not_an_empty_cabin_or_a_cabin_with_nobody_joined(
    camp: FakeCamp, client: TestClient, table: str
) -> None:
    """The board shows its error and a retry. Nothing half-read is kept for the next one who opens the cabin."""
    camp.place(PILAR, MAIN, AG_CABIN)
    camp.place(TARIQ, ALL_GENDER, AG_CABIN)
    camp.ask(TARIQ, PILAR, ALL_GENDER)

    camp.unreadable = table
    with pytest.raises(TimeoutError):
        _graph(client)
    camp.unreadable = ""

    graph = _graph(client)
    assert _campers(graph) == [PILAR, TARIQ]
    assert _joined(graph) == [(TARIQ, PILAR, False)]


@pytest.mark.parametrize("table", ["attendees", "persons"])
def test_a_cabin_whose_campers_could_not_be_checked_is_an_error_and_is_not_kept(
    camp: FakeCamp, client: TestClient, table: str
) -> None:
    """A failed check for staff drew the counselor as a camper; failed member rows lost last summer. Both were kept."""
    counselor = QUIANA
    camp.place(counselor, MAIN, GIRLS_CABIN)
    camp.tables["attendees"].clear()  # in the cabin, but not enrolled
    camp.place(PILAR, MAIN, GIRLS_CABIN)
    camp.place(TARIQ, MAIN, GIRLS_CABIN)
    camp.was_in(PILAR, "Session 1", "G-3")

    camp.unreadable = table
    with pytest.raises(TimeoutError):
        _graph(client, bunk=GIRLS_CABIN)
    camp.unreadable = ""

    graph = _graph(client, bunk=GIRLS_CABIN)
    assert {n["id"]: n["last_year_bunk"] for n in graph["nodes"]} == {PILAR: "G-3", TARIQ: None}
    assert graph["metrics"]["isolated_count"] == 2


@pytest.mark.parametrize("table", ["persons", "bunk_assignments"])
def test_a_cabin_without_last_summer_is_drawn_and_says_so_but_is_not_kept(
    camp: FakeCamp, client: TestClient, table: str
) -> None:
    """Who is joined to whom does not need last summer, so the graph stands. The next one who opens it gets it whole."""
    camp.place(PILAR, MAIN, GIRLS_CABIN)
    camp.place(TARIQ, MAIN, GIRLS_CABIN)
    camp.ask(PILAR, TARIQ, MAIN)
    camp.was_in(PILAR, "Session 1", "G-3")

    camp.unreadable, camp.unreadable_year = table, YEAR - 1
    graph = _graph(client, bunk=GIRLS_CABIN)
    assert _joined(graph) == [(PILAR, TARIQ, False)]
    assert {n["id"]: n["last_year_bunk"] for n in graph["nodes"]} == {PILAR: None, TARIQ: None}
    assert graph["last_year_unread"] is True
    camp.unreadable = ""

    graph = _graph(client, bunk=GIRLS_CABIN)
    assert {n["id"]: n["last_year_bunk"] for n in graph["nodes"]} == {PILAR: "G-3", TARIQ: None}
    assert graph["last_year_unread"] is False


# Everything the graph of a whole session is made of: who is there, their names, their requests, their cabins.
WHOLE_SESSION_READS = ["attendees", "persons", "bunk_requests", "bunk_assignments"]


@pytest.mark.parametrize("table", WHOLE_SESSION_READS)
def test_a_failed_read_is_an_error_on_the_graph_tab_and_is_not_kept(
    camp: FakeCamp, client: TestClient, table: str
) -> None:
    """It was drawn as a session without campers, requests or cabins, for up to 15 minutes."""
    camp.place(PILAR, MAIN, GIRLS_CABIN)
    camp.place(QUIANA, MAIN, GIRLS_CABIN)
    camp.ask(PILAR, QUIANA, MAIN)

    camp.unreadable = table
    with pytest.raises(TimeoutError):
        _tab(client)
    camp.unreadable = ""

    graph = _tab(client)
    assert {n["id"]: n["bunk_cm_id"] for n in graph["nodes"]} == {PILAR: GIRLS_CABIN, QUIANA: GIRLS_CABIN}
    assert _joined(graph) == [(PILAR, QUIANA, False)]


@pytest.mark.parametrize("table", WHOLE_SESSION_READS)
def test_friends_in_other_cabins_that_could_not_be_read_are_an_error_not_nobody(
    camp: FakeCamp, client: TestClient, table: str
) -> None:
    camp.place(PILAR, MAIN, GIRLS_CABIN)
    camp.place(QUIANA, ALL_GENDER, AG_CABIN)
    camp.ask(PILAR, QUIANA, MAIN)
    _graph(client, bunk=GIRLS_CABIN)  # the cabin itself is read already: only the wider read is left to fail

    camp.unreadable = table
    with pytest.raises(TimeoutError):
        _graph(client, bunk=GIRLS_CABIN, cross_scope=True)
    camp.unreadable = ""

    graph = _graph(client, bunk=GIRLS_CABIN, cross_scope=True)
    assert [(n["id"], n["bunk_name"]) for n in graph["cross_scope_nodes"]] == [(QUIANA, "AG-8")]


def test_names_that_could_not_be_read_are_an_error_not_person_1(camp: FakeCamp, client: TestClient) -> None:
    """Names are read again for a graph that is kept already. A failed read drew every camper as "Person 1"."""
    camp.place(PILAR, MAIN, GIRLS_CABIN)
    camp.place(QUIANA, MAIN, GIRLS_CABIN)
    camp.ask(PILAR, QUIANA, MAIN)
    names = {PILAR: "Pilar Birdsong", QUIANA: "Quiana Voss"}
    reads = [lambda: _tab(client), lambda: _graph(client, bunk=GIRLS_CABIN)]
    assert [{n["id"]: n["name"] for n in read()["nodes"]} for read in reads] == [names, names]

    camp.unreadable = "persons"
    for read in reads:
        with pytest.raises(TimeoutError):
            read()
    camp.unreadable = ""

    assert [{n["id"]: n["name"] for n in read()["nodes"]} for read in reads] == [names, names]


def test_a_session_nobody_asked_anything_in_still_says_so(camp: FakeCamp, client: TestClient) -> None:
    camp.place(PILAR, MAIN, GIRLS_CABIN)

    graph = _tab(client)

    assert graph["nodes"] == []
    assert graph["warnings"][0].startswith("No bunk requests found for this session.")
