"""Trends > Cancellations draws every season from one date: the day each camper cancelled.

CampMinder keeps it on the record (``enrollment_date``, its PostDate) for every season, so no line reads the nightly
snapshots or the status history, which only start in 2026.
"""

from datetime import date, timedelta
from typing import Any
from unittest.mock import AsyncMock

import pytest

from api.services.velocity_service import VelocityService
from tests.unit.api.test_velocity_service import (
    _sess,
    _wire_years,
    create_mock_attendee_with_date,
)

S1, S2, S3 = 9100001, 9100002, 9100003
P1, P2 = 9000001, 9000002
CURRENT, PRIOR = 2027, 2026
ANCHOR = {CURRENT: "2026-11-03", PRIOR: "2025-11-12"}


def _camper(pid: int, sid: int, when: str, year: int = CURRENT, status: str = "cancelled", **kw: Any) -> Any:
    return create_mock_attendee_with_date(
        pid, sid, when, year=year, status=status, effective_date=ANCHOR[year], gender=kw.pop("gender", "F")
    )


@pytest.fixture
def repo() -> Any:
    repo = AsyncMock()
    repo.fetch_registration_dates = AsyncMock(
        side_effect=lambda year, **_: {"priority_reg_date": ANCHOR[year]} if year in ANCHOR else {}
    )
    return repo


def _wire(repo: Any, attendees: dict[int, list[Any]]) -> VelocityService:
    sessions = {
        CURRENT: {sid: _sess(sid, f"Session {n}", CURRENT) for n, sid in enumerate((S1, S2, S3), start=1)},
        PRIOR: {P1: _sess(P1, "Session 1", PRIOR), P2: _sess(P2, "Session 2", PRIOR)},
    }
    _wire_years(repo, sessions, attendees=attendees)
    return VelocityService(repo)


async def _get(service: VelocityService, today: date = date(2026, 12, 8), **kw: Any) -> Any:
    return await service.get_velocity(year=CURRENT, metric="cancellation", today=today, **kw)


def _on(curve: Any, day_offset: int) -> int:
    enrolled: int = next(p.enrolled for p in curve if p.day_offset == day_offset)
    return enrolled


@pytest.mark.asyncio
async def test_the_line_steps_on_the_day_the_camper_cancelled_not_the_night_it_was_counted(repo: Any) -> None:
    service = _wire(repo, {CURRENT: [_camper(1, S1, "2026-11-12 20:00:00.000Z")]})

    result = await _get(service)

    assert (_on(result.combined.daily, 8), _on(result.combined.daily, 9)) == (0, 1)
    assert result.cancelled_to_date == 1


@pytest.mark.asyncio
async def test_a_prior_season_has_a_full_line_and_a_same_day_figure(repo: Any) -> None:
    service = _wire(
        repo,
        {
            CURRENT: [_camper(1, S1, "2026-11-12 20:00:00.000Z")],
            PRIOR: [
                _camper(11, P1, "2025-11-20 20:00:00.000Z", PRIOR),  # day 8
                _camper(12, P2, "2025-12-17 20:00:00.000Z", PRIOR),  # day 35, today's day
                _camper(13, P2, "2026-04-01 20:00:00.000Z", PRIOR),
            ],
        },
    )

    result = await _get(service, compare_years=[PRIOR])

    prior = result.prior_years[0]
    assert [_on(prior.daily, d) for d in (0, 7, 8, 34, 35)] == [0, 0, 1, 1, 2]
    summary = result.prior_year_cancelled_to_date[0]
    assert (summary.cancelled_at_current_week, summary.cancelled_final) == (2, 3)
    by_session = {
        s.session_cm_id: (s.enrolled_at_current_week, s.final_enrolled) for s in result.prior_year_session_summaries
    }
    assert by_session == {P1: (1, 1), P2: (1, 2)}


