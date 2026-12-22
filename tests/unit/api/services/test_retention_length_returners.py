"""What "returned" means when a session LENGTH is picked on Retention.

Owner's rule: with "1 Week" picked, the group is last year's 1-week campers, and a camper in it
has returned when they are in ANY session of the picked view this year, whatever its length. The
length narrows the base season only. A picked SESSION still narrows both seasons (not ruled on).

Fictional data: 2025 has a 1-week and a 2-week main session, 2026 the same two.
"""

from __future__ import annotations

from unittest.mock import AsyncMock, Mock

import pytest

from api.services.drilldown_service import DrilldownService
from api.services.retention_service import RetentionService
from api.services.retention_trends_service import RetentionTrendsService
from tests.unit.api.conftest import (
    create_mock_attendee,
    create_mock_person,
    create_mock_session,
    wire_session_lineages,
)

ONE_WEEK_25 = create_mock_session(1001, "Taste", 2025, "main", "2025-06-15", "2025-06-21")
TWO_WEEK_25 = create_mock_session(1002, "Long Stay", 2025, "main", "2025-06-22", "2025-07-05")
ONE_WEEK_26 = create_mock_session(2001, "Taste", 2026, "main", "2026-06-14", "2026-06-20")
TWO_WEEK_26 = create_mock_session(2002, "Long Stay", 2026, "main", "2026-06-21", "2026-07-04")
SESSIONS = {
    2025: {1001: ONE_WEEK_25, 1002: TWO_WEEK_25},
    2026: {2001: ONE_WEEK_26, 2002: TWO_WEEK_26},
}

# 2025 1-week campers: 1 (back for 1 week), 2 (back for 2 weeks), 3 (gone), 4 (back for 2 weeks).
# 5 was a 2025 2-week camper who came back for 1 week: not in a 1-week base.
ATTENDEES = {
    2025: [
        create_mock_attendee(1, 1001, 2025, session=ONE_WEEK_25),
        create_mock_attendee(2, 1001, 2025, session=ONE_WEEK_25),
        create_mock_attendee(3, 1001, 2025, session=ONE_WEEK_25),
        create_mock_attendee(4, 1001, 2025, session=ONE_WEEK_25),
        create_mock_attendee(5, 1002, 2025, session=TWO_WEEK_25),
    ],
    2026: [
        create_mock_attendee(1, 2001, 2026, session=ONE_WEEK_26),
        create_mock_attendee(2, 2002, 2026, session=TWO_WEEK_26),
        create_mock_attendee(4, 2002, 2026, session=TWO_WEEK_26),
        create_mock_attendee(5, 2001, 2026, session=ONE_WEEK_26),
    ],
}
PERSONS = {pid: create_mock_person(pid, f"Camper{pid}", "Testfamily", "F", 5, years_at_camp=2) for pid in range(1, 6)}


def _repo() -> Mock:
    repo = Mock()

    async def fetch_attendees(year: int, status_filter: list[str] | None = None) -> list[Mock]:
        return ATTENDEES.get(year, [])

    async def fetch_sessions(year: int, types: list[str] | None = None) -> dict[int, Mock]:
        sessions = SESSIONS.get(year, {})
        if not types:
            return sessions
        return {cid: s for cid, s in sessions.items() if s.session_type in types}

    repo.fetch_attendees = AsyncMock(side_effect=fetch_attendees)
    repo.fetch_sessions = AsyncMock(side_effect=fetch_sessions)
    repo.fetch_persons = AsyncMock(return_value=PERSONS)
    repo.fetch_bunk_assignments = AsyncMock(return_value=[])
    repo.fetch_summer_enrollment_history = AsyncMock(return_value=[])
    repo.fetch_drilldown_households = AsyncMock(return_value={})
    wire_session_lineages(repo, SESSIONS)
    return repo


class TestRetentionCard:
    @pytest.mark.asyncio
    async def test_one_week_base_returns_to_any_length(self) -> None:
        result = await RetentionService(_repo()).calculate_retention(2025, 2026, duration="1-week")

        assert result.base_year_total == 4  # 1, 2, 3, 4: last year's 1-week campers
        assert result.returned_count == 3  # 1 (1 week), 2 and 4 (2 weeks); 3 did not come back
        assert result.overall_retention_rate == pytest.approx(0.75)

    @pytest.mark.asyncio
    async def test_no_length_is_unchanged(self) -> None:
        result = await RetentionService(_repo()).calculate_retention(2025, 2026)

        assert (result.base_year_total, result.returned_count) == (5, 4)

    @pytest.mark.asyncio
    async def test_breakdowns_follow_the_same_returners(self) -> None:
        result = await RetentionService(_repo()).calculate_retention(2025, 2026, duration="1-week")

        assert [(g.grade, g.base_count, g.returned_count) for g in result.by_grade] == [(5, 4, 3)]

    @pytest.mark.asyncio
    async def test_by_session_chart_counts_this_years_sessions_from_any_base_length(self) -> None:
        result = await RetentionService(_repo()).calculate_retention(2025, 2026, duration="1-week")

        rows = {r.session_cm_id: (r.base_count, r.returned_count) for r in result.by_session}
        # 2026 sessions, all of them; camper 5 (a 2-week camper last year) is returning to the 1-week one
        assert rows == {2001: (2, 2), 2002: (2, 2)}

    @pytest.mark.asyncio
    async def test_prior_session_table_is_the_base_sessions_only(self) -> None:
        result = await RetentionService(_repo()).calculate_retention(2025, 2026, duration="1-week")

        rows = {r.session_cm_id: (r.base_count, r.returned_count) for r in result.by_prior_session}
        assert rows == {1001: (4, 3)}


class TestRetentionTrends:
    @pytest.mark.asyncio
    async def test_transition_returns_to_any_length_but_enrollment_stays_narrowed(self) -> None:
        result = await RetentionTrendsService(_repo()).calculate_retention_trends(
            current_year=2026, num_years=1, duration="1-week"
        )

        transition = result.years[0]
        assert (transition.from_year, transition.to_year) == (2025, 2026)
        assert transition.base_count == 4
        assert transition.returned_count == 3
        # enrollment_by_year is "who was in a 1-week session that year": narrowed in both years
        assert {e.year: e.total for e in result.enrollment_by_year} == {2025: 4, 2026: 2}


class TestDrilldownMatchesTheCard:
    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("breakdown_type", "expected"),
        [
            ("retention_all", {1, 2, 3, 4}),
            ("retention_returned", {1, 2, 4}),
            ("retention_not_returned", {3}),
        ],
    )
    async def test_card_lists_hold_the_same_people(self, breakdown_type: str, expected: set[int]) -> None:
        result = await DrilldownService(_repo()).get_attendees_for_breakdown(
            year=2025,
            breakdown_type=breakdown_type,
            breakdown_value="all",
            compare_year=2026,
            session_types=["main"],
            duration="1-week",
        )

        assert {r.person_id for r in result} == expected

    @pytest.mark.asyncio
    async def test_by_session_bar_list_marks_returners_of_any_length(self) -> None:
        result = await DrilldownService(_repo()).get_attendees_for_breakdown(
            year=2025,
            breakdown_type="retention_session",
            breakdown_value="2002",
            compare_year=2026,
            session_types=["main"],
            duration="1-week",
        )

        assert {r.person_id for r in result} == {2, 4}
        assert all(r.is_returning for r in result)
