"""Forecast counts who was ENROLLED on a past day (owner, 2026-12-22), as the finance team's sheet does.

- A past date, and each earlier season, count by the day enrolled (``day_enrolled.py``), never by the application day.
  Today's own entry is the live enrolled count.
- Day 1 of an opening: everyone enrolled by the end of the day after it opened, when the office has approved the first
  day's sign-ups. Each earlier season is read at the same point of its own opening.
- New campers and boys, At Camp and Quests, this year against last at the same date.
"""

from collections.abc import Mapping
from dataclasses import dataclass, field
from datetime import date
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock

import pytest

from api.schemas.forecast import ForecastResponse
from api.services.forecast_service import ForecastService
from tests.unit.api.conftest import create_mock_session, wire_session_lineages

SESSION, QUEST, CIT = 1001, 1003, 1004
CANCELLED = 32
# Early opens 7 days after priority in 2027 and 6 days after it in 2026; Open 14 and 22
OPENINGS = {
    2027: {"priority_reg_date": "2026-11-03", "early_reg_date": "2026-11-10", "open_reg_date": "2026-11-17"},
    2026: {"priority_reg_date": "2025-11-12", "early_reg_date": "2025-11-18", "open_reg_date": "2025-12-04"},
    2025: {"priority_reg_date": "2024-11-12", "early_reg_date": "2024-11-18", "open_reg_date": "2024-12-04"},
}


def camper(
    pid: int,
    applied: str,
    status_day: str,
    *,
    sid: int = SESSION,
    status: int = 2,
    gender: str = "F",
) -> Any:
    return SimpleNamespace(
        person_id=pid,
        status_id=status,
        status="enrolled" if status == 2 else "cancelled",
        effective_date=f"{applied} 00:00:00.000Z",
        enrollment_date=f"{status_day} 20:00:00.000Z",
        expand={"session": SimpleNamespace(cm_id=sid), "person": SimpleNamespace(cm_id=pid, gender=gender)},
    )


@dataclass
class Seasons:
    campers: Mapping[int, list[Any]]
    charges: Mapping[int, dict[tuple[int, int], str]] = field(default_factory=dict)
    openings: Mapping[int, dict[str, str]] = field(default_factory=lambda: OPENINGS)
    history: list[tuple[int, int, str]] = field(default_factory=list)
    """Earlier summers: (person, season, session type)."""

    def service(self) -> ForecastService:
        repo = AsyncMock()
        sessions = {
            year: {
                sid: create_mock_session(
                    sid,
                    name,
                    year=year,
                    session_type=session_type,
                    start_date=f"{year}-06-15",
                    end_date=f"{year}-07-05",
                )
                for sid, name, session_type in (
                    (SESSION, "Session 1", "main"),
                    (QUEST, "Quest 1", "quest"),
                    (CIT, "Counselor In-Training", "scit"),
                )
            }
            for year in (2027, 2026, 2025)
        }

        async def fetch_sessions(year: int, types: Any = None) -> dict[int, Any]:
            return {k: s for k, s in sessions.get(year, {}).items() if types is None or s.session_type in types}

        async def live(year: int, status_filter: Any = None, **_: Any) -> list[Any]:
            return [] if status_filter else [c for c in self.campers.get(year, []) if c.status_id == 2]

        async def dated(year: int, **_: Any) -> list[Any]:
            return self.campers.get(year, [])

        async def dates(year: int, *, strict: bool = False) -> dict[str, str]:
            return self.openings.get(year, {})

        async def charges(year: int) -> dict[tuple[int, int], str]:
            return self.charges.get(year, {})

        async def history(person_ids: set[int], max_year: int) -> list[Any]:
            return [
                SimpleNamespace(
                    person_id=pid,
                    year=year,
                    expand={"session": create_mock_session(sid, "Earlier", year=year, session_type=stype)},
                )
                for sid, (pid, year, stype) in enumerate(self.history, start=5001)
                if pid in person_ids and year <= max_year
            ]

        repo.fetch_sessions.side_effect = fetch_sessions
        repo.fetch_attendees.side_effect = live
        repo.fetch_attendees_with_dates.side_effect = dated
        repo.fetch_registration_dates.side_effect = dates
        repo.fetch_first_charges.side_effect = charges
        repo.fetch_summer_enrollment_history.side_effect = history
        repo.fetch_budget_config.return_value = {}
        repo.fetch_session_prices.return_value = {}
        repo.fetch_bunk_plans.return_value = []
        repo.has_pre_anchor_enrollments.return_value = False
        wire_session_lineages(repo, sessions, ())
        return ForecastService(repo)

    async def forecast(self, **kwargs: Any) -> ForecastResponse:
        asked = {"year": 2027, "session_types": ["main", "quest", "scit"], "today": date(2026, 12, 22), **kwargs}
        return await self.service().calculate_forecast(**asked)


