"""The day a camper was enrolled (owner, 2026-12-22): a past day counts who was enrolled on it, not who had applied.

- Enrolled now: the Pacific day of the status date, or the day the first charge posted if that is earlier.
- Cancelled or withdrawn: from the day the first charge posted, else the application day; off on the status date.
"""

from datetime import date
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock

import pytest

from api.services.day_enrolled import by_day_enrolled, enrolled_on, fetch_by_day_enrolled
from api.services.reconstruction import people_once

ENROLLED, WAITLISTED, CANCELLED, WITHDRAWN, DISMISSED = 2, 8, 32, 256, 64


def record(status: int, applied: str, status_date: str, pid: int = 1000001, sid: int = 1001) -> Any:
    return SimpleNamespace(
        person_id=pid,
        status_id=status,
        effective_date=f"{applied} 00:00:00.000Z" if applied else "",
        enrollment_date=status_date,
        expand={"session": SimpleNamespace(cm_id=sid)},
    )


def count_on(day: str, *records: Any, charges: dict[tuple[int, int], str] | None = None) -> int:
    return len(enrolled_on(by_day_enrolled(records, charges or {}), date.fromisoformat(day))[0])


def test_an_applicant_counts_from_the_day_they_were_enrolled() -> None:
    camper = record(ENROLLED, "2026-11-03", "2026-11-05 19:00:00.000Z")
    assert [count_on(d, camper) for d in ("2026-11-03", "2026-11-04", "2026-11-05")] == [0, 0, 1]


def test_the_status_date_is_read_on_pacific_time() -> None:
    """3am UTC is still the evening before at camp."""
    camper = record(ENROLLED, "2026-11-03", "2026-11-05 03:00:00.000Z")
    assert [count_on(d, camper) for d in ("2026-11-03", "2026-11-04")] == [0, 1]


def test_an_earlier_charge_wins_over_the_status_date() -> None:
    """CampMinder moves the status date when a record is saved again; the charge keeps the first day."""
    camper = record(ENROLLED, "2026-11-03", "2026-12-20 19:00:00.000Z")
    charges = {(1000001, 1001): "2026-11-06 02:00:00.000Z"}
    assert [count_on(d, camper, charges=charges) for d in ("2026-11-04", "2026-11-05")] == [0, 1]


def test_a_later_charge_does_not_delay_the_status_date() -> None:
    camper = record(ENROLLED, "2026-11-03", "2026-11-05 19:00:00.000Z")
    assert count_on("2026-11-05", camper, charges={(1000001, 1001): "2026-11-09 19:00:00.000Z"}) == 1


@pytest.mark.parametrize("status", [CANCELLED, WITHDRAWN])
def test_a_camper_who_left_counts_from_the_charge_until_the_day_they_left(status: int) -> None:
    camper = record(status, "2026-11-03", "2026-11-20 19:00:00.000Z")
    charges = {(1000001, 1001): "2026-11-05 19:00:00.000Z"}
    days = ("2026-11-04", "2026-11-05", "2026-11-19", "2026-11-20")
    assert [count_on(d, camper, charges=charges) for d in days] == [0, 1, 1, 0]


def test_the_day_a_camper_left_is_read_on_pacific_time_too() -> None:
    camper = record(CANCELLED, "2026-11-03", "2026-11-21 03:00:00.000Z")
    assert [count_on(d, camper) for d in ("2026-11-19", "2026-11-20")] == [1, 0]


def test_a_camper_who_left_with_no_charge_counts_from_the_day_they_applied() -> None:
    camper = record(CANCELLED, "2026-11-03", "2026-11-20 19:00:00.000Z")
    assert [count_on(d, camper) for d in ("2026-11-02", "2026-11-03")] == [0, 1]


def test_a_charge_counts_only_for_its_own_camper_and_session() -> None:
    camper = record(CANCELLED, "2026-11-03", "2026-11-20 19:00:00.000Z")
    others = {(1000001, 1002): "2026-11-10 19:00:00.000Z", (1000002, 1001): "2026-11-10 19:00:00.000Z"}
    assert count_on("2026-11-03", camper, charges=others) == 1


def test_a_record_with_no_status_date_falls_back_to_the_application_day() -> None:
    assert count_on("2026-11-03", record(ENROLLED, "2026-11-03", "")) == 1


def test_the_waitlist_never_counts() -> None:
    assert count_on("2026-12-31", record(WAITLISTED, "2026-11-03", "2026-11-05 19:00:00.000Z")) == 0


def test_a_move_between_linked_sessions_keeps_the_first_day() -> None:
    """A split's or a merge's row counts a camper once, from the first of its sessions they were enrolled in."""
    first = record(CANCELLED, "2026-11-03", "2026-12-01 19:00:00.000Z", sid=1001)
    second = record(ENROLLED, "2026-12-01", "2026-12-01 19:00:00.000Z", sid=1002)
    charges = {(1000001, 1001): "2026-11-05 19:00:00.000Z", (1000001, 1002): "2026-12-01 19:00:00.000Z"}

    once = people_once(by_day_enrolled([first, second], charges), {1001: 1001, 1002: 1001})

    assert [len(enrolled_on(once, date(2026, 11, d))[0]) for d in (4, 5, 30)] == [0, 1, 1]


