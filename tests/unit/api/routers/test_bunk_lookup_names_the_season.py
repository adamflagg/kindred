"""A bunk looked up by its CampMinder id must be the bunk of the season being worked.

`bunks` holds one row per (cm_id, year): CampMinder reuses bunk ids across seasons.
A lookup by cm_id alone returns whichever season's row comes first, so a move could
point a production assignment at last season's bunk record, and the bunk graph could
show last season's name.
"""

from __future__ import annotations

from collections.abc import Generator
from unittest.mock import MagicMock, patch

import networkx as nx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from bunking.auth_middleware import AuthUser, get_current_user
from bunking.graph.optimized_graph_builder import OptimizedSocialGraphBuilder

SESSION = 1000001
PERSON = 1000002
NEW_BUNK = 9001
YEAR = 2026


def _collections_by_name() -> tuple[MagicMock, dict[str, MagicMock]]:
    cols: dict[str, MagicMock] = {}

    def _collection(name: str) -> MagicMock:
        return cols.setdefault(name, MagicMock())

    pb = MagicMock()
    pb.collection.side_effect = _collection
    return pb, cols


def _bunk_filters(cols: dict[str, MagicMock]) -> list[str]:
    return [str(c.args[0]) for c in cols["bunks"].get_first_list_item.call_args_list]


def test_a_production_move_points_at_this_seasons_bunk() -> None:
    pb, cols = _collections_by_name()
    builder = OptimizedSocialGraphBuilder(pb)
    graph = nx.DiGraph()
    graph.add_node(PERSON, bunk_cm_id=5001)
    builder.graph = graph

    builder.update_node_position(PERSON, NEW_BUNK, SESSION, YEAR, persist=True)

    filters = _bunk_filters(cols)
    assert filters, "the move never looked up the new bunk"
    assert all(f"year = {YEAR}" in f for f in filters), filters


@pytest.fixture
def bunk_graph_client() -> Generator[tuple[TestClient, dict[str, MagicMock]]]:
    pb, cols = _collections_by_name()
    cache = MagicMock()
    cache.get_bunk_graph.return_value = nx.DiGraph()

    app = FastAPI()
    from api.routers.social_graph import router

    app.include_router(router)
    app.dependency_overrides[get_current_user] = lambda: AuthUser(
        username="TestAdmin", email="test@example.com", display_name="Test Admin", groups=[], is_admin=True
    )
    with (
        patch("api.routers.social_graph.pb", pb),
        patch("api.routers.social_graph.graph_cache", cache),
        patch("api.routers.social_graph.OptimizedSocialGraphBuilder", return_value=MagicMock()),
    ):
        # Only the bunk lookup is under test; the rest of the route runs on bare mocks.
        yield TestClient(app, raise_server_exceptions=False), cols


def test_the_bunk_graph_names_this_seasons_bunk(bunk_graph_client: tuple[TestClient, dict[str, MagicMock]]) -> None:
    client, cols = bunk_graph_client
    client.get(f"/api/bunks/{NEW_BUNK}/social-graph", params={"session_cm_id": SESSION, "year": YEAR})

    filters = _bunk_filters(cols)
    assert filters, "the bunk graph never looked up its bunk"
    assert all(f"year = {YEAR}" in f for f in filters), filters
