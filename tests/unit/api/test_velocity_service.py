"""
Unit tests for the velocity service.

Tests verify the enrollment velocity curve computation:
- Lines rebuilt from each camper's own records (who counts and when: test_velocity_applicants.py)
- Combined vs per-session curves
- Prior year overlay comparison
- Phase markers from registration dates config
- Weekly delta calculations
- Dynamic season start from priority registration date
- Cancelled-to-date summary fields
- Prior year session summaries for enhanced tables
- Cancellation velocity curves (metric='cancellation')
"""

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Any
from unittest.mock import AsyncMock, Mock

import pytest

from api.schemas.velocity import VelocityCurve, VelocityResponse, WeeklyDataPoint
from api.services.camp_calendar import SEASON_WEEKS
from api.services.velocity_service import (
    SeasonContext,
    VelocityService,
    _compute_season_start,
    _partial_week_info,
    _season_end,
    _week_label,
    _week_number,
    rollup_daily_to_weekly,
)
from api.utils.session_metrics import Picked
from bunking.session_lineage import LineageRow
from tests.unit.api.conftest import create_mock_session, wire_session_lineages

# ============================================================================
# Test Data Factories
# ============================================================================


@dataclass(frozen=True)
class Standing:
    """How many campers one session had by a day: ``enrolled`` still in and ``cancelled`` gone."""

    day: str
    session_cm_id: int
    year: int
    enrolled: int
    cancelled: int = 0


def campers_of(standings: list[Standing]) -> list[Mock]:
    """The records that give each session those standings: one application per camper, dated the day they show up."""
    records: list[Mock] = []
    for sid in dict.fromkeys(s.session_cm_id for s in standings):
        campers: list[tuple[str, str]] = []  # (applied, left)
        for at in sorted((s for s in standings if s.session_cm_id == sid), key=lambda s: s.day):
            campers += [(at.day, "")] * (at.enrolled + at.cancelled - len(campers))
            staying = [i for i, (_applied, left) in enumerate(campers) if not left]
            for i in staying[: at.cancelled - (len(campers) - len(staying))]:
                campers[i] = (campers[i][0], at.day)
        records += [
            create_mock_attendee_with_date(
                sid * 1000 + i,
                sid,
                left or applied,
                year=standings[0].year,
                status="cancelled" if left else "enrolled",
                effective_date=applied,
            )
            for i, (applied, left) in enumerate(campers)
        ]
    return records


def campers_by_year(read: Callable[..., Awaitable[list[Standing]]]) -> Callable[..., Awaitable[list[Mock]]]:
    """``fetch_attendees_with_dates`` from a function that says each year's standings."""

    async def fetch(year: int, **kwargs: Any) -> list[Mock]:
        return campers_of(await read(year))

    return fetch


_STATUS_ID_MAP = {
    "none": 1,
    "enrolled": 2,
    "applied": 4,
    "waitlisted": 8,
    "left_early": 16,
    "cancelled": 32,
    "dismissed": 64,
    "inquiry": 128,
    "withdrawn": 256,
    "incomplete": 512,
}


def make_weekly_point(
    week_start: str,
    week_label: str,
    week_number: int,
    enrolled: int,
    *,
    week_end: str = "",
    delta: int = 0,
    gross_enrolled: int | None = None,
    weekly_new: int = 0,
    weekly_cancelled: int = 0,
    is_partial: bool = False,
    days_in_week: int = 7,
) -> WeeklyDataPoint:
    """Create a WeeklyDataPoint with sensible defaults for testing."""
    # Auto-compute week_end from week_start if not provided
    if not week_end:
        from datetime import datetime, timedelta

        ws = datetime.strptime(week_start, "%Y-%m-%d")
        week_end = (ws + timedelta(days=6)).strftime("%Y-%m-%d")
    return WeeklyDataPoint(
        week_start=week_start,
        week_end=week_end,
        week_label=week_label,
        week_number=week_number,
        enrolled=enrolled,
        delta=delta,
        gross_enrolled=gross_enrolled if gross_enrolled is not None else enrolled,
        weekly_new=weekly_new,
        weekly_cancelled=weekly_cancelled,
        is_partial=is_partial,
        days_in_week=days_in_week,
    )


def create_mock_attendee_with_date(
    person_id: int,
    session_cm_id: int,
    enrollment_date: str,
    year: int = 2026,
    status: str = "enrolled",
    gender: str | None = None,
    effective_date: str = "",
) -> Mock:
    """Create a mock attendee with enrollment date for reconstruction.

    When gender is provided, the expand dict includes a person object with gender,
    simulating the expand=session,person API call used for gender split.
    """
    att = Mock()
    att.person_id = person_id
    att.year = year
    att.status = status
    att.enrollment_date = enrollment_date
    att.effective_date = effective_date
    att.status_id = _STATUS_ID_MAP.get(status, 0)
    session = Mock()
    session.cm_id = session_cm_id
    expand: dict[str, Mock] = {"session": session}
    if gender is not None:
        person = Mock()
        person.gender = gender
        expand["person"] = person
    att.expand = expand
    return att


def create_mock_cancelled(
    person_id: int, session_cm_id: int, cancelled_on: str, year: int = 2026, gender: str | None = None
) -> Mock:
    """A camper's record on a session they cancelled: ``enrollment_date`` is the day they did (CampMinder's PostDate)."""
    return create_mock_attendee_with_date(
        person_id,
        session_cm_id,
        cancelled_on,
        year=year,
        status="cancelled",
        gender=gender,
        effective_date=f"{year - 1}-11-05",
    )


def _sess(cm_id: int, name: str, year: int, session_type: str = "main", **kw: Any) -> Any:
    """A session whose dates sit inside that year's summer."""
    return create_mock_session(
        cm_id,
        name,
        year=year,
        session_type=session_type,
        start_date=kw.pop("start_date", f"{year}-06-15"),
        end_date=kw.pop("end_date", f"{year}-07-05"),
        **kw,
    )


def _wire_years(repo, sessions, standings=None, attendees=None, lineage_rows=()):
    """Wire a mock repo like the SQL one: per-year data, session_types and session_cm_id
    honoured on sessions, attendees (and the campers ``standings`` stands for) returned for the whole year, and the session
    lineage reads from the same sessions plus any in-test lineage rows."""
    wire_session_lineages(repo, sessions, lineage_rows)
    standings = standings or {}
    attendees = attendees or {}

    async def fetch_sessions(year, session_types=None):
        return {
            cm: s for cm, s in sessions.get(year, {}).items() if not session_types or s.session_type in session_types
        }

    async def fetch_attendees(year, session_cm_id=None, expand_person=False):
        return campers_of(standings.get(year, [])) + attendees.get(year, [])

    repo.fetch_sessions.side_effect = fetch_sessions
    repo.fetch_attendees_with_dates.side_effect = fetch_attendees
    repo.fetch_application_times = AsyncMock(return_value={})
    repo.fetch_first_charges = AsyncMock(return_value={})


# ============================================================================
# Fixtures
# ============================================================================


@pytest.fixture
def mock_repository():
    """Create a mock MetricsRepository with all velocity-related methods."""
    repo = AsyncMock()
    repo.fetch_application_times = AsyncMock(return_value={})
    repo.fetch_first_charges = AsyncMock(return_value={})
    repo.fetch_sessions = AsyncMock(return_value={})
    repo.fetch_attendees_with_dates = AsyncMock(return_value=[])

    # Provide a default priority_reg_date per year (mimics old Nov 1 fallback behavior).
    # Tests that need specific dates or missing dates override this.
    async def _default_reg_dates(year, *, strict=False):
        return {"priority_reg_date": f"{year - 1}-11-01"}

    repo.fetch_registration_dates = AsyncMock(side_effect=_default_reg_dates)
    return repo


@pytest.fixture
def service(mock_repository):
    """Create a VelocityService with mock repository."""
    return VelocityService(mock_repository)


@pytest.fixture
def sample_sessions() -> dict[int, Mock]:
    """Sample sessions for 2026."""
    return {
        1001: create_mock_session(1001, "Session 1", session_type="main"),
        1002: create_mock_session(1002, "Session 2", session_type="main"),
    }


# ============================================================================
# Lines rebuilt from records
# ============================================================================


class TestVelocityFromRecords:
    """The line is rebuilt from the campers' records."""

    @pytest.mark.asyncio
    async def test_velocity_is_rebuilt_from_the_records(self, service, mock_repository, sample_sessions):
        """The line comes from each camper's own dates, by day and by week."""
        mock_repository.fetch_sessions.return_value = {
            1001: sample_sessions[1001],
        }
        mock_repository.fetch_attendees_with_dates.return_value = [
            create_mock_attendee_with_date(101, 1001, "2026-01-03"),
            create_mock_attendee_with_date(102, 1001, "2026-01-04"),
            create_mock_attendee_with_date(103, 1001, "2026-01-10"),
            create_mock_attendee_with_date(104, 1001, "2026-01-11"),
            create_mock_attendee_with_date(105, 1001, "2026-01-17"),
        ]

        result = await service.get_velocity(year=2026)

        assert result.combined.weekly[-1].enrolled == 5
        assert result.combined.daily[-1].enrolled == 5

    @pytest.mark.asyncio
    async def test_velocity_reconstruction_with_cancellations(self, service, mock_repository, sample_sessions):
        """Reconstruction should account for cancelled/withdrawn attendees."""
        mock_repository.fetch_sessions.return_value = {
            1001: sample_sessions[1001],
        }
        # 4 enrolled
        mock_repository.fetch_attendees_with_dates.return_value = [
            create_mock_attendee_with_date(101, 1001, "2026-01-03"),
            create_mock_attendee_with_date(102, 1001, "2026-01-04"),
            create_mock_attendee_with_date(103, 1001, "2026-01-10"),
            create_mock_attendee_with_date(104, 1001, "2026-01-10", status="cancelled"),
        ]

        result = await service.get_velocity(year=2026)

        assert result.combined is not None
        # Should reflect that cancellation reduces count
        points = result.combined.weekly
        assert len(points) > 0
        # After the cancellation, enrolled should reflect the drop
        last_point = points[-1]
        assert last_point.enrolled <= 4  # At most 4, likely 3 after cancellation


# ============================================================================
# Prior Year Overlay Tests
# ============================================================================


class TestVelocityPriorYearOverlay:
    """Test prior year comparison curves."""

    @pytest.mark.asyncio
    async def test_velocity_prior_year_overlay(self, service, mock_repository):
        """When compare_years=[2025], should fetch prior year curves."""
        sessions_2026 = {
            1001: create_mock_session(1001, "Session 1", year=2026),
        }
        sessions_2025 = {
            901: create_mock_session(901, "Session 1", year=2025),
        }

        async def mock_fetch_sessions(year, **kwargs):
            if year == 2026:
                return sessions_2026
            return sessions_2025

        mock_repository.fetch_sessions.side_effect = mock_fetch_sessions

        async def standings_in(year, **kwargs):
            if year == 2026:
                return [
                    Standing("2026-01-05", 1001, 2026, enrolled=20),
                    Standing("2026-01-12", 1001, 2026, enrolled=35),
                ]
            return [
                Standing("2025-01-06", 901, 2025, enrolled=15),
                Standing("2025-01-13", 901, 2025, enrolled=28),
            ]

        mock_repository.fetch_attendees_with_dates.side_effect = campers_by_year(standings_in)

        result = await service.get_velocity(year=2026, compare_years=[2025])

        assert result.year == 2026
        assert len(result.prior_years) >= 1

        prior = result.prior_years[0]
        assert prior.year == 2025
        assert (prior.daily[-1].enrolled, prior.weekly[-1].enrolled) == (28, 28)


# ============================================================================
# Phase Markers Tests
# ============================================================================


class TestVelocityPhaseMarkers:
    """Test registration phase marker generation."""

    @pytest.mark.asyncio
    async def test_velocity_phase_markers(self, service, mock_repository):
        """Should fetch registration dates from config and return as
        PhaseMarker list with week_number for alignment."""
        mock_repository.fetch_sessions.return_value = {
            1001: create_mock_session(1001, "Session 1"),
        }
        mock_repository.fetch_attendees_with_dates.return_value = campers_of(
            [
                Standing("2026-01-05", 1001, 2026, enrolled=10),
            ]
        )
        mock_repository.fetch_registration_dates.side_effect = None
        mock_repository.fetch_registration_dates.return_value = {
            "priority_reg_date": "2025-10-01",
            "early_reg_date": "2025-11-01",
            "open_reg_date": "2026-01-15",
        }

        result = await service.get_velocity(year=2026)

        assert len(result.phase_markers) == 3

        phases = {m.phase: m for m in result.phase_markers}
        assert "priority" in phases
        assert phases["priority"].date == "2025-10-01"
        assert "early" in phases
        assert phases["early"].date == "2025-11-01"
        assert "open" in phases
        assert phases["open"].date == "2026-01-15"

        # Phase markers should have week_number (not day_number)
        for marker in result.phase_markers:
            assert hasattr(marker, "week_number")
            assert isinstance(marker.week_number, int)


# ============================================================================
# Session Filter Tests
# ============================================================================


