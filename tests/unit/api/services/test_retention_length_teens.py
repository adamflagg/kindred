"""With a session length picked, Retention keeps its camp -> teen transition (owner, 2026-12-22).

A length counts camp sessions only, so last year's group holds no teen campers. But the group's tenth graders can
still go on to a teen program, so the transition box stays usable, the grade 10 point stays on Retention by Grade, and
"Retention by <this year> Session" lists the teen programs again. Teen campers are never put back into the group.
Then every pick has that transition (owner, 2026-12-22, "any summer program counts as a return"): the box is usable for
At Camp, a picked session and Quests too, and the grade 10 point shows for them. With the box off every headline
figure is what it was; only the grade 10 point is new.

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
from api.utils.session_metrics import Picked, SessionLength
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


def _repo(
    extra_attendees: dict[int, list[Mock]] | None = None,
    extra_sessions: dict[int, dict[int, Mock]] | None = None,
    extra_persons: dict[int, Mock] | None = None,
) -> Mock:
    repo = Mock()
    attendees = {y: ATTENDEES[y] + (extra_attendees or {}).get(y, []) for y in ATTENDEES}
    sessions_by_year = {y: {**SESSIONS[y], **(extra_sessions or {}).get(y, {})} for y in SESSIONS}

    async def fetch_attendees(year: int, status_filter: list[str] | None = None) -> list[Mock]:
        return attendees.get(year, [])

    async def fetch_sessions(year: int, types: list[str] | None = None) -> dict[int, Mock]:
        sessions = sessions_by_year.get(year, {})
        return sessions if not types else {cid: s for cid, s in sessions.items() if s.session_type in types}

    repo.fetch_attendees = AsyncMock(side_effect=fetch_attendees)
    repo.fetch_sessions = AsyncMock(side_effect=fetch_sessions)
    repo.fetch_persons = AsyncMock(return_value={**PERSONS, **(extra_persons or {})})
    repo.fetch_bunk_assignments = AsyncMock(return_value=[])
    repo.fetch_summer_enrollment_history = AsyncMock(return_value=[])
    repo.fetch_drilldown_households = AsyncMock(return_value={})
    wire_session_lineages(repo, sessions_by_year)
    return repo


async def _card(
    *, types: list[str] | None, duration: SessionLength | None, pipeline: bool, session: int | None = None
) -> Any:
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
        2025, 2026, session_types=types, picked=Picked(session, duration=duration), include_teen_pipeline=pipeline
    )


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


QUEST_25 = create_mock_session(1003, "Rock Quest", 2025, "quest", "2025-06-15", "2025-06-27")


class TestEveryPickHasTheTransition:
    """The box credits a tenth grader who goes on to a teen program, for every pick. Off, the headline is unchanged."""

    @pytest.mark.asyncio
    async def test_at_camp_box_off_keeps_the_headline_and_shows_the_grade_ten_point(self) -> None:
        off = await _card(types=AT_CAMP, duration=None, pipeline=False)

        assert (off.base_year_total, off.returned_count) == (1, 1)  # the headline as it was: grade 10 aged out
        assert [(g.grade, g.base_count, g.returned_count) for g in off.by_grade] == [(5, 1, 1), (10, 3, 1)]
        assert {r.session_cm_id for r in off.by_session} == {2001}  # this year's camp sessions only, as before

    @pytest.mark.asyncio
    async def test_at_camp_box_on_credits_the_tenth_graders_who_went_on_to_a_teen_program(self) -> None:
        on = await _card(types=AT_CAMP, duration=None, pipeline=True)

        assert (on.base_year_total, on.returned_count) == (4, 2)  # 1 and 2 returned; 3 and 4 did not

    @pytest.mark.asyncio
    async def test_a_picked_session_box_off_keeps_the_headline_and_box_on_credits_the_bridge(self) -> None:
        off = await _card(types=AT_CAMP, duration="3-week", pipeline=False, session=2001)
        on = await _card(types=AT_CAMP, duration="3-week", pipeline=True, session=2001)

        assert (off.base_year_total, off.returned_count) == (1, 1)
        assert [(g.grade, g.base_count, g.returned_count) for g in off.by_grade] == [(5, 1, 1), (10, 2, 1)]
        assert (on.base_year_total, on.returned_count) == (3, 2)

    @pytest.mark.asyncio
    async def test_quests_box_off_keeps_the_headline_and_box_on_credits_the_bridge(self) -> None:
        # camper 5, a tenth grader on a 2025 Quest, is in this year's teen program
        repo = _repo(
            {
                2025: [create_mock_attendee(5, 1003, 2025, session=QUEST_25)],
                2026: [create_mock_attendee(5, 2002, 2026, session=TEEN_26)],
            },
            {2025: {1003: QUEST_25}},
            {5: create_mock_person(5, "Camper5", "Testfamily", "F", 10, years_at_camp=2)},
        )
        off = await RetentionService(repo).calculate_retention(2025, 2026, session_types=["quest"])
        on = await RetentionService(repo).calculate_retention(
            2025, 2026, session_types=["quest"], include_teen_pipeline=True
        )

        assert (off.base_year_total, off.returned_count) == (0, 0)  # the one quest camper is a tenth grader
        assert [(g.grade, g.base_count, g.returned_count) for g in off.by_grade] == [(10, 1, 1)]
        assert (on.base_year_total, on.returned_count) == (1, 1)

    @pytest.mark.asyncio
    async def test_all_summer_and_teens_are_as_they_were(self) -> None:
        everyone = await _card(types=None, duration=None, pipeline=True)
        assert [g.grade for g in everyone.by_grade] == [5, 10]
        assert everyone.base_year_total == 4  # 1, 2, 3, 4: no aged out with the box on
        off = await _card(types=None, duration=None, pipeline=False)
        assert off.base_year_total == 1
        teens = await _card(types=["scit", "tli"], duration=None, pipeline=True)
        assert teens.base_year_total == 0  # no teen camper last year: nothing changed here


class TestTrendsWithALength:
    @pytest.mark.asyncio
    async def test_the_transition_credits_the_bridge_with_the_box_on(self) -> None:
        on = await RetentionTrendsService(_repo()).calculate_retention_trends(
            current_year=2026,
            num_years=1,
            session_types=AT_CAMP,
            picked=Picked(duration="3-week"),
            include_teen_pipeline=True,
        )
        off = await RetentionTrendsService(_repo()).calculate_retention_trends(
            current_year=2026,
            num_years=1,
            session_types=AT_CAMP,
            picked=Picked(duration="3-week"),
            include_teen_pipeline=False,
        )

        assert (on.years[0].base_count, on.years[0].returned_count) == (3, 2)
        assert (off.years[0].base_count, off.years[0].returned_count) == (1, 1)
        assert [(g.grade, g.base_count) for g in on.years[0].by_grade] == [(5, 1), (10, 2)]

    @pytest.mark.asyncio
    async def test_at_camp_box_off_keeps_the_headline_and_box_on_credits_the_bridge(self) -> None:
        off = await RetentionTrendsService(_repo()).calculate_retention_trends(
            current_year=2026, num_years=1, session_types=AT_CAMP, include_teen_pipeline=False
        )
        on = await RetentionTrendsService(_repo()).calculate_retention_trends(
            current_year=2026, num_years=1, session_types=AT_CAMP, include_teen_pipeline=True
        )

        assert (off.years[0].base_count, off.years[0].returned_count) == (1, 1)
        assert [g.grade for g in off.years[0].by_grade] == [5, 10]
        assert (on.years[0].base_count, on.years[0].returned_count) == (4, 2)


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
            picked=Picked(duration="3-week"),
            include_teen_pipeline=True,
        )

        assert {r.person_id for r in listed} == {1, 2, 3}
        assert card.base_year_total == len({r.person_id for r in listed})
