"""
Unit tests for the waitlist service.

These tests verify waitlist analysis logic for the four use cases:
- UC1: Currently waitlisted, no other enrolled summer sessions
- UC2: Currently waitlisted, has other enrolled summer sessions
- UC3: Previously waitlisted, accepted (now enrolled)
- UC4: Previously waitlisted, declined (cancelled/withdrawn/dismissed)
"""

from typing import Any
from unittest.mock import AsyncMock, Mock

import pytest

from api.services.waitlist_service import WaitlistService
from api.utils.session_metrics import Picked
from bunking.session_lineage import LineageRow
from tests.unit.api.conftest import (
    create_mock_attendee,
    create_mock_person,
    create_mock_session,
    create_mock_status_history,
    wire_session_lineages,
)

# ============================================================================
# Test Data Factories
# ============================================================================


# ============================================================================
# Fixtures
# ============================================================================


@pytest.fixture
def mock_repository():
    """Create a mock MetricsRepository with waitlist-specific methods."""
    repo = Mock()
    repo.fetch_attendees = AsyncMock(return_value=[])
    repo.fetch_persons = AsyncMock(return_value={})
    repo.fetch_sessions = AsyncMock(return_value={})
    repo.fetch_status_history = AsyncMock(return_value=[])
    # The session lineage reads (by-session rows put a program's parts on one row); tests that need rows wire them.
    repo.fetch_session_lineage_rows = AsyncMock(return_value=[])
    repo.fetch_lineage_sessions = AsyncMock(return_value=[])
    return repo


@pytest.fixture
def waitlist_service(mock_repository):
    """Create a WaitlistService with mock repository."""
    return WaitlistService(mock_repository)


@pytest.fixture
def sample_sessions() -> dict[int, Mock]:
    """Sample sessions for 2026."""
    return {
        1001: create_mock_session(1001, "Session 1", 2026, "main"),
        1002: create_mock_session(1002, "Session 2", 2026, "main"),
        1003: create_mock_session(1003, "Session 2a", 2026, "embedded"),
        1004: create_mock_session(1004, "AG Session 1", 2026, "ag", parent_id=1001),
    }


@pytest.fixture
def sample_persons() -> dict[int, Mock]:
    """Sample persons."""
    return {
        101: create_mock_person(101, "Emma", "Johnson", "F", 5, years_at_camp=1),
        102: create_mock_person(102, "Liam", "Garcia", "M", 6, years_at_camp=2),
        103: create_mock_person(103, "Olivia", "Chen", "F", 7, years_at_camp=1),
        104: create_mock_person(104, "Noah", "Williams", "M", 8, years_at_camp=3),
        105: create_mock_person(105, "Ava", "Brown", "F", 6, years_at_camp=2),
    }


# ============================================================================
# UC1: Waitlisted, No Other Enrolled Sessions
# ============================================================================


class TestWaitlistedNoEnrollment:
    """UC1: Currently waitlisted with no other enrolled summer sessions."""

    @pytest.mark.asyncio
    async def test_waitlisted_person_with_no_enrollment(
        self,
        waitlist_service: WaitlistService,
        mock_repository: Mock,
        sample_sessions: dict[int, Mock],
        sample_persons: dict[int, Mock],
    ) -> None:
        """Person waitlisted in Session 1 with no enrolled records anywhere."""
        session1 = sample_sessions[1001]
        waitlisted_attendees = [
            create_mock_attendee(101, session_cm_id=session1.cm_id, session=session1, status="waitlisted", status_id=8),
        ]
        enrolled_attendees: list[Mock] = []

        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: (
                waitlisted_attendees if status_filter == "waitlisted" else enrolled_attendees
            )
        )
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons

        result = await waitlist_service.calculate_waitlist(year=2026)

        assert result.waitlisted_no_enrollment == 1
        assert result.waitlisted_has_enrollment == 0

    @pytest.mark.asyncio
    async def test_multiple_waitlisted_no_enrollment(
        self,
        waitlist_service: WaitlistService,
        mock_repository: Mock,
        sample_sessions: dict[int, Mock],
        sample_persons: dict[int, Mock],
    ) -> None:
        """Multiple persons waitlisted with no enrolled records."""
        session1 = sample_sessions[1001]
        session2 = sample_sessions[1002]
        waitlisted_attendees = [
            create_mock_attendee(101, session_cm_id=session1.cm_id, session=session1, status="waitlisted", status_id=8),
            create_mock_attendee(103, session_cm_id=session2.cm_id, session=session2, status="waitlisted", status_id=8),
        ]
        enrolled_attendees: list[Mock] = []

        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: (
                waitlisted_attendees if status_filter == "waitlisted" else enrolled_attendees
            )
        )
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons

        result = await waitlist_service.calculate_waitlist(year=2026)

        assert result.waitlisted_no_enrollment == 2
        assert result.waitlisted_has_enrollment == 0


# ============================================================================
# UC2: Waitlisted, Has Other Enrolled Sessions
# ============================================================================


class TestWaitlistedHasEnrollment:
    """UC2: Currently waitlisted but has other enrolled summer sessions."""

    @pytest.mark.asyncio
    async def test_waitlisted_with_enrolled_in_other_session(
        self,
        waitlist_service: WaitlistService,
        mock_repository: Mock,
        sample_sessions: dict[int, Mock],
        sample_persons: dict[int, Mock],
    ) -> None:
        """Person waitlisted in Session 1 but enrolled in Session 2."""
        session1 = sample_sessions[1001]
        session2 = sample_sessions[1002]
        waitlisted_attendees = [
            create_mock_attendee(102, session_cm_id=session1.cm_id, session=session1, status="waitlisted", status_id=8),
        ]
        enrolled_attendees = [
            create_mock_attendee(102, session_cm_id=session2.cm_id, session=session2, status="enrolled", status_id=2),
        ]

        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: (
                waitlisted_attendees if status_filter == "waitlisted" else enrolled_attendees
            )
        )
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons

        result = await waitlist_service.calculate_waitlist(year=2026)

        assert result.waitlisted_no_enrollment == 0
        assert result.waitlisted_has_enrollment == 1

    @pytest.mark.asyncio
    async def test_mix_of_uc1_and_uc2(
        self,
        waitlist_service: WaitlistService,
        mock_repository: Mock,
        sample_sessions: dict[int, Mock],
        sample_persons: dict[int, Mock],
    ) -> None:
        """Mix: Emma waitlisted only, Liam waitlisted but also enrolled elsewhere."""
        session1 = sample_sessions[1001]
        session2 = sample_sessions[1002]
        waitlisted_attendees = [
            create_mock_attendee(101, session_cm_id=session1.cm_id, session=session1, status="waitlisted", status_id=8),
            create_mock_attendee(102, session_cm_id=session1.cm_id, session=session1, status="waitlisted", status_id=8),
        ]
        enrolled_attendees = [
            create_mock_attendee(102, session_cm_id=session2.cm_id, session=session2, status="enrolled", status_id=2),
        ]

        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: (
                waitlisted_attendees if status_filter == "waitlisted" else enrolled_attendees
            )
        )
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons

        result = await waitlist_service.calculate_waitlist(year=2026)

        assert result.waitlisted_no_enrollment == 1
        assert result.waitlisted_has_enrollment == 1
        assert result.total_waitlisted == 2

    @pytest.mark.asyncio
    async def test_teen_waitlisted_with_other_teen_enrollment(
        self,
        waitlist_service: WaitlistService,
        mock_repository: Mock,
        sample_persons: dict[int, Mock],
    ) -> None:
        """A teen waitlisted for one teen session but enrolled in another teen
        session counts as has_enrollment -- the cross-session lookup must span
        teen programs, not summer-camp types only.
        """
        scit = create_mock_session(2001, "SCIT", 2026, "scit")
        tli = create_mock_session(2002, "TLI", 2026, "tli")
        summer_sessions = {1001: create_mock_session(1001, "Session 1", 2026, "main")}
        teen_sessions = {2001: scit, 2002: tli}

        waitlisted_attendees = [
            create_mock_attendee(103, session_cm_id=scit.cm_id, session=scit, status="waitlisted", status_id=8),
        ]
        enrolled_attendees = [
            create_mock_attendee(103, session_cm_id=tli.cm_id, session=tli, status="enrolled", status_id=2),
        ]

        def fetch_sessions_side_effect(year, session_types=None):
            requested = set(session_types or [])
            if requested and requested <= {"scit", "tli"}:
                return teen_sessions
            return summer_sessions

        mock_repository.fetch_sessions = AsyncMock(side_effect=fetch_sessions_side_effect)
        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: (
                waitlisted_attendees if status_filter == "waitlisted" else enrolled_attendees
            )
        )
        mock_repository.fetch_persons.return_value = sample_persons

        result = await waitlist_service.calculate_waitlist(year=2026, session_types=["scit", "tli"])

        assert result.waitlisted_no_enrollment == 0
        assert result.waitlisted_has_enrollment == 1


# ============================================================================
# UC3: Previously Waitlisted, Accepted (Now Enrolled)
# ============================================================================