class TestVelocitySessionFilter:
    """Test filtering velocity data to a specific session."""

    @pytest.mark.asyncio
    async def test_velocity_session_filter(self, service, mock_repository, sample_sessions):
        """When session_cm_id is provided, should return only that session's
        curve as combined plus a single by_session entry."""
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_attendees_with_dates.return_value = campers_of(
            [
                Standing("2026-01-05", 1001, 2026, enrolled=20),
                Standing("2026-01-05", 1002, 2026, enrolled=15),
                Standing("2026-01-12", 1001, 2026, enrolled=30),
                Standing("2026-01-12", 1002, 2026, enrolled=25),
            ]
        )

        wire_session_lineages(mock_repository, {2026: mock_repository.fetch_sessions.return_value})
        result = await service.get_velocity(year=2026, picked=Picked(1001))

        # Combined should reflect only session 1001
        assert result.combined.weekly[-1].enrolled == 30

        # by_session should have only 1 entry
        assert len(result.by_session) == 1
        assert result.by_session[0].session_cm_id == 1001

    @pytest.mark.asyncio
    async def test_prior_year_overlay_scoped_to_selected_session(self, service, mock_repository):
        """With one session picked, the prior-year line is that session's, not the whole prior scope."""
        _wire_years(
            mock_repository,
            sessions={
                2026: {1001: _sess(1001, "Session 1", 2026), 1002: _sess(1002, "Session 2", 2026)},
                2025: {1001: _sess(1001, "Session 1", 2025), 1002: _sess(1002, "Session 2", 2025)},
            },
            standings={
                2026: [Standing("2026-01-05", 1001, 2026, enrolled=20)],
                2025: [
                    Standing("2025-01-06", 1001, 2025, enrolled=15),
                    Standing("2025-01-06", 1002, 2025, enrolled=100),
                ],
            },
        )

        result = await service.get_velocity(year=2026, picked=Picked(1001), compare_years=[2025])

        assert [p.year for p in result.prior_years] == [2025]
        assert result.prior_years[0].weekly[-1].enrolled == 15
        assert [s.session_cm_id for s in result.prior_year_session_summaries] == [1001]

    @pytest.mark.asyncio
    async def test_prior_overlay_resolves_renamed_session_through_its_lineage_row(self, service, mock_repository):
        """2026 "Starter Camp 1" (new cm_id) is 2025's "Starter Camp" through a lineage row."""
        _wire_years(
            mock_repository,
            sessions={
                2026: {1000802: _sess(1000802, "Starter Camp 1", 2026)},
                2025: {
                    1000103: _sess(1000103, "Starter Camp", 2025),
                    1000104: _sess(1000104, "Session 2", 2025),
                },
            },
            standings={
                2026: [Standing("2026-01-05", 1000802, 2026, enrolled=20)],
                2025: [
                    Standing("2025-01-06", 1000103, 2025, enrolled=11),
                    Standing("2025-01-06", 1000104, 2025, enrolled=90),
                ],
            },
            lineage_rows=(LineageRow(2025, 1000103, "SUM:starter"), LineageRow(2026, 1000802, "SUM:starter")),
        )

        result = await service.get_velocity(year=2026, picked=Picked(1000802), compare_years=[2025])

        assert [p.year for p in result.prior_years] == [2025]
        assert result.prior_years[0].weekly[-1].enrolled == 11
        assert [s.session_cm_id for s in result.prior_year_session_summaries] == [1000103]

    @pytest.mark.asyncio
    async def test_prior_overlay_absent_for_a_new_id_with_last_years_name_and_no_row(self, service, mock_repository):
        """The exact-name fallback is gone (session lineages PR2): an unreviewed new id has no prior line."""
        _wire_years(
            mock_repository,
            sessions={
                2026: {9100031: _sess(9100031, "Session B", 2026)},
                2025: {9100030: _sess(9100030, "Session B", 2025)},
            },
            standings={
                2026: [Standing("2026-01-05", 9100031, 2026, enrolled=20)],
                2025: [Standing("2025-01-06", 9100030, 2025, enrolled=11)],
            },
        )

        result = await service.get_velocity(year=2026, picked=Picked(9100031), compare_years=[2025])

        assert result.prior_years == []

    @staticmethod
    def _wire_teen_parts(repo: Any) -> None:
        """A teen program: one session in 2024, a parent and two routes (parts) in 2025, one new id in 2026."""
        sessions = {
            2026: {
                1001: _sess(1001, "Session 1", 2026),
                9100013: _sess(9100013, "Teen Program", 2026, "tli", start_date="2026-06-20", end_date=None),
            },
            2025: {
                1001: _sess(1001, "Session 1", 2025),
                9100010: _sess(9100010, "Teen Program 2025", 2025, "tli", start_date="2025-06-20", end_date=None),
                9100011: _sess(9100011, "Teen Route North", 2025, "tli", start_date="2025-06-21", end_date=None),
                9100012: _sess(9100012, "Teen Route South", 2025, "tli", start_date="2025-06-22", end_date=None),
            },
            2024: {
                1001: _sess(1001, "Session 1", 2024),
                9100009: _sess(9100009, "Teen Program 2024", 2024, "tli", start_date="2024-06-20", end_date=None),
            },
        }
        for year_sessions in sessions.values():
            for session in year_sessions.values():
                if session.end_date is None:
                    session.end_date = f"{session.start_date[:4]}-07-20"
        _wire_years(
            repo,
            sessions=sessions,
            standings={
                2026: [Standing("2026-01-05", 9100013, 2026, enrolled=30)],
                2025: [
                    Standing("2025-01-06", 9100010, 2025, enrolled=1),
                    Standing("2025-01-06", 9100011, 2025, enrolled=10),
                    Standing("2025-01-06", 9100012, 2025, enrolled=12),
                ],
                2024: [Standing("2024-01-08", 9100009, 2024, enrolled=25)],
            },
            lineage_rows=(
                LineageRow(2024, 9100009, "TEEN:tli"),
                LineageRow(2025, 9100010, "TEEN:tli", role="part"),
                LineageRow(2025, 9100011, "TEEN:tli", role="part"),
                LineageRow(2025, 9100012, "TEEN:tli", role="part"),
                LineageRow(2026, 9100013, "TEEN:tli"),
            ),
        )

    @pytest.mark.asyncio
    async def test_a_session_whose_prior_season_ran_in_parts_compares_with_every_part(self, service, mock_repository):
        """TLI is one program (2026-10-14 ruling): 2026's one session's prior line is 2025's parent plus routes."""
        self._wire_teen_parts(mock_repository)

        result = await service.get_velocity(year=2026, picked=Picked(9100013), compare_years=[2025])

        assert [p.year for p in result.prior_years] == [2025]
        assert result.prior_years[0].weekly[-1].enrolled == 1 + 10 + 12
        # One summary for last season's program (#3550): its parts sit on one row, the lowest id (none kept its id).
        match = {s.session_cm_id: s.current_session_cm_id for s in result.prior_year_session_summaries}
        assert match == {9100010: 9100013}
        assert result.prior_year_session_summaries[0].final_enrolled == 1 + 10 + 12

    @staticmethod
    def _wire_parts_by_person(repo: Any, *, extra_2025: tuple[Any, ...] = ()) -> None:
        """The teen program again, rebuilt from attendee records: last season one person cancelled from the parent
        and from a route (and enrolled in the other route), and another was enrolled in both routes."""
        TestVelocitySessionFilter._wire_teen_parts(repo)
        sessions = {
            2026: {
                1001: _sess(1001, "Session 1", 2026),
                9100013: _sess(9100013, "Teen Program", 2026, "tli", start_date="2026-06-20", end_date="2026-07-20"),
            },
            2025: {
                1001: _sess(1001, "Session 1", 2025),
                **{
                    cm: _sess(cm, name, 2025, "tli", start_date="2025-06-20", end_date="2025-07-20")
                    for cm, name in ((9100010, "Teen Program 2025"), (9100011, "Route North"), (9100012, "Route South"))
                },
            },
        }
        attendees = {
            2025: [
                create_mock_attendee_with_date(
                    101, 9100010, "2025-01-20", effective_date="2025-01-05", status="cancelled"
                ),
                create_mock_attendee_with_date(
                    101, 9100011, "2025-01-21", effective_date="2025-01-06", status="cancelled"
                ),
                create_mock_attendee_with_date(101, 9100012, "2025-01-06", effective_date="2025-01-06"),
                create_mock_attendee_with_date(102, 9100011, "2025-01-07", effective_date="2025-01-07"),
                create_mock_attendee_with_date(102, 9100012, "2025-01-07", effective_date="2025-01-07"),
                create_mock_attendee_with_date(103, 9100012, "2025-01-08", effective_date="2025-01-08"),
                *extra_2025,
            ],
        }
        _wire_years(
            repo,
            sessions=sessions,
            attendees=attendees,
            lineage_rows=(
                LineageRow(2025, 9100010, "TEEN:tli", role="part"),
                LineageRow(2025, 9100011, "TEEN:tli", role="part"),
                LineageRow(2025, 9100012, "TEEN:tli", role="part"),
                LineageRow(2026, 9100013, "TEEN:tli"),
            ),
        )

    @pytest.mark.asyncio
    async def test_last_seasons_program_in_parts_counts_each_person_once(self, service, mock_repository):
        """#3550: a person who left the parent and a route for the other route moved within the program, which is no
        cancellation (owner ruling: "moving within TLI does not count as a cancel"), and a person enrolled in both
        routes is one camper in the one summary for the current session. The total counts both their places, as
        Session fill and Forecast do."""
        self._wire_parts_by_person(mock_repository)

        result = await service.get_velocity(year=2026, session_types=["tli"], compare_years=[2025])

        assert [c.cancelled_final for c in result.prior_year_cancelled_to_date] == [0]
        summaries = [
            (s.session_cm_id, s.current_session_cm_id, s.final_enrolled) for s in result.prior_year_session_summaries
        ]
        assert summaries == [(9100010, 9100013, 3)]
        assert result.prior_years[0].weekly[-1].enrolled == 4

    @pytest.mark.asyncio
    async def test_cancellation_velocity_counts_a_person_cancelled_from_two_parts_once(self, service, mock_repository):
        """Person 101 left two parts but stayed enrolled on the third: a move, not a cancellation. Person 104 holds
        no record on the program, so their cancellation counts."""
        self._wire_parts_by_person(
            mock_repository, extra_2025=(create_mock_cancelled(104, 9100012, "2025-01-22 20:00:00.000Z", year=2025),)
        )

        result = await service.get_velocity(
            year=2026, session_types=["tli"], compare_years=[2025], metric="cancellation"
        )

        assert [c.cancelled_final for c in result.prior_year_cancelled_to_date] == [1]
        summaries = [(s.session_cm_id, s.final_enrolled) for s in result.prior_year_session_summaries]
        assert summaries == [(9100010, 1)]

    @pytest.mark.asyncio
    async def test_a_pick_of_one_part_reads_every_part_and_the_prior_whole(self, service, mock_repository):
        """A pick of the 2025 parent (nobody enrolled) reads both routes too, and 2024's one session is its prior."""
        self._wire_teen_parts(mock_repository)

        result = await service.get_velocity(year=2025, picked=Picked(9100010), compare_years=[2024])

        assert result.combined.weekly[-1].enrolled == 1 + 10 + 12
        assert [p.year for p in result.prior_years] == [2024]
        assert result.prior_years[0].weekly[-1].enrolled == 25

    @pytest.mark.asyncio
    async def test_a_placeholder_pick_has_no_prior_line(self, service, mock_repository):
        """An empty shell is never "the same session" as anything, even under a kept id."""
        _wire_years(
            mock_repository,
            sessions={
                2026: {9100020: _sess(9100020, "Session C", 2026)},
                2025: {9100020: _sess(9100020, "Session C", 2025)},
            },
            standings={
                2026: [Standing("2026-01-05", 9100020, 2026, enrolled=0)],
                2025: [Standing("2025-01-06", 9100020, 2025, enrolled=40)],
            },
            lineage_rows=(LineageRow(2026, 9100020, "MAIN:session-c", role="placeholder"),),
        )

        result = await service.get_velocity(year=2026, picked=Picked(9100020), compare_years=[2025])

        assert result.prior_years == []

    @pytest.mark.asyncio
    @pytest.mark.parametrize("metric", ["enrollment", "cancellation"])
    async def test_prior_overlay_absent_when_session_has_no_match(self, service, mock_repository, metric):
        """No match in the prior year means no prior line at all, never the whole prior year.

        The prior year also holds a Family Camp session under the picked cm_id: it must
        not be taken for the match (#2435)."""
        _wire_years(
            mock_repository,
            sessions={
                2026: {1001: _sess(1001, "Session 1", 2026)},
                2025: {
                    1001: _sess(1001, "Family Camp 1", 2025, session_type="family"),
                    2001: _sess(2001, "Session 9", 2025),
                },
            },
            standings={
                2026: [Standing("2026-01-05", 1001, 2026, enrolled=20)],
                2025: [
                    Standing("2025-01-06", 1001, 2025, enrolled=70),
                    Standing("2025-01-06", 2001, 2025, enrolled=80),
                ],
            },
            attendees={2026: [create_mock_attendee_with_date(1, 1001, "2026-01-03")]},
        )

        result = await service.get_velocity(year=2026, picked=Picked(1001), compare_years=[2025], metric=metric)

        assert result.prior_years == []
        assert result.prior_year_cancelled_to_date == []
        assert result.prior_year_session_summaries == []
        assert result.prior_year_by_gender == []


class TestMovingWithinAProgramIsNotACancel:
    """Owner ruling (#3550): "moving within TLI does not count as a cancel". On a by-session row (a program's parts,
    and an AG cabin with its parent), each person is ONE stretch: from their earliest registration on any of the
    row's sessions to their last cancellation there, and only when they end with no enrolled record on the row."""

    PARENT, NORTH, SOUTH = 9100030, 9100031, 9100032

    def _wire(self, repo: Any, attendees: list[Any]) -> None:
        """This season's teen program runs as a parent and two routes (parts at one lineage position), beside two
        ordinary sessions (9100035, 9100036); next season has one teen session."""
        teen = {
            cm: _sess(cm, name, 2026, "tli", start_date="2026-06-20", end_date="2026-07-20")
            for cm, name in ((self.PARENT, "Teen Program"), (self.NORTH, "Route North"), (self.SOUTH, "Route South"))
        }
        sessions = {
            2026: {
                9100035: _sess(9100035, "Session 1", 2026),
                9100036: _sess(9100036, "Session 2", 2026, start_date="2026-07-06", end_date="2026-07-26"),
                **teen,
            },
            2027: {
                9100037: _sess(9100037, "Teen Program", 2027, "tli", start_date="2027-06-20", end_date="2027-07-20")
            },
        }
        _wire_years(
            repo,
            sessions=sessions,
            attendees={2026: attendees},
            lineage_rows=tuple(LineageRow(2026, cm, "TEEN:tli", role="part") for cm in teen),
        )

    @staticmethod
    def _cancelled_on(curve: list[Any], day: str) -> int:
        return max((p.cancelled for p in curve if p.date <= day), default=0)

    @pytest.mark.asyncio
    async def test_a_person_who_moved_to_a_route_and_stayed_is_not_a_cancellation(self, service, mock_repository):
        self._wire(
            mock_repository,
            [
                create_mock_attendee_with_date(
                    201, self.PARENT, "2026-01-20", effective_date="2026-01-05", status="cancelled"
                ),
                create_mock_attendee_with_date(201, self.NORTH, "2026-01-20", effective_date="2026-01-20"),
            ],
        )

        result = await service.get_velocity(year=2026, session_types=["tli"], today=date(2026, 3, 1))

        assert result.cancelled_to_date == 0
        daily = result.combined.daily
        assert daily[-1].enrolled == 1
        assert daily[-1].gross_enrolled == 1
        # One stretch from the earliest registration on the row: enrolled from the parent's registration day
        assert [p.enrolled for p in daily if p.date == "2026-01-10"] == [1]

    @pytest.mark.asyncio
    async def test_a_person_who_left_every_part_is_cancelled_on_their_last_cancellation(self, service, mock_repository):
        self._wire(
            mock_repository,
            [
                create_mock_attendee_with_date(
                    202, self.PARENT, "2026-01-20", effective_date="2026-01-05", status="cancelled"
                ),
                create_mock_attendee_with_date(
                    202, self.SOUTH, "2026-02-10", effective_date="2026-01-20", status="withdrawn"
                ),
            ],
        )

        result = await service.get_velocity(year=2026, session_types=["tli"], today=date(2026, 3, 1))

        assert result.cancelled_to_date == 1
        daily = result.combined.daily
        assert self._cancelled_on(daily, "2026-01-25") == 0
        assert self._cancelled_on(daily, "2026-02-10") == 1
        assert daily[-1].gross_enrolled == 1
        assert [p.enrolled for p in daily if p.date in ("2026-01-10", "2026-02-09", "2026-02-10")] == [1, 1, 0]

    @pytest.mark.asyncio
    async def test_the_prior_season_reads_the_same_rule(self, service, mock_repository):
        """The figures a later season compares against: the mover is no cancellation, the leaver one."""
        self._wire(
            mock_repository,
            [
                create_mock_attendee_with_date(
                    201, self.PARENT, "2026-01-20", effective_date="2026-01-05", status="cancelled"
                ),
                create_mock_attendee_with_date(201, self.NORTH, "2026-01-20", effective_date="2026-01-20"),
                create_mock_attendee_with_date(
                    202, self.PARENT, "2026-01-20", effective_date="2026-01-05", status="cancelled"
                ),
                create_mock_attendee_with_date(
                    202, self.SOUTH, "2026-02-10", effective_date="2026-01-20", status="cancelled"
                ),
            ],
        )

        result = await service.get_velocity(year=2027, session_types=["tli"], compare_years=[2026])

        assert [c.cancelled_final for c in result.prior_year_cancelled_to_date] == [1]
        assert result.prior_years[0].daily[-1].enrolled == 1

    @pytest.mark.asyncio
    async def test_cancellation_velocity_leaves_out_a_mover_and_dates_a_leaver_at_their_last_cancellation(
        self, service, mock_repository
    ):
        self._wire(
            mock_repository,
            [
                create_mock_attendee_with_date(
                    201, self.PARENT, "2026-01-20", effective_date="2026-01-05", status="cancelled", gender="F"
                ),
                create_mock_attendee_with_date(201, self.NORTH, "2026-01-20", effective_date="2026-01-20"),
                create_mock_attendee_with_date(
                    202, self.PARENT, "2026-01-20", effective_date="2026-01-05", status="cancelled", gender="F"
                ),
                create_mock_attendee_with_date(
                    202, self.SOUTH, "2026-02-10", effective_date="2026-01-20", status="cancelled", gender="F"
                ),
                create_mock_attendee_with_date(
                    203, 9100035, "2026-01-20", effective_date="2026-01-05", status="cancelled", gender="M"
                ),
                create_mock_attendee_with_date(203, 9100036, "2026-01-20", effective_date="2026-01-20"),
            ],
        )

        result = await service.get_velocity(
            year=2026, metric="cancellation", split_by_gender=True, today=date(2026, 3, 1)
        )

        assert result.cancelled_to_date == 2  # the leaver, and the ordinary session's cancellation
        teen = [c for c in result.by_session if c.session_cm_id == self.PARENT]
        assert [c.weekly[-1].enrolled for c in teen] == [1]
        assert self._cancelled_on(result.combined.daily, "2026-01-25") == 1  # only session 1's, on 01-20
        girls = next(c for c in result.by_gender if c.gender == "F")
        assert self._cancelled_on(girls.daily, "2026-01-25") == 0
        assert girls.daily[-1].enrolled == 1

    @pytest.mark.asyncio
    async def test_cancellation_velocity_leaves_out_a_person_who_came_back_to_the_same_session(
        self, service, mock_repository
    ):
        """Rule 1 on a one-session row: a person who cancelled and re-enrolled ends enrolled there, so is no
        cancellation, as the Cancellations page (which reads today's statuses) has never counted them."""
        self._wire(
            mock_repository,
            [create_mock_attendee_with_date(205, 9100035, "2026-01-05", effective_date="2026-01-05")],
        )

        result = await service.get_velocity(year=2026, metric="cancellation", today=date(2026, 3, 1))

        assert result.cancelled_to_date == 0

    @pytest.mark.asyncio
    async def test_a_move_within_the_program_is_no_session_swap_either(self, service, mock_repository):
        """The swap banner reads "N of M cancellations are session swaps": a move within the program is no
        cancellation, so it is no swap, and N never runs past M. Leaving the program for another session still is."""
        self._wire(
            mock_repository,
            [
                # Moved from the parent to a route and stayed: no cancellation, no swap
                create_mock_attendee_with_date(
                    201, self.PARENT, "2026-01-20", effective_date="2026-01-05", status="cancelled"
                ),
                create_mock_attendee_with_date(201, self.NORTH, "2026-01-20", effective_date="2026-01-20"),
                # Left the program for an ordinary session: a cancellation on the program's row, and a swap
                create_mock_attendee_with_date(
                    202, self.PARENT, "2026-01-20", effective_date="2026-01-05", status="cancelled"
                ),
                create_mock_attendee_with_date(202, 9100035, "2026-01-20", effective_date="2026-01-20"),
            ],
        )

        result = await service.get_velocity(year=2026, metric="cancellation", today=date(2026, 3, 1))

        assert result.cancelled_to_date == 1
        assert result.session_swap_count == 1

    @pytest.mark.asyncio
    async def test_an_ag_cabin_left_for_its_parent_is_not_a_cancellation(self, service, mock_repository):
        """An AG cabin sits on its parent's row, so moving between them is a move too."""
        main = _sess(9100038, "Session 3", 2026)
        ag = _sess(9100039, "AG Session 3", 2026, "ag", parent_id=9100038)
        _wire_years(
            mock_repository,
            sessions={2026: {9100038: main, 9100039: ag}},
            attendees={
                2026: [
                    create_mock_attendee_with_date(
                        204, 9100039, "2026-01-20", effective_date="2026-01-05", status="cancelled"
                    ),
                    create_mock_attendee_with_date(204, 9100038, "2026-01-20", effective_date="2026-01-20"),
                ]
            },
        )

        result = await service.get_velocity(year=2026, today=date(2026, 3, 1))

        assert result.cancelled_to_date == 0
        assert result.combined.daily[-1].enrolled == 1


