"""Phase 3: the model and the re-ranker see one list, and what the model said is kept.

#2931 rulings:
- Item 2: the list the model is shown is Phase 2's list cut to 10, and it is the same list the
  re-ranker checks the model's pick against. No second candidate search happens in Phase 3.
- Item 1: the requester's prior-year bunkmates reach the model as a mark on those candidates.
- Item 3: the model's reasoning is kept under one key, ``ai_p3_reasoning``, and each result
  that Phase 3 actually sent to the model says so (``phase3_sent``), per name, not per answer.
"""

from typing import Any
from unittest.mock import AsyncMock, Mock, patch

import pytest

from bunking.sync.bunk_request_processor.core.models import (
    ParsedRequest,
    ParseRequest,
    ParseResult,
    Person,
    RequestType,
)
from bunking.sync.bunk_request_processor.integration.ai_types import ParsedResponse
from bunking.sync.bunk_request_processor.resolution.interfaces import ResolutionResult
from bunking.sync.bunk_request_processor.services.context_builder import ContextBuilder
from bunking.sync.bunk_request_processor.services.phase3_disambiguation_service import (
    Phase3DisambiguationService,
)

REQUESTER = 1000001


def _person(cm_id: int, first: str, last: str) -> Person:
    return Person(cm_id=cm_id, first_name=first, last_name=last, grade=5)


def _parsed(target: str) -> ParsedRequest:
    return ParsedRequest(
        raw_text="bunk with Liam and Olivia Chen",
        request_type=RequestType.BUNK_WITH,
        target_name=target,
        age_preference=None,
        source_field="bunk_request_form",
        confidence=0.9,
        csv_position=1,
        metadata={},
    )


def _parse_result(*targets: str) -> ParseResult:
    return ParseResult(
        parsed_requests=[_parsed(t) for t in targets],
        is_valid=True,
        parse_request=ParseRequest(
            request_text="bunk with Liam and Olivia Chen",
            field_name="bunk_request_form",
            requester_name="Emma Johnson",
            requester_cm_id=REQUESTER,
            requester_grade="5",
            session_cm_id=1000002,
            session_name="Session 2",
            year=2026,
            row_data={},
        ),
    )


# Twelve Liams, so the cut to ten is visible.
LIAMS = [_person(2000 + i, "Liam", f"Garcia{i}") for i in range(12)]
OLIVIA = _person(3001, "Olivia", "Chen")


def _ambiguous(reason: str = "multiple_matches") -> ResolutionResult:
    return ResolutionResult(
        person=None,
        confidence=0.4,
        method="disambiguation_candidates",
        candidates=list(LIAMS),
        metadata={"ambiguity_reason": reason},
    )


def _resolved() -> ResolutionResult:
    return ResolutionResult(person=OLIVIA, confidence=0.95, method="exact_match", candidates=[], metadata={})


def _ai_answer(metadata: dict[str, Any]) -> ParsedResponse:
    """What OpenAIProvider.disambiguate() returns: the parsed request carrying the model's answer."""
    request = _parsed("Liam")
    request.metadata = metadata
    return ParsedResponse(requests=[request], confidence=0.8, metadata={"phase": 3})


def _service(
    answer: ParsedResponse, prior_bunkmates: list[int] | None = None
) -> tuple[Phase3DisambiguationService, Mock]:
    attendees = Mock()
    # A session full of other people a fresh name search could have returned.
    attendees.get_session_attendees.return_value = [{"person_cm_id": 9000 + i} for i in range(20)]
    attendees.find_prior_year_bunkmates.return_value = {"cm_ids": prior_bunkmates or []}
    persons = Mock()
    persons.find_by_cm_ids.return_value = []
    builder = ContextBuilder(person_repository=persons, attendee_repository=attendees)
    batch = Mock()
    batch.batch_disambiguate = AsyncMock(return_value=[answer])
    return Phase3DisambiguationService(ai_provider=Mock(), context_builder=builder, batch_processor=batch), batch


def _sent_context(batch: Mock) -> dict[str, Any]:
    requests = batch.batch_disambiguate.call_args.kwargs["disambiguation_requests"]
    assert len(requests) == 1
    context: dict[str, Any] = requests[0][1].additional_context
    return context


def _meta(rr: ResolutionResult) -> dict[str, Any]:
    return rr.metadata or {}


