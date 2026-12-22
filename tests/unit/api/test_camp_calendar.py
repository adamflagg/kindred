"""Tests for camp_calendar — Pacific timezone camp-day boundary logic."""

from datetime import UTC, date, datetime
from zoneinfo import ZoneInfo

from api.services.camp_calendar import (
    CAMP_TZ,
    PRIORITY_DAY_DAYS,
    camp_day_offset,
    camp_week_offset,
    day1_window,
    get_camp_date,
    get_camp_today,
    phase_clamp_offsets,
    primary_season_year,
    same_point_offset,
)


class TestGetCampDate:
    """get_camp_date converts a UTC datetime to its camp date."""

    def test_afternoon_pacific_same_day(self):
        """3pm Pacific (11pm UTC) → same camp date."""
        utc_dt = datetime(2026, 10, 15, 23, 0, 0, tzinfo=UTC)
        # 11pm UTC = 4pm PDT (Oct is still DST) → camp date Oct 15
        assert get_camp_date(utc_dt) == date(2026, 10, 15)

    def test_morning_after_9am_same_day(self):
        """10am Pacific → same camp date."""
        # 10am PST = 6pm UTC (Jan is PST, UTC-8)
        utc_dt = datetime(2026, 1, 15, 18, 0, 0, tzinfo=UTC)
        assert get_camp_date(utc_dt) == date(2026, 1, 15)

    def test_before_9am_pacific_previous_day(self):
        """7am Pacific → previous camp date."""
        # 7am PST = 3pm UTC
        utc_dt = datetime(2026, 1, 15, 15, 0, 0, tzinfo=UTC)
        assert get_camp_date(utc_dt) == date(2026, 1, 14)

    def test_exactly_9am_pacific_is_current_day(self):
        """9am Pacific → current camp date (boundary is inclusive)."""
        # 9am PST = 5pm UTC
        utc_dt = datetime(2026, 1, 15, 17, 0, 0, tzinfo=UTC)
        assert get_camp_date(utc_dt) == date(2026, 1, 15)

    def test_midnight_utc_is_afternoon_pacific_previous_day(self):
        """Midnight UTC = 4pm PST previous day → previous camp date."""
        utc_dt = datetime(2026, 1, 15, 0, 0, 0, tzinfo=UTC)
        # midnight UTC = 4pm PST Jan 14 → camp date Jan 14
        assert get_camp_date(utc_dt) == date(2026, 1, 14)

    def test_dst_transition_spring(self):
        """During PDT (summer), 8am Pacific = 3pm UTC → previous camp date."""
        # March 15 is PDT (UTC-7), 8am PDT = 3pm UTC
        utc_dt = datetime(2026, 3, 15, 15, 0, 0, tzinfo=UTC)
        assert get_camp_date(utc_dt) == date(2026, 3, 14)

    def test_3am_utc_sync_time(self):
        """3am UTC (daily sync) = 7pm PST previous day → previous camp date."""
        utc_dt = datetime(2026, 1, 15, 3, 0, 0, tzinfo=UTC)
        # 3am UTC = 7pm PST Jan 14 → camp date Jan 14
        assert get_camp_date(utc_dt) == date(2026, 1, 14)

    def test_5pm_utc_targeted_sync(self):
        """5pm UTC (targeted sync) = 9am PST → current camp date."""
        utc_dt = datetime(2026, 1, 15, 17, 0, 0, tzinfo=UTC)
        # 5pm UTC = 9am PST Jan 15 → camp date Jan 15
        assert get_camp_date(utc_dt) == date(2026, 1, 15)

    def test_naive_datetime_treated_as_utc(self):
        """Naive datetime (no tzinfo) should be treated as UTC."""
        naive_dt = datetime(2026, 1, 15, 18, 0, 0)
        assert get_camp_date(naive_dt) == date(2026, 1, 15)


class TestGetCampToday:
    """get_camp_today returns the current camp date."""

    def test_returns_date(self):
        result = get_camp_today()
        assert isinstance(result, date)


class TestCampDayOffset:
    """camp_day_offset computes days between anchor and camp date."""

    def test_same_day(self):
        assert camp_day_offset(date(2026, 10, 15), date(2026, 10, 15)) == 0

    def test_one_week_later(self):
        assert camp_day_offset(date(2026, 10, 22), date(2026, 10, 15)) == 7

    def test_before_anchor(self):
        assert camp_day_offset(date(2026, 10, 14), date(2026, 10, 15)) == -1


class TestCampWeekOffset:
    """camp_week_offset computes weeks from anchor."""

    def test_week_zero(self):
        assert camp_week_offset(date(2026, 10, 15), date(2026, 10, 15)) == 0

    def test_day_6_still_week_zero(self):
        assert camp_week_offset(date(2026, 10, 21), date(2026, 10, 15)) == 0

    def test_day_7_is_week_one(self):
        assert camp_week_offset(date(2026, 10, 22), date(2026, 10, 15)) == 1

    def test_day_20_is_week_two(self):
        assert camp_week_offset(date(2026, 11, 4), date(2026, 10, 15)) == 2


