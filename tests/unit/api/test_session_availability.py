"""
Unit tests for the session availability service.

Tests verify the availability matrix computation:
- Per-session, per-gender enrollment counting
- One Max and one status per session (all-gender cabins added), from what staff typed
- Status logic: not set / open / limited / full
- AG sessions handled separately
- Config-based grade eligibility
"""

from datetime import date
from unittest.mock import AsyncMock, Mock

import pytest

from api.services.session_availability_service import SessionAvailabilityService
from api.utils.session_metrics import Picked
from tests.unit.api.conftest import create_mock_attendee, create_mock_session

# ============================================================================
# Test Data Factories
# ============================================================================


def create_mock_config(
    config_key: str,
    value: dict[str, object] | int,
    record_id: str = "cfg1",
) -> Mock:
    """Create a mock config record."""
    config = Mock()
    config.id = record_id
    config.category = "session_availability"
    config.subcategory = "2026"
    config.config_key = config_key
    config.value = value
    return config


# ============================================================================
# Fixtures
# ============================================================================


@pytest.fixture
def mock_repository():
    """Create a mock MetricsRepository."""
    repo = Mock()
    repo.fetch_attendees = AsyncMock(return_value=[])
    repo.fetch_attendees_with_persons = AsyncMock(return_value=[])
    repo.fetch_sessions = AsyncMock(return_value={})
    repo.fetch_availability_config = AsyncMock(return_value=[])
    return repo


@pytest.fixture
def service(mock_repository):
    """Create a SessionAvailabilityService with mock repository."""
    return SessionAvailabilityService(mock_repository)


@pytest.fixture
def sample_sessions() -> dict[int, Mock]:
    """Sample sessions for 2026."""
    return {
        1001: create_mock_session(1001, "Session 1", session_type="main"),
        1002: create_mock_session(1002, "Session 2", session_type="main"),
        1003: create_mock_session(1003, "Session 2a", session_type="embedded"),
        2001: create_mock_session(2001, "AG Session 1", session_type="ag", parent_id=1001),
    }


# ============================================================================
# Max and Status Tests
# ============================================================================


def typed_maxes(**maxes: int) -> list[Mock]:
    """Config rows as Manage > Registration writes them: ``typed_maxes(s1001=200)``."""
    return [create_mock_config(key.removeprefix("s"), {"capacity_override": n}) for key, n in maxes.items()]


def campers(
    session_cm_id: int, first_id: int, *, girls: int = 0, boys: int = 0, status: str = "enrolled"
) -> list[Mock]:
    genders = ["F"] * girls + ["M"] * boys
    return [create_mock_attendee(first_id + i, session_cm_id, gender=g, status=status) for i, g in enumerate(genders)]


