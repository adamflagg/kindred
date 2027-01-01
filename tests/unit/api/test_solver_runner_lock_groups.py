"""Tests for lock group integration in solver_runner."""

from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from pocketbase.client import ClientResponseError  # type: ignore[attr-defined]

import api.services.solver_runner as sr_module
from api.services.solve_executor import SolveOutcome
from bunking.models_v2 import DirectSolverInput


class TestSolverRunnerLockGroups:
    """Test that solver_runner wires lock groups into solver input."""

    @pytest.fixture
    def mock_solver_input(self):
        """Create a minimal DirectSolverInput."""
        return DirectSolverInput(
            year=2026,
            persons=[],
            requests=[],
            bunks=[],
        )

    @pytest.mark.asyncio
    async def test_lock_groups_fetched_when_scenario_provided(self, mock_solver_input):
        """When a scenario is provided, fetch_lock_groups should be called."""
        mock_runs: dict[str, dict[str, str]] = {}
        with (
            patch.object(sr_module, "fetch_session_data_v2", new_callable=AsyncMock) as mock_fetch,
            patch.object(sr_module, "fetch_historical_bunking", new_callable=AsyncMock) as mock_hist,
            patch.object(sr_module, "prepare_direct_solver_input") as mock_prepare,
            patch.object(sr_module, "fetch_lock_groups", new_callable=AsyncMock) as mock_lock_groups,
            patch.object(sr_module, "current_settings") as mock_settings_copy,
            patch.object(sr_module, "solve_and_diagnose") as mock_solver_cls,
            patch.object(sr_module, "create_task_pb_client") as mock_pb_cls,
            patch.object(sr_module, "get_settings") as mock_settings,
            patch.object(sr_module, "solver_runs", mock_runs),
        ):
            mock_fetch.return_value = ([], [], [], [], [])
            mock_hist.return_value = []
            mock_prepare.return_value = mock_solver_input
            mock_lock_groups.return_value = {"grp_1": [1001, 1002, 1003]}

            mock_pb_instance = MagicMock()
            mock_pb_instance.collection.return_value.auth_with_password.return_value = {}
            mock_pb_cls.return_value = mock_pb_instance

            mock_config = MagicMock()
            mock_settings_copy.return_value = mock_config

            mock_result = MagicMock()
            mock_result.assignments = []
            mock_result.stats = {}
            mock_result.satisfied_requests = {}
            mock_solver_cls.return_value = SolveOutcome(result=mock_result)

            mock_settings.return_value = MagicMock(
                pocketbase_admin_email="admin@camp.local",
                pocketbase_admin_password="pass",
                solver_subprocess=False,
            )

            # Pre-populate solver_runs dict
            mock_runs["test_run"] = {"status": "pending"}

            await sr_module.run_solver_task_v2(
                run_id="test_run",
                session_cm_id=100,
                year=2026,
                time_limit=60,
                scenario="scenario_123",
            )

            # fetch_lock_groups should have been called with the scenario
            mock_lock_groups.assert_called_once_with(
                scenario="scenario_123",
                session_cm_id=100,
                year=2026,
                pb_client=mock_pb_instance,
            )

            # lock_groups_data should be populated on solver_input
            assert mock_solver_input.lock_groups_data == {"grp_1": [1001, 1002, 1003]}

    @pytest.mark.asyncio
    async def test_lock_groups_not_fetched_without_scenario(self, mock_solver_input):
        """When no scenario is provided, fetch_lock_groups should not be called."""
        mock_runs: dict[str, dict[str, str]] = {}
        with (
            patch.object(sr_module, "fetch_session_data_v2", new_callable=AsyncMock) as mock_fetch,
            patch.object(sr_module, "fetch_historical_bunking", new_callable=AsyncMock) as mock_hist,
            patch.object(sr_module, "prepare_direct_solver_input") as mock_prepare,
            patch.object(sr_module, "fetch_lock_groups", new_callable=AsyncMock) as mock_lock_groups,
            patch.object(sr_module, "current_settings") as mock_settings_copy,
            patch.object(sr_module, "solve_and_diagnose") as mock_solver_cls,
            patch.object(sr_module, "create_task_pb_client") as mock_pb_cls,
            patch.object(sr_module, "get_settings") as mock_settings,
            patch.object(sr_module, "solver_runs", mock_runs),
        ):
            mock_fetch.return_value = ([], [], [], [], [])
            mock_hist.return_value = []
            mock_prepare.return_value = mock_solver_input

            mock_pb_instance = MagicMock()
            mock_pb_instance.collection.return_value.auth_with_password.return_value = {}
            mock_pb_cls.return_value = mock_pb_instance

            mock_config = MagicMock()
            mock_settings_copy.return_value = mock_config

            mock_result = MagicMock()
            mock_result.assignments = []
            mock_result.stats = {}
            mock_result.satisfied_requests = {}
            mock_solver_cls.return_value = SolveOutcome(result=mock_result)

            mock_settings.return_value = MagicMock(
                pocketbase_admin_email="admin@camp.local",
                pocketbase_admin_password="pass",
                solver_subprocess=False,
            )

            mock_runs["test_run"] = {"status": "pending"}

            await sr_module.run_solver_task_v2(
                run_id="test_run",
                session_cm_id=100,
                year=2026,
                time_limit=60,
                scenario=None,
            )

            mock_lock_groups.assert_not_called()


