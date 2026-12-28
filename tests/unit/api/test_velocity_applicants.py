"""Velocity counts applicants by the day they applied (owner, 2026-12-22): "I thought that was applicants, period?"

* Everyone who sent an application in counts, once each in a total and once in each session they applied to.
* The day is the day the family signed up, by the clock Day 1 reads (``api/services/applications.py``).
* Nothing takes an applicant off: who was enrolled on a day is the other view (``test_velocity_enrolled.py``).
* Every season is rebuilt from its records, this one included, and prior seasons are read on the same registration day.
"""

from datetime import date, timedelta
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock

import pytest

from api.schemas.velocity import DailyDataPoint, VelocityResponse
from api.services.velocity_service import VelocityService
from api.utils.session_metrics import Picked
from tests.unit.api.conftest import create_mock_session, wire_session_lineages

STARTS = {2026: date(2025, 11, 12), 2025: date(2024, 11, 12)}
S1, S2, AG = 1001, 1002, 1101
IMPORTED = "2026-02-05 19:45:18.389Z"  # long after both seasons opened: their forms and dates are the clock
LAST_DAY = 41 * 7 - 1  # a finished season's last chart day


def _on(day: int, year: int = 2026) -> str:
    return (STARTS[year] + timedelta(days=day)).isoformat()


def _app(
    pid: int,
    applied: int,
    *,
    session: int = S1,
    status_id: int = 2,
    left: int | None = None,
    year: int = 2026,
    gender: str = "F",
    identity: str = "",
    created: str = IMPORTED,
) -> Any:
    """One camper's application to one session: applied on a day of the season and, once gone, gone on another."""
    person = SimpleNamespace(gender=gender, gender_identity_name=identity, gender_identity_write_in="")
    return SimpleNamespace(
        person_id=pid,
        status="enrolled" if status_id == 2 else "other",
        status_id=status_id,
        effective_date=_on(applied, year),
        enrollment_date=_on(applied if left is None else left, year),
        created=created,
        expand={"session": SimpleNamespace(cm_id=session, session_type="main"), "person": person},
    )


def _repo(
    records: dict[int, list[Any]],
    forms: dict[int, dict[int, list[str]]] | None = None,
    sent_in: dict[tuple[int, int], str] | None = None,
    cleared: set[tuple[int, int]] | None = None,
) -> AsyncMock:
    repo = AsyncMock()
    sessions = {
        year: {
            S1: create_mock_session(S1, "Session 1", year=year, start_date=f"{year}-06-15", end_date=f"{year}-07-05"),
            S2: create_mock_session(S2, "Session 2", year=year, start_date=f"{year}-07-06", end_date=f"{year}-07-26"),
            AG: create_mock_session(
                AG,
                "AG Session 1",
                year=year,
                session_type="ag",
                parent_id=S1,
                start_date=f"{year}-06-15",
                end_date=f"{year}-07-05",
            ),
        }
        for year in STARTS
    }
    wire_session_lineages(repo, sessions, ())
    repo.fetch_registration_dates.side_effect = lambda year, **_kw: (
        {"priority_reg_date": STARTS[year].isoformat()} if year in STARTS else {}
    )
    repo.fetch_sessions.side_effect = lambda year, _types=None: sessions.get(year, {})
    repo.fetch_attendees_with_dates.side_effect = lambda year, **_kw: records.get(year, [])
    repo.fetch_first_charges.return_value = {}
    repo.fetch_application_times.side_effect = lambda year: (forms or {}).get(year, {})
    repo.fetch_sent_in_times.return_value = sent_in or {}
    repo.fetch_cleared_forms.return_value = cleared or set()
    return repo


async def _velocity(records: list[Any], *, on: int, repo: AsyncMock | None = None, **ask: Any) -> VelocityResponse:
    repo = repo or _repo({2026: records})
    return await VelocityService(repo).get_velocity(2026, today=STARTS[2026] + timedelta(days=on), **ask)


def _applied(points: list[DailyDataPoint]) -> dict[int, int]:
    return {p.day_offset: p.gross_enrolled for p in points}