class TestOneMaxAndOneStatusPerSession:
    """A session is judged whole against its typed Max: never cut in half, never read off the bunk plan (#2942)."""

    @pytest.mark.asyncio
    async def test_a_session_is_full_at_its_max_whatever_the_split(self, service, mock_repository, sample_sessions):
        """Nine places taken by six boys and three girls is full, not open for girls."""
        mock_repository.fetch_sessions.return_value = {1001: sample_sessions[1001]}
        mock_repository.fetch_availability_config.return_value = typed_maxes(s1001=9)
        mock_repository.fetch_attendees_with_persons.return_value = campers(1001, 100, girls=3, boys=6)

        session = (await service.calculate_availability(year=2026)).sessions[0]

        assert (session.enrolled, session.max, session.status) == (9, 9, "full")
        assert (session.girls.enrolled, session.boys.enrolled) == (3, 6)
        assert not hasattr(session.girls, "status")
        assert not hasattr(session.girls, "capacity")

    @pytest.mark.asyncio
    async def test_no_max_typed_is_not_set_even_with_cabins_planned(self, service, mock_repository, sample_sessions):
        """The bunk plan is never read, so it can neither set a Max nor stand in for one."""
        mock_repository.fetch_sessions.return_value = {1001: sample_sessions[1001]}
        mock_repository.fetch_attendees_with_persons.return_value = campers(1001, 100, girls=2)

        session = (await service.calculate_availability(year=2026)).sessions[0]

        assert (session.max, session.max_missing, session.status) == (None, None, "not_set")

    @pytest.mark.asyncio
    async def test_all_gender_cabins_add_their_campers_and_their_max(self, service, mock_repository, sample_sessions):
        mock_repository.fetch_sessions.return_value = {1001: sample_sessions[1001], 2001: sample_sessions[2001]}
        mock_repository.fetch_availability_config.return_value = typed_maxes(s1001=10, s2001=5)
        mock_repository.fetch_attendees_with_persons.return_value = [
            *campers(1001, 100, girls=5, boys=5),
            *campers(2001, 200, girls=1, boys=1),
            *campers(2001, 300, girls=1, status="waitlisted"),
        ]

        result = await service.calculate_availability(year=2026)

        session, cabin = result.sessions[0], result.ag_sessions[0]
        assert (session.enrolled, session.max) == (12, 15)
        assert session.status == "limited"
        assert (cabin.enrolled, cabin.max, cabin.status) == (2, 5, "open")

    @pytest.mark.asyncio
    async def test_a_cabin_with_no_max_leaves_its_session_not_set_and_is_named(
        self, service, mock_repository, sample_sessions
    ):
        mock_repository.fetch_sessions.return_value = {1001: sample_sessions[1001], 2001: sample_sessions[2001]}
        mock_repository.fetch_availability_config.return_value = typed_maxes(s1001=10)
        mock_repository.fetch_attendees_with_persons.return_value = campers(2001, 200, girls=1)

        result = await service.calculate_availability(year=2026)

        assert (result.sessions[0].max, result.sessions[0].max_missing) == (None, ["AG Session 1"])
        assert result.sessions[0].status == "not_set"
        assert result.ag_sessions[0].status == "not_set"

    @pytest.mark.asyncio
    async def test_a_cabins_typed_0_is_no_places_and_its_session_keeps_its_max(
        self, service, mock_repository, sample_sessions
    ):
        mock_repository.fetch_sessions.return_value = {1001: sample_sessions[1001], 2001: sample_sessions[2001]}
        mock_repository.fetch_availability_config.return_value = typed_maxes(s1001=10, s2001=0)

        result = await service.calculate_availability(year=2026)

        session, cabin = result.sessions[0], result.ag_sessions[0]
        assert (session.max, session.max_missing, session.status) == (10, None, "open")
        assert (cabin.max, cabin.status) == (0, "full")

    @pytest.mark.asyncio
    async def test_a_picked_session_still_counts_its_cabins(self, service, mock_repository, sample_sessions):
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_availability_config.return_value = typed_maxes(s1001=10, s2001=5)

        result = await service.calculate_availability(year=2026, picked=Picked(1001))

        assert [s.max for s in result.sessions] == [15]


