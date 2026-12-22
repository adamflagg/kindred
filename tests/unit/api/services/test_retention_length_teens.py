"""With a session length picked, Retention keeps its camp -> teen transition (owner, 2026-12-22).

A length counts camp sessions only, so last year's group holds no teen campers. But the group's tenth graders can
still go on to a teen program, so the transition box stays usable, the grade 10 point stays on Retention by Grade, and
"Retention by <this year> Session" lists the teen programs again. Teen campers are never put back into the group.
At Camp, a picked session, Quests, Teens and All Summer are unchanged.

Fictional data: 2025 has a 3-week main session with campers 1 (grade 5), 2 and 3 (grade 10) and one 2-week session
with camper 4 (grade 10); 2026 has a 3-week main session and a teen program.
"""

from __future__ import annotations

from typing import Any
from unittest.mock import AsyncMock, Mock

import pytest

from api.services.drilldown_service import DrilldownService
from api.services.retention_service import RetentionService
from api.services.retention_trends_service import RetentionTrendsService
from api.utils.session_metrics import scope_has_teen_destination
from bunking.session_lineage import LineageRow
from tests.unit.api.conftest import (
    create_mock_attendee,
    create_mock_person,
    create_mock_session,
    wire_session_lineages,
)

THREE_25 = create_mock_session(1001, "Long Stay", 2025, "main", "2025-06-15", "2025-07-05")
TWO_25 = create_mock_session(1002, "Short Stay", 2025, "main", "2025-06-15", "2025-06-28")
THREE_26 = create_mock_session(2001, "Long Stay", 2026, "main", "2026-06-14", "2026-07-04")
TEEN_26 = create_mock_session(2002, "Teen program", 2026, "tli", "2026-06-20", "2026-07-10")
SESSIONS = {2025: {1001: THREE_25, 1002: TWO_25}, 2026: {2001: THREE_26, 2002: TEEN_26}}
ATTENDEES = {
    2025: [
        create_mock_attendee(1, 1001, 2025, session=THREE_25),
        create_mock_attendee(2, 1001, 2025, session=THREE_25),
        create_mock_attendee(3, 1001, 2025, session=THREE_25),
        create_mock_attendee(4, 1002, 2025, session=TWO_25),
    ],
    2026: [
        create_mock_attendee(1, 2001, 2026, session=THREE_26),
        create_mock_attendee(2, 2002, 2026, session=TEEN_26),
    ],
}
GRADES = {1: 5, 2: 10, 3: 10, 4: 10}
PERSONS = {
    pid: create_mock_person(pid, f"Camper{pid}", "Testfamily", "F", g, years_at_camp=2) for pid, g in GRADES.items()
}
AT_CAMP = ["main", "embedded", "ag"]


def _repo() -> Mock:
    repo = Mock()

    async def fetch_attendees(year: int, status_filter: list[str] | None = None) -> list[Mock]:
        return ATTENDEES.get(year, [])

    async def fetch_sessions(year: int, types: list[str] | None = None) -> dict[int, Mock]:
        sessions = SESSIONS.get(year, {})
        return sessions if not types else {cid: s for cid, s in sessions.items() if s.session_type in types}

    repo.fetch_attendees = AsyncMock(side_effect=fetch_attendees)
    repo.fetch_sessions = AsyncMock(side_effect=fetch_sessions)
    repo.fetch_persons = AsyncMock(return_value=PERSONS)
    repo.fetch_bunk_assignments = AsyncMock(return_value=[])
    repo.fetch_summer_enrollment_history = AsyncMock(return_value=[])
    repo.fetch_drilldown_households = AsyncMock(return_value={})
    wire_session_lineages(repo, SESSIONS)
    return repo


async def _card(*, types: list[str] | None, duration: str | None, pipeline: bool, session: int | None = None) -> Any:
    repo = _repo()
    wire_session_lineages(
        repo,
        SESSIONS,
        [
            LineageRow(year=2025, session_cm_id=1001, lineage_key="SUM:LONG", role="member"),
            LineageRow(year=2026, session_cm_id=2001, lineage_key="SUM:LONG", role="member"),
        ],
    )
    return await RetentionService(repo).calculate_retention(
        2025, 2026, session_types=types, duration=duration, include_teen_pipeline=pipeline, session_cm_id=session
    )


class TestTheTeenDestinationScope:
    @pytest.mark.parametrize(
        ("types", "duration", "session", "expected"),
        [
            (AT_CAMP, "3-week", None, True),  # a length: the group is camp, the destination may be a teen program
            (AT_CAMP, None, None, False),  # At Camp, unchanged
            (["quest"], None, None, False),  # Quests, unchanged
            (["quest"], "3-week", None, True),
            (AT_CAMP, "3-week", 2001, False),  # a picked session, unchanged
            (AT_CAMP, None, 2001, False),
            (["scit", "tli"], None, None, True),  # Teens, unchanged
            (None, None, None, True),  # All Summer, unchanged
        ],
    )
    def test_scope(self, types: list[str] | None, duration: str | None, session: int | None, expected: bool) -> None:
        assert scope_has_teen_destination(types, duration, session) is expected


