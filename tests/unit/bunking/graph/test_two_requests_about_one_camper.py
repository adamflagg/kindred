"""Two requests from one camper about the same other camper both show, and each camper is scored on their own.

A family can ask for a friend that staff want kept apart, or ask on the form for someone a staff note also names. The
graph holds one edge per direction (its metrics need a simple graph), so the edge has to carry every request on it.
"""

from __future__ import annotations

import re
from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock

import networkx as nx
import pytest

from bunking.graph.optimized_graph_builder import OptimizedSocialGraphBuilder
from bunking.graph.request_lines import RequestLine, request_lines
from bunking.graph.scope_filter import apply_scope

YEAR, SESSION, CABIN, OTHER_CABIN = 2026, 999, 555, 556
PRIYA, GRETA = 1001, 1002


def _request(requester: int, requestee: int, request_type: str, source_field: str) -> SimpleNamespace:
    return SimpleNamespace(
        id=f"{requester}-{requestee}-{request_type}-{source_field}",
        requester_id=requester,
        requestee_id=requestee,
        request_type=request_type,
        source_field=source_field,
        confidence_score=1.0,
        year=YEAR,
        is_reciprocal=False,
    )


def _pb(requests: list[SimpleNamespace], cabins: dict[int, int], persons: list[SimpleNamespace] | None = None) -> Any:
    """Every camper in ``cabins`` is enrolled in SESSION and placed; persons reads honour the year they ask for."""
    if persons is None:
        persons = [_person(cm_id, YEAR, grade=7) for cm_id in cabins]

    def rows(name: str, filter_str: str) -> list[SimpleNamespace]:
        if name == "attendees":
            return [SimpleNamespace(person_id=cm_id, status_id=2, division=None) for cm_id in cabins]
        if name == "persons":
            year = re.search(r"\byear = (\d+)", filter_str)
            return [p for p in persons if year is None or p.year == int(year[1])]
        if name == "bunk_requests":
            return requests
        if name == "bunk_assignments" and f"year = {YEAR}" in filter_str:
            one_cabin = re.search(r"bunk\.cm_id = (\d+)", filter_str)
            return [
                SimpleNamespace(expand={"person": SimpleNamespace(cm_id=c), "bunk": SimpleNamespace(cm_id=b)})
                for c, b in cabins.items()
                if one_cabin is None or b == int(one_cabin[1])
            ]
        return []

    def collection(name: str) -> MagicMock:
        col = MagicMock()
        col.get_full_list.side_effect = lambda batch=100, query_params=None: rows(name, query_params["filter"])
        return col

    pb = MagicMock()
    pb.collection.side_effect = collection
    return pb


def _person(cm_id: int, year: int, grade: int) -> SimpleNamespace:
    return SimpleNamespace(
        id=f"p{cm_id}",
        cm_id=cm_id,
        year=year,
        grade=grade,
        first_name="Priya",
        last_name="Greenhalgh",
        gender="F",
        age=12,
    )


def _session_graph(requests: list[SimpleNamespace], cabins: dict[int, int]) -> nx.DiGraph:
    return OptimizedSocialGraphBuilder(_pb(requests, cabins)).build_social_network(YEAR, SESSION)


def _cabin_graph(requests: list[SimpleNamespace], cabins: dict[int, int]) -> nx.DiGraph:
    return OptimizedSocialGraphBuilder(_pb(requests, cabins)).build_bunk_graph(YEAR, CABIN, SESSION)


def _drawn(graph: nx.DiGraph) -> set[tuple[int, int, str | None, bool]]:
    return {
        (source, target, line.request_type, line.reciprocal)
        for source, target in graph.edges()
        for line in request_lines(graph, source, target)
    }


ONE_CABIN = {PRIYA: CABIN, GRETA: CABIN}
TWO_CABINS = {PRIYA: CABIN, GRETA: OTHER_CABIN}
FAMILY_ASKS = _request(PRIYA, GRETA, "bunk_with", "bunk_request_form")
STAFF_KEEP_APART = _request(PRIYA, GRETA, "not_bunk_with", "staff_not_bunk_with")
STAFF_NOTE = _request(PRIYA, GRETA, "bunk_with", "bunking_notes")
GRETA_ASKS_BACK = _request(GRETA, PRIYA, "bunk_with", "bunk_request_form")