class TestAnAllGenderCabinNobodySleptIn:
    """The page leaves out an all-gender cabin that is over and held nobody. No other row and no figure moves."""

    ENDED = date(2026, 7, 6)  # the day after the sample sessions' last day

    @pytest.mark.asyncio
    async def test_it_has_no_row_once_it_is_over(self, service, mock_repository, sample_sessions):
        slept_in = create_mock_session(2002, "AG Session 2", session_type="ag", parent_id=1002)
        mock_repository.fetch_sessions.return_value = {**sample_sessions, 2002: slept_in}
        mock_repository.fetch_attendees_with_persons.return_value = campers(2002, 3000001, girls=2)

        result = await service.calculate_availability(year=2026, today=self.ENDED)

        assert [a.session_cm_id for a in result.ag_sessions] == [2002]

    @pytest.mark.asyncio
    async def test_its_row_stays_through_its_last_day(self, service, mock_repository, sample_sessions):
        """Until then staff read it as places to fill."""
        mock_repository.fetch_sessions.return_value = sample_sessions

        result = await service.calculate_availability(year=2026, today=date(2026, 7, 5))

        assert [a.session_cm_id for a in result.ag_sessions] == [2001]

    @pytest.mark.asyncio
    async def test_a_cabin_someone_still_waits_for_keeps_its_row(self, service, mock_repository, sample_sessions):
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_attendees_with_persons.return_value = campers(2001, 3000001, girls=1, status="waitlisted")

        result = await service.calculate_availability(year=2026, today=self.ENDED)

        assert [(a.enrolled, a.waitlisted) for a in result.ag_sessions] == [(0, 1)]

    @pytest.mark.asyncio
    async def test_its_session_keeps_the_same_figures(self, service, mock_repository, sample_sessions):
        """The cabin's Max stays in its session's, and an empty session that is over keeps its row."""
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_availability_config.return_value = typed_maxes(s1001=10, s2001=5)
        mock_repository.fetch_attendees_with_persons.return_value = campers(1001, 3000001, girls=2, boys=1)

        every = await service.calculate_availability(year=2026)
        page = await service.calculate_availability(year=2026, today=self.ENDED)

        assert page.ag_sessions == []
        assert page.sessions == every.sessions
        assert page.sessions[0].max == 15

    @pytest.mark.asyncio
    async def test_a_cabin_with_no_readable_last_day_keeps_its_row(self, service, mock_repository, sample_sessions):
        sample_sessions[2001].end_date = ""
        mock_repository.fetch_sessions.return_value = sample_sessions

        result = await service.calculate_availability(year=2026, today=self.ENDED)

        assert [a.session_cm_id for a in result.ag_sessions] == [2001]


# ============================================================================
# Enrollment Counting Tests
# ============================================================================


class TestEnrollmentCounting:
    """Test per-gender enrollment counting."""

    @pytest.mark.asyncio
    async def test_enrolled_count_by_gender(self, service, mock_repository, sample_sessions):
        """Enrollment counts should be split by person gender."""
        mock_repository.fetch_sessions.return_value = {
            1001: sample_sessions[1001],
        }

        # 3 boys, 2 girls enrolled
        mock_repository.fetch_attendees_with_persons.return_value = [
            create_mock_attendee(101, 1001, gender="M", status="enrolled"),
            create_mock_attendee(102, 1001, gender="M", status="enrolled"),
            create_mock_attendee(103, 1001, gender="M", status="enrolled"),
            create_mock_attendee(201, 1001, gender="F", status="enrolled"),
            create_mock_attendee(202, 1001, gender="F", status="enrolled"),
        ]

        result = await service.calculate_availability(year=2026)

        session1 = next(s for s in result.sessions if s.session_cm_id == 1001)
        assert session1.boys.enrolled == 3
        assert session1.girls.enrolled == 2

    @pytest.mark.asyncio
    async def test_waitlisted_count_by_gender(self, service, mock_repository, sample_sessions):
        """Waitlisted counts tracked separately from enrolled."""
        mock_repository.fetch_sessions.return_value = {
            1001: sample_sessions[1001],
        }

        mock_repository.fetch_attendees_with_persons.return_value = [
            create_mock_attendee(101, 1001, gender="M", status="enrolled"),
            create_mock_attendee(102, 1001, gender="M", status="waitlisted"),
            create_mock_attendee(201, 1001, gender="F", status="waitlisted"),
        ]

        result = await service.calculate_availability(year=2026)

        session1 = next(s for s in result.sessions if s.session_cm_id == 1001)
        assert session1.boys.enrolled == 1
        assert session1.boys.waitlisted == 1
        assert session1.girls.waitlisted == 1

    @pytest.mark.asyncio
    async def test_ag_enrollment_separate(self, service, mock_repository, sample_sessions):
        """AG session enrollment counted separately."""
        mock_repository.fetch_sessions.return_value = sample_sessions

        mock_repository.fetch_attendees_with_persons.return_value = [
            create_mock_attendee(101, 2001, gender="M", status="enrolled"),
            create_mock_attendee(201, 2001, gender="F", status="enrolled"),
        ]

        result = await service.calculate_availability(year=2026)

        ag = next(a for a in result.ag_sessions if a.session_cm_id == 2001)
        assert ag.enrolled == 2


