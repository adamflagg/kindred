"""Was Applied and Other Prior open their lists, and each list counts what its card counts.

The Cancellations page's cards come from ``CancellationService``, the lists from ``DrilldownService``.
Every test reads both from one repository and holds the list to the card.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any
from unittest.mock import AsyncMock

import pytest

from api.schemas.metrics import CancellationMetricsResponse
from api.services.cancellation_service import CANCELLED_STATUSES, CancellationService
from api.services.drilldown_service import DrilldownService
from api.services.registration_service import RegistrationService
from api.utils.session_metrics import Picked
from bunking.session_lineage import LineageRow
from tests.unit.api.conftest import wire_day_applied, wire_session_lineages

YEAR = 2026
AT_CAMP = ["main", "embedded", "ag"]
ALL_SUMMER = [*AT_CAMP, "quest", "scit", "tli"]


@dataclass
class _Session:
    cm_id: int
    name: str
    session_type: str = "main"
    start_date: str = "2026-06-20"
    end_date: str = "2026-08-01"
    parent_id: int | None = None


@dataclass
class _Person:
    cm_id: int
    first_name: str = "Emma"
    last_name: str = "Johnson"
    gender: str | None = "F"
    grade: int | None = 5
    years_at_camp: int | None = 1


@dataclass
class _Attendee:
    person_id: int
    status: str
    expand: dict[str, Any] = field(default_factory=dict)


@dataclass
class _History:
    person_id: int
    old_status: str
    new_status: str = "cancelled"
    expand: dict[str, Any] = field(default_factory=dict)


MAIN = _Session(1000, "Session 2")
MAIN_B = _Session(1001, "Session 3")
AG = _Session(1002, "AG Cabin", "ag", parent_id=1000)
PART_A = _Session(9100020, "Program Part A", "tli", "2026-06-20", "2026-07-10")
PART_B = _Session(9100021, "Program Part B", "tli", "2026-07-12", "2026-08-01")
FAMILY = _Session(3000, "Family Weekend", "family", "2026-08-28", "2026-08-31")
SESSIONS = {s.cm_id: s for s in (MAIN, MAIN_B, AG, PART_A, PART_B, FAMILY)}


def _repo(
    cancelled: list[tuple[int, _Session, str]], re_enrolled: list[tuple[int, _Session, str]] | None = None
) -> AsyncMock:
    """One cancelled record and one status change per (person, session, status before cancelling).

    ``re_enrolled`` is the same for a record that is enrolled again (person, session, the status it came back from).
    """
    back = re_enrolled or []
    attendees = [_Attendee(pid, "cancelled", {"session": s}) for pid, s, _ in cancelled]
    attendees += [_Attendee(pid, "enrolled", {"session": s}) for pid, s, _ in back]
    history = [_History(pid, old, expand={"session": s}) for pid, s, old in cancelled]
    history += [_History(pid, old, "enrolled", {"session": s}) for pid, s, old in back]
    repo = AsyncMock()
    wire_day_applied(repo)

    async def fetch_sessions(year: int, types: list[str] | None = None) -> dict[int, _Session]:
        return {k: s for k, s in SESSIONS.items() if not types or s.session_type in types}

    async def fetch_attendees(year: int, status_filter: Any = None, expand_person: bool = False) -> list[_Attendee]:
        wanted = status_filter if isinstance(status_filter, list) else [status_filter or "enrolled"]
        return [a for a in attendees if a.status in wanted]

    async def fetch_status_history(
        year: int, old_status: str | None = None, new_statuses: list[str] | None = None
    ) -> list[_History]:
        return [
            h
            for h in history
            if (old_status is None or h.old_status == old_status) and (not new_statuses or h.new_status in new_statuses)
        ]

    repo.fetch_sessions.side_effect = fetch_sessions
    repo.fetch_attendees.side_effect = fetch_attendees
    repo.fetch_status_history.side_effect = fetch_status_history
    repo.fetch_persons.return_value = {pid: _Person(pid) for pid, _, _ in [*cancelled, *back]}
    repo.fetch_drilldown_households.return_value = {}
    wire_session_lineages(
        repo,
        {YEAR: SESSIONS},
        rows=(
            LineageRow(YEAR, PART_A.cm_id, "TEEN:tli", role="part"),
            LineageRow(YEAR, PART_B.cm_id, "TEEN:tli", role="part"),
        ),
    )
    return repo


async def _card_and_list(
    repo: AsyncMock, breakdown_type: str, types: list[str], pick: int | None = None
) -> tuple[CancellationMetricsResponse, list[int]]:
    card = await CancellationService(repo).calculate_cancellations(YEAR, session_types=types, picked=Picked(pick))
    rows = await DrilldownService(repo).get_attendees_for_breakdown(
        YEAR, breakdown_type, "true", picked=Picked(pick), session_types=types, status_filter=list(CANCELLED_STATUSES)
    )
    return card, sorted(r.person_id for r in rows)


CANCELLED = [
    (1, MAIN, "applied"),
    (2, MAIN_B, "applied"),
    (3, MAIN, "enrolled"),
    (4, MAIN, "waitlisted"),
    (5, MAIN, "inquiry"),
    (6, MAIN_B, "incomplete"),
    (7, MAIN, ""),
    (8, AG, "applied"),
]


class TestPriorStatusLists:
    @pytest.mark.asyncio
    async def test_was_applied_lists_the_campers_its_card_counts(self) -> None:
        card, listed = await _card_and_list(_repo(CANCELLED), "cancellation_was_applied", AT_CAMP)

        assert listed == [1, 2, 8]
        assert card.was_applied == len(listed)

    @pytest.mark.asyncio
    async def test_other_prior_lists_every_status_that_is_not_enrolled_waitlisted_or_applied(self) -> None:
        card, listed = await _card_and_list(_repo(CANCELLED), "cancellation_other_prior", AT_CAMP)

        assert listed == [5, 6, 7]
        assert card.other_prior_status == len(listed)

    @pytest.mark.asyncio
    async def test_a_camper_cancelled_from_two_sessions_is_one_row(self) -> None:
        repo = _repo([(1, MAIN, "applied"), (1, MAIN_B, "applied")])

        card, listed = await _card_and_list(repo, "cancellation_was_applied", AT_CAMP)

        assert listed == [1]
        assert card.was_applied == 1

    @pytest.mark.asyncio
    async def test_a_picked_session_keeps_its_ag_cabins(self) -> None:
        card, listed = await _card_and_list(_repo(CANCELLED), "cancellation_was_applied", AT_CAMP, pick=MAIN.cm_id)

        assert listed == [1, 8]
        assert card.was_applied == 2

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("breakdown_type", "figure", "old_status"),
        [
            ("cancellation_was_applied", "was_applied", "applied"),
            ("cancellation_other_prior", "other_prior_status", "inquiry"),
            ("cancellation_was_enrolled", "was_enrolled", "enrolled"),
            ("cancellation_total", "total_cancelled", "enrolled"),
        ],
    )
    async def test_a_picked_part_reaches_every_part_of_the_program(
        self, breakdown_type: str, figure: str, old_status: str
    ) -> None:
        """The card resolves a pick by its lineage, so a pick of one part counts them all; the list must too."""
        repo = _repo([(1, PART_A, old_status), (2, PART_B, old_status), (3, MAIN, old_status)])
        value = "all" if breakdown_type == "cancellation_total" else "true"

        card = await CancellationService(repo).calculate_cancellations(
            YEAR, session_types=ALL_SUMMER, picked=Picked(PART_A.cm_id)
        )
        rows = await DrilldownService(repo).get_attendees_for_breakdown(
            YEAR, breakdown_type, value, picked=Picked(PART_A.cm_id), session_types=ALL_SUMMER
        )

        assert sorted(r.person_id for r in rows) == [1, 2]
        assert getattr(card, figure) == 2

    @pytest.mark.asyncio
    async def test_a_cancelled_only_list_stays_on_the_picked_session_unless_asked_for_every_part(self) -> None:
        """Overview asks with all_parts, as its Total Cancelled card does (TestAllParts, test_drilldown_lists_pr6.py)."""
        repo = _repo([(1, PART_A, "enrolled"), (2, PART_B, "enrolled")])

        card = await RegistrationService(repo).calculate_registration(
            YEAR, session_types=ALL_SUMMER, picked=Picked(PART_A.cm_id)
        )
        # Overview's filter names "cancelled" only; the Cancellations page's covers all three statuses
        rows = await DrilldownService(repo).get_attendees_for_breakdown(
            YEAR,
            "cancellation_total",
            "all",
            picked=Picked(PART_A.cm_id),
            session_types=ALL_SUMMER,
            status_filter=["cancelled"],
        )

        assert card.total_cancelled == 1
        assert [r.person_id for r in rows] == [1]


class TestOnlyThePicksOwnChanges:
    """The cards read the status changes of the sessions they count: another session's, or another program's, is not theirs.

    The camper left Session 2 from its waitlist. The same season they also left another session as enrolled.
    """

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("elsewhere", "pick"),
        [(MAIN_B, MAIN.cm_id), (PART_A, MAIN.cm_id), (FAMILY, MAIN.cm_id), (FAMILY, None)],
        ids=["another session", "a teen program", "family camp, session picked", "family camp, nothing picked"],
    )
    async def test_a_change_on_another_session_is_not_counted(self, elsewhere: _Session, pick: int | None) -> None:
        repo = _repo([(1, MAIN, "waitlisted"), (1, elsewhere, "enrolled")])

        card, was_enrolled = await _card_and_list(repo, "cancellation_was_enrolled", AT_CAMP, pick)
        _, was_waitlisted = await _card_and_list(repo, "cancellation_was_waitlisted", AT_CAMP, pick)

        [bar] = card.by_session
        assert (card.was_enrolled, card.was_waitlisted) == (0, 1)
        assert (card.was_enrolled, card.was_waitlisted) == (bar.was_enrolled, bar.was_waitlisted)
        assert (was_enrolled, was_waitlisted) == ([], [1])
        # The grade bars and gender rings split the same campers
        assert [(g.was_enrolled, g.was_waitlisted) for g in card.by_grade] == [(0, 1)]
        assert [(g.was_enrolled, g.was_waitlisted) for g in card.by_gender] == [(0, 1)]

    @pytest.mark.asyncio
    async def test_a_picked_sessions_all_gender_cabin_and_every_part_still_count(self) -> None:
        repo = _repo([(1, AG, "enrolled"), (2, PART_A, "enrolled"), (3, PART_B, "enrolled")])

        cabin, cabin_list = await _card_and_list(repo, "cancellation_was_enrolled", ALL_SUMMER, MAIN.cm_id)
        parts, parts_list = await _card_and_list(repo, "cancellation_was_enrolled", ALL_SUMMER, PART_A.cm_id)

        assert (cabin.was_enrolled, cabin_list) == (1, [1])
        assert (parts.was_enrolled, parts_list) == (2, [2, 3])


class TestReEnrolled:
    @pytest.mark.asyncio
    @pytest.mark.parametrize("left_as", CANCELLED_STATUSES)
    async def test_a_camper_back_after_leaving_in_any_way_is_on_the_card_and_its_list(self, left_as: str) -> None:
        card, listed = await _card_and_list(
            _repo([], re_enrolled=[(1, MAIN, left_as), (2, MAIN, "waitlisted")]), "cancellation_re_enrolled", AT_CAMP
        )

        assert listed == [1]
        assert card.total_re_enrolled == 1

    @pytest.mark.asyncio
    async def test_back_at_another_summer_session_counts_and_back_at_family_camp_does_not(self) -> None:
        """Re-enrolled is whoever re-enrolled this summer and is enrolled in the pick (#3658)."""
        repo = _repo(
            [],
            re_enrolled=[
                (1, MAIN, "waitlisted"),
                (1, PART_A, "cancelled"),
                (2, MAIN, "waitlisted"),
                (2, FAMILY, "cancelled"),
            ],
        )

        card, listed = await _card_and_list(repo, "cancellation_re_enrolled", AT_CAMP, MAIN.cm_id)

        assert listed == [1]
        assert card.total_re_enrolled == 1