@pytest.mark.asyncio
class TestAPastDateCountsEnrolled:
    async def test_this_year_an_applicant_waits_for_the_day_they_were_enrolled(self) -> None:
        seasons = Seasons({2027: [camper(1, "2026-11-03", "2026-11-09"), camper(2, "2026-11-03", "2026-11-10")]})

        result = await seasons.forecast(day_offset=6)  # Nov 9

        assert result.sessions[0].enrolled == 1
        assert result.section_totals["camp"].enrolled == 1

    async def test_a_camper_who_left_counts_from_their_first_charge_until_the_day_they_left(self) -> None:
        seasons = Seasons(
            {2027: [camper(1, "2026-11-03", "2026-11-20", status=CANCELLED)]},
            {2027: {(1, SESSION): "2026-11-05 20:00:00.000Z"}},
        )

        counts = [(await seasons.forecast(day_offset=d)).sessions[0].enrolled for d in (1, 2, 16, 17)]

        assert counts == [0, 1, 1, 0]  # Nov 4, 5, 19 and 20

    async def test_boys_girls_and_teen_programs_follow_the_same_day(self) -> None:
        seasons = Seasons(
            {
                2027: [
                    camper(1, "2026-11-03", "2026-11-05", gender="M"),
                    camper(2, "2026-11-03", "2026-11-05"),
                    camper(3, "2026-11-03", "2026-11-25", gender="M"),
                    camper(4, "2026-11-03", "2026-11-05", sid=CIT, gender="M"),
                    camper(5, "2026-11-03", "2026-11-25", sid=CIT),
                ]
            }
        )

        result = await seasons.forecast(day_offset=6)
        by_type = {s.session_type: s for s in result.sessions}

        assert (by_type["main"].enrolled, by_type["main"].enrolled_boys, by_type["main"].enrolled_girls) == (2, 1, 1)
        assert (by_type["scit"].enrolled, by_type["scit"].enrolled_boys, by_type["scit"].enrolled_girls) == (1, 1, 0)
        assert by_type["main"].waitlisted is None
        assert by_type["scit"].waitlisted is None

    @pytest.mark.parametrize("read", [{"day_offset": 6}, {"today": date(2026, 11, 9)}])
    async def test_both_earlier_seasons_count_enrolled_too(self, read: dict[str, Any]) -> None:
        """A past week, and today's own entry, compare with who was enrolled on that day of each season before."""
        seasons = Seasons(
            {
                2026: [camper(1, "2025-11-12", "2025-11-18"), camper(2, "2025-11-12", "2025-11-19")],
                2025: [camper(n, "2024-11-12", "2024-11-18") for n in (1, 2)] + [camper(3, "2024-11-12", "2024-11-25")],
            }
        )

        result = await seasons.forecast(**read)

        assert (result.sessions[0].prior_year_count, result.sessions[0].two_year_prior_count) == (1, 2)

    async def test_todays_entry_is_the_live_count(self) -> None:
        """Whatever its dates say: a record saved after today's camp day began is enrolled all the same."""
        seasons = Seasons({2027: [camper(1, "2026-11-03", "2026-12-23")]})

        assert (await seasons.forecast()).sessions[0].enrolled == 1

    async def test_after_the_season_last_years_final_still_compares(self) -> None:
        seasons = Seasons({2026: [camper(1, "2025-11-12", "2026-05-01"), camper(2, "2025-11-12", "2026-05-01")]})

        result = await seasons.forecast(today=date(2027, 9, 1))

        assert (result.prior_basis, result.sessions[0].prior_year_count) == ("final", 2)


