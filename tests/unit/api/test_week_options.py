"""Tests for get_week_options in ForecastService.

Week options generate a list of Week 1 through today from the registration
anchor date with 1-based numbering, date ranges, and tier suffixes.
Used for rekeying the forecast page from calendar-date snapshots to
week-relative offsets.
"""

from datetime import date, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from api.schemas.forecast import WeekOption
from api.services.forecast_service import ForecastService


def weekly(options: list[WeekOption]) -> list[WeekOption]:
    """The weekly options and Today. Day 1 of each opening sits among them (test_forecast_enrolled_days.py), and Final
    after them (TestWeekOptionsFinal)."""
    return [o for o in options if o.opening is None and not o.is_final]


@pytest.fixture
def mock_repository():
    """Create a mock MetricsRepository with default empty returns."""
    repo = AsyncMock()
    repo.fetch_registration_dates = AsyncMock(return_value={})
    repo.has_pre_anchor_enrollments = AsyncMock(return_value=False)
    repo.fetch_attendees = AsyncMock(return_value=[])
    return repo


@pytest.fixture
def service(mock_repository):
    """Create a ForecastService with mock repository."""
    return ForecastService(mock_repository)


class TestWeekOptionModel:
    """Test WeekOption Pydantic model construction."""

    def test_week_option_fields(self):
        """WeekOption can be constructed with all required fields."""
        opt = WeekOption(
            week_number=5,
            day_offset=37,
            label="Week 5 · Nov 19",
            is_today=False,
        )
        assert opt.week_number == 5
        assert opt.day_offset == 37
        assert opt.label == "Week 5 · Nov 19"
        assert opt.is_today is False


class TestWeekOptionsEmpty:
    """Test edge cases that return empty lists."""

    @pytest.mark.asyncio
    async def test_empty_when_no_reg_dates(self, service, mock_repository):
        """No registration dates configured returns empty list."""
        mock_repository.fetch_registration_dates.return_value = {}

        result = await service.get_week_options(year=2026, today=date(2026, 3, 10))

        assert result == []

    @pytest.mark.asyncio
    async def test_before_priority_reg_returns_empty(self, service, mock_repository):
        """Today before anchor date returns empty list."""
        mock_repository.fetch_registration_dates.return_value = {
            "priority_reg_date": "2025-10-15",
        }

        result = await service.get_week_options(year=2026, today=date(2025, 10, 1))

        assert result == []


