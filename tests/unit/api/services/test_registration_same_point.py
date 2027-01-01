"""Overview compares with the same point last year while registration is live (decision 7, PR 7).

``calculate_registration(year, ..., same_point_of=S)`` reads ``year`` at the registration day
season S has reached today: enrolled at day N = given a spot by N and not gone by N (``day_enrolled.py``), the rule
every enrolled page uses. After season S, or when ``year`` has no anchor, it reads ``year`` as it
stands now ("final"). A past waitlist cannot be rebuilt, so a same-point read has no waitlist.
"""

from dataclasses import dataclass
from datetime import date
from typing import Any
from unittest.mock import AsyncMock

import pytest

from api.services.registration_service import RegistrationService
from api.utils.session_metrics import Picked
from bunking.session_lineage import LineageRow
from tests.unit.api.conftest import wire_session_lineages

PRIOR = 2025
CURRENT = 2026
ANCHORS = {CURRENT: "2025-11-12", PRIOR: "2024-11-12"}


@dataclass
class _Session:
    cm_id: int
    name: str
    session_type: str = "main"
    parent_id: int | None = None
    start_date: str | None = "2025-06-15"
    end_date: str | None = "2025-07-05"


@dataclass
class _Person:
    person_id: int
    gender: str | None = "F"
    grade: int | None = 5
    years_at_camp: int | None = 1
    school: str | None = None
    address: dict[str, Any] | None = None
    household_id: int | None = None
    normalized_school: str | None = None
    normalized_city: str | None = None
    address_city: str | None = None
    normalized_congregation: str | None = None


@dataclass
class _Att:
    person_id: int
    status: str
    status_id: int
    effective_date: str
    enrollment_date: str
    expand: dict[str, Any]


# PM-8: the viewed season stays live until its last summer session starts, so the one session the
# repo returns for every year starts after every "today" these tests read 2026 at.
SESSION = _Session(1000, "Session 2", start_date="2026-06-14", end_date="2026-07-03")
STATUS_IDS = {"enrolled": 2, "cancelled": 32, "withdrawn": 256, "waitlisted": 8}


def _att(pid: int, status: str, registered: str, posted: str | None = None) -> _Att:
    return _Att(
        person_id=pid,
        status=status,
        status_id=STATUS_IDS[status],
        effective_date=registered,
        enrollment_date=posted or registered,
        expand={"session": SESSION},
    )


# 2025, read at day 110 of 2026's season (2026-03-02) -> cutoff 2025-03-02 (day 110 from 2024-11-12)
PRIOR_ATTENDEES = [
    _att(1, "enrolled", "2024-11-12"),  # registered on the priority day, still enrolled
    _att(2, "enrolled", "2025-03-02"),  # registered on the cutoff day itself: counts
    _att(3, "enrolled", "2025-04-20"),  # registered after the cutoff: not yet enrolled then
    _att(4, "cancelled", "2024-11-13", "2025-05-01"),  # cancelled after the cutoff: enrolled then
    _att(5, "cancelled", "2024-11-13", "2025-01-10"),  # cancelled by the cutoff
    _att(6, "withdrawn", "2024-11-20", "2025-02-01"),  # withdrawn by the cutoff: not enrolled, not "cancelled"
    _att(7, "waitlisted", "2024-12-01"),  # a waitlist cannot be rebuilt
]


def _repo(
    attendees: list[_Att], dates: dict[int, str] | None = None, charges: dict[tuple[int, int], str] | None = None
) -> AsyncMock:
    dates = ANCHORS if dates is None else dates
    repo = AsyncMock()

    async def fetch_attendees(year: int, status_filter: Any = None, expand_person: bool = False) -> list[Any]:
        wanted = status_filter[0] if isinstance(status_filter, list) else (status_filter or "enrolled")
        return [a for a in attendees if a.status == wanted]

    async def fetch_dates(year: int, *, strict: bool = False) -> dict[str, str]:
        return {"priority_reg_date": dates[year]} if year in dates else {}

    async def with_dates(year: int, session_cm_id: int | None = None, expand_person: bool = False) -> list[Any]:
        return list(attendees)

    repo.fetch_attendees.side_effect = fetch_attendees
    repo.fetch_registration_dates.side_effect = fetch_dates
    repo.fetch_attendees_with_dates.side_effect = with_dates
    repo.fetch_first_charges.return_value = charges or {}
    repo.fetch_sessions.return_value = {1000: SESSION}
    repo.fetch_persons.return_value = {i: _Person(i) for i in range(1, 8)}
    repo.fetch_summer_enrollment_history.return_value = []
    return repo


