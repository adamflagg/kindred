"""Tests for process_requests.py entry point

Tests cover:
1. Configuration loading from environment
2. Main processing function behavior
3. Dry run mode
4. Error handling
"""

import os
from unittest.mock import AsyncMock, Mock, patch

import pytest


class TestLoadConfiguration:
    """Tests for load_configuration()"""

    def test_load_configuration_with_valid_env_vars(self):
        """Should load all config values from environment"""
        from bunking.sync.bunk_request_processor.process_requests import (
            load_configuration,
        )

        env_vars = {
            "POCKETBASE_URL": "http://test:8090",
            "POCKETBASE_ADMIN_EMAIL": "admin@test.com",
            "POCKETBASE_ADMIN_PASSWORD": "testpass",
            "AI_PROVIDER": "anthropic",
            "AI_API_KEY": "test-key",
            "AI_MODEL": "claude-3",
            "CURRENT_YEAR": "2026",
        }

        with patch.dict(os.environ, env_vars, clear=True):
            config = load_configuration()

        assert config["pb_url"] == "http://test:8090"
        assert config["pb_email"] == "admin@test.com"
        assert config["pb_password"] == "testpass"
        assert config["year"] == 2026

    def test_year_comes_from_the_configured_season_not_a_hard_coded_one(self):
        """Owner ruling #131: no hard-coded year fallback. Without CURRENT_YEAR the season is the configured one."""
        from bunking.sync.bunk_request_processor.process_requests import load_configuration

        base = {"POCKETBASE_ADMIN_EMAIL": "admin@test.com", "POCKETBASE_ADMIN_PASSWORD": "testpass"}
        with patch.dict(os.environ, {**base, "CAMPMINDER_SEASON_ID": "2031"}, clear=True):
            assert load_configuration()["year"] == 2031

    def test_year_falls_back_to_the_season_rule_never_2025(self):
        from datetime import UTC, datetime

        from bunking.sync.bunk_request_processor.process_requests import load_configuration

        base = {"POCKETBASE_ADMIN_EMAIL": "admin@test.com", "POCKETBASE_ADMIN_PASSWORD": "testpass"}
        with (
            patch.dict(os.environ, base, clear=True),
            patch("api.services.camp_calendar._utcnow", return_value=datetime(2026, 12, 8, tzinfo=UTC)),
        ):
            assert load_configuration()["year"] == 2027  # after the Oct 15 rollover

    def test_an_explicit_current_year_still_wins(self):
        from bunking.sync.bunk_request_processor.process_requests import load_configuration

        env = {
            "POCKETBASE_ADMIN_EMAIL": "admin@test.com",
            "POCKETBASE_ADMIN_PASSWORD": "testpass",
            "CURRENT_YEAR": "2026",
            "CAMPMINDER_SEASON_ID": "2031",
        }
        with patch.dict(os.environ, env, clear=True):
            assert load_configuration()["year"] == 2026

    def test_load_configuration_missing_required_vars_raises(self):
        """Should raise ValueError when required env vars are missing"""
        from bunking.sync.bunk_request_processor.process_requests import (
            load_configuration,
        )

        # Clear all PocketBase env vars
        env_vars = {
            "POCKETBASE_ADMIN_EMAIL": "",
            "POCKETBASE_ADMIN_PASSWORD": "",
        }

        with patch.dict(os.environ, env_vars, clear=True), pytest.raises(ValueError) as exc_info:
            load_configuration()

        assert "Missing required PocketBase credentials" in str(exc_info.value)

    def test_load_configuration_optional_vars_have_defaults(self):
        """Should use defaults for optional environment variables"""
        from bunking.sync.bunk_request_processor.process_requests import (
            load_configuration,
        )

        # Only required vars set
        env_vars = {
            "POCKETBASE_ADMIN_EMAIL": "admin@test.com",
            "POCKETBASE_ADMIN_PASSWORD": "testpass",
        }

        with patch.dict(os.environ, env_vars, clear=True):
            config = load_configuration()

        # Check defaults
        assert config["pb_url"] == "http://127.0.0.1:8090"
        # year: no hard-coded default (owner ruling #131); the season tests above and TestCliYear cover it

    def test_load_configuration_carries_no_ai_settings(self):
        """AI settings have one source, ConfigLoader.get_ai_config; this config is PocketBase and year only."""
        from bunking.sync.bunk_request_processor.process_requests import (
            load_configuration,
        )

        env_vars = {
            "POCKETBASE_ADMIN_EMAIL": "admin@test.com",
            "POCKETBASE_ADMIN_PASSWORD": "testpass",
            "AI_PROVIDER": "openai",
            "AI_API_KEY": "test-key",
            "AI_MODEL": "gpt-6-luna",
        }

        with patch.dict(os.environ, env_vars, clear=True):
            config = load_configuration()

        assert set(config) == {"pb_url", "pb_email", "pb_password", "year"}


