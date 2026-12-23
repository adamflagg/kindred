"""
TDD tests for the forecast service.

Tests verify per-session enrollment vs budget goals, prior year comparison,
and revenue projections.

These tests are written FIRST before implementation (TDD).
"""

import re
from datetime import date
from decimal import Decimal
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock

import pytest

from api.services.forecast_service import ForecastService
from bunking.session_lineage import LineageRow
from tests.unit.api.conftest import create_mock_attendee, create_mock_session, wire_session_lineages
from tests.unit.api.test_week_options import weekly

# ============================================================================
# Test Data Factories
# ============================================================================


def create_mock_budget_config(
    session_cm_id: int,
    participant_goal: int | None = None,
) -> tuple[int, dict[str, int | float]]:
    """Return (session_cm_id, config_dict) for budget config."""
    config: dict[str, int | float] = {}
    if participant_goal is not None:
        config["participant_goal"] = participant_goal
    return (session_cm_id, config)


# ============================================================================
# Fixtures
# ============================================================================


_FIXTURE_SEASONS = range(2020, 2031)


def _serve_same_name_lineages(repo: AsyncMock) -> None:
    """Lineage reads for fixtures that give "the same session" the same name each season, often under a new id.

    Rows pair ids now (session lineages PR2), not names, so this serves what the private file would hold for these
    fixtures: every session a row keyed by its name, read at call time from whatever the test's ``fetch_sessions``
    serves. A test of the pairing itself wires its own rows (``wire_session_lineages``), which replaces these.
    """

    async def lineage_sessions() -> list[Any]:
        found: dict[tuple[int, int], Any] = {}
        for year in _FIXTURE_SEASONS:
            side_effect = repo.fetch_sessions.side_effect
            by_id = await side_effect(year, None) if side_effect is not None else repo.fetch_sessions.return_value
            for cm_id, session in (by_id or {}).items():
                found[(year, int(cm_id))] = SimpleNamespace(
                    year=year,
                    cm_id=int(cm_id),
                    name=session.name,
                    session_type=session.session_type,
                    start_date=session.start_date,
                    end_date=session.end_date,
                    retired_at="",
                )
        return list(found.values())

    async def lineage_rows() -> list[Any]:
        return [
            SimpleNamespace(
                year=s.year,
                session_cm_id=s.cm_id,
                lineage_key="TEST:" + re.sub(r"[^A-Za-z0-9]+", "-", s.name).strip("-"),
                role="member",
                lineage_season=0,
                note="",
            )
            for s in await lineage_sessions()
        ]

    repo.fetch_lineage_sessions = AsyncMock(side_effect=lineage_sessions)
    repo.fetch_session_lineage_rows = AsyncMock(side_effect=lineage_rows)


@pytest.fixture
def mock_repository():
    """Create a mock MetricsRepository with default empty returns."""
    repo = AsyncMock()
    repo.fetch_sessions = AsyncMock(return_value={})
    repo.fetch_attendees = AsyncMock(return_value=[])
    repo.fetch_budget_config = AsyncMock(return_value={})
    repo.fetch_session_prices = AsyncMock(return_value={})
    repo.fetch_registration_dates = AsyncMock(return_value={})
    repo.fetch_attendees_with_dates = AsyncMock(return_value=[])
    repo.fetch_first_charges = AsyncMock(return_value={})
    repo.has_pre_anchor_enrollments = AsyncMock(return_value=False)
    _serve_same_name_lineages(repo)
    return repo


@pytest.fixture
def service(mock_repository):
    """Create a ForecastService with mock repository."""
    return ForecastService(mock_repository)


# ============================================================================
# Basic Enrollment Tests
# ============================================================================


class TestForecastBasicEnrollment:
    """Test basic enrollment counting without budget config."""

    @pytest.mark.asyncio
    async def test_forecast_basic_enrollment(self, service, mock_repository):
        """Two sessions with attendees, no budget config.

        Should return correct enrolled counts with null budget fields.
        """
        sessions = {
            1001: create_mock_session(1001, "Session 1"),
            1002: create_mock_session(1002, "Session 2"),
        }
        mock_repository.fetch_sessions.return_value = sessions

        enrolled = [
            create_mock_attendee(101, 1001),
            create_mock_attendee(102, 1001),
            create_mock_attendee(103, 1001),
            create_mock_attendee(201, 1002),
            create_mock_attendee(202, 1002),
        ]

        async def fetch_attendees_side_effect(year, status_filter=None, **kwargs):
            if status_filter == "waitlisted":
                return []
            if year == 2026:
                return enrolled
            return []

        mock_repository.fetch_attendees.side_effect = fetch_attendees_side_effect

        result = await service.calculate_forecast(year=2026)

        assert result.year == 2026
        assert len(result.sessions) == 2

        s1 = next(s for s in result.sessions if s.session_cm_id == 1001)
        assert s1.enrolled == 3
        assert s1.participant_goal is None
        assert s1.pct_of_goal is None
        assert s1.budget_revenue is None
        assert s1.actual_revenue is None
        assert s1.revenue_pct is None

        s2 = next(s for s in result.sessions if s.session_cm_id == 1002)
        assert s2.enrolled == 2

        # Grand total should sum all sessions
        assert result.grand_total.enrolled == 5


# ============================================================================
# Budget Config Tests
# ============================================================================


class TestForecastWithBudgetConfig:
    """Test forecast with budget goals and fees configured."""

    @pytest.mark.asyncio
    async def test_forecast_with_budget_config(self, service, mock_repository):
        """Sessions with budget config should compute revenue and pct fields."""
        sessions = {
            1001: create_mock_session(1001, "Session 1"),
            1002: create_mock_session(1002, "Session 2"),
        }
        mock_repository.fetch_sessions.return_value = sessions

        budget = dict(
            [
                create_mock_budget_config(1001, participant_goal=100),
                create_mock_budget_config(1002, participant_goal=80),
            ]
        )
        mock_repository.fetch_budget_config.return_value = budget
        mock_repository.fetch_session_prices.return_value = {1001: 2500.0, 1002: 3000.0}

        enrolled = [
            *[create_mock_attendee(i, 1001) for i in range(50)],
            *[create_mock_attendee(i + 100, 1002) for i in range(40)],
        ]

        async def fetch_attendees_side_effect(year, status_filter=None, **kwargs):
            if status_filter == "waitlisted":
                return []
            if year == 2026:
                return enrolled
            return []

        mock_repository.fetch_attendees.side_effect = fetch_attendees_side_effect

        result = await service.calculate_forecast(year=2026)

        s1 = next(s for s in result.sessions if s.session_cm_id == 1001)
        assert s1.enrolled == 50
        assert s1.participant_goal == 100
        assert s1.price == 2500.0
        assert s1.pct_of_goal == 50.0  # 50/100 * 100
        assert s1.budget_revenue == 250000.0  # 100 * 2500
        assert s1.actual_revenue == 125000.0  # 50 * 2500
        assert s1.revenue_pct == 50.0  # 125000 / 250000 * 100
        assert s1.participants_vs_budget == -50  # 50 - 100
        assert s1.revenue_delta == -125000.0  # 125000 - 250000

        s2 = next(s for s in result.sessions if s.session_cm_id == 1002)
        assert s2.pct_of_goal == 50.0  # 40/80 * 100
        assert s2.budget_revenue == 240000.0  # 80 * 3000
        assert s2.actual_revenue == 120000.0  # 40 * 3000
        assert s2.participants_vs_budget == -40  # 40 - 80
        assert s2.revenue_delta == -120000.0  # 120000 - 240000

    @pytest.mark.asyncio
    async def test_forecast_partial_budget(self, service, mock_repository):
        """Session with goal but no fee: pct_of_goal computed, revenue fields None."""
        sessions = {1001: create_mock_session(1001, "Session 1")}
        mock_repository.fetch_sessions.return_value = sessions

        budget = dict([create_mock_budget_config(1001, participant_goal=100)])
        mock_repository.fetch_budget_config.return_value = budget

        enrolled = [create_mock_attendee(i, 1001) for i in range(60)]

        async def fetch_attendees_side_effect(year, status_filter=None, **kwargs):
            if status_filter == "waitlisted":
                return []
            if year == 2026:
                return enrolled
            return []

        mock_repository.fetch_attendees.side_effect = fetch_attendees_side_effect

        result = await service.calculate_forecast(year=2026)

        s1 = next(s for s in result.sessions if s.session_cm_id == 1001)
        assert s1.pct_of_goal == 60.0  # 60/100 * 100
        assert s1.price is None
        assert s1.budget_revenue is None
        assert s1.actual_revenue is None
        assert s1.revenue_pct is None

    @pytest.mark.asyncio
    async def test_forecast_missing_budget_shows_none(self, service, mock_repository):
        """Sessions without budget config should have None for all budget fields."""
        sessions = {
            1001: create_mock_session(1001, "Session 1"),
            1002: create_mock_session(1002, "Session 2"),
        }
        mock_repository.fetch_sessions.return_value = sessions

        # Only session 1001 has budget config
        budget = dict([create_mock_budget_config(1001, participant_goal=100)])
        mock_repository.fetch_budget_config.return_value = budget

        async def fetch_attendees_side_effect(year, status_filter=None, **kwargs):
            return []

        mock_repository.fetch_attendees.side_effect = fetch_attendees_side_effect

        result = await service.calculate_forecast(year=2026)

        s2 = next(s for s in result.sessions if s.session_cm_id == 1002)
        assert s2.participant_goal is None
        assert s2.price is None
        assert s2.pct_of_goal is None
        assert s2.budget_revenue is None
        assert s2.actual_revenue is None
        assert s2.revenue_pct is None


# ============================================================================
# AG Session Merging Tests
# ============================================================================


class TestForecastAGSeparateRows:
    """An AG session has its own row, and its session's row counts it (owner, 2026-12-22)."""

    @pytest.mark.asyncio
    async def test_forecast_ag_as_separate_row(self, service, mock_repository):
        """The AG session keeps a row with its own attendees, marked as inside its session, which counts them too."""
        sessions = {
            1001: create_mock_session(1001, "Session 1", session_type="main"),
            2001: create_mock_session(2001, "AG Session 1", session_type="ag", parent_id=1001),
        }
        mock_repository.fetch_sessions.return_value = sessions

        enrolled = [
            create_mock_attendee(101, 1001),
            create_mock_attendee(102, 1001),
            create_mock_attendee(201, 2001),  # AG attendee
            create_mock_attendee(202, 2001),  # AG attendee
        ]

        async def fetch_attendees_side_effect(year, status_filter=None, **kwargs):
            if status_filter == "waitlisted":
                return []
            if year == 2026:
                return enrolled
            return []

        mock_repository.fetch_attendees.side_effect = fetch_attendees_side_effect

        result = await service.calculate_forecast(year=2026)

        # AG SHOULD appear as separate session
        session_types = {s.session_type for s in result.sessions}
        assert "ag" in session_types

        s1 = next(s for s in result.sessions if s.session_cm_id == 1001)
        assert (s1.enrolled, s1.parent_cm_id) == (4, None)

        ag = next(s for s in result.sessions if s.session_cm_id == 2001)
        assert (ag.enrolled, ag.parent_cm_id) == (2, 1001)

        # The grand total counts each camper's place once
        assert result.grand_total.enrolled == 4


# ============================================================================
# Prior Year Comparison Tests
# ============================================================================


class TestForecastPriorYear:
    """Test prior year and 2-year-prior enrollment comparison."""

    @pytest.mark.asyncio
    async def test_forecast_prior_year_comparison(self, service, mock_repository):
        """Prior year counts matched by session NAME across years, not cm_id."""
        current_sessions = {
            1001: create_mock_session(1001, "Session 1", year=2026),
            1002: create_mock_session(1002, "Session 2", year=2026),
        }

        prior_sessions = {
            9001: create_mock_session(9001, "Session 1", year=2025),
            9002: create_mock_session(9002, "Session 2", year=2025),
        }

        two_year_sessions = {
            8001: create_mock_session(8001, "Session 1", year=2024),
            8002: create_mock_session(8002, "Session 2", year=2024),
        }

        current_enrolled = [
            create_mock_attendee(101, 1001, year=2026),
            create_mock_attendee(102, 1002, year=2026),
        ]

        prior_enrolled = [
            *[create_mock_attendee(i, 9001, year=2025) for i in range(10, 30)],
            *[create_mock_attendee(i, 9002, year=2025) for i in range(30, 45)],
        ]

        two_year_enrolled = [
            *[create_mock_attendee(i, 8001, year=2024) for i in range(50, 68)],
            *[create_mock_attendee(i, 8002, year=2024) for i in range(68, 80)],
        ]

        async def fetch_sessions_side_effect(year, session_types=None):
            if year == 2026:
                return current_sessions
            if year == 2025:
                return prior_sessions
            if year == 2024:
                return two_year_sessions
            return {}

        async def fetch_attendees_side_effect(year, status_filter=None, **kwargs):
            if status_filter == "waitlisted":
                return []
            if year == 2026:
                return current_enrolled
            if year == 2025:
                return prior_enrolled
            if year == 2024:
                return two_year_enrolled
            return []

        mock_repository.fetch_sessions.side_effect = fetch_sessions_side_effect
        mock_repository.fetch_attendees.side_effect = fetch_attendees_side_effect

        result = await service.calculate_forecast(year=2026)

        s1 = next(s for s in result.sessions if s.session_cm_id == 1001)
        assert s1.prior_year_count == 20  # 10..30 = 20 attendees
        assert s1.two_year_prior_count == 18  # 50..68 = 18 attendees
        assert s1.participants_vs_prior_year == -19  # 1 - 20

        s2 = next(s for s in result.sessions if s.session_cm_id == 1002)
        assert s2.prior_year_count == 15  # 30..45 = 15 attendees
        assert s2.two_year_prior_count == 12  # 68..80 = 12 attendees
        assert s2.participants_vs_prior_year == -14  # 1 - 15