class TestPreviouslyWaitlistedAccepted:
    """UC3: Previously waitlisted, now enrolled (accepted)."""

    @pytest.mark.asyncio
    async def test_accepted_from_waitlist(
        self,
        waitlist_service: WaitlistService,
        mock_repository: Mock,
        sample_sessions: dict[int, Mock],
        sample_persons: dict[int, Mock],
    ) -> None:
        """History shows waitlisted→enrolled transition."""
        session1 = sample_sessions[1001]
        person = sample_persons[104]
        history = [
            create_mock_status_history(104, session1, person, old_status="waitlisted", new_status="enrolled"),
        ]

        mock_repository.fetch_attendees = AsyncMock(return_value=[])
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons
        mock_repository.fetch_status_history = AsyncMock(
            side_effect=lambda year, old_status, new_statuses: history if new_statuses == ["enrolled"] else []
        )

        result = await waitlist_service.calculate_waitlist(year=2026)

        assert result.total_accepted == 1

    @pytest.mark.asyncio
    async def test_multiple_accepted(
        self,
        waitlist_service: WaitlistService,
        mock_repository: Mock,
        sample_sessions: dict[int, Mock],
        sample_persons: dict[int, Mock],
    ) -> None:
        """Multiple persons accepted from waitlist."""
        session1 = sample_sessions[1001]
        session2 = sample_sessions[1002]
        history = [
            create_mock_status_history(
                104, session1, sample_persons[104], old_status="waitlisted", new_status="enrolled"
            ),
            create_mock_status_history(
                105, session2, sample_persons[105], old_status="waitlisted", new_status="enrolled"
            ),
        ]

        mock_repository.fetch_attendees = AsyncMock(return_value=[])
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons
        mock_repository.fetch_status_history = AsyncMock(
            side_effect=lambda year, old_status, new_statuses: history if new_statuses == ["enrolled"] else []
        )

        result = await waitlist_service.calculate_waitlist(year=2026)

        assert result.total_accepted == 2


# ============================================================================
# UC4: Previously Waitlisted, Declined
# ============================================================================


class TestPreviouslyWaitlistedDeclined:
    """UC4: Previously waitlisted, cancelled/withdrawn/dismissed."""

    @pytest.mark.asyncio
    async def test_declined_from_waitlist(
        self,
        waitlist_service: WaitlistService,
        mock_repository: Mock,
        sample_sessions: dict[int, Mock],
        sample_persons: dict[int, Mock],
    ) -> None:
        """History shows waitlisted→cancelled transition."""
        session1 = sample_sessions[1001]
        person = sample_persons[103]
        declined_statuses = ["cancelled", "withdrawn", "dismissed"]
        history = [
            create_mock_status_history(103, session1, person, old_status="waitlisted", new_status="cancelled"),
        ]

        mock_repository.fetch_attendees = AsyncMock(return_value=[])
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons
        mock_repository.fetch_status_history = AsyncMock(
            side_effect=lambda year, old_status, new_statuses: history if new_statuses == declined_statuses else []
        )

        result = await waitlist_service.calculate_waitlist(year=2026)

        assert result.total_declined == 1


# ============================================================================
# Session Filtering
# ============================================================================


class TestSessionFiltering:
    """Test that session_cm_id and session_types filters work correctly."""

    @pytest.mark.asyncio
    async def test_session_type_filter_excludes_ag(
        self,
        waitlist_service: WaitlistService,
        mock_repository: Mock,
        sample_sessions: dict[int, Mock],
        sample_persons: dict[int, Mock],
    ) -> None:
        """Waitlisted attendees in AG sessions are still counted (AG folds into parent)."""
        ag_session = sample_sessions[1004]
        main_session = sample_sessions[1001]
        waitlisted_attendees = [
            create_mock_attendee(
                101,
                session_cm_id=main_session.cm_id,
                session=main_session,
                status="waitlisted",
                status_id=8,
            ),
            create_mock_attendee(
                102,
                session_cm_id=ag_session.cm_id,
                session=ag_session,
                status="waitlisted",
                status_id=8,
            ),
        ]

        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: waitlisted_attendees if status_filter == "waitlisted" else []
        )
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons

        result = await waitlist_service.calculate_waitlist(year=2026, session_types=["main", "embedded", "ag"])

        # Both should be counted (AG sessions are included in summer)
        assert result.total_waitlisted == 2

    @pytest.mark.asyncio
    async def test_ag_session_waitlist_merges_into_parent_in_by_session(
        self,
        waitlist_service: WaitlistService,
        mock_repository: Mock,
        sample_sessions: dict[int, Mock],
        sample_persons: dict[int, Mock],
    ) -> None:
        """AG session waitlist counts should merge into parent main session in by_session.

        Person waitlisted in AG Session 1 (parent=1001) should appear under
        Session 1 in the by_session breakdown, not as a separate AG entry.
        """
        ag_session = sample_sessions[1004]  # AG Session 1, parent_id=1001
        main_session = sample_sessions[1001]
        waitlisted_attendees = [
            create_mock_attendee(
                101,
                session_cm_id=main_session.cm_id,
                session=main_session,
                status="waitlisted",
                status_id=8,
            ),
            create_mock_attendee(
                102,
                session_cm_id=ag_session.cm_id,
                session=ag_session,
                status="waitlisted",
                status_id=8,
            ),
        ]

        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: waitlisted_attendees if status_filter == "waitlisted" else []
        )
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons
        mock_repository.fetch_status_history = AsyncMock(return_value=[])

        result = await waitlist_service.calculate_waitlist(year=2026)

        # AG session should NOT appear as a separate entry in by_session
        session_ids = {s.session_cm_id for s in result.by_session}
        assert 1004 not in session_ids, "AG session should be merged into parent, not shown separately"

        # Parent main session should have combined count (1 from main + 1 from AG)
        session_map = {s.session_cm_id: s for s in result.by_session}
        assert session_map[1001].waitlisted == 2
        # The page prints each name by its type, so the row carries it (#2790)
        assert session_map[1001].session_type == "main"


# ============================================================================
# Empty State
# ============================================================================


class TestEmptyState:
    """Test graceful handling when no data exists."""

    @pytest.mark.asyncio
    async def test_no_waitlisted_no_history(
        self,
        waitlist_service: WaitlistService,
        mock_repository: Mock,
        sample_sessions: dict[int, Mock],
    ) -> None:
        """No waitlisted attendees and no history returns all zeros."""
        mock_repository.fetch_attendees = AsyncMock(return_value=[])
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = {}
        mock_repository.fetch_status_history = AsyncMock(return_value=[])

        result = await waitlist_service.calculate_waitlist(year=2026)

        assert result.total_waitlisted == 0
        assert result.waitlisted_no_enrollment == 0
        assert result.waitlisted_has_enrollment == 0
        assert result.total_accepted == 0
        assert result.total_declined == 0
        assert result.by_session == []

    @pytest.mark.asyncio
    async def test_empty_history_returns_zero_transitions(
        self,
        waitlist_service: WaitlistService,
        mock_repository: Mock,
        sample_sessions: dict[int, Mock],
    ) -> None:
        """Empty history table returns zero for accepted/declined."""
        mock_repository.fetch_attendees = AsyncMock(return_value=[])
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = {}
        mock_repository.fetch_status_history = AsyncMock(return_value=[])

        result = await waitlist_service.calculate_waitlist(year=2026)

        assert result.total_accepted == 0
        assert result.total_declined == 0


# ============================================================================
# Per-Session Breakdown
# ============================================================================


class TestSessionBreakdown:
    """Test per-session breakdown aggregation."""

    @pytest.mark.asyncio
    async def test_by_session_breakdown(
        self,
        waitlist_service: WaitlistService,
        mock_repository: Mock,
        sample_sessions: dict[int, Mock],
        sample_persons: dict[int, Mock],
    ) -> None:
        """Session breakdown shows counts per session."""
        session1 = sample_sessions[1001]
        session2 = sample_sessions[1002]
        waitlisted_attendees = [
            create_mock_attendee(101, session_cm_id=session1.cm_id, session=session1, status="waitlisted", status_id=8),
            create_mock_attendee(102, session_cm_id=session1.cm_id, session=session1, status="waitlisted", status_id=8),
            create_mock_attendee(103, session_cm_id=session2.cm_id, session=session2, status="waitlisted", status_id=8),
        ]

        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: waitlisted_attendees if status_filter == "waitlisted" else []
        )
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons
        mock_repository.fetch_status_history = AsyncMock(return_value=[])

        result = await waitlist_service.calculate_waitlist(year=2026)

        assert len(result.by_session) >= 2
        session_map = {s.session_cm_id: s for s in result.by_session}
        assert session_map[1001].waitlisted == 2
        assert session_map[1002].waitlisted == 1


# ============================================================================
# Enrolled-In Breakdown (per-session enrollment detail)
# ============================================================================