class TestWeekOptionsBasic:
    """Test basic week option generation."""

    @pytest.mark.asyncio
    async def test_week_1_is_priority_reg(self, service, mock_repository):
        """Week 1 exists and has '(Priority Reg)' suffix in label."""
        mock_repository.fetch_registration_dates.return_value = {
            "priority_reg_date": "2025-10-15",
        }

        # 10 days after anchor — within Week 2, so Today + Week 2 + Week 1
        result = weekly(await service.get_week_options(year=2026, today=date(2025, 10, 25)))

        # Week 1 should be in the list with Priority Reg suffix
        week_1 = [o for o in result if o.week_number == 1 and not o.is_today]
        assert len(week_1) == 1
        assert "(Priority Reg)" in week_1[0].label

    @pytest.mark.asyncio
    async def test_today_is_first_entry(self, service, mock_repository):
        """Today is always the first entry in the list, with is_today=True."""
        mock_repository.fetch_registration_dates.return_value = {
            "priority_reg_date": "2025-10-15",
        }

        result = await service.get_week_options(year=2026, today=date(2025, 11, 19))

        assert len(result) > 0
        assert result[0].is_today is True

    @pytest.mark.asyncio
    async def test_today_uses_exact_day_offset(self, service, mock_repository):
        """Today's day_offset is exact days since anchor, not snapped to week."""
        mock_repository.fetch_registration_dates.return_value = {
            "priority_reg_date": "2025-10-15",  # Wednesday
        }

        # 37 days after anchor (Oct 15 + 37 = Nov 21)
        today = date(2025, 11, 21)
        result = await service.get_week_options(year=2026, today=today)

        today_entry = result[0]
        assert today_entry.is_today is True
        assert today_entry.day_offset == 37  # exact days, not 35 (5*7)

    @pytest.mark.asyncio
    async def test_weekly_entries_between_week1_and_today(self, service, mock_repository):
        """Correct count and ordering of weekly entries between Week 1 and today."""
        mock_repository.fetch_registration_dates.return_value = {
            "priority_reg_date": "2025-10-15",  # Wednesday
        }

        # 23 days after anchor (mid-Week 4 in 1-based: 23 // 7 + 1 = 4)
        # Oct 15 + 23 days = Nov 7
        today = date(2025, 11, 7)
        result = weekly(await service.get_week_options(year=2026, today=today))

        # Today (day 23, mid-week 4) + Week 3 + Week 2 + Week 1 = 4 entries
        # Week 4 boundary not included separately; today IS week 4
        assert len(result) == 4

        # First is today (newest)
        assert result[0].is_today is True

        # Then descending completed week numbers (1-based)
        assert result[1].week_number == 3
        assert result[2].week_number == 2
        assert result[3].week_number == 1

        # All non-today entries have is_today=False
        for entry in result[1:]:
            assert entry.is_today is False

    @pytest.mark.asyncio
    async def test_today_on_week_boundary_no_duplicate(self, service, mock_repository):
        """When today falls exactly on a week boundary, no duplicate entry."""
        mock_repository.fetch_registration_dates.return_value = {
            "priority_reg_date": "2025-10-15",
        }

        # Exactly 21 days after anchor = Week 4 boundary (1-based: day 21 // 7 + 1 = 4)
        # Oct 15 + 21 = Nov 5
        today = date(2025, 11, 5)
        result = weekly(await service.get_week_options(year=2026, today=today))

        # Today IS Week 4, so: Today/Week4 + Week 3 + Week 2 + Week 1 = 4 entries
        assert len(result) == 4

        # Today entry should be labeled as its week AND marked is_today
        assert result[0].is_today is True
        assert result[0].week_number == 4
        assert result[0].day_offset == 21  # exact week boundary

        # No other entry should have week_number=4
        other_week4 = [o for o in result[1:] if o.week_number == 4]
        assert len(other_week4) == 0


class TestWeekOptionsFallback:
    """Test registration date fallback logic."""

    @pytest.mark.asyncio
    async def test_falls_back_to_early_reg_date(self, service, mock_repository):
        """Uses early_reg_date when priority_reg_date is missing."""
        mock_repository.fetch_registration_dates.return_value = {
            "early_reg_date": "2025-11-05",
        }

        # 10 days after early anchor
        today = date(2025, 11, 15)
        result = weekly(await service.get_week_options(year=2026, today=today))

        assert len(result) > 0
        # Week 1 should exist (1-based)
        week_1 = [o for o in result if o.week_number == 1]
        assert len(week_1) == 1

        # Day offset for today = 10
        assert result[0].is_today is True
        assert result[0].day_offset == 10


