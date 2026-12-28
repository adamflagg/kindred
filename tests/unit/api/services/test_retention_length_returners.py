"""What "returned" means on Retention when a view, a length or a session is picked.

Owner's rule (2026-12-22): the view, the length and a picked session choose LAST year's group only.
A camper in that group has returned when they are in any summer program this year (camp, quest or
teen, with the summer-window gate), whatever is picked.

Fictional data: 2025 has a 1-week and a 2-week main session, 2026 the same two.
"""

from __future__ import annotations

from typing import Any
from unittest.mock import AsyncMock, Mock

import pytest

from api.services.drilldown_service import DrilldownService
from api.services.retention_service import RetentionService
from api.services.retention_trends_service import RetentionTrendsService
from api.utils.session_metrics import Picked
from tests.unit.api.conftest import (
    create_mock_attendee,
    create_mock_person,
    create_mock_session,
    wire_session_lineages,
)

ONE_WEEK_25 = create_mock_session(1001, "Starter", 2025, "main", "2025-06-15", "2025-06-21")
TWO_WEEK_25 = create_mock_session(1002, "Long Stay", 2025, "main", "2025-06-22", "2025-07-05")
ONE_WEEK_26 = create_mock_session(2001, "Starter", 2026, "main", "2026-06-14", "2026-06-20")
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


def _repo(
    extra_attendees: dict[int, list[Mock]] | None = None, extra_sessions: dict[int, dict[int, Mock]] | None = None
) -> Mock:
    repo = Mock()
    attendees_by_year = {y: ATTENDEES[y] + (extra_attendees or {}).get(y, []) for y in ATTENDEES}
    sessions_by_year = {y: {**SESSIONS[y], **(extra_sessions or {}).get(y, {})} for y in SESSIONS}

    async def fetch_attendees(year: int, status_filter: list[str] | None = None) -> list[Mock]:
        return attendees_by_year.get(year, [])

    async def fetch_sessions(year: int, types: list[str] | None = None) -> dict[int, Mock]:
        sessions = sessions_by_year.get(year, {})
        if not types:
            return sessions
        return {cid: s for cid, s in sessions.items() if s.session_type in types}

    repo.fetch_attendees = AsyncMock(side_effect=fetch_attendees)
    repo.fetch_sessions = AsyncMock(side_effect=fetch_sessions)
    repo.fetch_persons = AsyncMock(return_value=PERSONS)
    repo.fetch_bunk_assignments = AsyncMock(return_value=[])
    repo.fetch_summer_enrollment_history = AsyncMock(return_value=[])
    repo.fetch_drilldown_households = AsyncMock(return_value={})
    wire_session_lineages(repo, sessions_by_year)
    return repo


class TestRetentionCard:
    @pytest.mark.asyncio
    async def test_one_week_base_returns_to_any_length(self) -> None:
        result = await RetentionService(_repo()).calculate_retention(2025, 2026, picked=Picked(duration="1-week"))

        assert result.base_year_total == 4  # 1, 2, 3, 4: last year's 1-week campers
        assert result.returned_count == 3  # 1 (1 week), 2 and 4 (2 weeks); 3 did not come back
        assert result.overall_retention_rate == pytest.approx(0.75)

    @pytest.mark.asyncio
    async def test_no_length_is_unchanged(self) -> None:
        result = await RetentionService(_repo()).calculate_retention(2025, 2026)

        assert (result.base_year_total, result.returned_count) == (5, 4)

    @pytest.mark.asyncio
    async def test_breakdowns_follow_the_same_returners(self) -> None:
        result = await RetentionService(_repo()).calculate_retention(2025, 2026, picked=Picked(duration="1-week"))

        assert [(g.grade, g.base_count, g.returned_count) for g in result.by_grade] == [(5, 4, 3)]

    @pytest.mark.asyncio
    async def test_by_session_chart_counts_this_years_sessions_from_any_base_length(self) -> None:
        result = await RetentionService(_repo()).calculate_retention(2025, 2026, picked=Picked(duration="1-week"))

        rows = {r.session_cm_id: (r.base_count, r.returned_count) for r in result.by_session}
        # 2026 sessions, all of them; camper 5 (a 2-week camper last year) is returning to the 1-week one
        assert rows == {2001: (2, 2), 2002: (2, 2)}

    @pytest.mark.asyncio
    async def test_prior_session_table_is_the_base_sessions_only(self) -> None:
        result = await RetentionService(_repo()).calculate_retention(2025, 2026, picked=Picked(duration="1-week"))

        rows = {r.session_cm_id: (r.base_count, r.returned_count) for r in result.by_prior_session}
        assert rows == {1001: (4, 3)}