class TestRetentionCardWithALength:
    @pytest.mark.asyncio
    async def test_the_box_credits_a_tenth_grader_who_goes_on_to_a_teen_program(self) -> None:
        on = await _card(types=AT_CAMP, duration="3-week", pipeline=True)
        off = await _card(types=AT_CAMP, duration="3-week", pipeline=False)

        # the group is last year's 3-week campers only: camper 4 (2-week) and nobody from this year's teen program
        assert (on.base_year_total, on.returned_count) == (3, 2)  # 1 and 2 returned, 3 did not
        assert (off.base_year_total, off.returned_count) == (1, 1)  # the tenth graders are aged out

    @pytest.mark.asyncio
    async def test_retention_by_grade_keeps_the_tenth_grade_point_either_way(self) -> None:
        for pipeline in (True, False):
            card = await _card(types=AT_CAMP, duration="3-week", pipeline=pipeline)
            assert [(g.grade, g.base_count, g.returned_count) for g in card.by_grade] == [(5, 1, 1), (10, 2, 1)]

    @pytest.mark.asyncio
    async def test_retention_by_this_years_session_lists_the_teen_program_again(self) -> None:
        card = await _card(types=AT_CAMP, duration="3-week", pipeline=True)

        rows = {r.session_cm_id: (r.base_count, r.returned_count) for r in card.by_session}
        assert rows == {2001: (1, 1), 2002: (1, 1)}

    @pytest.mark.asyncio
    async def test_a_teen_camper_is_never_put_into_last_years_group(self) -> None:
        card = await _card(types=AT_CAMP, duration="3-week", pipeline=True)

        assert {r.session_cm_id for r in card.by_prior_session} == {1001}


class TestTheOtherScopesAreUnchanged:
    @pytest.mark.asyncio
    async def test_at_camp_ages_the_tenth_graders_out_whatever_the_box_says(self) -> None:
        card = await _card(types=AT_CAMP, duration=None, pipeline=True)

        assert (card.base_year_total, card.returned_count) == (1, 1)
        assert [g.grade for g in card.by_grade] == [5]
        assert {r.session_cm_id for r in card.by_session} == {2001}

    @pytest.mark.asyncio
    async def test_a_picked_session_ages_them_out_too(self) -> None:
        card = await _card(types=AT_CAMP, duration="3-week", pipeline=True, session=2001)

        assert [g.grade for g in card.by_grade] == [5]
        assert card.base_year_total == 1

    @pytest.mark.asyncio
    async def test_quests_have_no_teen_destination(self) -> None:
        card = await _card(types=["quest"], duration=None, pipeline=True)

        assert [g.grade for g in card.by_grade] == []

    @pytest.mark.asyncio
    async def test_all_summer_and_teens_credit_the_bridge(self) -> None:
        everyone = await _card(types=None, duration=None, pipeline=True)
        assert [g.grade for g in everyone.by_grade] == [5, 10]
        assert everyone.base_year_total == 4  # 1, 2, 3, 4: no aged out with the box on
        teens = await _card(types=["scit", "tli"], duration=None, pipeline=True)
        assert teens.base_year_total == 0  # no teen camper last year: nothing changed here


class TestTrendsWithALength:
    @pytest.mark.asyncio
    async def test_the_transition_credits_the_bridge_with_the_box_on(self) -> None:
        on = await RetentionTrendsService(_repo()).calculate_retention_trends(
            current_year=2026, num_years=1, session_types=AT_CAMP, duration="3-week", include_teen_pipeline=True
        )
        off = await RetentionTrendsService(_repo()).calculate_retention_trends(
            current_year=2026, num_years=1, session_types=AT_CAMP, duration="3-week", include_teen_pipeline=False
        )

        assert (on.years[0].base_count, on.years[0].returned_count) == (3, 2)
        assert (off.years[0].base_count, off.years[0].returned_count) == (1, 1)
        assert [(g.grade, g.base_count) for g in on.years[0].by_grade] == [(5, 1), (10, 2)]

    @pytest.mark.asyncio
    async def test_at_camp_stays_without_the_bridge(self) -> None:
        card = await RetentionTrendsService(_repo()).calculate_retention_trends(
            current_year=2026, num_years=1, session_types=AT_CAMP, include_teen_pipeline=True
        )

        assert (card.years[0].base_count, card.years[0].returned_count) == (1, 1)


class TestDrilldownMatchesTheCardWithALength:
    @pytest.mark.asyncio
    async def test_the_list_holds_the_tenth_graders_the_card_counts(self) -> None:
        card = await _card(types=AT_CAMP, duration="3-week", pipeline=True)
        listed = await DrilldownService(_repo()).get_attendees_for_breakdown(
            year=2025,
            breakdown_type="retention_all",
            breakdown_value="all",
            compare_year=2026,
            session_types=AT_CAMP,
            duration="3-week",
            include_teen_pipeline=True,
        )

        assert {r.person_id for r in listed} == {1, 2, 3}
        assert card.base_year_total == len({r.person_id for r in listed})