class TestWhoCounts:
    @pytest.mark.asyncio
    @pytest.mark.parametrize("status_id", [1, 2, 4, 8, 16, 32, 64, 256])
    async def test_everyone_who_applied_counts_whatever_happened_next(self, status_id: int) -> None:
        result = await _velocity([_app(1, 0, status_id=status_id, left=3)], on=5)
        assert _applied(result.daily) == dict.fromkeys(range(6), 1)

    @pytest.mark.asyncio
    async def test_an_unfinished_registration_was_never_sent_in(self) -> None:
        assert _applied((await _velocity([_app(1, 0, status_id=512)], on=1)).daily) == {0: 0, 1: 0}

    @pytest.mark.asyncio
    async def test_a_form_cleared_without_being_sent_in_is_nobody_in_that_session(self) -> None:
        """Owner, 2026-12-23. The same camper still counts in the session they did apply to; the third camper's date
        moved to the day the form was cleared, so it had been sent in."""
        started, seen_cleared = "2025-11-12 20:00:03.000Z", "2025-11-15 20:00:03.000Z"
        records = [
            _app(9, 0, status_id=512, created="2025-11-01 20:00:03.000Z"),  # the sync was already running
            _app(1, 0, created=started),
            _app(1, 0, session=S2, status_id=1, left=3, created=started),
            _app(2, 0, status_id=1, left=3, created=started),
            _app(3, 3, status_id=1, left=3, created=started),
        ]
        cleared = {(1, S2), (2, S1), (3, S1)}
        repo = _repo({2026: records}, sent_in=dict.fromkeys(cleared, seen_cleared), cleared=cleared)
        result = await _velocity([], on=4, repo=repo)
        assert _applied(result.daily) == {0: 1, 1: 1, 2: 1, 3: 2, 4: 2}
        assert {c.session_cm_id: c.weekly[-1].gross_enrolled for c in result.by_session if c.weekly} == {S1: 2}

    @pytest.mark.asyncio
    async def test_a_camper_in_two_sessions_counts_once_in_the_total_and_once_in_each_session(self) -> None:
        result = await _velocity([_app(1, 0), _app(1, 2, session=S2), _app(2, 1, session=S2)], on=5)
        assert _applied(result.daily) == {0: 1, 1: 2, 2: 2, 3: 2, 4: 2, 5: 2}
        assert {c.session_cm_id: c.weekly[-1].gross_enrolled for c in result.by_session} == {S1: 1, S2: 2}

    @pytest.mark.asyncio
    async def test_an_ag_cabin_and_its_session_are_one_row(self) -> None:
        result = await _velocity([_app(1, 0), _app(1, 0, session=AG), _app(2, 0, session=AG)], on=1)
        assert {c.session_cm_id: c.weekly[-1].gross_enrolled for c in result.by_session} == {S1: 2}

    @pytest.mark.asyncio
    async def test_a_picked_session_counts_only_its_own_applications(self) -> None:
        """First application in the page's scope: the day they applied to this session, not to the one before it."""
        result = await _velocity([_app(1, 0), _app(1, 3, session=S2)], on=5, picked=Picked(S2))
        assert _applied(result.daily)[2] == 0
        assert _applied(result.daily)[3] == 1