class TestCliYear:
    """The year the command line actually processes (owner ruling #131: no hard-coded 2025)."""

    def _run_main(self, argv: list[str], env: dict[str, str]) -> tuple[Mock, AsyncMock]:
        from bunking.sync.bunk_request_processor import process_requests as module

        base = {"POCKETBASE_ADMIN_EMAIL": "admin@test.com", "POCKETBASE_ADMIN_PASSWORD": "testpass"}
        session_repo = Mock()
        session_repo.resolve_session_cm_ids.return_value = [1234567]
        process = AsyncMock(return_value={"success": True, "statistics": {}})
        with (
            patch.dict(os.environ, {**base, **env}, clear=True),
            patch("sys.argv", ["process_requests", *argv]),
            patch.object(module, "PocketBase"),
            patch.object(module, "SessionRepository", return_value=session_repo),
            patch.object(module, "process_bunk_requests", process),
            patch.object(module, "install_sensitive_query_redaction"),
        ):
            module.main()
        return session_repo, process

    def test_no_year_flag_processes_the_configured_season_not_2025(self):
        session_repo, process = self._run_main(["--session", "all"], {"CAMPMINDER_SEASON_ID": "2031"})

        session_repo.resolve_session_cm_ids.assert_called_once_with("all", 2031)
        assert process.await_args_list[0].kwargs["year"] == 2031

    def test_no_year_flag_honours_current_year(self):
        _, process = self._run_main(["--session", "all"], {"CURRENT_YEAR": "2026", "CAMPMINDER_SEASON_ID": "2031"})

        assert process.await_args_list[0].kwargs["year"] == 2026

    def test_an_explicit_year_flag_still_wins(self):
        session_repo, process = self._run_main(
            ["--session", "all", "--year", "2024"], {"CURRENT_YEAR": "2026", "CAMPMINDER_SEASON_ID": "2031"}
        )

        session_repo.resolve_session_cm_ids.assert_called_once_with("all", 2024)
        assert process.await_args_list[0].kwargs["year"] == 2024


