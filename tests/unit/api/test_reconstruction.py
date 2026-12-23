"""The two dates of an attendee record (``api/services/reconstruction.py``)."""

from datetime import date
from types import SimpleNamespace

import pytest

from api.services.reconstruction import cancelled_day, parse_date_only, people_once, registered_day


class TestParseDateOnly:
    """Tests for the public parse_date_only utility."""

    def test_iso_datetime_with_utc(self):
        assert parse_date_only("2026-03-13T14:30:00Z") == "2026-03-13"

    def test_space_separated_datetime(self):
        assert parse_date_only("2026-03-13 14:30:00") == "2026-03-13"

    def test_date_only_string(self):
        assert parse_date_only("2026-03-13") == "2026-03-13"

    def test_iso_with_timezone_offset(self):
        assert parse_date_only("2026-03-13T14:30:00+05:00") == "2026-03-13"


def _record(status_id: int, applied: str, status_date: str, sid: int = 1001) -> SimpleNamespace:
    expand = {"session": SimpleNamespace(cm_id=sid)}
    return SimpleNamespace(
        person_id=1, status_id=status_id, effective_date=applied, enrollment_date=status_date, expand=expand
    )


class TestTheDayIsTheWestCoastDay:
    """A status date is a moment stored in UTC, so an evening at camp is already tomorrow in it (owner, 2026-12-22)."""

    @pytest.mark.parametrize(
        ("status_date", "day"),
        [
            ("2026-11-06 05:00:00.000Z", date(2026, 11, 5)),  # 9pm on the 5th at camp
            ("2026-11-05 19:00:00.000Z", date(2026, 11, 5)),
            ("2026-11-05", date(2026, 11, 5)),  # already a day
            ("", None),
        ],
    )
    def test_a_camper_left_on_the_day_staff_would_call_it(self, status_date: str, day: date | None) -> None:
        assert cancelled_day(_record(32, "2026-10-01", status_date)) == day

    def test_the_day_applied_is_a_day_already_and_never_moves(self) -> None:
        assert registered_day(_record(2, "2026-11-05 00:00:00.000Z", "2026-11-09 19:00:00.000Z")) == date(2026, 11, 5)

    def test_a_status_date_standing_in_for_the_day_applied_is_read_at_camp_too(self) -> None:
        assert registered_day(_record(2, "", "2026-11-06 05:00:00.000Z")) == date(2026, 11, 5)

    def test_the_last_of_a_programs_parts_to_go_is_picked_by_the_same_day(self) -> None:
        first = _record(32, "2026-10-01", "2026-11-05 19:00:00.000Z", sid=1001)
        last = _record(32, "2026-10-01", "2026-11-06 19:00:00.000Z", sid=1002)
        [kept] = people_once([first, last], {1001: 1001, 1002: 1001})
        assert cancelled_day(kept) == date(2026, 11, 6)
