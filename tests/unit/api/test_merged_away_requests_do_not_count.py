"""A request staff merged into another one is no longer a wish of its own.

A merge leaves the absorbed row `resolved` and only points its `merged_into` at the kept one, so every reader that
decides or counts something has to leave it out itself: the solver's input, Check Bunking, the score and the graphs.
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock

import pytest

from api.routers import scenarios, validation
from api.schemas import ValidateBunkingRequest
from api.services import data_fetcher
from api.services.session_context import SessionContext
from bunking.graph.optimized_graph_builder import OptimizedSocialGraphBuilder
from bunking.graph.social_graph_builder import SocialGraphBuilder
from bunking.models_v2 import DirectSolverInput
from bunking.satisfaction import aggregate
from tests.unit.bunking.graph.bunk_graph_fake_pb import BUNK_CM_ID, SESSION_CM_ID, YEAR, person_row

REQUESTER, KEPT_FRIEND, OLD_FRIEND = 1001, 1002, 1003


def _request(row_id: str, requestee_id: int, merged_into: str) -> SimpleNamespace:
    return SimpleNamespace(
        id=row_id,
        requester_id=REQUESTER,
        requestee_id=requestee_id,
        request_type="bunk_with",
        source_field="bunk_request_form",
        status="resolved",
        session_id=SESSION_CM_ID,
        year=YEAR,
        confidence_score=1.0,
        merged_into=merged_into,
        is_reciprocal=False,
    )


REQUESTS = [_request("kept", KEPT_FRIEND, ""), _request("merged-away", OLD_FRIEND, "kept")]


def _full_list(name: str) -> Callable[..., list[SimpleNamespace]]:
    people = [person_row(cm_id, YEAR) for cm_id in (REQUESTER, KEPT_FRIEND, OLD_FRIEND)]
    session = SimpleNamespace(id="s", cm_id=SESSION_CM_ID, name="Session 2", year=YEAR)
    bunk = SimpleNamespace(id="b", cm_id=BUNK_CM_ID, name="B-1", gender="M")

    def rows(batch: int = 100, query_params: dict[str, Any] | None = None) -> list[SimpleNamespace]:
        filter_str = (query_params or {}).get("filter", "")
        match name:
            case "bunk_requests":
                hides_merged = "(merged_into = '' || merged_into = null)" in filter_str
                return [r for r in REQUESTS if not (hides_merged and r.merged_into)]
            case "persons":
                return list(people)
            case "attendees":
                return [
                    SimpleNamespace(person_id=p.cm_id, status_id=2, division=None, expand={"session": session})
                    for p in people
                ]
            case "bunk_assignments" if f"year = {YEAR}" in filter_str:
                return [
                    SimpleNamespace(
                        id=f"a{p.cm_id}", year=YEAR, person=p.id, expand={"person": p, "bunk": bunk, "session": session}
                    )
                    for p in people
                ]
            case "bunks":
                return [bunk]
            case "camp_sessions":
                return [session]
        return []

    return rows


@pytest.fixture
def pb(monkeypatch: pytest.MonkeyPatch) -> MagicMock:
    def collection(name: str) -> MagicMock:
        col = MagicMock()
        col.get_full_list.side_effect = _full_list(name)
        return col

    client = MagicMock()
    client.collection.side_effect = collection

    async def session_context(*_a: Any, **_kw: Any) -> SessionContext:
        return SessionContext(
            session_cm_id=SESSION_CM_ID,
            year=YEAR,
            session_pb_id="s",
            session_name="Session 2",
            session_type="main",
            related_session_ids=[SESSION_CM_ID],
            session_relation_filter=f"session.cm_id = {SESSION_CM_ID}",
            session_id_filter=f"session_id = {SESSION_CM_ID}",
            session_pb_id_filter='session = "s"',
            id_cache=MagicMock(),
        )

    for module in (data_fetcher, validation, scenarios):
        monkeypatch.setattr(module, "build_session_context", session_context)
        monkeypatch.setattr(module, "pb", client)
    return client


def test_the_solver_does_not_get_it(pb: MagicMock) -> None:
    _, _, requests, _, _ = asyncio.run(data_fetcher.fetch_session_data_v2(SESSION_CM_ID, year=YEAR, pb_client=pb))

    assert [r.id for r in requests] == ["kept"]


def test_check_bunking_does_not_count_it(pb: MagicMock, monkeypatch: pytest.MonkeyPatch) -> None:
    class StopHereError(Exception):
        pass

    checked: list[str] = []

    def validate_bunking(**kwargs: Any) -> None:
        checked.extend(r.id for r in kwargs["requests"])
        raise StopHereError

    # The "impossible requests" step reads the config over the network; Check Bunking goes on without it.
    monkeypatch.setattr(validation, "fetch_session_data_v2", MagicMock(side_effect=RuntimeError))
    monkeypatch.setattr(validation, "BunkingValidator", lambda: SimpleNamespace(validate_bunking=validate_bunking))

    with pytest.raises(StopHereError):
        asyncio.run(
            validation.validate_bunking(
                ValidateBunkingRequest(session_cm_id=SESSION_CM_ID, year=YEAR), user=MagicMock()
            )
        )

    assert checked == ["kept"]


def test_the_score_does_not_count_it(pb: MagicMock, monkeypatch: pytest.MonkeyPatch) -> None:
    scored: list[int] = []

    def evaluate(solver_input: DirectSolverInput, _: object) -> MagicMock:
        scored.extend(r.requested_person_cm_id or 0 for r in solver_input.requests)
        return MagicMock()

    monkeypatch.setattr(scenarios, "current_settings", MagicMock())
    monkeypatch.setattr(scenarios, "evaluate_solver_input", evaluate)

    asyncio.run(scenarios.evaluate_score(SESSION_CM_ID, YEAR, scenario_id=None, user=MagicMock()))

    assert scored == [KEPT_FRIEND]


def test_the_session_graph_does_not_draw_it(pb: MagicMock) -> None:
    graph = OptimizedSocialGraphBuilder(pb).build_social_network(YEAR, SESSION_CM_ID)

    assert list(graph.edges()) == [(REQUESTER, KEPT_FRIEND)]


def test_the_cabin_graph_does_not_draw_it(pb: MagicMock) -> None:
    graph = OptimizedSocialGraphBuilder(pb).build_bunk_graph(YEAR, BUNK_CM_ID, SESSION_CM_ID)

    assert list(graph.edges()) == [(REQUESTER, KEPT_FRIEND)]


def test_the_base_builder_does_not_draw_it(pb: MagicMock) -> None:
    builder = SocialGraphBuilder(pb)

    builder._add_request_edges(YEAR, SESSION_CM_ID)

    assert list(builder.graph.edges()) == [(REQUESTER, KEPT_FRIEND)]


def test_the_board_dots_do_not_count_it(pb: MagicMock) -> None:
    """It already left them out; the totals above have to agree with these."""
    satisfaction = aggregate.session_satisfaction(
        session_cm_ids=[SESSION_CM_ID], year=YEAR, scenario_id=None, pb_client=pb
    )

    assert [r.request_id for r in satisfaction.campers[REQUESTER].per_request] == ["kept"]