class TestProcessBunkRequests:
    """Tests for process_bunk_requests() async function"""

    @pytest.mark.asyncio
    async def test_process_bunk_requests_dry_run_does_not_mark_processed(self):
        """Dry run should not mark original_bunk_requests as processed"""
        from bunking.sync.bunk_request_processor.process_requests import (
            process_bunk_requests,
        )

        # Mock DataAccessContext
        mock_pb = Mock()
        mock_context = Mock()
        mock_context.pb_client = mock_pb

        mock_orchestrator = Mock()
        mock_orchestrator.process_requests = AsyncMock(return_value={"success": True, "statistics": {}})
        mock_orchestrator.close = AsyncMock()
        mock_orchestrator.ai_config = {"api_key": "test-key-12345678", "provider": "openai", "model": "gpt-4"}

        with (
            patch(
                "bunking.sync.bunk_request_processor.process_requests.DataAccessContext",
                return_value=mock_context,
            ),
            patch(
                "bunking.sync.bunk_request_processor.process_requests.RequestOrchestrator",
                return_value=mock_orchestrator,
            ),
            patch(
                "bunking.sync.bunk_request_processor.process_requests.load_from_database",
                new_callable=AsyncMock,
                return_value=[{"requester_cm_id": 1000001}],
            ),
        ):
            result = await process_bunk_requests(
                data_source="database",
                year=2025,
                session_cm_ids=[1234567],
                dry_run=True,
            )

        assert result.get("dry_run") is True

    @pytest.mark.asyncio
    async def test_process_bunk_requests_returns_statistics(self):
        """Should return processing statistics from orchestrator"""
        from bunking.sync.bunk_request_processor.process_requests import (
            process_bunk_requests,
        )

        expected_stats = {
            "phase1_parsed": 10,
            "phase2_resolved": 8,
            "phase3_disambiguated": 2,
            "requests_created": 10,
        }

        mock_pb = Mock()
        mock_context = Mock()
        mock_context.pb_client = mock_pb

        mock_orchestrator = Mock()
        mock_orchestrator.process_requests = AsyncMock(return_value={"success": True, "statistics": expected_stats})
        mock_orchestrator.close = AsyncMock()
        mock_orchestrator.ai_config = {"api_key": "test-key-12345678", "provider": "openai", "model": "gpt-4"}

        with (
            patch(
                "bunking.sync.bunk_request_processor.process_requests.DataAccessContext",
                return_value=mock_context,
            ),
            patch(
                "bunking.sync.bunk_request_processor.process_requests.RequestOrchestrator",
                return_value=mock_orchestrator,
            ),
            patch(
                "bunking.sync.bunk_request_processor.process_requests.load_from_database",
                new_callable=AsyncMock,
                return_value=[{"requester_cm_id": 1000001}],
            ),
        ):
            result = await process_bunk_requests(
                data_source="database",
                year=2025,
                session_cm_ids=[1234567],
            )

        assert result["success"] is True
        assert result["statistics"] == expected_stats

    @pytest.mark.asyncio
    async def test_process_bunk_requests_closes_orchestrator_on_success(self):
        """Should close orchestrator resources on successful completion"""
        from bunking.sync.bunk_request_processor.process_requests import (
            process_bunk_requests,
        )

        mock_pb = Mock()
        mock_context = Mock()
        mock_context.pb_client = mock_pb

        mock_orchestrator = Mock()
        mock_orchestrator.process_requests = AsyncMock(return_value={"success": True, "statistics": {}})
        mock_orchestrator.close = AsyncMock()
        mock_orchestrator.ai_config = {"api_key": "test-key-12345678", "provider": "openai", "model": "gpt-4"}

        with (
            patch(
                "bunking.sync.bunk_request_processor.process_requests.DataAccessContext",
                return_value=mock_context,
            ),
            patch(
                "bunking.sync.bunk_request_processor.process_requests.RequestOrchestrator",
                return_value=mock_orchestrator,
            ),
            patch(
                "bunking.sync.bunk_request_processor.process_requests.load_from_database",
                new_callable=AsyncMock,
                return_value=[],
            ),
        ):
            await process_bunk_requests(
                data_source="database",
                year=2025,
                session_cm_ids=[1234567],
            )

        mock_orchestrator.close.assert_called_once()

    @pytest.mark.asyncio
    async def test_process_bunk_requests_closes_orchestrator_on_error(self):
        """Should close orchestrator resources even when processing fails"""
        from bunking.sync.bunk_request_processor.process_requests import (
            process_bunk_requests,
        )

        mock_pb = Mock()
        mock_context = Mock()
        mock_context.pb_client = mock_pb

        mock_orchestrator = Mock()
        mock_orchestrator.process_requests = AsyncMock(side_effect=RuntimeError("Processing failed"))
        mock_orchestrator.close = AsyncMock()
        mock_orchestrator.ai_config = {"api_key": "test-key-12345678", "provider": "openai", "model": "gpt-4"}

        with (
            patch(
                "bunking.sync.bunk_request_processor.process_requests.DataAccessContext",
                return_value=mock_context,
            ),
            patch(
                "bunking.sync.bunk_request_processor.process_requests.RequestOrchestrator",
                return_value=mock_orchestrator,
            ),
            patch(
                "bunking.sync.bunk_request_processor.process_requests.load_from_database",
                new_callable=AsyncMock,
                return_value=[{"test": "data"}],
            ),
            pytest.raises(RuntimeError, match="Processing failed"),
        ):
            await process_bunk_requests(
                data_source="database",
                year=2025,
                session_cm_ids=[1234567],
            )

        # Orchestrator should still be closed despite the error
        mock_orchestrator.close.assert_called_once()


