"""ai_parsed and the two reasoning columns are set per name, not per answer (#2931 item 3).

The orchestrator used to flag a whole answer (field) as Phase 3 when ANY of its names was
unresolved, even names Phase 3 never sent to the model. That flag is ai_parsed, and it also
blanked ai_p1_reasoning for every name in the answer. Now only the names Phase 3 sent carry
it, and each of those keeps the model's Phase 3 reasoning in ai_p3_reasoning.
"""

from typing import Any
from unittest.mock import Mock

from bunking.sync.bunk_request_processor.core.models import (
    ParsedRequest,
    ParseRequest,
    ParseResult,
    Person,
    RequestType,
)
from bunking.sync.bunk_request_processor.orchestrator.orchestrator import RequestOrchestrator
from bunking.sync.bunk_request_processor.resolution.interfaces import ResolutionResult
from bunking.sync.bunk_request_processor.services.request_builder import RequestBuilder

REQUESTER = 1000001
PICKS = {"ranked_selections": [{"person_id": 2003, "confidence": 0.9, "reasoning": "Same school as Emma"}]}
NO_MATCH = {"no_match_reason": "No Riley in a nearby grade"}


def _parsed(target: str, position: int) -> ParsedRequest:
    return ParsedRequest(
        raw_text="Olivia Chen, Liam, Riley",
        request_type=RequestType.BUNK_WITH,
        target_name=target,
        age_preference=None,
        source_field="bunk_request_form",
        confidence=0.9,
        csv_position=position,
        metadata={"reasoning": f"Phase 1 found {target}"},
    )


def _answer() -> list[tuple[ParseResult, list[ResolutionResult]]]:
    parse_result = ParseResult(
        parsed_requests=[_parsed("Olivia Chen", 1), _parsed("Liam", 2), _parsed("Riley", 3)],
        is_valid=True,
        parse_request=ParseRequest(
            request_text="Olivia Chen, Liam, Riley",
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
    olivia = ResolutionResult(
        person=Person(cm_id=3001, first_name="Olivia", last_name="Chen"), confidence=0.95, method="exact_match"
    )
    liam = ResolutionResult(
        person=Person(cm_id=2003, first_name="Liam", last_name="Garcia"),
        confidence=0.5,
        method="ai_disambiguation",
        metadata={"phase3_sent": True, "ai_p3_reasoning": PICKS},
    )
    riley = ResolutionResult(
        person=None,
        confidence=0.3,
        method="disambiguation_candidates",
        metadata={"phase3_sent": True, "ai_p3_reasoning": NO_MATCH, "disambiguation_status": "no_match"},
    )
    return [(parse_result, [olivia, liam, riley])]


def _build() -> dict[str, dict[str, Any]]:
    orchestrator = Mock(spec=RequestOrchestrator)
    prepared = RequestOrchestrator._prepare_for_conflict_detection(orchestrator, _answer())
    built = RequestBuilder(temporal_name_cache=None, year=2026, auto_resolve_threshold=0.85).build_requests(prepared)
    return {br.metadata["target_name"]: br.metadata for br in built}


class TestTheFlagIsPerName:
    def test_a_name_phase_two_resolved_is_not_marked_ai_parsed(self):
        assert _build()["Olivia Chen"]["ai_parsed"] is False

    def test_a_name_phase_two_resolved_keeps_its_phase_one_reasoning(self):
        assert _build()["Olivia Chen"]["ai_p1_reasoning"] == "Phase 1 found Olivia Chen"

    def test_a_name_phase_three_sent_is_marked_ai_parsed(self):
        rows = _build()
        assert rows["Liam"]["ai_parsed"] is True
        assert rows["Riley"]["ai_parsed"] is True


class TestThePhaseThreeReasoningIsSaved:
    def test_a_resolved_pick_saves_the_ranked_reasons(self):
        assert _build()["Liam"]["ai_p3_reasoning"] == PICKS

    def test_a_name_the_model_could_not_match_saves_why(self):
        assert _build()["Riley"]["ai_p3_reasoning"] == NO_MATCH

    def test_a_name_phase_three_did_not_send_saves_an_empty_object(self):
        # The column is JSON and the staff UI reads it as an object.
        assert _build()["Olivia Chen"]["ai_p3_reasoning"] == {}