class TestRegistrationSamePoint:
    @pytest.mark.asyncio
    async def test_live_season_reads_the_prior_year_at_the_same_registration_day(self) -> None:
        service = RegistrationService(_repo(PRIOR_ATTENDEES))

        result = await service.calculate_registration(PRIOR, same_point_of=CURRENT, today=date(2026, 3, 2))

        assert result.prior_basis == "same_point"
        assert result.day_offset == 110
        assert result.as_of_date == "2025-03-02"
        # 1, 2 and 4 were registered by the day and not cancelled by it
        assert result.total_enrolled == 3
        assert sum(s.count for s in result.by_session) == 3
        assert result.new_vs_returning.new_count + result.new_vs_returning.returning_count == 3
        # 5 cancelled by the day; 6 withdrew, which Overview's Cancelled never counts
        assert result.total_cancelled == 1
        assert result.total_waitlisted is None

    @pytest.mark.asyncio
    async def test_the_priority_date_reads_the_priority_date(self) -> None:
        """Owner, 2026-12-22: same day with same day. Until then day 0 read the prior through day 1."""
        attendees = [_att(1, "enrolled", "2024-11-12"), _att(2, "enrolled", "2024-11-13")]
        service = RegistrationService(_repo(attendees))

        result = await service.calculate_registration(PRIOR, same_point_of=CURRENT, today=date(2025, 11, 12))

        assert result.prior_basis == "same_point"
        assert result.day_offset == 0
        assert result.as_of_date == "2024-11-12"
        assert result.total_enrolled == 1

    @pytest.mark.asyncio
    async def test_a_camper_counts_from_the_day_they_were_enrolled_not_the_day_they_applied(self) -> None:
        """All four applied before the day read (2025-03-02); two had a spot by then."""
        attendees = [
            _att(1, "enrolled", "2025-02-20", "2025-02-24"),  # approved four days later
            _att(2, "enrolled", "2025-02-20", "2025-03-10"),  # still waiting for approval on the day
            _att(3, "cancelled", "2025-02-20", "2025-04-20"),  # given a spot after the day, left later
            _att(4, "enrolled", "2025-02-20", "2025-04-01"),  # charged by the day; the status date moved since
        ]
        charges = {(3, 1000): "2025-03-10 20:00:00.000Z", (4, 1000): "2025-02-25 20:00:00.000Z"}
        service = RegistrationService(_repo(attendees, charges=charges))

        result = await service.calculate_registration(PRIOR, same_point_of=CURRENT, today=date(2026, 3, 2))

        assert result.total_enrolled == 2
        assert sum(s.count for s in result.by_session) == 2

    @pytest.mark.asyncio
    async def test_unreadable_charges_fail_the_read(self) -> None:
        """Never a quiet fall-back to the day they applied."""
        repo = _repo(PRIOR_ATTENDEES)
        repo.fetch_first_charges.side_effect = RuntimeError("charges unavailable")
        with pytest.raises(RuntimeError, match="charges unavailable"):
            await RegistrationService(repo).calculate_registration(PRIOR, same_point_of=CURRENT, today=date(2026, 3, 2))

    @pytest.mark.asyncio
    async def test_before_the_anchor_counts_every_earlier_registration(self) -> None:
        attendees = [_att(1, "enrolled", "2024-09-01"), _att(2, "enrolled", "2024-11-12")]
        service = RegistrationService(_repo(attendees))

        result = await service.calculate_registration(PRIOR, same_point_of=CURRENT, today=date(2025, 11, 2))

        assert result.day_offset == -10
        assert result.as_of_date == "2024-11-02"
        assert result.total_enrolled == 1

    @pytest.mark.asyncio
    async def test_after_the_season_reads_the_final(self) -> None:
        service = RegistrationService(_repo(PRIOR_ATTENDEES))

        result = await service.calculate_registration(PRIOR, same_point_of=CURRENT, today=date(2026, 9, 1))

        assert result.prior_basis == "final"
        assert result.day_offset is None
        assert result.as_of_date is None
        assert result.total_enrolled == 3  # today's enrolled records: 1, 2 and 3
        assert result.total_waitlisted == 1

    @pytest.mark.asyncio
    async def test_a_year_with_no_anchor_reads_the_final(self) -> None:
        service = RegistrationService(_repo(PRIOR_ATTENDEES, dates={CURRENT: ANCHORS[CURRENT]}))

        result = await service.calculate_registration(PRIOR, same_point_of=CURRENT, today=date(2026, 3, 2))

        assert result.prior_basis == "final"
        assert result.as_of_date is None

    @pytest.mark.asyncio
    async def test_without_same_point_of_nothing_changes(self) -> None:
        service = RegistrationService(_repo(PRIOR_ATTENDEES))

        result = await service.calculate_registration(PRIOR)

        assert result.prior_basis is None
        assert result.day_offset is None
        assert result.total_enrolled == 3
        assert result.total_cancelled == 2
        assert result.total_waitlisted == 1

    @pytest.mark.asyncio
    async def test_same_point_needs_the_enrolled_status(self) -> None:
        service = RegistrationService(_repo(PRIOR_ATTENDEES))

        with pytest.raises(ValueError, match="enrolled"):
            await service.calculate_registration(
                PRIOR, status_filter=["waitlisted"], same_point_of=CURRENT, today=date(2026, 3, 2)
            )