# ============================================================================
# Waitlist Tests
# ============================================================================


class TestForecastWaitlist:
    """Test waitlist counting."""

    @pytest.mark.asyncio
    async def test_forecast_waitlist_count(self, service, mock_repository):
        """Should separately count waitlisted attendees."""
        sessions = {1001: create_mock_session(1001, "Session 1")}
        mock_repository.fetch_sessions.return_value = sessions

        enrolled = [create_mock_attendee(i, 1001) for i in range(10)]
        waitlisted = [create_mock_attendee(100 + i, 1001, status="waitlisted") for i in range(3)]

        async def fetch_attendees_side_effect(year, status_filter=None, **kwargs):
            if status_filter == "waitlisted":
                if year == 2026:
                    return waitlisted
                return []
            if year == 2026:
                return enrolled
            return []

        mock_repository.fetch_attendees.side_effect = fetch_attendees_side_effect

        result = await service.calculate_forecast(year=2026)

        s1 = next(s for s in result.sessions if s.session_cm_id == 1001)
        assert s1.enrolled == 10
        assert s1.waitlisted == 3


# ============================================================================
# Grand Total Tests
# ============================================================================


class TestForecastGrandTotal:
    """Test grand total aggregation across sessions."""

    @pytest.mark.asyncio
    async def test_forecast_grand_total(self, service, mock_repository):
        """Grand total sums enrolled and waitlisted. Fee fields are None."""
        sessions = {
            1001: create_mock_session(1001, "Session 1"),
            1002: create_mock_session(1002, "Session 2"),
        }
        mock_repository.fetch_sessions.return_value = sessions

        enrolled = [
            *[create_mock_attendee(i, 1001) for i in range(20)],
            *[create_mock_attendee(i + 100, 1002) for i in range(15)],
        ]
        waitlisted = [
            create_mock_attendee(200, 1001, status="waitlisted"),
            *[create_mock_attendee(300 + i, 1002, status="waitlisted") for i in range(2)],
        ]

        async def fetch_attendees_side_effect(year, status_filter=None, **kwargs):
            if status_filter == "waitlisted":
                if year == 2026:
                    return waitlisted
                return []
            if year == 2026:
                return enrolled
            return []

        mock_repository.fetch_attendees.side_effect = fetch_attendees_side_effect

        result = await service.calculate_forecast(year=2026)

        gt = result.grand_total
        assert gt.enrolled == 35  # 20 + 15
        assert gt.waitlisted == 3  # 1 + 2

        # Fee-related fields should be None in grand total
        assert gt.price is None
        assert gt.budget_revenue is None
        assert gt.actual_revenue is None
        assert gt.revenue_pct is None

        # Delta fields also None when no budget config
        assert gt.participants_vs_budget is None
        assert gt.revenue_delta is None


# ============================================================================
# Session Filter Tests
# ============================================================================


class TestForecastSessionFilter:
    """Test filtering forecast to a specific session."""

    @pytest.mark.asyncio
    async def test_forecast_session_filter(self, service, mock_repository):
        """When session_cm_id provided, return that session plus AG children as separate rows."""
        sessions = {
            1001: create_mock_session(1001, "Session 1", session_type="main"),
            1002: create_mock_session(1002, "Session 2", session_type="main"),
            2001: create_mock_session(2001, "AG Session 1", session_type="ag", parent_id=1001),
        }
        mock_repository.fetch_sessions.return_value = sessions

        enrolled = [
            *[create_mock_attendee(i, 1001) for i in range(10)],
            *[create_mock_attendee(i + 100, 1002) for i in range(5)],
            *[create_mock_attendee(i + 200, 2001) for i in range(3)],
        ]

        async def fetch_attendees_side_effect(year, status_filter=None, **kwargs):
            if status_filter == "waitlisted":
                return []
            if year == 2026:
                return enrolled
            return []

        mock_repository.fetch_attendees.side_effect = fetch_attendees_side_effect

        result = await service.calculate_forecast(year=2026, session_cm_id=1001)

        # Session 1001 and its AG child both returned as separate rows
        assert len(result.sessions) == 2

        s1 = next(s for s in result.sessions if s.session_cm_id == 1001)
        assert s1.enrolled == 13  # Its own 10 and its AG cabin's 3

        ag = next(s for s in result.sessions if s.session_cm_id == 2001)
        assert ag.enrolled == 3  # Only AG attendees

        # Grand total includes both
        assert result.grand_total.enrolled == 13


# ============================================================================
# Whole-scope prior of a picked session: by its session lineage (session lineages PR2)
# ============================================================================


def _wire_scope_years(mock_repository, sessions_by_year, attendees_by_year, rows=()):
    async def fetch_sessions(year, session_types=None):
        sessions = sessions_by_year.get(year, {})
        return {k: v for k, v in sessions.items() if session_types is None or v.session_type in session_types}

    async def fetch_attendees(year, status_filter=None, **kwargs):
        return attendees_by_year.get(year, [])

    mock_repository.fetch_sessions.side_effect = fetch_sessions
    mock_repository.fetch_attendees.side_effect = fetch_attendees
    wire_session_lineages(mock_repository, sessions_by_year, rows)


class TestForecastScopePriorByLineage:
    @pytest.mark.asyncio
    async def test_a_renamed_pick_reads_its_prior_seasons_through_its_lineage_row(self, service, mock_repository):
        """The pick is this year's (2026) new id; a row at the start of the earlier id's run ties the two."""
        _wire_scope_years(
            mock_repository,
            {
                2026: {9100002: create_mock_session(9100002, "Session A Renamed", year=2026)},
                2025: {
                    9100001: create_mock_session(9100001, "Session A", year=2025),
                    9100005: create_mock_session(9100005, "Session J", year=2025),
                },
                2024: {9100001: create_mock_session(9100001, "Session A", year=2024)},
            },
            {
                2025: [create_mock_attendee(i, 9100001, year=2025) for i in range(2)]
                + [create_mock_attendee(i, 9100005, year=2025) for i in range(10, 13)],
                2024: [create_mock_attendee(i, 9100001, year=2024) for i in range(4)],
            },
            (LineageRow(2024, 9100001, "MAIN:session-a"), LineageRow(2026, 9100002, "MAIN:session-a")),
        )

        result = await service.calculate_forecast(
            year=2026, session_types=["main"], session_cm_id=9100002, today=date(2027, 6, 1)
        )

        camp = result.section_totals["camp"]
        assert (camp.prior_year_count, camp.two_year_prior_count) == (2, 4)

    @pytest.mark.asyncio
    async def test_a_new_id_with_last_years_name_and_no_row_has_no_prior(self, service, mock_repository):
        """The exact-name fallback is gone: with no row the pick has no earlier season, so no comparison."""
        _wire_scope_years(
            mock_repository,
            {
                2026: {9100031: create_mock_session(9100031, "Session B", year=2026)},
                2025: {9100030: create_mock_session(9100030, "Session B", year=2025)},
            },
            {2025: [create_mock_attendee(i, 9100030, year=2025) for i in range(3)]},
        )

        result = await service.calculate_forecast(
            year=2026, session_types=["main"], session_cm_id=9100031, today=date(2027, 6, 1)
        )

        assert result.section_totals["camp"].prior_year_count is None


# ============================================================================
# Row priors by session lineage (session lineages PR2)
# ============================================================================


def _wire_lineage_years(mock_repository, sessions_by_year, attendees_by_year, rows=()):
    """Per-year sessions and enrolled attendees, and the lineage reads from the same sessions plus in-test rows."""

    async def fetch_sessions(year, session_types=None):
        sessions = sessions_by_year.get(year, {})
        return {k: v for k, v in sessions.items() if session_types is None or v.session_type in session_types}

    async def fetch_attendees(year, status_filter=None, **kwargs):
        if status_filter == "waitlisted":
            return []
        return attendees_by_year.get(year, [])

    mock_repository.fetch_sessions.side_effect = fetch_sessions
    mock_repository.fetch_attendees.side_effect = fetch_attendees
    wire_session_lineages(mock_repository, sessions_by_year, rows)


def _enrolled(year: int, cm_id: int, n: int, first: int = 100) -> list[Any]:
    return [create_mock_attendee(first + i, cm_id, year=year) for i in range(n)]


class TestForecastRowPriorByLineage:
    """A row's prior is "the same session" last year (and two years ago) by its session lineage, not by name."""

    @pytest.mark.asyncio
    async def test_a_renamed_session_reads_its_prior_through_its_lineage_row(self, service, mock_repository):
        """2026's new id is 2025's and 2024's session through a row at the start of each id's run."""
        _wire_lineage_years(
            mock_repository,
            {
                2026: {9100002: create_mock_session(9100002, "Session A Renamed", year=2026, session_type="embedded")},
                2025: {9100001: create_mock_session(9100001, "Session A", year=2025, session_type="embedded")},
                2024: {9100001: create_mock_session(9100001, "Session A", year=2024, session_type="embedded")},
            },
            {2026: _enrolled(2026, 9100002, 1), 2025: _enrolled(2025, 9100001, 15), 2024: _enrolled(2024, 9100001, 9)},
            (LineageRow(2024, 9100001, "SUM:session-a"), LineageRow(2026, 9100002, "SUM:session-a")),
        )

        result = await service.calculate_forecast(year=2026)

        row = next(s for s in result.sessions if s.session_cm_id == 9100002)
        assert row.prior_year_count == 15
        assert row.two_year_prior_count == 9

    @pytest.mark.asyncio
    async def test_a_new_id_with_last_years_name_and_no_row_reads_as_new(self, service, mock_repository):
        """The name no longer pairs: with no row, a new id has no prior (the audit line flags it for review)."""
        _wire_lineage_years(
            mock_repository,
            {
                2026: {9100031: create_mock_session(9100031, "Session B", year=2026)},
                2025: {9100030: create_mock_session(9100030, "Session B", year=2025)},
            },
            {2026: _enrolled(2026, 9100031, 1), 2025: _enrolled(2025, 9100030, 12)},
        )

        result = await service.calculate_forecast(year=2026)

        row = next(s for s in result.sessions if s.session_cm_id == 9100031)
        assert row.prior_year_count is None

    @pytest.mark.asyncio
    async def test_a_kept_id_pairs_whatever_its_name(self, service, mock_repository):
        _wire_lineage_years(
            mock_repository,
            {
                2026: {9100040: create_mock_session(9100040, "Session C (new name)", year=2026)},
                2025: {9100040: create_mock_session(9100040, "Session C", year=2025)},
            },
            {2026: _enrolled(2026, 9100040, 1), 2025: _enrolled(2025, 9100040, 7)},
        )

        result = await service.calculate_forecast(year=2026)

        assert next(s for s in result.sessions if s.session_cm_id == 9100040).prior_year_count == 7

    @pytest.mark.asyncio
    async def test_a_session_whose_prior_ran_in_parts_reads_every_part(self, service, mock_repository):
        _wire_lineage_years(
            mock_repository,
            {
                2026: {9100053: create_mock_session(9100053, "Quest North", year=2026, session_type="quest")},
                2025: {
                    9100051: create_mock_session(9100051, "Quest North A", year=2025, session_type="quest"),
                    9100052: create_mock_session(9100052, "Quest North B", year=2025, session_type="quest"),
                },
            },
            {2026: _enrolled(2026, 9100053, 1), 2025: _enrolled(2025, 9100051, 4) + _enrolled(2025, 9100052, 6, 200)},
            (
                LineageRow(2025, 9100051, "QST:north", role="part"),
                LineageRow(2025, 9100052, "QST:north", role="part"),
                LineageRow(2026, 9100053, "QST:north"),
            ),
        )

        result = await service.calculate_forecast(year=2026, session_types=["quest"])

        assert next(s for s in result.sessions if s.session_cm_id == 9100053).prior_year_count == 10

    @pytest.mark.asyncio
    async def test_parts_this_year_compare_together_with_last_years_session(self, service, mock_repository):
        """As Today pairs a split: one part carries the comparison, and neither is compared with the whole alone."""
        _wire_lineage_years(
            mock_repository,
            {
                2026: {
                    9100051: create_mock_session(9100051, "Quest North A", year=2026, session_type="quest"),
                    9100052: create_mock_session(9100052, "Quest North B", year=2026, session_type="quest"),
                },
                2025: {9100053: create_mock_session(9100053, "Quest North", year=2025, session_type="quest")},
            },
            {2025: _enrolled(2025, 9100053, 8)},
            (
                LineageRow(2025, 9100053, "QST:north"),
                LineageRow(2026, 9100051, "QST:north", role="part"),
                LineageRow(2026, 9100052, "QST:north", role="part"),
            ),
        )

        result = await service.calculate_forecast(year=2026, session_types=["quest"])

        by_id = {s.session_cm_id: s for s in result.sessions}
        assert (by_id[9100051].prior_year_count, by_id[9100051].split_with) == (8, ["Quest North B"])
        assert (by_id[9100052].prior_year_count, by_id[9100052].split_with) == (None, ["Quest North A"])

    @pytest.mark.asyncio
    async def test_a_placeholder_has_no_prior(self, service, mock_repository):
        _wire_lineage_years(
            mock_repository,
            {
                2026: {9100060: create_mock_session(9100060, "Session D", year=2026)},
                2025: {9100060: create_mock_session(9100060, "Session D", year=2025)},
            },
            {2025: _enrolled(2025, 9100060, 5)},
            (LineageRow(2026, 9100060, "MAIN:session-d", role="placeholder"),),
        )

        result = await service.calculate_forecast(year=2026)

        assert next(s for s in result.sessions if s.session_cm_id == 9100060).prior_year_count is None

    @pytest.mark.asyncio
    async def test_an_ag_row_follows_its_renamed_parent(self, service, mock_repository):
        """AG cabins pair through their parent: a renamed parent's row carries its AG cabins with it."""
        s2026 = _ag_sessions(2026, 9100072, "Session E Renamed", {9100082: "AG E (7th grade)"})
        s2025 = _ag_sessions(2025, 9100071, "Session E", {9100081: "AG E (8th grade)"})
        _wire_lineage_years(
            mock_repository,
            {2026: s2026, 2025: s2025},
            {2025: _enrolled(2025, 9100081, 6) + _enrolled(2025, 9100071, 3, 200)},
            (LineageRow(2025, 9100071, "MAIN:session-e"), LineageRow(2026, 9100072, "MAIN:session-e")),
        )

        result = await service.calculate_forecast(year=2026)

        by_id = {s.session_cm_id: s for s in result.sessions}
        assert by_id[9100082].prior_year_count == 6
        assert by_id[9100072].prior_year_count == 9  # its own 3 and the cabin's 6