@pytest.mark.asyncio
class TestDayOneOptions:
    async def options(self, today: date, openings: Any = OPENINGS, year: int = 2027) -> list[tuple[Any, str, int]]:
        found = await Seasons({}, openings=openings).service().get_week_options(year, today=today)
        return [(o.opening, o.label, o.day_offset) for o in found if o.opening]

    async def order(self, year: int, today: date, openings: Any = OPENINGS) -> list[str]:
        """The list top to bottom, newest first, each entry by its opening or its week."""
        found = await Seasons({}, openings=openings).service().get_week_options(year, today=today)
        return ["today" if o.is_today else o.opening or f"week {o.week_number}" for o in found]

    async def test_each_sits_between_the_week_before_it_and_its_own_week(self) -> None:
        """Owner, 2026-12-22: "early day 1 comes after the full week preceding it, then early week as normal"."""
        assert await self.order(2027, date(2026, 11, 26)) == [
            "today", "week 3", "open", "week 2", "early", "week 1", "priority",
        ]  # fmt: skip

    async def test_an_opening_late_in_a_week_still_sits_by_its_date(self) -> None:
        """Early opened on week 1's last day, so its Day 1 ends the day after that week does."""
        order = await self.order(2026, date(2025, 12, 12))
        assert order == ["today", "week 4", "open", "week 3", "week 2", "early", "week 1", "priority"]

    async def test_a_week_that_ends_on_the_same_day_comes_above_it(self) -> None:
        openings = {2027: {"priority_reg_date": "2026-11-03", "early_reg_date": "2026-11-08"}}
        assert await self.order(2027, date(2026, 11, 12), openings) == ["today", "week 1", "early", "priority"]

    async def test_one_for_each_opening_newest_first(self) -> None:
        assert await self.options(date(2026, 12, 22)) == [
            ("open", "Open Day 1 · Nov 17 (approved Nov 18)", 15),
            ("early", "Early Day 1 · Nov 10 (approved Nov 11)", 8),
            ("priority", "Priority Day 1 · Nov 3 (approved Nov 4)", 1),
        ]

    async def test_an_opening_is_offered_from_the_day_after_it(self) -> None:
        assert [o[0] for o in await self.options(date(2026, 11, 10))] == ["priority"]
        assert [o[0] for o in await self.options(date(2026, 11, 11))] == ["early", "priority"]

    async def test_a_season_with_no_such_opening_does_not_offer_it(self) -> None:
        openings = {2027: {"early_reg_date": "2026-11-10", "open_reg_date": "2026-11-17"}}
        assert [o[0] for o in await self.options(date(2026, 12, 22), openings)] == ["open", "early"]

    async def test_a_past_season_has_them_too(self) -> None:
        found = await self.options(date(2026, 12, 22), year=2026)
        assert [o[1] for o in found] == [
            "Open Day 1 · Dec 4 (approved Dec 5)",
            "Early Day 1 · Nov 18 (approved Nov 19)",
            "Priority Day 1 · Nov 12 (approved Nov 13)",
        ]


@pytest.mark.asyncio
class TestDayOneRead:
    async def test_everyone_enrolled_by_the_end_of_the_day_after_the_opening(self) -> None:
        """A running total: Early Day 1 holds Priority's campers too."""
        seasons = Seasons(
            {
                2027: [
                    camper(1, "2026-11-03", "2026-11-04"),
                    camper(2, "2026-11-10", "2026-11-11"),
                    camper(3, "2026-11-10", "2026-11-12"),
                ]
            }
        )

        counts = {o: await seasons.forecast(opening=o) for o in ("priority", "early", "open")}

        assert {o: r.sessions[0].enrolled for o, r in counts.items()} == {"priority": 1, "early": 2, "open": 3}
        assert {o: r.as_of_date for o, r in counts.items()} == {
            "priority": "2026-11-04",
            "early": "2026-11-11",
            "open": "2026-11-18",
        }

    async def test_each_earlier_season_is_read_at_its_own_opening(self) -> None:
        """2026's Open came 22 days after priority, not 14: day 15 of 2026 would be the wrong day."""
        days = ("2025-11-27", "2025-12-05", "2025-12-06")
        older = ("2024-11-27", "2024-12-05", "2024-12-05", "2024-12-06")
        seasons = Seasons(
            {
                2026: [camper(i, "2025-11-12", day) for i, day in enumerate(days)],
                2025: [camper(i, "2024-11-12", day) for i, day in enumerate(older)],
            }
        )

        result = await seasons.forecast(opening="open")

        assert (result.sessions[0].prior_year_count, result.sessions[0].two_year_prior_count) == (2, 3)
        assert (result.opening, result.prior_as_of_date) == ("open", "2025-12-05")
        assert (result.prior_basis, result.day_offset) == ("same_point", 15)
        assert result.prior_day_offset is None  # no one registration day: each season has its own

    async def test_it_never_reads_through_the_next_day(self) -> None:
        """Priority Day 1 is day 1, and in this season day 1 is also the day early opened."""
        openings = {**OPENINGS, 2027: {"priority_reg_date": "2026-11-03", "early_reg_date": "2026-11-04"}}
        seasons = Seasons({2026: [camper(1, "2025-11-12", "2025-11-14")]}, openings=openings)

        assert (await seasons.forecast(opening="priority")).sessions[0].prior_year_count == 0

    async def test_a_season_without_that_opening_has_no_comparison(self) -> None:
        openings = {**OPENINGS, 2026: {"priority_reg_date": "2025-11-12"}}
        seasons = Seasons({2026: [camper(1, "2025-11-12", "2025-11-13")]}, openings=openings)

        result = await seasons.forecast(opening="early")

        assert (result.sessions[0].prior_year_count, result.prior_as_of_date) == (None, None)

    async def test_an_opening_the_season_does_not_have_is_an_error(self) -> None:
        with pytest.raises(ValueError, match="No early registration date"):
            await Seasons({}, openings={2027: {"priority_reg_date": "2026-11-03"}}).forecast(opening="early")