class TestRegistrationUnavailable:
    """MG-8: when the viewed season's dates can't be used, Overview has no comparison, never a final."""

    @pytest.mark.asyncio
    async def test_unreadable_dates_say_unavailable(self) -> None:
        repo = _repo(PRIOR_ATTENDEES)
        repo.fetch_registration_dates.side_effect = RuntimeError("config unavailable")

        result = await RegistrationService(repo).calculate_registration(
            PRIOR, same_point_of=CURRENT, today=date(2026, 3, 2)
        )

        assert result.prior_basis == "unavailable"
        assert result.prior_unavailable_reason == "season_dates_unreadable"
        assert result.as_of_date is None
        assert result.day_offset is None

    @pytest.mark.asyncio
    async def test_a_season_with_no_dates_says_unavailable(self) -> None:
        service = RegistrationService(_repo(PRIOR_ATTENDEES, dates={PRIOR: ANCHORS[PRIOR]}))

        result = await service.calculate_registration(PRIOR, same_point_of=CURRENT, today=date(2026, 3, 2))

        assert result.prior_basis == "unavailable"
        assert result.prior_unavailable_reason == "no_registration_anchor"

    @pytest.mark.asyncio
    async def test_a_season_that_is_over_has_no_reason(self) -> None:
        result = await RegistrationService(_repo(PRIOR_ATTENDEES)).calculate_registration(
            PRIOR, same_point_of=CURRENT, today=date(2026, 9, 1)
        )

        assert result.prior_basis == "final"
        assert result.prior_unavailable_reason is None