class TestRetentionTrends:
    @pytest.mark.asyncio
    async def test_transition_returns_to_any_length_but_enrollment_stays_narrowed(self) -> None:
        result = await RetentionTrendsService(_repo()).calculate_retention_trends(
            current_year=2026, num_years=1, picked=Picked(duration="1-week")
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
            picked=Picked(duration="1-week"),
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
            picked=Picked(duration="1-week"),
        )

        assert {r.person_id for r in result} == {2, 4}
        assert all(r.is_returning for r in result)


class TestThisYearsSessionBarList:
    """The list behind a "Retention by <this year> Session" bar holds the campers the bar counts as returned."""

    @staticmethod
    async def _list(repo: Mock, **ask: Any) -> dict[int, list[str]]:
        """Each listed camper and last year's sessions beside them, for this year's 2-week bar (2002)."""
        card = await RetentionService(repo).calculate_retention(2025, 2026, **ask)
        [bar] = [row for row in card.by_session if row.session_cm_id == 2002]
        rows = await DrilldownService(repo).get_attendees_for_breakdown(
            year=2025, breakdown_type="retention_session", breakdown_value="2002", compare_year=2026, **ask
        )
        assert len(rows) == bar.returned_count
        assert all(row.is_returning for row in rows)
        return {row.person_id: [s.session_name for s in row.sessions] for row in rows}

    @pytest.mark.asyncio
    async def test_an_all_gender_cabin_camper_is_on_the_sessions_list(self) -> None:
        cabin = create_mock_session(2004, "All-Gender Cabin", 2026, "ag", "2026-06-21", "2026-07-04", parent_id=2002)
        repo = _repo({2026: [create_mock_attendee(3, 2004, 2026, session=cabin)]}, {2026: {2004: cabin}})

        assert set(await self._list(repo, session_types=["main", "embedded", "ag"])) == {2, 3, 4}

    @pytest.mark.asyncio
    async def test_a_returner_from_another_program_is_listed_with_where_they_were(self) -> None:
        quest_25 = create_mock_session(1003, "Rock Quest", 2025, "quest", "2025-06-15", "2025-06-27")
        repo = _repo(
            {
                2025: [create_mock_attendee(6, 1003, 2025, session=quest_25)],
                2026: [create_mock_attendee(6, 2002, 2026, session=TWO_WEEK_26)],
            },
            {2025: {1003: quest_25}},
        )
        repo.fetch_persons.return_value = {**PERSONS, 6: create_mock_person(6, "Camper6", "Testfamily", "F", 5)}

        listed = await self._list(repo, session_types=["main", "embedded", "ag"])

        assert listed == {2: ["Starter"], 4: ["Starter"], 6: ["Rock Quest"]}

    @pytest.mark.asyncio
    async def test_a_length_picks_no_part_of_the_list(self) -> None:
        # Last year's campers of the bar were in a 1-week session: the 2-week pick lists them all the same
        assert set(
            await self._list(_repo(), session_types=["main", "embedded", "ag"], picked=Picked(duration="2-week"))
        ) == {2, 4}


QUEST_26 = create_mock_session(2003, "Rock Quest", 2026, "quest", "2026-06-14", "2026-06-26")


