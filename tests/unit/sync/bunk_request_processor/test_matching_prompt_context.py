"""From the stored answer to the rendered prompt: the matching step is told the camper's school and session.

Everything between PocketBase and the model runs for real here, because the values used to be lost in between: the
matching prompt has a School line and a Session line, and every run sent "School: None" and "Session: Unknown". The
first step, which reads the answer, must go on sending exactly what it sent before.
"""

from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock, Mock, patch

import pytest

from api.routers import debug
from api.schemas.pipeline_debug import RunFromPhaseRequest, RunFullTraceRequest
from bunking.sync.bunk_request_processor.core.models import (
    ParsedRequest,
    ParseRequest,
    ParseResult,
    Person,
    RequestType,
)
from bunking.sync.bunk_request_processor.debug.phase_runner import PhaseRunner
from bunking.sync.bunk_request_processor.integration.ai_schemas import AIDisambiguationResponse
from bunking.sync.bunk_request_processor.integration.ai_service import AIRequestContext
from bunking.sync.bunk_request_processor.integration.openai_provider import OpenAIProvider
from bunking.sync.bunk_request_processor.integration.original_requests_loader import OriginalRequestsLoader
from bunking.sync.bunk_request_processor.orchestrator.orchestrator import RequestOrchestrator
from bunking.sync.bunk_request_processor.resolution.interfaces import ResolutionResult
from bunking.sync.bunk_request_processor.services.context_builder import ContextBuilder
from bunking.sync.bunk_request_processor.services.phase1_debug_service import Phase1DebugService
from bunking.sync.bunk_request_processor.services.phase1_parse_service import Phase1ParseService
from bunking.sync.bunk_request_processor.services.phase3_disambiguation_service import Phase3DisambiguationService

YEAR = 2026
PILAR_BIRDSONG = 1001
SESSION_2, SESSION_3 = 1000002, 1000003
NAMES = {SESSION_2: "Session 2", SESSION_3: "Session 3"}
ANSWER = "Bunk with Tariq please"


def _attendee(year: int, session_cm_id: int, session_name: str) -> Any:
    return SimpleNamespace(
        year=year,
        expand={
            "person": SimpleNamespace(cm_id=PILAR_BIRDSONG),
            "session": SimpleNamespace(cm_id=session_cm_id, name=session_name),
        },
    )


def _pb(
    school: str = "Riverside Elementary",
    attendees: list[Any] | None = None,
    answer_year: int = YEAR,
    normalized_school: str = "",
) -> Any:
    pilar = SimpleNamespace(
        cm_id=PILAR_BIRDSONG,
        first_name="Pilar",
        last_name="Birdsong",
        preferred_name="",
        grade=5,
        school=school,
        normalized_school=normalized_school,
        address_city="Oakland",
        normalized_congregation="Temple Example",
    )
    answer = SimpleNamespace(
        id="answer1",
        requester="p1",
        year=answer_year,
        field="bunk_request_form",
        content=ANSWER,
        processed="",
        created="2026-03-01 10:00:00.000Z",
        updated="2026-03-01 10:00:00.000Z",
        expand={"requester": pilar},
    )
    if attendees is None:
        attendees = [_attendee(YEAR, SESSION_2, "Session 2"), _attendee(YEAR, SESSION_3, "Session 3")]

    def enrolled(query_params: dict[str, str]) -> list[Any]:
        return [a for a in attendees if f"year = {a.year}" in query_params["filter"]]

    rows: dict[str, Any] = {
        "camp_sessions": lambda **_: [SimpleNamespace(cm_id=cm_id, session_type="main") for cm_id in NAMES],
        "attendees": enrolled,
        "original_bunk_requests": lambda **_: [answer],
    }
    return SimpleNamespace(collection=lambda name: SimpleNamespace(get_full_list=rows[name]))


async def _parse_request(pb: Any, session_cm_id: int = SESSION_2) -> ParseRequest:
    """The request the nightly run builds for the one stored answer."""
    loader = OriginalRequestsLoader(pb, YEAR)
    loader.load_persons_cache()
    rows = loader.convert_to_orchestrator_input(loader.fetch_requests_needing_processing())
    config = {"provider": "openai", "api_key": "test-key", "model": "gpt-6-luna"}
    with patch.object(RequestOrchestrator, "_load_ai_config", return_value=config):
        orchestrator = RequestOrchestrator(year=YEAR, session_cm_ids=[], data_context=MagicMock())
    # The orchestrator reads enrollments itself, so its first session need not be the loader's.
    orchestrator._person_sessions = {PILAR_BIRDSONG: [session_cm_id]}
    [request], _ = await orchestrator._prepare_parse_requests(rows)
    return request