class TestRegistrationSameDayAllYear:
    """Today reads last year at the same registration day all year (PM-8 A): ``all_year=True``."""

    @pytest.mark.asyncio
    async def test_after_the_season_still_reads_the_same_day(self) -> None:
        service = RegistrationService(_repo(PRIOR_ATTENDEES))

        result = await service.calculate_registration(
            PRIOR, same_point_of=CURRENT, today=date(2026, 9, 1), all_year=True
        )

        assert result.prior_basis == "same_point"
        assert result.day_offset == (date(2026, 9, 1) - date(2025, 11, 12)).days
        assert result.as_of_date == "2025-09-01"
        # 1, 2, 3 registered by then; 4 and 5 cancelled by then
        assert result.total_enrolled == 3
        assert result.prior_unavailable_reason is None

    @pytest.mark.asyncio
    async def test_live_reads_the_same_day_as_without_it(self) -> None:
        service = RegistrationService(_repo(PRIOR_ATTENDEES))

        result = await service.calculate_registration(
            PRIOR, same_point_of=CURRENT, today=date(2026, 3, 2), all_year=True
        )

        assert result.prior_basis == "same_point"
        assert result.as_of_date == "2025-03-02"
        assert result.total_enrolled == 3

    @pytest.mark.asyncio
    async def test_no_anchor_is_no_comparison_never_the_final(self) -> None:
        service = RegistrationService(_repo(PRIOR_ATTENDEES, dates={CURRENT: ANCHORS[CURRENT]}))

        result = await service.calculate_registration(
            PRIOR, same_point_of=CURRENT, today=date(2026, 3, 2), all_year=True
        )

        assert result.prior_basis == "unavailable"
        assert result.prior_unavailable_reason == "no_registration_anchor"
        assert result.as_of_date is None

    @pytest.mark.asyncio
    async def test_the_compared_years_unreadable_dates_fail_the_read(self) -> None:
        """It used to compare with the season's final as if it were the same day."""
        repo = _repo(PRIOR_ATTENDEES)
        dates = repo.fetch_registration_dates.side_effect

        async def fails(year: int, *, strict: bool = False) -> dict[str, str]:
            if year == PRIOR:
                raise RuntimeError("config unavailable")
            return dict(await dates(year))

        repo.fetch_registration_dates.side_effect = fails

        with pytest.raises(RuntimeError, match="config unavailable"):
            await RegistrationService(repo).calculate_registration(PRIOR, same_point_of=CURRENT, today=date(2026, 3, 2))

    @pytest.mark.asyncio
    async def test_all_year_the_compared_years_unreadable_dates_are_no_comparison_and_say_so(self) -> None:
        """Today's summer card draws this season from its own read, so it stays up and names the year that failed."""
        repo = _repo(PRIOR_ATTENDEES)
        dates = repo.fetch_registration_dates.side_effect

        async def fails(year: int) -> dict[str, str]:
            if year == PRIOR:
                raise RuntimeError("config unavailable")
            return dict(await dates(year))

        repo.fetch_registration_dates.side_effect = fails

        result = await RegistrationService(repo).calculate_registration(
            PRIOR, same_point_of=CURRENT, today=date(2026, 3, 2), all_year=True
        )

        assert result.prior_basis == "unavailable"
        assert result.prior_unavailable_reason == "registration_dates_unreadable"
        assert result.as_of_date is None

    @pytest.mark.asyncio
    async def test_unreadable_dates_say_unreadable_not_unset(self) -> None:
        """A failed read of the viewed season's dates is 'couldn't be read', not 'no dates set' (MG-8)."""
        repo = _repo(PRIOR_ATTENDEES)
        repo.fetch_registration_dates.side_effect = RuntimeError("config unavailable")

        result = await RegistrationService(repo).calculate_registration(
            PRIOR, same_point_of=CURRENT, today=date(2026, 3, 2), all_year=True
        )

        assert result.prior_basis == "unavailable"
        assert result.prior_unavailable_reason == "season_dates_unreadable"

    @pytest.mark.asyncio
    async def test_a_viewed_season_with_no_dates_says_unset(self) -> None:
        service = RegistrationService(_repo(PRIOR_ATTENDEES, dates={PRIOR: ANCHORS[PRIOR]}))

        result = await service.calculate_registration(
            PRIOR, same_point_of=CURRENT, today=date(2026, 3, 2), all_year=True
        )

        assert result.prior_basis == "unavailable"
        assert result.prior_unavailable_reason == "no_registration_anchor"

    @pytest.mark.asyncio
    async def test_all_year_needs_same_point_of(self) -> None:
        service = RegistrationService(_repo(PRIOR_ATTENDEES))

        with pytest.raises(ValueError, match="same_point_of"):
            await service.calculate_registration(PRIOR, today=date(2026, 3, 2), all_year=True)


class TestMetricsDoesNotFold:
    """#15: the embedded add is Today's and Forecast's. Overview's one-session read keeps the session's own campers."""

    @pytest.mark.asyncio
    async def test_a_picked_session_does_not_add_the_embedded_sessions_it_contains(self) -> None:
        main = _Session(1000, "Session 2", start_date="2025-06-22", end_date="2025-07-12")
        embedded = _Session(1001, "Session 2b", session_type="embedded", start_date="2025-07-06", end_date="2025-07-12")
        in_main = _att(1, "enrolled", "2024-11-12")
        in_main.expand = {"session": main}
        in_embedded = _att(2, "enrolled", "2024-11-12")
        in_embedded.expand = {"session": embedded}
        repo = _repo([in_main, in_embedded])
        repo.fetch_sessions.return_value = {1000: main, 1001: embedded}
        service = RegistrationService(repo)

        result = await service.calculate_registration(
            PRIOR, picked=Picked(1000), same_point_of=CURRENT, today=date(2026, 3, 2)
        )

        assert result.total_enrolled == 1


