"""What Pre-Check's window reads from POST /api/solver/pre-validate beside the counts: the requests that go against each
other, the ones still pending, and whether Optimize will stop."""

from collections.abc import Iterator
from contextlib import ExitStack
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.constants.filters import NOT_MERGED_AWAY_FILTER
from api.services.data_fetcher import fetch_pending_requests, fetch_request_answers, fetch_typed_in_notes
from bunking.auth_middleware import AuthUser, get_current_user
from bunking.models_v2 import DirectBunk, DirectBunkAssignment, DirectBunkRequest, DirectPerson, DirectSolverInput
from bunking.solver.impossibility import ImpossibilityReport, ImpossibleItem
from bunking.solver.planned_cabins import CabinsWarning

TOBIAS, WALTER = 11, 12


def _row(rid: str, kind: str, source: str, **more: Any) -> SimpleNamespace:
    return SimpleNamespace(
        **{
            "id": rid,
            "requester_id": TOBIAS,
            "requestee_id": WALTER,
            "request_type": kind,
            "source_field": source,
            "source_fields": None,
            "source_fragment": "",
            "original_text": "Walter",
            "status": "resolved",
            "merged_into": "",
            "created": "2026-04-21 18:00:00.000Z",
            "staff_touched": False,
        }
        | more
    )


def _board(rows: list[SimpleNamespace], cabin_gender: str = "M") -> DirectSolverInput:
    people = [(TOBIAS, "Tobias", "Jaramillo"), (WALTER, "Walter", "Ravenscroft")]
    return DirectSolverInput(
        year=2026,
        persons=[
            DirectPerson(
                campminder_person_id=cm_id,
                first_name=first,
                last_name=last,
                grade=6,
                birthdate="2015-03-04",
                gender="M",
                session_cm_id=1000001,
            )
            for cm_id, first, last in people
        ],
        requests=[
            DirectBunkRequest(
                id=r.id,
                requester_person_cm_id=r.requester_id,
                requested_person_cm_id=r.requestee_id,
                request_type=r.request_type,
                session_cm_id=1000001,
                year=2026,
                status="resolved",
                source_field=r.source_field,
            )
            for r in rows
        ],
        bunks=[
            DirectBunk(id="b5", campminder_id=5, name="B-5", capacity=12, gender=cabin_gender, session_cm_id=1000001)
        ],
        existing_assignments=[
            DirectBunkAssignment(person_cm_id=TOBIAS, session_cm_id=1000001, bunk_cm_id=5, year=2026)
        ],
    )


class _Route:
    """The route with its reads replaced: what the board holds goes in, the reply comes out."""

    def __init__(self, client: TestClient, mocks: dict[str, Any]) -> None:
        self.client = client
        self.mocks = mocks

    def post(
        self,
        rows: list[SimpleNamespace],
        report: ImpossibilityReport | None = None,
        scenario: str | None = None,
        locked: tuple[int, ...] = (),
        cabin_gender: str = "M",
    ) -> dict[str, Any]:
        self.mocks["fetch_session_data_v2"].return_value = ([], [], rows, [], [])
        self.mocks["prepare_direct_solver_input"].return_value = _board(rows, cabin_gender)
        self.mocks["validate_impossibility"].return_value = report or ImpossibilityReport()
        resp = self.client.post(
            "/api/solver/pre-validate",
            json={
                "session_cm_id": 1000001,
                "year": 2026,
                "scenario": scenario,
                "locked_bunk_cm_ids": list(locked),
            },
        )
        assert resp.status_code == 200, resp.text
        body: dict[str, Any] = resp.json()
        return body


@pytest.fixture
def route() -> Iterator[_Route]:
    from api.routers import solver

    app = FastAPI()
    app.include_router(solver.router)
    app.dependency_overrides[get_current_user] = lambda: AuthUser(
        username="TestAdmin", email="test@example.com", display_name="Test Admin", groups=["admin"], is_admin=True
    )
    ctx = MagicMock(session_cm_id=1000001, year=2026, related_session_ids=[])
    with ExitStack() as stack:
        mocks: dict[str, Any] = {
            name: stack.enter_context(patch(f"api.routers.solver.{name}", new_callable=AsyncMock))
            for name in (
                "build_session_context",
                "fetch_session_data_v2",
                "fetch_lock_groups",
                "fetch_request_answers",
                "fetch_typed_in_notes",
                "fetch_pending_requests",
            )
        }
        for name in ("pb", "prepare_direct_solver_input", "validate_impossibility", "ConfigLoader"):
            mocks[name] = stack.enter_context(patch(f"api.routers.solver.{name}"))
        mocks["build_session_context"].return_value = ctx
        mocks["fetch_lock_groups"].return_value = {}
        mocks["fetch_request_answers"].return_value = {}
        mocks["fetch_typed_in_notes"].return_value = {}
        mocks["fetch_pending_requests"].return_value = []
        yield _Route(TestClient(app), mocks)


