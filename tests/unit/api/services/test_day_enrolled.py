"""The day a camper was enrolled (owner, 2026-12-22): Forecast counts a past day's enrolled, not its applicants.

- Enrolled now: the Pacific day of the status date, or the day the first charge posted if that is earlier.
- Cancelled or withdrawn: from the day the first charge posted, else the application day; off on the status date.
"""

from datetime import date
from types import SimpleNamespace
from typing import Any

import pytest

from api.services.day_enrolled import by_day_enrolled
from api.services.reconstruction import attendees_at_cutoff, people_once

ENROLLED, WAITLISTED, CANCELLED, WITHDRAWN = 2, 8, 32, 256


def record(status: int, applied: str, status_date: str, pid: int = 1000001, sid: int = 1001) -> Any:
    return SimpleNamespace(
        person_id=pid,
        status_id=status,
        effective_date=f"{applied} 00:00:00.000Z" if applied else "",
        enrollment_date=status_date,
        expand={"session": SimpleNamespace(cm_id=sid)},
    )


def enrolled_on(day: str, *records: Any, charges: dict[tuple[int, int], str] | None = None) -> int:
    return len(attendees_at_cutoff(by_day_enrolled(records, charges or {}), date.fromisoformat(day))[0])


def test_an_applicant_counts_from_the_day_they_were_enrolled() -> None:
    camper = record(ENROLLED, "2026-11-03", "2026-11-05 19:00:00.000Z")
    assert [enrolled_on(d, camper) for d in ("2026-11-03", "2026-11-04", "2026-11-05")] == [0, 0, 1]


def test_the_status_date_is_read_on_pacific_time() -> None:
    """3am UTC is still the evening before at camp."""
    camper = record(ENROLLED, "2026-11-03", "2026-11-05 03:00:00.000Z")
    assert [enrolled_on(d, camper) for d in ("2026-11-03", "2026-11-04")] == [0, 1]


def test_an_earlier_charge_wins_over_the_status_date() -> None:
    """CampMinder moves the status date when a record is saved again; the charge keeps the first day."""
    camper = record(ENROLLED, "2026-11-03", "2026-12-20 19:00:00.000Z")
    charges = {(1000001, 1001): "2026-11-06 02:00:00.000Z"}
    assert [enrolled_on(d, camper, charges=charges) for d in ("2026-11-04", "2026-11-05")] == [0, 1]


def test_a_later_charge_does_not_delay_the_status_date() -> None:
    camper = record(ENROLLED, "2026-11-03", "2026-11-05 19:00:00.000Z")
    assert enrolled_on("2026-11-05", camper, charges={(1000001, 1001): "2026-11-09 19:00:00.000Z"}) == 1


@pytest.mark.parametrize("status", [CANCELLED, WITHDRAWN])
def test_a_camper_who_left_counts_from_the_charge_until_the_day_they_left(status: int) -> None:
    camper = record(status, "2026-11-03", "2026-11-20 19:00:00.000Z")
    charges = {(1000001, 1001): "2026-11-05 19:00:00.000Z"}
    days = ("2026-11-04", "2026-11-05", "2026-11-19", "2026-11-20")
    assert [enrolled_on(d, camper, charges=charges) for d in days] == [0, 1, 1, 0]


def test_the_day_a_camper_left_is_read_on_pacific_time_too() -> None:
    camper = record(CANCELLED, "2026-11-03", "2026-11-21 03:00:00.000Z")
    assert [enrolled_on(d, camper) for d in ("2026-11-19", "2026-11-20")] == [1, 0]


def test_a_camper_who_left_with_no_charge_counts_from_the_day_they_applied() -> None:
    camper = record(CANCELLED, "2026-11-03", "2026-11-20 19:00:00.000Z")
    assert [enrolled_on(d, camper) for d in ("2026-11-02", "2026-11-03")] == [0, 1]


def test_a_charge_counts_only_for_its_own_camper_and_session() -> None:
    camper = record(CANCELLED, "2026-11-03", "2026-11-20 19:00:00.000Z")
    others = {(1000001, 1002): "2026-11-10 19:00:00.000Z", (1000002, 1001): "2026-11-10 19:00:00.000Z"}
    assert enrolled_on("2026-11-03", camper, charges=others) == 1


def test_a_record_with_no_status_date_falls_back_to_the_application_day() -> None:
    assert enrolled_on("2026-11-03", record(ENROLLED, "2026-11-03", "")) == 1


def test_the_waitlist_never_counts() -> None:
    assert enrolled_on("2026-12-31", record(WAITLISTED, "2026-11-03", "2026-11-05 19:00:00.000Z")) == 0


def test_a_move_between_linked_sessions_keeps_the_first_day() -> None:
    """A split's or a merge's row counts a camper once, from the first of its sessions they were enrolled in."""
    first = record(CANCELLED, "2026-11-03", "2026-12-01 19:00:00.000Z", sid=1001)
    second = record(ENROLLED, "2026-12-01", "2026-12-01 19:00:00.000Z", sid=1002)
    charges = {(1000001, 1001): "2026-11-05 19:00:00.000Z", (1000001, 1002): "2026-12-01 19:00:00.000Z"}

    once = people_once(by_day_enrolled([first, second], charges), {1001: 1001, 1002: 1001})

    assert [len(attendees_at_cutoff(once, date(2026, 11, d))[0]) for d in (4, 5, 30)] == [0, 1, 1]


def test_the_rest_of_the_record_reads_through() -> None:
    [camper] = by_day_enrolled([record(ENROLLED, "2026-11-03", "2026-11-05 19:00:00.000Z")], {})
    assert (camper.person_id, camper.status_id, camper.expand["session"].cm_id) == (1000001, ENROLLED, 1001)
