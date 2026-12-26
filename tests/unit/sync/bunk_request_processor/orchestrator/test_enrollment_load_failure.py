"""A failed enrollment read stops the run; a season with nobody enrolled does not.

Reading every request as if nobody were enrolled writes wrong matches and a green run record, so
the failure has to reach the caller. An empty season is a normal answer and still runs.
"""

from collections.abc import Callable
from typing import Any
from unittest.mock import AsyncMock, Mock, patch

import pytest

from bunking.sync.bunk_request_processor.data.data_access_context import DataAccessContext
from bunking.sync.bunk_request_processor.data.repositories import SessionRepository
from bunking.sync.bunk_request_processor.data.repositories.attendee_repository import AttendeeRepository
from bunking.sync.bunk_request_processor.integration.original_requests_loader import OriginalRequestsLoader
from bunking.sync.bunk_request_processor.orchestrator.orchestrator import EnrollmentLoadError, RequestOrchestrator
from bunking.sync.bunk_request_processor.process_requests import load_from_database, process_bunk_requests

YEAR = 2026
SESSION_CM_ID = 1000002
AI_CONFIG: dict[str, Any] = {"provider": "openai", "api_key": "test-key", "model": "gpt-6-luna"}
MODULE = "bunking.sync.bunk_request_processor.process_requests"


def _pb(fail: str | None = None, sessions: list[Any] | None = None) -> Any:
    """A PocketBase whose collections are empty, except the camp sessions; reading `fail` raises."""
    rows = {"camp_sessions": [Mock(cm_id=SESSION_CM_ID, session_type="main")] if sessions is None else sessions}

    def collection(name: str) -> Any:
        table = Mock()
        table.get_full_list = Mock(return_value=rows.get(name, []))
        if name == fail:
            table.get_full_list.side_effect = ConnectionError("database is locked")
        table.get_list = Mock(return_value=Mock(items=[], total_items=0))
        return table

    return Mock(collection=collection)


def _context(pb: Any) -> Any:
    context = Mock(spec=DataAccessContext)
    context.pb_client = pb
    return context


def _orchestrator(pb: Any) -> RequestOrchestrator:
    return RequestOrchestrator(
        year=YEAR, session_cm_ids=[SESSION_CM_ID], ai_config=AI_CONFIG, data_context=_context(pb)
    )


class TestOrchestrator:
    @pytest.mark.parametrize("table", ["attendees", "camp_sessions"])
    def test_a_failed_read_stops_the_run_and_says_why(self, table: str) -> None:
        with pytest.raises(EnrollmentLoadError, match=r"enrollments for 2026.*database is locked") as raised:
            _orchestrator(_pb(fail=table))

        assert isinstance(raised.value.__cause__, ConnectionError)

    @pytest.mark.parametrize("sessions", [None, []], ids=["nobody_enrolled", "no_sessions"])
    def test_a_season_with_no_enrollments_still_runs(self, sessions: list[Any] | None) -> None:
        orchestrator = _orchestrator(_pb(sessions=sessions))

        assert orchestrator._person_sessions == {}
        assert orchestrator._person_previous_year_sessions == {}


class TestReads:
    @pytest.mark.parametrize(
        ("table", "read"),
        [
            ("attendees", lambda pb: AttendeeRepository(pb).build_person_session_mappings(YEAR, {SESSION_CM_ID})),
            (
                "camp_sessions",
                lambda pb: SessionRepository(pb).get_valid_bunking_session_ids(YEAR, raise_on_error=True),
            ),
            ("camp_sessions", lambda pb: OriginalRequestsLoader(pb, YEAR).load_persons_cache()),
        ],
        ids=["mappings", "session_ids", "answers_loader"],
    )
    def test_the_read_passes_its_failure_on(self, table: str, read: Callable[[Any], Any]) -> None:
        with pytest.raises(ConnectionError, match="database is locked"):
            read(_pb(fail=table))

    def test_a_run_for_one_session_stops_when_its_all_gender_sessions_cannot_be_read(self) -> None:
        with pytest.raises(RuntimeError, match=rf"related to {SESSION_CM_ID}.*database is locked"):
            SessionRepository(_pb(fail="camp_sessions")).resolve_session_cm_ids(str(SESSION_CM_ID), YEAR)


class TestRun:
    @pytest.mark.asyncio
    async def test_a_failed_load_reads_no_answer_and_closes_the_connection(self) -> None:
        context = _context(_pb(fail="attendees"))
        load = AsyncMock(return_value=[])

        with (
            patch(f"{MODULE}.DataAccessContext", return_value=context),
            patch(f"{MODULE}.load_from_database", load),
            patch.object(RequestOrchestrator, "_load_ai_config", return_value=AI_CONFIG),
            patch.object(RequestOrchestrator, "close", AsyncMock()),
            pytest.raises(EnrollmentLoadError),
        ):
            await process_bunk_requests(data_source="database", year=YEAR, session_cm_ids=[SESSION_CM_ID])

        load.assert_not_awaited()
        context.close.assert_called_once()

    @pytest.mark.asyncio
    @pytest.mark.parametrize("table", ["attendees", "camp_sessions"])
    async def test_the_answers_loader_stops_with_the_same_error(self, table: str) -> None:
        with pytest.raises(EnrollmentLoadError, match=r"enrollments for 2026.*database is locked"):
            await load_from_database(_pb(fail=table), YEAR, [SESSION_CM_ID], None)
