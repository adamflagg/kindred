"""A session length counts At Camp sessions only, on every page (owner, 2026-12-22): Quests and Teens have no length.

One constant says so on each side (``LENGTH_SESSION_TYPES``), so changing the rule later is one edit in each.
"""

import re
from collections.abc import Iterable
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock

import pytest

from api.services.drilldown_service import DrilldownService
from api.services.registration_service import RegistrationService
from api.services.season_pairing import season_ran_teens_of_length
from api.utils.session_metrics import LENGTH_SESSION_TYPES, resolve_duration_sessions, session_length
from tests.unit.api.conftest import create_mock_attendee, create_mock_person, create_mock_session

FRONTEND = Path(__file__).resolve().parents[3] / "frontend" / "src" / "utils" / "sessionTypePredicates.ts"
ALL_SUMMER = ["main", "embedded", "ag", "quest", "scit", "tli"]


def _session(sid: int, name: str, kind: str, start: str, end: str, parent: int | None = None) -> Any:
    return create_mock_session(
        sid, name, year=2027, session_type=kind, start_date=start, end_date=end, parent_id=parent
    )


# Every one of these is two weeks long but the all-gender cabin, which reads its session's dates
SESSIONS = {
    1: _session(1, "Session 2", "main", "2027-06-14", "2027-06-27"),
    2: _session(2, "Session 2a", "embedded", "2027-06-14", "2027-06-27"),
    3: _session(3, "All-Gender Cabin 2", "ag", "2027-06-14", "2027-06-20", 1),
    4: _session(4, "River Quest", "quest", "2027-06-14", "2027-06-27"),
    5: _session(5, "SCIT", "scit", "2027-06-14", "2027-06-27"),
    6: _session(6, "Teen Leadership Institute", "tli", "2027-06-14", "2027-06-27"),
}


def _repo() -> AsyncMock:
    repo = AsyncMock()
    persons = {pid: create_mock_person(pid, "Emma", "Johnson") for pid in SESSIONS}
    enrolled = [create_mock_attendee(pid, pid, 2027, session=SESSIONS[pid]) for pid in SESSIONS]

    def sessions(_year: int, types: Iterable[str] | None = None) -> dict[int, Any]:
        return {sid: s for sid, s in SESSIONS.items() if types is None or s.session_type in types}

    repo.fetch_sessions.side_effect = sessions
    repo.fetch_attendees.side_effect = lambda _year, status=None: enrolled if status in (None, ["enrolled"]) else []
    repo.fetch_attendees_with_persons.return_value = enrolled
    repo.fetch_persons.return_value = persons
    repo.fetch_bunk_plans.return_value = []
    repo.fetch_capacity_config.return_value = 12
    repo.fetch_summer_enrollment_history.return_value = []
    return repo


def test_the_two_sides_name_the_same_types() -> None:
    listed = re.search(r"LENGTH_SESSION_TYPES = \[([^\]]+)\]", FRONTEND.read_text())
    assert listed is not None
    assert tuple(re.findall(r"'([^']+)'", listed.group(1))) == LENGTH_SESSION_TYPES == ("main", "embedded", "ag")


def test_a_quest_and_a_teen_program_have_no_length() -> None:
    assert {sid: session_length(s, SESSIONS) for sid, s in SESSIONS.items()} == {
        1: "2-week",
        2: "2-week",
        3: "2-week",
        4: None,
        5: None,
        6: None,
    }


def test_the_length_filter_reads_camp_sessions_whatever_the_page_asks_for() -> None:
    assert resolve_duration_sessions(SESSIONS, "2-week") == {1, 2}
    assert resolve_duration_sessions(SESSIONS, "1-week") == {3}


def test_a_page_can_still_say_that_only_a_teen_program_ran_it() -> None:
    assert season_ran_teens_of_length(SESSIONS, "2-week") is True
    assert season_ran_teens_of_length(SESSIONS, "3-week") is False


@pytest.mark.asyncio
class TestAllSummer:
    async def test_overviews_length_charts_leave_out_quests_and_teens(self) -> None:
        result = await RegistrationService(_repo()).calculate_registration(2027, ALL_SUMMER)
        assert result.total_enrolled == 6
        [row] = result.by_session_length_by_session or []
        assert (row.length_category, row.total) == ("2-week", 3)
        assert [(s.session_cm_id, s.count) for s in row.sessions] == [(1, 2), (2, 1)]
        [genders] = result.by_gender_by_session_length or []
        assert (genders.length_category, genders.total) == ("2-week", 3)

    async def test_their_lists_hold_the_campers_the_bars_count(self) -> None:
        listed = await DrilldownService(_repo()).get_attendees_for_breakdown(
            year=2027, breakdown_type="session_length", breakdown_value="2-week", session_types=ALL_SUMMER
        )
        assert {a.person_id for a in listed} == {1, 2, 3}

    async def test_quests_alone_have_no_length_to_chart(self) -> None:
        result = await RegistrationService(_repo()).calculate_registration(2027, ["quest"])
        assert (result.total_enrolled, result.by_session_length_by_session, result.by_gender_by_session_length) == (
            1,
            [],
            [],
        )