def test_the_rest_of_the_record_reads_through() -> None:
    [camper] = by_day_enrolled([record(ENROLLED, "2026-11-03", "2026-11-05 19:00:00.000Z")], {})
    assert (camper.person_id, camper.status_id, camper.expand["session"].cm_id) == (1000001, ENROLLED, 1001)


def test_a_day_is_read_as_who_was_enrolled_and_who_had_left() -> None:
    """Waitlisted never counts, and someone who cancels later is still enrolled on the day."""
    noon = "19:00:00.000Z"
    records = [
        record(ENROLLED, "2026-11-03", f"2026-11-05 {noon}", pid=1),
        record(ENROLLED, "2026-11-03", f"2026-11-30 {noon}", pid=2),  # approved after the day
        record(CANCELLED, "2026-11-03", f"2026-11-29 {noon}", pid=3),  # leaves after it
        record(CANCELLED, "2026-11-03", f"2026-11-10 {noon}", pid=4),
        record(WITHDRAWN, "2026-11-03", f"2026-11-11 {noon}", pid=5),
        record(WAITLISTED, "2026-11-03", f"2026-11-03 {noon}", pid=6),
    ]

    enrolled, left = enrolled_on(by_day_enrolled(records, {}), date(2026, 11, 20))

    assert [sorted(r.person_id for r in side) for side in (enrolled, left)] == [[1, 3], [4, 5]]


def test_a_dismissed_camper_is_enrolled_until_that_day() -> None:
    """As one who cancelled or withdrew (owner, Jan 1, 2027)."""
    dismissed = record(DISMISSED, "2026-11-03", "2026-11-20 19:00:00.000Z")
    once = people_once(by_day_enrolled([dismissed], {}), {1001: 1001})
    sides = [enrolled_on(once, date(2026, 11, d)) for d in (2, 3, 19, 20, 30)]
    assert [(len(enrolled), len(left)) for enrolled, left in sides] == [(0, 0), (1, 0), (1, 0), (0, 1), (0, 1)]


@pytest.mark.parametrize("status_id", [CANCELLED, WITHDRAWN, DISMISSED])
def test_a_camper_who_left_on_no_known_day_is_on_neither_side(status_id: int) -> None:
    """They are gone, so they can't count as enrolled for good; and Cancellations can't put them on a day either."""
    undated = by_day_enrolled([record(status_id, "2026-11-03", "")], {})
    assert enrolled_on(undated, date(2026, 11, 30)) == ([], [])


def test_since_leaves_out_who_was_enrolled_before_it() -> None:
    dated = by_day_enrolled([record(ENROLLED, "2026-10-01", "2026-10-02 19:00:00.000Z")], {})
    assert len(enrolled_on(dated, date(2026, 11, 2))[0]) == 1
    assert enrolled_on(dated, date(2026, 11, 2), since=date(2026, 10, 27))[0] == []


def test_records_still_dated_by_the_application_are_refused() -> None:
    """The mix (who got a spot in the end, counted from the day they applied) can't be asked for by accident."""
    raw = record(ENROLLED, "2026-11-03", "2026-11-05 19:00:00.000Z")
    with pytest.raises(TypeError, match="by_day_enrolled"):
        enrolled_on([raw], date(2026, 11, 5))
    with pytest.raises(TypeError, match="by_day_enrolled"):
        enrolled_on(people_once([raw], {}), date(2026, 11, 5))


@pytest.mark.asyncio
async def test_a_season_is_read_dated_by_the_day_enrolled() -> None:
    repo = AsyncMock()
    repo.fetch_attendees_with_dates.return_value = [record(CANCELLED, "2026-11-03", "2026-11-20 19:00:00.000Z")]
    repo.fetch_first_charges.return_value = {(1000001, 1001): "2026-11-05 19:00:00.000Z"}

    dated = await fetch_by_day_enrolled(repo, 2027, expand_person=True)

    assert [len(enrolled_on(dated, date(2026, 11, d))[0]) for d in (4, 5)] == [0, 1]
    repo.fetch_attendees_with_dates.assert_awaited_once_with(2027, expand_person=True)
    repo.fetch_first_charges.assert_awaited_once_with(2027)


@pytest.mark.asyncio
async def test_unreadable_charges_fail_the_read() -> None:
    """Without the charges a camper who left would silently count from the day they applied."""
    repo = AsyncMock()
    repo.fetch_attendees_with_dates.return_value = []
    repo.fetch_first_charges.side_effect = RuntimeError("no such table")
    with pytest.raises(RuntimeError, match="no such table"):
        await fetch_by_day_enrolled(repo, 2027)