# ============================================================================
# Delta Calculation Tests
# ============================================================================


class TestVelocityDeltaCalculation:
    """Test weekly delta (change from prior week) computation."""

    @pytest.mark.asyncio
    async def test_velocity_weekly_delta_calculation(self, service, mock_repository, sample_sessions):
        """A week's delta is what the line moved by in it."""
        mock_repository.fetch_sessions.return_value = {
            1001: sample_sessions[1001],
        }
        mock_repository.fetch_attendees_with_dates.return_value = campers_of(
            [
                Standing("2026-01-05", 1001, 2026, enrolled=10),
                Standing("2026-01-12", 1001, 2026, enrolled=25),
                Standing("2026-01-19", 1001, 2026, enrolled=35),
            ]
        )

        # 2026-01-05 is in Wk 10
        points = {w.week_number: w for w in (await service.get_velocity(year=2026)).combined.weekly}

        assert [points[n].delta for n in (9, 10, 11, 12, 13)] == [0, 10, 15, 10, 0]


# ============================================================================
# Edge Case Tests
# ============================================================================


class TestVelocityEdgeCases:
    """Test edge cases and data source labeling."""

    @pytest.mark.asyncio
    async def test_velocity_empty_data(self, service, mock_repository):
        """When no data at all (no attendees), should return
        empty curves with zero values."""
        mock_repository.fetch_sessions.return_value = {
            1001: create_mock_session(1001, "Session 1"),
        }
        mock_repository.fetch_attendees_with_dates.return_value = []

        result = await service.get_velocity(year=2026)

        assert result.year == 2026
        assert result.combined is not None
        assert len(result.combined.weekly) == 0
        assert len(result.by_session) >= 0
        assert len(result.prior_years) == 0


# ============================================================================
# Season Start Helper Tests
# ============================================================================


class TestSeasonStartHelpers:
    """Test _compute_season_start, _week_number, _week_start, and _season_end helper functions."""

    def test_season_start_from_priority_reg(self):
        """_compute_season_start with priority_reg=2025-11-12 should return 2025-11-12
        (exact date, no offset)."""
        result = _compute_season_start({"priority_reg_date": "2025-11-12"}, 2026)
        assert result == datetime(2025, 11, 12)

    def test_season_start_returns_exact_date(self):
        """_compute_season_start should return the exact priority_reg_date."""
        result = _compute_season_start({"priority_reg_date": "2025-12-03"}, 2026)
        assert result == datetime(2025, 12, 3)

    def test_season_start_from_early_fallback(self):
        """_compute_season_start with only early_reg_date should fall back to it."""
        result = _compute_season_start({"early_reg_date": "2019-12-01"}, 2020)
        assert result == datetime(2019, 12, 1)

    def test_season_start_priority_takes_precedence(self):
        """_compute_season_start with both dates should prefer priority_reg_date."""
        result = _compute_season_start({"priority_reg_date": "2025-11-12", "early_reg_date": "2025-12-01"}, 2026)
        assert result == datetime(2025, 11, 12)

    def test_season_start_none_when_no_config(self):
        """_compute_season_start with empty dict should return None."""
        result = _compute_season_start({}, 2026)
        assert result is None

    def test_season_start_none_when_empty_string(self):
        """_compute_season_start with empty string values should return None."""
        result = _compute_season_start({"priority_reg_date": "", "early_reg_date": ""}, 2026)
        assert result is None

    def test_season_start_none_for_any_year(self):
        """_compute_season_start with empty dict returns None regardless of year."""
        assert _compute_season_start({}, 2025) is None
        assert _compute_season_start({}, 2024) is None

    def test_week_number_at_priority_reg_date(self):
        """Priority reg date itself should be week 1."""
        priority_reg = datetime(2025, 12, 3)  # Wednesday
        assert _week_number(priority_reg, priority_reg) == 1

    def test_week_number_day_6_still_week_1(self):
        """Day 6 after priority_reg is still week 1."""
        priority_reg = datetime(2025, 12, 3)  # Wednesday
        day6 = datetime(2025, 12, 9)  # Tuesday (6 days later)
        assert _week_number(day6, priority_reg) == 1

    def test_week_number_day_7_is_week_2(self):
        """Day 7 after priority_reg is week 2."""
        priority_reg = datetime(2025, 12, 3)  # Wednesday
        day7 = datetime(2025, 12, 10)  # Wednesday (7 days later)
        assert _week_number(day7, priority_reg) == 2

    def test_week_number_mid_season(self):
        """January data should be correct weeks from priority_reg_date."""
        priority_reg = datetime(2025, 12, 3)
        jan_5 = datetime(2026, 1, 5)
        # Days from Dec 3 to Jan 5 = 33 days, 33//7 + 1 = 5
        assert _week_number(jan_5, priority_reg) == 5

    def test_week_number_before_anchor_returns_zero(self):
        """Dates before priority_reg_date should return week 0."""
        priority_reg = datetime(2025, 11, 12)
        day_before = datetime(2025, 11, 11)
        week_before = datetime(2025, 11, 5)
        month_before = datetime(2025, 10, 15)
        assert _week_number(day_before, priority_reg) == 0
        assert _week_number(week_before, priority_reg) == 0
        assert _week_number(month_before, priority_reg) == 0

    def test_week_label_week_zero(self):
        """Week 0 label should include 'Wk 0' with date range for the 7 days before anchor."""
        priority_reg = datetime(2025, 11, 12)
        day_before = datetime(2025, 11, 11)
        label = _week_label(day_before, priority_reg)
        assert label.startswith("Wk 0")
        assert "Nov 5" in label  # anchor - 7 = Nov 5

    def test_season_end_from_priority_reg(self):
        """_season_end should return priority_reg_date + SEASON_WEEKS * 7 days."""
        from datetime import timedelta

        priority_reg = datetime(2025, 12, 3)  # Wednesday (not a Monday!)
        result = _season_end(priority_reg)
        expected = priority_reg + timedelta(days=SEASON_WEEKS * 7)
        assert result == expected


# ============================================================================
# Week Number in Data Points Tests
# ============================================================================


class TestWeekNumberInDataPoints:
    """Test that WeeklyDataPoint includes correct week_number."""

    @pytest.mark.asyncio
    async def test_data_points_have_week_number(self, service, mock_repository):
        """Each WeeklyDataPoint should include a week_number field."""
        sessions = {1001: create_mock_session(1001, "Session 1", year=2026)}
        mock_repository.fetch_sessions.return_value = sessions
        mock_repository.fetch_attendees_with_dates.return_value = campers_of(
            [
                Standing("2025-11-03", 1001, 2026, enrolled=10),
                Standing("2026-01-05", 1001, 2026, enrolled=30),
            ]
        )

        result = await service.get_velocity(year=2026)

        for p in result.combined.weekly:
            assert hasattr(p, "week_number")
            assert isinstance(p.week_number, int)
            assert p.week_number >= 1

    @pytest.mark.asyncio
    async def test_week_numbers_are_sequential(self, service, mock_repository):
        """Week numbers should increase monotonically across data points."""
        sessions = {1001: create_mock_session(1001, "Session 1", year=2026)}
        mock_repository.fetch_sessions.return_value = sessions
        mock_repository.fetch_attendees_with_dates.return_value = campers_of(
            [
                Standing("2025-11-03", 1001, 2026, enrolled=10),
                Standing("2025-11-10", 1001, 2026, enrolled=15),
                Standing("2025-12-01", 1001, 2026, enrolled=25),
            ]
        )

        result = await service.get_velocity(year=2026)

        week_numbers = [p.week_number for p in result.combined.weekly]
        assert week_numbers == sorted(week_numbers)
        # Each should be unique and strictly increasing
        assert len(set(week_numbers)) == len(week_numbers)

    @pytest.mark.asyncio
    async def test_data_points_have_week_start_and_label(self, service, mock_repository):
        """Each WeeklyDataPoint should have week_start (ISO date) and week_label."""
        sessions = {1001: create_mock_session(1001, "Session 1", year=2026)}
        mock_repository.fetch_sessions.return_value = sessions
        mock_repository.fetch_attendees_with_dates.return_value = campers_of(
            [
                Standing("2026-01-05", 1001, 2026, enrolled=10),
            ]
        )

        result = await service.get_velocity(year=2026)

        point = next(w for w in result.combined.weekly if w.week_number == 10)
        # week_start is the 7-day bucket start anchored to priority_reg_date.
        # Default priority_reg = Nov 1, 2025 (Saturday).
        # Jan 5 is 65 days later: 65//7=9, bucket start = Nov 1 + 63 = Jan 3 (Saturday)
        assert point.week_start == "2026-01-03"
        assert point.week_label == "Wk 10 (Jan 3–9)"

    @pytest.mark.asyncio
    async def test_prior_year_week_numbers_align(self, service, mock_repository):
        """Prior year data should use week_number for alignment, not index."""
        sessions_2026 = {1001: create_mock_session(1001, "Session 1", year=2026)}
        sessions_2025 = {901: create_mock_session(901, "Session 1", year=2025)}

        async def mock_fetch_sessions(year, **kwargs):
            return sessions_2026 if year == 2026 else sessions_2025

        mock_repository.fetch_sessions.side_effect = mock_fetch_sessions

        async def standings_in(year, **kwargs):
            if year == 2026:
                return [
                    # Nov, Dec, Jan
                    Standing("2025-11-03", 1001, 2026, enrolled=10),
                    Standing("2025-12-01", 1001, 2026, enrolled=20),
                    Standing("2026-01-05", 1001, 2026, enrolled=30),
                ]
            return [
                # Nov, Dec, Jan of 2025 season
                Standing("2024-11-04", 901, 2025, enrolled=8),
                Standing("2024-12-02", 901, 2025, enrolled=18),
                Standing("2025-01-06", 901, 2025, enrolled=28),
            ]

        mock_repository.fetch_attendees_with_dates.side_effect = campers_by_year(standings_in)

        result = await service.get_velocity(year=2026, compare_years=[2025])

        current_wn = [p.week_number for p in result.combined.weekly]
        prior_wn = [p.week_number for p in result.prior_years[0].weekly]
        # Both should start at similar week numbers (both ~week 1)
        assert abs(current_wn[0] - prior_wn[0]) <= 1


# ============================================================================
# Season Start in Response Tests
# ============================================================================


class TestSeasonStartInResponse:
    """Test that VelocityResponse includes season_start."""

    @pytest.mark.asyncio
    async def test_response_includes_season_start(self, service, mock_repository):
        """VelocityResponse should include season_start field."""
        sessions = {1001: create_mock_session(1001, "Session 1", year=2026)}
        mock_repository.fetch_sessions.return_value = sessions
        mock_repository.fetch_attendees_with_dates.return_value = campers_of(
            [
                Standing("2025-11-03", 1001, 2026, enrolled=10),
            ]
        )

        result = await service.get_velocity(year=2026)

        assert hasattr(result, "season_start")
        # Fallback: Nov 1 of year-1
        assert result.season_start == "2025-11-01"

    @pytest.mark.asyncio
    async def test_response_season_start_with_priority_reg(self, service, mock_repository):
        """When priority_reg_date is configured, season_start should be that exact date."""
        sessions = {1001: create_mock_session(1001, "Session 1", year=2026)}
        mock_repository.fetch_sessions.return_value = sessions
        mock_repository.fetch_attendees_with_dates.return_value = campers_of(
            [
                Standing("2025-11-12", 1001, 2026, enrolled=10),
            ]
        )
        mock_repository.fetch_registration_dates.side_effect = None
        mock_repository.fetch_registration_dates.return_value = {
            "priority_reg_date": "2025-11-12",
        }

        result = await service.get_velocity(year=2026)

        assert result.season_start == "2025-11-12"


