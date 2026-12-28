"""Waitlist lists and the Re-enrolled card read the sessions their partner reads.

A program that runs in parts is one program to a card, so a list opened with one part picked must hold the campers
of every part. And the Re-enrolled card follows the session, length and view picked, as its list does.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, ClassVar
from unittest.mock import AsyncMock

import pytest

from api.services.cancellation_service import CancellationService
from api.services.drilldown_service import DrilldownService
from api.services.waitlist_service import WaitlistService
from api.utils.session_metrics import Picked
from bunking.session_lineage import LineageRow
from tests.unit.api.conftest import wire_day_applied, wire_session_lineages

YEAR = 2026
ALL_SUMMER = ["main", "embedded", "ag", "quest", "scit", "tli"]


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
    new_status: str
    expand: dict[str, Any] = field(default_factory=dict)


MAIN = _Session(1000, "Session 2")
OTHER = _Session(1001, "Session 3")
PART_A = _Session(9100020, "Program Part A", "tli", "2026-06-20", "2026-07-10")
PART_B = _Session(9100021, "Program Part B", "tli", "2026-07-12", "2026-08-01")
SESSIONS = {s.cm_id: s for s in (MAIN, OTHER, PART_A, PART_B)}


def _repo(
    attendees: list[tuple[int, _Session, str]] = (),  # type: ignore[assignment]
    history: list[tuple[int, _Session, str, str]] = (),  # type: ignore[assignment]
) -> AsyncMock:
    atts = [_Attendee(pid, status, {"session": s}) for pid, s, status in attendees]
    hist = [_History(pid, old, new, {"session": s}) for pid, s, old, new in history]
    repo = AsyncMock()
    wire_day_applied(repo)

    async def fetch_sessions(year: int, types: list[str] | None = None) -> dict[int, _Session]:
        return {k: s for k, s in SESSIONS.items() if not types or s.session_type in types}

    async def fetch_attendees(year: int, status_filter: Any = None, expand_person: bool = False) -> list[_Attendee]:
        wanted = status_filter if isinstance(status_filter, list) else [status_filter or "enrolled"]
        return [a for a in atts if a.status in wanted]

    async def fetch_status_history(
        year: int, old_status: str | None = None, new_statuses: list[str] | None = None
    ) -> list[_History]:
        return [
            h
            for h in hist
            if (old_status is None or h.old_status == old_status) and (not new_statuses or h.new_status in new_statuses)
        ]

    repo.fetch_sessions.side_effect = fetch_sessions
    repo.fetch_attendees.side_effect = fetch_attendees
    repo.fetch_status_history.side_effect = fetch_status_history
    pids = {a.person_id for a in atts} | {h.person_id for h in hist}
    repo.fetch_persons.return_value = {pid: _Person(pid) for pid in pids}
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


class TestWaitlistListsReadTheCardsScope:
    """The Waitlist page asks for every part (``all_parts``, as Today does); without it a list is the pick alone."""

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        ("breakdown_type", "figure"),
        [
            ("waitlist_total", "total_waitlisted"),
            ("waitlist_no_enrollment", "waitlisted_no_enrollment"),
            ("waitlist_accepted", "total_accepted"),
            ("waitlist_declined", "total_declined"),
        ],
    )
    async def test_a_picked_part_lists_every_part_of_the_program(self, breakdown_type: str, figure: str) -> None:
        repo = _repo(
            attendees=[(1, PART_A, "waitlisted"), (2, PART_B, "waitlisted"), (3, MAIN, "waitlisted")],
            history=[
                (1, PART_A, "waitlisted", "enrolled"),
                (2, PART_B, "waitlisted", "enrolled"),
                (3, MAIN, "waitlisted", "enrolled"),
                (4, PART_A, "waitlisted", "cancelled"),
                (5, PART_B, "waitlisted", "withdrawn"),
                (6, MAIN, "waitlisted", "cancelled"),
            ],
        )
        value = "all"

        card = await WaitlistService(repo).calculate_waitlist(YEAR, ALL_SUMMER, Picked(PART_A.cm_id))
        rows = await DrilldownService(repo).get_attendees_for_breakdown(
            YEAR, breakdown_type, value, picked=Picked(PART_A.cm_id, all_parts=True), session_types=ALL_SUMMER
        )

        assert getattr(card, figure) == 2
        assert len(rows) == getattr(card, figure)
        assert not {r.person_id for r in rows} & {3, 6}


class TestReEnrolledCardFollowsThePick:
    HISTORY: ClassVar[list[tuple[int, _Session, str, str]]] = [
        (1, MAIN, "cancelled", "enrolled"),
        (2, MAIN, "cancelled", "enrolled"),
        (3, OTHER, "cancelled", "enrolled"),
        (4, OTHER, "cancelled", "enrolled"),
        (5, OTHER, "cancelled", "enrolled"),
        (6, PART_A, "cancelled", "enrolled"),
        (7, PART_B, "cancelled", "enrolled"),
    ]
    ENROLLED: ClassVar[list[tuple[int, _Session, str]]] = [
        (1, MAIN, "enrolled"),
        (2, MAIN, "enrolled"),
        (3, OTHER, "enrolled"),
        (4, OTHER, "enrolled"),
        (5, OTHER, "enrolled"),
        (6, PART_A, "enrolled"),
        (7, PART_B, "enrolled"),
    ]

    async def _both(self, repo: AsyncMock, pick: int | None, types: list[str]) -> tuple[int | None, int]:
        card = await CancellationService(repo).calculate_cancellations(YEAR, session_types=types, picked=Picked(pick))
        rows = await DrilldownService(repo).get_attendees_for_breakdown(
            YEAR, "cancellation_re_enrolled", "true", picked=Picked(pick), session_types=types
        )
        return card.total_re_enrolled, len(rows)

    @pytest.mark.asyncio
    async def test_a_picked_session_counts_only_its_campers(self) -> None:
        repo = _repo(attendees=self.ENROLLED, history=self.HISTORY)

        assert await self._both(repo, MAIN.cm_id, ALL_SUMMER) == (2, 2)

    @pytest.mark.asyncio
    async def test_a_picked_part_counts_every_part_of_the_program(self) -> None:
        repo = _repo(attendees=self.ENROLLED, history=self.HISTORY)

        assert await self._both(repo, PART_A.cm_id, ALL_SUMMER) == (2, 2)

    @pytest.mark.asyncio
    async def test_the_view_picked_narrows_the_card(self) -> None:
        repo = _repo(attendees=self.ENROLLED, history=self.HISTORY)

        assert await self._both(repo, None, ["main"]) == (5, 5)

    @pytest.mark.asyncio
    async def test_no_pick_counts_everyone_and_no_other_card_moves(self) -> None:
        repo = _repo(attendees=self.ENROLLED, history=self.HISTORY)

        assert await self._both(repo, None, ALL_SUMMER) == (7, 7)

    @pytest.mark.asyncio
    async def test_without_all_parts_the_list_stays_on_the_picked_part(self) -> None:
        """A list asked for without ``all_parts`` holds the picked session alone."""
        repo = _repo(attendees=[(1, PART_A, "waitlisted"), (2, PART_B, "waitlisted")])

        rows = await DrilldownService(repo).get_attendees_for_breakdown(
            YEAR, "waitlist_total", "all", picked=Picked(PART_A.cm_id), session_types=ALL_SUMMER
        )

        assert [r.person_id for r in rows] == [1]