# ============================================================================
# Delta Field Tests
# ============================================================================


class TestForecastDeltaFields:
    """Test the 3 new delta fields: participants_vs_budget, participants_vs_prior_year, revenue_delta."""

    @pytest.mark.asyncio
    async def test_delta_fields_with_budget(self, service, mock_repository):
        """participants_vs_budget = enrolled - goal, revenue_delta = actual - budget."""
        sessions = {
            1001: create_mock_session(1001, "Session 1"),
        }
        mock_repository.fetch_sessions.return_value = sessions

        budget = dict([create_mock_budget_config(1001, participant_goal=100)])
        mock_repository.fetch_budget_config.return_value = budget
        mock_repository.fetch_session_prices.return_value = {1001: 2500.0}

        enrolled = [create_mock_attendee(i, 1001) for i in range(50)]

        async def fetch_attendees_side_effect(year, status_filter=None, **kwargs):
            if status_filter == "waitlisted":
                return []
            if year == 2026:
                return enrolled
            return []

        mock_repository.fetch_attendees.side_effect = fetch_attendees_side_effect

        result = await service.calculate_forecast(year=2026)

        s1 = next(s for s in result.sessions if s.session_cm_id == 1001)
        assert s1.participants_vs_budget == -50  # 50 - 100
        assert s1.revenue_delta == -125000.0  # (50*2500) - (100*2500)

    @pytest.mark.asyncio
    async def test_delta_fields_with_prior_year(self, service, mock_repository):
        """participants_vs_prior_year = enrolled - prior_year_count."""
        current_sessions = {
            1001: create_mock_session(1001, "Session 1", year=2026),
        }
        prior_sessions = {
            9001: create_mock_session(9001, "Session 1", year=2025),
        }

        current_enrolled = [create_mock_attendee(i, 1001, year=2026) for i in range(30)]
        prior_enrolled = [create_mock_attendee(i, 9001, year=2025) for i in range(10, 35)]

        async def fetch_sessions_side_effect(year, session_types=None):
            if year == 2026:
                return current_sessions
            if year == 2025:
                return prior_sessions
            return {}

        async def fetch_attendees_side_effect(year, status_filter=None, **kwargs):
            if status_filter == "waitlisted":
                return []
            if year == 2026:
                return current_enrolled
            if year == 2025:
                return prior_enrolled
            return []

        mock_repository.fetch_sessions.side_effect = fetch_sessions_side_effect
        mock_repository.fetch_attendees.side_effect = fetch_attendees_side_effect

        result = await service.calculate_forecast(year=2026)

        s1 = next(s for s in result.sessions if s.session_cm_id == 1001)
        assert s1.participants_vs_prior_year == 5  # 30 - 25

    @pytest.mark.asyncio
    async def test_delta_fields_none_without_config(self, service, mock_repository):
        """Delta fields are None when inputs are missing."""
        sessions = {1001: create_mock_session(1001, "Session 1")}

        # Ruling 7: a prior year that OFFERED the session with nobody counted reads 0, so "no prior
        # year data" now means no prior-year session at all: only 2026 has sessions.
        async def fetch_sessions_side_effect(year, session_types=None):
            return sessions if year == 2026 else {}

        mock_repository.fetch_sessions.side_effect = fetch_sessions_side_effect

        enrolled = [create_mock_attendee(i, 1001) for i in range(10)]

        async def fetch_attendees_side_effect(year, status_filter=None, **kwargs):
            if status_filter == "waitlisted":
                return []
            if year == 2026:
                return enrolled
            return []

        mock_repository.fetch_attendees.side_effect = fetch_attendees_side_effect

        result = await service.calculate_forecast(year=2026)

        s1 = next(s for s in result.sessions if s.session_cm_id == 1001)
        assert s1.participants_vs_budget is None  # no goal configured
        assert s1.participants_vs_prior_year is None  # no prior year data
        assert s1.revenue_delta is None  # no fee configured

    @pytest.mark.asyncio
    async def test_grand_total_delta_fields(self, service, mock_repository):
        """Grand total should compute delta fields from totals."""
        sessions = {
            1001: create_mock_session(1001, "Session 1"),
            1002: create_mock_session(1002, "Session 2"),
        }
        mock_repository.fetch_sessions.return_value = sessions

        budget = dict(
            [
                create_mock_budget_config(1001, participant_goal=100),
                create_mock_budget_config(1002, participant_goal=80),
            ]
        )
        mock_repository.fetch_budget_config.return_value = budget
        mock_repository.fetch_session_prices.return_value = {1001: 2500.0, 1002: 3000.0}

        prior_sessions = {
            9001: create_mock_session(9001, "Session 1", year=2025),
            9002: create_mock_session(9002, "Session 2", year=2025),
        }

        enrolled = [
            *[create_mock_attendee(i, 1001) for i in range(50)],
            *[create_mock_attendee(i + 100, 1002) for i in range(40)],
        ]
        prior_enrolled = [
            *[create_mock_attendee(i, 9001, year=2025) for i in range(10, 55)],
            *[create_mock_attendee(i, 9002, year=2025) for i in range(60, 95)],
        ]

        async def fetch_sessions_side_effect(year, session_types=None):
            if year == 2026:
                return sessions
            if year == 2025:
                return prior_sessions
            return {}

        async def fetch_attendees_side_effect(year, status_filter=None, **kwargs):
            if status_filter == "waitlisted":
                return []
            if year == 2026:
                return enrolled
            if year == 2025:
                return prior_enrolled
            return []

        mock_repository.fetch_sessions.side_effect = fetch_sessions_side_effect
        mock_repository.fetch_attendees.side_effect = fetch_attendees_side_effect

        result = await service.calculate_forecast(year=2026)

        gt = result.grand_total
        # Total enrolled: 50 + 40 = 90, total goal: 100 + 80 = 180
        assert gt.participants_vs_budget == -90  # 90 - 180
        # Total prior: 45 + 35 = 80
        assert gt.participants_vs_prior_year == 10  # 90 - 80
        # Total budget rev: 100*2500 + 80*3000 = 490000
        # Total actual rev: 50*2500 + 40*3000 = 245000
        assert gt.revenue_delta == -245000.0  # 245000 - 490000


# ============================================================================
# Prior Year Failure Graceful Degradation Tests
# ============================================================================


class TestForecastPriorYearFailure:
    """Test that prior year fetch failures degrade gracefully."""

    @pytest.mark.asyncio
    async def test_prior_year_fetch_failure_returns_valid_forecast(self, service, mock_repository):
        """When prior year data fetch fails, forecast should still return with null prior fields.

        This handles intermittent PocketBase 400 errors from concurrent SQLite access.
        Prior year data is "nice to have" — failures should not crash the endpoint.
        """
        sessions = {
            1001: create_mock_session(1001, "Session 1"),
            1002: create_mock_session(1002, "Session 2"),
        }

        enrolled = [
            *[create_mock_attendee(i, 1001) for i in range(50)],
            *[create_mock_attendee(i + 100, 1002) for i in range(40)],
        ]

        budget = dict(
            [
                create_mock_budget_config(1001, participant_goal=100),
                create_mock_budget_config(1002, participant_goal=80),
            ]
        )

        async def fetch_sessions_side_effect(year, session_types=None):
            if year == 2026:
                return sessions
            # Prior year fetches fail
            raise Exception("PocketBase 400: expand relation session not found")

        async def fetch_attendees_side_effect(year, status_filter=None, **kwargs):
            if status_filter == "waitlisted":
                return []
            if year == 2026:
                return enrolled
            # Prior year fetches fail
            raise Exception("PocketBase 400: expand relation session not found")

        mock_repository.fetch_sessions.side_effect = fetch_sessions_side_effect
        mock_repository.fetch_attendees.side_effect = fetch_attendees_side_effect
        mock_repository.fetch_budget_config.return_value = budget
        mock_repository.fetch_session_prices.return_value = {1001: 2500.0, 1002: 3000.0}

        result = await service.calculate_forecast(year=2026)

        # Forecast should succeed with current year data
        assert result.year == 2026
        assert len(result.sessions) == 2

        # Current year enrollment should be correct
        s1 = next(s for s in result.sessions if s.session_cm_id == 1001)
        assert s1.enrolled == 50
        assert s1.participant_goal == 100
        assert s1.pct_of_goal == 50.0

        s2 = next(s for s in result.sessions if s.session_cm_id == 1002)
        assert s2.enrolled == 40

        # Prior year fields should be None (not available)
        assert s1.prior_year_count is None
        assert s1.two_year_prior_count is None
        assert s1.participants_vs_prior_year is None

        assert s2.prior_year_count is None
        assert s2.two_year_prior_count is None
        assert s2.participants_vs_prior_year is None

        # Grand total prior fields should also be None
        assert result.grand_total.prior_year_count is None
        assert result.grand_total.two_year_prior_count is None
        assert result.grand_total.participants_vs_prior_year is None


# ============================================================================
# Reconstruction Lookback Tests
# ============================================================================


