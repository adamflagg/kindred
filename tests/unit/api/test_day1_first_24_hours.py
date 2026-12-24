"""Day 1 is the first 24 hours of each registration phase (owner, 2026-12-22): "yes, 24 hours".

What decides is when the family signed up, never when the office approved it:

* A season Kindred was syncing when the phase opened reads the hourly sync's first sight of the camper (``created``),
  or of the application sent in, when the sync first saw it unfinished.
* An older season reads the time the family filled in its registration form. CampMinder's application date alone
  cannot say, because in some seasons it was overwritten with the next day's bulk approval.
* With no form time, the application date has to be the opening date itself.
"""

from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock

import pytest

from api.services.day1_service import Day1Service

S1 = 1001
OPENS = "2025-11-12"  # a Wednesday, in PST: midnight is 08:00 UTC and 9am is 17:00 UTC
IMPORTED = "2026-02-05 19:45:18.389Z"  # an older season's rows all arrived long after it opened


def _camper(pid: int, applied: str, *, created: str = IMPORTED, status_id: int = 2, posted: str = "") -> Any:
    session = SimpleNamespace(cm_id=S1, session_type="main")
    return SimpleNamespace(
        person_id=pid,
        status_id=status_id,
        effective_date=applied,
        enrollment_date=posted,
        created=created,
        expand={"session": session},
    )


def _service(
    campers: list[Any],
    forms: dict[int, list[str]] | None = None,
    sent_in: dict[tuple[int, int], str] | None = None,
    cleared: set[tuple[int, int]] | None = None,
    **dates: str,
) -> Day1Service:
    repo = AsyncMock()
    repo.fetch_registration_dates.return_value = dates or {"priority_reg_date": OPENS}
    repo.fetch_sessions.return_value = {
        S1: SimpleNamespace(
            cm_id=S1,
            session_type="main",
            name="Session 2",
            start_date="2026-06-21",
            end_date="2026-07-11",
            parent_id=None,
        )
    }
    repo.fetch_attendees_with_dates.return_value = campers
    repo.fetch_application_times.return_value = forms or {}
    repo.fetch_sent_in_times.return_value = sent_in or {}
    repo.fetch_cleared_forms.return_value = cleared or set()
    return Day1Service(repo)


async def _count(service: Day1Service, tier: str = "priority") -> int:
    result = await service.get_day1(2026)
    return next(t for t in result.tiers if t.tier == tier).total.count


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("form", "counted"),
    [
        ("2025-11-12T15:30:00.1234567+00:00", True),  # 7:30am on the opening day
        ("2025-11-13T04:00:00.1234567+00:00", True),  # 8pm that evening
        ("2025-11-13T16:59:00.1234567+00:00", True),  # 8:59am the next morning
        ("2025-11-13T17:00:00.1234567+00:00", False),  # 9am: the 24 hours are over
        ("2025-11-12T07:30:00.1234567+00:00", False),  # 11:30pm the night before
    ],
)
async def test_an_application_dated_the_next_day_counts_by_when_the_form_was_filled_in(
    form: str, counted: bool
) -> None:
    """In 2023 and 2025 the office's bulk approval dated most opening-day applications the next day."""
    assert await _count(_service([_camper(1, "2025-11-13 00:00:00.000Z")], {1: [form]})) == int(counted)


@pytest.mark.asyncio
async def test_an_application_dated_the_opening_day_does_not_count_when_its_form_is_from_the_night_before() -> None:
    assert await _count(_service([_camper(1, OPENS)], {1: ["2025-11-12T07:30:00+00:00"]})) == 0


@pytest.mark.asyncio
async def test_a_form_changed_after_the_application_date_does_not_move_the_sign_up() -> None:
    assert await _count(_service([_camper(1, OPENS)], {1: ["2025-11-13T20:00:00+00:00"]})) == 1


@pytest.mark.asyncio
async def test_the_first_of_a_familys_form_answers_decides() -> None:
    """The two fields are saved together, and one of them may be corrected the next afternoon."""
    forms = {1: ["2025-11-13T22:00:00+00:00", "2025-11-12T18:05:00+00:00"]}
    assert await _count(_service([_camper(1, OPENS)], forms)) == 1


@pytest.mark.asyncio
async def test_with_no_form_time_the_application_date_has_to_be_the_opening_date() -> None:
    campers = [_camper(1, OPENS), _camper(2, "2025-11-13"), _camper(3, "2025-11-11")]
    assert await _count(_service(campers)) == 1


