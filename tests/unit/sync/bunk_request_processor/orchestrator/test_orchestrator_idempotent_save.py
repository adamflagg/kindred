"""The orchestrator save path is idempotent and reports what it could not save.

PROC-REQ-SILENT-400: the nightly process_requests run re-sent requests that were already in
bunk_requests, the unique index refused each one with a 400, and the run still reported
errors 0 and marked the source answer processed. Now:

- a request that already exists is skipped and counted as skipped;
- any other failed save is counted as an error;
- the source answer behind a failed save is reported back so it is NOT marked processed
  and is retried on the next run.
"""

from collections import defaultdict
from typing import Any
from unittest.mock import AsyncMock, Mock, patch

import pytest

from bunking.sync.bunk_request_processor.core.models import (
    BunkRequest,
    ParseRequest,
    ParseResult,
    RequestStatus,
    RequestType,
)
from bunking.sync.bunk_request_processor.data.repositories.request_repository import CreateOutcome
from bunking.sync.bunk_request_processor.orchestrator.orchestrator import RequestOrchestrator


def _request(requester: int, requested: int | None = 1000099, source_field: str = "bunk_request_form") -> BunkRequest:
    return BunkRequest(
        requester_cm_id=requester,
        requested_cm_id=requested,
        request_type=RequestType.BUNK_WITH,
        session_cm_id=1000003,
        is_first_requested=False,
        confidence_score=0.9,
        source_field=source_field,
        csv_position=0,
        year=2026,
        status=RequestStatus.RESOLVED,
        metadata={},
    )


@pytest.fixture
def orchestrator() -> Any:
    with patch.object(RequestOrchestrator, "__init__", lambda self: None):
        orch = RequestOrchestrator()
    orch._stats = defaultdict(int)
    orch.request_repository = Mock()
    orch.source_link_repository = Mock()
    orch._source_request_ids = {
        (1000001, "bunk_request_form"): "orig_a",
        (1000002, "bunk_request_form"): "orig_b",
        (1000003, "bunk_request_form"): "orig_c",
    }
    orch._failed_source_request_ids = set()
    return orch


class TestSaveOutcomes:
    def test_existing_request_is_skipped_and_counted(self, orchestrator: Any) -> None:
        orchestrator.request_repository.create.return_value = CreateOutcome.EXISTS

        saved = orchestrator._save_bunk_requests([_request(1000001)])

        assert saved == []
        assert orchestrator._stats["requests_skipped_existing"] == 1
        assert orchestrator._stats["requests_save_failed"] == 0
        orchestrator.source_link_repository.add_source_link.assert_not_called()

    def test_existing_request_does_not_hold_its_source_back(self, orchestrator: Any) -> None:
        """The request is in place, so the answer behind it is done and may be marked processed."""
        orchestrator.request_repository.create.return_value = CreateOutcome.EXISTS

        orchestrator._save_bunk_requests([_request(1000001)])

        assert orchestrator._failed_source_request_ids == set()

    def test_failed_save_is_counted_as_an_error(self, orchestrator: Any) -> None:
        orchestrator.request_repository.create.return_value = CreateOutcome.FAILED

        saved = orchestrator._save_bunk_requests([_request(1000001)])

        assert saved == []
        assert orchestrator._stats["requests_save_failed"] == 1
        assert orchestrator._stats["requests_skipped_existing"] == 0

    def test_failed_save_reports_its_source_for_retry(self, orchestrator: Any) -> None:
        orchestrator.request_repository.create.return_value = CreateOutcome.FAILED

        orchestrator._save_bunk_requests([_request(1000001)])

        assert orchestrator._failed_source_request_ids == {"orig_a"}

    def test_raised_exception_counts_as_failed_save(self, orchestrator: Any) -> None:
        orchestrator.request_repository.create.side_effect = RuntimeError("boom")

        saved = orchestrator._save_bunk_requests([_request(1000002)])

        assert saved == []
        assert orchestrator._stats["requests_save_failed"] == 1
        assert orchestrator._failed_source_request_ids == {"orig_b"}

    def test_failed_save_without_a_known_source_still_counts(self, orchestrator: Any) -> None:
        """A request with no source row behind it (e.g. staff-made) is counted, nothing to hold back."""
        orchestrator.request_repository.create.return_value = CreateOutcome.FAILED

        orchestrator._save_bunk_requests([_request(1000777)])

        assert orchestrator._stats["requests_save_failed"] == 1
        assert orchestrator._failed_source_request_ids == set()

    def test_mixed_batch_keeps_each_outcome_separate(self, orchestrator: Any) -> None:
        outcomes = iter([CreateOutcome.CREATED, CreateOutcome.EXISTS, CreateOutcome.FAILED])
        orchestrator.request_repository.create.side_effect = lambda _req: next(outcomes)
        requests = [_request(1000001), _request(1000002), _request(1000003)]

        saved = orchestrator._save_bunk_requests(requests)

        assert saved == [requests[0]]
        assert orchestrator._stats["requests_skipped_existing"] == 1
        assert orchestrator._stats["requests_save_failed"] == 1
        assert orchestrator._failed_source_request_ids == {"orig_c"}

    def test_a_source_with_one_failure_and_one_success_is_still_held_back(self, orchestrator: Any) -> None:
        """One answer can yield several requests; a single failed one means the answer must be retried."""
        outcomes = iter([CreateOutcome.CREATED, CreateOutcome.FAILED])
        orchestrator.request_repository.create.side_effect = lambda _req: next(outcomes)

        orchestrator._save_bunk_requests([_request(1000001, requested=1000010), _request(1000001, requested=1000011)])

        assert orchestrator._failed_source_request_ids == {"orig_a"}