class TestTheDayTheyApplied:
    @pytest.mark.asyncio
    async def test_a_form_started_on_the_opening_day_counts_the_day_it_was_sent_in(self) -> None:
        """Owner, 2026-12-23. Both campers started then; the second sent the form in on day 3."""
        started = "2025-11-12 20:00:03.000Z"
        already_there = _app(9, 0, status_id=512, created="2025-11-01 20:00:03.000Z")
        records = [already_there, _app(1, 0, created=started), _app(2, 0, created=started)]
        repo = _repo({2026: records}, sent_in={(2, S1): "2025-11-15 20:00:03.000Z"})
        assert _applied((await _velocity([], on=4, repo=repo)).daily) == {0: 1, 1: 1, 2: 1, 3: 2, 4: 2}

    @pytest.mark.asyncio
    async def test_a_batch_approved_the_next_day_counts_the_day_the_form_was_sent(self) -> None:
        repo = _repo({2026: [_app(1, 1), _app(2, 1)]}, {2026: {1: ["2025-11-12T18:05:00+00:00"]}})
        result = await _velocity([], on=2, repo=repo)
        assert _applied(result.daily) == {0: 1, 1: 2, 2: 2}

    @pytest.mark.asyncio
    async def test_a_season_the_sync_was_running_for_reads_its_first_sight_and_no_form(self) -> None:
        records = [
            _app(9, 5, created="2025-10-20 06:00:01.575Z", status_id=512),  # the sync was already running
            _app(1, 2, created="2025-11-12 20:00:03.000Z"),
        ]
        repo = _repo({2026: records})
        result = await _velocity([], on=5, repo=repo)
        assert _applied(result.daily)[0] == 1
        repo.fetch_application_times.assert_not_called()

    @pytest.mark.asyncio
    async def test_an_application_from_this_morning_counts_today(self) -> None:
        """Before 9am the camp day is still yesterday, and its record is dated the calendar day."""
        result = await _velocity([_app(1, 0), _app(2, 3)], on=2)
        assert _applied(result.daily) == {0: 1, 1: 1, 2: 2}

    @pytest.mark.asyncio
    async def test_an_application_after_a_finished_seasons_last_day_is_not_on_the_chart(self) -> None:
        last = (await _velocity([_app(1, 0), _app(2, LAST_DAY + 3)], on=LAST_DAY + 60)).daily[-1]
        assert (last.day_offset, last.gross_enrolled) == (LAST_DAY, 1)

    @pytest.mark.asyncio
    async def test_no_season_reads_the_nightly_count(self) -> None:
        repo = _repo({2026: [_app(1, 0)], 2025: [_app(1, 0, year=2025)]})
        await _velocity([], on=2, repo=repo, compare_years=[2025], split_by_gender=True)
        repo.fetch_enrollment_snapshots.assert_not_called()


class TestBeforeRegistrationOpened:
    @pytest.mark.asyncio
    async def test_applications_in_the_week_before_keep_their_day(self) -> None:
        result = await _velocity([_app(1, -3), _app(2, 0)], on=1)
        assert _applied(result.daily) == {-7: 0, -6: 0, -5: 0, -4: 0, -3: 1, -2: 1, -1: 1, 0: 2, 1: 2}
        assert [w.week_number for w in result.weekly] == [0, 1]

    @pytest.mark.asyncio
    async def test_a_longer_run_up_is_squeezed_into_one_week_and_the_lines_still_add_up(self) -> None:
        records = [_app(1, -70, gender="M"), _app(2, -35, session=S2), _app(3, -1), _app(4, 0)]
        result = await _velocity(records, on=0, split_by_gender=True)
        total = _applied(result.daily)
        assert total == {-7: 1, -6: 1, -5: 1, -4: 2, -3: 2, -2: 2, -1: 3, 0: 4}
        lines = {c.gender: _applied(c.daily) for c in result.by_gender}
        assert {day: lines["M"][day] + lines["F"][day] for day in total} == total

    @pytest.mark.asyncio
    async def test_a_form_sent_the_night_before_is_on_the_chart(self) -> None:
        """CampMinder dates it the opening day; the form says the evening before."""
        repo = _repo({2026: [_app(1, 0)]}, {2026: {1: ["2025-11-12T07:30:00+00:00"]}})
        assert _applied((await _velocity([], on=0, repo=repo)).daily)[-1] == 1

    @pytest.mark.asyncio
    async def test_a_prior_season_is_read_on_the_real_day_however_each_run_up_is_squeezed(self) -> None:
        """30 days before opening: last year's first campers came 40 and 20 days before theirs, so one of them had."""
        prior = [_app(1, -40, year=2025), _app(2, -20, year=2025), _app(3, 0, year=2025)]
        repo = _repo({2026: [_app(1, -60)], 2025: prior})
        result = await _velocity([], on=-30, repo=repo, compare_years=[2025])
        [before], [row] = result.prior_years, result.prior_year_session_summaries
        assert (before.applications_at_current_point, before.at_current_point) == (1, 1)
        assert (row.applications_at_current_week, row.enrolled_at_current_week) == (1, 1)
        assert result.current_day_offset == result.daily[-1].day_offset  # where this year's line ends on the chart

    @pytest.mark.asyncio
    async def test_before_the_season_opens_only_its_run_up_is_drawn(self) -> None:
        early = await _velocity([_app(1, -5)], on=-2)
        assert _applied(early.daily) == {-7: 0, -6: 0, -5: 1, -4: 1, -3: 1, -2: 1}
        nobody_yet = await _velocity([_app(1, 0, status_id=512)], on=-2)
        assert nobody_yet.daily == []


