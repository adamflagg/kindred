"""
Unit tests for cancellation timing and session swap detection.

Tests verify:
- Session swap detection (cancel Session A, enrolled anywhere in the season, no time window: decision 46)
- True departure detection (cancel with no other enrollment)
- Time-to-cancellation calculation (days between effective_date and enrollment_date)
- Time-to-cancellation distribution buckets
- Registration month breakdown (cancellations grouped by effective_date month)
"""

from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock

import pytest

from api.services.cancellation_service import CancellationService
from api.utils.session_metrics import Picked
from bunking.session_lineage import LineageRow
from tests.unit.api.conftest import (
    create_mock_attendee,
    create_mock_person,
    create_mock_session,
    wire_day_applied,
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
    """Create a mock MetricsRepository."""
    repo = Mock()
    repo.fetch_attendees = AsyncMock(return_value=[])
    repo.fetch_persons = AsyncMock(return_value={})
    repo.fetch_sessions = AsyncMock(return_value={})
    repo.fetch_status_history = AsyncMock(return_value=[])
    # The session lineage reads (by-session rows put a program's parts on one row); tests that need rows wire them.
    repo.fetch_session_lineage_rows = AsyncMock(return_value=[])
    repo.fetch_lineage_sessions = AsyncMock(return_value=[])
    wire_day_applied(repo)
    return repo


@pytest.fixture
def cancellation_service(mock_repository):
    """Create a CancellationService with mock repository."""
    return CancellationService(mock_repository)


@pytest.fixture
def sample_sessions() -> dict[int, Mock]:
    """Sample sessions for 2026."""
    return {
        1001: create_mock_session(1001, "Session 1", 2026, "main", "2026-06-15", "2026-07-05"),
        1002: create_mock_session(1002, "Session 2", 2026, "main", "2026-07-06", "2026-07-26"),
        1003: create_mock_session(1003, "Session 3", 2026, "main", "2026-07-27", "2026-08-16"),
    }


@pytest.fixture
def sample_persons() -> dict[int, Mock]:
    """Sample persons."""
    return {
        101: create_mock_person(101, "Emma", "Johnson", "F", 5, years_at_camp=1),
        102: create_mock_person(102, "Liam", "Garcia", "M", 6, years_at_camp=3),
        103: create_mock_person(103, "Olivia", "Chen", "F", 7, years_at_camp=2),
        104: create_mock_person(104, "Noah", "Williams", "M", 5, years_at_camp=1),
        105: create_mock_person(105, "Ava", "Brown", "F", 6, years_at_camp=2),
    }


# ============================================================================
# Session Swap Detection Tests
# ============================================================================


class TestSessionSwapDetection:
    """Tests for session swap detection in cancellation metrics."""

    @pytest.mark.asyncio
    async def test_session_swap_detection_same_day(
        self, cancellation_service, mock_repository, sample_sessions, sample_persons
    ):
        """Cancel from Session 1, enroll in Session 2 same PostDate → flagged as session swap."""
        session1 = sample_sessions[1001]
        session2 = sample_sessions[1002]

        # Emma cancelled from Session 1 and enrolled in Session 2 same day
        cancelled = [
            create_mock_attendee(
                101,
                session_cm_id=session1.cm_id,
                session=session1,
                status="cancelled",
                enrollment_date="2026-02-15",
                effective_date="2025-11-10",
            ),
        ]
        enrolled = [
            create_mock_attendee(
                101,
                session_cm_id=session2.cm_id,
                session=session2,
                status="enrolled",
                enrollment_date="2026-02-15",
                effective_date="2025-11-10",
            ),
        ]

        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons
        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: (
                cancelled if status_filter == ["cancelled", "withdrawn", "dismissed"] else enrolled
            )
        )
        # No status transitions for prior status — just need the main flow
        mock_repository.fetch_status_history = AsyncMock(return_value=[])

        result = await cancellation_service.calculate_cancellations(year=2026)

        assert result.session_swap_count == 1
        assert result.true_departure_count == 0

    @pytest.mark.asyncio
    async def test_session_swap_detection_one_day_offset(
        self, cancellation_service, mock_repository, sample_sessions, sample_persons
    ):
        """1-day window between cancel and enroll still flagged as session swap."""
        session1 = sample_sessions[1001]
        session2 = sample_sessions[1002]

        cancelled = [
            create_mock_attendee(
                101,
                session_cm_id=session1.cm_id,
                session=session1,
                status="cancelled",
                enrollment_date="2026-02-15",
                effective_date="2025-11-10",
            ),
        ]
        enrolled = [
            create_mock_attendee(
                101,
                session_cm_id=session2.cm_id,
                session=session2,
                status="enrolled",
                enrollment_date="2026-02-16",
                effective_date="2025-11-10",
            ),
        ]

        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons
        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: (
                cancelled if status_filter == ["cancelled", "withdrawn", "dismissed"] else enrolled
            )
        )
        mock_repository.fetch_status_history = AsyncMock(return_value=[])

        result = await cancellation_service.calculate_cancellations(year=2026)

        assert result.session_swap_count == 1
        assert result.true_departure_count == 0

    @pytest.mark.asyncio
    async def test_session_swap_vs_true_departure(
        self, cancellation_service, mock_repository, sample_sessions, sample_persons
    ):
        """No enrolled records for a cancelled person → true departure."""
        session1 = sample_sessions[1001]

        cancelled = [
            create_mock_attendee(
                101,
                session_cm_id=session1.cm_id,
                session=session1,
                status="cancelled",
                enrollment_date="2026-02-15",
                effective_date="2025-11-10",
            ),
        ]
        # No enrolled attendees at all
        enrolled: list[Mock] = []

        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons
        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: (
                cancelled if status_filter == ["cancelled", "withdrawn", "dismissed"] else enrolled
            )
        )
        mock_repository.fetch_status_history = AsyncMock(return_value=[])

        result = await cancellation_service.calculate_cancellations(year=2026)

        assert result.session_swap_count == 0
        assert result.true_departure_count == 1

    @pytest.mark.asyncio
    async def test_a_late_re_enrollment_is_a_swap_not_a_departure(
        self, cancellation_service, mock_repository, sample_sessions, sample_persons
    ):
        """Decision 46 (#3207): no time window. Cancelling Session 1 and enrolling in
        Session 2 thirty days later is a swap: the camper is still coming this summer."""
        session1 = sample_sessions[1001]
        session2 = sample_sessions[1002]
        cancelled = [
            create_mock_attendee(
                101,
                session_cm_id=session1.cm_id,
                session=session1,
                status="cancelled",
                enrollment_date="2026-02-15",
                effective_date="2025-11-10",
            ),
        ]
        enrolled = [
            create_mock_attendee(
                101,
                session_cm_id=session2.cm_id,
                session=session2,
                status="enrolled",
                enrollment_date="2026-03-17",
                effective_date="2025-11-10",
            ),
        ]
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons
        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: (
                cancelled if status_filter == ["cancelled", "withdrawn", "dismissed"] else enrolled
            )
        )

        result = await cancellation_service.calculate_cancellations(year=2026)

        assert result.session_swap_count == 1
        assert result.true_departure_count == 0

    @pytest.mark.asyncio
    async def test_swaps_and_departures_split_exactly_like_still_enrolled(
        self, cancellation_service, mock_repository, sample_sessions, sample_persons
    ):
        """A swap is any cancelled camper with an enrolled record in the season, even one
        whose dates are missing, so swaps == still enrolled and departures == not enrolled."""
        s1, s2, s3 = sample_sessions[1001], sample_sessions[1002], sample_sessions[1003]
        cancelled = [
            create_mock_attendee(101, session_cm_id=s1.cm_id, session=s1, status="cancelled", enrollment_date=None),
            create_mock_attendee(
                102, session_cm_id=s1.cm_id, session=s1, status="withdrawn", enrollment_date="2026-01-05"
            ),
            create_mock_attendee(
                103, session_cm_id=s2.cm_id, session=s2, status="cancelled", enrollment_date="2026-04-01"
            ),
        ]
        enrolled = [
            create_mock_attendee(101, session_cm_id=s2.cm_id, session=s2, status="enrolled", enrollment_date=None),
            create_mock_attendee(
                102, session_cm_id=s3.cm_id, session=s3, status="enrolled", enrollment_date="2026-05-30"
            ),
        ]
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons
        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: (
                cancelled if status_filter == ["cancelled", "withdrawn", "dismissed"] else enrolled
            )
        )

        result = await cancellation_service.calculate_cancellations(year=2026)

        assert result.session_swap_count == result.has_other_sessions == 2
        assert result.true_departure_count == result.no_other_sessions == 1