# ============================================================================
# Phase Marker Week Number Tests
# ============================================================================


class TestPhaseMarkerWeekNumber:
    """Test that phase markers use week_number (snapped to Monday) for alignment."""

    @pytest.mark.asyncio
    async def test_phase_marker_has_week_number(self, service, mock_repository):
        """Phase markers should have week_number field."""
        mock_repository.fetch_sessions.return_value = {
            1001: create_mock_session(1001, "Session 1"),
        }
        mock_repository.fetch_attendees_with_dates.return_value = campers_of(
            [
                Standing("2026-01-05", 1001, 2026, enrolled=10),
            ]
        )
        mock_repository.fetch_registration_dates.side_effect = None
        mock_repository.fetch_registration_dates.return_value = {
            "priority_reg_date": "2025-11-12",
        }

        result = await service.get_velocity(year=2026)

        assert len(result.phase_markers) == 1
        marker = result.phase_markers[0]
        assert hasattr(marker, "week_number")
        assert isinstance(marker.week_number, int)
        # Date should be preserved
        assert marker.date == "2025-11-12"

    @pytest.mark.asyncio
    async def test_phase_marker_week_number_anchored_to_priority_reg(self, service, mock_repository):
        """Phase markers should compute week_number directly from priority_reg_date,
        without snapping to Monday."""
        mock_repository.fetch_sessions.return_value = {
            1001: create_mock_session(1001, "Session 1"),
        }
        mock_repository.fetch_attendees_with_dates.return_value = campers_of(
            [
                Standing("2026-01-05", 1001, 2026, enrolled=10),
            ]
        )
        # Need priority_reg_date for season start, plus open_reg_date for the marker
        mock_repository.fetch_registration_dates.side_effect = None
        mock_repository.fetch_registration_dates.return_value = {
            "priority_reg_date": "2025-11-01",
            "open_reg_date": "2026-01-07",  # Wednesday
        }

        result = await service.get_velocity(year=2026)

        # Should have both priority and open markers
        open_markers = [m for m in result.phase_markers if m.phase == "open"]
        assert len(open_markers) == 1
        marker = open_markers[0]
        # Date stays as-is
        assert marker.date == "2026-01-07"
        # week_number = (Jan 7 - Nov 1).days // 7 + 1 = 67 // 7 + 1 = 10
        # (no Monday snapping — anchored directly to priority_reg_date)
        assert marker.week_number == 10


# ============================================================================
# Dynamic Season Start (Priority-Reg-Relative) Tests
# ============================================================================


class TestDynamicSeasonStart:
    """Test that season start is computed from priority registration date."""

    @pytest.mark.asyncio
    async def test_prior_year_uses_own_priority_reg(self, service, mock_repository):
        """Each year should fetch its own registration dates for season start."""
        sessions_2026 = {1001: create_mock_session(1001, "Session 1", year=2026)}
        sessions_2025 = {901: create_mock_session(901, "Session 1", year=2025)}

        async def mock_fetch_sessions(year, **kwargs):
            return sessions_2026 if year == 2026 else sessions_2025

        mock_repository.fetch_sessions.side_effect = mock_fetch_sessions

        # Each year has its own priority_reg_date
        async def mock_fetch_reg_dates(year, *, strict=False):
            if year == 2026:
                return {"priority_reg_date": "2025-11-15"}  # season_start = Nov 15
            return {"priority_reg_date": "2024-11-10"}  # season_start = Nov 10

        mock_repository.fetch_registration_dates.side_effect = mock_fetch_reg_dates

        async def standings_in(year, **kwargs):
            if year == 2026:
                return [
                    Standing("2025-11-17", 1001, 2026, enrolled=10),
                    Standing("2026-01-05", 1001, 2026, enrolled=30),
                ]
            return [
                Standing("2024-11-11", 901, 2025, enrolled=8),
                Standing("2025-01-06", 901, 2025, enrolled=28),
            ]

        mock_repository.fetch_attendees_with_dates.side_effect = campers_by_year(standings_in)

        result = await service.get_velocity(year=2026, compare_years=[2025])

        # Registration dates fetched for both years
        assert mock_repository.fetch_registration_dates.call_count >= 2

        # Season start for primary year: exact priority_reg_date
        assert result.season_start == "2025-11-15"

    @pytest.mark.asyncio
    async def test_week_numbers_align_across_years(self, service, mock_repository):
        """Both years' priority reg should appear at ~week 1, aligning curves."""
        sessions_2026 = {1001: create_mock_session(1001, "Session 1", year=2026)}
        sessions_2025 = {901: create_mock_session(901, "Session 1", year=2025)}

        async def mock_fetch_sessions(year, **kwargs):
            return sessions_2026 if year == 2026 else sessions_2025

        mock_repository.fetch_sessions.side_effect = mock_fetch_sessions

        # Both years have priority reg ~mid-November
        async def mock_fetch_reg_dates(year, *, strict=False):
            if year == 2026:
                return {"priority_reg_date": "2025-11-12"}  # season_start = Nov 5
            return {"priority_reg_date": "2024-11-13"}  # season_start = Nov 6

        mock_repository.fetch_registration_dates.side_effect = mock_fetch_reg_dates

        async def standings_in(year, **kwargs):
            if year == 2026:
                return [
                    # First data ~week of priority reg
                    Standing("2025-11-12", 1001, 2026, enrolled=10),
                    Standing("2026-01-05", 1001, 2026, enrolled=50),
                ]
            return [
                # First data ~week of priority reg
                Standing("2024-11-13", 901, 2025, enrolled=8),
                Standing("2025-01-05", 901, 2025, enrolled=45),
            ]

        mock_repository.fetch_attendees_with_dates.side_effect = campers_by_year(standings_in)

        result = await service.get_velocity(year=2026, compare_years=[2025])

        # Both first data points should be at ~week 1 (relative to their season starts)
        current_first_wn = result.combined.weekly[0].week_number
        prior_first_wn = result.prior_years[0].weekly[0].week_number

        # Both should be within 1 week of each other (both near week 1)
        assert abs(current_first_wn - prior_first_wn) <= 1
        assert current_first_wn <= 2  # Near the start


# ============================================================================
# Phase 1: Cancelled-to-Date Summary Tests
# ============================================================================


class TestCancelledToDateSummary:
    """Test cancelled_to_date and prior_year_cancelled_to_date in VelocityResponse."""

    @pytest.mark.asyncio
    async def test_cancelled_to_date_adds_the_sessions_up(self, service, mock_repository, sample_sessions):
        """Campers gone from each session add up when nobody is in both."""
        mock_repository.fetch_sessions.return_value = sample_sessions
        mock_repository.fetch_attendees_with_dates.return_value = campers_of(
            [
                Standing("2026-01-05", 1001, 2026, enrolled=20, cancelled=2),
                Standing("2026-01-12", 1001, 2026, enrolled=30, cancelled=5),
                Standing("2026-01-05", 1002, 2026, enrolled=15, cancelled=1),
                Standing("2026-01-12", 1002, 2026, enrolled=25, cancelled=3),
            ]
        )

        result = await service.get_velocity(year=2026)

        assert result.cancelled_to_date is not None
        assert result.cancelled_to_date == 8

    @pytest.mark.asyncio
    async def test_cancelled_to_date_counts_cancelled_and_withdrawn(self, service, mock_repository, sample_sessions):
        """cancelled_to_date should count cancelled/withdrawn attendees."""
        mock_repository.fetch_sessions.return_value = {1001: sample_sessions[1001]}
        mock_repository.fetch_attendees_with_dates.return_value = [
            create_mock_attendee_with_date(101, 1001, "2026-01-03", effective_date="2026-01-03"),
            create_mock_attendee_with_date(102, 1001, "2026-01-12", effective_date="2026-01-04", status="cancelled"),
            create_mock_attendee_with_date(103, 1001, "2026-01-15", effective_date="2026-01-10", status="cancelled"),
        ]

        result = await service.get_velocity(year=2026)

        assert result.cancelled_to_date is not None
        assert result.cancelled_to_date == 2

    @pytest.mark.asyncio
    async def test_cancelled_to_date_zero_when_no_cancellations(self, service, mock_repository, sample_sessions):
        """When no cancellations, cancelled_to_date should be 0."""
        mock_repository.fetch_sessions.return_value = {1001: sample_sessions[1001]}
        mock_repository.fetch_attendees_with_dates.return_value = campers_of(
            [
                Standing("2026-01-05", 1001, 2026, enrolled=20, cancelled=0),
            ]
        )

        result = await service.get_velocity(year=2026)

        assert result.cancelled_to_date == 0

    @pytest.mark.asyncio
    async def test_prior_year_cancelled_to_date(self, service, mock_repository):
        """When compare_years provided, prior_year_cancelled_to_date should include
        each prior year's cancellation data at the equivalent week."""
        sessions_2026 = {1001: create_mock_session(1001, "Session 1", year=2026)}
        sessions_2025 = {901: create_mock_session(901, "Session 1", year=2025)}

        async def mock_fetch_sessions(year, **kwargs):
            return sessions_2026 if year == 2026 else sessions_2025

        mock_repository.fetch_sessions.side_effect = mock_fetch_sessions

        async def standings_in(year, **kwargs):
            if year == 2026:
                return [
                    Standing("2026-01-05", 1001, 2026, enrolled=20, cancelled=3),
                    Standing("2026-01-12", 1001, 2026, enrolled=30, cancelled=5),
                ]
            return [
                Standing("2025-01-06", 901, 2025, enrolled=18, cancelled=2),
                Standing("2025-01-13", 901, 2025, enrolled=28, cancelled=7),
                Standing("2025-02-03", 901, 2025, enrolled=35, cancelled=10),
            ]

        mock_repository.fetch_attendees_with_dates.side_effect = campers_by_year(standings_in)

        result = await service.get_velocity(year=2026, compare_years=[2025])

        assert len(result.prior_year_cancelled_to_date) == 1
        prior_summary = result.prior_year_cancelled_to_date[0]
        assert prior_summary.year == 2025
        # Final cancelled for prior year
        assert prior_summary.cancelled_final == 10

    @pytest.mark.asyncio
    async def test_prior_year_cancelled_empty_when_no_compare(self, service, mock_repository, sample_sessions):
        """When no compare_years, prior_year_cancelled_to_date should be empty."""
        mock_repository.fetch_sessions.return_value = {1001: sample_sessions[1001]}
        mock_repository.fetch_attendees_with_dates.return_value = campers_of(
            [
                Standing("2026-01-05", 1001, 2026, enrolled=20, cancelled=3),
            ]
        )

        result = await service.get_velocity(year=2026)

        assert result.prior_year_cancelled_to_date == []


# ============================================================================
# Phase 2: Prior Year Session Summaries Tests
# ============================================================================


class TestPriorYearSessionSummaries:
    """Test prior_year_session_summaries for enhanced table columns."""

    @pytest.mark.asyncio
    async def test_prior_year_session_summaries_populated(self, service, mock_repository):
        """When compare_years provided, should include per-session prior year data."""
        sessions_2026 = {
            1001: create_mock_session(1001, "Session 1", year=2026),
            1002: create_mock_session(1002, "Session 2", year=2026),
        }
        sessions_2025 = {
            901: create_mock_session(901, "Session 1", year=2025),
            902: create_mock_session(902, "Session 2", year=2025),
        }

        async def mock_fetch_sessions(year, **kwargs):
            return sessions_2026 if year == 2026 else sessions_2025

        mock_repository.fetch_sessions.side_effect = mock_fetch_sessions

        async def standings_in(year, **kwargs):
            if year == 2026:
                return [
                    Standing("2026-01-05", 1001, 2026, enrolled=20),
                    Standing("2026-01-05", 1002, 2026, enrolled=15),
                ]
            return [
                Standing("2025-01-06", 901, 2025, enrolled=18),
                Standing("2025-01-06", 902, 2025, enrolled=12),
                Standing("2025-02-03", 901, 2025, enrolled=25),
                Standing("2025-02-03", 902, 2025, enrolled=20),
            ]

        mock_repository.fetch_attendees_with_dates.side_effect = campers_by_year(standings_in)

        result = await service.get_velocity(year=2026, compare_years=[2025])

        assert len(result.prior_year_session_summaries) > 0
        # Should have entries for each prior year session
        summaries_by_name = {s.session_name: s for s in result.prior_year_session_summaries}
        assert "Session 1" in summaries_by_name
        assert "Session 2" in summaries_by_name
        # Final enrolled for Session 1 in 2025
        assert summaries_by_name["Session 1"].final_enrolled == 25
        assert summaries_by_name["Session 2"].final_enrolled == 20

    @pytest.mark.asyncio
    async def test_prior_year_session_summaries_enrolled_at_current_week(self, service, mock_repository):
        """enrolled_at_current_week should match prior year enrollment at
        the same week_number as current year's latest data."""
        sessions_2026 = {1001: create_mock_session(1001, "Session 1", year=2026)}
        sessions_2025 = {901: create_mock_session(901, "Session 1", year=2025)}

        async def mock_fetch_sessions(year, **kwargs):
            return sessions_2026 if year == 2026 else sessions_2025

        mock_repository.fetch_sessions.side_effect = mock_fetch_sessions

        async def standings_in(year, **kwargs):
            if year == 2026:
                return [
                    Standing("2025-11-03", 1001, 2026, enrolled=10),
                    Standing("2026-01-05", 1001, 2026, enrolled=30),
                ]
            return [
                Standing("2024-11-04", 901, 2025, enrolled=8),
                Standing("2025-01-06", 901, 2025, enrolled=28),
                Standing("2025-03-03", 901, 2025, enrolled=45),
            ]

        mock_repository.fetch_attendees_with_dates.side_effect = campers_by_year(standings_in)

        result = await service.get_velocity(year=2026, compare_years=[2025])

        # Current year's latest week_number should be used to look up prior year
        assert len(result.prior_year_session_summaries) > 0
        s1_summary = result.prior_year_session_summaries[0]
        assert s1_summary.year == 2025
        # enrolled_at_current_week should be the prior year's enrollment at the matching week
        assert s1_summary.enrolled_at_current_week is not None
        # Final enrolled should be the last point
        assert s1_summary.final_enrolled == 45

    @pytest.mark.asyncio
    async def test_prior_year_session_summaries_empty_without_compare(self, service, mock_repository, sample_sessions):
        """Without compare_years, prior_year_session_summaries should be empty."""
        mock_repository.fetch_sessions.return_value = {1001: sample_sessions[1001]}
        mock_repository.fetch_attendees_with_dates.return_value = campers_of(
            [
                Standing("2026-01-05", 1001, 2026, enrolled=20),
            ]
        )

        result = await service.get_velocity(year=2026)

        assert result.prior_year_session_summaries == []


# ============================================================================
# Phase 3: Cancellation Velocity Curve Tests
# ============================================================================