@pytest.mark.asyncio
class TestNewCampersAndBoys:
    SEASONS = Seasons(
        {
            2027: [
                camper(1, "2026-11-03", "2026-11-04", gender="M"),  # new
                camper(2, "2026-11-03", "2026-11-04"),  # was at camp in 2026
                camper(3, "2026-11-03", "2026-11-04", gender="M"),  # only at a Family Camp before: new
                camper(4, "2026-11-03", "2026-12-20", gender="M"),  # new, enrolled later
                camper(5, "2026-11-03", "2026-11-04", sid=QUEST, gender="M"),  # new to camp
                camper(6, "2026-11-03", "2026-11-04", sid=CIT, gender="M"),
            ],
            2026: [
                camper(2, "2025-11-12", "2025-11-13"),  # her first summer
                camper(7, "2025-11-12", "2025-11-13", gender="M"),  # was at camp in 2024
                camper(8, "2025-11-12", "2026-02-01", gender="M"),
                camper(9, "2025-11-12", "2025-11-13", sid=QUEST),
            ],
        },
        history=[(2, 2026, "main"), (3, 2026, "family"), (7, 2024, "embedded"), (9, 2025, "quest")],
    )

    async def test_each_section_this_year_and_last_at_the_same_date(self) -> None:
        result = await self.SEASONS.forecast(day_offset=6)

        assert {k: v.model_dump() for k, v in (result.new_and_boys or {}).items()} == {
            "camp": {"new": 2, "prior_new": 1, "boys": 2, "prior_boys": 1},
            "quest": {"new": 1, "prior_new": 0, "boys": 1, "prior_boys": 0},
        }

    async def test_todays_entry_counts_live(self) -> None:
        result = await self.SEASONS.forecast()

        assert result.new_and_boys is not None
        assert (result.new_and_boys["camp"].new, result.new_and_boys["camp"].boys) == (3, 3)

    async def test_no_last_year_leaves_its_side_blank(self) -> None:
        seasons = Seasons({2027: [camper(1, "2026-11-03", "2026-11-04")]}, openings={2027: OPENINGS[2027]})

        result = await seasons.forecast(day_offset=6)

        assert result.new_and_boys is not None
        assert result.new_and_boys["camp"].model_dump() == {"new": 1, "prior_new": None, "boys": 0, "prior_boys": None}

    @pytest.mark.parametrize("pick", [{"session_cm_id": SESSION}, {"duration": "3-week"}])
    async def test_one_session_or_length_has_none(self, pick: dict[str, Any]) -> None:
        assert (await self.SEASONS.forecast(**pick)).new_and_boys is None

    async def test_only_the_sections_in_view(self) -> None:
        result = await self.SEASONS.forecast(session_types=["quest"])
        assert list(result.new_and_boys or {}) == ["quest"]
        assert (await self.SEASONS.forecast(session_types=["scit"])).new_and_boys is None