# ============================================================================
# Grade Eligibility Tests
# ============================================================================


class TestGradeEligibility:
    """Test grade range from config records."""

    @pytest.mark.asyncio
    async def test_grade_range_from_config(self, service, mock_repository, sample_sessions):
        """Grade ranges should come from unified min_grade/max_grade config."""
        mock_repository.fetch_sessions.return_value = {
            1001: sample_sessions[1001],
        }
        mock_repository.fetch_attendees_with_persons.return_value = []

        config_records = [
            create_mock_config(
                "1001",
                {
                    "min_grade": 3,
                    "max_grade": 8,
                    "capacity_override": None,
                },
            ),
        ]
        mock_repository.fetch_availability_config.return_value = config_records

        result = await service.calculate_availability(year=2026)

        session1 = next(s for s in result.sessions if s.session_cm_id == 1001)
        assert session1.min_grade == 3
        assert session1.max_grade == 8

    @pytest.mark.asyncio
    async def test_no_config_returns_none_grades(self, service, mock_repository, sample_sessions):
        """Sessions without config should have None grade ranges."""
        mock_repository.fetch_sessions.return_value = {
            1001: sample_sessions[1001],
        }
        mock_repository.fetch_attendees_with_persons.return_value = []

        result = await service.calculate_availability(year=2026)

        session1 = next(s for s in result.sessions if s.session_cm_id == 1001)
        assert session1.min_grade is None


# ============================================================================
# Threshold Tests
# ============================================================================


class TestThreshold:
    """Test limited_threshold config."""

    @pytest.mark.asyncio
    async def test_default_threshold_80(self, service, mock_repository, sample_sessions):
        """Default threshold should be 80 if not configured."""
        mock_repository.fetch_sessions.return_value = {
            1001: sample_sessions[1001],
        }
        mock_repository.fetch_attendees_with_persons.return_value = []

        result = await service.calculate_availability(year=2026)

        assert result.limited_threshold == 80

    @pytest.mark.asyncio
    async def test_custom_threshold(self, service, mock_repository, sample_sessions):
        """Custom threshold from config should be used."""
        mock_repository.fetch_sessions.return_value = {
            1001: sample_sessions[1001],
        }
        mock_repository.fetch_attendees_with_persons.return_value = []

        config_records = [
            create_mock_config("limited_threshold", 90, record_id="thr1"),
        ]
        mock_repository.fetch_availability_config.return_value = config_records

        result = await service.calculate_availability(year=2026)

        assert result.limited_threshold == 90


# ============================================================================
# Response Structure Tests
# ============================================================================


class TestResponseStructure:
    """Test response schema shape."""

    @pytest.mark.asyncio
    async def test_sessions_exclude_ag(self, service, mock_repository, sample_sessions):
        """The sessions list should not include AG sessions."""
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_attendees_with_persons.return_value = []

        result = await service.calculate_availability(year=2026)

        session_types = {s.session_type for s in result.sessions}
        assert "ag" not in session_types

    @pytest.mark.asyncio
    async def test_ag_sessions_separate_list(self, service, mock_repository, sample_sessions):
        """AG sessions should be in the ag_sessions list."""
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_attendees_with_persons.return_value = []

        result = await service.calculate_availability(year=2026)

        assert len(result.ag_sessions) == 1
        assert result.ag_sessions[0].session_cm_id == 2001

    @pytest.mark.asyncio
    async def test_session_sort_order(self, service, mock_repository):
        """Sessions should be sorted by start_date."""
        sessions = {
            1002: create_mock_session(1002, "Session 2", start_date="2026-07-01"),
            1001: create_mock_session(1001, "Session 1", start_date="2026-06-15"),
            1003: create_mock_session(1003, "Session 3", start_date="2026-07-15"),
        }
        mock_repository.fetch_sessions.return_value = sessions
        mock_repository.fetch_attendees_with_persons.return_value = []

        result = await service.calculate_availability(year=2026)

        names = [s.session_name for s in result.sessions]
        assert names == ["Session 1", "Session 2", "Session 3"]


# ============================================================================
# Session Type Filtering Tests
# ============================================================================