@pytest.mark.asyncio
async def test_a_form_answer_from_another_time_of_year_says_nothing_about_the_day() -> None:
    """Edited in March, or filled in a month ahead: the application date decides, as with no answer."""
    campers = [_camper(1, OPENS), _camper(2, OPENS), _camper(3, "2025-11-13")]
    forms = {1: ["2026-03-01T18:00:00+00:00"], 2: ["2025-10-10T18:00:00+00:00"], 3: ["2026-03-01T18:00:00+00:00"]}
    assert await _count(_service(campers, forms)) == 2


@pytest.mark.asyncio
async def test_an_application_two_days_after_the_opening_is_not_day_1() -> None:
    assert await _count(_service([_camper(1, "2025-11-14")], {1: ["2025-11-12T18:00:00+00:00"]})) == 0


LIVE_BEFORE = "2025-10-17 06:00:01.575Z"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("first_seen", "counted"),
    [
        ("2025-11-12 18:00:03.000Z", True),  # the 10am sync on the opening day
        ("2025-11-13 17:00:03.000Z", True),  # the 9am sync next day: they signed up before 9
        ("2025-11-13 18:00:03.000Z", False),  # the 10am sync: they signed up after 9
        ("2025-11-12 07:00:03.000Z", False),  # the night before
        ("2025-11-12 08:00:03.000Z", False),  # the midnight sync: they signed up before midnight
        ("2025-11-12 09:00:03.000Z", True),  # the 1am sync
    ],
)
async def test_a_season_synced_live_counts_by_when_the_hourly_sync_first_saw_the_camper(
    first_seen: str, counted: bool
) -> None:
    already_there = _camper(9, "2025-10-16", created=LIVE_BEFORE)
    # The form would say otherwise, and so would the date: neither is asked
    other = "2025-11-20T18:00:00+00:00" if counted else "2025-11-12T18:00:00+00:00"
    camper = _camper(1, "2025-11-20" if counted else OPENS, created=first_seen)
    service = _service([already_there, camper], {1: [other]})

    assert await _count(service) == int(counted)
    service.repository.fetch_application_times.assert_not_called()  # type: ignore[attr-defined]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("sent_in", "counted"),
    [
        ("2025-11-13 17:00:03.000Z", True),  # the 9am sync next day: they sent it in before 9
        ("2025-11-13 18:00:03.000Z", False),  # the 10am sync: they sent it in after 9
        ("2025-11-28 20:00:03.000Z", False),  # two weeks later
    ],
)
async def test_a_form_started_in_the_24_hours_counts_only_if_it_was_sent_in_by_the_end(
    sent_in: str, counted: bool
) -> None:
    """Owner, 2026-12-23: an application counts on the day it was sent in, not the day the form was started."""
    campers = [_camper(9, "2025-10-16", created=LIVE_BEFORE), _camper(1, OPENS, created="2025-11-12 18:00:03.000Z")]
    assert await _count(_service(campers, sent_in={(1, S1): sent_in})) == int(counted)


@pytest.mark.asyncio
async def test_a_form_started_before_the_opening_and_sent_in_during_the_24_hours_counts() -> None:
    campers = [_camper(9, "2025-10-16", created=LIVE_BEFORE), _camper(1, "2025-11-01", created="2025-11-01 18:00:03Z")]
    assert await _count(_service(campers, sent_in={(1, S1): "2025-11-12 20:00:03.000Z"})) == 1


@pytest.mark.asyncio
@pytest.mark.parametrize(("form_for", "counted"), [(S1, False), (2002, True)])
async def test_a_form_started_and_cleared_in_the_24_hours_without_being_sent_in_is_nobody(
    form_for: int, counted: bool
) -> None:
    """Owner, 2026-12-23. One cleared for another session says nothing about this one."""
    started, seen_cleared = "2025-11-12 18:00:03.000Z", "2025-11-12 22:00:03.000Z"
    form = _camper(1, OPENS, created=started, status_id=1, posted="2025-11-12 21:40:00.000Z")
    campers = [_camper(9, "2025-10-16", created=LIVE_BEFORE), form]
    service = _service(campers, sent_in={(1, S1): seen_cleared}, cleared={(1, form_for)})
    assert await _count(service) == int(counted)


@pytest.mark.asyncio
async def test_a_form_for_another_session_says_nothing_about_this_one() -> None:
    campers = [_camper(9, "2025-10-16", created=LIVE_BEFORE), _camper(1, OPENS, created="2025-11-12 18:00:03.000Z")]
    assert await _count(_service(campers, sent_in={(1, 2002): "2025-11-28 20:00:03.000Z"})) == 1


