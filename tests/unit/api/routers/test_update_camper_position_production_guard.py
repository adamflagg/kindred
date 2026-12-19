"""The drag/drop position endpoint must not write production bunk assignments for a non-admin.

`bunk_assignments` is admin-only in PocketBase (its updateRule is
`@request.auth.is_admin = true`). The position endpoint runs as the API's
superuser client, so it must enforce that same boundary itself:

- an admin moving a camper on the production board (no scenario) still persists the move;
- with a scenario, nobody's move touches production — scenario moves land in
  `bunk_assignments_draft` through the scenario-assignment endpoint, not here;
- a non-admin with no scenario is refused before anything is written.
"""

from __future__ import annotations

from typing import Any
from unittest.mock import MagicMock, patch

import networkx as nx
import pytest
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


def _patch_position(user: AuthUser, scenario_id: str | None) -> tuple[Any, MagicMock]:
    from api.routers.social_graph import router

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
        patch("api.routers.social_graph.pb", MagicMock()),
        patch("api.routers.social_graph.graph_cache", cache),
        patch("api.routers.social_graph.OptimizedSocialGraphBuilder", return_value=builder),
    ):
        resp = TestClient(app).patch(
            f"/api/sessions/{SESSION}/campers/{PERSON}/position",
            json={"new_bunk_cm_id": NEW_BUNK},
            params=params,
        )
    return resp, builder


class TestRouteDecidesWhetherProductionIsWritten:
    def test_non_admin_without_a_scenario_is_refused_and_nothing_moves(self) -> None:
        resp, builder = _patch_position(_bunking_staff(), scenario_id=None)
        assert resp.status_code == 403, resp.text
        builder.update_node_position.assert_not_called()

    def test_non_admin_with_a_scenario_updates_only_the_graph(self) -> None:
        resp, builder = _patch_position(_bunking_staff(), scenario_id="scenario-abc123")
        assert resp.status_code == 200, resp.text
        builder.update_node_position.assert_called_once()
        assert builder.update_node_position.call_args.kwargs.get("persist") is False

    def test_admin_with_a_scenario_updates_only_the_graph(self) -> None:
        resp, builder = _patch_position(_admin(), scenario_id="scenario-abc123")
        assert resp.status_code == 200, resp.text
        assert builder.update_node_position.call_args.kwargs.get("persist") is False

    def test_admin_on_the_production_board_still_persists(self) -> None:
        resp, builder = _patch_position(_admin(), scenario_id=None)
        assert resp.status_code == 200, resp.text
        assert builder.update_node_position.call_args.kwargs.get("persist") is True


class TestBuilderWritesProductionOnlyWhenAsked:
    @pytest.fixture
    def builder(self) -> tuple[OptimizedSocialGraphBuilder, MagicMock]:
        pb = MagicMock()
        b = OptimizedSocialGraphBuilder(pb)
        graph = nx.DiGraph()
        graph.add_node(PERSON, bunk_cm_id=5001)
        b.graph = graph
        return b, pb

    def test_default_updates_the_graph_and_writes_nothing(self, builder: tuple[Any, MagicMock]) -> None:
        b, pb = builder
        result = b.update_node_position(PERSON, NEW_BUNK, SESSION, YEAR)
        assert result["updated_node"]["new_bunk_cm_id"] == NEW_BUNK
        assert b.graph.nodes[PERSON]["bunk_cm_id"] == NEW_BUNK
        pb.collection.return_value.update.assert_not_called()

    def test_persist_true_writes_the_production_assignment(self, builder: tuple[Any, MagicMock]) -> None:
        b, pb = builder
        b.update_node_position(PERSON, NEW_BUNK, SESSION, YEAR, persist=True)
        pb.collection.return_value.update.assert_called_once()