class TestCancellationVelocityCurves:
    """Test cancellation velocity curves via metric='cancellation' parameter."""

    @pytest.mark.asyncio
    async def test_cancellation_metric_counts_the_campers_who_cancelled(
        self, service, mock_repository, sample_sessions
    ):
        """Every camper whose record ends cancelled is on the line."""
        mock_repository.fetch_sessions.return_value = {1001: sample_sessions[1001]}
        # Both cancelled and stayed cancelled (a person who ends enrolled on the session is no cancellation, #3550)
        mock_repository.fetch_attendees_with_dates.return_value = [
            create_mock_attendee_with_date(101, 1001, "2026-01-12", effective_date="2026-01-03", status="cancelled"),
            create_mock_attendee_with_date(102, 1001, "2026-01-20", effective_date="2026-01-04", status="cancelled"),
        ]

        result = await service.get_velocity(year=2026, metric="cancellation")

        assert result.combined is not None
        assert len(result.combined.weekly) > 0
        # Final point should show 2 cancellations
        last_point = result.combined.weekly[-1]
        assert last_point.enrolled == 2

    @pytest.mark.asyncio
    async def test_cancellation_velocity_includes_session_swap_count(self, service, mock_repository, sample_sessions):
        """When metric='cancellation', response should include session_swap_count.

        Tests that:
        - cancelled + enrolled same day = session swap
        - withdrawn (not just cancelled) is counted for swaps
        - session_cm_id scoping filters swap count to viewed session
        """
        mock_repository.fetch_sessions.return_value = {1001: sample_sessions[1001], 1002: sample_sessions[1002]}
        mock_repository.fetch_attendees_with_dates.return_value = campers_of(
            [
                Standing("2026-01-05", 1001, 2026, enrolled=50, cancelled=3),
                Standing("2026-01-12", 1001, 2026, enrolled=55, cancelled=6),
            ]
        )
        # Person 101 cancelled from Session 1 and enrolled in Session 2 same day → session swap
        # Person 102 withdrawn from Session 1, enrolled in Session 2 → also swap
        # Person 103 cancelled from Session 1, no other enrollment → true departure
        mock_repository.fetch_attendees_with_dates.return_value = [
            create_mock_attendee_with_date(101, 1001, "2026-01-10", status="cancelled"),
            create_mock_attendee_with_date(101, 1002, "2026-01-10", status="enrolled"),
            create_mock_attendee_with_date(102, 1001, "2026-01-10", status="withdrawn"),
            create_mock_attendee_with_date(102, 1002, "2026-01-10", status="enrolled"),
            create_mock_attendee_with_date(103, 1001, "2026-01-11", status="cancelled"),
        ]

        result = await service.get_velocity(year=2026, metric="cancellation")

        assert result.session_swap_count == 2

    @pytest.mark.asyncio
    async def test_cancellation_velocity_swap_scoped_to_session(self, service, mock_repository, sample_sessions):
        """When session_cm_id is set, swap count only includes swaps from that session."""
        mock_repository.fetch_sessions.return_value = {1001: sample_sessions[1001], 1002: sample_sessions[1002]}
        mock_repository.fetch_attendees_with_dates.return_value = campers_of(
            [
                Standing("2026-01-05", 1001, 2026, enrolled=50, cancelled=3),
            ]
        )
        # Person 101 swapped from Session 1 → Session 2
        # Person 102 swapped from Session 2 → Session 1
        mock_repository.fetch_attendees_with_dates.return_value = [
            create_mock_attendee_with_date(101, 1001, "2026-01-10", status="cancelled"),
            create_mock_attendee_with_date(101, 1002, "2026-01-10", status="enrolled"),
            create_mock_attendee_with_date(102, 1002, "2026-01-10", status="cancelled"),
            create_mock_attendee_with_date(102, 1001, "2026-01-10", status="enrolled"),
        ]

        # Scoped to Session 1 — only person 101 has a cancellation in Session 1
        wire_session_lineages(mock_repository, {2026: mock_repository.fetch_sessions.return_value})
        result = await service.get_velocity(year=2026, metric="cancellation", picked=Picked(1001))

        assert result.session_swap_count == 1

    @pytest.mark.asyncio
    async def test_cancellation_velocity_swap_scope_includes_ag_cabins(self, service, mock_repository):
        """A picked session's swap count folds in cancellations from its AG cabins (#3208)."""
        mock_repository.fetch_sessions.return_value = {
            1001: _sess(1001, "Session 1", 2026),
            1002: _sess(1002, "Session 2", 2026),
            1101: _sess(1101, "Session 1 AG", 2026, session_type="ag", parent_id=1001),
        }
        mock_repository.fetch_attendees_with_dates.return_value = campers_of(
            [
                Standing("2026-01-05", 1001, 2026, enrolled=50, cancelled=3),
            ]
        )
        # Person 101 cancelled from the AG cabin and enrolled in Session 2: a swap out of Session 1.
        # Person 102 cancelled from Session 1 itself and enrolled in Session 2.
        mock_repository.fetch_attendees_with_dates.return_value = [
            create_mock_attendee_with_date(101, 1101, "2026-01-10", status="cancelled"),
            create_mock_attendee_with_date(101, 1002, "2026-01-10", status="enrolled"),
            create_mock_attendee_with_date(102, 1001, "2026-01-10", status="cancelled"),
            create_mock_attendee_with_date(102, 1002, "2026-01-10", status="enrolled"),
        ]

        wire_session_lineages(mock_repository, {2026: mock_repository.fetch_sessions.return_value})
        result = await service.get_velocity(year=2026, metric="cancellation", picked=Picked(1001))

        assert result.session_swap_count == 2

    @pytest.mark.asyncio
    async def test_default_metric_is_enrollment(self, service, mock_repository, sample_sessions):
        """Without metric parameter, should return enrollment curves (existing behavior)."""
        mock_repository.fetch_sessions.return_value = {1001: sample_sessions[1001]}
        mock_repository.fetch_attendees_with_dates.return_value = campers_of(
            [
                Standing("2026-01-05", 1001, 2026, enrolled=20, cancelled=2),
            ]
        )

        result = await service.get_velocity(year=2026)

        # Default: enrollment curves, not cancellation
        assert result.combined.weekly[-1].enrolled == 20


# ============================================================================
# Phase 4: Historical Cancellation Metrics Tests
# ============================================================================


class TestHistoricalCancellationMetrics:
    """Test cancellation counts in historical trends response."""

    @pytest.mark.asyncio
    async def test_year_metrics_include_cancellation_fields(self):
        """YearMetrics should include total_cancelled and cancellation_rate."""
        from api.schemas.metrics import NewVsReturning, YearMetrics

        ym = YearMetrics(
            year=2026,
            total_enrolled=100,
            by_gender=[],
            new_vs_returning=NewVsReturning(
                new_count=30,
                returning_count=70,
                new_percentage=30.0,
                returning_percentage=70.0,
            ),
            total_cancelled=15,
            cancellation_rate=13.04,
        )
        assert ym.total_cancelled == 15
        assert ym.cancellation_rate == 13.04

    @pytest.mark.asyncio
    async def test_year_metrics_defaults_to_zero_cancelled(self):
        """YearMetrics total_cancelled should default to 0."""
        from api.schemas.metrics import NewVsReturning, YearMetrics

        ym = YearMetrics(
            year=2026,
            total_enrolled=100,
            by_gender=[],
            new_vs_returning=NewVsReturning(
                new_count=30,
                returning_count=70,
                new_percentage=30.0,
                returning_percentage=70.0,
            ),
        )
        assert ym.total_cancelled == 0
        assert ym.cancellation_rate == 0.0

    @pytest.mark.asyncio
    async def test_historical_service_includes_cancellations(self):
        """HistoricalService should populate cancellation fields per year."""
        from api.services.historical_service import HistoricalService

        mock_repo = AsyncMock()

        # Mock attendees+persons for 2 years
        mock_session = Mock(cm_id=5001, name="Session 1", session_type="main")

        def make_attendee(pid: int) -> Mock:
            a = Mock()
            a.person_id = pid
            a.expand = {"session": mock_session}
            return a

        def make_person(pid: int, gender: str, years: int) -> Mock:
            p = Mock()
            p.cm_id = pid
            p.gender = gender
            p.years_at_camp = years
            return p

        attendees_2025 = [make_attendee(1), make_attendee(2)]
        attendees_2026 = [make_attendee(3), make_attendee(4), make_attendee(5)]
        persons_2025 = {1: make_person(1, "M", 1), 2: make_person(2, "F", 2)}
        persons_2026 = {3: make_person(3, "M", 2), 4: make_person(4, "F", 1), 5: make_person(5, "M", 3)}
        sessions_both = {5001: mock_session}

        async def mock_fetch_attendees(year, **kwargs):
            return attendees_2025 if year == 2025 else attendees_2026

        async def mock_fetch_persons(year, **kwargs):
            return persons_2025 if year == 2025 else persons_2026

        mock_repo.fetch_attendees.side_effect = mock_fetch_attendees
        mock_repo.fetch_persons.side_effect = mock_fetch_persons
        mock_repo.fetch_sessions = AsyncMock(return_value=sessions_both)

        svc = HistoricalService(mock_repo)
        result = await svc.calculate_historical_trends(years=[2025, 2026])

        assert len(result.years) == 2
        # Each year should have cancellation data
        for ym in result.years:
            assert hasattr(ym, "total_cancelled")
            assert hasattr(ym, "cancellation_rate")


# ============================================================================
# Phase 5: Cancellation Velocity Parity Tests
# ============================================================================


class TestCancelledAtCurrentWeek:
    """Test cancelled_at_current_week population in prior year cancelled summary."""

    @staticmethod
    def _enrollment_metric_repo(mock_repository: AsyncMock, enrolled_on: str) -> None:
        """2026 has 50 campers in by a day; 2025 had three leave during the season."""
        sessions_2026 = {1001: create_mock_session(1001, "Session 1", year=2026)}
        sessions_2025 = {901: create_mock_session(901, "Session 1", year=2025)}

        async def mock_fetch_sessions(year, **kwargs):
            return sessions_2026 if year == 2026 else sessions_2025

        async def mock_fetch_attendees(year, **kwargs):
            if year == 2026:
                return campers_of([Standing(enrolled_on, 1001, 2026, enrolled=50)])
            # 2025 season starts 2024-11-01 (fixture). Cancellations in Wk 3, Wk 8 and Wk 18.
            return [
                create_mock_attendee_with_date(201, 901, "2024-11-05", year=2025),
                create_mock_attendee_with_date(
                    202, 901, "2024-11-20", year=2025, status="cancelled", effective_date="2024-11-02"
                ),
                create_mock_attendee_with_date(
                    203, 901, "2024-12-20", year=2025, status="cancelled", effective_date="2024-11-03"
                ),
                create_mock_attendee_with_date(
                    204, 901, "2025-03-01", year=2025, status="withdrawn", effective_date="2024-11-04"
                ),
            ]

        mock_repository.fetch_sessions.side_effect = mock_fetch_sessions
        mock_repository.fetch_attendees_with_dates.side_effect = mock_fetch_attendees

    @pytest.mark.asyncio
    async def test_cancelled_at_current_week_populated_for_enrollment_metric(self, service, mock_repository):
        """V4: the Enrollment Velocity card "{prior} Cancelled at Wk N" was always "-"
        because the value was only filled for metric='cancellation'. It must come
        from the prior year's own curve at the current week."""
        from datetime import date

        # 2026-01-05 is day 65 from 2025-11-01, i.e. Wk 10.
        self._enrollment_metric_repo(mock_repository, "2025-11-03")

        result = await service.get_velocity(year=2026, compare_years=[2025], today=date(2026, 1, 6))

        assert result.combined.weekly[-1].week_number == 10
        prior_summary = result.prior_year_cancelled_to_date[0]
        assert prior_summary.cancelled_at_current_week == 2  # Wk 3 and Wk 8 cancellations
        assert prior_summary.cancelled_final == 3

    @pytest.mark.asyncio
    async def test_cancelled_at_current_week_reconciles_with_final_at_last_week(self, service, mock_repository):
        """At (or past) the prior year's last week, "Cancelled at Wk N" equals the prior final."""
        from datetime import date

        self._enrollment_metric_repo(mock_repository, "2025-11-03")

        result = await service.get_velocity(year=2026, compare_years=[2025], today=date(2026, 8, 11))

        prior_summary = result.prior_year_cancelled_to_date[0]
        assert prior_summary.cancelled_final == 3
        assert prior_summary.cancelled_at_current_week == prior_summary.cancelled_final


class TestCancellationGenderSplit:
    """Test gender-split curves for cancellation metric."""

    @pytest.mark.asyncio
    async def test_cancellation_gender_curves(self, service, mock_repository, sample_sessions):
        """When metric='cancellation' and split_by_gender=True,
        by_gender should have M/F curves with correct cumulative counts."""
        mock_repository.fetch_sessions.return_value = {1001: sample_sessions[1001]}

        mock_repository.fetch_attendees_with_dates.return_value = [
            create_mock_cancelled(101, 1001, "2026-01-12", gender="M"),
            create_mock_cancelled(102, 1001, "2026-01-12", gender="F"),
            create_mock_cancelled(103, 1001, "2026-01-19", gender="M"),
            create_mock_cancelled(104, 1001, "2026-01-19", gender="M"),
            create_mock_cancelled(105, 1001, "2026-01-19", gender="F"),
        ]

        result = await service.get_velocity(year=2026, metric="cancellation", split_by_gender=True)

        assert len(result.by_gender) == 2
        m_curve = next(c for c in result.by_gender if c.gender == "M")
        f_curve = next(c for c in result.by_gender if c.gender == "F")

        # M: week1=1, week2=3 (cumulative)
        assert m_curve.weekly[-1].enrolled == 3
        # F: week1=1, week2=2 (cumulative)
        assert f_curve.weekly[-1].enrolled == 2

    @pytest.mark.asyncio
    async def test_cancellation_gender_breakdown_populated(self, service, mock_repository, sample_sessions):
        """session_gender_breakdown should be populated for cancellation metric
        when split_by_gender=True."""
        mock_repository.fetch_sessions.return_value = sample_sessions

        mock_repository.fetch_attendees_with_dates.return_value = [
            create_mock_cancelled(101, 1001, "2026-01-12", gender="M"),
            create_mock_cancelled(102, 1001, "2026-01-12", gender="F"),
            create_mock_cancelled(103, 1002, "2026-01-12", gender="M"),
            create_mock_cancelled(104, 1002, "2026-01-12", gender="M"),
        ]

        result = await service.get_velocity(year=2026, metric="cancellation", split_by_gender=True)

        assert len(result.session_gender_breakdown) == 2
        breakdown_map = {b.session_cm_id: b for b in result.session_gender_breakdown}
        assert breakdown_map[1001].boys_enrolled == 1  # boys_enrolled repurposed for M cancelled
        assert breakdown_map[1001].girls_enrolled == 1
        assert breakdown_map[1002].boys_enrolled == 2
        assert breakdown_map[1002].girls_enrolled == 0

    @pytest.mark.asyncio
    async def test_cancellation_gender_with_prior_year(self, service, mock_repository):
        """prior_year_by_gender should be populated for cancellation metric."""
        sessions_2026 = {1001: create_mock_session(1001, "Session 1", year=2026)}
        sessions_2025 = {901: create_mock_session(901, "Session 1", year=2025)}

        async def mock_fetch_sessions(year, **kwargs):
            return sessions_2026 if year == 2026 else sessions_2025

        mock_repository.fetch_sessions.side_effect = mock_fetch_sessions

        async def mock_fetch_attendees(year, **kwargs):
            if year == 2026:
                return [
                    create_mock_cancelled(101, 1001, "2026-01-12", gender="M"),
                    create_mock_cancelled(102, 1001, "2026-01-12", gender="F"),
                ]
            return [
                create_mock_cancelled(201, 901, "2025-01-13", gender="M", year=2025),
                create_mock_cancelled(202, 901, "2025-01-13", gender="F", year=2025),
                create_mock_cancelled(203, 901, "2025-01-20", gender="F", year=2025),
            ]

        mock_repository.fetch_attendees_with_dates.side_effect = mock_fetch_attendees

        result = await service.get_velocity(
            year=2026, compare_years=[2025], metric="cancellation", split_by_gender=True
        )

        assert len(result.prior_year_by_gender) >= 2
        prior_m = [c for c in result.prior_year_by_gender if c.gender == "M"]
        prior_f = [c for c in result.prior_year_by_gender if c.gender == "F"]
        assert len(prior_m) == 1
        assert len(prior_f) == 1
        assert prior_m[0].weekly[-1].enrolled == 1  # 1 male cancelled in 2025
        assert prior_f[0].weekly[-1].enrolled == 2  # 2 female cancelled in 2025