class TestForecastReconstructionLookback:
    """Test historical forecast viewing via day_offset using reconstruction."""

    @pytest.mark.asyncio
    async def test_day_offset_uses_reconstruction(self, service, mock_repository):
        """When day_offset is provided, enrolled/waitlisted come from reconstruction."""
        sessions = {1001: create_mock_session(1001, "Session 1")}
        mock_repository.fetch_sessions.return_value = sessions
        mock_repository.fetch_registration_dates.return_value = {
            "priority_reg_date": "2025-10-15",
        }
        mock_repository.fetch_budget_config.return_value = dict([create_mock_budget_config(1001, participant_goal=100)])
        mock_repository.fetch_session_prices.return_value = {1001: 1000.0}

        from types import SimpleNamespace

        # Provide attendees that reconstruct to 50 enrolled at offset 123
        current_attendees = [
            SimpleNamespace(
                person_id=i,
                year=2026,
                status="enrolled",
                status_id=2,
                enrollment_date=f"2025-10-{16 + (i % 10):02d}",
                effective_date=f"2025-10-{16 + (i % 10):02d}",
                expand={
                    "session": SimpleNamespace(
                        cm_id=1001,
                        name="Session 1",
                        session_type="main",
                        parent_id=None,
                        start_date="2026-06-15",
                        end_date="2026-07-15",
                    ),
                    "person": SimpleNamespace(gender="M", cm_id=i + 1000),
                },
            )
            for i in range(50)
        ]

        mock_repository.fetch_attendees_with_dates.return_value = current_attendees

        result = await service.calculate_forecast(year=2026, day_offset=123)

        session = result.sessions[0]
        assert session.enrolled == 50

    @pytest.mark.asyncio
    async def test_day_offset_none_uses_live_data(self, service, mock_repository):
        """When day_offset is None (default), behavior is unchanged — live attendee data."""
        sessions = {1001: create_mock_session(1001, "Session 1")}
        mock_repository.fetch_sessions.return_value = sessions

        enrolled = [create_mock_attendee(101, 1001)]

        async def fetch_attendees_side_effect(year, status_filter=None, **kwargs):
            if status_filter == "waitlisted":
                return []
            return enrolled

        mock_repository.fetch_attendees.side_effect = fetch_attendees_side_effect

        result = await service.calculate_forecast(year=2026)

        assert result.sessions[0].enrolled == 1

    @pytest.mark.asyncio
    async def test_day_offset_preserves_budget_config(self, service, mock_repository):
        """Budget goals should use current config even in day_offset mode."""
        sessions = {1001: create_mock_session(1001, "Session 1")}
        mock_repository.fetch_sessions.return_value = sessions
        mock_repository.fetch_registration_dates.return_value = {
            "priority_reg_date": "2025-10-15",
        }
        mock_repository.fetch_budget_config.return_value = dict([create_mock_budget_config(1001, participant_goal=100)])
        mock_repository.fetch_session_prices.return_value = {1001: 1000.0}

        from types import SimpleNamespace

        current_attendees = [
            SimpleNamespace(
                person_id=i,
                year=2026,
                status="enrolled",
                status_id=2,
                enrollment_date="2025-10-20",
                effective_date="2025-10-20",
                expand={
                    "session": SimpleNamespace(
                        cm_id=1001,
                        name="Session 1",
                        session_type="main",
                        parent_id=None,
                        start_date="2026-06-15",
                        end_date="2026-07-15",
                    ),
                    "person": SimpleNamespace(gender="M", cm_id=i + 1000),
                },
            )
            for i in range(50)
        ]

        mock_repository.fetch_attendees_with_dates.return_value = current_attendees

        result = await service.calculate_forecast(year=2026, day_offset=123)

        session = result.sessions[0]
        assert session.participant_goal == 100
        assert session.price == 1000

    @pytest.mark.asyncio
    async def test_response_has_week_and_day_offset(self, service, mock_repository):
        """Response should include week_number and day_offset when day_offset is set."""
        sessions = {1001: create_mock_session(1001, "Session 1")}
        mock_repository.fetch_sessions.return_value = sessions
        mock_repository.fetch_registration_dates.return_value = {
            "priority_reg_date": "2025-10-15",
        }
        mock_repository.fetch_budget_config.return_value = {}
        mock_repository.fetch_attendees_with_dates.return_value = []

        result = await service.calculate_forecast(year=2026, day_offset=123)
        assert result.week_number == 18  # 123 // 7 + 1 = 18 (1-based)
        assert result.day_offset == 123

    @pytest.mark.asyncio
    async def test_no_week_or_day_offset_in_response_for_live(self, service, mock_repository):
        """Response should have week_number=None and day_offset=None for live data."""
        sessions = {1001: create_mock_session(1001, "Session 1")}
        mock_repository.fetch_sessions.return_value = sessions
        mock_repository.fetch_attendees.return_value = []

        result = await service.calculate_forecast(year=2026)
        assert result.week_number is None
        assert result.day_offset is None

    @pytest.mark.asyncio
    async def test_week_one_includes_first_day(self, service, mock_repository):
        """Week 1 (day_offset=0) should include registration data from the anchor date."""
        sessions = {1001: create_mock_session(1001, "Session 1")}
        mock_repository.fetch_sessions.return_value = sessions
        mock_repository.fetch_registration_dates.return_value = {
            "priority_reg_date": "2025-10-15",
        }
        mock_repository.fetch_budget_config.return_value = {}

        from types import SimpleNamespace

        # 3 attendees registered on the anchor date itself (Oct 15)
        attendees = [
            SimpleNamespace(
                person_id=i,
                year=2026,
                status="enrolled",
                status_id=2,
                enrollment_date="2025-10-15",
                effective_date="2025-10-15",
                expand={
                    "session": SimpleNamespace(
                        cm_id=1001,
                        name="Session 1",
                        session_type="main",
                        parent_id=None,
                        start_date="2026-06-15",
                        end_date="2026-07-15",
                    ),
                    "person": SimpleNamespace(gender="M", cm_id=i + 1000),
                },
            )
            for i in range(3)
        ]
        mock_repository.fetch_attendees_with_dates.return_value = attendees

        result = await service.calculate_forecast(year=2026, day_offset=0)

        s1 = result.sessions[0]
        # day_offset=0 with inclusive cutoff should count these 3 attendees
        assert s1.enrolled == 3
        assert result.week_number == 1  # 0 // 7 + 1 = 1 (1-based)


# ============================================================================
# Day Offset with Reconstruction Tests
# ============================================================================


class TestForecastWithDayOffset:
    """Test forecast with day_offset using reconstruction for prior years."""

    @pytest.mark.asyncio
    async def test_day_offset_uses_reconstruction_for_prior_year(self, mock_repository, service):
        """Prior year counts should come from reconstruction at same offset."""
        current_sessions = {
            1001: create_mock_session(1001, "Session 1", year=2026),
        }
        prior_sessions = {
            9001: create_mock_session(9001, "Session 1", year=2025),
        }

        async def fetch_sessions_side_effect(year, session_types=None):
            if year == 2026:
                return current_sessions
            if year == 2025:
                return prior_sessions
            return {}

        mock_repository.fetch_sessions.side_effect = fetch_sessions_side_effect

        async def fetch_reg_dates_side_effect(year, *, strict=False):
            if year == 2026:
                return {"priority_reg_date": "2025-10-15"}
            if year == 2025:
                return {"priority_reg_date": "2024-10-10"}
            return {}

        mock_repository.fetch_registration_dates.side_effect = fetch_reg_dates_side_effect
        mock_repository.fetch_budget_config.return_value = {}

        from types import SimpleNamespace

        # Current year: 75 attendees enrolled within offset 123 of 2025-10-15
        current_attendees = [
            SimpleNamespace(
                person_id=i,
                year=2026,
                status="enrolled",
                status_id=2,
                enrollment_date=f"2025-10-{16 + (i % 10):02d}",
                effective_date=f"2025-10-{16 + (i % 10):02d}",
                expand={
                    "session": SimpleNamespace(
                        cm_id=1001,
                        name="Session 1",
                        session_type="main",
                        parent_id=None,
                        start_date="2026-06-15",
                        end_date="2026-07-15",
                    ),
                    "person": SimpleNamespace(gender="M", cm_id=i + 1000),
                },
            )
            for i in range(75)
        ]

        # Prior year: 20 attendees enrolled within offset 123 of 2024-10-10
        prior_attendees = [
            SimpleNamespace(
                person_id=i,
                year=2025,
                status="enrolled",
                status_id=2,
                enrollment_date=f"2024-10-{15 + (i % 10):02d}",
                effective_date=f"2024-10-{15 + (i % 10):02d}",
                expand={
                    "session": SimpleNamespace(
                        cm_id=9001,
                        name="Session 1",
                        session_type="main",
                        parent_id=None,
                        start_date="2025-06-15",
                        end_date="2025-07-15",
                    )
                },
            )
            for i in range(20)
        ]

        async def fetch_attendees_with_dates_side_effect(year, expand_person=False):
            if year == 2026:
                return current_attendees
            if year == 2025:
                return prior_attendees
            return []

        mock_repository.fetch_attendees_with_dates.side_effect = fetch_attendees_with_dates_side_effect

        result = await service.calculate_forecast(year=2026, day_offset=123)

        s1 = next(s for s in result.sessions if s.session_cm_id == 1001)
        assert s1.enrolled == 75
        assert s1.prior_year_count == 20
        assert s1.participants_vs_prior_year == 55  # 75 - 20

    @pytest.mark.asyncio
    async def test_day_offset_none_uses_live_mode(self, mock_repository, service):
        """day_offset=None should use live attendee data (existing behavior)."""
        sessions = {1001: create_mock_session(1001, "Session 1")}
        mock_repository.fetch_sessions.return_value = sessions

        enrolled = [create_mock_attendee(i, 1001) for i in range(5)]

        async def fetch_attendees_side_effect(year, status_filter=None, **kwargs):
            if status_filter == "waitlisted":
                return []
            if year == 2026:
                return enrolled
            return []

        mock_repository.fetch_attendees.side_effect = fetch_attendees_side_effect

        result = await service.calculate_forecast(year=2026)

        assert result.sessions[0].enrolled == 5
        # Live mode now reads the anchor (row 26, same-point prior) but never reconstructs this year
        mock_repository.fetch_attendees_with_dates.assert_not_called()
        assert result.week_number is None
        assert result.day_offset is None

    @pytest.mark.asyncio
    async def test_response_has_week_number_and_day_offset(self, mock_repository, service):
        """Response should include week_number and day_offset when day_offset is set."""
        sessions = {1001: create_mock_session(1001, "Session 1")}
        mock_repository.fetch_sessions.return_value = sessions
        mock_repository.fetch_registration_dates.return_value = {
            "priority_reg_date": "2025-10-15",
        }
        mock_repository.fetch_budget_config.return_value = {}
        mock_repository.fetch_attendees_with_dates.return_value = []

        result = await service.calculate_forecast(year=2026, day_offset=49)

        assert result.week_number == 8  # 49 // 7 + 1 = 8 (1-based)
        assert result.day_offset == 49


# ============================================================================
# Gender Fields Tests
# ============================================================================