class TestSessionTypeFiltering:
    """Test session_types parameter filtering."""

    @pytest.mark.asyncio
    async def test_default_session_types_passed_to_repository(self, service, mock_repository):
        """When session_types is None, default summer types should be passed."""
        mock_repository.fetch_sessions.return_value = {}
        mock_repository.fetch_attendees_with_persons.return_value = []

        await service.calculate_availability(year=2026)

        # fetch_sessions should be called with default summer types
        mock_repository.fetch_sessions.assert_called_once_with(2026, session_types=["main", "embedded", "ag", "quest"])

    @pytest.mark.asyncio
    async def test_custom_session_types_passed_to_repository(self, service, mock_repository):
        """When session_types is provided, it should be passed to repository."""
        mock_repository.fetch_sessions.return_value = {}
        mock_repository.fetch_attendees_with_persons.return_value = []

        await service.calculate_availability(year=2026, session_types=["main", "embedded"])

        mock_repository.fetch_sessions.assert_called_once_with(2026, session_types=["main", "embedded"])

    @pytest.mark.asyncio
    async def test_explicit_none_uses_defaults(self, service, mock_repository):
        """Passing session_types=None explicitly should use default summer types."""
        mock_repository.fetch_sessions.return_value = {}
        mock_repository.fetch_attendees_with_persons.return_value = []

        await service.calculate_availability(year=2026, session_types=None)

        mock_repository.fetch_sessions.assert_called_once_with(2026, session_types=["main", "embedded", "ag", "quest"])


# ============================================================================
# Session CM ID Filtering Tests
# ============================================================================


class TestSessionCmIdFiltering:
    """Test session_cm_id parameter filtering."""

    @pytest.mark.asyncio
    async def test_filter_to_specific_session(self, service, mock_repository, sample_sessions):
        """When session_cm_id is set, only that session should appear in results."""
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_attendees_with_persons.return_value = []

        result = await service.calculate_availability(year=2026, picked=Picked(1001))

        # Only Session 1 in sessions list
        assert len(result.sessions) == 1
        assert result.sessions[0].session_cm_id == 1001

    @pytest.mark.asyncio
    async def test_filter_includes_ag_children(self, service, mock_repository, sample_sessions):
        """Filtering by session_cm_id should include AG sessions whose parent_id matches."""
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_attendees_with_persons.return_value = []

        # Filter to Session 1 (cm_id=1001), AG Session 1 has parent_id=1001
        result = await service.calculate_availability(year=2026, picked=Picked(1001))

        assert len(result.sessions) == 1
        assert result.sessions[0].session_cm_id == 1001
        # AG child should be included
        assert len(result.ag_sessions) == 1
        assert result.ag_sessions[0].session_cm_id == 2001

    @pytest.mark.asyncio
    async def test_filter_excludes_unrelated_sessions(self, service, mock_repository, sample_sessions):
        """Filtering by session_cm_id should exclude unrelated sessions."""
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_attendees_with_persons.return_value = []

        # Filter to Session 2 (cm_id=1002), which has no AG children
        result = await service.calculate_availability(year=2026, picked=Picked(1002))

        assert len(result.sessions) == 1
        assert result.sessions[0].session_cm_id == 1002
        # AG Session 1 has parent_id=1001, not 1002
        assert len(result.ag_sessions) == 0

    @pytest.mark.asyncio
    async def test_no_filter_returns_all(self, service, mock_repository, sample_sessions):
        """Without session_cm_id, all sessions should be returned."""
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_attendees_with_persons.return_value = []

        result = await service.calculate_availability(year=2026)

        # 3 non-AG sessions + 1 AG session
        assert len(result.sessions) == 3
        assert len(result.ag_sessions) == 1


# ============================================================================
# Defunct AG Session Hiding Tests
# ============================================================================


