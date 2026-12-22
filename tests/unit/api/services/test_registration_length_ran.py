"""A session length a season did not run reads as no program, never as a loss or a gain (Overview, Geographic).

``calculate_registration(..., duration=...)`` says ``length_not_run`` when the season has no camp session of that length
with campers in it or still listed in CampMinder, by the rule Today uses (``compare_length``). Teen programs are not in a
length, so a length only they run is not run. With no length asked for nothing changes.
"""

from dataclasses import dataclass
from typing import Any
from unittest.mock import AsyncMock

import pytest

from api.services.registration_service import RegistrationService

YEAR = 2026


@dataclass
class _Session:
    cm_id: int
    name: str
    session_type: str = "main"
    parent_id: int | None = None
    start_date: str | None = "2026-06-15"
    end_date: str | None = "2026-07-05"  # 20 days: a 3-week session
    retired_at: str = ""


@dataclass
class _Person:
    person_id: int
    gender: str | None = "F"
    grade: int | None = 5
    years_at_camp: int | None = 1
    school: str | None = None
    address: dict[str, Any] | None = None
    household_id: int | None = None
    normalized_school: str | None = None
    normalized_city: str | None = None
    address_city: str | None = None
    normalized_congregation: str | None = None


@dataclass
class _Att:
    person_id: int
    status: str
    status_id: int
    expand: dict[str, Any]
    effective_date: str = "2026-01-10"
    enrollment_date: str = "2026-01-10"


THREE_WEEK = _Session(1, "Session A")
TWO_AND_A_HALF = _Session(2, "Session B", start_date="2026-07-08", end_date="2026-07-23")  # 15 days
TEEN_TWO_AND_A_HALF = _Session(3, "Teen program", session_type="tli", start_date="2026-07-08", end_date="2026-07-23")
GONE = _Session(4, "Old session", start_date="2026-07-08", end_date="2026-07-23", retired_at="2026-11-03 00:00:00.000Z")


def _repo(sessions: list[_Session], campers: dict[int, int]) -> AsyncMock:
    """``campers``: session cm_id -> how many enrolled campers it holds."""
    by_id = {s.cm_id: s for s in sessions}
    enrolled = []
    pid = 0
    for sid, n in campers.items():
        for _ in range(n):
            pid += 1
            enrolled.append(_Att(pid, "enrolled", 2, {"session": by_id[sid]}))
    repo = AsyncMock()

    async def fetch_attendees(year: int, status_filter: Any = None, expand_person: bool = False) -> list[Any]:
        wanted = status_filter[0] if isinstance(status_filter, list) else (status_filter or "enrolled")
        return enrolled if wanted == "enrolled" else []

    async def fetch_sessions(year: int, session_types: list[str] | None = None) -> dict[int, Any]:
        return {s.cm_id: s for s in sessions if session_types is None or s.session_type in session_types}

    repo.fetch_attendees.side_effect = fetch_attendees
    repo.fetch_sessions.side_effect = fetch_sessions
    repo.fetch_persons.return_value = {i: _Person(i) for i in range(1, pid + 2)}
    repo.fetch_summer_enrollment_history.return_value = []
    repo.fetch_bunk_plans.return_value = []
    repo.fetch_capacity_config.return_value = 12
    return repo


AT_CAMP = ["main", "embedded", "ag"]


async def _ask(sessions: list[_Session], campers: dict[int, int], duration: str | None) -> Any:
    return await RegistrationService(_repo(sessions, campers)).calculate_registration(
        YEAR, session_types=AT_CAMP, duration=duration
    )


class TestLengthNotRun:
    @pytest.mark.asyncio
    async def test_a_length_no_session_has_is_not_run(self) -> None:
        result = await _ask([THREE_WEEK], {1: 2}, "2.5-week")
        assert result.length_not_run is True
        assert result.total_enrolled == 0

    @pytest.mark.asyncio
    async def test_a_length_with_campers_is_run(self) -> None:
        result = await _ask([THREE_WEEK, TWO_AND_A_HALF], {1: 2, 2: 3}, "2.5-week")
        assert result.length_not_run is False
        assert result.total_enrolled == 3

    @pytest.mark.asyncio
    async def test_a_session_that_runs_with_nobody_in_it_yet_is_run(self) -> None:
        result = await _ask([THREE_WEEK, TWO_AND_A_HALF], {1: 2}, "2.5-week")
        assert result.length_not_run is False
        assert result.total_enrolled == 0

    @pytest.mark.asyncio
    async def test_a_session_campminder_dropped_with_nobody_in_it_did_not_run(self) -> None:
        result = await _ask([THREE_WEEK, GONE], {1: 2}, "2.5-week")
        assert result.length_not_run is True

    @pytest.mark.asyncio
    async def test_a_teen_program_is_not_a_session_of_the_length(self) -> None:
        result = await _ask([THREE_WEEK, TEEN_TWO_AND_A_HALF], {1: 2, 3: 4}, "2.5-week")
        assert result.length_not_run is True
        assert result.total_enrolled == 0

    @pytest.mark.asyncio
    async def test_no_length_asked_for_is_never_not_run(self) -> None:
        result = await _ask([THREE_WEEK], {1: 2}, None)
        assert result.length_not_run is False
        assert result.total_enrolled == 2
        empty = await _ask([], {}, None)
        assert empty.length_not_run is False


class TestLengthOnlyTeensRan:
    """With no camp session of the length, a teen program that long is said apart: "No camp session of 2.5 weeks"
    (``length_teens_only``), never a plain no program. Teens are still not counted in the length."""

    @pytest.mark.asyncio
    async def test_a_length_only_a_teen_program_ran_says_so(self) -> None:
        inside = _Session(
            6, "Teen program", session_type="tli", start_date="2026-06-20", end_date="2026-07-05"
        )  # 16 days
        result = await _ask([THREE_WEEK, inside], {1: 2, 6: 4}, "2.5-week")
        assert (result.length_not_run, result.length_teens_only) == (True, True)
        assert result.total_enrolled == 0

    @pytest.mark.asyncio
    async def test_a_length_nobody_ran_is_the_plain_no_program(self) -> None:
        result = await _ask([THREE_WEEK, TEEN_TWO_AND_A_HALF], {1: 2, 3: 4}, "1-week")
        assert (result.length_not_run, result.length_teens_only) == (True, False)

    @pytest.mark.asyncio
    async def test_a_camp_session_of_the_length_is_never_teens_only(self) -> None:
        result = await _ask([TWO_AND_A_HALF, TEEN_TWO_AND_A_HALF], {2: 1, 3: 4}, "2.5-week")
        assert (result.length_not_run, result.length_teens_only) == (False, False)

    @pytest.mark.asyncio
    async def test_a_teen_program_campminder_dropped_does_not_count(self) -> None:
        gone_teen = _Session(
            5,
            "Old teen",
            session_type="tli",
            start_date="2026-07-08",
            end_date="2026-07-23",
            retired_at="2026-11-03 00:00:00.000Z",
        )
        result = await _ask([THREE_WEEK, gone_teen], {1: 2}, "2.5-week")
        assert (result.length_not_run, result.length_teens_only) == (True, False)

    @pytest.mark.asyncio
    async def test_no_length_asked_for_is_never_teens_only(self) -> None:
        assert (await _ask([THREE_WEEK, TEEN_TWO_AND_A_HALF], {1: 2}, None)).length_teens_only is False
