"""Phases 2 and 3 of a trace name each request from the list they ran on.

Several match methods return a ResolutionResult with no target_name. The validation filters drop and reorder
requests after phase 1 is recorded, so a reader cannot recover the name by position later: it is recorded here.
"""

import inspect
import re

from bunking.sync.bunk_request_processor.core.models import ParsedRequest, ParseResult, RequestType
from bunking.sync.bunk_request_processor.orchestrator.orchestrator import RequestOrchestrator, _traced_target_name
from bunking.sync.bunk_request_processor.resolution.interfaces import ResolutionResult


def _request(name: str | None, request_type: RequestType = RequestType.BUNK_WITH) -> ParsedRequest:
    return ParsedRequest(
        raw_text=name or "",
        request_type=request_type,
        target_name=name,
        age_preference=None,
        source_field="bunk_request_form",
        confidence=0.9,
        csv_position=1,
        metadata={},
    )


def test_a_result_without_a_name_takes_its_own_requests_name() -> None:
    # "Riley Sam" was rejected by a filter before phase 2: the list phase 2 ran on starts at Emma.
    kept = ParseResult(parsed_requests=[_request("Emma Johnson"), _request("Liam Garcia")])
    nameless = ResolutionResult(confidence=0.9, method="prior_bunkmate_first_name")
    assert _traced_target_name(kept, 0, nameless) == "Emma Johnson"
    assert _traced_target_name(kept, 1, nameless) == "Liam Garcia"


def test_a_recorded_name_wins_and_a_missing_one_is_blank() -> None:
    parsed = ParseResult(parsed_requests=[_request("Emma"), _request(None, RequestType.AGE_PREFERENCE)])
    assert _traced_target_name(parsed, 0, ResolutionResult(target_name="Emma Johnson")) == "Emma Johnson"
    assert _traced_target_name(parsed, 1, ResolutionResult(method="age_preference")) == ""
    assert _traced_target_name(parsed, 5, ResolutionResult()) == ""


def test_both_phases_record_through_it() -> None:
    source = inspect.getsource(RequestOrchestrator)
    for trace in ("Phase2IntentTrace", "Phase3IntentTrace"):
        assert re.search(rf"{trace}\(\s*target_name=_traced_target_name\(pr, intent_idx, rr\)", source), trace