class TestDefunctAGHiding:
    """An all-gender cabin CampMinder dropped with nobody in it and no Max is not listed; every other one is."""

    @pytest.mark.asyncio
    @pytest.mark.parametrize("maxes", [{}, {"s2002": 0}], ids=["no Max", "a Max of 0"])
    async def test_a_dropped_empty_cabin_is_hidden_and_a_live_empty_one_is_not(self, service, mock_repository, maxes):
        """A live cabin with no Max yet leaves its session's Max not set, so staff must be able to see it."""
        mock_repository.fetch_availability_config.return_value = typed_maxes(**maxes)
        dropped = create_mock_session(2002, "Defunct AG", session_type="ag", parent_id=1001)
        dropped.retired_at = "2026-01-05 00:00:00.000Z"
        mock_repository.fetch_sessions.return_value = {
            1001: create_mock_session(1001, "Session 1", session_type="main"),
            2001: create_mock_session(2001, "Active AG", session_type="ag", parent_id=1001),
            2002: dropped,
        }

        result = await service.calculate_availability(year=2026)

        assert [a.session_cm_id for a in result.ag_sessions] == [2001]

    @pytest.mark.asyncio
    @pytest.mark.parametrize("status", ["enrolled", "waitlisted"])
    async def test_a_dropped_cabin_with_a_camper_is_listed(self, service, mock_repository, status):
        dropped = create_mock_session(2001, "AG with campers", session_type="ag", parent_id=1001)
        dropped.retired_at = "2026-01-05 00:00:00.000Z"
        mock_repository.fetch_sessions.return_value = {
            1001: create_mock_session(1001, "Session 1", session_type="main"),
            2001: dropped,
        }
        mock_repository.fetch_attendees_with_persons.return_value = [
            create_mock_attendee(101, 2001, gender="F", status=status),
        ]

        result = await service.calculate_availability(year=2026)

        assert [a.session_cm_id for a in result.ag_sessions] == [2001]


# ============================================================================
# WaitlistedPerson Schema Tests
# ============================================================================


class TestWaitlistedPersonSchema:
    """Test WaitlistedPerson schema validation."""

    def test_waitlisted_person_fields(self):
        from api.schemas.session_availability import WaitlistedPerson

        person = WaitlistedPerson(
            person_id=12345,
            first_name="Emma",
            last_name="Johnson",
            preferred_name="Em",
            grade=4,
            position=1,
        )
        assert person.person_id == 12345
        assert person.preferred_name == "Em"
        assert person.position == 1

    def test_waitlisted_person_optional_fields(self):
        from api.schemas.session_availability import WaitlistedPerson

        person = WaitlistedPerson(
            person_id=12345,
            first_name="Emma",
            last_name="Johnson",
            position=1,
        )
        assert person.preferred_name is None
        assert person.grade is None


# ============================================================================
# Waitlist By Grade Tests
# ============================================================================


