"""process_requests() runs its before_ai_parse hook only when some answer goes to the AI.

Dropdown answers (socialize_with) are mapped without AI, so a run of only those must not be
stopped by a check of the AI model. The hook runs after the answers are split and before any
AI call, so a failing check still stops the run before anything is parsed or saved.
"""

from collections import defaultdict
from typing import Any
from unittest.mock import AsyncMock, Mock, patch

import pytest

from bunking.sync.bunk_request_processor.core.models import ParseRequest, ParseResult
from bunking.sync.bunk_request_processor.orchestrator.orchestrator import RequestOrchestrator


@pytest.fixture
def orchestrator() -> Any:
    with patch.object(RequestOrchestrator, "__init__", lambda self: None):
        orch = RequestOrchestrator()
    orch._stats = defaultdict(int)
    return orch


def _parse_request() -> ParseRequest:
    return ParseRequest(
        request_text="bunk with Emma Johnson",
        field_name="bunk_request_form",
        requester_name="Liam Garcia",
        requester_cm_id=1000001,
        requester_grade="5",
        session_cm_id=1000003,
        session_name="Session 2",
        year=2026,
        row_data={},
    )


def _dropdown_result() -> ParseResult:
    return ParseResult(
        parsed_requests=[],
        is_valid=True,
        metadata={"pre_parsed": True, "source": "dropdown_field", "ai_parsed": False},
    )


ROWS: list[dict[str, Any]] = [{"requester_cm_id": 1000001, "_original_request_ids": {"socialize_with": "orig_a"}}]


async def _run(
    orchestrator: Any,
    prepared: tuple[list[Any], list[Any]],
    hook: Any,
    pipeline: Any,
    clear: Any = None,
) -> dict[str, Any]:
    with (
        patch.object(orchestrator, "_detect_staff_names"),
        patch.object(orchestrator, "_prepare_parse_requests", AsyncMock(return_value=prepared)),
        patch.object(orchestrator, "_execute_pipeline", pipeline),
        patch.object(orchestrator, "_clear_existing_requests", clear or AsyncMock()),
    ):
        result: dict[str, Any] = await orchestrator.process_requests(
            ROWS, clear_existing=clear is not None, before_ai_parse=hook
        )
    return result


class TestBeforeAiParse:
    @pytest.mark.asyncio
    async def test_a_run_of_only_dropdown_answers_does_not_run_the_hook(self, orchestrator: Any) -> None:
        hook = AsyncMock()
        pipeline = AsyncMock(return_value={"success": True, "statistics": {}})

        result = await _run(orchestrator, ([], [_dropdown_result()]), hook, pipeline)

        hook.assert_not_awaited()
        pipeline.assert_awaited_once()
        assert result["success"] is True

    @pytest.mark.asyncio
    async def test_the_hook_runs_once_before_the_pipeline_when_an_answer_needs_ai(self, orchestrator: Any) -> None:
        calls: list[str] = []
        hook = AsyncMock(side_effect=lambda: calls.append("hook"))

        async def pipeline(**_kwargs: Any) -> dict[str, Any]:
            calls.append("pipeline")
            return {"success": True, "statistics": {}}

        await _run(orchestrator, ([_parse_request()], [_dropdown_result()]), hook, pipeline)

        assert calls == ["hook", "pipeline"]

    @pytest.mark.asyncio
    async def test_a_failing_hook_stops_the_run_before_the_pipeline(self, orchestrator: Any) -> None:
        hook = AsyncMock(side_effect=RuntimeError("model gone"))
        pipeline = Mock()

        with pytest.raises(RuntimeError, match="model gone"):
            await _run(orchestrator, ([_parse_request()], []), hook, pipeline)

        pipeline.assert_not_called()

    @pytest.mark.asyncio
    async def test_no_hook_still_runs_the_pipeline(self, orchestrator: Any) -> None:
        pipeline = AsyncMock(return_value={"success": True, "statistics": {}})

        await _run(orchestrator, ([_parse_request()], []), None, pipeline)

        pipeline.assert_awaited_once()


class TestClearingWaitsForTheNewRequests:
    """The old requests go right before the new ones are saved. A refused model, or an AI that is down, must not
    leave them deleted."""

    @pytest.mark.asyncio
    async def test_a_failing_hook_clears_nothing(self, orchestrator: Any) -> None:
        hook = AsyncMock(side_effect=RuntimeError("model gone"))
        clear = AsyncMock()

        with pytest.raises(RuntimeError):
            await _run(orchestrator, ([_parse_request()], []), hook, Mock(), clear=clear)

        clear.assert_not_awaited()

    @pytest.mark.asyncio
    async def test_the_pipeline_is_handed_the_clearing_and_nothing_goes_before_it(self, orchestrator: Any) -> None:
        calls: list[str] = []
        hook = AsyncMock(side_effect=lambda: calls.append("hook"))
        clear = AsyncMock(side_effect=lambda _rows: calls.append("clear"))

        async def pipeline(*, before_save: Any, **_kwargs: Any) -> dict[str, Any]:
            calls.append("pipeline")
            await before_save()
            return {"success": True, "statistics": {}}

        await _run(orchestrator, ([_parse_request()], []), hook, pipeline, clear=clear)

        assert calls == ["hook", "pipeline", "clear"]

    @pytest.mark.asyncio
    async def test_a_dropdown_only_run_still_clears(self, orchestrator: Any) -> None:
        clear = AsyncMock()

        async def pipeline(*, before_save: Any, **_kwargs: Any) -> dict[str, Any]:
            await before_save()
            return {"success": True, "statistics": {}}

        await _run(orchestrator, ([], [_dropdown_result()]), AsyncMock(), pipeline, clear=clear)

        clear.assert_awaited_once_with(ROWS)