class TestEnrolledInBreakdown:
    """Test enrolled_in field on WaitlistSessionBreakdown.

    The enrolled_in list shows which specific sessions the "has_enrollment"
    persons are enrolled in, enabling stacked bar chart visualization.
    """

    @pytest.mark.asyncio
    async def test_enrolled_in_breakdown_shows_specific_sessions(
        self,
        waitlist_service: WaitlistService,
        mock_repository: Mock,
        sample_sessions: dict[int, Mock],
        sample_persons: dict[int, Mock],
    ) -> None:
        """Person waitlisted for Session 2a, enrolled in Session 1 -> enrolled_in contains Session 1."""
        session1 = sample_sessions[1001]
        session2a = sample_sessions[1003]  # Session 2a (embedded)
        # Emma (101) waitlisted for Session 2a, enrolled in Session 1
        waitlisted_attendees = [
            create_mock_attendee(
                101, session_cm_id=session2a.cm_id, session=session2a, status="waitlisted", status_id=8
            ),
        ]
        enrolled_attendees = [
            create_mock_attendee(101, session_cm_id=session1.cm_id, session=session1, status="enrolled", status_id=2),
        ]

        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: (
                waitlisted_attendees if status_filter == "waitlisted" else enrolled_attendees
            )
        )
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons
        mock_repository.fetch_status_history = AsyncMock(return_value=[])

        result = await waitlist_service.calculate_waitlist(year=2026)

        # Find the Session 2a breakdown
        session_map = {s.session_cm_id: s for s in result.by_session}
        session_2a = session_map[1003]
        assert session_2a.has_enrollment == 1

        # enrolled_in should show Session 1 with count=1
        assert len(session_2a.enrolled_in) == 1
        assert session_2a.enrolled_in[0].session_cm_id == 1001
        assert (session_2a.session_type, session_2a.enrolled_in[0].session_type) == ("embedded", "main")
        assert session_2a.enrolled_in[0].session_name == "Session 1"
        assert session_2a.enrolled_in[0].count == 1

    @pytest.mark.asyncio
    async def test_enrolled_in_multi_session(
        self,
        waitlist_service: WaitlistService,
        mock_repository: Mock,
        sample_sessions: dict[int, Mock],
        sample_persons: dict[int, Mock],
    ) -> None:
        """Person enrolled in Sessions 1 and 2 -> both appear in enrolled_in."""
        session1 = sample_sessions[1001]
        session2 = sample_sessions[1002]
        session2a = sample_sessions[1003]
        # Liam (102) waitlisted for Session 2a, enrolled in Sessions 1 and 2
        waitlisted_attendees = [
            create_mock_attendee(
                102, session_cm_id=session2a.cm_id, session=session2a, status="waitlisted", status_id=8
            ),
        ]
        enrolled_attendees = [
            create_mock_attendee(102, session_cm_id=session1.cm_id, session=session1, status="enrolled", status_id=2),
            create_mock_attendee(102, session_cm_id=session2.cm_id, session=session2, status="enrolled", status_id=2),
        ]

        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: (
                waitlisted_attendees if status_filter == "waitlisted" else enrolled_attendees
            )
        )
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons
        mock_repository.fetch_status_history = AsyncMock(return_value=[])

        result = await waitlist_service.calculate_waitlist(year=2026)

        session_map = {s.session_cm_id: s for s in result.by_session}
        session_2a = session_map[1003]
        assert session_2a.has_enrollment == 1

        # enrolled_in should have both sessions
        enrolled_names = {e.session_name for e in session_2a.enrolled_in}
        assert enrolled_names == {"Session 1", "Session 2"}
        for entry in session_2a.enrolled_in:
            assert entry.count == 1

    @pytest.mark.asyncio
    async def test_enrolled_in_aggregates_multiple_persons(
        self,
        waitlist_service: WaitlistService,
        mock_repository: Mock,
        sample_sessions: dict[int, Mock],
        sample_persons: dict[int, Mock],
    ) -> None:
        """Two persons waitlisted for same session, both enrolled in Session 1 -> count=2."""
        session1 = sample_sessions[1001]
        session2a = sample_sessions[1003]
        # Emma (101) and Liam (102) both waitlisted for Session 2a, both enrolled in Session 1
        waitlisted_attendees = [
            create_mock_attendee(
                101, session_cm_id=session2a.cm_id, session=session2a, status="waitlisted", status_id=8
            ),
            create_mock_attendee(
                102, session_cm_id=session2a.cm_id, session=session2a, status="waitlisted", status_id=8
            ),
        ]
        enrolled_attendees = [
            create_mock_attendee(101, session_cm_id=session1.cm_id, session=session1, status="enrolled", status_id=2),
            create_mock_attendee(102, session_cm_id=session1.cm_id, session=session1, status="enrolled", status_id=2),
        ]

        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: (
                waitlisted_attendees if status_filter == "waitlisted" else enrolled_attendees
            )
        )
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons
        mock_repository.fetch_status_history = AsyncMock(return_value=[])

        result = await waitlist_service.calculate_waitlist(year=2026)

        session_map = {s.session_cm_id: s for s in result.by_session}
        session_2a = session_map[1003]
        assert session_2a.has_enrollment == 2

        # enrolled_in should show Session 1 with count=2
        assert len(session_2a.enrolled_in) == 1
        assert session_2a.enrolled_in[0].session_cm_id == 1001
        assert session_2a.enrolled_in[0].count == 2

    @pytest.mark.asyncio
    async def test_no_enrollment_session_has_empty_enrolled_in(
        self,
        waitlist_service: WaitlistService,
        mock_repository: Mock,
        sample_sessions: dict[int, Mock],
        sample_persons: dict[int, Mock],
    ) -> None:
        """Person with no_enrollment -> enrolled_in is empty list."""
        session1 = sample_sessions[1001]
        waitlisted_attendees = [
            create_mock_attendee(101, session_cm_id=session1.cm_id, session=session1, status="waitlisted", status_id=8),
        ]

        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: waitlisted_attendees if status_filter == "waitlisted" else []
        )
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons
        mock_repository.fetch_status_history = AsyncMock(return_value=[])

        result = await waitlist_service.calculate_waitlist(year=2026)

        session_map = {s.session_cm_id: s for s in result.by_session}
        session_1 = session_map[1001]
        assert session_1.no_enrollment == 1
        assert session_1.enrolled_in == []


# ============================================================================
# Bug A: Cross-type enrollment lookup
# ============================================================================


class TestCrossTypeEnrollment:
    """Bug fix: Camper waitlisted for quest + enrolled in main session
    should show has_enrollment with the main session in enrolled_in.

    Previously, filtering enrolled attendees to only the selected session type
    (e.g. "quest") would miss enrollments in other types (e.g. "main").
    """

    @pytest.mark.asyncio
    async def test_quest_waitlist_sees_main_session_enrollment(
        self,
        waitlist_service: WaitlistService,
        mock_repository: Mock,
        sample_persons: dict[int, Mock],
    ) -> None:
        """Camper waitlisted for quest, enrolled in main session -> has_enrollment.

        Bug: When filtering to 'quest' session types, fetch_sessions only returns quest
        sessions. Enrolled attendees are then filtered against this subset, so enrollment
        in a main session is invisible. The fix should fetch ALL session types for
        enrollment lookup, using the type filter only for waitlist filtering.
        """
        # Create sessions: one main, one quest
        main_session = create_mock_session(1001, "Session 1", 2026, "main")
        quest_session = create_mock_session(2001, "Teen Quest", 2026, "quest", start_date="2026-06-10")
        all_sessions = {1001: main_session, 2001: quest_session}

        # Mock fetch_sessions to respect type filtering (this is how the real repo works)
        async def mock_fetch_sessions(year: int, types: list[str]) -> dict[int, Mock]:
            return {k: v for k, v in all_sessions.items() if v.session_type in types}

        # Emma (101) waitlisted for quest, enrolled in main
        waitlisted_attendees = [
            create_mock_attendee(
                101,
                session_cm_id=quest_session.cm_id,
                session=quest_session,
                status="waitlisted",
                status_id=8,
            ),
        ]
        enrolled_attendees = [
            create_mock_attendee(
                101,
                session_cm_id=main_session.cm_id,
                session=main_session,
                status="enrolled",
                status_id=2,
            ),
        ]

        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: (
                waitlisted_attendees if status_filter == "waitlisted" else enrolled_attendees
            )
        )
        mock_repository.fetch_sessions = AsyncMock(side_effect=mock_fetch_sessions)
        mock_repository.fetch_persons.return_value = sample_persons
        mock_repository.fetch_status_history = AsyncMock(return_value=[])

        # Filter to quest sessions only (simulating "All Quests" dropdown)
        result = await waitlist_service.calculate_waitlist(year=2026, session_types=["quest"])

        # Person should show as has_enrollment (enrolled in main, even though filter is quest)
        assert result.waitlisted_has_enrollment == 1
        assert result.waitlisted_no_enrollment == 0

        # The session breakdown should show the main session in enrolled_in
        session_map = {s.session_cm_id: s for s in result.by_session}
        quest_breakdown = session_map[2001]
        assert quest_breakdown.has_enrollment == 1
        assert len(quest_breakdown.enrolled_in) == 1
        assert quest_breakdown.enrolled_in[0].session_cm_id == 1001
        assert quest_breakdown.enrolled_in[0].session_name == "Session 1"

    @pytest.mark.asyncio
    async def test_quest_waitlist_no_enrollment_anywhere(
        self,
        waitlist_service: WaitlistService,
        mock_repository: Mock,
        sample_persons: dict[int, Mock],
    ) -> None:
        """Camper waitlisted for quest with no enrollment anywhere -> no_enrollment."""
        quest_session = create_mock_session(2001, "Teen Quest", 2026, "quest", start_date="2026-06-10")

        async def mock_fetch_sessions(year: int, types: list[str]) -> dict[int, Mock]:
            all_s = {2001: quest_session}
            return {k: v for k, v in all_s.items() if v.session_type in types}

        waitlisted_attendees = [
            create_mock_attendee(
                101,
                session_cm_id=quest_session.cm_id,
                session=quest_session,
                status="waitlisted",
                status_id=8,
            ),
        ]

        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: waitlisted_attendees if status_filter == "waitlisted" else []
        )
        mock_repository.fetch_sessions = AsyncMock(side_effect=mock_fetch_sessions)
        mock_repository.fetch_persons.return_value = {101: sample_persons[101]}
        mock_repository.fetch_status_history = AsyncMock(return_value=[])

        result = await waitlist_service.calculate_waitlist(year=2026, session_types=["quest"])

        assert result.waitlisted_no_enrollment == 1
        assert result.waitlisted_has_enrollment == 0


# ============================================================================
# Bug B: Per-session deduplication for breakdown
# ============================================================================