class TestMarkProcessedHoldsBackFailedSources:
    """A source answer whose request could not be saved stays unprocessed (PROC-REQ-SILENT-400)."""

    @staticmethod
    async def _run(orchestrator_result, loader=None):
        from bunking.sync.bunk_request_processor.process_requests import process_bunk_requests

        loader = loader or Mock()
        loader.mark_as_processed.return_value = 2
        rows = [
            {
                "requester_cm_id": 1000001,
                "_loader": loader,
                "_original_request_ids": {"bunk_request_form": "orig_a", "bunking_notes": "orig_b"},
            },
            {"requester_cm_id": 1000002, "_original_request_ids": {"bunk_request_form": "orig_c"}},
        ]
        mock_context = Mock()
        mock_context.pb_client = Mock()
        mock_orchestrator = Mock()
        mock_orchestrator.process_requests = AsyncMock(return_value=orchestrator_result)
        mock_orchestrator.close = AsyncMock()
        mock_orchestrator.ai_config = {"api_key": "test-key-12345678", "provider": "openai", "model": "gpt-4"}

        with (
            patch("bunking.sync.bunk_request_processor.process_requests.DataAccessContext", return_value=mock_context),
            patch(
                "bunking.sync.bunk_request_processor.process_requests.RequestOrchestrator",
                return_value=mock_orchestrator,
            ),
            patch(
                "bunking.sync.bunk_request_processor.process_requests.load_from_database",
                new_callable=AsyncMock,
                return_value=rows,
            ),
        ):
            await process_bunk_requests(data_source="database", year=2026, session_cm_ids=[1000003])
        return loader

    @pytest.mark.asyncio
    async def test_failed_source_is_not_marked_processed(self):
        loader = await self._run(
            {"success": True, "statistics": {}, "failed_source_request_ids": ["orig_b"]},
        )

        marked = loader.mark_as_processed.call_args[0][0]
        assert sorted(marked) == ["orig_a", "orig_c"]

    @pytest.mark.asyncio
    async def test_clean_run_marks_every_source(self):
        loader = await self._run({"success": True, "statistics": {}, "failed_source_request_ids": []})

        marked = loader.mark_as_processed.call_args[0][0]
        assert sorted(marked) == ["orig_a", "orig_b", "orig_c"]

    @pytest.mark.asyncio
    async def test_result_without_the_key_still_marks_every_source(self):
        loader = await self._run({"success": True, "statistics": {}})

        marked = loader.mark_as_processed.call_args[0][0]
        assert sorted(marked) == ["orig_a", "orig_b", "orig_c"]

    @pytest.mark.asyncio
    async def test_a_run_whose_every_ai_call_failed_stops_without_marking_anything(self):
        """The model went away mid-run (or after the preflight): the run fails instead of reporting success."""
        from bunking.sync.bunk_request_processor.process_requests import AIModelUnavailableError

        loader = Mock()
        with pytest.raises(AIModelUnavailableError):
            await self._run(
                {
                    "success": True,
                    "statistics": {"ai_parse_requests": 2, "phase1_api_errors": 2},
                    "failed_source_request_ids": ["orig_a", "orig_b"],
                },
                loader=loader,
            )

        loader.mark_as_processed.assert_not_called()

    @pytest.mark.asyncio
    async def test_a_run_with_some_ai_calls_failed_still_marks_the_rest(self):
        loader = await self._run(
            {
                "success": True,
                "statistics": {"ai_parse_requests": 2, "phase1_api_errors": 1},
                "failed_source_request_ids": ["orig_b"],
            }
        )

        marked = loader.mark_as_processed.call_args[0][0]
        assert sorted(marked) == ["orig_a", "orig_c"]