@pytest.mark.asyncio
@pytest.mark.parametrize("day", [0, 7, 21])
async def test_an_opening_date_is_compared_with_the_same_day_not_the_day_after(repo: Any, day: int) -> None:
    """A cancellation has its own day, on an opening date too."""
    opened = {year: date.fromisoformat(anchor) for year, anchor in ANCHOR.items()}
    repo.fetch_registration_dates = AsyncMock(
        side_effect=lambda year, **_: {
            "priority_reg_date": ANCHOR[year],
            "early_reg_date": (opened[year] + timedelta(days=7)).isoformat(),
            "open_reg_date": (opened[year] + timedelta(days=21)).isoformat(),
        }
    )
    noon = [f"{opened[PRIOR] + timedelta(days=day + later)} 20:00:00.000Z" for later in (0, 1)]
    service = _wire(
        repo,
        {
            CURRENT: [_camper(1, S1, f"{opened[CURRENT]} 20:00:00.000Z")],
            PRIOR: [_camper(11, P1, noon[0], PRIOR), _camper(12, P1, noon[1], PRIOR)],
        },
    )

    result = await _get(service, today=opened[CURRENT] + timedelta(days=day), compare_years=[PRIOR])

    assert result.current_day_offset == day
    assert result.prior_years[0].at_current_point == 1
    assert result.prior_year_cancelled_to_date[0].cancelled_at_current_week == 1
    assert [s.enrolled_at_current_week for s in result.prior_year_session_summaries if s.session_cm_id == P1] == [1]


@pytest.mark.asyncio
async def test_the_line_runs_to_today_when_the_last_cancellation_is_weeks_old(repo: Any) -> None:
    """The prior season is read at the line's last day, so a quiet month must not freeze the comparison."""
    service = _wire(repo, {CURRENT: [_camper(1, S1, "2026-11-04 20:00:00.000Z")]})

    result = await _get(service)

    assert result.current_day_offset == 35
    assert [w.week_number for w in result.combined.weekly] == [1, 2, 3, 4, 5, 6]
    assert [w.enrolled for w in result.combined.weekly] == [1] * 6
    assert [w.delta for w in result.combined.weekly] == [1, 0, 0, 0, 0, 0]
    assert result.combined.weekly[-1].is_partial


@pytest.mark.asyncio
async def test_a_late_evening_cancellation_counts_on_its_pacific_day(repo: Any) -> None:
    # 02:30 UTC on Nov 13 is 6:30 p.m. Pacific on Nov 12
    service = _wire(repo, {CURRENT: [_camper(1, S1, "2026-11-13 02:30:00.000Z")]})

    result = await _get(service)

    assert _on(result.combined.daily, 9) == 1


@pytest.mark.asyncio
async def test_a_cancellation_before_the_camp_day_turns_counts_today(repo: Any) -> None:
    # 8 a.m. Pacific on Dec 9, while the camp day (9 a.m. to 9 a.m.) is still Dec 8
    service = _wire(repo, {CURRENT: [_camper(1, S1, "2026-12-09 16:00:00.000Z")]})

    result = await _get(service, today=date(2026, 12, 8))

    assert result.combined.daily[-1].day_offset == 35
    assert result.cancelled_to_date == 1


@pytest.mark.asyncio
async def test_a_cancellation_before_registration_opened_is_in_the_total_from_the_first_day(repo: Any) -> None:
    service = _wire(repo, {CURRENT: [_camper(1, S1, "2026-10-29 20:00:00.000Z")]})

    result = await _get(service)

    assert _on(result.combined.daily, 0) == 1


@pytest.mark.asyncio
async def test_a_record_cancelled_after_the_season_is_over_is_not_on_its_line(repo: Any) -> None:
    """The office tidies a record months later. The camper was enrolled all summer, so no day of the season has it."""
    service = _wire(
        repo,
        {
            CURRENT: [_camper(1, S1, "2026-11-12 20:00:00.000Z")],
            PRIOR: [
                _camper(11, P1, "2026-06-01 20:00:00.000Z", PRIOR),
                _camper(12, P1, "2026-12-01 20:00:00.000Z", PRIOR),
            ],
        },
    )

    result = await _get(service, compare_years=[PRIOR])

    assert result.prior_years[0].daily[-1].enrolled == 1
    assert result.prior_year_cancelled_to_date[0].cancelled_final == 1


@pytest.mark.asyncio
async def test_sessions_nobody_cancelled_from_are_listed_at_zero(repo: Any) -> None:
    """Without its zero row a session reads "new" beside a season that did run it."""
    service = _wire(
        repo,
        {
            CURRENT: [_camper(1, S1, "2026-11-12 20:00:00.000Z"), _camper(2, S2, "2026-11-04", status="enrolled")],
            PRIOR: [
                _camper(11, P1, "2025-11-20 20:00:00.000Z", PRIOR),
                _camper(12, P2, "2025-11-13", PRIOR, "enrolled"),
            ],
        },
    )

    result = await _get(service, compare_years=[PRIOR])

    assert {c.session_cm_id: c.weekly[-1].enrolled for c in result.by_session} == {S1: 1, S2: 0}
    assert {s.session_cm_id: s.final_enrolled for s in result.prior_year_session_summaries} == {P1: 1, P2: 0}


