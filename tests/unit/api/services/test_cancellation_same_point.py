"""Cancellations compares with the same point last year while registration is live (PM-8 A, decision 7).

``calculate_cancellations(year, ..., same_point_of=S)`` reads ``year`` at the registration day season S
has reached today. Cancelled by day N = a cancelled, withdrawn or dismissed record whose cancellation
(its ``enrollment_date``, the date ``day_enrolled.enrolled_on`` reads "left by N" from) is on or before the
cutoff; "still enrolled elsewhere" is the enrolled-at-N set (enrolled by N, not cancelled by N).
Every figure built from those two sets reads the same day. The figures that need status history (the
status before cancelling, Re-enrolled) read the same day only when that history covers the compare
year's whole registration year; otherwise they are None: no comparison, never a final figure.
"""

from dataclasses import dataclass, field
from datetime import date
from typing import Any
from unittest.mock import AsyncMock

import pytest

from api.services.cancellation_service import CancellationService
from api.utils.session_metrics import Picked
from bunking.session_lineage import LineageRow
from tests.unit.api.conftest import wire_session_lineages

PRIOR = 2025
CURRENT = 2026
ANCHORS = {CURRENT: "2025-11-12", PRIOR: "2024-11-12"}
STATUS_IDS = {"enrolled": 2, "cancelled": 32, "withdrawn": 256, "dismissed": 64}
TYPES = ["main", "embedded", "ag", "quest"]


@dataclass
class _Session:
    cm_id: int
    name: str
    session_type: str = "main"
    parent_id: int | None = None
    start_date: str | None = None
    end_date: str | None = None


@dataclass
class _Person:
    person_id: int
    gender: str | None = "F"
    grade: int | None = 5


@dataclass
class _Att:
    person_id: int
    status: str
    status_id: int
    effective_date: str
    enrollment_date: str
    expand: dict[str, Any] = field(default_factory=dict)


@dataclass
class _History:
    person_id: int
    old_status: str
    new_status: str
    detected_at: str
    expand: dict[str, Any] = field(default_factory=dict)


def _sessions(year: int) -> dict[int, _Session]:
    # Dated in the year asked for: 2026 stays live until its last session starts (2026-07-26)
    return {
        1000: _Session(1000, "Session 2", start_date=f"{year}-06-28", end_date=f"{year}-07-18"),
        1001: _Session(1001, "Session 3", start_date=f"{year}-07-26", end_date=f"{year}-08-08"),
    }


def _att(pid: int, sid: int, status: str, registered: str, posted: str) -> _Att:
    return _Att(pid, status, STATUS_IDS[status], registered, posted, {"session": _sessions(PRIOR)[sid]})


# 2025, read at day 110 of 2026's season (2026-03-02) -> cutoff 2025-03-02
PRIOR_ATTENDEES = [
    # Emma: cancelled Session 2 by the cutoff, still enrolled in Session 3 then: a swap
    _att(1000001, 1000, "cancelled", "2024-11-12", "2025-01-10"),
    _att(1000001, 1001, "enrolled", "2024-11-12", "2024-11-12"),
    # Liam: cancelled after the cutoff: not cancelled yet then
    _att(1000002, 1000, "cancelled", "2024-11-13", "2025-05-01"),
    # Olivia: withdrew by the cutoff, nothing else: a departure
    _att(1000003, 1001, "withdrawn", "2024-11-20", "2025-02-01"),
    # Riley: dismissed on the cutoff day itself: counts
    _att(1000004, 1000, "dismissed", "2024-11-12", "2025-03-02"),
    # Samuel: cancelled by the cutoff; his other enrolment came after it, so he had left camp then
    _att(1000005, 1001, "cancelled", "2024-12-01", "2025-02-15"),
    _att(1000005, 1000, "enrolled", "2025-04-01", "2025-04-01"),
    # No cancellation date: cannot be placed on a day, so never "cancelled by" one
    _att(1000006, 1000, "cancelled", "2024-11-12", ""),
]

HISTORY_TO_CANCELLED = [
    _History(1000001, "enrolled", "cancelled", "2025-01-10 20:00:00.000Z"),
    _History(1000005, "waitlisted", "cancelled", "2025-02-15 20:00:00.000Z"),
    _History(1000002, "enrolled", "cancelled", "2025-05-01 20:00:00.000Z"),
]
HISTORY_RE_ENROLLED = [
    _History(1000001, "cancelled", "enrolled", "2025-01-20 20:00:00.000Z"),
    _History(1000003, "cancelled", "enrolled", "2025-04-01 20:00:00.000Z"),
]
for _h in HISTORY_TO_CANCELLED + HISTORY_RE_ENROLLED:
    _h.expand = {"session": _sessions(PRIOR)[1000]}