class TestPerSessionDedup:
    """Bug fix: Person waitlisted in 2 sessions should contribute to BOTH
    session breakdowns, not just the first one processed.

    Previously, global dedup caused the second session to show 0 for both
    no_enrollment and has_enrollment while total (waitlisted) was correct.
    """

    @pytest.mark.asyncio
    async def test_person_waitlisted_two_sessions_both_show_counts(
        self,
        waitlist_service: WaitlistService,
        mock_repository: Mock,
        sample_sessions: dict[int, Mock],
        sample_persons: dict[int, Mock],
    ) -> None:
        """Person waitlisted in Session 1 AND Session 2 -> both session breakdowns show no_enrollment."""
        session1 = sample_sessions[1001]
        session2 = sample_sessions[1002]

        # Emma (101) waitlisted in BOTH sessions, not enrolled anywhere
        waitlisted_attendees = [
            create_mock_attendee(101, session_cm_id=session1.cm_id, session=session1, status="waitlisted", status_id=8),
            create_mock_attendee(101, session_cm_id=session2.cm_id, session=session2, status="waitlisted", status_id=8),
        ]

        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: waitlisted_attendees if status_filter == "waitlisted" else []
        )
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons
        mock_repository.fetch_status_history = AsyncMock(return_value=[])

        result = await waitlist_service.calculate_waitlist(year=2026)

        session_map = {s.session_cm_id: s for s in result.by_session}

        # BOTH sessions should show no_enrollment = 1
        assert session_map[1001].no_enrollment == 1
        assert session_map[1002].no_enrollment == 1

        # Both should show waitlisted = 1
        assert session_map[1001].waitlisted == 1
        assert session_map[1002].waitlisted == 1

        # Summary should still deduplicate: only 1 unique person
        assert result.total_waitlisted == 1
        assert result.waitlisted_no_enrollment == 1

    @pytest.mark.asyncio
    async def test_person_waitlisted_two_sessions_enrolled_in_third(
        self,
        waitlist_service: WaitlistService,
        mock_repository: Mock,
        sample_sessions: dict[int, Mock],
        sample_persons: dict[int, Mock],
    ) -> None:
        """Person waitlisted in 2 sessions + enrolled in 3rd -> both show has_enrollment with enrolled_in."""
        session1 = sample_sessions[1001]
        session2 = sample_sessions[1002]
        session2a = sample_sessions[1003]

        # Liam (102) waitlisted in Session 1 and Session 2, enrolled in Session 2a
        waitlisted_attendees = [
            create_mock_attendee(102, session_cm_id=session1.cm_id, session=session1, status="waitlisted", status_id=8),
            create_mock_attendee(102, session_cm_id=session2.cm_id, session=session2, status="waitlisted", status_id=8),
        ]
        enrolled_attendees = [
            create_mock_attendee(102, session_cm_id=session2a.cm_id, session=session2a, status="enrolled", status_id=2),
        ]

        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: (
                waitlisted_attendees if status_filter == "waitlisted" else enrolled_attendees
            )
        )
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons
        mock_repository.fetch_status_history = AsyncMock(return_value=[])

        result = await waitlist_service.calculate_waitlist(year=2026)

        session_map = {s.session_cm_id: s for s in result.by_session}

        # BOTH waitlisted sessions should show has_enrollment = 1
        assert session_map[1001].has_enrollment == 1
        assert session_map[1002].has_enrollment == 1

        # BOTH should have enrolled_in referencing Session 2a
        assert len(session_map[1001].enrolled_in) == 1
        assert session_map[1001].enrolled_in[0].session_cm_id == 1003
        assert len(session_map[1002].enrolled_in) == 1
        assert session_map[1002].enrolled_in[0].session_cm_id == 1003

        # Summary should still deduplicate: only 1 unique person
        assert result.total_waitlisted == 1
        assert result.waitlisted_has_enrollment == 1


# ============================================================================
# Bug 1: _filter_to_sessions lets everything through
# ============================================================================


class TestFilterToSessionsBug:
    """Bug: _filter_to_sessions has `or session_cmid in sessions` which
    lets ALL attendees through even when valid_session_ids is narrowed.

    When session_cm_id is set, valid_session_ids is narrowed to just that
    one session, but the `or sessions` clause matches everything in
    filtered_sessions (which contains all type-filtered sessions).
    """

    @pytest.mark.asyncio
    async def test_session_cm_id_filter_narrows_waitlist_counts(
        self,
        waitlist_service: WaitlistService,
        mock_repository: Mock,
        sample_sessions: dict[int, Mock],
        sample_persons: dict[int, Mock],
    ) -> None:
        """Filtering to Session 1 should only count waitlisted attendees in Session 1."""
        session1 = sample_sessions[1001]
        session2 = sample_sessions[1002]

        # Emma waitlisted in S1, Olivia waitlisted in S2
        waitlisted_attendees = [
            create_mock_attendee(101, session_cm_id=session1.cm_id, session=session1, status="waitlisted", status_id=8),
            create_mock_attendee(103, session_cm_id=session2.cm_id, session=session2, status="waitlisted", status_id=8),
        ]

        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: waitlisted_attendees if status_filter == "waitlisted" else []
        )
        mock_repository.fetch_sessions.return_value = sample_sessions
        wire_session_lineages(mock_repository, {2026: sample_sessions})
        mock_repository.fetch_persons.return_value = sample_persons
        mock_repository.fetch_status_history = AsyncMock(return_value=[])

        # Filter to Session 1 only
        result = await waitlist_service.calculate_waitlist(year=2026, picked=Picked(1001))

        # Should only count Emma (S1), NOT Olivia (S2)
        assert result.total_waitlisted == 1
        assert result.waitlisted_no_enrollment == 1

    @pytest.mark.asyncio
    async def test_session_cm_id_filter_narrows_session_breakdown(
        self,
        waitlist_service: WaitlistService,
        mock_repository: Mock,
        sample_sessions: dict[int, Mock],
        sample_persons: dict[int, Mock],
    ) -> None:
        """Session breakdown should only contain the filtered session."""
        session1 = sample_sessions[1001]
        session2 = sample_sessions[1002]

        waitlisted_attendees = [
            create_mock_attendee(101, session_cm_id=session1.cm_id, session=session1, status="waitlisted", status_id=8),
            create_mock_attendee(103, session_cm_id=session2.cm_id, session=session2, status="waitlisted", status_id=8),
        ]

        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: waitlisted_attendees if status_filter == "waitlisted" else []
        )
        mock_repository.fetch_sessions.return_value = sample_sessions
        wire_session_lineages(mock_repository, {2026: sample_sessions})
        mock_repository.fetch_persons.return_value = sample_persons
        mock_repository.fetch_status_history = AsyncMock(return_value=[])

        result = await waitlist_service.calculate_waitlist(year=2026, picked=Picked(1001))

        # by_session should only contain Session 1
        assert len(result.by_session) == 1
        assert result.by_session[0].session_cm_id == 1001


# ============================================================================
# Bug 2: Accepted/declined counts not session-filtered
# ============================================================================


class TestAcceptedDeclinedSessionFilter:
    """Bug: Accepted/declined history records are counted globally without
    checking valid_session_ids. When filtering to a specific session,
    accepted/declined numbers should only count transitions for that session.
    """

    @pytest.mark.asyncio
    async def test_accepted_filtered_by_session(
        self,
        waitlist_service: WaitlistService,
        mock_repository: Mock,
        sample_sessions: dict[int, Mock],
        sample_persons: dict[int, Mock],
    ) -> None:
        """Accepted count should only include transitions for the filtered session."""
        session1 = sample_sessions[1001]
        session2 = sample_sessions[1002]

        # Noah accepted from S1 waitlist, Ava accepted from S2 waitlist
        accepted_history = [
            create_mock_status_history(104, session1, sample_persons[104], "waitlisted", "enrolled"),
            create_mock_status_history(105, session2, sample_persons[105], "waitlisted", "enrolled"),
        ]

        mock_repository.fetch_attendees = AsyncMock(return_value=[])
        mock_repository.fetch_sessions.return_value = sample_sessions
        wire_session_lineages(mock_repository, {2026: sample_sessions})
        mock_repository.fetch_persons.return_value = sample_persons
        mock_repository.fetch_status_history = AsyncMock(
            side_effect=lambda year, old_status, new_statuses: accepted_history if new_statuses == ["enrolled"] else []
        )

        # Filter to Session 1 only
        result = await waitlist_service.calculate_waitlist(year=2026, picked=Picked(1001))

        # Should only count Noah (S1), NOT Ava (S2)
        assert result.total_accepted == 1

    @pytest.mark.asyncio
    async def test_declined_filtered_by_session(
        self,
        waitlist_service: WaitlistService,
        mock_repository: Mock,
        sample_sessions: dict[int, Mock],
        sample_persons: dict[int, Mock],
    ) -> None:
        """Declined count should only include transitions for the filtered session."""
        session1 = sample_sessions[1001]
        session2 = sample_sessions[1002]

        declined_history = [
            create_mock_status_history(103, session1, sample_persons[103], "waitlisted", "cancelled"),
            create_mock_status_history(101, session2, sample_persons[101], "waitlisted", "withdrawn"),
        ]

        declined_statuses = ["cancelled", "withdrawn", "dismissed"]
        mock_repository.fetch_attendees = AsyncMock(return_value=[])
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons
        wire_session_lineages(mock_repository, {2026: sample_sessions})
        mock_repository.fetch_status_history = AsyncMock(
            side_effect=lambda year, old_status, new_statuses: (
                declined_history if new_statuses == declined_statuses else []
            )
        )

        # Filter to Session 1 only
        result = await waitlist_service.calculate_waitlist(year=2026, picked=Picked(1001))

        # Should only count Olivia (S1), NOT Emma (S2)
        assert result.total_declined == 1

    @pytest.mark.asyncio
    async def test_accepted_declined_session_breakdown_filtered(
        self,
        waitlist_service: WaitlistService,
        mock_repository: Mock,
        sample_sessions: dict[int, Mock],
        sample_persons: dict[int, Mock],
    ) -> None:
        """Per-session accepted/declined breakdown should respect session filter."""
        session1 = sample_sessions[1001]
        session2 = sample_sessions[1002]

        accepted_history = [
            create_mock_status_history(104, session1, sample_persons[104], "waitlisted", "enrolled"),
            create_mock_status_history(105, session2, sample_persons[105], "waitlisted", "enrolled"),
        ]

        mock_repository.fetch_attendees = AsyncMock(return_value=[])
        mock_repository.fetch_sessions.return_value = sample_sessions
        wire_session_lineages(mock_repository, {2026: sample_sessions})
        mock_repository.fetch_persons.return_value = sample_persons
        mock_repository.fetch_status_history = AsyncMock(
            side_effect=lambda year, old_status, new_statuses: accepted_history if new_statuses == ["enrolled"] else []
        )

        # Filter to Session 1 only
        result = await waitlist_service.calculate_waitlist(year=2026, picked=Picked(1001))

        # by_session should only have Session 1 with accepted=1
        session_map = {s.session_cm_id: s for s in result.by_session}
        assert 1001 in session_map
        assert session_map[1001].accepted == 1
        # Session 2 should NOT appear in breakdown
        assert 1002 not in session_map