class TestForecastGenderFields:
    """Test gender field population from reconstruction and live data."""

    @pytest.mark.asyncio
    async def test_gender_from_reconstruction(self, service, mock_repository):
        """Reconstruction mode should populate enrolled_boys and enrolled_girls."""
        sessions = {1001: create_mock_session(1001, "Session 1")}
        mock_repository.fetch_sessions.return_value = sessions
        mock_repository.fetch_registration_dates.return_value = {"priority_reg_date": "2025-10-15"}
        mock_repository.fetch_budget_config.return_value = {}

        from types import SimpleNamespace

        # 42 boys + 38 girls = 80 enrolled
        boys = [
            SimpleNamespace(
                person_id=i,
                year=2026,
                status="enrolled",
                status_id=2,
                enrollment_date="2025-10-20",
                effective_date="2025-10-20",
                expand={
                    "session": SimpleNamespace(
                        cm_id=1001,
                        name="Session 1",
                        session_type="main",
                        parent_id=None,
                        start_date="2026-06-15",
                        end_date="2026-07-15",
                    ),
                    "person": SimpleNamespace(gender="M", cm_id=i + 1000),
                },
            )
            for i in range(42)
        ]
        girls = [
            SimpleNamespace(
                person_id=i + 100,
                year=2026,
                status="enrolled",
                status_id=2,
                enrollment_date="2025-10-20",
                effective_date="2025-10-20",
                expand={
                    "session": SimpleNamespace(
                        cm_id=1001,
                        name="Session 1",
                        session_type="main",
                        parent_id=None,
                        start_date="2026-06-15",
                        end_date="2026-07-15",
                    ),
                    "person": SimpleNamespace(gender="F", cm_id=i + 2000),
                },
            )
            for i in range(38)
        ]

        mock_repository.fetch_attendees_with_dates.return_value = boys + girls

        result = await service.calculate_forecast(year=2026, day_offset=7)
        s1 = result.sessions[0]
        assert s1.enrolled == 80
        assert s1.enrolled_boys == 42
        assert s1.enrolled_girls == 38

    @pytest.mark.asyncio
    async def test_gender_null_when_no_person_expand(self, service, mock_repository):
        """Reconstruction without person expand should return null gender fields."""
        sessions = {1001: create_mock_session(1001, "Session 1")}
        mock_repository.fetch_sessions.return_value = sessions
        mock_repository.fetch_registration_dates.return_value = {"priority_reg_date": "2025-10-15"}
        mock_repository.fetch_budget_config.return_value = {}

        from types import SimpleNamespace

        # Attendees without person expand
        attendees = [
            SimpleNamespace(
                person_id=i,
                year=2026,
                status="enrolled",
                status_id=2,
                enrollment_date="2025-10-20",
                effective_date="2025-10-20",
                expand={
                    "session": SimpleNamespace(
                        cm_id=1001,
                        name="Session 1",
                        session_type="main",
                        parent_id=None,
                        start_date="2026-06-15",
                        end_date="2026-07-15",
                    ),
                },
            )
            for i in range(10)
        ]

        mock_repository.fetch_attendees_with_dates.return_value = attendees

        result = await service.calculate_forecast(year=2026, day_offset=7)
        s1 = result.sessions[0]
        assert s1.enrolled == 10
        assert s1.enrolled_boys is None
        assert s1.enrolled_girls is None

    @pytest.mark.asyncio
    async def test_gender_grand_total(self, service, mock_repository):
        """Grand total should sum gender counts with null-aware logic."""
        sessions = {
            1001: create_mock_session(1001, "Session 1"),
            1002: create_mock_session(1002, "Session 2"),
        }
        mock_repository.fetch_sessions.return_value = sessions
        mock_repository.fetch_registration_dates.return_value = {"priority_reg_date": "2025-10-15"}
        mock_repository.fetch_budget_config.return_value = {}

        from types import SimpleNamespace

        # Session 1001: 42 boys + 38 girls = 80
        # Session 1002: 30 boys + 30 girls = 60
        attendees = []
        for i in range(42):
            attendees.append(
                SimpleNamespace(
                    person_id=i,
                    year=2026,
                    status="enrolled",
                    status_id=2,
                    enrollment_date="2025-10-20",
                    effective_date="2025-10-20",
                    expand={
                        "session": SimpleNamespace(
                            cm_id=1001,
                            name="Session 1",
                            session_type="main",
                            parent_id=None,
                            start_date="2026-06-15",
                            end_date="2026-07-15",
                        ),
                        "person": SimpleNamespace(gender="M", cm_id=i + 1000),
                    },
                )
            )
        for i in range(38):
            attendees.append(
                SimpleNamespace(
                    person_id=i + 100,
                    year=2026,
                    status="enrolled",
                    status_id=2,
                    enrollment_date="2025-10-20",
                    effective_date="2025-10-20",
                    expand={
                        "session": SimpleNamespace(
                            cm_id=1001,
                            name="Session 1",
                            session_type="main",
                            parent_id=None,
                            start_date="2026-06-15",
                            end_date="2026-07-15",
                        ),
                        "person": SimpleNamespace(gender="F", cm_id=i + 2000),
                    },
                )
            )
        for i in range(30):
            attendees.append(
                SimpleNamespace(
                    person_id=i + 200,
                    year=2026,
                    status="enrolled",
                    status_id=2,
                    enrollment_date="2025-10-20",
                    effective_date="2025-10-20",
                    expand={
                        "session": SimpleNamespace(
                            cm_id=1002,
                            name="Session 2",
                            session_type="main",
                            parent_id=None,
                            start_date="2026-06-15",
                            end_date="2026-07-15",
                        ),
                        "person": SimpleNamespace(gender="M", cm_id=i + 3000),
                    },
                )
            )
        for i in range(30):
            attendees.append(
                SimpleNamespace(
                    person_id=i + 300,
                    year=2026,
                    status="enrolled",
                    status_id=2,
                    enrollment_date="2025-10-20",
                    effective_date="2025-10-20",
                    expand={
                        "session": SimpleNamespace(
                            cm_id=1002,
                            name="Session 2",
                            session_type="main",
                            parent_id=None,
                            start_date="2026-06-15",
                            end_date="2026-07-15",
                        ),
                        "person": SimpleNamespace(gender="F", cm_id=i + 4000),
                    },
                )
            )

        mock_repository.fetch_attendees_with_dates.return_value = attendees

        result = await service.calculate_forecast(year=2026, day_offset=7)
        assert result.grand_total.enrolled_boys == 72
        assert result.grand_total.enrolled_girls == 68

    @pytest.mark.asyncio
    async def test_gender_from_live_mode(self, service, mock_repository):
        """Live mode (day_offset=None) should populate gender fields from person expand."""
        sessions = {1001: create_mock_session(1001, "Session 1")}
        mock_repository.fetch_sessions.return_value = sessions

        enrolled = [create_mock_attendee(i, 1001, gender="M") for i in range(45)] + [
            create_mock_attendee(i + 100, 1001, gender="F") for i in range(35)
        ]

        async def fetch_attendees_side_effect(year, status_filter=None, **kwargs):
            if status_filter == "waitlisted":
                return []
            return enrolled

        mock_repository.fetch_attendees.side_effect = fetch_attendees_side_effect

        result = await service.calculate_forecast(year=2026)
        s1 = result.sessions[0]
        assert s1.enrolled == 80
        assert s1.enrolled_boys == 45
        assert s1.enrolled_girls == 35

        # Verify repository was called with expand_person=True
        mock_repository.fetch_attendees.assert_any_call(2026, expand_person=True)

    @pytest.mark.asyncio
    async def test_gender_null_in_live_mode_without_person(self, service, mock_repository):
        """Live mode without person expand should return null gender fields."""
        sessions = {1001: create_mock_session(1001, "Session 1")}
        mock_repository.fetch_sessions.return_value = sessions

        # create_mock_attendee builds expand={"session": ...} with no "person" key
        enrolled = [create_mock_attendee(i, 1001) for i in range(10)]

        async def fetch_attendees_side_effect(year, status_filter=None, **kwargs):
            if status_filter == "waitlisted":
                return []
            return enrolled

        mock_repository.fetch_attendees.side_effect = fetch_attendees_side_effect

        result = await service.calculate_forecast(year=2026)
        s1 = result.sessions[0]
        assert s1.enrolled == 10
        assert s1.enrolled_boys is None
        assert s1.enrolled_girls is None

    @pytest.mark.asyncio
    async def test_gender_grand_total_live_mode(self, service, mock_repository):
        """Grand total should aggregate gender counts in live mode."""
        sessions = {
            1001: create_mock_session(1001, "Session 1"),
            1002: create_mock_session(1002, "Session 2"),
        }
        mock_repository.fetch_sessions.return_value = sessions

        # Session 1001: 20 boys + 15 girls
        # Session 1002: 10 boys + 25 girls
        enrolled = (
            [create_mock_attendee(i, 1001, gender="M") for i in range(20)]
            + [create_mock_attendee(i + 100, 1001, gender="F") for i in range(15)]
            + [create_mock_attendee(i + 200, 1002, gender="M") for i in range(10)]
            + [create_mock_attendee(i + 300, 1002, gender="F") for i in range(25)]
        )

        async def fetch_attendees_side_effect(year, status_filter=None, **kwargs):
            if status_filter == "waitlisted":
                return []
            return enrolled

        mock_repository.fetch_attendees.side_effect = fetch_attendees_side_effect

        result = await service.calculate_forecast(year=2026)
        assert result.grand_total.enrolled_boys == 30  # 20 + 10
        assert result.grand_total.enrolled_girls == 40  # 15 + 25


# ============================================================================
# Week Options Tests
# ============================================================================


class TestGetWeekOptions:
    """Tests for 1-based week option labels with date ranges and tier suffixes."""

    @pytest.mark.asyncio
    async def test_week_options_1_based_numbering(self, service, mock_repository):
        """Week numbering starts at 1 (not 0)."""
        # Mock: anchor=Nov 12, today=Nov 18 (day 6, still Week 1)
        mock_repository.fetch_registration_dates.return_value = {
            "priority_reg_date": "2025-11-12",
        }
        result = await service.get_week_options(2026, today=date(2025, 11, 18))
        # Today entry should be Week 1
        assert result[0].week_number == 1
        assert result[0].is_today is True

    @pytest.mark.asyncio
    async def test_week_options_label_format_with_date_range(self, service, mock_repository):
        """Labels include date ranges: 'Week 1 · Nov 12–18 (Priority Reg)'."""
        mock_repository.fetch_registration_dates.return_value = {
            "priority_reg_date": "2025-11-12",
        }
        result = weekly(await service.get_week_options(2026, today=date(2025, 11, 25)))
        # Week 1 should have date range and Priority Reg suffix
        wk1 = next(o for o in result if o.week_number == 1 and not o.is_today)
        assert "Nov 12" in wk1.label
        assert "18" in wk1.label
        assert "Priority Reg" in wk1.label

    @pytest.mark.asyncio
    async def test_week_options_cross_month_label(self, service, mock_repository):
        """Week crossing month boundary shows both month names."""
        mock_repository.fetch_registration_dates.return_value = {
            "priority_reg_date": "2025-11-12",
        }
        # Week 3: Nov 26–Dec 2
        result = await service.get_week_options(2026, today=date(2025, 12, 5))
        wk3 = next(o for o in result if o.week_number == 3 and not o.is_today)
        assert "Nov" in wk3.label
        assert "Dec" in wk3.label

    @pytest.mark.asyncio
    async def test_week_options_tier_suffixes(self, service, mock_repository):
        """Early and Open reg weeks get appropriate tier suffixes."""
        mock_repository.fetch_registration_dates.return_value = {
            "priority_reg_date": "2025-11-12",
            "early_reg_date": "2025-11-19",
            "open_reg_date": "2025-12-03",
        }
        result = weekly(await service.get_week_options(2026, today=date(2025, 12, 10)))
        wk2 = next(o for o in result if o.week_number == 2 and not o.is_today)
        assert "Early Reg" in wk2.label
        wk4 = next(o for o in result if o.week_number == 4 and not o.is_today)
        assert "Open Reg" in wk4.label

    @pytest.mark.asyncio
    async def test_week_options_combined_today_and_tier(self, service, mock_repository):
        """If Today falls on a tier week, both suffixes combine."""
        mock_repository.fetch_registration_dates.return_value = {
            "priority_reg_date": "2025-11-12",
            "early_reg_date": "2025-11-19",
        }
        # Today = Nov 20, falls in Week 2 which is also Early Reg week
        result = await service.get_week_options(2026, today=date(2025, 11, 20))
        today_entry = result[0]
        assert today_entry.is_today is True
        assert "Today" in today_entry.label
        assert "Early Reg" in today_entry.label

    @pytest.mark.asyncio
    async def test_week_options_day_offset_end_of_week(self, service, mock_repository):
        """Week options use end-of-week day_offset: Week 1 = 6, Week 2 = 13, etc."""
        mock_repository.fetch_registration_dates.return_value = {
            "priority_reg_date": "2025-11-12",
            "early_reg_date": "2025-11-19",
            "open_reg_date": "2025-12-04",
        }
        # 22 days after anchor (NOT on a week boundary, so all weeks 1-3 appear as milestones)
        result = weekly(await service.get_week_options(2026, today=date(2025, 12, 4)))

        # Filter out the "today" entry to check week milestones only
        milestones = [o for o in result if not o.is_today]

        # Only completed weeks appear (not the current incomplete week 4)
        week_offsets = {o.week_number: o.day_offset for o in milestones}
        assert set(week_offsets.keys()) == {1, 2, 3}, f"Expected only weeks 1-3, got {set(week_offsets.keys())}"
        assert week_offsets[1] == 6, f"Week 1 should be day_offset=6 (end of days 0-6), got {week_offsets[1]}"
        assert week_offsets[2] == 13, f"Week 2 should be day_offset=13 (end of days 7-13), got {week_offsets[2]}"
        assert week_offsets[3] == 20, f"Week 3 should be day_offset=20 (end of days 14-20), got {week_offsets[3]}"


# ============================================================================
# Week 0 (Pre-Anchor) Tests
# ============================================================================


class TestWeek0InForecast:
    """Tests for Week 0 (pre-anchor) support in forecast."""

    @pytest.mark.asyncio
    async def test_week_options_includes_week_0_when_pre_anchor_exists(self, service, mock_repository):
        """Week 0 appears at the bottom when pre-anchor enrollments exist."""
        mock_repository.fetch_registration_dates.return_value = {
            "priority_reg_date": "2025-11-12",
        }
        mock_repository.has_pre_anchor_enrollments = AsyncMock(return_value=True)
        result = await service.get_week_options(2026, today=date(2025, 11, 20))
        week_numbers = [o.week_number for o in result]
        assert 0 in week_numbers
        # Week 0 should be last (oldest)
        assert result[-1].week_number == 0
        assert result[-1].day_offset == -1
        assert "Pre-Reg" in result[-1].label
        assert result[-1].is_today is False

    @pytest.mark.asyncio
    async def test_week_options_no_week_0_when_no_pre_anchor(self, service, mock_repository):
        """Week 0 does not appear when no pre-anchor enrollments exist."""
        mock_repository.fetch_registration_dates.return_value = {
            "priority_reg_date": "2025-11-12",
        }
        mock_repository.has_pre_anchor_enrollments = AsyncMock(return_value=False)
        result = await service.get_week_options(2026, today=date(2025, 11, 20))
        week_numbers = [o.week_number for o in result]
        assert 0 not in week_numbers

    @pytest.mark.asyncio
    async def test_forecast_day_offset_negative_one_returns_week_0(self, service, mock_repository):
        """day_offset=-1 returns pre-anchor enrollment state (Week 0)."""
        sessions = {1001: create_mock_session(1001, "Session 1", year=2026)}
        mock_repository.fetch_sessions.return_value = sessions
        mock_repository.fetch_registration_dates.return_value = {
            "priority_reg_date": "2025-11-12",
        }
        mock_repository.fetch_budget_config.return_value = {}

        # Attendee enrolled Nov 8 (before anchor Nov 12)
        att = create_mock_attendee(
            person_id=1,
            session_cm_id=1001,
            year=2026,
            status_id=2,
            effective_date="2025-11-08",
            enrollment_date="2025-11-08",
        )
        mock_repository.fetch_attendees_with_dates.return_value = [att]

        result = await service.calculate_forecast(year=2026, day_offset=-1)
        assert result.week_number == 0
        assert result.grand_total.enrolled == 1


# ============================================================================
# AG prior-year matching: by PARENT, not by the (grade-band-bearing) cabin name
# ============================================================================


def _ag_sessions(year: int, parent_id: int, parent_name: str, ag: dict[int, str]) -> dict[int, object]:
    out: dict[int, object] = {
        parent_id: create_mock_session(parent_id, parent_name, year=year, session_type="main"),
    }
    for cm_id, name in ag.items():
        out[cm_id] = create_mock_session(cm_id, name, year=year, session_type="ag", parent_id=parent_id)
    return out


def _wire_years(mock_repository, sessions_by_year, attendees_by_year):
    async def fetch_sessions(year, session_types=None):
        return sessions_by_year.get(year, {})

    async def fetch_attendees(year, status_filter=None, **kwargs):
        if status_filter == "waitlisted":
            return []
        return attendees_by_year.get(year, [])

    mock_repository.fetch_sessions.side_effect = fetch_sessions
    mock_repository.fetch_attendees.side_effect = fetch_attendees