class TestDay1Window:
    """day1_window computes 9am-9am PT windows for tier opening dates."""

    def test_day1_window_basic(self):
        """Priority reg Nov 12 2025 spans 24 hours: 9am Nov 12 to 9am Nov 13 PT (owner, 2026-12-22).

        It was two days from decision 45 (2026-10-14) until then.
        """
        start, end = day1_window(date(2025, 11, 12))
        assert start == datetime(2025, 11, 12, 9, 0, tzinfo=CAMP_TZ)
        assert end == datetime(2025, 11, 13, 9, 0, tzinfo=CAMP_TZ)

    def test_day1_window_is_not_the_same_point_priority_day(self):
        """A same-point compare still reads a phase date through the next day; Day 1 no longer shares that rule."""
        start, end = day1_window(date(2025, 11, 12))
        assert (end.date() - start.date()).days == 1
        assert PRIORITY_DAY_DAYS == 2

    def test_day1_window_dst_boundary(self):
        """The window across spring-forward is 23 UTC hours.

        March 8, 2025 9am PST (17:00 UTC) to March 9 9am PDT (16:00 UTC); DST springs at 2am March 9.
        """
        start, end = day1_window(date(2025, 3, 8))
        assert start.tzinfo == CAMP_TZ
        assert end.tzinfo == CAMP_TZ
        start_utc = start.astimezone(ZoneInfo("UTC"))
        end_utc = end.astimezone(ZoneInfo("UTC"))
        diff_hours = (end_utc - start_utc).total_seconds() / 3600
        assert diff_hours == 23.0

    def test_day1_window_dst_fall_back(self):
        """The window across fall-back is 25 UTC hours (DST ends 2am Nov 2, 2025)."""
        start, end = day1_window(date(2025, 11, 1))
        diff_hours = (end.astimezone(UTC) - start.astimezone(UTC)).total_seconds() / 3600
        assert diff_hours == 25.0
        assert end == datetime(2025, 11, 2, 9, 0, tzinfo=CAMP_TZ)

    def test_day1_window_november_pst(self):
        """November dates should be PST (UTC-8)."""
        start, end = day1_window(date(2025, 11, 12))
        start_utc = start.astimezone(ZoneInfo("UTC"))
        assert start_utc.hour == 17  # 9am PST = 5pm UTC


class TestSamePointOffset:
    """Decision 45: the priority day is the priority date plus the next day.

    CampMinder dated most opening-day sign-ups the following day in 2023 and 2025,
    so a prior year read "at day 0" must include its day 1.
    """

    def test_priority_day_is_two_days(self):
        assert PRIORITY_DAY_DAYS == 2

    def test_priority_date_reads_through_the_next_day(self):
        assert same_point_offset(0) == 1

    def test_later_offsets_are_unchanged(self):
        assert same_point_offset(1) == 1
        assert same_point_offset(6) == 6

    def test_pre_registration_offsets_are_unchanged(self):
        assert same_point_offset(-3) == -3


class TestSamePointOffsetPhases:
    """Ruling 11 (2026-10-14): the early and open phase dates get the same next-day shift (decisions 45 and 11)."""

    def test_early_and_open_offsets_read_through_the_next_day(self):
        assert same_point_offset(7, (0, 7, 28)) == 8
        assert same_point_offset(28, (0, 7, 28)) == 29

    def test_priority_still_reads_the_next_day(self):
        assert same_point_offset(0, (0, 7, 28)) == 1

    def test_other_offsets_are_unchanged(self):
        assert same_point_offset(8, (0, 7, 28)) == 8
        assert same_point_offset(6, (0, 7, 28)) == 6
        assert same_point_offset(-7, (0, 7, 28)) == -7

    def test_default_phase_offsets_keep_priority_only_behaviour(self):
        assert same_point_offset(7) == 7

    def test_phase_clamp_offsets_from_registration_dates(self):
        dates = {"priority_reg_date": "2025-11-12", "early_reg_date": "2025-11-19", "open_reg_date": "2025-12-10"}
        assert phase_clamp_offsets(dates) == (0, 7, 28)

    def test_phase_clamp_offsets_skip_missing_dates(self):
        assert phase_clamp_offsets({"priority_reg_date": "2025-11-12", "open_reg_date": "2025-12-10"}) == (0, 28)
        assert phase_clamp_offsets({}) == (0,)

    def test_phase_clamp_offsets_anchor_on_early_without_priority(self):
        assert phase_clamp_offsets({"early_reg_date": "2025-11-19", "open_reg_date": "2025-11-26T09:00:00Z"}) == (0, 7)


class TestPrimarySeasonYear:
    """The camp season rolls over at Oct 15 00:00 Pacific -- the rule PocketBase's
    sync/year.go PrimarySeason applies, mirrored for the API's last-resort fallbacks."""

    def test_before_the_rollover_is_the_calendar_year(self):
        # Oct 15 06:59 UTC = Oct 14 23:59 PDT
        assert primary_season_year(datetime(2026, 10, 15, 6, 59, tzinfo=UTC)) == 2026

    def test_at_the_rollover_is_next_year(self):
        # Oct 15 07:00 UTC = Oct 15 00:00 PDT
        assert primary_season_year(datetime(2026, 10, 15, 7, 0, tzinfo=UTC)) == 2027

    def test_late_october_is_next_year(self):
        assert primary_season_year(datetime(2026, 10, 20, 10, 0, tzinfo=UTC)) == 2027

    def test_new_years_day_pacific_is_still_that_season(self):
        # Jan 1 05:00 UTC = Dec 31 21:00 PST, still the 2027 season; so is Jan 1 Pacific.
        assert primary_season_year(datetime(2027, 1, 1, 5, 0, tzinfo=UTC)) == 2027
        assert primary_season_year(datetime(2027, 1, 2, 0, 0, tzinfo=UTC)) == 2027

    def test_spring_is_the_calendar_year(self):
        assert primary_season_year(datetime(2027, 3, 1, tzinfo=UTC)) == 2027