# ============================================================================
# Demographic Enrollment Split (grade/gender with no_enrollment/has_enrollment)
# ============================================================================


class TestDemographicEnrollmentSplit:
    """Test that grade and gender breakdowns include no_enrollment/has_enrollment counts.

    The _compute_demographics method should split each grade/gender bucket into
    persons who have other enrolled sessions vs those who don't.
    """

    @pytest.mark.asyncio
    async def test_grade_breakdown_includes_enrollment_split(
        self,
        waitlist_service: WaitlistService,
        mock_repository: Mock,
        sample_sessions: dict[int, Mock],
        sample_persons: dict[int, Mock],
    ) -> None:
        """Grade breakdown should have no_enrollment and has_enrollment counts."""
        session1 = sample_sessions[1001]
        session2 = sample_sessions[1002]
        # Emma (101, grade 5) waitlisted in S1, no enrollment
        # Liam (102, grade 6) waitlisted in S1, enrolled in S2
        waitlisted_attendees = [
            create_mock_attendee(101, session_cm_id=session1.cm_id, session=session1, status="waitlisted", status_id=8),
            create_mock_attendee(102, session_cm_id=session1.cm_id, session=session1, status="waitlisted", status_id=8),
        ]
        enrolled_attendees = [
            create_mock_attendee(102, session_cm_id=session2.cm_id, session=session2, status="enrolled", status_id=2),
        ]

        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: (
                waitlisted_attendees if status_filter == "waitlisted" else enrolled_attendees
            )
        )
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons

        result = await waitlist_service.calculate_waitlist(year=2026)

        grade_map = {g.grade: g for g in result.by_grade}
        # Emma: grade 5, no enrollment
        assert grade_map[5].no_enrollment == 1
        assert grade_map[5].has_enrollment == 0
        assert grade_map[5].count == 1
        # Liam: grade 6, has enrollment
        assert grade_map[6].no_enrollment == 0
        assert grade_map[6].has_enrollment == 1
        assert grade_map[6].count == 1

    @pytest.mark.asyncio
    async def test_gender_breakdown_includes_enrollment_split(
        self,
        waitlist_service: WaitlistService,
        mock_repository: Mock,
        sample_sessions: dict[int, Mock],
        sample_persons: dict[int, Mock],
    ) -> None:
        """Gender breakdown should have no_enrollment and has_enrollment counts."""
        session1 = sample_sessions[1001]
        session2 = sample_sessions[1002]
        # Emma (101, F) waitlisted in S1, no enrollment
        # Liam (102, M) waitlisted in S1, enrolled in S2
        waitlisted_attendees = [
            create_mock_attendee(101, session_cm_id=session1.cm_id, session=session1, status="waitlisted", status_id=8),
            create_mock_attendee(102, session_cm_id=session1.cm_id, session=session1, status="waitlisted", status_id=8),
        ]
        enrolled_attendees = [
            create_mock_attendee(102, session_cm_id=session2.cm_id, session=session2, status="enrolled", status_id=2),
        ]

        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: (
                waitlisted_attendees if status_filter == "waitlisted" else enrolled_attendees
            )
        )
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons

        result = await waitlist_service.calculate_waitlist(year=2026)

        gender_map = {g.gender: g for g in result.by_gender}
        # Emma: F, no enrollment
        assert gender_map["Girl/woman"].no_enrollment == 1
        assert gender_map["Girl/woman"].has_enrollment == 0
        assert gender_map["Girl/woman"].count == 1
        # Liam: M, has enrollment
        assert gender_map["Boy/man"].no_enrollment == 0
        assert gender_map["Boy/man"].has_enrollment == 1
        assert gender_map["Boy/man"].count == 1
        # Neither has an identity answer: both counted by the binary field, which the chart's note states (ruling 58)
        assert result.gender_fallback_count == 2

    @pytest.mark.asyncio
    async def test_mixed_enrollment_within_same_grade(
        self,
        waitlist_service: WaitlistService,
        mock_repository: Mock,
        sample_sessions: dict[int, Mock],
        sample_persons: dict[int, Mock],
    ) -> None:
        """Same grade has both enrolled and non-enrolled persons."""
        session1 = sample_sessions[1001]
        session2 = sample_sessions[1002]
        # Liam (102, grade 6) waitlisted, enrolled in S2
        # Ava (105, grade 6) waitlisted, no enrollment
        waitlisted_attendees = [
            create_mock_attendee(102, session_cm_id=session1.cm_id, session=session1, status="waitlisted", status_id=8),
            create_mock_attendee(105, session_cm_id=session1.cm_id, session=session1, status="waitlisted", status_id=8),
        ]
        enrolled_attendees = [
            create_mock_attendee(102, session_cm_id=session2.cm_id, session=session2, status="enrolled", status_id=2),
        ]

        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: (
                waitlisted_attendees if status_filter == "waitlisted" else enrolled_attendees
            )
        )
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons

        result = await waitlist_service.calculate_waitlist(year=2026)

        grade_map = {g.grade: g for g in result.by_grade}
        # Grade 6: Liam has enrollment, Ava does not
        assert grade_map[6].count == 2
        assert grade_map[6].no_enrollment == 1
        assert grade_map[6].has_enrollment == 1

    @pytest.mark.asyncio
    async def test_all_enrolled_edge_case(
        self,
        waitlist_service: WaitlistService,
        mock_repository: Mock,
        sample_sessions: dict[int, Mock],
        sample_persons: dict[int, Mock],
    ) -> None:
        """All waitlisted persons have enrollment -> no_enrollment is 0 for all."""
        session1 = sample_sessions[1001]
        session2 = sample_sessions[1002]
        # Emma (101) and Liam (102) both waitlisted in S1, both enrolled in S2
        waitlisted_attendees = [
            create_mock_attendee(101, session_cm_id=session1.cm_id, session=session1, status="waitlisted", status_id=8),
            create_mock_attendee(102, session_cm_id=session1.cm_id, session=session1, status="waitlisted", status_id=8),
        ]
        enrolled_attendees = [
            create_mock_attendee(101, session_cm_id=session2.cm_id, session=session2, status="enrolled", status_id=2),
            create_mock_attendee(102, session_cm_id=session2.cm_id, session=session2, status="enrolled", status_id=2),
        ]

        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: (
                waitlisted_attendees if status_filter == "waitlisted" else enrolled_attendees
            )
        )
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons

        result = await waitlist_service.calculate_waitlist(year=2026)

        for grade in result.by_grade:
            assert grade.no_enrollment == 0
            assert grade.has_enrollment == grade.count
        for gender in result.by_gender:
            assert gender.no_enrollment == 0
            assert gender.has_enrollment == gender.count

    @pytest.mark.asyncio
    async def test_none_enrolled_edge_case(
        self,
        waitlist_service: WaitlistService,
        mock_repository: Mock,
        sample_sessions: dict[int, Mock],
        sample_persons: dict[int, Mock],
    ) -> None:
        """No waitlisted persons have enrollment -> has_enrollment is 0 for all."""
        session1 = sample_sessions[1001]
        # Emma (101) and Liam (102) both waitlisted, neither enrolled
        waitlisted_attendees = [
            create_mock_attendee(101, session_cm_id=session1.cm_id, session=session1, status="waitlisted", status_id=8),
            create_mock_attendee(102, session_cm_id=session1.cm_id, session=session1, status="waitlisted", status_id=8),
        ]

        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: waitlisted_attendees if status_filter == "waitlisted" else []
        )
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons

        result = await waitlist_service.calculate_waitlist(year=2026)

        for grade in result.by_grade:
            assert grade.has_enrollment == 0
            assert grade.no_enrollment == grade.count
        for gender in result.by_gender:
            assert gender.has_enrollment == 0
            assert gender.no_enrollment == gender.count

    @pytest.mark.asyncio
    async def test_percentages_relative_to_total(
        self,
        waitlist_service: WaitlistService,
        mock_repository: Mock,
        sample_sessions: dict[int, Mock],
        sample_persons: dict[int, Mock],
    ) -> None:
        """Percentages should be relative to total waitlisted, not enrollment split."""
        session1 = sample_sessions[1001]
        session2 = sample_sessions[1002]
        # 3 waitlisted: Emma (grade 5), Liam (grade 6), Ava (grade 6)
        waitlisted_attendees = [
            create_mock_attendee(101, session_cm_id=session1.cm_id, session=session1, status="waitlisted", status_id=8),
            create_mock_attendee(102, session_cm_id=session1.cm_id, session=session1, status="waitlisted", status_id=8),
            create_mock_attendee(105, session_cm_id=session1.cm_id, session=session1, status="waitlisted", status_id=8),
        ]
        enrolled_attendees = [
            create_mock_attendee(102, session_cm_id=session2.cm_id, session=session2, status="enrolled", status_id=2),
        ]

        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: (
                waitlisted_attendees if status_filter == "waitlisted" else enrolled_attendees
            )
        )
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons

        result = await waitlist_service.calculate_waitlist(year=2026)

        grade_map = {g.grade: g for g in result.by_grade}
        # Grade 5: 1/3 = 33.3%
        assert grade_map[5].percentage == pytest.approx(33.3, abs=0.1)
        # Grade 6: 2/3 = 66.7%
        assert grade_map[6].percentage == pytest.approx(66.7, abs=0.1)