@pytest.mark.parametrize("build", [_session_graph, _cabin_graph])
@pytest.mark.parametrize("order", [1, -1])
class TestBothRequestsShow:
    def test_a_wish_and_a_keep_apart_are_two_lines(self, build: Any, order: int) -> None:
        graph = build([FAMILY_ASKS, STAFF_KEEP_APART][::order], ONE_CABIN)

        assert _drawn(graph) == {(PRIYA, GRETA, "bunk_with", False), (PRIYA, GRETA, "not_bunk_with", False)}

    def test_the_same_wish_from_two_sources_is_one_line(self, build: Any, order: int) -> None:
        graph = build([FAMILY_ASKS, STAFF_NOTE][::order], ONE_CABIN)

        assert _drawn(graph) == {(PRIYA, GRETA, "bunk_with", False)}

    def test_the_other_camper_is_still_one_neighbour(self, build: Any, order: int) -> None:
        graph = build([FAMILY_ASKS, STAFF_KEEP_APART][::order], ONE_CABIN)

        assert graph.number_of_edges() == 1
        assert graph.degree(PRIYA) == 1

    def test_the_family_and_staff_requests_are_each_scored(self, build: Any, order: int) -> None:
        """Together in one cabin: the family got its wish, staff did not get theirs."""
        priya = build([FAMILY_ASKS, STAFF_KEEP_APART][::order], ONE_CABIN).nodes[PRIYA]

        assert priya["parent_satisfaction_status"] == "satisfied"
        assert priya["staff_satisfaction_status"] == "unsatisfied"


class TestAMutualPairInOneCabin:
    def test_a_one_way_keep_apart_beside_it_stays_one_way(self) -> None:
        graph = _cabin_graph([FAMILY_ASKS, GRETA_ASKS_BACK, STAFF_KEEP_APART], ONE_CABIN)

        assert _drawn(graph) == {(PRIYA, GRETA, "bunk_with", True), (PRIYA, GRETA, "not_bunk_with", False)}

    def test_a_keep_apart_the_other_way_points_the_other_way(self) -> None:
        keep_apart = _request(GRETA, PRIYA, "not_bunk_with", "staff_not_bunk_with")

        graph = _cabin_graph([FAMILY_ASKS, GRETA_ASKS_BACK, keep_apart], ONE_CABIN)

        assert _drawn(graph) == {(PRIYA, GRETA, "bunk_with", True), (GRETA, PRIYA, "not_bunk_with", False)}

    def test_each_camper_is_scored_on_their_own_source(self) -> None:
        """Priya's family asked on the form; Greta's half is only a staff note, so her family asked for nothing."""
        greta_note = _request(GRETA, PRIYA, "bunk_with", "bunking_notes")

        graph = _cabin_graph([FAMILY_ASKS, greta_note], ONE_CABIN)

        assert graph.nodes[PRIYA]["parent_satisfaction_status"] == "satisfied"
        assert graph.nodes[PRIYA]["staff_satisfaction_status"] == "no_requests"
        assert graph.nodes[GRETA]["parent_satisfaction_status"] == "no_requests"
        assert graph.nodes[GRETA]["staff_satisfaction_status"] == "satisfied"


class TestAcrossCabins:
    def _cross(self, requests: list[SimpleNamespace]) -> set[tuple[int, int, str | None, bool]]:
        _, edges, _ = apply_scope(_session_graph(requests, TWO_CABINS), {CABIN}, include_cross_scope=True)
        return {(e.source, e.target, e.request_type, e.reciprocal) for e in edges}

    def test_both_lines_leave_the_cabin(self) -> None:
        assert self._cross([FAMILY_ASKS, STAFF_KEEP_APART]) == {
            (PRIYA, GRETA, "bunk_with", False),
            (PRIYA, GRETA, "not_bunk_with", False),
        }

    def test_only_the_shared_wish_is_mutual(self) -> None:
        assert self._cross([FAMILY_ASKS, GRETA_ASKS_BACK, STAFF_KEEP_APART]) == {
            (PRIYA, GRETA, "bunk_with", True),
            (GRETA, PRIYA, "bunk_with", True),
            (PRIYA, GRETA, "not_bunk_with", False),
        }

    def test_a_wish_answered_by_a_keep_apart_is_not_mutual(self) -> None:
        keep_apart = _request(GRETA, PRIYA, "not_bunk_with", "staff_not_bunk_with")

        assert self._cross([FAMILY_ASKS, keep_apart]) == {
            (PRIYA, GRETA, "bunk_with", False),
            (GRETA, PRIYA, "not_bunk_with", False),
        }


def test_a_line_takes_the_surest_of_its_requests() -> None:
    graph = nx.DiGraph()
    sure = {"request_type": "bunk_with", "requester_id": PRIYA, "requestee_id": GRETA, "weight": 0.9, "confidence": 0.9}
    unsure = {**sure, "weight": 0.4, "confidence": 0.4}
    graph.add_edge(PRIYA, GRETA, **unsure, request_rows=[unsure, sure])

    assert request_lines(graph, PRIYA, GRETA) == [
        RequestLine(request_type="bunk_with", weight=0.9, confidence=0.9, reciprocal=False)
    ]


def test_a_past_season_shows_the_grade_of_that_season() -> None:
    """Persons has one row per season. The newest one came back last and won, so an old graph showed today's grade."""
    persons = [_person(PRIYA, YEAR, grade=7), _person(PRIYA, YEAR + 1, grade=8)]

    graph = OptimizedSocialGraphBuilder(_pb([], {PRIYA: CABIN}, persons)).build_social_network(YEAR, SESSION)

    assert graph.nodes[PRIYA]["grade"] == 7