class TestAllParts:
    """Today's summer card with one part of a split picked: every part, each camper once, against last year's one."""

    NORTH = _Session(9200031, "Session 3 North", start_date="2026-07-12", end_date="2026-07-18")
    SOUTH = _Session(9200032, "Session 3 South", start_date="2026-07-19", end_date="2026-08-01")
    SOUTH_AG = _Session(9200033, "Session 3 South AG", "ag", 9200032, "2026-07-19", "2026-08-01")
    OTHER = _Session(9200002, "Session 2", start_date="2026-06-14", end_date="2026-07-03")
    ROWS = (
        LineageRow(CURRENT, 9200031, "SUM:three", role="part"),
        LineageRow(CURRENT, 9200032, "SUM:three", role="part"),
    )

    def _service(self) -> RegistrationService:
        def held(pid: int, session: _Session, status: str = "enrolled") -> _Att:
            att = _att(pid, status, "2025-11-12")
            att.expand = {"session": session}
            return att

        repo = _repo(
            [
                held(1, self.NORTH),
                held(1, self.SOUTH),  # both parts: one camper
                held(2, self.SOUTH),
                held(3, self.SOUTH_AG),
                held(4, self.OTHER),
                held(5, self.NORTH, "waitlisted"),
            ]
        )
        sessions = {s.cm_id: s for s in (self.NORTH, self.SOUTH, self.SOUTH_AG, self.OTHER)}
        repo.fetch_sessions.return_value = sessions
        wire_session_lineages(repo, {CURRENT: sessions}, self.ROWS)
        return RegistrationService(repo)

    @pytest.mark.asyncio
    @pytest.mark.parametrize("pick", [9200031, 9200032])
    async def test_either_part_counts_them_all_once(self, pick: int) -> None:
        result = await self._service().calculate_registration(
            CURRENT, ["main", "embedded", "ag"], picked=Picked(pick, all_parts=True)
        )
        assert result.total_enrolled == 3
        assert result.new_vs_returning.new_count + result.new_vs_returning.returning_count == 3
        assert result.total_waitlisted == 1

    @pytest.mark.asyncio
    async def test_a_length_filter_still_leaves_out_a_part_of_another_length(self) -> None:
        """North is one week, South two: Session fill leaves North out of the same scope, so the card does."""
        result = await self._service().calculate_registration(
            CURRENT, ["main", "embedded", "ag"], picked=Picked(9200032, lengths="2-week", all_parts=True)
        )
        assert result.total_enrolled == 3  # campers 1 and 2 in South, 3 in its all-gender cabin
        assert result.total_waitlisted == 0  # camper 5 waits for North

    @pytest.mark.asyncio
    async def test_without_it_the_picked_session_counts_alone(self) -> None:
        """Overview and the other callers keep their figures."""
        result = await self._service().calculate_registration(
            CURRENT, ["main", "embedded", "ag"], picked=Picked(9200031)
        )
        assert result.total_enrolled == 1

    @pytest.mark.asyncio
    async def test_a_session_with_no_parts_counts_alone(self) -> None:
        result = await self._service().calculate_registration(
            CURRENT, ["main", "embedded", "ag"], picked=Picked(9200002, all_parts=True)
        )
        assert result.total_enrolled == 1

    @pytest.mark.asyncio
    async def test_a_merge_picked_reads_both_of_last_years_sessions(self) -> None:
        """One session this year continues two: last year's side of the pick is both, a camper in both once, not the
        one the page's year mapping lands on."""
        north = _Session(9200041, "Session 3 North", start_date="2025-07-12", end_date="2025-07-18")
        south = _Session(9200042, "Session 3 South", start_date="2025-07-19", end_date="2025-08-01")

        def held(pid: int, session: _Session) -> _Att:
            att = _att(pid, "enrolled", "2024-11-12")
            att.expand = {"session": session}
            return att

        repo = _repo([held(1, north), held(1, south), held(2, north), held(3, south)])
        sessions = {s.cm_id: s for s in (north, south)}
        repo.fetch_sessions.return_value = sessions
        rows = (
            LineageRow(PRIOR, 9200041, "SUM:three", role="part"),
            LineageRow(PRIOR, 9200042, "SUM:three", role="part"),
        )
        wire_session_lineages(repo, {PRIOR: sessions}, rows)

        async def last_year(all_parts: bool) -> int:
            result = await RegistrationService(repo).calculate_registration(
                PRIOR,
                ["main", "embedded", "ag"],
                picked=Picked(9200041, all_parts=all_parts),
                same_point_of=CURRENT,
                today=date(2026, 3, 2),
                all_year=True,
            )
            assert result.prior_basis == "same_point"
            return result.total_enrolled

        assert await last_year(all_parts=True) == 3
        assert await last_year(all_parts=False) == 2