# ============================================================================
# Waitlist Duration Tests
# ============================================================================


def create_mock_attendee_with_dates(
    person_id: int,
    session: Mock,
    year: int = 2026,
    status: str = "enrolled",
    status_id: int = 2,
    enrollment_date: str | None = None,
    effective_date: str | None = None,
) -> Mock:
    """Create a mock attendee with enrollment_date and effective_date."""
    attendee = create_mock_attendee(
        person_id,
        session_cm_id=session.cm_id,
        year=year,
        status=status,
        status_id=status_id,
        session=session,
    )
    attendee.enrollment_date = enrollment_date
    attendee.effective_date = effective_date
    return attendee


class TestWaitlistDuration:
    """Tests for waitlist duration tracking (time between apply and accept/decline)."""

    @pytest.mark.asyncio
    async def test_accepted_waitlist_duration(self, waitlist_service, mock_repository, sample_sessions, sample_persons):
        """UC3: effective_date=Nov 18, enrollment_date=Feb 15 → 89 days."""
        session1 = sample_sessions[1001]

        # Person 101 was waitlisted, then accepted
        # effective_date = when they applied, enrollment_date = when accepted
        attendee = create_mock_attendee_with_dates(
            101, session1, status="enrolled", enrollment_date="2026-02-15", effective_date="2025-11-18"
        )

        history = [
            create_mock_status_history(
                101,
                session1,
                sample_persons[101],
                old_status="waitlisted",
                new_status="enrolled",
                detected_at="2026-02-15 20:00:00.000Z",
            ),
        ]

        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons
        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: [attendee] if status_filter == "enrolled" else []
        )
        mock_repository.fetch_status_history = AsyncMock(
            side_effect=lambda year, old_status=None, new_statuses=None: history if new_statuses == ["enrolled"] else []
        )

        result = await waitlist_service.calculate_waitlist(year=2026)

        assert result.avg_days_to_acceptance == pytest.approx(89.0, abs=1)
        assert result.median_days_to_acceptance == pytest.approx(89.0, abs=1)

    @pytest.mark.asyncio
    async def test_an_evening_acceptance_counts_to_its_west_coast_day(
        self, waitlist_service, mock_repository, sample_sessions, sample_persons
    ):
        """6pm Pacific on Feb 15 is Feb 16 in UTC. effective_date is a plain day at midnight UTC: 89 days, not 90."""
        session1 = sample_sessions[1001]
        attendee = create_mock_attendee_with_dates(
            101,
            session1,
            enrollment_date="2026-02-16 02:00:00.000Z",
            effective_date="2025-11-18 00:00:00.000Z",
        )
        history = [
            create_mock_status_history(
                101,
                session1,
                sample_persons[101],
                old_status="waitlisted",
                new_status="enrolled",
                detected_at="2026-02-16 02:10:00.000Z",
            ),
        ]
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons
        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: [attendee] if status_filter == "enrolled" else []
        )
        mock_repository.fetch_status_history = AsyncMock(
            side_effect=lambda year, old_status=None, new_statuses=None: history if new_statuses == ["enrolled"] else []
        )

        result = await waitlist_service.calculate_waitlist(year=2026)

        assert result.avg_days_to_acceptance == 89.0

    @pytest.mark.asyncio
    async def test_declined_waitlist_duration(self, waitlist_service, mock_repository, sample_sessions, sample_persons):
        """UC4: effective_date=Nov 20, enrollment_date=Mar 10 → 110 days.

        Declined persons have status cancelled/withdrawn/dismissed, so the attendee
        must be returned via the cancelled status_filter fetch, not the enrolled fetch.
        """
        session1 = sample_sessions[1001]

        attendee = create_mock_attendee_with_dates(
            102, session1, status="cancelled", enrollment_date="2026-03-10", effective_date="2025-11-20"
        )

        history = [
            create_mock_status_history(
                102,
                session1,
                sample_persons[102],
                old_status="waitlisted",
                new_status="cancelled",
                detected_at="2026-03-10 20:00:00.000Z",
            ),
        ]

        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons
        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: (
                [attendee] if isinstance(status_filter, list) and "cancelled" in status_filter else []
            )
        )
        mock_repository.fetch_status_history = AsyncMock(
            side_effect=lambda year, old_status=None, new_statuses=None: (
                history if new_statuses and "cancelled" in new_statuses else []
            )
        )

        result = await waitlist_service.calculate_waitlist(year=2026)

        assert result.avg_days_to_decline == pytest.approx(110.0, abs=1)
        assert result.median_days_to_decline == pytest.approx(110.0, abs=1)

    @pytest.mark.asyncio
    async def test_waitlist_duration_missing_effective_date(
        self, waitlist_service, mock_repository, sample_sessions, sample_persons
    ):
        """Skip records without effective_date — duration stats are None."""
        session1 = sample_sessions[1001]

        # No effective_date set
        attendee = create_mock_attendee_with_dates(
            101, session1, status="enrolled", enrollment_date="2026-02-15", effective_date=None
        )

        history = [
            create_mock_status_history(
                101, session1, sample_persons[101], old_status="waitlisted", new_status="enrolled"
            ),
        ]

        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons
        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: [attendee] if status_filter == "enrolled" else []
        )
        mock_repository.fetch_status_history = AsyncMock(
            side_effect=lambda year, old_status=None, new_statuses=None: history if new_statuses == ["enrolled"] else []
        )

        result = await waitlist_service.calculate_waitlist(year=2026)

        assert result.avg_days_to_acceptance is None
        assert result.median_days_to_acceptance is None

    @pytest.mark.asyncio
    async def test_waitlist_duration_stats(self, waitlist_service, mock_repository, sample_sessions, sample_persons):
        """Avg/median computed correctly with multiple accepted records."""
        session1 = sample_sessions[1001]

        # Two accepted: 89 days and 120 days
        att1 = create_mock_attendee_with_dates(
            101,
            session1,
            status="enrolled",
            enrollment_date="2026-02-15",
            effective_date="2025-11-18",  # 89 days
        )
        att2 = create_mock_attendee_with_dates(
            102,
            session1,
            status="enrolled",
            enrollment_date="2026-03-18",
            effective_date="2025-11-18",  # 120 days
        )

        history = [
            create_mock_status_history(
                101,
                session1,
                sample_persons[101],
                old_status="waitlisted",
                new_status="enrolled",
                detected_at="2026-02-15 20:00:00.000Z",
            ),
            create_mock_status_history(
                102,
                session1,
                sample_persons[102],
                old_status="waitlisted",
                new_status="enrolled",
                detected_at="2026-03-18 20:00:00.000Z",
            ),
        ]

        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons
        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: [att1, att2] if status_filter == "enrolled" else []
        )
        mock_repository.fetch_status_history = AsyncMock(
            side_effect=lambda year, old_status=None, new_statuses=None: history if new_statuses == ["enrolled"] else []
        )

        result = await waitlist_service.calculate_waitlist(year=2026)

        # avg of 89 and 120 = 104.5
        assert result.avg_days_to_acceptance == pytest.approx(104.5, abs=1)
        # median of [89, 120] = 104.5
        assert result.median_days_to_acceptance == pytest.approx(104.5, abs=1)