class TestForecastAGPriorByParent:
    @pytest.mark.asyncio
    async def test_single_ag_row_sums_prior_parent_cabins_across_grade_band_rename(self, service, mock_repository):
        s2026 = _ag_sessions(2026, 1002, "Session 2", {2002: "All-Gender Cabin-Session 2 (7th & 8th grades)"})
        s2025 = _ag_sessions(
            2025,
            9002,
            "Session 2",
            {
                9101: "All-Gender Cabin-Session 2 (9th & 10th grades)",
                9102: "All-Gender Cabin-Session 2 (7th - 9th grades)",
            },
        )
        s2024 = _ag_sessions(2024, 8002, "Session 2", {8101: "All-Gender Cabin-Session 2 (8th grade)"})
        _wire_years(
            mock_repository,
            {2026: s2026, 2025: s2025, 2024: s2024},
            {
                2026: [create_mock_attendee(1, 2002, year=2026)],
                2025: [
                    *[create_mock_attendee(100 + i, 9101, year=2025) for i in range(12)],
                    *[create_mock_attendee(200 + i, 9102, year=2025) for i in range(8)],
                    *[create_mock_attendee(300 + i, 9002, year=2025) for i in range(5)],
                ],
                2024: [create_mock_attendee(400 + i, 8101, year=2024) for i in range(7)],
            },
        )

        result = await service.calculate_forecast(year=2026)

        ag = next(s for s in result.sessions if s.session_cm_id == 2002)
        assert ag.prior_year_count == 20
        assert ag.two_year_prior_count == 7
        main = next(s for s in result.sessions if s.session_cm_id == 1002)
        assert main.prior_year_count == 25  # its own 5 and both cabins

    @pytest.mark.asyncio
    async def test_several_ag_rows_match_by_cm_id_or_exact_name_remainder_goes_to_first_unmatched(
        self, service, mock_repository
    ):
        s2026 = _ag_sessions(
            2026,
            1002,
            "Session 2",
            {2002: "All-Gender Cabin-Session 2 (7th & 8th grades)", 2003: "All-Gender Cabin-Session 2 (9th grade)"},
        )
        s2025 = _ag_sessions(
            2025,
            9002,
            "Session 2",
            {
                9101: "All-Gender Cabin-Session 2 (7th & 8th grades)",  # exact name of 2002
                9102: "All-Gender Cabin-Session 2 (10th grade)",  # matches nothing
            },
        )
        _wire_years(
            mock_repository,
            {2026: s2026, 2025: s2025},
            {
                2026: [],
                2025: [
                    *[create_mock_attendee(100 + i, 9101, year=2025) for i in range(12)],
                    *[create_mock_attendee(200 + i, 9102, year=2025) for i in range(8)],
                ],
            },
        )

        result = await service.calculate_forecast(year=2026)

        by_id = {s.session_cm_id: s for s in result.sessions}
        assert by_id[2002].prior_year_count == 12
        # Decision 43: the retired cabin's 8 goes to the first unmatched sibling, so rows add up to the section prior
        assert by_id[2003].prior_year_count == 8

    @pytest.mark.asyncio
    async def test_several_ag_rows_match_prior_by_cm_id(self, service, mock_repository):
        s2026 = _ag_sessions(2026, 1002, "Session 2", {2002: "AG one", 2003: "AG two"})
        s2025 = _ag_sessions(2025, 9002, "Session 2", {2002: "Renamed A", 9102: "Renamed B"})
        _wire_years(
            mock_repository,
            {2026: s2026, 2025: s2025},
            {2026: [], 2025: [create_mock_attendee(100 + i, 2002, year=2025) for i in range(4)]},
        )

        result = await service.calculate_forecast(year=2026)

        by_id = {s.session_cm_id: s for s in result.sessions}
        assert by_id[2002].prior_year_count == 4
        assert by_id[2003].prior_year_count is None

    @pytest.mark.asyncio
    async def test_ag_prior_without_main_in_prior_sessions_does_not_crash(self, service, mock_repository):
        s2026 = _ag_sessions(2026, 1002, "Session 2", {2002: "AG"})
        s2025 = {9101: create_mock_session(9101, "AG old", year=2025, session_type="ag", parent_id=9002)}
        _wire_years(
            mock_repository,
            {2026: s2026, 2025: s2025},
            {2026: [], 2025: [create_mock_attendee(1, 9101, year=2025)]},
        )

        result = await service.calculate_forecast(year=2026)

        ag = next(s for s in result.sessions if s.session_cm_id == 2002)
        assert ag.prior_year_count is None

    @pytest.mark.asyncio
    async def test_reconstructed_path_matches_ag_by_parent(self, service, mock_repository):
        from types import SimpleNamespace

        s2026 = _ag_sessions(2026, 1002, "Session 2", {2002: "AG (7th & 8th grades)"})
        s2025 = _ag_sessions(2025, 9002, "Session 2", {9101: "AG (9th & 10th grades)", 9102: "AG (7th - 9th grades)"})

        async def fetch_sessions(year, session_types=None):
            return {2026: s2026, 2025: s2025}.get(year, {})

        async def reg_dates(year, *, strict=False):
            return {2026: {"priority_reg_date": "2025-10-15"}, 2025: {"priority_reg_date": "2024-10-10"}}.get(year, {})

        def att(i, year, sid, name, day):
            return SimpleNamespace(
                person_id=i,
                year=year,
                status="enrolled",
                status_id=2,
                enrollment_date=day,
                effective_date=day,
                expand={
                    "session": SimpleNamespace(
                        cm_id=sid,
                        name=name,
                        session_type="ag",
                        parent_id=9002,
                        start_date=f"{year}-06-15",
                        end_date=f"{year}-07-15",
                    ),
                    "person": SimpleNamespace(gender="M", cm_id=i),
                },
            )

        prior = [
            *[att(i, 2025, 9101, "AG (9th & 10th grades)", "2024-10-15") for i in range(12)],
            *[att(100 + i, 2025, 9102, "AG (7th - 9th grades)", "2024-10-15") for i in range(8)],
        ]

        async def with_dates(year, expand_person=False):
            return prior if year == 2025 else []

        mock_repository.fetch_sessions.side_effect = fetch_sessions
        mock_repository.fetch_registration_dates.side_effect = reg_dates
        mock_repository.fetch_attendees_with_dates.side_effect = with_dates

        result = await service.calculate_forecast(year=2026, day_offset=123)

        ag = next(s for s in result.sessions if s.session_cm_id == 2002)
        assert ag.prior_year_count == 20

    @pytest.mark.asyncio
    async def test_summer_rows_unchanged_by_family_adult_and_bmitzvah(self, service, mock_repository):
        def build(extra: bool) -> Any:
            s2026 = _ag_sessions(2026, 1002, "Session 2", {2002: "AG (7th & 8th grades)"})
            s2025 = _ag_sessions(2025, 9002, "Session 2", {9101: "AG (9th grades)"})
            att26 = [create_mock_attendee(1, 1002, year=2026), create_mock_attendee(2, 2002, year=2026)]
            att25 = [create_mock_attendee(100 + i, 9101, year=2025) for i in range(3)]
            if extra:
                for year, sess in ((2026, s2026), (2025, s2025)):
                    base = 7000 if year == 2026 else 7500
                    for k, t in enumerate(("family", "adult", "bmitzvah", "hebrew")):
                        sess[base + k] = create_mock_session(
                            base + k, f"Session 2 {t}", year=year, session_type=t, parent_id=None
                        )
                att26 += [create_mock_attendee(900 + k, 7000 + k, year=2026) for k in range(4)]
                att25 += [create_mock_attendee(950 + k, 7500 + k, year=2025) for k in range(4)]
            return {2026: s2026, 2025: s2025}, {2026: att26, 2025: att25}

        results = []
        for extra in (False, True):
            sessions_by_year, attendees_by_year = build(extra)
            _wire_years(mock_repository, sessions_by_year, attendees_by_year)

            async def fetch_sessions(year, session_types=None, _s=sessions_by_year):
                allowed = set(session_types or [])
                return {k: v for k, v in _s.get(year, {}).items() if v.session_type in allowed}

            mock_repository.fetch_sessions.side_effect = fetch_sessions
            r = await service.calculate_forecast(year=2026)
            results.append(
                [(s.session_cm_id, s.enrolled, s.prior_year_count) for s in r.sessions]
                + [(r.grand_total.enrolled, r.grand_total.prior_year_count)]
            )

        assert results[0] == results[1]


# ============================================================================
# #3209 rows 23, 24, 26: unknown week-mode waitlist, same-point prior, scope total
# ============================================================================


def _reg(pid, sid, reg, year, status_id=2, cancelled=None):
    return create_mock_attendee(
        pid,
        sid,
        year=year,
        status_id=status_id,
        effective_date=reg,
        enrollment_date=cancelled or reg,
    )


def _wire_dated(mock_repository, sessions_by_year, attendees_by_year, anchors):
    _wire_years(mock_repository, sessions_by_year, attendees_by_year)

    async def fetch_dates(year, *, strict=False):
        return {"priority_reg_date": anchors[year]} if year in anchors else {}

    async def with_dates(year, expand_person=False):
        return attendees_by_year.get(year, [])

    mock_repository.fetch_registration_dates.side_effect = fetch_dates
    mock_repository.fetch_attendees_with_dates.side_effect = with_dates


class TestForecastWeekModeWaitlist:
    @pytest.mark.asyncio
    async def test_week_mode_waitlist_unknown_not_zero(self, service, mock_repository):
        sessions = {1001: create_mock_session(1001, "Session 1")}
        att = [_reg(1, 1001, "2025-10-16", 2026)]
        _wire_dated(mock_repository, {2026: sessions}, {2026: att}, {2026: "2025-10-15"})

        result = await service.calculate_forecast(year=2026, day_offset=30)

        assert result.sessions[0].waitlisted is None
        assert result.grand_total.waitlisted is None

    @pytest.mark.asyncio
    async def test_live_waitlist_still_counted(self, service, mock_repository):
        sessions = {1001: create_mock_session(1001, "Session 1")}
        _wire_years(mock_repository, {2026: sessions}, {2026: [create_mock_attendee(1, 1001)]})

        result = await service.calculate_forecast(year=2026)

        assert result.sessions[0].waitlisted == 0
        assert result.grand_total.waitlisted == 0


class TestForecastSamePointPrior:
    """Row 26: live mode compares with the same registration day last year while the season is live."""

    @staticmethod
    def _setup(mock_repository, anchors=None):
        sessions = {1001: create_mock_session(1001, "Session 1")}
        prior_sessions = {9001: create_mock_session(9001, "Session 1", year=2025)}
        prior_att = [
            *[_reg(i, 9001, "2024-10-12", 2025) for i in range(3)],  # by day 30
            *[_reg(10 + i, 9001, "2024-12-01", 2025) for i in range(2)],  # after day 30
            _reg(20, 9001, "2024-10-11", 2025, status_id=32, cancelled="2024-11-01"),  # cancelled by day 30
        ]
        _wire_dated(
            mock_repository,
            {2026: sessions, 2025: prior_sessions},
            {2026: [create_mock_attendee(1, 1001)], 2025: prior_att},
            {2026: "2025-10-15", 2025: "2024-10-10"} if anchors is None else anchors,
        )

    @pytest.mark.asyncio
    async def test_live_season_compares_same_point(self, service, mock_repository):
        self._setup(mock_repository)

        result = await service.calculate_forecast(year=2026, today=date(2025, 11, 14))  # day 30

        assert result.prior_basis == "same_point"
        assert result.sessions[0].prior_year_count == 3
        assert result.grand_total.prior_year_count == 3

    @pytest.mark.asyncio
    async def test_past_season_compares_final(self, service, mock_repository):
        self._setup(mock_repository)
        # Final basis ignores registration dates: the live fetch's records are counted as returned.
        result = await service.calculate_forecast(year=2026, today=date(2026, 12, 1))

        assert result.prior_basis == "final"
        assert result.sessions[0].prior_year_count == 6  # every record the live fetch returns

    @pytest.mark.asyncio
    async def test_no_anchor_is_unavailable_never_final(self, service, mock_repository):
        """MG-8: no registration dates for the season means no comparison, not last year's final."""
        self._setup(mock_repository, anchors={})

        result = await service.calculate_forecast(year=2026, today=date(2025, 11, 14))

        assert result.prior_basis == "unavailable"
        assert result.prior_unavailable_reason == "no_registration_anchor"
        assert result.prior_day_offset is None

    @pytest.mark.asyncio
    async def test_anchor_read_failure_is_unavailable_and_does_not_sink_the_page(self, service, mock_repository):
        self._setup(mock_repository)
        mock_repository.fetch_registration_dates.side_effect = RuntimeError("config read failed")

        result = await service.calculate_forecast(year=2026, today=date(2025, 11, 14))

        assert result.prior_basis == "unavailable"
        assert result.prior_unavailable_reason == "season_dates_unreadable"
        assert result.sessions[0].enrolled == 1

    @pytest.mark.asyncio
    async def test_malformed_anchor_is_unavailable(self, service, mock_repository):
        self._setup(mock_repository, anchors={2026: "not-a-date", 2025: "2024-10-10"})

        result = await service.calculate_forecast(year=2026, today=date(2025, 11, 14))

        assert result.prior_basis == "unavailable"
        assert result.prior_unavailable_reason == "no_registration_anchor"
        assert result.sessions[0].enrolled == 1

    @pytest.mark.asyncio
    async def test_a_season_that_is_over_is_still_final(self, service, mock_repository):
        self._setup(mock_repository)

        result = await service.calculate_forecast(year=2026, today=date(2026, 12, 1))

        assert result.prior_basis == "final"
        assert result.prior_unavailable_reason is None

    @pytest.mark.asyncio
    async def test_week_mode_basis_is_same_point(self, service, mock_repository):
        self._setup(mock_repository)

        result = await service.calculate_forecast(year=2026, day_offset=30)

        assert result.prior_basis == "same_point"

    @pytest.mark.asyncio
    async def test_before_anchor_live_has_no_week0_lower_bound(self, service, mock_repository):
        sessions = {1001: create_mock_session(1001, "Session 1")}
        prior_sessions = {9001: create_mock_session(9001, "Session 1", year=2025)}
        # Registered well before the prior anchor's Week-0 window (anchor - 7 days)
        prior_att = [_reg(1, 9001, "2024-09-01", 2025), _reg(2, 9001, "2024-10-08", 2025)]
        _wire_dated(
            mock_repository,
            {2026: sessions, 2025: prior_sessions},
            {2026: [], 2025: prior_att},
            {2026: "2025-10-15", 2025: "2024-10-10"},
        )

        live = await service.calculate_forecast(year=2026, today=date(2025, 10, 10))  # day -5
        week = await service.calculate_forecast(year=2026, day_offset=-5)

        assert live.prior_basis == "same_point"
        # Cutoff is 2024-10-05: only the early registration counts, with no Week-0 lower bound
        assert live.sessions[0].prior_year_count == 1
        # Week mode keeps the Week-0 window (anchor - 7 days): the September registration is outside it.
        # Ruling 7: the session was offered, so nobody counted reads 0, not "---".
        assert week.sessions[0].prior_year_count == 0