def _repo(history_start: str | None = None) -> AsyncMock:
    repo = AsyncMock()

    async def fetch_sessions(year: int, session_types: Any = None) -> dict[int, _Session]:
        return {k: s for k, s in _sessions(year).items() if session_types is None or s.session_type in session_types}

    async def fetch_attendees(year: int, status_filter: Any = None, expand_person: bool = False) -> list[Any]:
        wanted = status_filter if isinstance(status_filter, list) else [status_filter or "enrolled"]
        return [a for a in PRIOR_ATTENDEES if a.status in wanted]

    async def with_dates(year: int, session_cm_id: int | None = None, expand_person: bool = False) -> list[Any]:
        return list(PRIOR_ATTENDEES)

    async def fetch_dates(year: int, *, strict: bool = False) -> dict[str, str]:
        return {"priority_reg_date": ANCHORS[year]} if year in ANCHORS else {}

    async def fetch_history(year: int, old_status: str | None = None, new_statuses: Any = None) -> list[Any]:
        if "enrolled" in new_statuses:
            return list(HISTORY_RE_ENROLLED)
        return list(HISTORY_TO_CANCELLED)

    repo.fetch_sessions.side_effect = fetch_sessions
    repo.fetch_attendees.side_effect = fetch_attendees
    repo.fetch_attendees_with_dates.side_effect = with_dates
    repo.fetch_first_charges.return_value = {}
    repo.fetch_application_times.return_value = {}
    repo.fetch_registration_dates.side_effect = fetch_dates
    repo.fetch_status_history.side_effect = fetch_history
    repo.fetch_status_history_start.return_value = history_start
    repo.fetch_persons.return_value = {i: _Person(i, grade=5 if i < 1000004 else 6) for i in range(1000001, 1000007)}
    return repo


async def _same_day(repo: AsyncMock) -> Any:
    return await CancellationService(repo).calculate_cancellations(
        PRIOR, session_types=TYPES, same_point_of=CURRENT, today=date(2026, 3, 2)
    )