class TestWeekOptionsLabels:
    """Test label formatting."""

    @pytest.mark.asyncio
    async def test_today_label_includes_today_suffix(self, service, mock_repository):
        """Today's label includes 'Today'."""
        mock_repository.fetch_registration_dates.return_value = {
            "priority_reg_date": "2025-10-15",
        }

        result = await service.get_week_options(year=2026, today=date(2025, 10, 18))

        today_entry = result[0]
        assert "Today" in today_entry.label

    @pytest.mark.asyncio
    async def test_week_1_label_includes_priority_reg(self, service, mock_repository):
        """Week 1's label includes '(Priority Reg)'."""
        mock_repository.fetch_registration_dates.return_value = {
            "priority_reg_date": "2025-10-15",
        }

        # Far enough to have Week 1 as a separate entry
        result = weekly(await service.get_week_options(year=2026, today=date(2025, 11, 19)))

        week_1_entries = [o for o in result if o.week_number == 1 and not o.is_today]
        assert len(week_1_entries) == 1
        assert "(Priority Reg)" in week_1_entries[0].label

    @pytest.mark.asyncio
    async def test_label_date_format(self, service, mock_repository):
        """Labels use 'Mon D' format (e.g., 'Oct 15', not 'Oct 05')."""
        mock_repository.fetch_registration_dates.return_value = {
            "priority_reg_date": "2025-10-15",
        }

        result = weekly(await service.get_week_options(year=2026, today=date(2025, 11, 3)))

        # Week 1 label should contain "Oct 15" (1-based, anchor week)
        week_1 = next(o for o in result if o.week_number == 1)
        assert "Oct 15" in week_1.label


class TestWeekOptionsPastSeason:
    """Test that past seasons cap at SEASON_WEEKS instead of extending to today."""

    @pytest.mark.asyncio
    async def test_past_season_caps_at_season_weeks(self, service, mock_repository):
        """Past season (today > anchor + 41 weeks) caps week options at SEASON_WEEKS."""
        mock_repository.fetch_registration_dates.return_value = {
            "priority_reg_date": "2023-11-07",  # 2024 season anchor
        }

        # "Today" is far past the 2024 season end (41 weeks = 287 days after anchor)
        # 2023-11-07 + 287 = 2024-08-20 season end
        # Using 2026-03-24 as "today" — well past the season
        result = await service.get_week_options(year=2024, today=date(2026, 3, 24))

        # Should cap at SEASON_WEEKS, not extend to today
        assert len(result) > 0
        max_week = max(o.week_number for o in result)
        assert max_week == 41  # SEASON_WEEKS

    @pytest.mark.asyncio
    async def test_past_season_has_no_today_entry(self, service, mock_repository):
        """Past season should have no is_today=True entry."""
        mock_repository.fetch_registration_dates.return_value = {
            "priority_reg_date": "2023-11-07",
        }

        result = await service.get_week_options(year=2024, today=date(2026, 3, 24))

        today_entries = [o for o in result if o.is_today]
        assert len(today_entries) == 0

    @pytest.mark.asyncio
    async def test_past_season_first_entry_is_last_week(self, service, mock_repository):
        """Past season's first entry should be the final week (descending order)."""
        mock_repository.fetch_registration_dates.return_value = {
            "priority_reg_date": "2023-11-07",
        }

        result = weekly(await service.get_week_options(year=2024, today=date(2026, 3, 24)))

        assert result[0].week_number == 41
        assert result[0].is_today is False

    @pytest.mark.asyncio
    async def test_past_season_total_entries_equals_season_weeks(self, service, mock_repository):
        """Past season returns exactly SEASON_WEEKS entries (Week 1 through 41)."""
        mock_repository.fetch_registration_dates.return_value = {
            "priority_reg_date": "2023-11-07",
        }

        result = weekly(await service.get_week_options(year=2024, today=date(2026, 3, 24)))

        assert len(result) == 41
        # Verify descending order
        week_numbers = [o.week_number for o in result]
        assert week_numbers == list(range(41, 0, -1))

    @pytest.mark.asyncio
    async def test_current_season_still_has_today(self, service, mock_repository):
        """Current season (today within season window) still shows Today entry."""
        mock_repository.fetch_registration_dates.return_value = {
            "priority_reg_date": "2025-11-12",  # 2026 season anchor
        }

        # 19 weeks into the current season
        result = await service.get_week_options(year=2026, today=date(2026, 3, 24))

        today_entries = [o for o in result if o.is_today]
        assert len(today_entries) == 1