class TestForecastScopeTotalPrior:
    """Row 23: Grand Total prior is last year's whole-scope total, not the sum of matched rows."""

    @staticmethod
    def _years(with_family: bool) -> tuple[dict[int, dict[int, Any]], dict[int, list[Any]]]:
        s2026 = {
            1001: create_mock_session(1001, "Session 1", year=2026),
            1361: create_mock_session(1361, "Counselor In-Training", year=2026, session_type="scit"),
        }
        s2025 = {
            9001: create_mock_session(9001, "Session 1", year=2025),
            9005: create_mock_session(9005, "Retired Session", year=2025),  # no current match
            9101: create_mock_session(9101, "AG Cabin (9th grade)", year=2025, session_type="ag", parent_id=9001),
            9361: create_mock_session(9361, "Counselor In-Training", year=2025, session_type="scit"),
        }
        a2026 = [create_mock_attendee(1, 1001), create_mock_attendee(2, 1361)]
        a2025 = [
            *[create_mock_attendee(10 + i, 9001, year=2025) for i in range(4)],
            *[create_mock_attendee(30 + i, 9005, year=2025) for i in range(2)],
            *[create_mock_attendee(40 + i, 9101, year=2025) for i in range(3)],
            *[create_mock_attendee(50 + i, 9361, year=2025) for i in range(5)],
        ]
        if with_family:
            s2025[9500] = create_mock_session(9500, "Family Camp", year=2025, session_type="family")
            s2025[9501] = create_mock_session(9501, "Adult Weekend", year=2025, session_type="adult")
            a2025 += [create_mock_attendee(70 + i, 9500, year=2025) for i in range(7)]
            a2025 += [create_mock_attendee(90 + i, 9501, year=2025) for i in range(6)]
        return {2026: s2026, 2025: s2025}, {2026: a2026, 2025: a2025}

    @pytest.mark.asyncio
    async def test_total_prior_equals_last_years_scope_total(self, service, mock_repository):
        sessions, attendees = self._years(with_family=False)
        _wire_years(mock_repository, sessions, attendees)

        result = await service.calculate_forecast(year=2026, session_types=["main", "ag", "scit"])

        main_row = next(s for s in result.sessions if s.session_cm_id == 1001)
        assert main_row.prior_year_count == 7  # its match's 4 and AG 3; the retired session is not in it
        assert result.section_totals["camp"].prior_year_count == 9  # 4 + retired 2 + AG 3
        assert result.section_totals["teen"].prior_year_count == 5
        assert result.grand_total.prior_year_count == 14
        assert result.grand_total.participants_vs_prior_year == 2 - 14
        assert result.grand_total.two_year_prior_count is None

    @pytest.mark.asyncio
    async def test_family_and_adult_never_change_a_prior_total(self, service, mock_repository):
        out = []
        for with_family in (False, True):
            sessions, attendees = self._years(with_family)
            _wire_years(mock_repository, sessions, attendees)
            r = await service.calculate_forecast(year=2026, session_types=["main", "ag", "scit"])
            out.append(
                (
                    r.grand_total.prior_year_count,
                    {k: v.prior_year_count for k, v in r.section_totals.items()},
                )
            )
        assert out[0] == out[1]

    @pytest.mark.asyncio
    async def test_week_mode_total_counts_retired_session_at_offset(self, service, mock_repository):
        sessions, attendees = self._years(with_family=False)
        anchors = {2026: "2025-10-15", 2025: "2024-10-10"}
        dated = {
            2026: [_reg(1, 1001, "2025-10-16", 2026)],
            2025: [
                _reg(1, 9001, "2024-10-12", 2025),
                _reg(2, 9005, "2024-10-12", 2025),  # retired session
                _reg(3, 9005, "2025-03-01", 2025),  # after the offset
                _reg(4, 9101, "2024-10-13", 2025),  # AG cabin
            ],
        }
        _wire_dated(mock_repository, sessions, dated, anchors)

        result = await service.calculate_forecast(year=2026, session_types=["main", "ag"], day_offset=30)

        assert result.grand_total.prior_year_count == 3
        assert result.section_totals["camp"].prior_year_count == 3

    @pytest.mark.asyncio
    async def test_prior_failure_leaves_section_totals_empty(self, service, mock_repository):
        sessions = {1001: create_mock_session(1001, "Session 1")}

        async def fetch_sessions(year, session_types=None):
            if year == 2026:
                return sessions
            raise Exception("boom")

        mock_repository.fetch_sessions.side_effect = fetch_sessions
        mock_repository.fetch_attendees.side_effect = _attendees_or_boom

        result = await service.calculate_forecast(year=2026)

        assert result.grand_total.prior_year_count is None
        assert all(v.prior_year_count is None for v in result.section_totals.values())


async def _attendees_or_boom(year, status_filter=None, **kwargs):
    if status_filter == "waitlisted":
        return []
    if year == 2026:
        return [create_mock_attendee(1, 1001)]
    raise Exception("boom")


# ============================================================================
# Decision 45a: same-point reads on the priority day include the next-day batch
# ============================================================================


class TestForecastPriorityDayPrior:
    """Prior-year registrations are dated the NEXT day, so the priority day spans two dates."""

    @staticmethod
    def _wire(mock_repository):
        sessions = {1001: create_mock_session(1001, "Session 1")}
        prior_sessions = {9001: create_mock_session(9001, "Session 1", year=2025)}
        prior_att = [
            *[_reg(i, 9001, "2024-10-10", 2025) for i in range(2)],  # anchor
            *[_reg(10 + i, 9001, "2024-10-11", 2025) for i in range(5)],  # anchor + 1
            *[_reg(20 + i, 9001, "2024-10-13", 2025) for i in range(3)],  # anchor + 3
            *[_reg(30 + i, 9001, "2024-10-14", 2025) for i in range(4)],  # anchor + 4
        ]
        _wire_dated(
            mock_repository,
            {2026: sessions, 2025: prior_sessions},
            {2026: [], 2025: prior_att},
            {2026: "2025-10-15", 2025: "2024-10-10"},
        )

    @pytest.mark.asyncio
    async def test_live_on_the_priority_date_includes_the_next_day(self, service, mock_repository):
        self._wire(mock_repository)

        result = await service.calculate_forecast(year=2026, today=date(2025, 10, 15))  # offset 0

        assert result.prior_basis == "same_point"
        assert result.sessions[0].prior_year_count == 7
        assert result.section_totals["camp"].prior_year_count == 7

    @pytest.mark.asyncio
    async def test_week_mode_offset_zero_includes_the_next_day(self, service, mock_repository):
        self._wire(mock_repository)

        result = await service.calculate_forecast(year=2026, day_offset=0)

        assert result.sessions[0].prior_year_count == 7
        assert result.section_totals["camp"].prior_year_count == 7

    @pytest.mark.asyncio
    async def test_offset_three_is_unchanged_in_live_and_week_mode(self, service, mock_repository):
        self._wire(mock_repository)

        live = await service.calculate_forecast(year=2026, today=date(2025, 10, 18))  # offset 3
        week = await service.calculate_forecast(year=2026, day_offset=3)

        assert live.sessions[0].prior_year_count == 10  # 2 + 5 + 3, not the anchor + 4 batch
        assert week.sessions[0].prior_year_count == 10
        assert live.section_totals["camp"].prior_year_count == 10


class TestForecastEarlyRegDatePrior:
    """Ruling 11: the early phase date reads the prior year through its next day, as the priority date does."""

    @staticmethod
    def _wire(mock_repository):
        sessions = {1001: create_mock_session(1001, "Session 1")}
        prior_sessions = {9001: create_mock_session(9001, "Session 1", year=2025)}
        prior_att = [
            *[_reg(i, 9001, "2024-10-10", 2025) for i in range(2)],  # prior anchor
            *[_reg(10 + i, 9001, "2024-10-17", 2025) for i in range(5)],  # anchor + 7
            *[_reg(20 + i, 9001, "2024-10-18", 2025) for i in range(3)],  # anchor + 8
            *[_reg(30 + i, 9001, "2024-10-19", 2025) for i in range(4)],  # anchor + 9
        ]
        _wire_dated(
            mock_repository,
            {2026: sessions, 2025: prior_sessions},
            {2026: [], 2025: prior_att},
            {2026: "2025-10-15", 2025: "2024-10-10"},
        )

        async def fetch_dates(year, *, strict=False):
            if year == 2026:
                return {"priority_reg_date": "2025-10-15", "early_reg_date": "2025-10-22"}  # offset 7
            return {"priority_reg_date": "2024-10-10"}

        mock_repository.fetch_registration_dates.side_effect = fetch_dates

    @pytest.mark.asyncio
    async def test_live_on_the_early_date_includes_the_next_day(self, service, mock_repository):
        self._wire(mock_repository)

        result = await service.calculate_forecast(year=2026, today=date(2025, 10, 22))  # offset 7

        assert result.sessions[0].prior_year_count == 10  # 2 + 5 + 3

    @pytest.mark.asyncio
    async def test_week_mode_on_the_early_offset_includes_the_next_day(self, service, mock_repository):
        self._wire(mock_repository)

        result = await service.calculate_forecast(year=2026, day_offset=7)

        assert result.sessions[0].prior_year_count == 10

    @pytest.mark.asyncio
    async def test_prior_day_offset_says_the_read_ran_through_the_next_day(self, service, mock_repository):
        """The page marks its note from this, not from re-deriving phase dates."""
        self._wire(mock_repository)

        live = await service.calculate_forecast(year=2026, today=date(2025, 10, 22))  # early date, offset 7
        week = await service.calculate_forecast(year=2026, day_offset=7)
        plain = await service.calculate_forecast(year=2026, today=date(2025, 10, 23))  # offset 8

        assert live.prior_day_offset == 8
        assert week.day_offset == 7
        assert week.prior_day_offset == 8
        assert plain.prior_day_offset == 8  # its own day: offset 8 reads offset 8

    @pytest.mark.asyncio
    async def test_final_basis_has_no_prior_day_offset(self, service, mock_repository):
        self._wire(mock_repository)

        result = await service.calculate_forecast(year=2026, today=date(2026, 9, 1))

        assert result.prior_basis == "final"
        assert result.prior_day_offset is None

    @pytest.mark.asyncio
    async def test_the_day_after_the_early_date_is_unchanged(self, service, mock_repository):
        self._wire(mock_repository)

        result = await service.calculate_forecast(year=2026, today=date(2025, 10, 23))  # offset 8

        assert result.sessions[0].prior_year_count == 10  # 2 + 5 + 3, not the anchor + 9 batch


# ============================================================================
# Decision 43 / K9: AG priors resolve per PARENT, the remainder to the first unmatched sibling
# ============================================================================