class TestWaitReadsItsOwnSession:
    """The wait is counted on the session the offer was for, however many other sessions the camper holds."""

    @staticmethod
    def _wire(repo: Mock, sessions: dict[int, Mock], records: list[Mock], history: list[Mock]) -> None:
        repo.fetch_sessions = AsyncMock(
            side_effect=lambda year, types=None: {k: s for k, s in sessions.items() if s.session_type in types}
        )
        repo.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: [
                r
                for r in records
                if r.status in (status_filter if isinstance(status_filter, list) else [status_filter])
            ]
        )
        repo.fetch_status_history = AsyncMock(
            side_effect=lambda year, old_status=None, new_statuses=None: [
                h for h in history if h.new_status in new_statuses
            ]
        )

    @pytest.mark.asyncio
    @pytest.mark.parametrize("other_status", ["enrolled", "cancelled", "waitlisted"])
    async def test_an_accepted_camper_in_another_session_too(
        self, waitlist_service, mock_repository, sample_sessions, sample_persons, other_status
    ):
        offered = create_mock_attendee_with_dates(
            101, sample_sessions[1001], enrollment_date="2026-02-15", effective_date="2026-02-05"
        )
        other = create_mock_attendee_with_dates(
            101,
            sample_sessions[1002],
            status=other_status,
            enrollment_date="2026-03-20",
            effective_date="2025-11-18",
        )
        change = create_mock_status_history(
            101, sample_sessions[1001], None, "waitlisted", "enrolled", "2026-02-15 20:00:00.000Z"
        )
        # Whichever record is read last
        for records in ([offered, other], [other, offered]):
            self._wire(mock_repository, sample_sessions, records, [change])

            result = await waitlist_service.calculate_waitlist(year=2026)

            assert (result.avg_days_to_acceptance, result.median_days_to_acceptance) == (10.0, 10)

    @pytest.mark.asyncio
    async def test_a_declined_camper_enrolled_in_another_session(
        self, waitlist_service, mock_repository, sample_sessions
    ):
        records = [
            create_mock_attendee_with_dates(
                101, sample_sessions[1002], enrollment_date="2026-03-20", effective_date="2025-11-18"
            ),
            create_mock_attendee_with_dates(
                101,
                sample_sessions[1001],
                status="withdrawn",
                enrollment_date="2026-02-15",
                effective_date="2026-02-05",
            ),
            create_mock_attendee_with_dates(
                101,
                sample_sessions[1003],
                status="cancelled",
                enrollment_date="2026-05-01",
                effective_date="2025-12-01",
            ),
        ]
        change = create_mock_status_history(
            101, sample_sessions[1001], None, "waitlisted", "withdrawn", "2026-02-15 20:00:00.000Z"
        )
        self._wire(mock_repository, sample_sessions, records, [change])

        result = await waitlist_service.calculate_waitlist(year=2026)

        assert (result.avg_days_to_decline, result.median_days_to_decline) == (10.0, 10)

    @pytest.mark.asyncio
    async def test_a_declined_teen_has_a_wait(self, waitlist_service, mock_repository, sample_sessions):
        teens = create_mock_session(4000, "Teen Leaders", 2026, "tli")
        sessions = {**sample_sessions, 4000: teens}
        record = create_mock_attendee_with_dates(
            101, teens, status="cancelled", enrollment_date="2026-02-15", effective_date="2026-02-05"
        )
        change = create_mock_status_history(101, teens, None, "waitlisted", "cancelled", "2026-02-15 20:00:00.000Z")
        self._wire(mock_repository, sessions, [record], [change])

        result = await waitlist_service.calculate_waitlist(year=2026, session_types=["scit", "tli"])

        assert result.total_declined == 1
        assert result.avg_days_to_decline == 10.0

    @pytest.mark.asyncio
    async def test_an_accepted_camper_who_later_cancelled_waited_until_the_offer(
        self, waitlist_service, mock_repository, sample_sessions
    ):
        """Cancelling moved the record's own date, so the wait ends on the day the change was seen."""
        record = create_mock_attendee_with_dates(
            101,
            sample_sessions[1001],
            status="cancelled",
            enrollment_date="2026-05-01 19:00:00.000Z",
            effective_date="2026-02-05",
        )
        change = create_mock_status_history(
            101, sample_sessions[1001], None, "waitlisted", "enrolled", detected_at="2026-02-16 02:00:00.000Z"
        )
        self._wire(mock_repository, sample_sessions, [record], [change])

        result = await waitlist_service.calculate_waitlist(year=2026)

        assert result.avg_days_to_acceptance == 10.0

    @pytest.mark.asyncio
    @pytest.mark.parametrize(("answer", "wait"), [("enrolled", "acceptance"), ("cancelled", "decline")])
    async def test_a_camper_who_left_and_came_back_waited_until_the_first_answer(
        self, waitlist_service, mock_repository, sample_sessions, answer, wait
    ):
        """The record reads as it did on the answer, but its own date is the day it came back to that status."""
        record = create_mock_attendee_with_dates(
            101,
            sample_sessions[1001],
            status=answer,
            enrollment_date="2026-05-01 19:00:00.000Z",
            effective_date="2026-02-05",
        )
        change = create_mock_status_history(
            101, sample_sessions[1001], None, "waitlisted", answer, detected_at="2026-02-16 02:00:00.000Z"
        )
        self._wire(mock_repository, sample_sessions, [record], [change])

        result = await waitlist_service.calculate_waitlist(year=2026)

        assert getattr(result, f"avg_days_to_{wait}") == 10.0

    @pytest.mark.asyncio
    async def test_a_camper_accepted_twice_counts_once_by_the_first_offer(
        self, waitlist_service, mock_repository, sample_sessions
    ):
        first, second = sample_sessions[1001], sample_sessions[1002]
        records = [
            create_mock_attendee_with_dates(101, first, enrollment_date="2026-02-15", effective_date="2026-02-05"),
            create_mock_attendee_with_dates(101, second, enrollment_date="2026-04-06", effective_date="2026-02-05"),
        ]
        changes = [
            create_mock_status_history(101, second, None, "waitlisted", "enrolled", "2026-04-06 20:00:00.000Z"),
            create_mock_status_history(101, first, None, "waitlisted", "enrolled", "2026-02-15 20:00:00.000Z"),
        ]
        self._wire(mock_repository, sample_sessions, records, changes)

        result = await waitlist_service.calculate_waitlist(year=2026)

        assert (result.total_accepted, result.avg_days_to_acceptance) == (1, 10.0)

    @pytest.mark.asyncio
    @pytest.mark.parametrize(("waitlisted_for", "types"), [(1001, None), (4001, ["scit", "tli"])])
    async def test_a_teen_program_someone_is_enrolled_in_goes_by_its_name(
        self, waitlist_service, mock_repository, sample_sessions, waitlisted_for, types
    ):
        sessions = {
            **sample_sessions,
            4000: create_mock_session(4000, "Teen Leaders", 2026, "tli"),
            4001: create_mock_session(4001, "Counselors in Training", 2026, "scit"),
        }
        records = [
            create_mock_attendee_with_dates(101, sessions[waitlisted_for], status="waitlisted"),
            create_mock_attendee_with_dates(101, sessions[4000]),
        ]
        self._wire(mock_repository, sessions, records, [])

        result = await waitlist_service.calculate_waitlist(year=2026, session_types=types)

        assert [(e.session_cm_id, e.session_name) for e in result.by_session[0].enrolled_in] == [(4000, "Teen Leaders")]


class TestFamilyCampIsNotEnrolledAtCamp:
    """Family Camp must NOT count as "enrolled at camp" for the waitlist split.

    The waitlist metrics track the CAMPER journey through summer. A camper on a
    summer waitlist whose only enrollment is a Family Camp weekend has no summer
    placement, so they read as "waitlisted, no enrollment" — Family Camp is a
    separate program, not a summer session they hold.

    The waitlist half of the owner ruling made on 2026-08-18 after #2435 shipped
    the opposite behaviour in both services and was reverted. The cancellation
    half is pinned by TestFamilyCampIsNotStillAttending in
    test_cancellation_service.py. Teen programs (SCIT/TLI) are summer and ARE
    folded into the enrollment lookup; Family Camp is not. Do not add `family`
    to `enrollment_session_ids` without a new ruling.
    """

    @pytest.mark.asyncio
    async def test_summer_waitlist_with_only_family_camp_is_no_enrollment(
        self,
        waitlist_service: WaitlistService,
        mock_repository: Mock,
        sample_persons: dict[int, Mock],
    ) -> None:
        session1 = create_mock_session(1001, "Session 1", 2026, "main")
        family_weekend = create_mock_session(3001, "Fall Family Camp", 2026, "family", "2026-09-11", "2026-09-13")
        all_sessions = {1001: session1, 3001: family_weekend}

        # The real repository filters by type, so a lookup that asked for
        # `family` would find the weekend — which is exactly what must not happen.
        async def fetch_sessions(year: int, types: list[str] | None = None) -> dict[int, Mock]:
            return {k: v for k, v in all_sessions.items() if v.session_type in (types or [])}

        # Noah is on the Session 1 waitlist; his only enrollment is a Family Camp weekend.
        waitlisted = [
            create_mock_attendee(104, session_cm_id=1001, session=session1, status="waitlisted", status_id=8),
        ]
        enrolled = [
            create_mock_attendee(104, session_cm_id=3001, session=family_weekend, status="enrolled", status_id=2),
        ]

        mock_repository.fetch_sessions = AsyncMock(side_effect=fetch_sessions)
        mock_repository.fetch_persons.return_value = sample_persons
        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: waitlisted if status_filter == "waitlisted" else enrolled
        )
        mock_repository.fetch_status_history = AsyncMock(return_value=[])

        result = await waitlist_service.calculate_waitlist(year=2026)

        assert result.waitlisted_no_enrollment == 1
        assert result.waitlisted_has_enrollment == 0


# ============================================================================
# One session resolver (#3208): single pick keeps AG cabins, teens are window-gated
# ============================================================================


def _typed_fetch_sessions(all_sessions: dict[int, Mock]) -> Any:
    """A fetch_sessions fake that filters by type, like the real repository."""

    async def fetch_sessions(year: int, types: list[str] | None = None) -> dict[int, Mock]:
        return {k: v for k, v in all_sessions.items() if v.session_type in (types or [])}

    return fetch_sessions


def _waitlisted_repo(
    mock_repository: Mock,
    all_sessions: dict[int, Mock],
    waitlisted: list[Mock],
    lineage_rows: tuple[LineageRow, ...] = (),
) -> None:
    mock_repository.fetch_sessions = AsyncMock(side_effect=_typed_fetch_sessions(all_sessions))
    wire_session_lineages(mock_repository, {2026: all_sessions}, lineage_rows)
    mock_repository.fetch_attendees = AsyncMock(
        side_effect=lambda year, status_filter=None: waitlisted if status_filter == "waitlisted" else []
    )
    mock_repository.fetch_status_history = AsyncMock(return_value=[])


# TLI's parts this season, as lineage rows built in-test (session lineages PR2).
_TLI_ROWS = (
    LineageRow(2026, 9100010, "TLI:teen-leaders"),
    LineageRow(2026, 9100011, "TLI:teen-leaders", role="part"),
    LineageRow(2026, 9100012, "TLI:teen-leaders", role="part"),
)


