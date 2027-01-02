"""POST /api/solver/pre-validate lists the requests that go against each other, beside an unchanged impossibility report."""

from collections.abc import Iterator
from contextlib import ExitStack
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from api.services.data_fetcher import fetch_request_answers
from api.services.opposed_requests import Left, LeftPair
from bunking.auth_middleware import AuthUser, get_current_user
from bunking.models_v2 import DirectBunk, DirectBunkAssignment, DirectBunkRequest, DirectPerson, DirectSolverInput
from bunking.solver.impossibility import ImpossibilityReport, ImpossibleItem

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


def _board(rows: list[SimpleNamespace]) -> DirectSolverInput:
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
        bunks=[DirectBunk(id="b5", campminder_id=5, name="B-5", capacity=12, gender="M", session_cm_id=1000001)],
        existing_assignments=[
            DirectBunkAssignment(person_cm_id=TOBIAS, session_cm_id=1000001, bunk_cm_id=5, year=2026)
        ],
    )


class _Route:
    """The route with its reads replaced: what the board holds goes in, the reply comes out."""

    def __init__(self, app: FastAPI, mocks: dict[str, Any]) -> None:
        self.app = app
        self.client = TestClient(app)
        self.mocks = mocks

    def post(
        self,
        rows: list[SimpleNamespace],
        report: ImpossibilityReport | None = None,
        scenario: str | None = None,
        locked: tuple[int, ...] = (),
    ) -> dict[str, Any]:
        self.mocks["fetch_session_data_v2"].return_value = ([], [], rows, [], [])
        self.mocks["prepare_direct_solver_input"].return_value = _board(rows)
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
                "fetch_left_pairs",
            )
        }
        for name in ("pb", "prepare_direct_solver_input", "validate_impossibility", "ConfigLoader"):
            mocks[name] = stack.enter_context(patch(f"api.routers.solver.{name}"))
        mocks["build_session_context"].return_value = ctx
        mocks["fetch_lock_groups"].return_value = {}
        mocks["fetch_request_answers"].return_value = {}
        mocks["fetch_left_pairs"].return_value = {}
        yield _Route(app, mocks)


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


def test_a_board_without_any_reads_nothing_more(route: _Route) -> None:
    body = route.post([_row("w", "bunk_with", "bunk_request_form")], scenario="sc1")
    assert body["opposed_requests"] == {"pairs": [], "ages": []}
    route.mocks["fetch_request_answers"].assert_not_awaited()
    route.mocks["fetch_lock_groups"].assert_not_awaited()
    route.mocks["fetch_left_pairs"].assert_not_awaited()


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


WISH_AND_FIELD = (("w", "bunk_with", "bunk_request_form"), ("f", "not_bunk_with", "staff_not_bunk_with"))


def test_a_pair_left_as_it_is_says_who_and_when(route: _Route) -> None:
    rows = [_row(*one) for one in WISH_AND_FIELD]
    [pair] = route.post(rows)["opposed_requests"]["pairs"]
    assert pair["left"] is None
    route.mocks["fetch_left_pairs"].return_value = {
        (TOBIAS, WALTER): LeftPair(said=pair["said"], by="Robin Thistlewood", day="2026-06-03")
    }
    [again] = route.post(rows, scenario="sc1")["opposed_requests"]["pairs"]
    assert again["left"] == {"by": "Robin Thistlewood", "day": "2026-06-03"}
    assert route.mocks["fetch_left_pairs"].await_args.kwargs == {"session_cm_id": 1000001, "year": 2026}


def _leave_body(**more: Any) -> dict[str, Any]:
    return {"session_cm_id": 1000001, "year": 2026, "camper_cm_ids": [WALTER, TOBIAS], "said": "a" * 64} | more


def test_leave_both_is_saved_under_the_signed_in_name(route: _Route) -> None:
    with patch("api.routers.solver.leave_pair", new_callable=AsyncMock) as leave:
        leave.return_value = Left(by="Test Admin", day="2026-06-03")
        resp = route.client.put("/api/solver/left-pairs", json=_leave_body())
    assert (resp.status_code, resp.json()) == (200, {"by": "Test Admin", "day": "2026-06-03", "is_yours": True})
    assert leave.await_args is not None
    assert leave.await_args.kwargs == {
        "session_cm_id": 1000001,
        "year": 2026,
        "campers": (WALTER, TOBIAS),
        "said": "a" * 64,
        "by": "Test Admin",
    }


def test_leave_both_says_when_somebody_else_was_first(route: _Route) -> None:
    with patch("api.routers.solver.leave_pair", new_callable=AsyncMock) as leave:
        leave.return_value = Left(by="Robin Thistlewood", day="2026-06-03")
        resp = route.client.put("/api/solver/left-pairs", json=_leave_body())
    assert resp.json() == {"by": "Robin Thistlewood", "day": "2026-06-03", "is_yours": False}


@pytest.mark.parametrize(
    "wrong", [{"camper_cm_ids": [TOBIAS, TOBIAS]}, {"camper_cm_ids": [TOBIAS]}, {"said": "x"}, {"year": 0}], ids=str
)
def test_leave_both_refuses_what_is_not_a_pair(route: _Route, wrong: dict[str, Any]) -> None:
    with patch("api.routers.solver.leave_pair", new_callable=AsyncMock) as leave:
        assert route.client.put("/api/solver/left-pairs", json=_leave_body(**wrong)).status_code == 422
    leave.assert_not_awaited()


def test_undo_of_leave_both(route: _Route) -> None:
    with patch("api.routers.solver.forget_left_pair", new_callable=AsyncMock) as forget:
        resp = route.client.delete(
            "/api/solver/left-pairs",
            params={"session_cm_id": 1000001, "year": 2026, "camper_cm_ids": [WALTER, TOBIAS]},
        )
    assert resp.status_code == 204
    assert forget.await_args is not None
    assert forget.await_args.kwargs == {"session_cm_id": 1000001, "year": 2026, "campers": (WALTER, TOBIAS)}


@pytest.mark.parametrize("method", ["PUT", "DELETE"])
def test_only_who_may_manage_bunking_leaves_a_pair_or_undoes_it(route: _Route, method: str) -> None:
    user = AuthUser(username="viewer", email="v@example.com", display_name="Viewer", groups=[], is_admin=False)
    route.app.dependency_overrides[get_current_user] = lambda: user
    resp = route.client.request(method, "/api/solver/left-pairs", json=_leave_body())
    assert resp.status_code == 403
