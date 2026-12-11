"""The parse prompts ask only for what the response schema can hold (#2931 items 5 and 6).

- The schema (AIBaseRequestItem, extra="forbid") has no confidence field, so a prompt that asks
  for one asks for something the model can never return. Parse confidence is a heuristic.
- A reference with no named person ("not with her friends from last year") is dropped: the
  unnamed-group fallback was never built. No prompt teaches the model to emit target_name
  "unclear", and the pipeline does not accept "unclear" as a target.
"""

import re
from collections.abc import Generator
from unittest.mock import Mock

import pytest

from bunking.sync.bunk_request_processor.core.models import ParsedRequest, ParseRequest, ParseResult, RequestType
from bunking.sync.bunk_request_processor.orchestrator.orchestrator import RequestOrchestrator
from bunking.sync.bunk_request_processor.prompts.loader import clear_cache, load_prompt

PARSE_PROMPTS = (
    "parse_request",
    "parse_bunk_with",
    "parse_not_bunk_with",
    "parse_bunking_notes",
    "parse_internal_notes",
)


@pytest.fixture(autouse=True)
def _fresh_prompts() -> Generator[None]:
    clear_cache()
    yield
    clear_cache()


@pytest.mark.parametrize("name", PARSE_PROMPTS)
def test_no_parse_prompt_asks_for_a_confidence(name: str) -> None:
    assert not re.search(r"\bconfidence\b", load_prompt(name), re.IGNORECASE)


@pytest.mark.parametrize("name", PARSE_PROMPTS)
def test_no_parse_prompt_teaches_an_unclear_target(name: str) -> None:
    assert "target_name: unclear" not in load_prompt(name)


def test_a_target_named_unclear_is_dropped_before_resolution() -> None:
    orchestrator = Mock(spec=RequestOrchestrator)
    orchestrator._stats = {"hallucination_rejected": 0, "unit_name_rejected": 0}
    result = ParseResult(
        parsed_requests=[
            ParsedRequest(
                raw_text="not with Ava Mitchell's friends from last year",
                request_type=RequestType.NOT_BUNK_WITH,
                target_name="unclear",
                age_preference=None,
                source_field="internal_notes",
                confidence=0.5,
                csv_position=1,
                metadata={},
            )
        ],
        is_valid=True,
        parse_request=ParseRequest(
            request_text="not with Ava Mitchell's friends from last year",
            field_name="internal_notes",
            requester_name="Emma Johnson",
            requester_cm_id=1000001,
            requester_grade="5",
            session_cm_id=1000002,
            session_name="Session 2",
            year=2026,
            row_data={},
        ),
    )

    RequestOrchestrator._validate_target_names_in_source(orchestrator, [result])

    assert result.parsed_requests == []