class TestModelPreflight:
    """The configured AI model is checked before a run, so a retired model cannot use up answers."""

    @staticmethod
    async def _run(ai_provider, rows=None, needs_ai=True, api_key="test-key-12345678"):
        """Run with a stand-in orchestrator that, like the real one, calls before_ai_parse only
        when some answer needs AI, and records whether its pipeline ran."""
        from bunking.sync.bunk_request_processor.process_requests import (
            AIModelUnavailableError,
            process_bunk_requests,
        )

        loader = Mock()
        loader.mark_as_processed.return_value = 1
        if rows is None:
            rows = [{"requester_cm_id": 1000001, "_loader": loader, "_original_request_ids": {"bunk_with": "orig_a"}}]
        mock_context = Mock()
        mock_context.pb_client = Mock()
        mock_orchestrator = Mock()
        pipeline_ran = Mock()

        async def process(**kwargs):
            if needs_ai and kwargs.get("before_ai_parse"):
                await kwargs["before_ai_parse"]()
            pipeline_ran()
            return {"success": True, "statistics": {}}

        mock_orchestrator.process_requests = AsyncMock(side_effect=process)
        mock_orchestrator.pipeline_ran = pipeline_ran
        mock_orchestrator.close = AsyncMock()
        mock_orchestrator.ai_config = {"api_key": api_key, "provider": "openai", "model": "gpt-6-luna"}
        mock_orchestrator.ai_provider = ai_provider

        with (
            patch("bunking.sync.bunk_request_processor.process_requests.DataAccessContext", return_value=mock_context),
            patch(
                "bunking.sync.bunk_request_processor.process_requests.RequestOrchestrator",
                return_value=mock_orchestrator,
            ),
            patch(
                "bunking.sync.bunk_request_processor.process_requests.load_from_database",
                new_callable=AsyncMock,
                return_value=rows,
            ),
        ):
            try:
                result = await process_bunk_requests(data_source="database", year=2026, session_cm_ids=[1000003])
            except AIModelUnavailableError as e:
                return e, mock_orchestrator, loader
        return result, mock_orchestrator, loader

    @staticmethod
    def _openai_provider(check):
        from bunking.sync.bunk_request_processor.integration.openai_provider import OpenAIProvider

        provider = Mock(spec=OpenAIProvider)
        provider.check_model = AsyncMock(return_value=check)
        return provider

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("api_key", "said"),
        [("Zq7Xw2Kd9Rv4Tn6Bh3Mf", "set"), ("Zq7Xw2", "set"), ("", "not set"), (None, "not set")],
        ids=["a key", "a short key", "an empty key", "no key"],
    )
    async def test_the_log_says_whether_a_key_is_set_and_shows_no_part_of_it(self, caplog, api_key, said):
        from bunking.sync.bunk_request_processor.integration.ai_types import ModelCheck

        with caplog.at_level("DEBUG"):
            await self._run(self._openai_provider(ModelCheck(available=True)), api_key=api_key)

        [line] = [r.getMessage() for r in caplog.records if "AI config:" in r.getMessage()]
        key = api_key or ""
        parts = [key[i : i + 3] for i in range(len(key) - 2)]
        assert [part for part in parts if part in caplog.text] == []
        assert line.endswith(f"api_key={said}")

    @pytest.mark.asyncio
    async def test_unavailable_model_stops_the_run_before_any_answer_is_marked(self):
        from bunking.sync.bunk_request_processor.integration.ai_types import ModelCheck
        from bunking.sync.bunk_request_processor.process_requests import AIModelUnavailableError

        check = ModelCheck(available=False, message="AI model gpt-6-luna shut down on 2026-12-10")
        outcome, orchestrator, loader = await self._run(self._openai_provider(check))

        assert isinstance(outcome, AIModelUnavailableError)
        assert "gpt-6-luna" in str(outcome)
        orchestrator.pipeline_ran.assert_not_called()
        loader.mark_as_processed.assert_not_called()

    @pytest.mark.asyncio
    async def test_a_run_of_only_dropdown_answers_is_not_stopped_by_the_model_check(self):
        """Dropdown answers are mapped without AI, so a gone model or a refused key must not block them."""
        from bunking.sync.bunk_request_processor.integration.ai_types import ModelCheck

        provider = self._openai_provider(ModelCheck(available=False, message="AI model gpt-6-luna is gone"))

        outcome, orchestrator, loader = await self._run(provider, needs_ai=False)

        assert outcome["success"] is True
        provider.check_model.assert_not_awaited()
        orchestrator.pipeline_ran.assert_called_once()
        loader.mark_as_processed.assert_called_once()
        assert "warnings" not in outcome

    @pytest.mark.asyncio
    async def test_retiring_model_still_runs_and_reports_the_warning(self):
        from bunking.sync.bunk_request_processor.integration.ai_types import ModelCheck

        warning = "AI model gpt-6-luna shuts down on 2027-01-20"
        outcome, orchestrator, loader = await self._run(
            self._openai_provider(ModelCheck(available=True, warning=warning))
        )

        assert outcome["warnings"] == [warning]
        orchestrator.process_requests.assert_awaited_once()
        loader.mark_as_processed.assert_called_once()

    @pytest.mark.asyncio
    async def test_a_provider_without_a_model_to_check_is_not_checked(self):
        provider = Mock()
        provider.check_model = AsyncMock()

        outcome, orchestrator, _ = await self._run(provider)

        assert outcome["success"] is True
        orchestrator.process_requests.assert_awaited_once()
        provider.check_model.assert_not_awaited()

    @pytest.mark.asyncio
    async def test_the_shutdown_date_is_compared_with_the_utc_date_not_the_camp_day(self):
        """OpenAI's shutdown dates are UTC days; the camp day starts at 9am Pacific and runs a day late."""
        from datetime import UTC, date, datetime

        from bunking.sync.bunk_request_processor.integration.ai_types import ModelCheck

        provider = self._openai_provider(ModelCheck(available=True))
        clock = Mock()
        clock.now.return_value = datetime(2026, 12, 11, 2, 0, tzinfo=UTC)  # still Dec 10 in camp time
        with (
            patch("bunking.sync.bunk_request_processor.process_requests.datetime", clock, create=True),
            patch(
                "bunking.sync.bunk_request_processor.process_requests.get_camp_today",
                return_value=date(2026, 12, 10),
                create=True,
            ),
        ):
            await self._run(provider)

        clock.now.assert_called_once_with(UTC)
        provider.check_model.assert_awaited_once_with(date(2026, 12, 11))

    @pytest.mark.asyncio
    async def test_an_unavailable_model_with_no_message_still_names_the_model(self):
        from bunking.sync.bunk_request_processor.integration.ai_types import ModelCheck
        from bunking.sync.bunk_request_processor.process_requests import AIModelUnavailableError

        provider = self._openai_provider(ModelCheck(available=False))
        provider.model = "gpt-6-luna"

        outcome, _, _ = await self._run(provider)

        assert isinstance(outcome, AIModelUnavailableError)
        assert "gpt-6-luna" in str(outcome)

    @pytest.mark.asyncio
    async def test_a_run_with_nothing_to_process_does_not_call_openai(self):
        """CD's dry run against an empty PocketBase uses a placeholder key, so a model lookup would fail it."""
        from bunking.sync.bunk_request_processor.integration.ai_types import ModelCheck

        provider = self._openai_provider(ModelCheck(available=True))

        outcome, orchestrator, _ = await self._run(provider, rows=[])

        assert outcome["success"] is True
        provider.check_model.assert_not_awaited()
        orchestrator.process_requests.assert_not_awaited()