class TestProcessRequestsReportsFailedSources:
    """process_requests() indexes the source rows it was given and returns the failed ones."""

    @pytest.mark.asyncio
    async def test_failed_sources_are_returned_to_the_caller(self, orchestrator: Any) -> None:
        orchestrator._source_request_ids = {}
        orchestrator.request_repository.create.return_value = CreateOutcome.FAILED
        raw_rows: list[dict[str, Any]] = [
            {
                "requester_cm_id": 1000001,
                "_original_request_ids": {"bunk_request_form": "orig_a", "bunking_notes": "orig_x"},
            },
            {"requester_cm_id": 1000002, "_original_request_ids": {"bunk_request_form": "orig_b"}},
        ]

        async def run_pipeline(**_kwargs: Any) -> dict[str, Any]:
            orchestrator._save_bunk_requests([_request(1000001)])
            return {"success": True, "statistics": dict(orchestrator._stats)}

        with (
            patch.object(orchestrator, "_detect_staff_names"),
            patch.object(orchestrator, "_prepare_parse_requests", AsyncMock(return_value=([], []))),
            patch.object(orchestrator, "_execute_pipeline", side_effect=run_pipeline),
        ):
            result = await orchestrator.process_requests(raw_rows, clear_existing=False)

        assert result["failed_source_request_ids"] == ["orig_a"]

    @pytest.mark.asyncio
    async def test_a_clean_run_reports_no_failed_sources(self, orchestrator: Any) -> None:
        orchestrator.request_repository.create.return_value = CreateOutcome.CREATED
        raw_rows: list[dict[str, Any]] = [
            {"requester_cm_id": 1000001, "_original_request_ids": {"bunk_request_form": "orig_a"}},
        ]

        async def run_pipeline(**_kwargs: Any) -> dict[str, Any]:
            orchestrator._save_bunk_requests([_request(1000001)])
            return {"success": True, "statistics": dict(orchestrator._stats)}

        with (
            patch.object(orchestrator, "_detect_staff_names"),
            patch.object(orchestrator, "_prepare_parse_requests", AsyncMock(return_value=([], []))),
            patch.object(orchestrator, "_execute_pipeline", side_effect=run_pipeline),
        ):
            result = await orchestrator.process_requests(raw_rows, clear_existing=False)

        assert result["failed_source_request_ids"] == []


def _parse_request(requester: int) -> ParseRequest:
    return ParseRequest(
        request_text="bunk with Emma Johnson",
        field_name="bunk_request_form",
        requester_name="Liam Garcia",
        requester_cm_id=requester,
        requester_grade="5",
        session_cm_id=1000003,
        session_name="Session 2",
        year=2026,
        row_data={},
    )


class TestPhase1ApiFailuresHoldBackTheirSource:
    """An answer whose AI call failed was never read, so it stays unprocessed and is retried next run.

    A model that answered with nothing usable did read it: that answer is processed as usual, or a
    deterministic empty answer would be re-sent on every run.
    """

    @staticmethod
    async def _run_phase1(orchestrator: Any, results: list[ParseResult]) -> None:
        orchestrator.phase1_service = Mock()
        orchestrator.phase1_service.batch_parse = AsyncMock(return_value=results)
        orchestrator.phase1_service.get_stats.return_value = {
            "failed_parses": sum(not r.is_valid for r in results),
            "successful_parses": sum(r.is_valid for r in results),
            "first_failure_reason": None,
        }
        orchestrator.trace_collector = Mock(enabled=False)
        await orchestrator._execute_pipeline(
            parse_requests=[r.parse_request for r in results], pre_parsed_results=[], stop_at_phase="phase1"
        )

    @pytest.mark.asyncio
    async def test_an_api_error_holds_its_answer_back_and_a_good_parse_does_not(self, orchestrator: Any) -> None:
        api_error = ParseResult(
            is_valid=False,
            parse_request=_parse_request(1000001),
            metadata={"failure_reason": "AI parse failed (NotFoundError): gone", "error_type": "NotFoundError"},
        )
        parsed = ParseResult(is_valid=True, parse_request=_parse_request(1000002))

        await self._run_phase1(orchestrator, [api_error, parsed])

        assert orchestrator._failed_source_request_ids == {"orig_a"}
        assert orchestrator._stats["phase1_api_errors"] == 1

    @pytest.mark.asyncio
    async def test_a_model_that_answered_with_nothing_does_not_hold_its_answer_back(self, orchestrator: Any) -> None:
        empty = ParseResult(
            is_valid=False,
            parse_request=_parse_request(1000003),
            metadata={"failure_reason": "AI returned no valid parsed requests"},
        )

        await self._run_phase1(orchestrator, [empty])

        assert orchestrator._failed_source_request_ids == set()
        assert orchestrator._stats["phase1_api_errors"] == 0