def _provider() -> OpenAIProvider:
    with patch("openai.AsyncOpenAI", return_value=MagicMock()):
        return OpenAIProvider(api_key="test-key", model="gpt-6-luna")


async def _matching_prompt(request: ParseRequest) -> str:
    parsed = ParsedRequest(
        raw_text=ANSWER,
        request_type=RequestType.BUNK_WITH,
        target_name="Tariq",
        age_preference=None,
        source_field="bunk_request_form",
        confidence=0.9,
        csv_position=1,
        metadata={},
    )
    unsettled = ResolutionResult(
        person=None,
        confidence=0.4,
        method="exact_match",
        candidates=[
            Person(cm_id=1002, first_name="Tariq", last_name="Castellanos", grade=5),
            Person(cm_id=1003, first_name="Tariq", last_name="Lomax", grade=5),
        ],
    )
    provider = _provider()
    call = AsyncMock(return_value=(AIDisambiguationResponse(no_match=True, no_match_reason="none"), None))

    async def send(disambiguation_requests: list[tuple[ParsedRequest, AIRequestContext]], **_: Any) -> list[Any]:
        return [await provider.disambiguate(*sent) for sent in disambiguation_requests]

    service = Phase3DisambiguationService(
        ai_provider=provider, context_builder=ContextBuilder(), batch_processor=Mock(batch_disambiguate=send)
    )
    with patch.object(provider, "_call_with_structured_output", call):
        await service.batch_disambiguate(
            [(ParseResult(parsed_requests=[parsed], is_valid=True, parse_request=request), [unsettled])]
        )
    prompt: str = call.call_args.kwargs["prompt"]
    return prompt


def _first_step_prompt(request: ParseRequest) -> str:
    [context] = Phase1ParseService(ai_service=Mock(), context_builder=ContextBuilder())._build_contexts([request])
    return _provider()._build_prompt(request.request_text, context)


class TestTheMatchingStep:
    @pytest.mark.asyncio
    async def test_is_told_the_campers_school(self) -> None:
        assert "\nSchool: Riverside Elementary\n" in await _matching_prompt(await _parse_request(_pb()))

    @pytest.mark.asyncio
    async def test_is_told_the_name_the_other_campers_carry(self) -> None:
        """Candidates come with the cleaned name, so as typed the same school would read as two."""
        pb = _pb(school="riverside elem.", normalized_school="Riverside Elementary")
        assert "\nSchool: Riverside Elementary\n" in await _matching_prompt(await _parse_request(pb))

    @pytest.mark.asyncio
    @pytest.mark.parametrize("session_cm_id", [SESSION_2, SESSION_3])
    async def test_is_told_the_session_the_request_is_for(self, session_cm_id: int) -> None:
        """A camper in two sessions: the name follows the request, not the first session the loader saw."""
        prompt = await _matching_prompt(await _parse_request(_pb(), session_cm_id))
        assert f"\nSession: {NAMES[session_cm_id]}\n" in prompt

    @pytest.mark.asyncio
    async def test_a_reused_session_id_carries_this_years_name(self) -> None:
        """CampMinder reuses session IDs, and the loader reads last year's enrollments as well."""
        last_year = _attendee(YEAR - 1, SESSION_2, "Session 1")
        attendees = [last_year, _attendee(YEAR, SESSION_2, "Session 2"), last_year]
        assert "\nSession: Session 2\n" in await _matching_prompt(await _parse_request(_pb(attendees=attendees)))

    @pytest.mark.asyncio
    async def test_a_camper_with_no_school_reads_unknown(self) -> None:
        assert "\nSchool: Unknown\n" in await _matching_prompt(await _parse_request(_pb(school="")))