# ============================================================================
# Step 1: Schema New Fields Tests
# ============================================================================


class TestSchemaNewFields:
    """Test that new schema fields exist with correct defaults."""

    def test_weekly_data_point_has_gross_enrolled(self):
        """WeeklyDataPoint should accept gross_enrolled with default 0."""

        point = WeeklyDataPoint(
            week_start="2026-01-05",
            week_end="2026-01-11",
            week_label="Wk 1 (Jan 5–11)",
            week_number=1,
            enrolled=10,
            delta=10,
            gross_enrolled=0,
            weekly_new=0,
            weekly_cancelled=0,
            is_partial=False,
            days_in_week=7,
        )
        assert point.gross_enrolled == 0

    def test_weekly_data_point_has_weekly_new(self):
        """WeeklyDataPoint should accept weekly_new with default 0."""

        point = WeeklyDataPoint(
            week_start="2026-01-05",
            week_end="2026-01-11",
            week_label="Wk 1 (Jan 5–11)",
            week_number=1,
            enrolled=10,
            delta=10,
            gross_enrolled=0,
            weekly_new=0,
            weekly_cancelled=0,
            is_partial=False,
            days_in_week=7,
        )
        assert point.weekly_new == 0

    def test_weekly_data_point_has_weekly_cancelled(self):
        """WeeklyDataPoint should accept weekly_cancelled with default 0."""

        point = WeeklyDataPoint(
            week_start="2026-01-05",
            week_end="2026-01-11",
            week_label="Wk 1 (Jan 5–11)",
            week_number=1,
            enrolled=10,
            delta=10,
            gross_enrolled=0,
            weekly_new=0,
            weekly_cancelled=0,
            is_partial=False,
            days_in_week=7,
        )
        assert point.weekly_cancelled == 0

    def test_weekly_data_point_explicit_new_fields(self):
        """WeeklyDataPoint should accept explicit values for new fields."""

        point = WeeklyDataPoint(
            week_start="2026-01-05",
            week_end="2026-01-11",
            week_label="Wk 1 (Jan 5–11)",
            week_number=1,
            enrolled=45,
            delta=10,
            gross_enrolled=50,
            weekly_new=8,
            weekly_cancelled=3,
            is_partial=False,
            days_in_week=7,
        )
        assert point.gross_enrolled == 50
        assert point.weekly_new == 8
        assert point.weekly_cancelled == 3

    def test_velocity_response_has_warnings(self):
        """VelocityResponse should have warnings field defaulting to empty list."""

        response = VelocityResponse(
            year=2026,
            season_start="2025-12-03",
            combined=VelocityCurve(year=2026, session_cm_id=None, gender=None, weekly=[]),
            by_session=[],
            prior_years=[],
            phase_markers=[],
            cancelled_to_date=None,
            session_swap_count=0,
        )
        assert response.warnings == []

    def test_velocity_response_with_warnings(self):
        """VelocityResponse should accept explicit warnings."""

        response = VelocityResponse(
            year=2026,
            season_start="2025-12-03",
            combined=VelocityCurve(year=2026, session_cm_id=None, gender=None, weekly=[]),
            by_session=[],
            prior_years=[],
            phase_markers=[],
            cancelled_to_date=None,
            session_swap_count=0,
            warnings=["Year 2026 has no registration date configured (needs priority_reg_date or early_reg_date)"],
        )
        assert len(response.warnings) == 1
        assert "no registration date configured" in response.warnings[0]


# ============================================================================
# Step 2: No Fallback Start Date Tests
# ============================================================================


class TestNoFallbackStartDate:
    """Test behavior when priority_reg_date is missing (no Nov 1 fallback)."""

    @pytest.mark.asyncio
    async def test_no_priority_reg_returns_empty_curves_with_warning(self, service, mock_repository):
        """get_velocity with no priority_reg_date should return empty curves + warning."""
        sessions = {1001: create_mock_session(1001, "Session 1", year=2026)}
        mock_repository.fetch_sessions.return_value = sessions
        mock_repository.fetch_attendees_with_dates.return_value = campers_of(
            [
                Standing("2026-01-05", 1001, 2026, enrolled=20),
            ]
        )
        # Override fixture default: no priority_reg_date
        mock_repository.fetch_registration_dates = AsyncMock(return_value={})

        result = await service.get_velocity(year=2026)

        assert result.combined.weekly == []
        assert result.by_session == []
        assert len(result.warnings) == 1
        assert "Year 2026 has no registration date configured" in result.warnings[0]

    @pytest.mark.asyncio
    async def test_prior_year_missing_priority_reg_skipped_with_warning(self, service, mock_repository):
        """Prior year without priority_reg_date should be skipped with a warning."""
        sessions_2026 = {1001: create_mock_session(1001, "Session 1", year=2026)}
        sessions_2025 = {901: create_mock_session(901, "Session 1", year=2025)}

        async def mock_fetch_sessions(year, **kwargs):
            return sessions_2026 if year == 2026 else sessions_2025

        mock_repository.fetch_sessions.side_effect = mock_fetch_sessions

        async def mock_fetch_reg_dates(year, *, strict=False):
            if year == 2026:
                return {"priority_reg_date": "2025-11-01"}
            return {}  # 2025 has no priority_reg_date

        mock_repository.fetch_registration_dates.side_effect = mock_fetch_reg_dates

        async def standings_in(year, **kwargs):
            if year == 2026:
                return [Standing("2025-11-03", 1001, 2026, enrolled=20)]
            return [Standing("2025-01-06", 901, 2025, enrolled=15)]

        mock_repository.fetch_attendees_with_dates.side_effect = campers_by_year(standings_in)

        result = await service.get_velocity(year=2026, compare_years=[2025])

        # Current year should have data
        assert len(result.combined.weekly) > 0
        # Prior year should be skipped (no line)
        assert len(result.prior_years) == 0
        # Warning about missing prior year config
        assert any("2025" in w and "no registration date configured" in w for w in result.warnings)


# ============================================================================
# Pre-2021 Early Registration Fallback Tests
# ============================================================================


class TestEarlyRegFallback:
    """Test that years with only early_reg_date (no priority_reg_date) produce valid velocity data."""

    @pytest.mark.asyncio
    async def test_primary_year_early_fallback_produces_data(self, service, mock_repository):
        """A pre-2021 year with only early_reg_date should produce velocity curves."""
        sessions = {1001: create_mock_session(1001, "Session 1", year=2020)}
        mock_repository.fetch_sessions.return_value = sessions
        mock_repository.fetch_attendees_with_dates.return_value = campers_of(
            [
                Standing("2020-01-06", 1001, 2020, enrolled=50),
                Standing("2020-01-13", 1001, 2020, enrolled=75),
            ]
        )
        mock_repository.fetch_registration_dates = AsyncMock(
            return_value={"early_reg_date": "2019-12-01", "open_reg_date": "2020-01-15"}
        )

        result = await service.get_velocity(year=2020)

        # Should have data, not empty
        assert len(result.combined.weekly) > 0
        # Season start should be the early_reg_date
        assert result.season_start == "2019-12-01"
        # No warnings about missing dates
        assert not any("no registration date" in w for w in result.warnings)

    @pytest.mark.asyncio
    async def test_prior_year_early_fallback(self, service, mock_repository):
        """Prior year with only early_reg_date should produce a prior year curve, not be skipped."""
        sessions_2026 = {1001: create_mock_session(1001, "Session 1", year=2026)}
        sessions_2020 = {901: create_mock_session(901, "Session 1", year=2020)}

        async def mock_fetch_sessions(year, **kwargs):
            return sessions_2026 if year == 2026 else sessions_2020

        mock_repository.fetch_sessions.side_effect = mock_fetch_sessions

        async def mock_fetch_reg_dates(year, *, strict=False):
            if year == 2026:
                return {"priority_reg_date": "2025-11-01"}
            return {"early_reg_date": "2019-12-01"}  # Pre-2021: only early

        mock_repository.fetch_registration_dates.side_effect = mock_fetch_reg_dates

        async def standings_in(year, **kwargs):
            if year == 2026:
                return [Standing("2025-11-03", 1001, 2026, enrolled=20)]
            return [Standing("2019-12-05", 901, 2020, enrolled=15)]

        mock_repository.fetch_attendees_with_dates.side_effect = campers_by_year(standings_in)

        result = await service.get_velocity(year=2026, compare_years=[2020])

        # Prior year should have a curve (not skipped)
        assert len(result.prior_years) == 1
        assert result.prior_years[0].year == 2020
        # No warnings about missing dates for 2020
        assert not any("2020" in w and "no registration date" in w for w in result.warnings)

    @pytest.mark.asyncio
    async def test_prior_year_season_starts_in_response(self, service, mock_repository):
        """Response should include prior_year_season_starts dict for tooltip date computation."""
        sessions_2026 = {1001: create_mock_session(1001, "Session 1", year=2026)}
        sessions_2024 = {901: create_mock_session(901, "Session 1", year=2024)}

        async def mock_fetch_sessions(year, **kwargs):
            return sessions_2026 if year == 2026 else sessions_2024

        mock_repository.fetch_sessions.side_effect = mock_fetch_sessions

        async def mock_fetch_reg_dates(year, *, strict=False):
            if year == 2026:
                return {"priority_reg_date": "2025-11-01"}
            return {"priority_reg_date": "2023-11-15"}

        mock_repository.fetch_registration_dates.side_effect = mock_fetch_reg_dates

        async def standings_in(year, **kwargs):
            if year == 2026:
                return [Standing("2025-11-03", 1001, 2026, enrolled=20)]
            return [Standing("2023-11-20", 901, 2024, enrolled=15)]

        mock_repository.fetch_attendees_with_dates.side_effect = campers_by_year(standings_in)

        result = await service.get_velocity(year=2026, compare_years=[2024])

        assert 2024 in result.prior_year_season_starts
        assert result.prior_year_season_starts[2024] == "2023-11-15"

    @pytest.mark.asyncio
    async def test_prior_year_season_starts_with_early_fallback(self, service, mock_repository):
        """prior_year_season_starts should work with early_reg_date fallback too."""
        sessions_2026 = {1001: create_mock_session(1001, "Session 1", year=2026)}
        sessions_2020 = {901: create_mock_session(901, "Session 1", year=2020)}

        async def mock_fetch_sessions(year, **kwargs):
            return sessions_2026 if year == 2026 else sessions_2020

        mock_repository.fetch_sessions.side_effect = mock_fetch_sessions

        async def mock_fetch_reg_dates(year, *, strict=False):
            if year == 2026:
                return {"priority_reg_date": "2025-11-01"}
            return {"early_reg_date": "2019-12-01"}

        mock_repository.fetch_registration_dates.side_effect = mock_fetch_reg_dates

        async def standings_in(year, **kwargs):
            if year == 2026:
                return [Standing("2025-11-03", 1001, 2026, enrolled=20)]
            return [Standing("2019-12-05", 901, 2020, enrolled=15)]

        mock_repository.fetch_attendees_with_dates.side_effect = campers_by_year(standings_in)

        result = await service.get_velocity(year=2026, compare_years=[2020])

        assert 2020 in result.prior_year_season_starts
        assert result.prior_year_season_starts[2020] == "2019-12-01"

    @pytest.mark.asyncio
    async def test_each_compared_season_sends_its_own_openings(self, service, mock_repository):
        """The seasons are lined up on the first day of registration, so a day can be open to all in one and not in the other."""

        async def fetch_sessions(year, *_args, **_kwargs):
            return {year: create_mock_session(year, "Session 1", year=year)}

        async def reg_dates(year, *, strict=False):
            return {
                2026: {"priority_reg_date": "2025-11-01", "open_reg_date": "2025-11-15"},
                2025: {
                    "priority_reg_date": "2024-11-06",
                    "early_reg_date": "2024-11-13",
                    "open_reg_date": "2024-11-27",
                },
                2024: {"priority_reg_date": "2023-11-15"},
            }.get(year, {})

        async def standings_in(year, **kwargs):
            opened = {2026: "2025-11-03", 2025: "2024-11-08", 2024: "2023-11-20"}[year]
            return [Standing(opened, year, year, enrolled=4)]

        mock_repository.fetch_sessions.side_effect = fetch_sessions
        mock_repository.fetch_registration_dates.side_effect = reg_dates
        mock_repository.fetch_attendees_with_dates.side_effect = campers_by_year(standings_in)

        # 2023 has no dates, so it has no line and no openings either
        result = await service.get_velocity(year=2026, compare_years=[2025, 2024, 2023])

        openings = {
            year: [(m.phase, m.date, m.week_number) for m in markers]
            for year, markers in result.prior_year_phase_markers.items()
        }
        assert openings == {
            2025: [("priority", "2024-11-06", 1), ("early", "2024-11-13", 2), ("open", "2024-11-27", 4)],
            2024: [("priority", "2023-11-15", 1)],
        }
        assert [(m.phase, m.date) for m in result.phase_markers] == [
            ("priority", "2025-11-01"),
            ("open", "2025-11-15"),
        ]


# ============================================================================
# Applications, enrolled and cancelled, week by week
# ============================================================================


class TestGrossNetDelta:
    """gross_enrolled, weekly_new, weekly_enrolled, weekly_cancelled."""

    @pytest.mark.asyncio
    async def test_applied_and_enrolled(self, service, mock_repository, sample_sessions):
        """A cancelled camper stays an applicant, and comes off enrolled on the day they cancelled."""
        mock_repository.fetch_sessions.return_value = {1001: sample_sessions[1001]}
        # 7 still-enrolled in week 1, 5 still-enrolled in week 2
        # Plus 3 cancelled (registered week 1, cancelled week 1) and 1 cancelled (registered week 2, cancelled week 2)
        mock_repository.fetch_attendees_with_dates.return_value = [
            *[
                create_mock_attendee_with_date(100 + i, 1001, "2026-01-03", effective_date="2026-01-03")
                for i in range(7)
            ],
            # 3 cancelled: enrolled in week 1, cancelled in week 1
            *[
                create_mock_attendee_with_date(
                    110 + i, 1001, "2026-01-04", effective_date="2026-01-03", status="cancelled"
                )
                for i in range(3)
            ],
            *[
                create_mock_attendee_with_date(200 + i, 1001, "2026-01-10", effective_date="2026-01-10")
                for i in range(4)
            ],
            # 1 cancelled: enrolled in week 2, cancelled in week 2
            create_mock_attendee_with_date(210, 1001, "2026-01-12", effective_date="2026-01-10", status="cancelled"),
        ]

        result = await service.get_velocity(year=2026)

        points = result.combined.weekly
        # Daily-first pipeline produces weekly points for every week from season_start
        # through end_date. Find the weeks with actual activity by week_number.
        # Season start is Nov 1, 2025. Jan 3 = day 63 = week 10, Jan 10 = day 70 = week 11.
        assert len(points) >= 2
        week_by_num = {p.week_number: p for p in points}
        w10 = week_by_num[10]
        w11 = week_by_num[11]
        # Week 10: applied=10 (7 enrolled + 3 cancelled), cancelled=3, enrolled=7
        assert w10.gross_enrolled == 10
        assert w10.enrolled == 7
        assert w10.weekly_new == 10
        assert w10.weekly_cancelled == 3
        # Week 11: applied=15 (10 + 4 enrolled + 1 cancelled), cancelled=4, enrolled=11
        assert w11.gross_enrolled == 15
        assert w11.enrolled == 11
        assert w11.weekly_new == 5
        assert w11.weekly_cancelled == 1