# ============================================================================
# Time-to-Cancellation Tests
# ============================================================================


class TestTimeToCancellation:
    """Tests for time-to-cancellation calculation."""

    @pytest.mark.asyncio
    async def test_time_to_cancellation_calculation(
        self, cancellation_service, mock_repository, sample_sessions, sample_persons
    ):
        """Avg/median days between effective_date (registration) and enrollment_date (cancellation)."""
        session1 = sample_sessions[1001]

        # Emma: registered Nov 10, cancelled Feb 15 → 97 days
        # Liam: registered Nov 15, cancelled Mar 10 → 115 days
        cancelled = [
            create_mock_attendee(
                101,
                session_cm_id=session1.cm_id,
                session=session1,
                status="cancelled",
                enrollment_date="2026-02-15",
                effective_date="2025-11-10",
            ),
            create_mock_attendee(
                102,
                session_cm_id=session1.cm_id,
                session=session1,
                status="cancelled",
                enrollment_date="2026-03-10",
                effective_date="2025-11-15",
            ),
        ]

        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons
        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: (
                cancelled if status_filter == ["cancelled", "withdrawn", "dismissed"] else []
            )
        )
        mock_repository.fetch_status_history = AsyncMock(return_value=[])

        result = await cancellation_service.calculate_cancellations(year=2026)

        # avg of 97 and 115 = 106
        assert result.avg_days_to_cancellation == pytest.approx(106.0, abs=1)
        # median of [97, 115] = 106
        assert result.median_days_to_cancellation == pytest.approx(106.0, abs=1)

    @pytest.mark.asyncio
    async def test_time_to_cancellation_distribution_buckets(
        self, cancellation_service, mock_repository, sample_sessions, sample_persons
    ):
        """Time-to-cancellation bucketed into <30d, 30-90d, 90-180d, 180d+."""
        session1 = sample_sessions[1001]

        cancelled = [
            # 20 days → <30d bucket
            create_mock_attendee(
                101,
                session_cm_id=session1.cm_id,
                session=session1,
                status="cancelled",
                enrollment_date="2025-12-01",
                effective_date="2025-11-11",
            ),
            # 60 days → 30-90d bucket
            create_mock_attendee(
                102,
                session_cm_id=session1.cm_id,
                session=session1,
                status="cancelled",
                enrollment_date="2026-01-10",
                effective_date="2025-11-11",
            ),
            # 120 days → 90-180d bucket
            create_mock_attendee(
                103,
                session_cm_id=session1.cm_id,
                session=session1,
                status="cancelled",
                enrollment_date="2026-03-11",
                effective_date="2025-11-11",
            ),
            # 200 days → 180d+ bucket
            create_mock_attendee(
                104,
                session_cm_id=session1.cm_id,
                session=session1,
                status="cancelled",
                enrollment_date="2026-05-30",
                effective_date="2025-11-11",
            ),
        ]

        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons
        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: (
                cancelled if status_filter == ["cancelled", "withdrawn", "dismissed"] else []
            )
        )
        mock_repository.fetch_status_history = AsyncMock(return_value=[])

        result = await cancellation_service.calculate_cancellations(year=2026)

        bucket_map = {b.label: b.count for b in result.time_to_cancellation_buckets}
        assert bucket_map.get("< 30 days") == 1
        assert bucket_map.get("30–90 days") == 1
        assert bucket_map.get("90–180 days") == 1
        assert bucket_map.get("180+ days") == 1

    @pytest.mark.asyncio
    async def test_session_swap_excluded_from_timing(
        self, cancellation_service, mock_repository, sample_sessions, sample_persons
    ):
        """Session swaps are excluded from time-to-cancellation stats."""
        session1 = sample_sessions[1001]
        session2 = sample_sessions[1002]

        # Emma: session swap (cancel + enroll same day)
        # Liam: true departure (90 days)
        cancelled = [
            create_mock_attendee(
                101,
                session_cm_id=session1.cm_id,
                session=session1,
                status="cancelled",
                enrollment_date="2026-02-15",
                effective_date="2025-11-10",
            ),
            create_mock_attendee(
                102,
                session_cm_id=session1.cm_id,
                session=session1,
                status="cancelled",
                enrollment_date="2026-02-10",
                effective_date="2025-11-12",
            ),
        ]
        enrolled = [
            # Emma enrolled in Session 2 same day as cancel → swap
            create_mock_attendee(
                101,
                session_cm_id=session2.cm_id,
                session=session2,
                status="enrolled",
                enrollment_date="2026-02-15",
                effective_date="2025-11-10",
            ),
        ]

        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons
        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: (
                cancelled if status_filter == ["cancelled", "withdrawn", "dismissed"] else enrolled
            )
        )
        mock_repository.fetch_status_history = AsyncMock(return_value=[])

        result = await cancellation_service.calculate_cancellations(year=2026)

        # Only Liam's timing included (90 days), not Emma's swap
        assert result.avg_days_to_cancellation == pytest.approx(90.0, abs=1)
        assert result.median_days_to_cancellation == pytest.approx(90.0, abs=1)