class TestTargetCheckWithoutNewAnswers:
    """Most nights bring no new answer. The check for friends who cancelled, moved or got in still has to run, or their
    requests stay as they were until the next upload."""

    @staticmethod
    async def _run(rows, **kwargs):
        """Run with no answers to read. Pilar's friend Tariq has cancelled. Returns the result and the statuses
        written to bunk_requests."""
        from bunking.sync.bunk_request_processor import process_requests as module

        attendee = Mock(person_id=1001, status_id=2, expand={"session": {"cm_id": 100, "session_type": "main"}})
        request = Mock(
            id="br1", requester_id=1001, requestee_id=1002, session_id=100, request_type="bunk_with",
            status="resolved", disposition_reason="exact_match", metadata=None,
        )  # fmt: skip
        records = {"attendees": [attendee], "bunk_requests": [request], "sync_runs": []}
        services = {
            name: Mock(**{"get_full_list.return_value": rows_, "get_list.return_value.items": rows_})
            for name, rows_ in records.items()
        }
        orchestrator = Mock(process_requests=AsyncMock(), close=AsyncMock())
        context = Mock()
        context.pb_client.collection.side_effect = services.__getitem__
        with (
            patch.object(module, "DataAccessContext", return_value=context),
            patch.object(module, "RequestOrchestrator", return_value=orchestrator),
            patch.object(module, "load_from_database", AsyncMock(return_value=rows)),
            patch.object(module, "check_ai_model", AsyncMock(side_effect=AssertionError("the AI was checked"))),
        ):
            result = await module.process_bunk_requests(
                data_source="database", year=2026, session_cm_ids=[100], **kwargs
            )
        orchestrator.process_requests.assert_not_awaited()
        return result, [c.args for c in services["bunk_requests"].update.call_args_list]

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        "rows",
        [
            pytest.param([{"_already_processed_count": 7, "_empty": True}], id="every answer already read"),
            pytest.param([], id="no answer belongs to a summer camper"),
        ],
    )
    async def test_the_check_runs_and_is_counted(self, rows):
        result, written = await self._run(rows)

        assert written == [("br1", {"status": "declined", "disposition_reason": "target_not_attending"})]
        assert result["success"] is True
        assert result["statistics"]["requests_created"] == 0
        assert result["statistics"]["target_declined_count"] == 1

    @pytest.mark.asyncio
    async def test_a_dry_run_writes_nothing(self):
        result, written = await self._run([], dry_run=True)

        assert written == []
        assert result["success"] is True

    @pytest.mark.asyncio
    async def test_a_failed_check_does_not_fail_the_run(self):
        with patch(
            "bunking.sync.bunk_request_processor.orchestrator.target_enrollment_reconcile.run_target_reconcile_phase",
            side_effect=RuntimeError("PB down"),
        ):
            result, written = await self._run([])

        assert written == []
        assert result["success"] is True
        assert result["statistics"]["target_declined_errors"] == 1


