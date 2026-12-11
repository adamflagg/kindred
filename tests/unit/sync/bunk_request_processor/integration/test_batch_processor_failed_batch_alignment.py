"""A failed batch keeps every later result lined up with its own request.

Batches are sized by estimated tokens, so they are not equal. A failed batch used to be padded
with an estimate of its size (the average batch, or the total divided by the batch count), so a
failed first batch of three followed by a batch of one shifted the survivor onto the wrong
request. In Phase 3 that hands one camper's pick to another camper's name. Phase 3 batches
become able to fail once temporary errors are retried (#2931 item 4), so the padding must be
the batch's real size.
"""

from unittest.mock import AsyncMock, Mock

import pytest

from bunking.sync.bunk_request_processor.core.models import ParsedRequest, ParseRequest, RequestType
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


def _uneven(processor: BatchProcessor) -> None:
    """Three items in the first batch, one in the second."""
    processor._create_batches = lambda items: [items[:3], items[3:]]  # type: ignore[method-assign]


class TestAFailedDisambiguationBatch:
    @pytest.mark.asyncio
    async def test_the_survivor_stays_on_its_own_request(self):
        provider = Mock()

        async def disambiguate(parsed: ParsedRequest, context: AIRequestContext) -> ParsedResponse:
            if parsed.target_name != "Riley Sam":
                raise ValueError("lasting failure")  # fails the whole first batch
            return ParsedResponse(requests=[parsed], confidence=0.9, metadata={"phase": 3})

        provider.disambiguate = AsyncMock(side_effect=disambiguate)
        processor = BatchProcessor(provider)
        _uneven(processor)
        names = ["Liam Garcia", "Olivia Chen", "Samuel Johnson", "Riley Sam"]

        results = await processor.batch_disambiguate([(_parsed(n), _context(1000001 + i)) for i, n in enumerate(names)])

        assert len(results) == 4
        assert results[:3] == [None, None, None]
        assert results[3] is not None
        assert results[3].requests[0].target_name == "Riley Sam"


class TestAFailedParseBatch:
    @pytest.mark.asyncio
    async def test_the_survivor_stays_on_its_own_request(self):
        provider = Mock()

        async def batch_parse(items: list[tuple[str, AIRequestContext]]) -> list[ParsedResponse]:
            if len(items) == 3:
                raise ValueError("lasting failure")
            return [ParsedResponse(requests=[_parsed("Olivia Chen")], confidence=0.9, metadata={})]

        provider.batch_parse_requests = AsyncMock(side_effect=batch_parse)
        processor = BatchProcessor(provider)
        _uneven(processor)
        requests = [
            ParseRequest(
                request_text=f"answer {i}",
                field_name="bunk_request_form",
                requester_name="Emma Johnson",
                requester_cm_id=1000001 + i,
                requester_grade="5",
                session_cm_id=1000002,
                session_name="Session 2",
                year=2026,
                row_data={},
            )
            for i in range(4)
        ]

        results = await processor.batch_parse_requests(requests, [_context(r.requester_cm_id) for r in requests])

        assert [r.parse_request.requester_cm_id if r.parse_request else None for r in results] == [
            1000001,
            1000002,
            1000003,
            1000004,
        ]
        assert [r.is_valid for r in results] == [False, False, False, True]