# ============================================================================
# Registration Month Breakdown Tests
# ============================================================================


class TestRegistrationMonthBreakdown:
    """Tests for registration month breakdown of cancellations."""

    @pytest.mark.asyncio
    async def test_registration_month_breakdown(
        self, cancellation_service, mock_repository, sample_sessions, sample_persons
    ):
        """Cancellations grouped by effective_date month."""
        session1 = sample_sessions[1001]

        cancelled = [
            # 2 from November registration
            create_mock_attendee(
                101,
                session_cm_id=session1.cm_id,
                session=session1,
                status="cancelled",
                enrollment_date="2026-02-15",
                effective_date="2025-11-10",
            ),
            create_mock_attendee(
                102,
                session_cm_id=session1.cm_id,
                session=session1,
                status="cancelled",
                enrollment_date="2026-03-10",
                effective_date="2025-11-20",
            ),
            # 1 from December registration
            create_mock_attendee(
                103,
                session_cm_id=session1.cm_id,
                session=session1,
                status="cancelled",
                enrollment_date="2026-04-01",
                effective_date="2025-12-05",
            ),
        ]

        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons
        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: (
                cancelled if status_filter == ["cancelled", "withdrawn", "dismissed"] else []
            )
        )
        mock_repository.fetch_status_history = AsyncMock(return_value=[])

        result = await cancellation_service.calculate_cancellations(year=2026)

        month_map = {m.month: m.count for m in result.by_registration_month}
        assert month_map.get("Nov 2025") == 2
        assert month_map.get("Dec 2025") == 1

    @pytest.mark.asyncio
    async def test_registration_month_chronological_sort(
        self, cancellation_service, mock_repository, sample_sessions, sample_persons
    ):
        """Registration months must be in chronological order, not alphabetical."""
        session1 = sample_sessions[1001]

        cancelled = [
            # Mar 2025 registration
            create_mock_attendee(
                101,
                session_cm_id=session1.cm_id,
                session=session1,
                status="cancelled",
                enrollment_date="2026-06-15",
                effective_date="2025-03-10",
            ),
            # Jan 2026 registration
            create_mock_attendee(
                102,
                session_cm_id=session1.cm_id,
                session=session1,
                status="cancelled",
                enrollment_date="2026-06-20",
                effective_date="2026-01-05",
            ),
            # Nov 2025 registration
            create_mock_attendee(
                103,
                session_cm_id=session1.cm_id,
                session=session1,
                status="cancelled",
                enrollment_date="2026-06-25",
                effective_date="2025-11-15",
            ),
        ]

        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons
        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: (
                cancelled if status_filter == ["cancelled", "withdrawn", "dismissed"] else []
            )
        )
        mock_repository.fetch_status_history = AsyncMock(return_value=[])

        result = await cancellation_service.calculate_cancellations(year=2026)

        # Months must be chronologically ordered: Mar 2025 → Nov 2025 → Jan 2026
        months = [m.month for m in result.by_registration_month]
        assert months == ["Mar 2025", "Nov 2025", "Jan 2026"]