class TestAnyProgramCountsAsAReturn:
    @pytest.mark.asyncio
    async def test_at_camp_camper_who_goes_on_a_quest_returned(self) -> None:
        # camper 3 (gone from camp) is on a Quest this year; At Camp is picked
        repo = _repo({2026: [create_mock_attendee(3, 2003, 2026, session=QUEST_26)]}, {2026: {2003: QUEST_26}})

        result = await RetentionService(repo).calculate_retention(2025, 2026, session_types=["main", "embedded"])

        assert (result.base_year_total, result.returned_count) == (5, 5)

    @pytest.mark.asyncio
    async def test_quests_view_camper_who_goes_to_camp_returned(self) -> None:
        quest_25 = create_mock_session(1003, "Rock Quest", 2025, "quest", "2025-06-15", "2025-06-27")
        repo = _repo(
            {
                2025: [create_mock_attendee(7, 1003, 2025, session=quest_25)],
                2026: [create_mock_attendee(7, 2002, 2026, session=TWO_WEEK_26)],
            },
            {2025: {1003: quest_25}},
        )
        persons = {**PERSONS, 7: create_mock_person(7, "Camper7", "Testfamily", "F", 5, years_at_camp=2)}
        repo.fetch_persons = AsyncMock(return_value=persons)

        result = await RetentionService(repo).calculate_retention(2025, 2026, session_types=["quest"])

        assert (result.base_year_total, result.returned_count) == (1, 1)

    @pytest.mark.asyncio
    async def test_picked_session_returns_to_any_session(self) -> None:
        # Last year's Long Stay (1002) holds camper 5, who is in this year's 1-week session
        repo = _repo()
        from bunking.session_lineage import LineageRow

        wire_session_lineages(
            repo,
            SESSIONS,
            [
                LineageRow(year=2025, session_cm_id=1002, lineage_key="SUM:LONG", role="member"),
                LineageRow(year=2026, session_cm_id=2002, lineage_key="SUM:LONG", role="member"),
            ],
        )

        result = await RetentionService(repo).calculate_retention(
            2025, 2026, session_types=["main"], picked=Picked(2002)
        )

        assert (result.base_year_total, result.returned_count) == (1, 1)  # camper 5: in this year's other session

    @pytest.mark.asyncio
    async def test_trends_transition_counts_a_quest_as_a_return(self) -> None:
        repo = _repo({2026: [create_mock_attendee(3, 2003, 2026, session=QUEST_26)]}, {2026: {2003: QUEST_26}})

        result = await RetentionTrendsService(repo).calculate_retention_trends(
            current_year=2026, num_years=1, session_types=["main", "embedded"]
        )

        assert (result.years[0].base_count, result.years[0].returned_count) == (5, 5)

    @pytest.mark.asyncio
    async def test_drilldown_lists_a_quest_return_as_returned(self) -> None:
        repo = _repo({2026: [create_mock_attendee(3, 2003, 2026, session=QUEST_26)]}, {2026: {2003: QUEST_26}})

        result = await DrilldownService(repo).get_attendees_for_breakdown(
            year=2025,
            breakdown_type="retention_returned",
            breakdown_value="all",
            compare_year=2026,
            session_types=["main", "embedded"],
        )

        assert {r.person_id for r in result} == {1, 2, 3, 4, 5}
        # and the list says where each of them went
        assert all(r.enrolled_sessions for r in result)


class TestPickedSessionCardLists:
    """With a session picked, the card's lists narrow last year's side to it (by lineage), as the card does."""

    @staticmethod
    def _picked_repo() -> Mock:
        from bunking.session_lineage import LineageRow

        repo = _repo()
        wire_session_lineages(
            repo,
            SESSIONS,
            [
                LineageRow(year=2025, session_cm_id=1002, lineage_key="SUM:LONG", role="member"),
                LineageRow(year=2026, session_cm_id=2002, lineage_key="SUM:LONG", role="member"),
            ],
        )
        return repo

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("breakdown_type", "expected"),
        [("retention_all", {5}), ("retention_returned", {5}), ("retention_not_returned", set())],
    )
    async def test_lists_hold_the_picked_sessions_campers(self, breakdown_type: str, expected: set[int]) -> None:
        repo = self._picked_repo()
        card = await RetentionService(repo).calculate_retention(2025, 2026, session_types=["main"], picked=Picked(2002))

        result = await DrilldownService(repo).get_attendees_for_breakdown(
            year=2025,
            breakdown_type=breakdown_type,
            breakdown_value="all",
            compare_year=2026,
            session_types=["main"],
            picked=Picked(2002),
        )

        assert {r.person_id for r in result} == expected
        assert card.base_year_total == 1  # the list and the card agree