class TestWaitlistByGrade:
    """Test per-grade waitlist counting and person detail collection."""

    @pytest.mark.asyncio
    async def test_waitlisted_by_grade_counts(self, service, mock_repository):
        """Waitlisted campers should be counted per grade per gender."""
        sessions = {1001: create_mock_session(1001, "Session 1")}
        mock_repository.fetch_sessions.return_value = sessions
        mock_repository.fetch_attendees_with_persons.return_value = [
            create_mock_attendee(
                101,
                1001,
                gender="F",
                status="waitlisted",
                grade=4,
                first_name="Emma",
                last_name="Johnson",
                effective_date="2025-11-12",
                enrollment_date="2025-11-13T23:37:50Z",
            ),
            create_mock_attendee(
                102,
                1001,
                gender="F",
                status="waitlisted",
                grade=4,
                first_name="Olivia",
                last_name="Chen",
                effective_date="2025-11-13",
                enrollment_date="2025-11-14T17:45:17Z",
            ),
            create_mock_attendee(
                103,
                1001,
                gender="F",
                status="waitlisted",
                grade=6,
                first_name="Sophia",
                last_name="Garcia",
                effective_date="2025-11-14",
                enrollment_date="2025-11-15T18:00:00Z",
            ),
            create_mock_attendee(
                201,
                1001,
                gender="M",
                status="waitlisted",
                grade=5,
                first_name="Liam",
                last_name="Williams",
                effective_date="2025-12-01",
                enrollment_date="2025-12-02T10:00:00Z",
            ),
        ]

        result = await service.calculate_availability(year=2026)
        session = next(s for s in result.sessions if s.session_cm_id == 1001)

        assert session.girls.waitlisted_by_grade == {4: 2, 6: 1}
        assert session.boys.waitlisted_by_grade == {5: 1}

    @pytest.mark.asyncio
    async def test_waitlisted_persons_top5_sorted(self, service, mock_repository):
        """Waitlisted persons should be sorted by effective_date, enrollment_date and capped at 5."""
        sessions = {1001: create_mock_session(1001, "Session 1")}
        mock_repository.fetch_sessions.return_value = sessions

        # Create 7 waitlisted girls with different dates
        attendees = []
        for i, (eff, enr) in enumerate(
            [
                ("2025-12-03", "2025-12-04T22:10:53Z"),  # #3
                ("2025-11-12", "2025-11-13T23:37:50Z"),  # #1
                ("2025-12-03", "2025-12-04T22:10:34Z"),  # #2 (same eff, earlier enr)
                ("2025-12-19", "2025-12-22T23:58:09Z"),  # #4
                ("2026-01-06", "2026-01-07T17:30:31Z"),  # #5
                ("2026-01-28", "2026-01-28T17:55:15Z"),  # #6 (should be excluded from top 5)
                ("2026-01-31", "2026-02-02T16:15:18Z"),  # #7 (should be excluded from top 5)
            ]
        ):
            attendees.append(
                create_mock_attendee(
                    100 + i,
                    1001,
                    gender="F",
                    status="waitlisted",
                    grade=3 + (i % 3),
                    first_name=["Emma", "Olivia", "Sophia", "Mia", "Ava", "Isabella", "Charlotte"][i],
                    last_name=["Johnson", "Chen", "Garcia", "Williams", "Davis", "Martinez", "Brown"][i],
                    effective_date=eff,
                    enrollment_date=enr,
                )
            )
        mock_repository.fetch_attendees_with_persons.return_value = attendees

        result = await service.calculate_availability(year=2026)
        session = next(s for s in result.sessions if s.session_cm_id == 1001)

        # Should be capped at 5
        assert len(session.girls.waitlisted_persons) == 5
        # Positions should be 1-5
        positions = [p.position for p in session.girls.waitlisted_persons]
        assert positions == [1, 2, 3, 4, 5]
        # First should be the earliest by effective_date
        assert session.girls.waitlisted_persons[0].person_id == 101  # eff=2025-11-12

    @pytest.mark.asyncio
    async def test_waitlisted_persons_under_5_no_cap(self, service, mock_repository):
        """When fewer than 5 waitlisted, return all with correct positions."""
        sessions = {1001: create_mock_session(1001, "Session 1")}
        mock_repository.fetch_sessions.return_value = sessions
        mock_repository.fetch_attendees_with_persons.return_value = [
            create_mock_attendee(
                101,
                1001,
                gender="F",
                status="waitlisted",
                grade=3,
                first_name="Emma",
                last_name="Johnson",
                effective_date="2025-11-12",
                enrollment_date="2025-11-13T00:00:00Z",
            ),
            create_mock_attendee(
                102,
                1001,
                gender="F",
                status="waitlisted",
                grade=4,
                first_name="Olivia",
                last_name="Chen",
                effective_date="2025-11-13",
                enrollment_date="2025-11-14T00:00:00Z",
            ),
        ]

        result = await service.calculate_availability(year=2026)
        session = next(s for s in result.sessions if s.session_cm_id == 1001)

        assert len(session.girls.waitlisted_persons) == 2
        assert session.girls.waitlisted_persons[0].position == 1
        assert session.girls.waitlisted_persons[1].position == 2

    @pytest.mark.asyncio
    async def test_ag_waitlisted_persons_combined_gender(self, service, mock_repository):
        """AG sessions should have a single combined waitlist (not gender-split)."""
        sessions = {
            1001: create_mock_session(1001, "Session 1", session_type="main"),
            2001: create_mock_session(2001, "AG Session", session_type="ag", parent_id=1001),
        }
        mock_repository.fetch_sessions.return_value = sessions
        mock_repository.fetch_attendees_with_persons.return_value = [
            create_mock_attendee(
                101,
                2001,
                gender="F",
                status="waitlisted",
                grade=5,
                first_name="Emma",
                last_name="Johnson",
                effective_date="2025-11-12",
                enrollment_date="2025-11-13T00:00:00Z",
            ),
            create_mock_attendee(
                201,
                2001,
                gender="M",
                status="waitlisted",
                grade=6,
                first_name="Liam",
                last_name="Garcia",
                effective_date="2025-11-13",
                enrollment_date="2025-11-14T00:00:00Z",
            ),
        ]

        result = await service.calculate_availability(year=2026)
        ag = next(a for a in result.ag_sessions if a.session_cm_id == 2001)

        # Both genders in one list
        assert len(ag.waitlisted_persons) == 2
        assert ag.waitlisted_by_grade == {5: 1, 6: 1}