class TestTeenCrossSessionEnrollment:
    """A cancelled teen who is still enrolled in another teen session must count
    as 'has other sessions', not a true departure. The cross-session enrollment
    lookup has to span teen programs (SCIT/TLI), not just summer-camp types.
    """

    @pytest.mark.asyncio
    async def test_teen_kept_in_other_teen_session_counts_as_has_other(
        self, cancellation_service, mock_repository, sample_persons
    ):
        scit = create_mock_session(2001, "SCIT", 2026, "scit", "2026-06-15", "2026-07-05")
        tli = create_mock_session(2002, "TLI", 2026, "tli", "2026-06-15", "2026-07-05")
        summer_sessions = {
            1001: create_mock_session(1001, "Session 1", 2026, "main", "2026-06-15", "2026-07-05"),
        }
        teen_sessions = {2001: scit, 2002: tli}

        # Olivia (103) cancelled SCIT but is still enrolled in TLI.
        cancelled = [
            create_mock_attendee(
                103,
                session_cm_id=scit.cm_id,
                session=scit,
                status="cancelled",
                effective_date="2026-01-10",
            ),
        ]
        enrolled = [
            create_mock_attendee(
                103,
                session_cm_id=tli.cm_id,
                session=tli,
                status="enrolled",
                effective_date="2025-11-10",
            ),
        ]

        def fetch_sessions_side_effect(year, session_types=None):
            requested = set(session_types or [])
            # Teen-only requests (the teen-enrollment lookup and the Teens filter)
            # resolve to teen sessions; everything else is summer camp.
            if requested and requested <= {"scit", "tli"}:
                return teen_sessions
            return summer_sessions

        mock_repository.fetch_sessions = AsyncMock(side_effect=fetch_sessions_side_effect)
        mock_repository.fetch_persons.return_value = sample_persons
        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: (
                cancelled if status_filter == ["cancelled", "withdrawn", "dismissed"] else enrolled
            )
        )
        mock_repository.fetch_status_history = AsyncMock(return_value=[])

        result = await cancellation_service.calculate_cancellations(year=2026, session_types=["scit", "tli"])

        assert result.has_other_sessions == 1
        assert result.no_other_sessions == 0


class TestFamilyCampIsNotStillAttending:
    """Family Camp must NOT count as "still attending camp" for cancellations.

    The cancellation metrics track the CAMPER journey through summer. A camper
    who cancels a summer session and comes only to a Family Camp weekend is a
    real departure from summer and is exactly what staff want surfaced — Family
    Camp is a separate program, not a summer session the camper moved to.

    This pins an owner ruling made on 2026-08-18 after #2435 shipped the
    opposite behaviour and was reverted. #2435's premise ("the reasoning
    transfers verbatim" from the SCIT/TLI teen fold-in) does not hold: teen
    programs ARE summer, Family Camp is not. Do not re-add `family` to
    `enrollment_session_ids` without a new ruling.
    """

    @pytest.mark.asyncio
    async def test_summer_cancellation_with_family_camp_is_not_has_other(
        self, cancellation_service, mock_repository, sample_persons
    ):
        session1 = create_mock_session(1001, "Session 1", 2026, "main", "2026-06-15", "2026-07-05")
        family_weekend = create_mock_session(3001, "Fall Family Camp", 2026, "family", "2026-09-11", "2026-09-13")
        summer_sessions = {1001: session1}
        family_sessions = {3001: family_weekend}

        # Noah cancelled his summer session; the household still attends a
        # Family Camp weekend. That is still a summer departure.
        cancelled = [
            create_mock_attendee(
                104,
                session_cm_id=session1.cm_id,
                session=session1,
                status="cancelled",
                effective_date="2026-01-10",
            ),
        ]
        enrolled = [
            create_mock_attendee(
                104,
                session_cm_id=family_weekend.cm_id,
                session=family_weekend,
                status="enrolled",
                effective_date="2025-11-10",
            ),
        ]

        def fetch_sessions_side_effect(year, session_types=None):
            requested = set(session_types or [])
            if requested == {"family"}:
                return family_sessions
            return summer_sessions

        mock_repository.fetch_sessions = AsyncMock(side_effect=fetch_sessions_side_effect)
        mock_repository.fetch_persons.return_value = sample_persons
        mock_repository.fetch_attendees = AsyncMock(
            side_effect=lambda year, status_filter=None: (
                cancelled if status_filter == ["cancelled", "withdrawn", "dismissed"] else enrolled
            )
        )
        mock_repository.fetch_status_history = AsyncMock(return_value=[])

        result = await cancellation_service.calculate_cancellations(year=2026)

        assert result.no_other_sessions == 1
        assert result.has_other_sessions == 0