class TestCancellationsSamePoint:
    @pytest.mark.asyncio
    async def test_says_which_day_it_read(self) -> None:
        result = await _same_day(_repo())

        assert result.prior_basis == "same_point"
        assert result.day_offset == 110
        assert result.as_of_date == "2025-03-02"

    @pytest.mark.asyncio
    async def test_counts_the_cancellations_dated_by_the_cutoff(self) -> None:
        result = await _same_day(_repo())

        assert result.total_cancelled == 4  # Emma, Olivia, Riley, Samuel

    @pytest.mark.asyncio
    async def test_an_evening_cancellation_counts_on_its_own_day(self) -> None:
        """9pm at camp on the cutoff day (2025-03-02) is already the 3rd in UTC, how the time is stored."""
        repo = _repo()
        repo.fetch_attendees.side_effect = None
        repo.fetch_attendees.return_value = [
            _att(1000003, 1000, "cancelled", "2025-02-20", "2025-03-03 05:00:00.000Z"),
            _att(1000004, 1000, "cancelled", "2025-02-20", "2025-03-04 05:00:00.000Z"),
        ]
        result = await _same_day(repo)
        assert result.total_cancelled == 1
        assert result.avg_days_to_cancellation == 10.0  # Feb 20 to Mar 2

    @pytest.mark.asyncio
    async def test_an_opening_date_reads_the_same_day_and_not_the_day_after(self) -> None:
        """Owner, 2026-12-22: "align cancellations compare with day-to-day too". A cancellation has its own day."""
        repo = _repo()
        for read in (repo.fetch_attendees, repo.fetch_attendees_with_dates):
            read.side_effect = None
            read.return_value = [
                _att(1000001, 1000, "cancelled", "2024-11-12", "2024-11-12"),
                _att(1000002, 1000, "cancelled", "2024-11-12", "2024-11-13"),
            ]
        result = await CancellationService(repo).calculate_cancellations(
            PRIOR, session_types=TYPES, same_point_of=CURRENT, today=date(2025, 11, 12)
        )
        assert (result.total_cancelled, result.as_of_date) == (1, "2024-11-12")

    @pytest.mark.asyncio
    async def test_still_attending_reads_who_was_enrolled_then(self) -> None:
        result = await _same_day(_repo())

        assert (result.has_other_sessions, result.no_other_sessions) == (1, 3)
        assert (result.session_swap_count, result.true_departure_count) == (1, 3)

    @pytest.mark.asyncio
    async def test_still_attending_needs_a_spot_by_the_day_not_an_application(self) -> None:
        """She applied for Session 3 before the day read (2025-03-02) and was approved after it."""
        repo = _repo()
        records = [
            _att(1000001, 1000, "cancelled", "2024-11-12", "2025-01-10"),
            _att(1000001, 1001, "enrolled", "2025-02-20", "2025-03-10"),
        ]
        repo.fetch_attendees.side_effect = None
        repo.fetch_attendees.return_value = records[:1]
        repo.fetch_attendees_with_dates.side_effect = None
        repo.fetch_attendees_with_dates.return_value = records

        result = await _same_day(repo)

        assert (result.has_other_sessions, result.no_other_sessions) == (0, 1)

    @pytest.mark.asyncio
    async def test_by_session_reads_the_same_day(self) -> None:
        result = await _same_day(_repo())

        rows = {
            s.session_name: (s.total_cancelled, s.has_other_sessions, s.no_other_sessions) for s in result.by_session
        }
        assert rows == {"Session 2": (2, 1, 1), "Session 3": (2, 0, 2)}

    @pytest.mark.asyncio
    async def test_grade_and_gender_read_the_same_day(self) -> None:
        result = await _same_day(_repo())

        assert {g.grade: g.count for g in result.by_grade} == {5: 2, 6: 2}
        assert sum(g.count for g in result.by_gender) == 4

    @pytest.mark.asyncio
    async def test_time_to_cancel_and_registration_month_read_the_same_day(self) -> None:
        result = await _same_day(_repo())

        # Non-swaps: Olivia 73 days, Riley 110, Samuel 76
        assert result.avg_days_to_cancellation == 86.3
        assert result.median_days_to_cancellation == 76.0
        assert {m.month: m.count for m in result.by_registration_month} == {"Nov 2024": 3, "Dec 2024": 1}

    @pytest.mark.asyncio
    async def test_without_history_for_the_whole_year_the_status_figures_have_no_comparison(self) -> None:
        repo = _repo(history_start="2025-02-11 23:10:17.859Z")  # started after the 2025 anchor

        result = await _same_day(repo)

        assert result.was_enrolled is None
        assert result.was_waitlisted is None
        assert result.was_applied is None
        assert result.other_prior_status is None
        assert result.total_re_enrolled is None
        repo.fetch_status_history.assert_not_awaited()

    @pytest.mark.asyncio
    async def test_no_history_at_all_has_no_comparison_either(self) -> None:
        result = await _same_day(_repo(history_start=None))

        assert result.was_enrolled is None
        assert result.total_re_enrolled is None

    @pytest.mark.asyncio
    async def test_history_covering_the_year_reads_the_changes_recorded_by_the_cutoff(self) -> None:
        result = await _same_day(_repo(history_start="2024-10-01 12:00:00.000Z"))

        assert result.was_enrolled == 1  # Emma; Liam's change came after the cutoff
        assert result.was_waitlisted == 1  # Samuel
        assert result.total_re_enrolled == 1  # Emma; Olivia re-enrolled after it


class TestCancellationsUnavailable:
    """MG-8: dates that can't be used are no comparison, never a quiet final."""

    @pytest.mark.asyncio
    async def test_the_compared_years_unreadable_dates_fail_the_read(self) -> None:
        """It used to compare with the season's final as if it were the same day."""
        repo = _repo()
        dates = repo.fetch_registration_dates.side_effect

        async def fails(year: int, *, strict: bool = False) -> dict[str, str]:
            if year == PRIOR:
                raise RuntimeError("config unavailable")
            return dict(await dates(year))

        repo.fetch_registration_dates.side_effect = fails

        with pytest.raises(RuntimeError, match="config unavailable"):
            await _same_day(repo)

    @pytest.mark.asyncio
    async def test_a_seasons_own_unreadable_dates_fail_the_read(self) -> None:
        """Its rows by the day applied are read off them."""
        repo = _repo()
        repo.fetch_registration_dates.side_effect = RuntimeError("config unavailable")

        with pytest.raises(RuntimeError, match="config unavailable"):
            await CancellationService(repo).calculate_cancellations(PRIOR, session_types=TYPES)

    @pytest.mark.asyncio
    async def test_unreadable_dates_say_unavailable(self) -> None:
        repo = _repo()
        dates = repo.fetch_registration_dates.side_effect

        async def fails(year: int) -> dict[str, str]:
            if year == CURRENT:
                raise RuntimeError("config unavailable")
            return dict(await dates(year))

        repo.fetch_registration_dates.side_effect = fails

        result = await CancellationService(repo).calculate_cancellations(
            PRIOR, session_types=TYPES, same_point_of=CURRENT, today=date(2026, 3, 2)
        )

        assert result.prior_basis == "unavailable"
        assert result.prior_unavailable_reason == "season_dates_unreadable"
        assert result.as_of_date is None
        assert result.day_offset is None

    @pytest.mark.asyncio
    async def test_a_season_with_no_dates_says_unavailable(self) -> None:
        repo = _repo()

        async def fetch_dates(year: int, *, strict: bool = False) -> dict[str, str]:
            return {}

        repo.fetch_registration_dates.side_effect = fetch_dates

        result = await CancellationService(repo).calculate_cancellations(
            PRIOR, session_types=TYPES, same_point_of=CURRENT, today=date(2026, 3, 2)
        )

        assert result.prior_basis == "unavailable"
        assert result.prior_unavailable_reason == "no_registration_anchor"

    @pytest.mark.asyncio
    async def test_a_season_that_is_over_has_no_reason(self) -> None:
        result = await CancellationService(_repo()).calculate_cancellations(
            PRIOR, session_types=TYPES, same_point_of=CURRENT, today=date(2026, 7, 26)
        )

        assert result.prior_basis == "final"
        assert result.prior_unavailable_reason is None