class TestForecastAGPriorRemainder:
    @pytest.mark.asyncio
    async def test_one_prior_cabin_two_new_siblings_exactly_one_row_carries_it(self, service, mock_repository):
        s2026 = _ag_sessions(2026, 1002, "Session 2", {2002: "AG (7th grade)", 2003: "AG (8th grade)"})
        s2025 = _ag_sessions(2025, 9002, "Session 2", {9101: "AG (9th grade)"})
        _wire_years(
            mock_repository,
            {2026: s2026, 2025: s2025},
            {2026: [], 2025: [create_mock_attendee(100 + i, 9101, year=2025) for i in range(12)]},
        )

        result = await service.calculate_forecast(year=2026, session_types=["main", "ag"])

        by_id = {s.session_cm_id: s for s in result.sessions}
        assert by_id[2002].prior_year_count == 12  # first sibling in row order carries it
        assert by_id[2003].prior_year_count is None
        row_sum = sum(s.prior_year_count or 0 for s in result.sessions if s.session_type == "ag")
        assert row_sum == result.section_totals["camp"].prior_year_count

    @pytest.mark.asyncio
    async def test_first_means_the_order_the_page_shows_not_fetch_order(self, service, mock_repository):
        # The page sorts rows by start date, then name. Fetch order lists "AG B" first,
        # but staff see "AG A" first, so "AG A" carries last year's unmatched count.
        s2026 = _ag_sessions(2026, 1002, "Session 2", {2003: "AG B", 2002: "AG A"})
        s2025 = _ag_sessions(2025, 9002, "Session 2", {9101: "AG (9th grade)"})
        _wire_years(
            mock_repository,
            {2026: s2026, 2025: s2025},
            {2026: [], 2025: [create_mock_attendee(100 + i, 9101, year=2025) for i in range(12)]},
        )

        result = await service.calculate_forecast(year=2026, session_types=["main", "ag"])

        by_id = {s.session_cm_id: s for s in result.sessions}
        assert by_id[2002].prior_year_count == 12
        assert by_id[2003].prior_year_count is None

    @pytest.mark.asyncio
    async def test_names_that_tie_on_the_page_keep_the_order_the_page_receives(self, service, mock_repository):
        # Real AG cabin names carry the parent's "Session N" and share its start date.
        # The page's compareByDateThenName compares only the session number and its
        # letter suffix, so these two tie and the page keeps the API order (fetch
        # order). The cabin listed first must carry the remainder, even though its
        # full name sorts second alphabetically.
        s2026 = _ag_sessions(
            2026,
            1002,
            "Session 2",
            {2003: "AG Cabin-Session 2 (9th & 10th grades)", 2002: "AG Cabin-Session 2 (7th - 9th grades)"},
        )
        s2025 = _ag_sessions(2025, 9002, "Session 2", {9101: "AG Cabin-Session 2 (8th & 9th grades)"})
        _wire_years(
            mock_repository,
            {2026: s2026, 2025: s2025},
            {2026: [], 2025: [create_mock_attendee(100 + i, 9101, year=2025) for i in range(12)]},
        )

        result = await service.calculate_forecast(year=2026, session_types=["main", "ag"])

        by_id = {s.session_cm_id: s for s in result.sessions}
        assert by_id[2003].prior_year_count == 12
        assert by_id[2002].prior_year_count is None

    @pytest.mark.asyncio
    async def test_partial_match_remainder_goes_to_the_unmatched_sibling(self, service, mock_repository):
        s2026 = _ag_sessions(2026, 1002, "Session 2", {2002: "AG A", 2003: "AG B"})
        s2025 = _ag_sessions(2025, 9002, "Session 2", {2002: "Renamed A", 9102: "Retired cabin"})
        _wire_years(
            mock_repository,
            {2026: s2026, 2025: s2025},
            {
                2026: [],
                2025: [
                    *[create_mock_attendee(100 + i, 2002, year=2025) for i in range(8)],
                    *[create_mock_attendee(200 + i, 9102, year=2025) for i in range(12)],
                ],
            },
        )

        result = await service.calculate_forecast(year=2026)

        by_id = {s.session_cm_id: s for s in result.sessions}
        assert by_id[2002].prior_year_count == 8
        assert by_id[2003].prior_year_count == 12

    @pytest.mark.asyncio
    async def test_remainder_skips_a_matched_first_sibling(self, service, mock_repository):
        # The matched sibling is FIRST in row order: the remainder still goes to the first UNMATCHED one.
        s2026 = _ag_sessions(2026, 1002, "Session 2", {2002: "AG A", 2003: "AG B", 2004: "AG C"})
        s2025 = _ag_sessions(2025, 9002, "Session 2", {2002: "Renamed A", 9102: "Retired cabin"})
        _wire_years(
            mock_repository,
            {2026: s2026, 2025: s2025},
            {
                2026: [],
                2025: [
                    *[create_mock_attendee(100 + i, 2002, year=2025) for i in range(8)],
                    *[create_mock_attendee(200 + i, 9102, year=2025) for i in range(12)],
                ],
            },
        )

        result = await service.calculate_forecast(year=2026)

        # "First" is the order the rows appear in the response (no re-sort after building)
        ag_rows = [s for s in result.sessions if s.session_type == "ag"]
        assert [s.session_cm_id for s in ag_rows] == [2002, 2003, 2004]
        assert [s.prior_year_count for s in ag_rows] == [8, 12, None]

    @pytest.mark.asyncio
    async def test_all_siblings_matched_attributes_nothing_extra(self, service, mock_repository):
        s2026 = _ag_sessions(2026, 1002, "Session 2", {2002: "AG A", 2003: "AG B"})
        s2025 = _ag_sessions(2025, 9002, "Session 2", {2002: "Renamed A", 2003: "Renamed B", 9102: "Retired cabin"})
        _wire_years(
            mock_repository,
            {2026: s2026, 2025: s2025},
            {
                2026: [],
                2025: [
                    *[create_mock_attendee(100 + i, 2002, year=2025) for i in range(8)],
                    *[create_mock_attendee(150 + i, 2003, year=2025) for i in range(3)],
                    *[create_mock_attendee(200 + i, 9102, year=2025) for i in range(12)],
                ],
            },
        )

        result = await service.calculate_forecast(year=2026)

        by_id = {s.session_cm_id: s for s in result.sessions}
        assert by_id[2002].prior_year_count == 8
        assert by_id[2003].prior_year_count == 3

    @pytest.mark.asyncio
    async def test_week_mode_one_prior_cabin_two_new_siblings(self, service, mock_repository):
        s2026 = _ag_sessions(2026, 1002, "Session 2", {2002: "AG (7th grade)", 2003: "AG (8th grade)"})
        s2025 = _ag_sessions(2025, 9002, "Session 2", {9101: "AG (9th grade)"})
        dated = {2026: [], 2025: [_reg(100 + i, 9101, "2024-10-12", 2025) for i in range(12)]}
        _wire_dated(
            mock_repository,
            {2026: s2026, 2025: s2025},
            dated,
            {2026: "2025-10-15", 2025: "2024-10-10"},
        )

        result = await service.calculate_forecast(year=2026, session_types=["main", "ag"], day_offset=30)

        by_id = {s.session_cm_id: s for s in result.sessions}
        assert by_id[2002].prior_year_count == 12
        assert by_id[2003].prior_year_count is None
        row_sum = sum(s.prior_year_count or 0 for s in result.sessions if s.session_type == "ag")
        assert row_sum == result.section_totals["camp"].prior_year_count


class TestForecastPriorOfferedButEmptyReadsZero:
    """Ruling 7 (2026-10-14): a prior-year session that was offered but has nobody left reads 0, not "---"."""

    @staticmethod
    def _wire(mock_repository, prior_att, *, extra_prior=None, extra_current=None):
        sessions = {1001: create_mock_session(1001, "Session 1"), 1002: create_mock_session(1002, "Session 2")}
        prior_sessions = {9001: create_mock_session(9001, "Session 1", year=2025)}
        _wire_dated(
            mock_repository,
            {2026: sessions, 2025: prior_sessions},
            {2026: [create_mock_attendee(1, 1001)], 2025: prior_att},
            {2026: "2025-10-15", 2025: "2024-10-10"},
        )

    @staticmethod
    def _all_cancelled():
        return [_reg(i, 9001, "2024-10-12", 2025, status_id=32, cancelled="2024-10-20") for i in range(3)]

    @pytest.mark.asyncio
    async def test_week_mode_all_cancelled_matched_session_reads_zero(self, service, mock_repository):
        self._wire(mock_repository, self._all_cancelled())

        result = await service.calculate_forecast(year=2026, day_offset=30)

        by_id = {s.session_cm_id: s for s in result.sessions}
        assert by_id[1001].prior_year_count == 0
        assert by_id[1002].prior_year_count is None  # no prior match stays "new"

    @pytest.mark.asyncio
    async def test_live_same_point_all_cancelled_matched_session_reads_zero(self, service, mock_repository):
        self._wire(mock_repository, self._all_cancelled())

        result = await service.calculate_forecast(year=2026, today=date(2025, 11, 14))  # day 30

        assert result.prior_basis == "same_point"
        by_id = {s.session_cm_id: s for s in result.sessions}
        assert by_id[1001].prior_year_count == 0
        assert by_id[1002].prior_year_count is None

    @pytest.mark.asyncio
    async def test_week_mode_session_with_no_events_in_window_reads_zero(self, service, mock_repository):
        self._wire(mock_repository, [])

        result = await service.calculate_forecast(year=2026, day_offset=30)

        by_id = {s.session_cm_id: s for s in result.sessions}
        assert by_id[1001].prior_year_count == 0
        assert by_id[1002].prior_year_count is None

    @pytest.mark.asyncio
    async def test_live_same_point_session_with_no_events_reads_zero(self, service, mock_repository):
        self._wire(mock_repository, [])

        result = await service.calculate_forecast(year=2026, today=date(2025, 11, 14))

        by_id = {s.session_cm_id: s for s in result.sessions}
        assert by_id[1001].prior_year_count == 0
        assert by_id[1002].prior_year_count is None

    @pytest.mark.asyncio
    async def test_live_final_session_with_no_attendees_reads_zero(self, service, mock_repository):
        self._wire(mock_repository, [])

        result = await service.calculate_forecast(year=2026, today=date(2026, 12, 1))

        assert result.prior_basis == "final"
        by_id = {s.session_cm_id: s for s in result.sessions}
        assert by_id[1001].prior_year_count == 0
        assert by_id[1002].prior_year_count is None

    @pytest.mark.asyncio
    async def test_two_year_prior_empty_session_reads_zero(self, service, mock_repository):
        sessions = {1001: create_mock_session(1001, "Session 1")}
        _wire_years(
            mock_repository,
            {
                2026: sessions,
                2025: {9001: create_mock_session(9001, "Session 1", year=2025)},
                2024: {8001: create_mock_session(8001, "Session 1", year=2024)},
            },
            {2026: [create_mock_attendee(1, 1001)], 2025: [create_mock_attendee(5, 9001, year=2025)], 2024: []},
        )

        result = await service.calculate_forecast(year=2026)

        assert result.sessions[0].prior_year_count == 1
        assert result.sessions[0].two_year_prior_count == 0

    @pytest.mark.asyncio
    async def test_ag_sibling_matched_with_zero_is_matched_not_given_the_remainder(self, service, mock_repository):
        s2026 = _ag_sessions(2026, 1002, "Session 2", {2002: "AG one", 2003: "AG two"})
        s2025 = _ag_sessions(2025, 9002, "Session 2", {2002: "Renamed A", 9102: "Renamed B"})
        _wire_years(
            mock_repository,
            {2026: s2026, 2025: s2025},
            {2026: [], 2025: [create_mock_attendee(100 + i, 9102, year=2025) for i in range(4)]},
        )

        result = await service.calculate_forecast(year=2026)

        by_id = {s.session_cm_id: s for s in result.sessions}
        assert by_id[2002].prior_year_count == 0  # matched by cm_id, nobody left
        assert by_id[2003].prior_year_count == 4  # the remainder goes to the first UNMATCHED sibling


# ============================================================================
# Revenue reads the session's price, never the budget fee (#3048)
# ============================================================================


class TestForecastRevenueUsesSessionPrice:
    @staticmethod
    def _wire_live(mock_repository, sessions, enrolled):
        mock_repository.fetch_sessions.return_value = sessions

        async def fetch_attendees_side_effect(year, status_filter=None, **kwargs):
            if status_filter == "waitlisted" or year != 2026:
                return []
            return enrolled

        mock_repository.fetch_attendees.side_effect = fetch_attendees_side_effect

    @pytest.mark.asyncio
    async def test_revenue_uses_the_session_price_not_the_budget_fee(self, service, mock_repository):
        self._wire_live(
            mock_repository,
            {1001: create_mock_session(1001, "Session 1")},
            [create_mock_attendee(i, 1001) for i in range(50)],
        )
        # A stale fee left in the budget row must be ignored.
        mock_repository.fetch_budget_config.return_value = {1001: {"participant_goal": 100, "session_fee": 4100}}
        mock_repository.fetch_session_prices.return_value = {1001: Decimal(5900)}

        result = await service.calculate_forecast(year=2026)

        s1 = result.sessions[0]
        assert s1.price == 5900.0
        assert s1.budget_revenue == 100 * 5900.0
        assert s1.actual_revenue == 50 * 5900.0

    @pytest.mark.asyncio
    async def test_a_session_with_no_price_has_no_revenue(self, service, mock_repository):
        self._wire_live(
            mock_repository,
            {1001: create_mock_session(1001, "Session 1")},
            [create_mock_attendee(i, 1001) for i in range(5)],
        )
        mock_repository.fetch_budget_config.return_value = {1001: {"participant_goal": 100, "session_fee": 4100}}
        mock_repository.fetch_session_prices.return_value = {}

        result = await service.calculate_forecast(year=2026)

        s1 = result.sessions[0]
        assert s1.price is None
        assert s1.budget_revenue is None
        assert s1.actual_revenue is None