# ============================================================================
# One session resolver (#3208): single pick keeps AG cabins, teens are window-gated
# ============================================================================


def _typed_fetch_sessions(all_sessions):
    """A fetch_sessions fake that filters by type, like the real repository."""

    async def fetch_sessions(year, types=None):
        return {k: v for k, v in all_sessions.items() if v.session_type in (types or [])}

    return fetch_sessions


def _cancelled_repo(mock_repository, all_sessions, cancelled, lineage_rows=()):
    mock_repository.fetch_sessions = AsyncMock(side_effect=_typed_fetch_sessions(all_sessions))
    wire_session_lineages(mock_repository, {2026: all_sessions}, lineage_rows)
    mock_repository.fetch_attendees = AsyncMock(
        side_effect=lambda year, status_filter=None: (
            cancelled if status_filter == ["cancelled", "withdrawn", "dismissed"] else []
        )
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
    async def test_single_session_includes_ag_children(self, cancellation_service, mock_repository, sample_persons):
        main_session = create_mock_session(1001, "Session 1", 2026, "main", "2026-06-15", "2026-07-05")
        ag_session = create_mock_session(1004, "AG Session 1", 2026, "ag", "2026-06-15", "2026-07-05", parent_id=1001)
        other = create_mock_session(1002, "Session 2", 2026, "main", "2026-07-06", "2026-07-26")
        all_sessions = {1001: main_session, 1004: ag_session, 1002: other}
        cancelled = [
            create_mock_attendee(
                101, session_cm_id=1001, session=main_session, status="cancelled", effective_date="2026-01-10"
            ),
            create_mock_attendee(
                102, session_cm_id=1004, session=ag_session, status="cancelled", effective_date="2026-01-10"
            ),
            create_mock_attendee(
                103, session_cm_id=1002, session=other, status="cancelled", effective_date="2026-01-10"
            ),
        ]
        _cancelled_repo(mock_repository, all_sessions, cancelled)
        mock_repository.fetch_persons.return_value = sample_persons

        result = await cancellation_service.calculate_cancellations(year=2026, picked=Picked(1001))

        assert result.total_cancelled == 2
        assert [(s.session_cm_id, s.total_cancelled) for s in result.by_session] == [(1001, 2)]

    @pytest.mark.asyncio
    async def test_a_pick_of_one_tli_part_counts_every_part_of_its_season(
        self, cancellation_service, mock_repository, sample_persons
    ):
        """TLI is one program (2026-10-14 ruling): a pick of any part scopes to every part at that position."""
        sessions = {
            9100061: create_mock_session(9100061, "Session 1", 2026, "main", "2026-06-15", "2026-08-10"),
            9100010: create_mock_session(9100010, "Teen Leaders", 2026, "tli", "2026-06-20", "2026-07-20"),
            9100011: create_mock_session(9100011, "Teen Leaders North", 2026, "tli", "2026-06-20", "2026-07-20"),
            9100012: create_mock_session(9100012, "Teen Leaders South", 2026, "tli", "2026-06-20", "2026-07-20"),
        }
        cancelled = [
            create_mock_attendee(
                101, session_cm_id=9100011, session=sessions[9100011], status="cancelled", effective_date="2026-01-10"
            ),
            create_mock_attendee(
                102, session_cm_id=9100012, session=sessions[9100012], status="cancelled", effective_date="2026-01-10"
            ),
        ]
        _cancelled_repo(mock_repository, sessions, cancelled, _TLI_ROWS)
        mock_repository.fetch_persons.return_value = sample_persons

        result = await cancellation_service.calculate_cancellations(
            year=2026, session_types=["tli"], picked=Picked(9100011)
        )

        assert result.total_cancelled == 2

    @pytest.mark.asyncio
    async def test_offseason_teen_sessions_excluded_by_summer_window(
        self, cancellation_service, mock_repository, sample_persons
    ):
        main_session = create_mock_session(1001, "Session 1", 2026, "main", "2026-06-15", "2026-07-05")
        summer_scit = create_mock_session(2001, "SCIT", 2026, "scit", "2026-06-15", "2026-07-05")
        fall_scit = create_mock_session(2002, "Family Camp CIT", 2026, "scit", "2026-09-11", "2026-09-13")
        all_sessions = {1001: main_session, 2001: summer_scit, 2002: fall_scit}
        cancelled = [
            create_mock_attendee(
                101, session_cm_id=2001, session=summer_scit, status="cancelled", effective_date="2026-01-10"
            ),
            create_mock_attendee(
                102, session_cm_id=2002, session=fall_scit, status="cancelled", effective_date="2026-01-10"
            ),
        ]
        _cancelled_repo(mock_repository, all_sessions, cancelled)
        mock_repository.fetch_persons.return_value = sample_persons

        result = await cancellation_service.calculate_cancellations(year=2026, session_types=["scit", "tli"])

        assert result.total_cancelled == 1
        assert [s.session_cm_id for s in result.by_session] == [2001]

    @pytest.mark.asyncio
    async def test_family_adult_and_bmitzvah_never_enter_summer_numbers(
        self, cancellation_service, mock_repository, sample_sessions, sample_persons
    ):
        main_session = sample_sessions[1001]
        summer_cancelled = [
            create_mock_attendee(
                101, session_cm_id=1001, session=main_session, status="cancelled", effective_date="2026-01-10"
            ),
        ]
        _cancelled_repo(mock_repository, sample_sessions, summer_cancelled)
        mock_repository.fetch_persons.return_value = sample_persons
        baseline = await cancellation_service.calculate_cancellations(year=2026)

        family = create_mock_session(3001, "Fall Family Camp", 2026, "family", "2026-09-11", "2026-09-13")
        adult = create_mock_session(3002, "Adult Weekend", 2026, "adult", "2026-06-20", "2026-06-22")
        bmitzvah = create_mock_session(3003, "B*Mitzvah Weekend", 2026, "bmitzvah", "2026-06-20", "2026-06-22")
        with_extras = {**sample_sessions, 3001: family, 3002: adult, 3003: bmitzvah}
        cancelled = summer_cancelled + [
            create_mock_attendee(
                102 + i, session_cm_id=s.cm_id, session=s, status="cancelled", effective_date="2026-01-10"
            )
            for i, s in enumerate((family, adult, bmitzvah))
        ]
        _cancelled_repo(mock_repository, with_extras, cancelled)

        result = await cancellation_service.calculate_cancellations(year=2026)

        assert result.model_dump() == baseline.model_dump()

        family_only = await cancellation_service.calculate_cancellations(year=2026, session_types=["family"])
        assert family_only.total_cancelled == 0
        assert family_only.by_session == []


# ============================================================================
# One row per program (#3550): a row counts each person once, like the summary
# ============================================================================

# Last season's program ran as a parent plus two routes: parts at one lineage position.
_ROUTE_ROWS = (
    LineageRow(2026, 9100021, "TEEN:quest", role="part"),
    LineageRow(2026, 9100022, "TEEN:quest", role="part"),
    LineageRow(2026, 9100023, "TEEN:quest", role="part"),
)


def _route_sessions() -> dict[int, Mock]:
    return {
        9100061: create_mock_session(9100061, "Session 1", 2026, "main", "2026-06-15", "2026-08-10"),
        9100021: create_mock_session(9100021, "Quest", 2026, "tli", "2026-06-20", "2026-07-20"),
        9100022: create_mock_session(9100022, "Quest North", 2026, "tli", "2026-06-20", "2026-07-20"),
        9100023: create_mock_session(9100023, "Quest South", 2026, "tli", "2026-06-20", "2026-07-20"),
    }


def _cancelled(pid: int, sessions: dict[int, Mock], cm_id: int) -> Mock:
    return create_mock_attendee(
        pid, session_cm_id=cm_id, session=sessions[cm_id], status="cancelled", effective_date="2026-01-10"
    )


class TestOneRowPerProgram:
    @pytest.mark.asyncio
    async def test_a_person_cancelled_from_the_parent_and_a_route_counts_once_on_one_row(
        self, cancellation_service, mock_repository, sample_persons
    ):
        sessions = _route_sessions()
        cancelled = [
            _cancelled(101, sessions, 9100021),
            _cancelled(101, sessions, 9100022),
            _cancelled(102, sessions, 9100023),
        ]
        _cancelled_repo(mock_repository, sessions, cancelled, _ROUTE_ROWS)
        mock_repository.fetch_persons.return_value = sample_persons

        result = await cancellation_service.calculate_cancellations(year=2026, session_types=["tli"])

        assert result.total_cancelled == 2
        rows = [(s.session_cm_id, s.session_name, s.total_cancelled, s.no_other_sessions) for s in result.by_session]
        assert rows == [(9100021, "Quest", 2, 2)]
        assert [s.session_type for s in result.by_session] == ["tli"]

    @pytest.mark.asyncio
    async def test_a_person_cancelled_from_an_ag_cabin_and_its_parent_counts_once(
        self, cancellation_service, mock_repository, sample_persons
    ):
        main = create_mock_session(9100031, "Session 2", 2026, "main", "2026-06-15", "2026-07-05")
        ag = create_mock_session(9100032, "AG Session 2", 2026, "ag", "2026-06-15", "2026-07-05", parent_id=9100031)
        sessions = {9100031: main, 9100032: ag}
        cancelled = [_cancelled(101, sessions, 9100031), _cancelled(101, sessions, 9100032)]
        _cancelled_repo(mock_repository, sessions, cancelled)
        mock_repository.fetch_persons.return_value = sample_persons

        result = await cancellation_service.calculate_cancellations(year=2026)

        assert result.total_cancelled == 1
        assert [(s.session_cm_id, s.total_cancelled, s.no_other_sessions) for s in result.by_session] == [
            (9100031, 1, 1)
        ]

    @pytest.mark.asyncio
    async def test_a_merged_row_reads_the_status_before_cancelling_from_any_part(
        self, cancellation_service, mock_repository, sample_persons
    ):
        """The person's status before cancelling, on either part, classifies them once on the program's row."""
        sessions = _route_sessions()
        cancelled = [_cancelled(101, sessions, 9100021), _cancelled(101, sessions, 9100022)]
        _cancelled_repo(mock_repository, sessions, cancelled, _ROUTE_ROWS)
        history = Mock()
        history.person_id = 101
        history.old_status = "enrolled"
        history.expand = {"session": sessions[9100022]}
        mock_repository.fetch_status_history = AsyncMock(
            side_effect=lambda year, old_status=None, new_statuses=None: [history] if old_status is None else []
        )
        mock_repository.fetch_persons.return_value = sample_persons

        result = await cancellation_service.calculate_cancellations(year=2026, session_types=["tli"])

        assert [(s.total_cancelled, s.was_enrolled) for s in result.by_session] == [(1, 1)]


class TestACamperWhoCancelledTwoSessions:
    """One camper, one registration day: the earlier one, as the list shows it (owner, 2026-12-28)."""

    @pytest.mark.asyncio
    @pytest.mark.parametrize("read_first", ["earlier", "later"])
    async def test_the_earlier_registration_counts_whichever_is_read_first(
        self, cancellation_service, mock_repository, sample_persons, sample_sessions, read_first
    ):
        def left(cm_id: int, applied: str, cancelled: str) -> Mock:
            return create_mock_attendee(
                101,
                session_cm_id=cm_id,
                session=sample_sessions[cm_id],
                status="cancelled",
                effective_date=applied,
                enrollment_date=f"{cancelled} 20:00:00.000Z",
            )

        records = [left(1002, "2025-11-20", "2026-04-19"), left(1003, "2026-02-10", "2026-03-20")]
        mock_repository.fetch_attendees.side_effect = lambda year, status_filter=None: (
            (records if read_first == "earlier" else records[::-1]) if status_filter != "enrolled" else []
        )
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons

        result = await cancellation_service.calculate_cancellations(year=2026)

        assert result.total_cancelled == 1
        assert [(m.month, m.count) for m in result.by_registration_month] == [("Nov 2025", 1)]
        # That registration's own cancellation: Nov 20 to Apr 19, though the later one was cancelled in March
        assert result.avg_days_to_cancellation == 150
        assert [b.label for b in result.time_to_cancellation_buckets if b.count] == ["90\u2013180 days"]

    @pytest.mark.asyncio
    @pytest.mark.parametrize("order", [1, -1])
    async def test_two_registrations_sent_in_on_one_day_read_the_first_cancellation(
        self, cancellation_service, mock_repository, sample_persons, sample_sessions, order
    ):
        records = [
            create_mock_attendee(
                101,
                session_cm_id=cm_id,
                session=sample_sessions[cm_id],
                status="cancelled",
                effective_date="2025-11-20",
                enrollment_date=f"{cancelled} 20:00:00.000Z",
            )
            for cm_id, cancelled in ((1002, "2025-11-30"), (1003, "2026-03-20"))
        ]
        mock_repository.fetch_attendees.side_effect = lambda year, status_filter=None: (
            records[::order] if status_filter != "enrolled" else []
        )
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_persons.return_value = sample_persons

        result = await cancellation_service.calculate_cancellations(year=2026)

        assert result.avg_days_to_cancellation == 10


# ============================================================================
# Moving within a program is not a cancellation (#3550, owner ruling:
# "moving within TLI does not count as a cancel")
# ============================================================================


def _enrolled(pid: int, sessions: dict[int, Mock], cm_id: int) -> Mock:
    return create_mock_attendee(pid, session_cm_id=cm_id, session=sessions[cm_id], effective_date="2026-01-10")


def _moves_repo(mock_repository, all_sessions, cancelled, enrolled, lineage_rows=_ROUTE_ROWS):
    _cancelled_repo(mock_repository, all_sessions, cancelled, lineage_rows)
    mock_repository.fetch_attendees = AsyncMock(
        side_effect=lambda year, status_filter=None: (
            cancelled if status_filter == ["cancelled", "withdrawn", "dismissed"] else enrolled
        )
    )


class TestMovingWithinAProgram:
    """A row counts a person as cancelled only when they hold no enrolled record on any of its sessions."""

    @pytest.mark.asyncio
    async def test_a_person_who_moved_from_the_parent_to_a_route_and_stayed_is_not_cancelled_on_the_row(
        self, cancellation_service, mock_repository, sample_persons
    ):
        sessions = _route_sessions()
        cancelled = [_cancelled(101, sessions, 9100021), _cancelled(102, sessions, 9100021)]
        enrolled = [_enrolled(101, sessions, 9100022)]
        _moves_repo(mock_repository, sessions, cancelled, enrolled)
        mock_repository.fetch_persons.return_value = sample_persons

        result = await cancellation_service.calculate_cancellations(year=2026, session_types=["tli"])

        rows = [
            (s.session_cm_id, s.total_cancelled, s.has_other_sessions, s.no_other_sessions) for s in result.by_session
        ]
        assert rows == [(9100021, 1, 0, 1)]

    @pytest.mark.asyncio
    async def test_every_card_leaves_the_mover_out(self, cancellation_service, mock_repository, sample_persons):
        """The cards count who left, as the rows do (owner, 2026-12-28)."""
        sessions = _route_sessions()
        cancelled = [_cancelled(101, sessions, 9100021), _cancelled(102, sessions, 9100021)]
        enrolled = [_enrolled(101, sessions, 9100022)]
        _moves_repo(mock_repository, sessions, cancelled, enrolled)
        mock_repository.fetch_persons.return_value = sample_persons

        result = await cancellation_service.calculate_cancellations(year=2026, session_types=["tli"])

        assert result.total_cancelled == 1
        assert (result.has_other_sessions, result.no_other_sessions) == (0, 1)
        assert (result.session_swap_count, result.true_departure_count) == (0, 1)
        assert [(g.grade, g.count) for g in result.by_grade] == [(6, 1)]
        assert sum(g.count for g in result.by_gender) == 1
        assert sum(m.count for m in result.by_registration_month) == 1

    @pytest.mark.asyncio
    async def test_a_mover_who_also_left_a_session_counts_for_that_one_alone(
        self, cancellation_service, mock_repository, sample_persons
    ):
        """The day applied, and the status before cancelling, are those of the session they left, not of the move."""
        sessions = _route_sessions()
        moved, left = _cancelled(101, sessions, 9100021), _cancelled(101, sessions, 9100061)
        moved.effective_date, left.effective_date = "2025-11-20", "2026-02-10"
        _moves_repo(mock_repository, sessions, [moved, left], [_enrolled(101, sessions, 9100022)])
        changes = [
            SimpleNamespace(person_id=101, old_status=old, new_status="cancelled", expand={"session": sessions[cm_id]})
            for old, cm_id in (("enrolled", 9100021), ("waitlisted", 9100061))
        ]
        mock_repository.fetch_status_history = AsyncMock(
            side_effect=lambda year, old_status=None, new_statuses=None: changes if "cancelled" in new_statuses else []
        )
        mock_repository.fetch_persons.return_value = sample_persons

        result = await cancellation_service.calculate_cancellations(year=2026, session_types=["main", "tli"])

        assert (result.total_cancelled, result.has_other_sessions) == (1, 1)
        assert (result.was_enrolled, result.was_waitlisted) == (0, 1)
        assert [m.month for m in result.by_registration_month] == ["Feb 2026"]
        assert [(s.session_cm_id, s.was_enrolled, s.was_waitlisted) for s in result.by_session] == [(9100061, 0, 1)]

    @pytest.mark.asyncio
    async def test_a_person_who_left_every_part_is_cancelled_once(
        self, cancellation_service, mock_repository, sample_persons
    ):
        sessions = _route_sessions()
        cancelled = [_cancelled(102, sessions, 9100022), _cancelled(102, sessions, 9100023)]
        enrolled = [_enrolled(102, sessions, 9100061)]
        _moves_repo(mock_repository, sessions, cancelled, enrolled)
        mock_repository.fetch_persons.return_value = sample_persons

        result = await cancellation_service.calculate_cancellations(year=2026, session_types=["tli"])

        # Enrolled in an ordinary session is "still attending camp", not a record on the program's row
        rows = [(s.session_cm_id, s.total_cancelled, s.has_other_sessions) for s in result.by_session]
        assert rows == [(9100021, 1, 1)]

    @pytest.mark.asyncio
    async def test_an_ordinary_session_keeps_counting_a_cancellation_beside_another_enrolment(
        self, cancellation_service, mock_repository, sample_persons
    ):
        main_a = create_mock_session(9100031, "Session 2", 2026, "main", "2026-06-15", "2026-07-05")
        main_b = create_mock_session(9100033, "Session 3", 2026, "main", "2026-07-06", "2026-07-26")
        sessions = {9100031: main_a, 9100033: main_b}
        _moves_repo(
            mock_repository, sessions, [_cancelled(101, sessions, 9100031)], [_enrolled(101, sessions, 9100033)], ()
        )
        mock_repository.fetch_persons.return_value = sample_persons

        result = await cancellation_service.calculate_cancellations(year=2026)

        assert [(s.session_cm_id, s.total_cancelled, s.has_other_sessions) for s in result.by_session] == [
            (9100031, 1, 1)
        ]

    @pytest.mark.asyncio
    async def test_an_ag_cabin_left_for_its_parent_is_not_a_cancellation_on_the_row(
        self, cancellation_service, mock_repository, sample_persons
    ):
        main = create_mock_session(9100031, "Session 2", 2026, "main", "2026-06-15", "2026-07-05")
        ag = create_mock_session(9100032, "AG Session 2", 2026, "ag", "2026-06-15", "2026-07-05", parent_id=9100031)
        sessions = {9100031: main, 9100032: ag}
        _moves_repo(
            mock_repository, sessions, [_cancelled(101, sessions, 9100032)], [_enrolled(101, sessions, 9100031)], ()
        )
        mock_repository.fetch_persons.return_value = sample_persons

        result = await cancellation_service.calculate_cancellations(year=2026)

        assert result.by_session == []
        assert result.total_cancelled == 0