@pytest.mark.asyncio
async def test_each_phase_picks_its_source_by_whether_the_sync_was_running_when_it_opened() -> None:
    """Syncing began between the two openings: priority reads the form, open reads the first sight."""
    campers = [
        _camper(1, OPENS, created="2025-11-25 20:00:00.000Z"),
        _camper(2, "2025-12-03", created="2025-12-03 19:00:03.000Z"),
    ]
    service = _service(campers, {1: ["2025-11-12T18:00:00+00:00"]}, priority_reg_date=OPENS, open_reg_date="2025-12-03")
    assert (await _count(service), await _count(service, "open")) == (1, 1)


@pytest.mark.asyncio
async def test_a_season_first_imported_during_the_24_hours_does_not_count_everyone_already_enrolled() -> None:
    """The import first saw them all that evening, which says nothing about when they signed up."""
    evening = "2025-11-13 04:00:03.000Z"
    campers = [
        _camper(1, "2025-10-16", created=evening),
        _camper(2, OPENS, created=evening),
        _camper(3, "2025-11-13", created="2025-11-13 16:00:03.000Z"),
    ]
    assert await _count(_service(campers, {3: ["2025-11-13T15:30:00+00:00"]})) == 2


@pytest.mark.asyncio
async def test_a_form_time_that_is_not_a_time_reads_as_none_on_file() -> None:
    """.NET's empty date is year 1, which has no Pacific equivalent."""
    forms = {1: ["0001-01-01T00:00:00+00:00"], 2: ["soon"], 3: [""]}
    assert await _count(_service([_camper(1, OPENS), _camper(2, OPENS), _camper(3, "2025-11-13")], forms)) == 2


@pytest.mark.asyncio
async def test_a_picked_session_does_not_change_which_source_a_phase_reads() -> None:
    """Whether the sync was running is a fact about the season, not about the session picked."""
    elsewhere = _camper(9, "2025-10-16", created=LIVE_BEFORE)
    elsewhere.expand = {"session": SimpleNamespace(cm_id=2002, session_type="quest")}
    service = _service([elsewhere, _camper(1, "2025-11-13", created="2025-11-12 18:00:03.000Z")])

    result = await service.get_day1(2026, session_types=["main"], session_cm_id=None)

    assert result.tiers[0].total.count == 1


@pytest.mark.asyncio
async def test_everyone_who_applied_counts_whatever_happened_next() -> None:
    """Owner, 2026-12-22: "applicants, period". Waitlisted, not yet approved, cancelled, withdrawn and cleared."""
    campers = [_camper(pid, OPENS, status_id=status) for pid, status in enumerate((1, 2, 4, 8, 32, 64, 256))]
    unfinished = _camper(99, OPENS, status_id=512)
    assert await _count(_service([*campers, unfinished])) == 7


@pytest.mark.asyncio
async def test_a_camper_who_applied_to_two_sessions_counts_once() -> None:
    assert await _count(_service([_camper(1, OPENS), _camper(1, OPENS), _camper(2, OPENS)])) == 2


@pytest.mark.asyncio
async def test_a_camper_who_applied_to_two_programs_counts_in_each_and_once_in_the_total() -> None:
    quest = _camper(1, OPENS)
    quest.expand = {"session": SimpleNamespace(cm_id=2002, session_type="quest")}
    service = _service([_camper(1, OPENS), quest])
    service.repository.fetch_sessions.return_value[2002] = SimpleNamespace(  # type: ignore[attr-defined]
        cm_id=2002, session_type="quest", name="Quest 1", start_date="2026-06-21", end_date="2026-07-11", parent_id=None
    )

    tier = (await service.get_day1(2026)).tiers[0]

    assert {c.category: c.count for c in tier.categories} == {"at_camp": 1, "quest": 1}
    assert tier.total.count == 1


@pytest.mark.asyncio
async def test_a_camper_who_applied_again_when_a_later_phase_opened_counts_in_both() -> None:
    campers = [_camper(1, OPENS), _camper(1, "2025-12-03")]
    service = _service(campers, priority_reg_date=OPENS, open_reg_date="2025-12-03")
    assert (await _count(service), await _count(service, "open")) == (1, 1)


@pytest.mark.asyncio
async def test_the_window_reported_is_9am_to_9am() -> None:
    tier = (await _service([]).get_day1(2026)).tiers[0]
    assert (tier.window_start, tier.window_end) == ("2025-11-12T09:00:00-08:00", "2025-11-13T09:00:00-08:00")