class TestRunTotals:
    """run_totals() turns an orchestrator result into the created/skipped/errors counts a run reports."""

    def test_existing_requests_count_as_skipped_alongside_ambiguous(self):
        from bunking.sync.bunk_request_processor.process_requests import run_totals

        totals = run_totals(
            {
                "success": True,
                "statistics": {"requests_created": 4, "phase2_ambiguous": 2, "requests_skipped_existing": 21},
            }
        )

        assert totals == {"created": 4, "updated": 0, "skipped": 23, "errors": 0}

    def test_failed_saves_count_as_errors_on_a_successful_run(self):
        from bunking.sync.bunk_request_processor.process_requests import run_totals

        totals = run_totals({"success": True, "statistics": {"requests_save_failed": 3}})

        assert totals["errors"] == 3

    def test_an_unsuccessful_run_still_reports_at_least_one_error(self):
        from bunking.sync.bunk_request_processor.process_requests import run_totals

        assert run_totals({"success": False, "statistics": {}})["errors"] == 1
        assert run_totals({"success": False, "statistics": {"requests_save_failed": 3}})["errors"] == 4

    def test_what_the_friend_check_changed_counts_as_updated(self):
        """Manage > Sync shows these counts, and said nothing when the nightly check moved requests."""
        from bunking.sync.bunk_request_processor.process_requests import run_totals

        totals = run_totals(
            {
                "success": True,
                "statistics": {"target_declined_count": 4, "target_reopened_count": 2, "target_updated_count": 1},
            }
        )

        assert totals == {"created": 0, "updated": 7, "skipped": 0, "errors": 0}

    def test_a_clean_run_reports_zero_errors(self):
        from bunking.sync.bunk_request_processor.process_requests import run_totals

        assert run_totals({"success": True, "statistics": {}})["errors"] == 0


class TestLoadFromDatabase:
    """Tests for load_from_database() async function"""

    @pytest.mark.asyncio
    async def test_load_from_database_returns_empty_when_no_requests(self):
        """Should return empty list when no requests need processing"""
        from bunking.sync.bunk_request_processor.process_requests import (
            load_from_database,
        )

        mock_pb = Mock()
        mock_loader = Mock()
        mock_loader.load_persons_cache = Mock()
        mock_loader.count_already_processed = Mock(return_value=0)
        mock_loader.fetch_requests_needing_processing = Mock(return_value=[])

        with patch(
            "bunking.sync.bunk_request_processor.integration.original_requests_loader.OriginalRequestsLoader",
            return_value=mock_loader,
        ):
            result = await load_from_database(pb=mock_pb, year=2025, session_cm_ids=[1234567], limit=None)

        assert result == []
        mock_loader.load_persons_cache.assert_called_once()
        mock_loader.fetch_requests_needing_processing.assert_called_once()