@pytest.mark.asyncio
async def test_a_season_with_registrations_and_no_cancellations_reads_zero_not_missing(repo: Any) -> None:
    service = _wire(
        repo,
        {
            CURRENT: [_camper(1, S1, "2026-11-12 20:00:00.000Z")],
            PRIOR: [_camper(12, P2, "2025-11-13", PRIOR, "enrolled")],
        },
    )

    result = await _get(service, compare_years=[PRIOR])

    summary = result.prior_year_cancelled_to_date[0]
    assert (summary.cancelled_at_current_week, summary.cancelled_final, summary.has_cancellation_data) == (0, 0, True)


@pytest.mark.asyncio
async def test_a_season_with_no_records_has_no_cancellation_figure(repo: Any) -> None:
    service = _wire(repo, {CURRENT: [_camper(1, S1, "2026-11-12 20:00:00.000Z")]})

    result = await _get(service, compare_years=[PRIOR])

    summary = result.prior_year_cancelled_to_date[0]
    assert (summary.cancelled_at_current_week, summary.cancelled_final, summary.has_cancellation_data) == (
        None,
        None,
        False,
    )


@pytest.mark.asyncio
async def test_a_season_that_has_not_opened_draws_nothing(repo: Any) -> None:
    service = _wire(repo, {CURRENT: [_camper(1, S1, "2026-10-20 20:00:00.000Z")]})

    result = await _get(service, today=date(2026, 10, 25))

    assert (result.combined.daily, result.combined.weekly) == ([], [])


@pytest.mark.asyncio
@pytest.mark.parametrize("basis", ["field", "identity"])
async def test_the_gender_lines_add_up_to_the_total_on_every_day(repo: Any, basis: Any) -> None:
    people = [
        _camper(1, S1, "2026-11-12 20:00:00.000Z", gender="F"),
        _camper(2, S2, "2026-11-17 20:00:00.000Z", gender="M"),
        _camper(3, S2, "2026-10-29 20:00:00.000Z", gender="M"),
    ]
    for camper in people:
        camper.expand["person"].gender_identity_name = "Girl/Woman" if camper.person_id == 1 else "Boy/Man"
    service = _wire(repo, {CURRENT: people})

    result = await _get(service, split_by_gender=True, gender_basis=basis)

    for point in result.combined.daily:
        assert sum(_on(c.daily, point.day_offset) for c in result.by_gender) == point.enrolled
    assert sum(c.weekly[-1].enrolled for c in result.by_gender) == result.cancelled_to_date == 3
    assert [g.unseen_count for g in result.gender_history_gaps] == [0]


@pytest.mark.asyncio
async def test_a_camper_with_no_boy_or_girl_answer_is_counted_as_off_the_field_lines(repo: Any) -> None:
    service = _wire(
        repo,
        {
            CURRENT: [
                _camper(1, S1, "2026-11-12 20:00:00.000Z", gender="F"),
                _camper(2, S1, "2026-11-12 20:00:00.000Z", gender=""),
            ]
        },
    )

    result = await _get(service, split_by_gender=True)

    assert [(g.year, g.unseen_count) for g in result.gender_history_gaps] == [(CURRENT, 1)]


@pytest.mark.asyncio
async def test_with_the_split_on_a_session_nobody_left_reads_zero_not_missing(repo: Any) -> None:
    """Its Total reads 0, so Boys and Girls do too: a dash means missing data."""
    service = _wire(
        repo, {CURRENT: [_camper(1, S1, "2026-11-12 20:00:00.000Z"), _camper(2, S2, "2026-11-04", status="enrolled")]}
    )

    result = await _get(service, split_by_gender=True)

    assert {b.session_cm_id: (b.boys_enrolled, b.girls_enrolled) for b in result.session_gender_breakdown} == {
        S1: (0, 1),
        S2: (0, 0),
    }


@pytest.mark.asyncio
async def test_the_field_lines_run_flat_at_zero_before_anyone_has_cancelled(repo: Any) -> None:
    """The total draws at zero then, so blank boys and girls lines would look like missing data."""
    service = _wire(repo, {CURRENT: [_camper(2, S2, "2026-11-04", status="enrolled")]})

    result = await _get(service, split_by_gender=True)

    assert [(c.gender, _on(c.daily, 0), _on(c.daily, 35)) for c in result.by_gender] == [("M", 0, 0), ("F", 0, 0)]