class TestCancellationsFinal:
    @pytest.mark.asyncio
    async def test_after_the_season_reads_the_year_as_it_stands(self) -> None:
        result = await CancellationService(_repo(history_start="2024-10-01 12:00:00.000Z")).calculate_cancellations(
            PRIOR, session_types=TYPES, same_point_of=CURRENT, today=date(2026, 7, 26)
        )

        assert result.prior_basis == "final"
        assert result.as_of_date is None
        assert result.total_cancelled == 6
        assert result.has_other_sessions == 2
        assert result.was_enrolled is not None

    @pytest.mark.asyncio
    @pytest.mark.parametrize("history_start", [None, "2025-02-11 23:10:17.859Z"])
    async def test_a_final_with_no_history_for_its_whole_year_has_no_status_comparison(
        self, history_start: str | None
    ) -> None:
        """Nothing was recorded (or only part), so its 0 is no answer: only the figures that need history go."""
        repo = _repo(history_start=history_start)

        result = await CancellationService(repo).calculate_cancellations(
            PRIOR, session_types=TYPES, same_point_of=CURRENT, today=date(2026, 7, 26)
        )

        assert result.prior_basis == "final"
        assert result.was_enrolled is None
        assert result.was_waitlisted is None
        assert result.was_applied is None
        assert result.other_prior_status is None
        assert result.total_re_enrolled is None
        # Cards that don't read the history keep their comparison
        assert result.total_cancelled == 6
        assert result.has_other_sessions == 2

    @pytest.mark.asyncio
    async def test_a_plain_read_has_no_basis(self) -> None:
        result = await CancellationService(_repo()).calculate_cancellations(PRIOR, session_types=TYPES)

        assert result.prior_basis is None
        assert result.total_cancelled == 6


# A program run in two parts (one lineage at one position), 2025 read at the cutoff 2025-03-02
PROGRAM = {
    9100041: _Session(9100041, "Program", start_date="2025-06-28", end_date="2025-07-18"),
    9100042: _Session(9100042, "Program Route", start_date="2025-06-28", end_date="2025-07-18"),
}


def _part(pid: int, sid: int, status: str, registered: str, posted: str) -> _Att:
    return _Att(pid, status, STATUS_IDS[status], registered, posted, {"session": PROGRAM[sid]})


def _program_repo(attendees: list[_Att]) -> AsyncMock:
    repo = _repo()

    async def fetch_sessions(year: int, session_types: Any = None) -> dict[int, _Session]:
        # The current season keeps its own sessions: they decide the day it has reached
        season = PROGRAM if year == PRIOR else _sessions(year)
        return {k: s for k, s in season.items() if session_types is None or s.session_type in session_types}

    async def fetch_attendees(year: int, status_filter: Any = None, expand_person: bool = False) -> list[Any]:
        wanted = status_filter if isinstance(status_filter, list) else [status_filter or "enrolled"]
        return [a for a in attendees if a.status in wanted]

    async def with_dates(year: int, session_cm_id: int | None = None, expand_person: bool = False) -> list[Any]:
        return list(attendees)

    async def fetch_history(year: int, old_status: str | None = None, new_statuses: Any = None) -> list[Any]:
        return []

    repo.fetch_sessions.side_effect = fetch_sessions
    repo.fetch_attendees.side_effect = fetch_attendees
    repo.fetch_attendees_with_dates.side_effect = with_dates
    repo.fetch_first_charges.return_value = {}
    repo.fetch_application_times.return_value = {}
    repo.fetch_status_history.side_effect = fetch_history
    wire_session_lineages(
        repo,
        {PRIOR: PROGRAM},
        (
            LineageRow(PRIOR, 9100041, "MAIN:program", role="part"),
            LineageRow(PRIOR, 9100042, "MAIN:program", role="part"),
        ),
    )
    return repo