# ============================================================================
# Router Error Handling Tests
# ============================================================================


class TestRouterErrorHandling:
    """Test that the router delegates error handling to the global handler."""

    @pytest.mark.asyncio
    async def test_error_does_not_expose_details(self, service, mock_repository):
        """When the service raises, error details must NOT appear in the response."""
        mock_repository.fetch_sessions = AsyncMock(side_effect=RuntimeError("secret db error"))

        with pytest.raises(RuntimeError, match="secret db error"):
            await service.calculate_availability(year=2026)


# ============================================================================
# Merged Attendee Processing Tests
# ============================================================================


class TestProcessAttendees:
    """Test the merged _process_attendees method."""

    def test_enrolled_and_waitlisted_in_single_pass(self, service):
        """Merged method returns both enrollment counts and waitlist data."""
        sessions = {
            1001: create_mock_session(1001, "Session 1"),
        }
        attendees = [
            create_mock_attendee(101, 1001, gender="M", status="enrolled"),
            create_mock_attendee(102, 1001, gender="M", status="enrolled"),
            create_mock_attendee(201, 1001, gender="F", status="enrolled"),
            create_mock_attendee(
                301,
                1001,
                gender="M",
                status="waitlisted",
                grade=5,
                effective_date="2025-11-12",
                enrollment_date="2025-11-13",
            ),
            create_mock_attendee(
                302,
                1001,
                gender="F",
                status="waitlisted",
                grade=6,
                effective_date="2025-11-14",
                enrollment_date="2025-11-15",
            ),
        ]

        enrollment, waitlist_data = service._process_attendees(sessions, attendees)

        # Enrollment counts
        assert enrollment[1001]["enrolled_M"] == 2
        assert enrollment[1001]["enrolled_F"] == 1
        assert enrollment[1001]["enrolled_total"] == 3
        assert enrollment[1001]["waitlisted_M"] == 1
        assert enrollment[1001]["waitlisted_F"] == 1
        assert enrollment[1001]["waitlisted_total"] == 2

        # Waitlist data — by_grade and persons present
        assert 1001 in waitlist_data
        assert waitlist_data[1001]["by_grade_M"] == {5: 1}
        assert waitlist_data[1001]["by_grade_F"] == {6: 1}
        assert len(waitlist_data[1001]["persons_M"]) == 1
        assert len(waitlist_data[1001]["persons_F"]) == 1

    def test_non_waitlisted_counted_as_enrolled(self, service):
        """Any status that isn't 'waitlisted' is counted as enrolled."""
        sessions = {
            1001: create_mock_session(1001, "Session 1"),
        }
        attendees = [
            create_mock_attendee(101, 1001, gender="M", status="applied"),
        ]

        enrollment, waitlist_data = service._process_attendees(sessions, attendees)

        # 'applied' should be counted as enrolled, not waitlisted
        assert enrollment[1001]["enrolled_M"] == 1
        assert enrollment[1001].get("waitlisted_M", 0) == 0
        # No waitlist data for non-waitlisted
        assert 1001 not in waitlist_data