class TestSessionResolverScope:
    @pytest.mark.asyncio
    async def test_single_session_includes_ag_children(
        self,
        waitlist_service: WaitlistService,
        mock_repository: Mock,
        sample_sessions: dict[int, Mock],
        sample_persons: dict[int, Mock],
    ) -> None:
        """Picking Session 1 counts its AG cabin's waitlist too, folded into Session 1."""
        main_session = sample_sessions[1001]
        ag_session = sample_sessions[1004]  # AG Session 1, parent_id=1001
        waitlisted = [
            create_mock_attendee(101, session_cm_id=1001, session=main_session, status="waitlisted", status_id=8),
            create_mock_attendee(102, session_cm_id=1004, session=ag_session, status="waitlisted", status_id=8),
        ]
        _waitlisted_repo(mock_repository, sample_sessions, waitlisted)
        mock_repository.fetch_persons.return_value = sample_persons

        result = await waitlist_service.calculate_waitlist(year=2026, picked=Picked(1001))

        assert result.total_waitlisted == 2
        assert [(s.session_cm_id, s.waitlisted) for s in result.by_session] == [(1001, 2)]

    @pytest.mark.asyncio
    async def test_a_pick_of_one_tli_part_counts_every_part_of_its_season(
        self, waitlist_service: WaitlistService, mock_repository: Mock, sample_persons: dict[int, Mock]
    ) -> None:
        """TLI is one program (2026-10-14 ruling): a pick of any part scopes to every part at that position."""
        sessions = {
            9100061: create_mock_session(9100061, "Session 1", 2026, "main", "2026-06-15", "2026-08-10"),
            9100010: create_mock_session(9100010, "Teen Leaders", 2026, "tli", "2026-06-20", "2026-07-20"),
            9100011: create_mock_session(9100011, "Teen Leaders North", 2026, "tli", "2026-06-20", "2026-07-20"),
            9100012: create_mock_session(9100012, "Teen Leaders South", 2026, "tli", "2026-06-20", "2026-07-20"),
        }
        waitlisted = [
            create_mock_attendee(101, session_cm_id=9100011, session=sessions[9100011], status="waitlisted"),
            create_mock_attendee(102, session_cm_id=9100012, session=sessions[9100012], status="waitlisted"),
        ]
        _waitlisted_repo(mock_repository, sessions, waitlisted, _TLI_ROWS)
        mock_repository.fetch_persons.return_value = sample_persons

        result = await waitlist_service.calculate_waitlist(year=2026, session_types=["tli"], picked=Picked(9100011))

        assert result.total_waitlisted == 2

    @pytest.mark.asyncio
    async def test_offseason_teen_sessions_excluded_by_summer_window(
        self,
        waitlist_service: WaitlistService,
        mock_repository: Mock,
        sample_persons: dict[int, Mock],
    ) -> None:
        """A fall 'Family Camp CIT' typed scit is not a summer teen session."""
        main_session = create_mock_session(1001, "Session 1", 2026, "main", "2026-06-15", "2026-07-05")
        summer_scit = create_mock_session(2001, "SCIT", 2026, "scit", "2026-06-15", "2026-07-05")
        fall_scit = create_mock_session(2002, "Family Camp CIT", 2026, "scit", "2026-09-11", "2026-09-13")
        all_sessions = {1001: main_session, 2001: summer_scit, 2002: fall_scit}
        waitlisted = [
            create_mock_attendee(101, session_cm_id=2001, session=summer_scit, status="waitlisted", status_id=8),
            create_mock_attendee(102, session_cm_id=2002, session=fall_scit, status="waitlisted", status_id=8),
        ]
        _waitlisted_repo(mock_repository, all_sessions, waitlisted)
        mock_repository.fetch_persons.return_value = sample_persons

        result = await waitlist_service.calculate_waitlist(year=2026, session_types=["scit", "tli"])

        assert result.total_waitlisted == 1
        assert [s.session_cm_id for s in result.by_session] == [2001]

    @pytest.mark.asyncio
    async def test_family_adult_and_bmitzvah_never_enter_summer_numbers(
        self,
        waitlist_service: WaitlistService,
        mock_repository: Mock,
        sample_sessions: dict[int, Mock],
        sample_persons: dict[int, Mock],
    ) -> None:
        """Family Camp / adult / B*Mitzvah sessions and attendees leave summer outputs unchanged."""
        main_session = sample_sessions[1001]
        summer_waitlisted = [
            create_mock_attendee(101, session_cm_id=1001, session=main_session, status="waitlisted", status_id=8),
        ]
        _waitlisted_repo(mock_repository, sample_sessions, summer_waitlisted)
        mock_repository.fetch_persons.return_value = sample_persons
        baseline = await waitlist_service.calculate_waitlist(year=2026)

        family = create_mock_session(3001, "Fall Family Camp", 2026, "family", "2026-09-11", "2026-09-13")
        adult = create_mock_session(3002, "Adult Weekend", 2026, "adult", "2026-06-20", "2026-06-22")
        bmitzvah = create_mock_session(3003, "B*Mitzvah Weekend", 2026, "bmitzvah", "2026-06-20", "2026-06-22")
        with_extras = {**sample_sessions, 3001: family, 3002: adult, 3003: bmitzvah}
        waitlisted = summer_waitlisted + [
            create_mock_attendee(102 + i, session_cm_id=s.cm_id, session=s, status="waitlisted", status_id=8)
            for i, s in enumerate((family, adult, bmitzvah))
        ]
        _waitlisted_repo(mock_repository, with_extras, waitlisted)

        result = await waitlist_service.calculate_waitlist(year=2026)

        assert result.model_dump() == baseline.model_dump()

        family_only = await waitlist_service.calculate_waitlist(year=2026, session_types=["family"])
        assert family_only.total_waitlisted == 0
        assert family_only.by_session == []


# ============================================================================
# One row per program (#3550): a row counts each person once, like the summary
# ============================================================================

_ROUTE_ROWS = (
    LineageRow(2026, 9100021, "TEEN:quest", role="part"),
    LineageRow(2026, 9100022, "TEEN:quest", role="part"),
)


def _program_sessions() -> dict[int, Mock]:
    return {
        9100061: create_mock_session(9100061, "Session 1", 2026, "main", "2026-06-15", "2026-08-10"),
        9100021: create_mock_session(9100021, "Quest North", 2026, "tli", "2026-06-20", "2026-07-20"),
        9100022: create_mock_session(9100022, "Quest South", 2026, "tli", "2026-06-20", "2026-07-20"),
        9100031: create_mock_session(9100031, "Session 2", 2026, "main", "2026-06-15", "2026-07-05"),
        9100032: create_mock_session(
            9100032, "AG Session 2", 2026, "ag", "2026-06-15", "2026-07-05", parent_id=9100031
        ),
    }


def _wire_program(
    mock_repository: Mock,
    sessions: dict[int, Mock],
    waitlisted: list[Mock],
    enrolled: list[Mock],
    history: tuple[Any, ...] = (),
) -> None:
    async def fetch_sessions(year: int, types: list[str] | None = None) -> dict[int, Mock]:
        return {k: v for k, v in sessions.items() if v.session_type in (types or [])}

    mock_repository.fetch_sessions = AsyncMock(side_effect=fetch_sessions)
    wire_session_lineages(mock_repository, {2026: sessions}, _ROUTE_ROWS)
    mock_repository.fetch_attendees = AsyncMock(
        side_effect=lambda year, status_filter=None: (
            waitlisted if status_filter == "waitlisted" else enrolled if status_filter == "enrolled" else []
        )
    )
    mock_repository.fetch_status_history = AsyncMock(
        side_effect=lambda year, old_status=None, new_statuses=None: (
            list(history) if new_statuses == ["enrolled"] else []
        )
    )


def _att(pid: int, sessions: dict[int, Mock], cm_id: int, status: str, status_id: int) -> Mock:
    return create_mock_attendee(pid, session_cm_id=cm_id, session=sessions[cm_id], status=status, status_id=status_id)


class TestOneRowPerProgram:
    @pytest.mark.asyncio
    async def test_a_person_waitlisted_in_two_parts_counts_once_on_one_row(
        self, waitlist_service: WaitlistService, mock_repository: Mock, sample_persons: dict[int, Mock]
    ) -> None:
        sessions = _program_sessions()
        waitlisted = [
            _att(101, sessions, 9100021, "waitlisted", 8),
            _att(101, sessions, 9100022, "waitlisted", 8),
            _att(102, sessions, 9100022, "waitlisted", 8),
        ]
        enrolled = [_att(101, sessions, 9100061, "enrolled", 2)]
        accepted = Mock()
        accepted.person_id = 102
        accepted.expand = {"session": sessions[9100021]}
        accepted_again = Mock()
        accepted_again.person_id = 102
        accepted_again.expand = {"session": sessions[9100022]}
        _wire_program(mock_repository, sessions, waitlisted, enrolled, history=(accepted, accepted_again))
        mock_repository.fetch_persons.return_value = sample_persons

        result = await waitlist_service.calculate_waitlist(year=2026, session_types=["tli"])

        assert result.total_waitlisted == 2
        rows = [
            (s.session_cm_id, s.waitlisted, s.has_enrollment, s.no_enrollment, s.accepted, s.declined)
            for s in result.by_session
        ]
        assert rows == [(9100021, 2, 1, 1, 1, 0)]
        assert [(e.session_cm_id, e.count) for e in result.by_session[0].enrolled_in] == [(9100061, 1)]

    @pytest.mark.asyncio
    async def test_a_person_waitlisted_in_an_ag_cabin_and_its_parent_counts_once(
        self, waitlist_service: WaitlistService, mock_repository: Mock, sample_persons: dict[int, Mock]
    ) -> None:
        sessions = _program_sessions()
        waitlisted = [_att(101, sessions, 9100031, "waitlisted", 8), _att(101, sessions, 9100032, "waitlisted", 8)]
        _wire_program(mock_repository, sessions, waitlisted, [])
        mock_repository.fetch_persons.return_value = sample_persons

        result = await waitlist_service.calculate_waitlist(year=2026, session_types=["main", "ag"])

        assert [(s.session_cm_id, s.waitlisted, s.no_enrollment) for s in result.by_session] == [(9100031, 1, 1)]