PICK_THIRD = {"ranked_selections": [{"person_id": 2003, "confidence": 0.9, "reasoning": "Same school as Emma"}]}


class TestTheModelAndTheRerankerSeeOneList:
    @pytest.mark.asyncio
    @pytest.mark.parametrize("reason", ["multiple_matches", "first_name_only_distant_match", "unclear"])
    async def test_the_model_is_shown_phase_twos_list_cut_to_ten(self, reason):
        service, batch = _service(_ai_answer(PICK_THIRD))
        await service.batch_disambiguate([(_parse_result("Liam"), [_ambiguous(reason)])])

        shown = [c["person_id"] for c in _sent_context(batch)["candidates"]]
        assert shown == [p.cm_id for p in LIAMS[:10]]

    @pytest.mark.asyncio
    async def test_the_reranker_checks_the_pick_against_the_list_the_model_saw(self):
        service, batch = _service(_ai_answer(PICK_THIRD))
        target = "phase3_disambiguation_service.rerank_disambiguation_candidates"
        with patch(f"bunking.sync.bunk_request_processor.services.{target}", return_value=None) as rerank:
            await service.batch_disambiguate([(_parse_result("Liam"), [_ambiguous("first_name_only_distant_match")])])

        shown = [c["person_id"] for c in _sent_context(batch)["candidates"]]
        checked = [p.cm_id for p in rerank.call_args.kwargs["candidate_persons"]]
        assert checked == shown

    def test_phase_three_keeps_no_spread_filter(self):
        # Stored and never read; Phase 2's SpreadFilter already shaped the list (#2931 item 2).
        assert not hasattr(Phase3DisambiguationService(ai_provider=Mock(), context_builder=Mock()), "spread_filter")


class TestLastYearsBunkmatesAreMarked:
    @pytest.mark.asyncio
    async def test_a_candidate_who_bunked_with_the_requester_last_year_is_marked(self):
        service, batch = _service(_ai_answer(PICK_THIRD), prior_bunkmates=[2004])
        await service.batch_disambiguate([(_parse_result("Liam"), [_ambiguous()])])

        marks = {c["person_id"]: c.get("prior_bunkmate", False) for c in _sent_context(batch)["candidates"]}
        assert marks[2004] is True
        assert [cm for cm, marked in marks.items() if marked] == [2004]


class TestWhatTheModelSaidIsKept:
    @pytest.mark.asyncio
    async def test_a_resolved_pick_keeps_every_ranked_reason(self):
        service, _ = _service(_ai_answer(PICK_THIRD))
        [(_, [rr])] = await service.batch_disambiguate([(_parse_result("Liam"), [_ambiguous()])])

        assert rr.person is not None
        assert rr.person.cm_id == 2003
        assert _meta(rr)["ai_p3_reasoning"]["ranked_selections"] == PICK_THIRD["ranked_selections"]

    @pytest.mark.asyncio
    async def test_a_no_match_answer_keeps_the_models_reason(self):
        answer = _ai_answer({"no_match": True, "no_match_reason": "No Liam shares a school or grade"})
        service, _ = _service(answer)
        [(_, [rr])] = await service.batch_disambiguate([(_parse_result("Liam"), [_ambiguous()])])

        assert rr.person is None
        assert _meta(rr)["ai_p3_reasoning"] == {"no_match_reason": "No Liam shares a school or grade"}

    @pytest.mark.asyncio
    async def test_only_the_name_phase_three_sent_is_marked_sent(self):
        service, _ = _service(_ai_answer(PICK_THIRD))
        [(_, [liam, olivia])] = await service.batch_disambiguate(
            [(_parse_result("Liam", "Olivia Chen"), [_ambiguous(), _resolved()])]
        )

        assert _meta(liam).get("phase3_sent") is True
        assert not _meta(olivia).get("phase3_sent")

    @pytest.mark.asyncio
    async def test_a_name_sent_when_the_whole_call_failed_is_still_marked_sent(self):
        service, batch = _service(_ai_answer(PICK_THIRD))
        batch.batch_disambiguate = AsyncMock(side_effect=RuntimeError("down"))
        [(_, [liam])] = await service.batch_disambiguate([(_parse_result("Liam"), [_ambiguous()])])

        assert _meta(liam).get("phase3_sent") is True
        assert _meta(liam).get("disambiguation_status") == "failed"