def test_an_own_form_against_the_field_is_in_the_reply(route: _Route) -> None:
    body = route.post([_row("w", "bunk_with", "bunk_request_form"), _row("f", "not_bunk_with", "staff_not_bunk_with")])
    [pair] = body["opposed_requests"]["pairs"]
    assert pair["code"] == "hard_apart"
    assert [(c["name"], c["cabin"]) for c in pair["campers"]] == [
        ("Tobias Jaramillo", "B-5"),
        ("Walter Ravenscroft", None),
    ]
    assert [(s["request_id"], s["answers"][0]["day"]) for s in pair["sides"]] == [
        ("w", "2026-04-21"),
        ("f", "2026-04-21"),
    ]
    assert body["opposed_requests"]["ages"] == []


def test_a_locked_cabin_that_holds_one_of_them_is_said(route: _Route) -> None:
    rows = [_row("w", "bunk_with", "bunk_request_form"), _row("f", "not_bunk_with", "staff_not_bunk_with")]
    [pair] = route.post(rows, scenario="sc1", locked=(5,))["opposed_requests"]["pairs"]
    assert pair["code"] == "locked"


def _ages() -> list[SimpleNamespace]:
    return [
        _row("o", "age_preference", "bunk_request_form", requestee_id=None, age_preference_target="older"),
        _row("y", "age_preference", "socialize_with", requestee_id=None, age_preference_target="younger"),
    ]


def test_an_age_counts_only_where_a_run_places_the_camper(route: _Route) -> None:
    def code(**more: Any) -> str:
        [clash] = route.post(_ages(), **more)["opposed_requests"]["ages"]
        return str(clash["code"])

    assert code() == "form_counts"
    assert code(scenario="sc1", locked=(5,)) == "none_counts"
    assert code(cabin_gender="AG") == "none_counts"


def test_a_board_without_any_reads_nothing_more(route: _Route) -> None:
    body = route.post([_row("w", "bunk_with", "bunk_request_form")], scenario="sc1")
    assert body["opposed_requests"] == {"pairs": [], "ages": []}
    route.mocks["fetch_request_answers"].assert_not_awaited()
    route.mocks["fetch_typed_in_notes"].assert_not_awaited()
    route.mocks["fetch_lock_groups"].assert_not_awaited()


def test_note_days_and_the_scenarios_friend_group_are_read(route: _Route) -> None:
    route.mocks["fetch_request_answers"].return_value = {
        (TOBIAS, "bunking_notes"): "Not with Walter ROBIN THISTLEWOOD (Jun 3 2026 9:00AM)"
    }
    route.mocks["fetch_lock_groups"].return_value = {"g1": [TOBIAS, WALTER]}
    rows = [_row("w", "bunk_with", "bunk_request_form"), _row("n", "not_bunk_with", "bunking_notes")]
    [pair] = route.post(rows, scenario="sc1")["opposed_requests"]["pairs"]
    assert pair["sides"][1]["answers"] == [
        {"source_field": "bunking_notes", "day": "2026-06-03", "text": "Not with Walter"}
    ]
    assert pair["friend_group"] == 2
    assert route.mocks["fetch_request_answers"].await_args.args[0] == {(TOBIAS, "bunking_notes")}


def test_what_was_typed_in_behind_a_form_staff_merged_it_into_is_read(route: _Route) -> None:
    route.mocks["fetch_typed_in_notes"].return_value = {"w": "Mom called"}
    both = ["bunk_request_form", "manual"]
    rows = [
        _row("w", "bunk_with", "bunk_request_form", source_fields=both),
        _row("f", "not_bunk_with", "staff_not_bunk_with"),
    ]
    [pair] = route.post(rows)["opposed_requests"]["pairs"]
    assert pair["sides"][0]["answers"][1] == {"source_field": "manual", "day": None, "text": "Mom called"}
    assert route.mocks["fetch_typed_in_notes"].await_args.args[0] == {"w"}


def test_the_impossibility_report_stays_as_it_is_and_its_sentence_goes(route: _Route) -> None:
    def item(rid: str) -> ImpossibleItem:
        return ImpossibleItem(
            rid, "self_conflict", "", "bunk_with", {"cm_id": TOBIAS}, {"cm_id": WALTER}, {}, "material_parent"
        )

    both = [item("w"), item("a")]
    report = ImpossibilityReport(
        total_impossible=2, affected_campers=1, by_reason={"self_conflict": both}, flat=both, by_bucket_count={}
    )
    rows = [_row("w", "bunk_with", "bunk_request_form"), _row("a", "not_bunk_with", "bunk_request_form")]
    body = route.post(rows, report)
    assert body["opposed_requests"]["pairs"][0]["code"] == "neither"
    assert [i["request_id"] for i in body["impossibility_report"]["by_reason"]["self_conflict"]] == ["w", "a"]
    assert (body["impossibility_report"]["total_impossible"], body["impossibility_report"]["affected_campers"]) == (
        2,
        1,
    )
    assert not [w for w in body["warnings"] if "cannot be honored" in w]