@pytest.mark.asyncio
class TestWeekOptionsFinal:
    """Ruling 227 (owner, 2026-12-27): one last choice, Final, for the sign-ups after the last week."""

    ANCHOR = date(2025, 11, 12)
    LAST_DAY = date(2026, 8, 25)  # the end of week 41

    async def options(self, service: ForecastService, repo: AsyncMock, today: date) -> list[WeekOption]:
        repo.fetch_registration_dates.return_value = {"priority_reg_date": self.ANCHOR.isoformat()}
        return await service.get_week_options(year=2026, today=today)

    async def test_it_is_the_last_choice_once_the_weeks_have_run_out(self, service, mock_repository):
        mock_repository.has_pre_anchor_enrollments.return_value = True
        found = await self.options(service, mock_repository, date(2026, 12, 27))

        assert [o.label for o in found if o.is_final] == ["Final"]
        assert found[-1].is_final
        assert found[-2].week_number == 0
        assert not found[-1].is_today

    async def test_it_takes_over_the_day_after_today_goes(self, service, mock_repository):
        last = await self.options(service, mock_repository, self.LAST_DAY)
        after = await self.options(service, mock_repository, self.LAST_DAY + timedelta(days=1))

        assert (last[0].is_today, any(o.is_final for o in last)) == (True, False)
        assert (after[0].is_today, any(o.is_final for o in after)) == (False, True)

    async def test_no_week_changes_with_it(self, service, mock_repository):
        found = await self.options(service, mock_repository, date(2026, 12, 27))

        assert [(o.week_number, o.day_offset) for o in weekly(found)] == [(n, n * 7 - 1) for n in range(41, 0, -1)]


def enrolled_in(session_type: str, start_date: str) -> SimpleNamespace:
    """Someone with a place in a session of this type, starting then."""
    session = SimpleNamespace(cm_id=9100001, session_type=session_type, start_date=start_date)
    return SimpleNamespace(person_id=9200001, status_id=2, expand={"session": session})


@pytest.mark.asyncio
class TestWeeksToTheLastProgram:
    """Question 260 (owner, 2026-12-27): the weeks go on to the start of the season's last program, then Final."""

    ANCHOR = date(2025, 11, 12)
    RETREAT = "2026-12-20 08:00:00.000Z"  # week 58, December 16 to 22

    async def options(
        self, service: ForecastService, repo: AsyncMock, today: date, *people: SimpleNamespace
    ) -> list[WeekOption]:
        repo.fetch_registration_dates.return_value = {"priority_reg_date": self.ANCHOR.isoformat()}
        repo.fetch_attendees.return_value = list(people)
        return await service.get_week_options(year=2026, today=today)

    async def test_a_past_season_lists_every_week_to_the_one_its_last_program_starts_in(self, service, mock_repository):
        found = await self.options(
            service,
            mock_repository,
            date(2027, 2, 1),
            enrolled_in("adult", "2026-10-15"),
            enrolled_in("teen", self.RETREAT),
            enrolled_in("main", "2026-06-14"),
        )
        assert [(o.week_number, o.day_offset) for o in weekly(found)] == [(n, n * 7 - 1) for n in range(58, 0, -1)]
        assert weekly(found)[0].label == "Week 58 \u00b7 Dec 16\u201322"
        assert found[-1].is_final

    @pytest.mark.parametrize("kind", ["family", "family_adult", "adult", "teen", "bmitzvah", "hebrew"])
    async def test_every_kind_of_program_forecast_shows_holds_the_weeks_open(self, service, mock_repository, kind):
        found = await self.options(service, mock_repository, date(2027, 2, 1), enrolled_in(kind, self.RETREAT))
        assert weekly(found)[0].week_number == 58

    async def test_a_program_whose_start_cannot_be_read_does_not_take_the_menu_away(self, service, mock_repository):
        found = await self.options(
            service, mock_repository, date(2027, 2, 1), enrolled_in("adult", "soon"), enrolled_in("teen", self.RETREAT)
        )
        assert weekly(found)[0].week_number == 58

    @pytest.mark.parametrize("kind", ["school", "other"])
    async def test_a_kind_forecast_does_not_show_adds_no_week(self, service, mock_repository, kind):
        found = await self.options(service, mock_repository, date(2027, 2, 1), enrolled_in(kind, self.RETREAT))
        assert weekly(found)[0].week_number == 41

    async def test_a_season_whose_last_program_starts_in_summer_keeps_its_41_weeks(self, service, mock_repository):
        found = await self.options(
            service, mock_repository, date(2027, 2, 1), enrolled_in("family", "2026-05-29"), enrolled_in("teen", "")
        )
        assert weekly(found)[0].week_number == 41

    async def test_today_stays_through_the_last_week_and_final_comes_after(self, service, mock_repository):
        retreat = enrolled_in("teen", self.RETREAT)
        last = await self.options(service, mock_repository, date(2026, 12, 22), retreat)
        after = await self.options(service, mock_repository, date(2026, 12, 23), retreat)

        assert (last[0].is_today, last[0].week_number, any(o.is_final for o in last)) == (True, 58, False)
        assert (any(o.is_today for o in after), after[-1].is_final) == (False, True)

    async def test_the_weeks_that_were_there_read_as_they_did(self, service, mock_repository):
        """The longer list only adds lines above week 41."""
        before = await self.options(service, mock_repository, date(2027, 2, 1))
        after = await self.options(service, mock_repository, date(2027, 2, 1), enrolled_in("teen", self.RETREAT))
        assert after[:17] == [o for o in after if o.week_number > 41][:17]
        assert after[17:-1] == before[:-1]