# ============================================================================
# Partial Week Indicator Tests
# ============================================================================


class TestPartialWeekInfo:
    """Tests for the _partial_week_info helper that detects incomplete week buckets."""

    def test_mid_week_is_partial(self):
        """A week_start that contains today should be marked partial."""
        from datetime import date

        # week_start is Monday Jan 5 2026, today is Thursday Jan 8 2026 (day 4 of 7)
        is_partial, days = _partial_week_info("2026-01-05", today=date(2026, 1, 8))
        assert is_partial is True
        assert days == 4  # Mon=1, Tue=2, Wed=3, Thu=4

    def test_first_day_of_week_is_partial(self):
        """Today being the first day of the week means only 1 day of data."""
        from datetime import date

        is_partial, days = _partial_week_info("2026-01-05", today=date(2026, 1, 5))
        assert is_partial is True
        assert days == 1

    def test_last_day_of_week_is_partial(self):
        """Today being the last day (day 7) still means partial — the day isn't over."""
        from datetime import date

        # week_start is Jan 5, day 7 is Jan 11
        is_partial, days = _partial_week_info("2026-01-05", today=date(2026, 1, 11))
        assert is_partial is True
        assert days == 7

    def test_completed_week_not_partial(self):
        """A week that ended before today is not partial."""
        from datetime import date

        # week_start is Jan 5, week ends Jan 12. Today is Jan 12 (next week).
        is_partial, days = _partial_week_info("2026-01-05", today=date(2026, 1, 12))
        assert is_partial is False
        assert days == 7

    def test_future_week_not_partial(self):
        """A week starting after today is not partial (shouldn't happen, but safe)."""
        from datetime import date

        is_partial, days = _partial_week_info("2026-01-12", today=date(2026, 1, 5))
        assert is_partial is False
        assert days == 7

    def test_prior_year_never_partial(self):
        """Prior year data should never be marked partial, even if dates match."""
        from datetime import date

        # 2025 data with today in 2026 — should not be partial
        is_partial, days = _partial_week_info("2025-01-06", today=date(2026, 1, 8))
        assert is_partial is False
        assert days == 7

    def test_same_year_different_week_not_partial(self):
        """A completed week in the current year should not be partial."""
        from datetime import date

        # week_start is Jan 5 2026, today is Jan 20 2026 (well past that week)
        is_partial, days = _partial_week_info("2026-01-05", today=date(2026, 1, 20))
        assert is_partial is False
        assert days == 7


class TestPartialWeekInReconstruction:
    """Verify that reconstruction-based curves mark the last week as partial."""

    @pytest.fixture
    def service(self):
        repo = AsyncMock()
        repo.fetch_registration_dates = AsyncMock(
            return_value={
                "priority_reg_date": "2026-01-05",
            }
        )
        repo.fetch_sessions = AsyncMock(
            return_value={
                1001: create_mock_session(1001, "Session 1", year=2026, start_date="2026-06-15"),
            }
        )
        repo.fetch_attendees_with_dates = AsyncMock(return_value=[])
        return VelocityService(repo)


class TestPartialWeekSchemaDefaults:
    """Verify WeeklyDataPoint schema defaults for partial week fields."""

    def test_default_values(self):
        """New fields should default to non-partial."""
        point = WeeklyDataPoint(
            week_start="2026-01-05",
            week_end="2026-01-11",
            week_label="Wk 1 (Jan 5–11)",
            week_number=1,
            enrolled=100,
            delta=100,
            gross_enrolled=0,
            weekly_new=0,
            weekly_cancelled=0,
            is_partial=False,
            days_in_week=7,
        )
        assert point.is_partial is False
        assert point.days_in_week == 7

    def test_explicit_partial(self):
        """Fields can be explicitly set."""
        point = WeeklyDataPoint(
            week_start="2026-01-05",
            week_end="2026-01-11",
            week_label="Wk 1 (Jan 5–11)",
            week_number=1,
            enrolled=100,
            delta=100,
            gross_enrolled=0,
            weekly_new=0,
            weekly_cancelled=0,
            is_partial=True,
            days_in_week=4,
        )
        assert point.is_partial is True
        assert point.days_in_week == 4


# ============================================================================
# SeasonContext dataclass
# ============================================================================


class TestSeasonContext:
    """Test SeasonContext dataclass."""

    def test_season_context_is_frozen(self):
        from datetime import date, datetime

        ctx = SeasonContext(
            year=2026,
            season_start=datetime(2025, 11, 1),
            season_end=datetime(2026, 8, 31),
            today=date(2026, 3, 13),
        )
        assert ctx.year == 2026
        assert ctx.season_start == datetime(2025, 11, 1)
        with pytest.raises(AttributeError):
            ctx.year = 2027  # type: ignore[misc]


# ============================================================================
# Week-label consolidation regression guard
# ============================================================================


class TestWeekLabelConsolidation:
    """Guard against week-label format divergence after consolidation."""

    def test_rollup_uses_week_label_format(self):
        from datetime import date

        from api.schemas.velocity import DailyDataPoint

        season_start = date(2025, 11, 3)
        daily = [
            DailyDataPoint(
                date="2025-11-03",
                day_offset=0,
                gross_enrolled=10,
                enrolled=10,
                cancelled=0,
                daily_new=10,
                daily_cancelled=0,
            ),
        ]
        result = rollup_daily_to_weekly(daily, season_start)
        assert len(result) == 1
        expected_label = _week_label(date(2025, 11, 3), season_start)
        assert result[0].week_label == expected_label


# ============================================================================
# Week 0: applications from before registration opened
# ============================================================================


class TestRollupDailyWeek0:
    """Verify rollup_daily_to_weekly handles negative day_offset (Week 0)."""

    def test_negative_day_offsets_bucket_to_week_0(self):
        """Daily points with day_offset -7 to -1 should roll up to week_number 0."""
        from datetime import date as d
        from datetime import timedelta

        from api.schemas.velocity import DailyDataPoint

        season_start = d(2025, 11, 12)
        daily = []
        # Week 0: day_offset -7 to -1
        for i in range(-7, 0):
            daily.append(
                DailyDataPoint(
                    date=(season_start + timedelta(days=i)).isoformat(),
                    day_offset=i,
                    gross_enrolled=1,
                    enrolled=1,
                    cancelled=0,
                    daily_new=1 if i == -7 else 0,
                    daily_cancelled=0,
                )
            )
        # Week 1: day_offset 0 to 6
        for i in range(7):
            daily.append(
                DailyDataPoint(
                    date=(season_start + timedelta(days=i)).isoformat(),
                    day_offset=i,
                    gross_enrolled=2 + i,
                    enrolled=2 + i,
                    cancelled=0,
                    daily_new=1,
                    daily_cancelled=0,
                )
            )

        weekly = rollup_daily_to_weekly(daily, season_start)
        week_nums = [w.week_number for w in weekly]
        assert 0 in week_nums, f"Expected week 0 in {week_nums}"
        assert 1 in week_nums
        week0 = next(w for w in weekly if w.week_number == 0)
        assert week0.enrolled == 1


# ============================================================================
# Season window edges (C1, B8, C3)
# ============================================================================


class TestSeasonWindowEdges:
    """The season window is [priority_reg_date, priority_reg_date + SEASON_WEEKS weeks).

    C1: the end was treated as inclusive, so a past season grew a one-day "Wk 42".
    B8: a cancellation dated after the window was dropped while its in-window
        enrollment was kept, so a past season's final read one camper high.
    C3: the partial-week check compared calendar years, so a season whose priority
        registration falls in the prior calendar year never showed a partial week.
    """

    @pytest.mark.asyncio
    async def test_past_season_reconstruction_ends_at_week_41(self, service, mock_repository):
        from datetime import date

        mock_repository.fetch_sessions.return_value = {1001: create_mock_session(1001, "Session 1")}
        mock_repository.fetch_attendees_with_dates.return_value = [
            create_mock_attendee_with_date(101, 1001, "2025-11-05"),
        ]

        # 2026 season: 2025-11-01 .. 2026-08-14 inclusive; today is well past it.
        result = await service.get_velocity(year=2026, today=date(2026, 10, 7))

        last = result.combined.weekly[-1]
        assert last.week_number == SEASON_WEEKS
        assert last.days_in_week == 7
        assert result.combined.daily[-1].date == "2026-08-14"

    @pytest.mark.asyncio
    async def test_an_application_on_the_window_end_date_is_excluded(self, service, mock_repository):
        """Whoever was enrolled after it is on the last point, so the season ends on Forecast's final."""
        from datetime import date

        mock_repository.fetch_sessions.return_value = {1001: create_mock_session(1001, "Session 1")}
        mock_repository.fetch_attendees_with_dates.return_value = campers_of(
            [
                Standing("2025-11-03", 1001, 2026, enrolled=10),
                Standing("2026-08-14", 1001, 2026, enrolled=40),  # last day of the window
                Standing("2026-08-15", 1001, 2026, enrolled=41),  # first day after it
            ]
        )

        result = await service.get_velocity(year=2026, today=date(2026, 10, 7))

        assert result.combined.weekly[-1].week_number == SEASON_WEEKS
        assert result.combined.weekly[-1].gross_enrolled == 40
        assert result.combined.weekly[-1].enrolled == 41

    @pytest.mark.asyncio
    async def test_post_window_cancellation_lowers_past_final(self, service, mock_repository):
        """A camper who registered inside the window and cancelled after it is not
        enrolled any more, so the past season's final must not count them."""
        from datetime import date

        mock_repository.fetch_sessions.return_value = {1001: create_mock_session(1001, "Session 1")}
        mock_repository.fetch_attendees_with_dates.return_value = [
            create_mock_attendee_with_date(101, 1001, "2025-11-05"),
            create_mock_attendee_with_date(102, 1001, "2025-11-06"),
            # Registered in the window, cancelled months after it closed.
            create_mock_attendee_with_date(103, 1001, "2026-09-20", status="cancelled", effective_date="2025-11-07"),
        ]

        result = await service.get_velocity(year=2026, today=date(2026, 10, 7))

        assert result.combined.weekly[-1].enrolled == 2  # the two campers still enrolled
        assert result.combined.weekly[-1].gross_enrolled == 3
        assert result.cancelled_to_date == 1

    @pytest.mark.asyncio
    async def test_post_window_cancellation_of_post_window_registration_is_not_counted(self, service, mock_repository):
        """Clipping applies only to a cancellation whose registration was counted."""
        from datetime import date

        mock_repository.fetch_sessions.return_value = {1001: create_mock_session(1001, "Session 1")}
        mock_repository.fetch_attendees_with_dates.return_value = [
            create_mock_attendee_with_date(101, 1001, "2025-11-05"),
            create_mock_attendee_with_date(102, 1001, "2026-09-20", status="cancelled", effective_date="2026-09-01"),
        ]

        result = await service.get_velocity(year=2026, today=date(2026, 10, 7))

        assert result.combined.weekly[-1].enrolled == 1
        assert result.cancelled_to_date == 0

    def test_partial_week_detected_when_season_year_differs_from_calendar_year(self):
        from datetime import date

        # The 2027 season opens 2026-11-03; on 2026-11-05 its first week is 3 days old.
        is_partial, days = _partial_week_info("2026-11-03", today=date(2026, 11, 5))
        assert is_partial is True
        assert days == 3

    @pytest.mark.asyncio
    async def test_current_week_partial_for_season_opening_in_prior_calendar_year(self, service, mock_repository):
        from datetime import date

        mock_repository.fetch_registration_dates.side_effect = None
        mock_repository.fetch_registration_dates.return_value = {"priority_reg_date": "2026-11-03"}
        mock_repository.fetch_sessions.return_value = {1001: create_mock_session(1001, "Session 1", year=2027)}
        mock_repository.fetch_attendees_with_dates.return_value = campers_of(
            [
                Standing("2026-11-03", 1001, 2027, enrolled=40),
                Standing("2026-11-05", 1001, 2027, enrolled=55),
            ]
        )

        result = await service.get_velocity(year=2027, today=date(2026, 11, 5))

        last = result.combined.weekly[-1]
        assert last.week_number == 1
        assert last.is_partial is True
        assert last.days_in_week == 3


# ============================================================================
# One session resolver (#3208): scope, summer window, Family Camp separation
# ============================================================================


class TestVelocityScopeResolver:
    """The current line and the prior line scope through resolve_scope_ids."""

    @pytest.mark.asyncio
    async def test_offseason_teen_sessions_excluded_by_summer_window(self, service, mock_repository):
        """A scit session outside the summer span of the main sessions never enters the
        curves, in the current year or the prior one."""
        from datetime import date

        def year_sessions(year: int) -> dict[int, Any]:
            return {
                1001: _sess(1001, "Session 1", year),
                3001: _sess(3001, "Counselor In-Training", year, session_type="scit"),
                3002: _sess(
                    3002,
                    "Teen Interns",
                    year,
                    session_type="scit",
                    start_date=f"{year - 1}-11-15",
                    end_date=f"{year}-03-01",
                ),
            }

        def year_attendees(year: int) -> list[Any]:
            return [
                create_mock_attendee_with_date(1, 1001, f"{year}-01-03", year=year),
                create_mock_attendee_with_date(2, 3001, f"{year}-01-04", year=year),
                create_mock_attendee_with_date(3, 3002, f"{year}-01-05", year=year),
                create_mock_attendee_with_date(4, 3002, f"{year}-01-06", year=year),
            ]

        _wire_years(
            mock_repository,
            sessions={2026: year_sessions(2026), 2025: year_sessions(2025)},
            attendees={2026: year_attendees(2026), 2025: year_attendees(2025)},
        )

        result = await service.get_velocity(
            year=2026,
            session_types=["main", "scit"],
            compare_years=[2025],
            today=date(2026, 3, 1),
        )

        assert result.combined.weekly[-1].enrolled == 2
        assert sorted(c.session_cm_id for c in result.by_session) == [1001, 3001]
        assert result.prior_years[0].weekly[-1].enrolled == 2
        assert sorted(s.session_cm_id for s in result.prior_year_session_summaries) == [1001, 3001]

    @pytest.mark.asyncio
    async def test_summer_numbers_unchanged_by_family_adult_and_bmitzvah(self, service, mock_repository):
        """Family Camp never folds into summer metrics in either direction (#2435 / #2455):
        family, adult and B*Mitzvah sessions, attendees change nothing."""
        from datetime import date

        def build(extra: bool) -> None:
            sessions = {y: {1001: _sess(1001, "Session 1", y)} for y in (2026, 2025)}
            snaps = {
                2026: [Standing("2026-01-05", 1001, 2026, enrolled=20)],
                2025: [Standing("2025-01-06", 1001, 2025, enrolled=15)],
            }
            atts: dict[int, list[Any]] = {2026: [], 2025: []}
            if extra:
                for y in (2026, 2025):
                    sessions[y][5001] = _sess(5001, "Family Camp 1", y, session_type="family")
                    sessions[y][5002] = _sess(5002, "Women's Weekend", y, session_type="adult")
                    sessions[y][5003] = _sess(5003, "B*Mitzvah Year 1", y, session_type="bmitzvah")
                    snaps[y] += [Standing(f"{y}-01-05", sid, y, enrolled=40) for sid in (5001, 5002, 5003)]
                    atts[y] += [
                        create_mock_attendee_with_date(90 + i, 5001 + i, f"{y}-01-03", year=y) for i in range(3)
                    ]
            _wire_years(mock_repository, sessions=sessions, standings=snaps, attendees=atts)

        build(extra=False)
        base = await service.get_velocity(year=2026, compare_years=[2025], today=date(2026, 1, 12))
        build(extra=True)
        polluted = await service.get_velocity(year=2026, compare_years=[2025], today=date(2026, 1, 12))

        assert polluted.combined.weekly == base.combined.weekly
        assert polluted.prior_years == base.prior_years
        assert [c.session_cm_id for c in polluted.by_session] == [1001]
        assert [s.session_cm_id for s in polluted.prior_year_session_summaries] == [1001]