class TestFriendGroupsThatCannotBeRead:
    """The read of the friend groups fails in PocketBase; everything else about the run works."""

    async def _run(self, *, respect_locks: bool) -> tuple[dict[str, Any], MagicMock, MagicMock]:
        runs: dict[str, dict[str, Any]] = {"test_run": {"status": "pending"}}
        friend_groups = MagicMock()
        friend_groups.get_full_list.side_effect = ClientResponseError("Response error", status=500)
        others = MagicMock()
        pb = MagicMock()
        pb.collection.side_effect = lambda name: friend_groups if name == "locked_groups" else others
        result = MagicMock(assignments=[], stats={}, satisfied_requests={}, overflow_used=0, break_glass_used=False)
        with (
            patch.object(sr_module, "fetch_session_data_v2", AsyncMock(return_value=([], [], [], [], []))),
            patch.object(sr_module, "fetch_historical_bunking", AsyncMock(return_value=[])),
            patch("api.services.data_fetcher.build_session_context", AsyncMock()),
            patch.object(sr_module, "authenticate_task_pb", AsyncMock()),
            patch.object(sr_module, "create_task_pb_client", return_value=pb),
            patch.object(sr_module, "current_settings"),
            patch.object(sr_module, "get_settings", return_value=MagicMock(solver_subprocess=False)),
            patch.object(sr_module, "solve_and_diagnose", return_value=SolveOutcome(result=result)) as solve,
            patch.object(sr_module, "solver_runs", runs),
        ):
            await sr_module.run_solver_task_v2(
                run_id="test_run",
                session_cm_id=100,
                year=2026,
                time_limit=60,
                scenario="scenario_123",
                respect_locks=respect_locks,
            )
        return runs["test_run"], solve, friend_groups

    @pytest.mark.asyncio
    async def test_a_run_that_keeps_friend_groups_fails_and_says_why(self) -> None:
        run, solve, _ = await self._run(respect_locks=True)

        assert run["status"] == "failed"
        assert run["error_message"] == "Could not read this scenario's friend groups. Try again."
        solve.assert_not_called()

    @pytest.mark.asyncio
    async def test_a_run_that_may_split_them_does_not_read_them(self) -> None:
        run, _, friend_groups = await self._run(respect_locks=False)

        assert run["status"] == "completed"
        friend_groups.get_full_list.assert_not_called()


@pytest.mark.asyncio
async def test_a_failed_sign_in_does_not_show_staff_the_raw_database_error() -> None:
    runs: dict[str, dict[str, Any]] = {"test_run": {"status": "pending"}}
    refused = ClientResponseError("Response error", url="http://127.0.0.1:8090/api/private", status=500)
    with (
        patch.object(sr_module, "authenticate_task_pb", AsyncMock(side_effect=refused)),
        patch.object(sr_module, "create_task_pb_client", return_value=MagicMock()),
        patch.object(sr_module, "solver_runs", runs),
    ):
        await sr_module.run_solver_task_v2(run_id="test_run", session_cm_id=100, year=2026, time_limit=60)

    assert runs["test_run"]["status"] == "failed"
    assert runs["test_run"]["error_message"] == "Upstream service error"
