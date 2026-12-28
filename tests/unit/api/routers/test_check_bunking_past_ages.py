"""Check Bunking reads a past season's ages on the day the board reads them: the session's first day.

It read them today, so for a finished summer the board and Check Bunking named different cabins for too wide an age
spread (release check finding `age-spread-two-answers`). This season and a coming one still read today's age.

The two campers are 24 months apart (allowed) on most days and 25 (flagged) from the 10th to the 19th of a month,
when one has had this month's birthday and the other has not. So the count says which day was read.
"""

from __future__ import annotations

from datetime import UTC, datetime
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from api.routers.validation import validate_bunking
from api.schemas import ValidateBunkingRequest

SESSION = 9100002
OLDER = ("Tariq", "Castellanos", "2012-06-10")
YOUNGER = ("Jasper", "Delacroix", "2014-06-20")

LATE_DECEMBER = datetime(2026, 12, 27, 20, tzinfo=UTC)
LAST_MINUTE_OF_2026 = datetime(2027, 1, 1, 7, 59, tzinfo=UTC)  # West Coast
FIRST_MINUTE_OF_2027 = datetime(2027, 1, 1, 8, 0, tzinfo=UTC)


class FakePB:
    """One session with everybody in cabin B-3."""

    def __init__(self, year: int, start_date: str, campers: list[tuple[str, str, str]]) -> None:
        session = SimpleNamespace(id="s1", cm_id=SESSION, name="Session A", year=year, start_date=start_date)
        cabin = SimpleNamespace(id="b3", cm_id=20003, name="B-3", gender="M")
        people = [
            SimpleNamespace(id=f"pe{i}", cm_id=5000 + i, first_name=f, last_name=la, grade=6, gender="M", birthdate=b)
            for i, (f, la, b) in enumerate(campers)
        ]
        self.rows: dict[str, list[Any]] = {
            "bunks": [cabin],
            "bunk_plans": [SimpleNamespace(id="p1", expand={"bunk": cabin, "session": session})],
            "attendees": [
                SimpleNamespace(id=f"at{p.cm_id}", person_id=p.cm_id, expand={"session": session}) for p in people
            ],
            "persons": people,
            "bunk_assignments": [
                SimpleNamespace(
                    id=f"as{p.cm_id}",
                    year=year,
                    is_manual=False,
                    expand={"person": p, "session": session, "bunk": cabin},
                )
                for p in people
            ],
            "camp_sessions": [session],
        }

    def collection(self, name: str) -> Any:
        return SimpleNamespace(get_full_list=lambda batch=None, query_params=None: list(self.rows.get(name, [])))


async def check_bunking(
    now: datetime, year: int, first_day: str, campers: list[tuple[str, str, str]]
) -> list[dict[str, Any]]:
    ctx = SimpleNamespace(
        session_pb_id="s1",
        session_cm_id=SESSION,
        session_name="Session A",
        session_type="main",
        year=year,
        related_session_ids=[SESSION],
        session_pb_id_filter='session = "s1"',
        session_id_filter=f"session_id = {SESSION}",
    )
    unread = AsyncMock(side_effect=RuntimeError("not under test"))
    with (
        patch("bunking.camp_time._utcnow", return_value=now),
        # A session's first day is stored as West Coast midnight in UTC.
        patch("api.routers.validation.pb", FakePB(year, f"{first_day} 07:00:00.000Z", campers)),
        patch("api.routers.validation.build_session_context", AsyncMock(return_value=ctx)),
        patch("api.routers.validation.fetch_session_data_v2", unread),
        patch("api.routers.validation.load_session_lineages", unread),
        patch("api.routers.validation.fetch_prior_year_bunking", AsyncMock(return_value=[])),
    ):
        result = await validate_bunking(ValidateBunkingRequest(session_cm_id=SESSION, year=year), user=MagicMock())
    issues: list[dict[str, Any]] = result["issues"]
    return issues


async def spreads(now: datetime, year: int, first_day: str) -> list[int]:
    issues = await check_bunking(now, year, first_day, [OLDER, YOUNGER])
    return [i["details"]["age_spread_months"] for i in issues if i["type"] == "age_spread_warning"]


@pytest.mark.asyncio
async def test_a_past_season_is_read_on_the_sessions_first_day() -> None:
    assert await spreads(LATE_DECEMBER, 2025, "2025-06-15") == [25]


@pytest.mark.asyncio
async def test_a_cabin_too_far_apart_only_today_is_not_named_for_a_past_season() -> None:
    assert await spreads(datetime(2026, 12, 15, 20, tzinfo=UTC), 2025, "2025-06-25") == []


@pytest.mark.asyncio
async def test_a_season_is_past_from_january_1_on_the_west_coast() -> None:
    assert await spreads(LAST_MINUTE_OF_2026, 2026, "2026-06-15") == []
    assert await spreads(FIRST_MINUTE_OF_2027, 2026, "2026-06-15") == [25]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("now", "first_day", "expected"),
    [
        (LATE_DECEMBER, "2027-06-15", []),  # still a coming season
        (datetime(2027, 3, 15, 20, tzinfo=UTC), "2027-06-25", [25]),  # the season now running
    ],
)
async def test_this_season_and_a_coming_one_still_read_todays_age(
    now: datetime, first_day: str, expected: list[int]
) -> None:
    assert await spreads(now, 2027, first_day) == expected


@pytest.mark.asyncio
async def test_a_birthdate_after_the_first_day_is_wrong_not_missing() -> None:
    """The board counts it as 0, so the cabin is still flagged (`shownAge` in frontend/src/utils/displayAge.ts)."""
    issues = await check_bunking(LATE_DECEMBER, 2025, "2025-06-15", [OLDER, ("Cedric", "Lomax", "2025-09-01")])

    assert [i["details"]["age_spread_months"] for i in issues if i["type"] == "age_spread_warning"] == [156]
    assert [i for i in issues if i["type"] == "missing_birthdate"] == []