# ============================================================================
# PR 3 (#3209): like-for-like prior comparison, TODAY line, cancellation coverage
# ============================================================================


class TestVelocitySamePointComparison:
    """Prior values are read on the SAME registration day as the current latest point."""

    @staticmethod
    def _wire_partial_week(repo: Any) -> None:
        # 2026 season starts 2025-11-01, 2025's 2024-11-01. Day 80 is Jan 20, three days
        # into week 12 (days 77-83); the prior year's week 12 ends on day 83 (Jan 23).
        _wire_years(
            repo,
            sessions={y: {1001: _sess(1001, "Session 1", y), 1002: _sess(1002, "Session 2", y)} for y in (2026, 2025)},
            standings={
                2026: [
                    Standing("2025-11-02", 1001, 2026, enrolled=5),
                    Standing("2025-11-02", 1002, 2026, enrolled=4),
                    Standing("2026-01-20", 1001, 2026, enrolled=30, cancelled=1),
                    Standing("2026-01-20", 1002, 2026, enrolled=20),
                ],
                2025: [
                    Standing("2024-11-02", 1001, 2025, enrolled=5),
                    Standing("2024-11-02", 1002, 2025, enrolled=4),
                    Standing("2025-01-20", 1001, 2025, enrolled=40, cancelled=2),
                    Standing("2025-01-20", 1002, 2025, enrolled=25),
                    Standing("2025-01-23", 1001, 2025, enrolled=55, cancelled=6),
                    Standing("2025-01-23", 1002, 2025, enrolled=35),
                ],
            },
        )

    @pytest.mark.asyncio
    async def test_current_and_today_day_offsets(self, service, mock_repository):
        from datetime import date

        self._wire_partial_week(mock_repository)
        result = await service.get_velocity(year=2026, compare_years=[2025], today=date(2026, 1, 22))

        assert result.current_day_offset == 82  # the line reaches today
        assert result.today_day_offset == 82  # Jan 22 is 82 days after 2025-11-01

    @pytest.mark.asyncio
    async def test_default_today_is_the_camp_date_not_the_utc_date(self, service, mock_repository, monkeypatch):
        """Ruling 10: 16:00 UTC on Jan 22 is 08:00 PT, before the 9am camp-day start, so it is still camp day Jan 21."""
        from datetime import UTC

        from api.services import camp_calendar

        class _FrozenDatetime(datetime):
            @classmethod
            def now(cls, tz=None):
                return datetime(2026, 1, 22, 16, 0, tzinfo=UTC)

        monkeypatch.setattr(camp_calendar, "datetime", _FrozenDatetime)
        self._wire_partial_week(mock_repository)

        result = await service.get_velocity(year=2026, compare_years=[2025])

        assert result.today_day_offset == 81  # Jan 21 camp day; the UTC date (Jan 22) would read 82

    @pytest.mark.asyncio
    async def test_today_day_offset_none_outside_live_season(self, service, mock_repository):
        from datetime import date

        self._wire_partial_week(mock_repository)
        result = await service.get_velocity(year=2026, compare_years=[2025], today=date(2027, 3, 1))
        assert result.today_day_offset is None

        before = await service.get_velocity(year=2026, compare_years=[2025], today=date(2025, 10, 30))
        assert before.today_day_offset is None

    @pytest.mark.asyncio
    async def test_current_day_offset_none_without_daily_data(self, service, mock_repository):
        from datetime import date

        result = await service.get_velocity(year=2026, today=date(2026, 1, 22))
        assert result.current_day_offset is None

    @pytest.mark.asyncio
    async def test_prior_at_current_point_uses_same_day_offset_in_partial_week(self, service, mock_repository):
        from datetime import date

        self._wire_partial_week(mock_repository)
        result = await service.get_velocity(year=2026, compare_years=[2025], today=date(2026, 1, 20))

        prior = result.prior_years[0]
        # Whole-week lookup would read the end of prior week 12: 55 + 35.
        assert prior.weekly[-1].enrolled == 90
        assert prior.at_current_point == 65  # prior year on its own day 80: 40 + 25

        by_sid = {s.session_cm_id: s for s in result.prior_year_session_summaries}
        assert by_sid[1001].enrolled_at_current_week == 40
        assert by_sid[1002].enrolled_at_current_week == 25
        assert by_sid[1001].final_enrolled == 55

        # Cancelled on the same day (daily `cancelled`), not gross - enrolled at week end (6).
        assert result.prior_year_cancelled_to_date[0].cancelled_at_current_week == 2

    @pytest.mark.asyncio
    async def test_prior_at_current_point_cancellation_metric(self, service, mock_repository):
        from datetime import date

        self._wire_partial_week(mock_repository)
        cancelled = {
            2026: [create_mock_cancelled(1, 1001, "2026-01-20")],
            2025: [
                create_mock_cancelled(11, 1001, "2024-12-01", year=2025),
                create_mock_cancelled(12, 1001, "2025-01-20", year=2025),  # day 80
                create_mock_cancelled(13, 1001, "2025-01-23", year=2025),  # the same week, three days on
            ],
        }
        mock_repository.fetch_attendees_with_dates.side_effect = lambda year, **_: cancelled[year]
        result = await service.get_velocity(
            year=2026, compare_years=[2025], metric="cancellation", today=date(2026, 1, 20)
        )

        assert result.prior_years[0].at_current_point == 2  # cumulative cancelled on day 80
        assert result.prior_year_cancelled_to_date[0].cancelled_at_current_week == 2
        by_sid = {s.session_cm_id: s for s in result.prior_year_session_summaries}
        assert by_sid[1001].enrolled_at_current_week == 2

    @staticmethod
    def _wire_priority_day(repo: Any, current_offset: int) -> None:
        # 2026 season starts 2025-11-01, 2025's 2024-11-01. The current curve ends on
        # `current_offset`; the prior year has a value on that day and on the NEXT day.
        cur = date(2025, 11, 1) + timedelta(days=current_offset)
        _wire_years(
            repo,
            sessions={y: {1001: _sess(1001, "Session 1", y)} for y in (2026, 2025)},
            standings={
                2026: [Standing(cur.isoformat(), 1001, 2026, enrolled=3)],
                2025: [
                    Standing(
                        (date(2024, 11, 1) + timedelta(days=d)).isoformat(),
                        1001,
                        2025,
                        enrolled=enrolled,
                        cancelled=cancelled,
                    )
                    for d, enrolled, cancelled in (
                        (current_offset, 10, 1),
                        (current_offset + 1, 60, 4),
                    )
                ],
            },
        )

    @pytest.mark.asyncio
    @pytest.mark.parametrize("offset", [1, 2, 3, 4, 5, 6])
    async def test_offsets_one_to_six_read_their_own_day(self, service, mock_repository, offset):
        self._wire_priority_day(mock_repository, offset)
        result = await service.get_velocity(
            year=2026, compare_years=[2025], today=date(2025, 11, 1) + timedelta(days=offset)
        )

        assert result.current_day_offset == offset
        assert result.prior_years[0].at_current_point == 10
        by_sid = {s.session_cm_id: s for s in result.prior_year_session_summaries}
        assert by_sid[1001].enrolled_at_current_week == 10
        assert result.prior_year_cancelled_to_date[0].cancelled_at_current_week == 1

    @pytest.mark.asyncio
    async def test_each_session_reads_the_prior_year_by_day(self, service, mock_repository):
        """A session's prior figure is the day's, not the week's end."""
        from datetime import date

        sessions = {y: {1001: _sess(1001, "Session 1", y), 1002: _sess(1002, "Session 2", y)} for y in (2026, 2025)}
        _wire_years(
            mock_repository,
            sessions=sessions,
            standings={
                2026: [Standing("2025-11-02", 1001, 2026, enrolled=5)],
                2025: [
                    Standing("2024-11-02", 1001, 2025, enrolled=5),
                    Standing("2025-01-20", 1001, 2025, enrolled=40),
                    Standing("2025-01-23", 1001, 2025, enrolled=55),
                ],
            },
            attendees={
                2026: [create_mock_attendee_with_date(1, 1002, "2025-11-03", year=2026, effective_date="2025-11-03")],
                2025: [create_mock_attendee_with_date(2, 1002, "2024-11-03", year=2025, effective_date="2024-11-03")],
            },
        )
        result = await service.get_velocity(year=2026, compare_years=[2025], today=date(2026, 1, 20))
        by_sid = {s.session_cm_id: s for s in result.prior_year_session_summaries}
        assert by_sid[1001].enrolled_at_current_week == 40  # prior day 80, not the week's end (55)
        assert by_sid[1002].enrolled_at_current_week == 1


class TestVelocityPriorSessionMatch:
    """Row 20: each prior session names the current-year session it is the same as."""

    @pytest.mark.asyncio
    async def test_current_session_cm_id_same_id_lineage_row_and_unmatched(self, service, mock_repository):
        from datetime import date

        _wire_years(
            mock_repository,
            sessions={
                2026: {
                    1001: _sess(1001, "Session 1", 2026),
                    1000802: _sess(1000802, "Starter Camp 1", 2026),
                    7001: _sess(7001, "Session 5", 2026),  # new this year: no prior
                },
                2025: {
                    1001: _sess(1001, "Session 1", 2025),
                    1000103: _sess(1000103, "Starter Camp", 2025),
                    2001: _sess(2001, "Session 9", 2025),  # retired: no current match
                },
            },
            standings={
                2026: [Standing("2025-11-02", sid, 2026, enrolled=10) for sid in (1001, 1000802, 7001)],
                2025: [Standing("2024-11-02", sid, 2025, enrolled=8) for sid in (1001, 1000103, 2001)],
            },
            lineage_rows=(LineageRow(2025, 1000103, "SUM:starter"), LineageRow(2026, 1000802, "SUM:starter")),
        )
        result = await service.get_velocity(year=2026, compare_years=[2025], today=date(2026, 1, 20))

        match = {s.session_cm_id: s.current_session_cm_id for s in result.prior_year_session_summaries}
        assert match == {1001: 1001, 1000103: 1000802, 2001: None}

    @pytest.mark.asyncio
    async def test_a_rename_without_a_row_names_no_current_session(self, service, mock_repository):
        """Session lineages PR2: a new id is not last year's session by its name; only a lineage row pairs it."""
        from datetime import date

        _wire_years(
            mock_repository,
            sessions={
                2026: {9100031: _sess(9100031, "Session B", 2026)},
                2025: {9100030: _sess(9100030, "Session B", 2025)},
            },
            standings={
                2026: [Standing("2025-11-02", 9100031, 2026, enrolled=10)],
                2025: [Standing("2024-11-02", 9100030, 2025, enrolled=8)],
            },
        )
        result = await service.get_velocity(year=2026, compare_years=[2025], today=date(2026, 1, 20))

        match = {s.session_cm_id: s.current_session_cm_id for s in result.prior_year_session_summaries}
        assert match == {9100030: None}


class TestVelocityCancellationCoverage:
    """Row 22: a year with no records at all means null, never zero."""

    @staticmethod
    def _wire(repo: Any, *, prior: list[Any]) -> None:
        _wire_years(
            repo,
            sessions={y: {1001: _sess(1001, "Session 1", y)} for y in (2026, 2025)},
            attendees={2026: [create_mock_cancelled(1, 1001, "2026-01-10")], 2025: prior},
        )

    @pytest.mark.asyncio
    async def test_prior_cancellation_summary_null_without_any_records(self, service, mock_repository):
        from datetime import date

        self._wire(mock_repository, prior=[])
        result = await service.get_velocity(
            year=2026, compare_years=[2025], metric="cancellation", today=date(2026, 1, 20)
        )

        summary = result.prior_year_cancelled_to_date[0]
        assert summary.cancelled_final is None
        assert summary.cancelled_at_current_week is None
        assert summary.has_cancellation_data is False

    @pytest.mark.asyncio
    async def test_prior_cancellation_summary_with_records_has_data(self, service, mock_repository):
        from datetime import date

        self._wire(
            mock_repository,
            prior=[create_mock_cancelled(2, 1001, "2025-01-10", year=2025)],
        )
        result = await service.get_velocity(
            year=2026, compare_years=[2025], metric="cancellation", today=date(2026, 1, 20)
        )

        summary = result.prior_year_cancelled_to_date[0]
        assert summary.cancelled_final == 1
        assert summary.cancelled_at_current_week == 1
        assert summary.has_cancellation_data is True

    @pytest.mark.asyncio
    async def test_enrollment_metric_cancelled_summary_unchanged(self, service, mock_repository):
        """Enrollment counts are never null, coverage stays True."""
        from datetime import date

        self._wire(mock_repository, prior=[])
        result = await service.get_velocity(year=2026, compare_years=[2025], today=date(2026, 1, 20))

        summary = result.prior_year_cancelled_to_date[0]
        assert summary.cancelled_final == 0
        assert summary.has_cancellation_data is True


class TestVelocityFamilyCampNeverFoldsIn:
    """Pin (#2435): Family Camp / adult data with status history changes none of the new fields."""

    @pytest.mark.asyncio
    @pytest.mark.parametrize("metric", ["enrollment", "cancellation"])
    async def test_new_fields_unchanged_by_non_summer_sessions(self, service, mock_repository, metric):
        from datetime import date

        def build(extra: bool) -> None:
            sessions = {y: {1001: _sess(1001, "Session 1", y)} for y in (2026, 2025)}
            snaps = {
                2026: [Standing("2025-11-02", 1001, 2026, enrolled=20)],
                2025: [
                    Standing("2024-11-02", 1001, 2025, enrolled=10),
                    Standing("2025-01-20", 1001, 2025, enrolled=15, cancelled=1),
                ],
            }
            atts: dict[int, list[Any]] = {
                2026: [create_mock_cancelled(1, 1001, "2026-01-10")],
                2025: [create_mock_cancelled(2, 1001, "2025-01-10", year=2025)],
            }
            if extra:
                for y in (2026, 2025):
                    sessions[y][5001] = _sess(5001, "Family Camp 1", y, session_type="family")
                    sessions[y][5002] = _sess(5002, "Women's Weekend", y, session_type="adult")
                    snaps[y] += [Standing(f"{y - 1}-11-02", sid, y, enrolled=40) for sid in (5001, 5002)]
                    atts[y] += [
                        create_mock_attendee_with_date(90 + i, 5001 + i, f"{y}-01-03", year=y) for i in range(2)
                    ]
                    atts[y] += [create_mock_cancelled(95 + i, 5001 + i, f"{y}-01-05", year=y) for i in range(2)]
            _wire_years(mock_repository, sessions=sessions, standings=snaps, attendees=atts)

        build(extra=False)
        base = await service.get_velocity(year=2026, compare_years=[2025], metric=metric, today=date(2026, 1, 20))
        build(extra=True)
        polluted = await service.get_velocity(year=2026, compare_years=[2025], metric=metric, today=date(2026, 1, 20))

        assert polluted.model_dump() == base.model_dump()
