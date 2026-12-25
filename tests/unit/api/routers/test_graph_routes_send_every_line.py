"""Both graph endpoints send one edge per request type, and their numbers still count campers, not requests."""

from __future__ import annotations

import asyncio
from unittest.mock import MagicMock

import networkx as nx
import pytest

from api.routers import social_graph

PRIYA, GRETA, CABIN, SESSION, YEAR = 1001, 1002, 555, 999, 2026


@pytest.fixture
def cached_graph(monkeypatch: pytest.MonkeyPatch) -> None:
    """Priya's family asks for Greta and staff say to keep them apart."""

    def row(request_type: str) -> dict[str, object]:
        return {
            "edge_type": "request",
            "request_type": request_type,
            "requester_id": PRIYA,
            "requestee_id": GRETA,
            "weight": 1.0,
            "confidence": 1.0,
        }

    graph = nx.DiGraph()
    graph.add_nodes_from([PRIYA, GRETA], bunk_cm_id=CABIN)
    graph.add_edge(PRIYA, GRETA, **row("bunk_with"), request_rows=[row("bunk_with"), row("not_bunk_with")])
    cache = MagicMock()
    cache.get_session_graph.return_value = graph
    cache.get_bunk_graph.return_value = graph
    monkeypatch.setattr(social_graph, "graph_cache", cache)
    pb = MagicMock()
    pb.collection.return_value.get_first_list_item.return_value.name = "B-1"
    monkeypatch.setattr(social_graph, "pb", pb)


BOTH_LINES = {(PRIYA, GRETA, "bunk_with", False), (PRIYA, GRETA, "not_bunk_with", False)}


@pytest.mark.usefixtures("cached_graph")
def test_the_session_graph() -> None:
    sent = asyncio.run(
        social_graph.get_session_social_graph(
            SESSION,
            year=YEAR,
            layout="none",
            edge_types=None,
            scenario_id=None,
            units=None,
            bunks=None,
            user=MagicMock(),
        )
    )

    assert {(e.source, e.target, e.request_type, e.reciprocal) for e in sent.edges} == BOTH_LINES
    assert sent.metrics["average_degree"] == 1.0


@pytest.mark.usefixtures("cached_graph")
def test_the_cabin_graph() -> None:
    sent = asyncio.run(
        social_graph.get_bunk_social_graph(
            CABIN, SESSION, year=YEAR, scenario_id=None, cross_scope=False, user=MagicMock()
        )
    )

    assert {(e.source, e.target, e.request_type, e.reciprocal) for e in sent.edges} == BOTH_LINES
    assert sent.metrics.average_degree == 1.0
    assert sent.metrics.density == 0.5