@pytest.mark.asyncio
async def test_the_stored_answers_are_read_by_camper_field_and_year() -> None:
    client = MagicMock()
    client.collection.return_value.get_full_list.return_value = [
        SimpleNamespace(field="bunking_notes", content="a", expand={"requester": SimpleNamespace(cm_id=TOBIAS)}),
        SimpleNamespace(field="internal_notes", content="b", expand={"requester": SimpleNamespace(cm_id=WALTER)}),
    ]
    found = await fetch_request_answers({(TOBIAS, "bunking_notes"), (WALTER, "bunking_notes")}, 2026, client)
    assert found == {(TOBIAS, "bunking_notes"): "a"}
    wanted = client.collection.return_value.get_full_list.call_args.kwargs["query_params"]
    assert "year = 2026" in wanted["filter"]
    assert f"requester.cm_id = {TOBIAS}" in wanted["filter"]
    assert f"requester.cm_id = {WALTER}" in wanted["filter"]
    assert wanted["expand"] == "requester"
    # Campers with several answers each fill more than one page: without an order a row at its edge can be missed.
    assert wanted["sort"]


@pytest.mark.asyncio
async def test_the_typed_in_notes_are_read_from_the_hidden_requests() -> None:
    client = MagicMock()
    client.collection.return_value.get_full_list.return_value = [
        SimpleNamespace(merged_into="w1", parse_notes="Mom called")
    ]
    assert await fetch_typed_in_notes({"w1", "w2"}, client) == {"w1": "Mom called"}
    assert client.collection.call_args.args == ("bunk_requests",)
    wanted = client.collection.return_value.get_full_list.call_args.kwargs["query_params"]["filter"]
    assert wanted == 'source_field = "manual" && (merged_into = "w1" || merged_into = "w2")'


def test_a_pending_request_typed_in_by_hand_names_its_camper(route: _Route) -> None:
    def name(about: int) -> str:
        row = _row("t", "bunk_with", "manual", requestee_id=about, status="pending")
        route.mocks["fetch_pending_requests"].return_value = [row]
        return str(route.post([])["pending_requests"][0]["requested_name"])

    assert name(WALTER) == "Walter Ravenscroft"
    assert name(99) == ""


def test_the_pending_requests_of_the_campers_on_the_board_are_in_the_reply(route: _Route) -> None:
    pending = {"status": "pending", "requested_person_name": "Ravi A.", "original_text": "Ravi, or anybody"}
    route.mocks["fetch_pending_requests"].return_value = [
        _row("z", "bunk_with", "bunk_request_form", requester_id=WALTER, **pending),
        _row("a", "age_preference", "bunking_notes", requester_id=TOBIAS, **pending),
        _row("gone", "bunk_with", "bunk_request_form", requester_id=99, **pending),
    ]
    assert route.post([])["pending_requests"] == [
        {
            "request_id": rid,
            "camper": {"cm_id": cm_id, "name": name, "grade": 6, "gender": "M", "session_cm_id": 1000001},
            "request_type": kind,
            "source_field": source,
            "requested_name": "Ravi A.",
            "wrote": "Ravi, or anybody",
        }
        for rid, cm_id, name, kind, source in (
            ("a", TOBIAS, "Tobias Jaramillo", "age_preference", "bunking_notes"),
            ("z", WALTER, "Walter Ravenscroft", "bunk_with", "bunk_request_form"),
        )
    ]


@pytest.mark.asyncio
async def test_only_the_sessions_pending_and_unmerged_requests_are_read() -> None:
    client = MagicMock()
    await fetch_pending_requests(MagicMock(session_id_filter="session_id = 1000001", year=2026), client)
    assert client.collection.call_args.args == ("bunk_requests",)
    wanted = client.collection.return_value.get_full_list.call_args.kwargs["query_params"]["filter"]
    assert wanted == f'(session_id = 1000001) && year = 2026 && status = "pending" && {NOT_MERGED_AWAY_FILTER}'


def test_it_says_whether_optimize_will_stop(route: _Route) -> None:
    assert route.post([])["will_stop"] is False
    # The one cabin is locked, and Walter is not in it.
    assert route.post([], locked=(5,))["will_stop"] is True
    with patch("api.routers.solver.planned_cabins_warning", return_value=CabinsWarning("Too few beds.", stops=False)):
        body = route.post([])
    assert (body["will_stop"], body["warnings"]) == (False, ["Too few beds."])
