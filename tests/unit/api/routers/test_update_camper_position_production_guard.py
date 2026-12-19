"""The drag/drop position endpoint never writes production bunk assignments.

CampMinder owns `bunk_assignments` and overwrites them on every sync, so the board
has no reason to move a camper in production. The endpoint only updates the in-memory
graph and returns the incremental changes, for every caller, admin included, with or
without a scenario.
"""

from __future__ import annotations

from typing import Any
from unittest.mock import MagicMock, patch

import networkx as nx
from fastapi import FastAPI
from fastapi.testclient import TestClient

from bunking.auth_middleware import AuthUser, get_current_user
from bunking.graph.optimized_graph_builder import OptimizedSocialGraphBuilder
from bunking.rbac.permissions import ALL_PERMISSIONS, Permission

SESSION = 1001
PERSON = 2001
NEW_BUNK = 9001
YEAR = 2026


def _admin() -> AuthUser:
    user = AuthUser(username="Alex", email="alex.rivera@example.com", display_name="Alex", groups=[], is_admin=True)
    user.permissions = set(ALL_PERMISSIONS)
    return user


def _bunking_staff() -> AuthUser:
    user = AuthUser(username="Jordan", email="jordan.lee@example.com", display_name="Jordan", groups=[], is_admin=False)
    user.permissions = {Permission.BUNKING_MANAGE}
    return user


def _patch_position(user: AuthUser, scenario_id: str | None) -> tuple[Any, MagicMock, MagicMock]:
    from api.routers.social_graph import router

    pb = MagicMock()
    builder = MagicMock()
    builder.update_node_position.return_value = {"updated_node": {"id": PERSON}, "affected_edges": []}
    cache = MagicMock()
    cache.get_session_graph.return_value = MagicMock()

    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[get_current_user] = lambda: user

    params: dict[str, Any] = {"year": YEAR}
    if scenario_id is not None:
        params["scenario_id"] = scenario_id
    with (
        patch("api.routers.social_graph.pb", pb),
        patch("api.routers.social_graph.graph_cache", cache),
        patch("api.routers.social_graph.OptimizedSocialGraphBuilder", return_value=builder),
    ):
        resp = TestClient(app).patch(
            f"/api/sessions/{SESSION}/campers/{PERSON}/position",
            json={"new_bunk_cm_id": NEW_BUNK},
            params=params,
        )
    return resp, builder, pb


class TestPositionEndpointNeverWritesProduction:
    def test_admin_without_a_scenario_writes_nothing_to_production(self) -> None:
        resp, builder, pb = _patch_position(_admin(), scenario_id=None)
        assert resp.status_code == 200, resp.text
        builder.update_node_position.assert_called_once()
        pb.collection.return_value.update.assert_not_called()

    def test_admin_with_a_scenario_writes_nothing_to_production(self) -> None:
        resp, builder, pb = _patch_position(_admin(), scenario_id="scenario-abc123")
        assert resp.status_code == 200, resp.text
        builder.update_node_position.assert_called_once()
        pb.collection.return_value.update.assert_not_called()

    def test_bunking_staff_without_a_scenario_still_gets_the_graph_update(self) -> None:
        resp, builder, pb = _patch_position(_bunking_staff(), scenario_id=None)
        assert resp.status_code == 200, resp.text
        builder.update_node_position.assert_called_once()
        pb.collection.return_value.update.assert_not_called()


class TestBuilderMoveIsGraphOnly:
    def test_a_move_updates_the_graph_and_writes_nothing(self) -> None:
        pb = MagicMock()
        b = OptimizedSocialGraphBuilder(pb)
        graph = nx.DiGraph()
        graph.add_node(PERSON, bunk_cm_id=5001)
        b.graph = graph

        result = b.update_node_position(PERSON, NEW_BUNK)

        assert result["updated_node"]["new_bunk_cm_id"] == NEW_BUNK
        assert b.graph.nodes[PERSON]["bunk_cm_id"] == NEW_BUNK
        pb.collection.assert_not_called()
