"""GET /api/scenarios/{id} is gone (kindred#3198).

It answered 500 (a PocketBase record the response model could not serialise)
and nothing called it: the frontend reads `saved_scenarios` from PocketBase
directly. The path keeps PUT and DELETE, so a GET is now a 405.
"""

from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient

from tests.unit.api.routers.test_scenarios_program_aware import _build_app


def test_get_scenario_by_id_is_not_served() -> None:
    mock_pb = MagicMock()
    with patch("api.routers.scenarios.pb", mock_pb):
        resp = TestClient(_build_app()).get("/api/scenarios/scn100000000000")
    assert resp.status_code == 405
    mock_pb.collection.assert_not_called()


def test_update_and_delete_on_the_same_path_remain() -> None:
    from api.routers.scenarios import router

    methods = {
        m
        for route in router.routes
        if getattr(route, "path", "") == "/api/scenarios/{scenario_id}"
        for m in getattr(route, "methods", set())
    }
    assert methods == {"PUT", "DELETE"}