@pytest.mark.asyncio
class TestMenuHints:
    """The openings the menu keeps in view, and the month each week is listed under."""

    async def options(self, service: ForecastService, repo: AsyncMock, today: date) -> list[WeekOption]:
        repo.fetch_registration_dates.return_value = {
            "priority_reg_date": "2025-11-12",
            "early_reg_date": "2025-12-03",
            "open_reg_date": "2025-12-10",
        }
        repo.has_pre_anchor_enrollments.return_value = True
        return await service.get_week_options(year=2026, today=today)

    async def test_each_opening_is_on_the_week_it_falls_in(self, service, mock_repository):
        found = await self.options(service, mock_repository, date(2027, 2, 1))
        assert [(o.week_number, [(w.opening, w.label) for w in o.openings]) for o in found if o.openings] == [
            (5, [("open", "Open Reg \u00b7 Dec 10")]),
            (4, [("early", "Early Reg \u00b7 Dec 3")]),
            (1, [("priority", "Priority Reg \u00b7 Nov 12")]),
        ]

    async def test_the_week_today_is_in_has_its_opening_too(self, service, mock_repository):
        found = await self.options(service, mock_repository, date(2025, 12, 11))
        assert found[0].is_today
        assert [w.opening for w in found[0].openings] == ["open"]
        # Its first day is read at the end of the day after, which is today
        assert [o.opening for o in found if o.opening] == ["open", "early", "priority"]

    async def test_two_openings_in_one_week_are_both_on_it(self, service, mock_repository):
        mock_repository.fetch_registration_dates.return_value = {
            "priority_reg_date": "2025-11-12",
            "early_reg_date": "2025-11-17",
            "open_reg_date": "2025-11-18",
        }
        found = await service.get_week_options(year=2026, today=date(2027, 2, 1))
        assert [w.opening for o in found for w in o.openings] == ["open", "early", "priority"]

    async def test_a_week_is_listed_under_the_month_it_starts_in(self, service, mock_repository):
        found = await self.options(service, mock_repository, date(2027, 2, 1))
        month = {o.week_number: o.month for o in weekly(found)}
        assert (month[0], month[3], month[4], month[8]) == (
            "November 2025",
            "November 2025",
            "December 2025",
            "December 2025",
        )
        assert month[41] == "August 2026"
        assert {o.month for o in found if o.opening or o.is_final} == {None}
