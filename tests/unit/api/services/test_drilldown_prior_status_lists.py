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
from bunking.session_lineage import LineageRow
from tests.unit.api.conftest import wire_session_lineages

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
SESSIONS = {s.cm_id: s for s in (MAIN, MAIN_B, AG, PART_A, PART_B)}


def _repo(cancelled: list[tuple[int, _Session, str]]) -> AsyncMock:
    """One cancelled record and one status change per (person, session, status before cancelling)."""
    attendees = [_Attendee(pid, "cancelled", {"session": s}) for pid, s, _ in cancelled]
    history = [_History(pid, old, expand={"session": s}) for pid, s, old in cancelled]
    repo = AsyncMock()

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
    repo.fetch_persons.return_value = {pid: _Person(pid) for pid, _, _ in cancelled}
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
    card = await CancellationService(repo).calculate_cancellations(YEAR, session_types=types, session_cm_id=pick)
    rows = await DrilldownService(repo).get_attendees_for_breakdown(
        YEAR, breakdown_type, "true", session_cm_id=pick, session_types=types, status_filter=list(CANCELLED_STATUSES)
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
            YEAR, session_types=ALL_SUMMER, session_cm_id=PART_A.cm_id
        )
        rows = await DrilldownService(repo).get_attendees_for_breakdown(
            YEAR, breakdown_type, value, session_cm_id=PART_A.cm_id, session_types=ALL_SUMMER
        )

        assert sorted(r.person_id for r in rows) == [1, 2]
        assert getattr(card, figure) == 2

    @pytest.mark.asyncio
    async def test_a_cancelled_only_list_stays_on_the_picked_session_unless_asked_for_every_part(self) -> None:
        """Overview asks with all_parts, as its Total Cancelled card does (TestAllParts, test_drilldown_lists_pr6.py)."""
        repo = _repo([(1, PART_A, "enrolled"), (2, PART_B, "enrolled")])

        card = await RegistrationService(repo).calculate_registration(
            YEAR, session_types=ALL_SUMMER, session_cm_id=PART_A.cm_id
        )
        # Overview's filter names "cancelled" only; the Cancellations page's covers all three statuses
        rows = await DrilldownService(repo).get_attendees_for_breakdown(
            YEAR,
            "cancellation_total",
            "all",
            session_cm_id=PART_A.cm_id,
            session_types=ALL_SUMMER,
            status_filter=["cancelled"],
        )

        assert card.total_cancelled == 1
        assert [r.person_id for r in rows] == [1]
