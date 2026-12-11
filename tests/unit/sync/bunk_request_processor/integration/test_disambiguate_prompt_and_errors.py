"""OpenAIProvider.disambiguate(): what the Phase 3 prompt carries, and how its errors surface.

The Phase 3 service builds context the model never used to see: the requester's session, the
other names asked for in the same answer, and which candidates bunked with the requester last
year (#2931 item 1). These tests read the rendered prompt itself, because a value that stops at
the context dict is exactly the defect being fixed.

A temporary API error must reach the batch processor so it retries, as Phase 1's do (item 4).
"""

from unittest.mock import AsyncMock, MagicMock, patch

import httpx2 as httpx
import pytest
from openai import APITimeoutError, RateLimitError

from bunking.sync.bunk_request_processor.core.models import ParsedRequest, RequestType
from bunking.sync.bunk_request_processor.integration.ai_schemas import AIDisambiguationResponse
from bunking.sync.bunk_request_processor.integration.ai_service import AIRequestContext
from bunking.sync.bunk_request_processor.integration.openai_provider import OpenAIProvider


def _provider() -> OpenAIProvider:
    client = MagicMock()
    with patch("openai.AsyncOpenAI", return_value=client):
        provider = OpenAIProvider(api_key="test-key", model="gpt-6-luna")
    provider.client = client
    return provider


def _parsed(target: str = "Liam") -> ParsedRequest:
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


def _context(**extra: object) -> AIRequestContext:
    additional: dict[str, object] = {
        "candidates": [
            {"name": "Liam Garcia", "person_id": 2001, "school": "Oak Valley Middle", "prior_bunkmate": True},
            {"name": "Liam Chen", "person_id": 2002, "school": "Riverside Elementary"},
        ],
        "session_name": "Session 2",
        "field_context": "Olivia Chen, Riley Sam",
    }
    additional.update(extra)
    return AIRequestContext(
        requester_name="Emma Johnson",
        requester_cm_id=1000001,
        session_cm_id=1000002,
        year=2026,
        additional_context=additional,
    )


async def _rendered_prompt(context: AIRequestContext) -> str:
    provider = _provider()
    call = AsyncMock(return_value=(AIDisambiguationResponse(no_match=True, no_match_reason="none"), None))
    with patch.object(provider, "_call_with_structured_output", call):
        await provider.disambiguate(_parsed(), context)
    prompt: str = call.call_args.kwargs["prompt"]
    return prompt


class TestThePromptCarriesTheContextPhase3Builds:
    @pytest.mark.asyncio
    async def test_the_requesters_session_is_in_the_prompt(self):
        assert "Session 2" in await _rendered_prompt(_context())

    @pytest.mark.asyncio
    async def test_the_other_names_from_the_same_answer_are_in_the_prompt(self):
        prompt = await _rendered_prompt(_context())
        assert "Olivia Chen" in prompt
        assert "Riley Sam" in prompt

    @pytest.mark.asyncio
    async def test_a_candidate_who_bunked_with_the_requester_last_year_is_marked(self):
        prompt = await _rendered_prompt(_context())
        garcia = next(line for line in prompt.splitlines() if "(ID: 2001)" in line)
        chen = next(line for line in prompt.splitlines() if "(ID: 2002)" in line)
        assert "bunked with the requester last year" in garcia.lower()
        assert "bunked with the requester last year" not in chen.lower()

    @pytest.mark.asyncio
    async def test_a_single_name_answer_renders_without_other_names(self):
        prompt = await _rendered_prompt(_context(field_context=None))
        assert "{field_context}" not in prompt
        assert "None" not in prompt


def _timeout() -> APITimeoutError:
    return APITimeoutError(request=httpx.Request("POST", "https://api.openai.com/v1/responses"))


def _rate_limit() -> RateLimitError:
    request = httpx.Request("POST", "https://api.openai.com/v1/responses")
    return RateLimitError("rate limited", response=httpx.Response(429, request=request), body=None)


class TestTemporaryErrorsReachTheRetryLoop:
    @pytest.mark.asyncio
    @pytest.mark.parametrize("error", [_timeout, _rate_limit], ids=["timeout", "rate_limit"])
    async def test_a_temporary_error_is_raised_for_the_batch_processor_to_retry(self, error):
        provider = _provider()
        with patch.object(provider, "_call_with_structured_output", AsyncMock(side_effect=error())):
            with pytest.raises(type(error())):
                await provider.disambiguate(_parsed(), _context())

    @pytest.mark.asyncio
    async def test_a_lasting_error_still_returns_an_error_response(self):
        provider = _provider()
        with patch.object(provider, "_call_with_structured_output", AsyncMock(side_effect=ValueError("bad schema"))):
            result = await provider.disambiguate(_parsed(), _context())
        assert result.metadata["error"] == "bad schema"


class TestTheDisambiguationSchemaHasNoUnreadFields:
    def test_only_the_ranked_picks_and_the_no_match_answer_remain(self):
        # The top-level confidence and reasoning were never read; the picks carry their own.
        assert set(AIDisambiguationResponse.model_fields) == {"ranked_selections", "no_match", "no_match_reason"}