class TestTheSeasonBefore:
    @pytest.mark.asyncio
    @pytest.mark.parametrize("phase", ["priority_reg_date", "early_reg_date", "open_reg_date"])
    async def test_it_is_read_on_the_same_day_on_an_opening_date_too(self, phase: str) -> None:
        day = {"priority_reg_date": 0, "early_reg_date": 7, "open_reg_date": 21}[phase]
        records = {
            2026: [_app(1, 0)],
            2025: [_app(1, day, year=2025), _app(2, day + 1, year=2025), _app(3, day, year=2025, session=S2)],
        }
        repo = _repo(records)
        repo.fetch_registration_dates.side_effect = lambda year, **_kw: {
            "priority_reg_date": STARTS[year].isoformat(),
            phase: _on(day, year),
        }
        result = await _velocity([], on=day, repo=repo, compare_years=[2025])
        assert result.prior_years[0].applications_at_current_point == 2
        assert result.prior_years[0].at_current_point == 2  # enrolled the day they applied here

    @pytest.mark.asyncio
    async def test_both_counts_are_there_at_the_same_day_and_at_the_end(self) -> None:
        records = {
            2026: [_app(1, 0)],
            2025: [
                _app(1, 0, year=2025),
                _app(2, 0, year=2025, status_id=32, left=3),
                _app(3, 40, year=2025, status_id=32, left=60),
                _app(4, 40, year=2025),
            ],
        }
        result = await _velocity([], on=5, repo=_repo(records), compare_years=[2025])
        [prior] = result.prior_years
        assert (prior.applications_at_current_point, prior.at_current_point) == (2, 1)
        [row] = result.prior_year_session_summaries
        assert (row.applications_at_current_week, row.enrolled_at_current_week) == (2, 1)
        assert (row.final_applications, row.final_enrolled) == (4, 2)
        [cancelled] = result.prior_year_cancelled_to_date
        assert (cancelled.cancelled_at_current_week, cancelled.cancelled_final) == (1, 2)

    @pytest.mark.asyncio
    async def test_a_season_that_ran_none_of_it_is_a_line_at_zero_and_one_with_no_records_is_no_line(self) -> None:
        elsewhere = _repo({2026: [_app(1, 0, session=S2)], 2025: [_app(1, 0, year=2025)]})
        result = await _velocity([], on=5, repo=elsewhere, picked=Picked(S2), compare_years=[2025])
        assert result.prior_years[0].applications_at_current_point == 0
        assert len(result.prior_years[0].daily) == LAST_DAY + 1

        unsynced = await _velocity([_app(1, 0)], on=5, compare_years=[2025])
        assert unsynced.prior_years[0].daily == []
        assert unsynced.prior_years[0].applications_at_current_point is None


class TestSplitByGender:
    @pytest.mark.asyncio
    async def test_by_identity_every_applicant_has_a_line_and_a_fallback_counts_once(self) -> None:
        records = [
            _app(1, 0, gender="F", identity="Girl/woman"),
            _app(2, 0, gender="M"),
            _app(2, 0, gender="M", session=S2, status_id=8),
            _app(3, 0, gender=""),
        ]
        result = await _velocity(records, on=1, split_by_gender=True, gender_basis="identity")
        assert {c.gender: c.weekly[-1].gross_enrolled for c in result.by_gender} == {
            "Girl/woman": 1,
            "Boy/man": 1,
            "No answer": 1,
        }
        assert result.gender_fallback_count == 1
        assert {b.session_cm_id: b.applications for b in result.session_gender_breakdown} == {
            S1: {"Girl/woman": 1, "Boy/man": 1, "No answer": 1},
            S2: {"Boy/man": 1},
        }
