"""camp_time — the West Coast calendar day behind every staff-facing date (owner, 2026-12-22)."""

from datetime import UTC, date, datetime
from types import SimpleNamespace
from unittest.mock import patch

import pytest

from api.routers.validation import calculate_age
from bunking.camp_time import CAMP_TZ, pacific_clock, pacific_day, pacific_today
from bunking.models_v2 import DirectPerson
from bunking.sync.bunk_request_processor.services.context_builder import ContextBuilder
from bunking.sync.bunk_request_processor.utils.campminder_age import CampMinderAge

# 6pm on May 2 in Los Angeles; already May 3 in UTC.
EVENING = datetime(2026, 5, 3, 1, 0, tzinfo=UTC)
BORN = "2014-05-03"


class TestPacificClock:
    """5:00 PM, never 17:00 (owner, 2026-12-26): the server's twin of kit/dates.ts formatCampTime."""

    @pytest.mark.parametrize(
        ("moment", "clock"),
        [
            (datetime(2027, 4, 9, 23, 5, tzinfo=UTC), "4:05 PM"),
            (datetime(2027, 1, 21, 3, 30, tzinfo=UTC), "7:30 PM"),  # standard time
            (datetime(2027, 4, 10, 7, 0, tzinfo=UTC), "12:00 AM"),
            (datetime(2027, 4, 9, 19, 0, tzinfo=UTC), "12:00 PM"),
        ],
    )
    def test_a_moment_reads_as_its_west_coast_12_hour_clock(self, moment, clock):
        assert pacific_clock(moment) == clock


class TestPacificDay:
    @pytest.mark.parametrize(
        ("value", "day"),
        [
            ("2026-01-11 01:30:00.000Z", date(2026, 1, 10)),  # 5:30pm PST
            ("2026-07-11 00:30:00.000Z", date(2026, 7, 10)),  # 5:30pm PDT
            ("2026-07-10T19:00:00Z", date(2026, 7, 10)),
            ("2026-07-11T00:30:00.1234567+00:00", date(2026, 7, 10)),  # CampMinder's seven digits
            (datetime(2026, 7, 11, 0, 30, tzinfo=UTC), date(2026, 7, 10)),
            (datetime(2026, 7, 11, 0, 30), date(2026, 7, 10)),  # a naive moment is UTC
        ],
    )
    def test_a_moment_reads_as_its_west_coast_day(self, value, day):
        assert pacific_day(value) == day

    def test_the_day_boundary_moves_with_daylight_saving(self):
        # Clocks change on 2026-03-08 and 2026-11-01: midnight Pacific is 08:00Z, then 07:00Z, then 08:00Z.
        assert pacific_day("2026-03-08 07:59:00.000Z") == date(2026, 3, 7)
        assert pacific_day("2026-03-08 08:00:00.000Z") == date(2026, 3, 8)
        assert pacific_day("2026-03-09 06:59:00.000Z") == date(2026, 3, 8)
        assert pacific_day("2026-03-09 07:00:00.000Z") == date(2026, 3, 9)
        assert pacific_day("2026-11-02 07:59:00.000Z") == date(2026, 11, 1)
        assert pacific_day("2026-11-02 08:00:00.000Z") == date(2026, 11, 2)

    def test_a_bare_day_is_already_a_day(self):
        assert pacific_day("2026-07-10") == date(2026, 7, 10)

    @pytest.mark.parametrize("value", [None, "", "  ", "not a date"])
    def test_blank_or_unreadable_is_none(self, value):
        assert pacific_day(value) is None


def test_today_is_the_west_coast_day_in_the_evening():
    with patch("bunking.camp_time._utcnow", return_value=EVENING):
        assert pacific_today() == date(2026, 5, 2)


def test_the_camp_calendar_shares_the_zone():
    from api.services import camp_calendar

    assert camp_calendar.CAMP_TZ is CAMP_TZ


class TestAgesTurnOverAtMidnightPacific:
    """The evening before a 12th birthday the camper is still 11 years 11 months."""

    @pytest.fixture(autouse=True)
    def _evening(self):
        with patch("bunking.camp_time._utcnow", return_value=EVENING):
            yield

    def test_validation(self):
        assert calculate_age(BORN) == pytest.approx(11.11)

    def test_solver_person(self):
        person = DirectPerson(
            campminder_person_id=1000011,
            first_name="Emma",
            last_name="Johnson",
            grade=6,
            birthdate=BORN,
            session_cm_id=1,
        )
        assert person.age == pytest.approx(11.11)

    def test_campminder_age(self):
        age = CampMinderAge.from_birthdate(date(2014, 5, 3))
        assert (age.years, age.months) == (11, 11)

    def test_request_context(self):
        assert ContextBuilder._calculate_age(SimpleNamespace(), BORN) == 11  # type: ignore[arg-type]