class TestTheFirstStep:
    @pytest.mark.asyncio
    async def test_sends_what_it_sent_before(self) -> None:
        request = await _parse_request(_pb())
        before = ParseRequest(
            request_text=ANSWER,
            field_name="bunk_request_form",
            requester_name="Pilar Birdsong",
            requester_cm_id=PILAR_BIRDSONG,
            requester_grade="5",
            session_cm_id=SESSION_2,
            session_name="",
            year=YEAR,
            row_data={},
        )
        assert _first_step_prompt(request) == _first_step_prompt(before)


class TestTheDebugReparse:
    """Admin > Debug sends what the nightly run sends, for the season the answer belongs to."""

    @pytest.fixture
    def service(self) -> Phase1DebugService:
        attendees = [_attendee(YEAR, SESSION_3, "Session 3"), _attendee(YEAR + 1, SESSION_2, "Session 2")]
        phase1 = Mock(batch_parse=AsyncMock(return_value=[]))
        return Phase1DebugService(
            debug_repo=Mock(),
            original_requests_loader=OriginalRequestsLoader(_pb(attendees=attendees), YEAR + 1),
            phase1_service=phase1,
        )

    @staticmethod
    async def _sent(service: Phase1DebugService) -> ParseRequest:
        await service.parse_selected_records(["answer1"], force_reparse=True)
        [request] = service.phase1_service.batch_parse.call_args.args[0]  # type: ignore[attr-defined]
        assert isinstance(request, ParseRequest)
        return request

    @pytest.mark.asyncio
    async def test_takes_the_session_from_the_answers_own_season(self, service: Phase1DebugService) -> None:
        assert (await self._sent(service)).session_cm_id == SESSION_3

    @pytest.mark.asyncio
    async def test_sends_the_nightly_runs_prompt(self, service: Phase1DebugService) -> None:
        nightly = await _parse_request(_pb())
        assert _first_step_prompt(await self._sent(service)) == _first_step_prompt(nightly)

    @pytest.mark.asyncio
    async def test_a_failed_enrollment_read_keeps_the_saved_parse(self, service: Phase1DebugService) -> None:
        with (
            patch.object(OriginalRequestsLoader, "load_persons_cache", side_effect=RuntimeError("no enrollments")),
            pytest.raises(RuntimeError),
        ):
            await service.parse_selected_records(["answer1"], force_reparse=True)
        service.debug_repo.delete_by_original_request.assert_not_called()  # type: ignore[attr-defined]


class TestTheDebugRuns:
    """Admin > Debug > Pipeline: the matching step is told the same two facts as in the nightly run."""

    @pytest.mark.asyncio
    async def test_a_full_trace(self) -> None:
        runner = Mock(run_full_trace=AsyncMock(return_value={}))
        with patch.object(debug, "pb", _pb()), patch.object(debug, "_create_phase_runner", return_value=runner):
            await debug.run_full_trace(
                RunFullTraceRequest(original_request_ids=["answer1"], year=YEAR, session_cm_ids=[]), user=Mock()
            )
        [request] = runner.run_full_trace.call_args.args[0]

        assert "\nSchool: Riverside Elementary\nSession: Session 2\n" in await _matching_prompt(request)
        assert _first_step_prompt(request) == _first_step_prompt(await _parse_request(_pb()))

    @pytest.mark.asyncio
    async def test_a_rerun_from_the_second_step(self) -> None:
        orchestrator = MagicMock()
        orchestrator.phase2_service.batch_resolve = AsyncMock(return_value=[])
        orchestrator.run_historical_verification = AsyncMock(return_value=[])
        trace = SimpleNamespace(
            original_request="answer1",
            session_cm_id=SESSION_2,
            trace_data={
                "pre_phase1": {"original_text": ANSWER, "field_path": "ai_parse"},
                "phase1_parse": {"ran": True},
            },
        )
        with (
            patch.object(debug, "pb", _pb()),
            patch.object(debug, "_load_trace_record", return_value=trace),
            patch.object(debug, "_create_phase_runner", return_value=PhaseRunner(orchestrator)),
        ):
            response = await debug.run_from_phase(
                "phase2", RunFromPhaseRequest(trace_id="trace1000000000", year=YEAR, session_cm_ids=[]), user=Mock()
            )
        assert response.success
        [parsed] = orchestrator.phase2_service.batch_resolve.call_args.args[0]

        assert "\nSchool: Riverside Elementary\nSession: Session 2\n" in await _matching_prompt(parsed.parse_request)