class TestAProgramRowAtTheSamePoint:
    """A person leaving a program row is dated at their LAST cancellation on it (#3550): until then they still
    held a part, so at an earlier day they had moved, not left."""

    @pytest.mark.asyncio
    async def test_a_person_who_still_held_a_part_at_the_cutoff_had_not_left_the_row(self) -> None:
        repo = _program_repo(
            [
                # Left the first part before the cutoff, the second only after it
                _part(1000021, 9100041, "cancelled", "2024-11-12", "2025-01-10"),
                _part(1000021, 9100042, "cancelled", "2024-11-12", "2025-05-01"),
                # Left both parts by the cutoff
                _part(1000022, 9100041, "cancelled", "2024-11-12", "2025-01-10"),
                _part(1000022, 9100042, "withdrawn", "2024-11-12", "2025-02-01"),
            ]
        )

        result = await _same_day(repo)

        assert result.prior_basis == "same_point"
        assert [(s.session_cm_id, s.total_cancelled) for s in result.by_session] == [(9100041, 1)]
        # The card says the same (owner, 2026-12-28): the other camper still held a part that day
        assert result.total_cancelled == 1

    @pytest.mark.asyncio
    async def test_once_every_part_is_cancelled_the_person_counts_on_the_row(self) -> None:
        repo = _program_repo(
            [
                _part(1000021, 9100041, "cancelled", "2024-11-12", "2025-01-10"),
                _part(1000021, 9100042, "cancelled", "2024-11-12", "2025-03-01"),
            ]
        )

        result = await _same_day(repo)

        assert [(s.session_cm_id, s.total_cancelled) for s in result.by_session] == [(9100041, 1)]


class TestCancellationsLengthNotRun:
    """A length a season ran no camp session of is no program there: its zero cancellations are no comparison."""

    @pytest.mark.asyncio
    async def test_a_length_the_season_did_not_run_says_so(self) -> None:
        result = await CancellationService(_repo()).calculate_cancellations(
            PRIOR, session_types=TYPES, picked=Picked(lengths="1-week"), same_point_of=CURRENT, today=date(2026, 3, 2)
        )

        assert result.length_not_run is True
        assert result.total_cancelled == 0

    @pytest.mark.asyncio
    async def test_a_length_it_ran_does_not(self) -> None:
        # Session 2 is 20 days (3-week), Session 3 is 13 days (2-week)
        for length in ("3-week", "2-week"):
            result = await CancellationService(_repo()).calculate_cancellations(
                PRIOR,
                session_types=TYPES,
                picked=Picked(lengths=length),
                same_point_of=CURRENT,
                today=date(2026, 3, 2),
            )
            assert result.length_not_run is False, length

    @pytest.mark.asyncio
    async def test_no_length_asked_for_is_never_not_run(self) -> None:
        assert (await _same_day(_repo())).length_not_run is False

    @pytest.mark.asyncio
    async def test_a_length_only_a_teen_program_ran_says_so(self) -> None:
        """A 1-week teen program, no 1-week camp session: "No camp session of 1 week", not a plain no program."""
        repo = _repo()
        plain = repo.fetch_sessions.side_effect

        async def with_teen(year: int, session_types: Any = None) -> dict[int, _Session]:
            found: dict[int, _Session] = await plain(year, session_types)
            teen = _Session(1002, "Teen program", "tli", start_date=f"{year}-07-01", end_date=f"{year}-07-05")
            if session_types is None or "tli" in session_types:
                found[1002] = teen
            return found

        repo.fetch_sessions.side_effect = with_teen
        result = await CancellationService(repo).calculate_cancellations(
            PRIOR, session_types=TYPES, picked=Picked(lengths="1-week"), same_point_of=CURRENT, today=date(2026, 3, 2)
        )
        assert (result.length_not_run, result.length_teens_only) == (True, True)
        nobody = await CancellationService(_repo()).calculate_cancellations(
            PRIOR, session_types=TYPES, picked=Picked(lengths="1-week"), same_point_of=CURRENT, today=date(2026, 3, 2)
        )
        assert (nobody.length_not_run, nobody.length_teens_only) == (True, False)
