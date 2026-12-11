"""A temporary error on one Phase 3 name retries that name, not the names already answered.

Phase 3 calls the model once per name, one after another, inside a batch of up to 50. Since
`disambiguate()` re-raises temporary errors (#2931 item 4), a 429 on the fifth name used to
restart the batch from the first: every name already answered was asked again, at medium
reasoning, on every retry. If the retries ran out, the whole batch came back empty, so one
rate-limited name cost every other name in its batch its answer.
"""

from unittest.mock import AsyncMock, Mock, patch

import pytest

from bunking.sync.bunk_request_processor.core.models import ParsedRequest, RequestType
from bunking.sync.bunk_request_processor.integration.ai_service import AIRequestContext
from bunking.sync.bunk_request_processor.integration.ai_types import ParsedResponse
from bunking.sync.bunk_request_processor.integration.batch_processor import BatchProcessor


def _parsed(target: str) -> ParsedRequest:
    return ParsedRequest(
        raw_text=f"bunk with {target}",
        request_type=RequestType.BUNK_WITH,
        target_name=target,
        age_preference=None,
        source_field="bunk_request_form",
        confidence=0.5,
        csv_position=1,
        metadata={},
    )


def _context(cm_id: int) -> AIRequestContext:
    return AIRequestContext(requester_name="Emma Johnson", requester_cm_id=cm_id, session_cm_id=1000002, year=2026)


NAMES = ["Liam Garcia", "Olivia Chen", "Riley Sam"]


def _one_batch(processor: BatchProcessor) -> None:
    processor._create_batches = lambda items: [items]  # type: ignore[method-assign]


def _requests() -> list[tuple[ParsedRequest, AIRequestContext]]:
    return [(_parsed(n), _context(1000001 + i)) for i, n in enumerate(NAMES)]


class TestATemporaryErrorMidBatch:
    @pytest.mark.asyncio
    async def test_names_already_answered_are_not_asked_again(self):
        provider = Mock()
        failed_once: set[str] = set()

        async def disambiguate(parsed: ParsedRequest, context: AIRequestContext) -> ParsedResponse:
            if parsed.target_name == "Olivia Chen" and "Olivia Chen" not in failed_once:
                failed_once.add("Olivia Chen")
                raise Exception("Error code: 429 - rate_limit_exceeded")
            return ParsedResponse(requests=[parsed], confidence=0.9, metadata={"phase": 3})

        provider.disambiguate = AsyncMock(side_effect=disambiguate)
        processor = BatchProcessor(provider)
        _one_batch(processor)

        with patch("asyncio.sleep", AsyncMock()):
            results = await processor.batch_disambiguate(_requests())

        asked = [call.args[0].target_name for call in provider.disambiguate.call_args_list]
        assert asked == ["Liam Garcia", "Olivia Chen", "Olivia Chen", "Riley Sam"]
        assert [r.requests[0].target_name for r in results] == NAMES

    @pytest.mark.asyncio
    async def test_when_retries_run_out_the_answered_names_keep_their_answers(self):
        provider = Mock()

        async def disambiguate(parsed: ParsedRequest, context: AIRequestContext) -> ParsedResponse:
            if parsed.target_name == "Olivia Chen":
                raise Exception("Error code: 429 - rate_limit_exceeded")
            return ParsedResponse(requests=[parsed], confidence=0.9, metadata={"phase": 3})

        provider.disambiguate = AsyncMock(side_effect=disambiguate)
        processor = BatchProcessor(provider)
        _one_batch(processor)

        with patch("asyncio.sleep", AsyncMock()):
            results = await processor.batch_disambiguate(_requests())

        assert len(results) == 3
        assert results[0] is not None
        assert results[0].requests[0].target_name == "Liam Garcia"
        # The name that never got an answer, and the one after it that was never asked, stay empty
        assert results[1:] == [None, None]