@pytest.mark.asyncio
async def test_swaps_count_cancellations_and_the_rest_is_campers_who_left(repo: Any) -> None:
    """Both halves of the banner add up to the cancellations beside it: 4 = 2 swaps + 2 others, one camper's."""
    service = _wire(
        repo,
        {
            CURRENT: [
                # Left two sessions and kept a third: two cancellations, both swaps
                _camper(1, S1, "2026-11-12 20:00:00.000Z"),
                _camper(1, S2, "2026-11-13 20:00:00.000Z"),
                _camper(1, S3, "2026-11-12", status="enrolled"),
                # Left both sessions and holds no other: two cancellations, one camper gone
                _camper(2, S1, "2026-11-14 20:00:00.000Z"),
                _camper(2, S2, "2026-11-14 20:00:00.000Z"),
            ]
        },
    )

    result = await _get(service, today=date(2027, 12, 1))

    assert (result.cancelled_to_date, result.session_swap_count, result.departed_camper_count) == (4, 2, 1)


@pytest.mark.asyncio
async def test_a_swap_the_line_leaves_out_is_not_in_the_swap_count(repo: Any) -> None:
    """The banner reads "N of M cancellations are session swaps", so N counts only cancellations in M."""
    service = _wire(
        repo,
        {
            CURRENT: [
                _camper(1, S1, "2026-11-12 20:00:00.000Z"),
                _camper(1, S2, "2026-11-12", status="enrolled"),
                # Tidied after the season's last chart day: off the line
                _camper(2, S1, "2027-11-20 20:00:00.000Z"),
                _camper(2, S2, "2026-11-12", status="enrolled"),
            ]
        },
    )

    result = await _get(service, today=date(2027, 12, 1))

    assert (result.session_swap_count, result.cancelled_to_date) == (1, 1)


@pytest.mark.asyncio
async def test_the_status_history_is_not_read(repo: Any) -> None:
    service = _wire(repo, {CURRENT: [_camper(1, S1, "2026-11-12 20:00:00.000Z")]})
    repo.fetch_status_history_start = AsyncMock(side_effect=AssertionError("status history read"))

    result = await _get(service, compare_years=[PRIOR])

    assert not hasattr(result, "status_history_start")
    assert not [w for w in result.warnings if "registration dates" in w]


@pytest.mark.asyncio
async def test_a_dismissed_camper_is_a_cancellation_on_the_day_they_left(repo: Any) -> None:
    """Registration > Cancellations counts them, so this page does: on the line, their session's and the gender's."""
    service = _wire(repo, {CURRENT: [_camper(1, S1, "2026-11-12 20:00:00.000Z", status="dismissed")]})

    result = await _get(service, split_by_gender=True)

    assert (_on(result.combined.daily, 8), _on(result.combined.daily, 9)) == (0, 1)
    assert {c.session_cm_id: c.weekly[-1].enrolled for c in result.by_session} == {S1: 1}
    assert {c.gender: c.weekly[-1].enrolled for c in result.by_gender} == {"F": 1, "M": 0}
    assert (result.cancelled_to_date, result.session_swap_count, result.departed_camper_count) == (1, 0, 1)


@pytest.mark.asyncio
async def test_a_dismissed_camper_enrolled_in_the_same_session_only_moved(repo: Any) -> None:
    """An all-gender cabin is on its session's row: with a spot on the row, leaving the cabin is a move."""
    ag = 9100011
    camper = [
        _camper(1, ag, "2026-11-12 20:00:00.000Z", status="dismissed"),
        _camper(1, S1, "2026-11-12 20:00:00.000Z", status="enrolled"),
        _camper(2, S1, "2026-11-12 20:00:00.000Z"),
        _camper(2, ag, "2026-11-20 20:00:00.000Z", status="dismissed"),  # left both, the last of them on day 17
    ]
    sessions = {
        S1: _sess(S1, "Session 1", CURRENT),
        ag: _sess(ag, "Session 1 All-Gender", CURRENT, "ag", parent_id=S1),
    }
    _wire_years(repo, {CURRENT: sessions}, attendees={CURRENT: camper})

    result = await _get(VelocityService(repo))

    assert [_on(result.combined.daily, d) for d in (16, 17, 35)] == [0, 1, 1]
