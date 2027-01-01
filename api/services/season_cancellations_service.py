"""Which sessions camp cancelled: the list behind the cancellation mode on Manage > Registration, and its one Save.

A cancelled session is left out everywhere else (api/utils/cancelled.py). Here each session of the season has a line,
so the mark can be set and taken off. An all-gender session and an Adult Registration have none: PocketBase's route
(`pocketbase/seasonfacts/cancelled.go`) gives them their main session's mark in the same transaction.
"""

from __future__ import annotations

import asyncio
from collections import defaultdict
from collections.abc import Callable, Mapping
from typing import Any, Final

from api.constants.collections import ATTENDEES, CAMP_SESSIONS
from api.constants.filters import ACTIVE_ENROLLED_FILTER
from api.schemas.season_facts import SeasonCancellationsOut, SeasonSessionOut
from api.services.pb_read import pb_read_all
from api.services.season_facts_repository import Editor, SeasonFactsRepository
from api.utils.cancelled import is_cancelled
from api.utils.retired import LIVE_FILTER, is_retired
from bunking.session_fees import ADULT_REG_SESSION_TYPE, AG_SESSION_TYPE

CANCELLED_ROUTE: Final = "/api/custom/season-facts/cancelled-sessions"
_COMPANION_TYPES: Final = frozenset({AG_SESSION_TYPE, ADULT_REG_SESSION_TYPE})


class CancellationError(ValueError):
    """The marks are refused (the router answers 422); nothing was written."""


class SeasonCancellationsRepository:
    def __init__(self, pb: Any) -> None:
        self.pb = pb

    async def sessions(self, year: int) -> list[Any]:
        """Every session of the year, the cancelled and the retired ones included, in date order."""
        query = {"filter": f"year = {int(year)}", "sort": "start_date,cm_id"}
        return await pb_read_all(self.pb.collection(CAMP_SESSIONS), query)

    async def holders(self, year: int) -> frozenset[int]:
        return await SeasonFactsRepository(self.pb).fetch_holder_cm_ids(year)

    async def enrolled(self, year: int) -> dict[str, set[int]]:
        """Who is still enrolled in each session, by the session's record id."""
        query = {
            "filter": f"year = {int(year)} && {ACTIVE_ENROLLED_FILTER} && {LIVE_FILTER}",
            "fields": "id,person_id,session",
        }
        people: dict[str, set[int]] = defaultdict(set)
        for row in await pb_read_all(self.pb.collection(ATTENDEES), query):
            people[str(row.session)].add(int(row.person_id))
        return people

    async def save_as(self, editor: Editor, year: int, marks: Mapping[int, bool]) -> None:
        sessions = [{"cm_id": cm_id, "cancelled": cancelled} for cm_id, cancelled in marks.items()]
        request = {
            "method": "POST",
            "body": {"year": year, "by": editor.email, "sessions": sessions},
            "headers": {"X-Real-IP": editor.ip},  # what PocketBase logs as the address, as Caddy sends it
        }
        await asyncio.to_thread(self.pb.send, CANCELLED_ROUTE, request)


class SeasonCancellationsService:
    def __init__(self, repository: SeasonCancellationsRepository, invalidate: Callable[[], object]) -> None:
        """`invalidate` clears every server cache: nearly every one holds something a cancelled session is left out of."""
        self._repo = repository
        self._invalidate = invalidate

    async def _lines(self, year: int) -> list[tuple[Any, list[Any]]]:
        """Each session with a line, and the sessions that go with it. A holder has none, nor one CampMinder no longer
        returns (Registration lists neither), unless it is marked: then its mark must be there to take off. Nor can it do
        without one when Registration lists a session that goes with it, whose mark is this one's."""
        rows, holders = await asyncio.gather(self._repo.sessions(year), self._repo.holders(year))
        stored = {int(r.cm_id) for r in rows}
        companions: dict[int, list[Any]] = defaultdict(list)
        mains = []

        def listed(row: Any) -> bool:
            return not (is_retired(row) or int(row.cm_id) in holders)

        for row in rows:
            parent = int(getattr(row, "parent_id", 0) or 0)
            if row.session_type in _COMPANION_TYPES and parent in stored:
                companions[parent].append(row)
            else:
                mains.append(row)

        def has_line(main: Any) -> bool:
            if is_cancelled(main) or listed(main):
                return True
            # A holder's all-gender session is a holder too.
            held = int(main.cm_id) in holders
            along = companions[int(main.cm_id)]
            return any(listed(c) and not (held and c.session_type == AG_SESSION_TYPE) for c in along)

        return [(row, companions[int(row.cm_id)]) for row in mains if has_line(row)]

    async def read(self, year: int) -> SeasonCancellationsOut:
        lines, enrolled = await asyncio.gather(self._lines(year), self._repo.enrolled(year))
        return SeasonCancellationsOut(
            year=year,
            sessions=[
                SeasonSessionOut(
                    cm_id=int(row.cm_id),
                    name=str(row.name or ""),
                    session_type=str(row.session_type or ""),
                    start_date=str(row.start_date or ""),
                    end_date=str(row.end_date or ""),
                    cancelled_at=str(row.cancelled_at or ""),
                    enrolled=len(set().union(*(enrolled.get(str(r.id), set()) for r in (row, *along)))),
                )
                for row, along in lines
            ],
        )

    async def save(self, year: int, marks: Mapping[int, bool], editor: Editor) -> None:
        """All or nothing: one session that has no line refuses the whole save (`CancellationError`)."""
        listed = {int(row.cm_id) for row, _ in await self._lines(year)}
        if unknown := sorted(set(marks) - listed):
            raise CancellationError(f"Session {unknown[0]} can't be marked in {year}. Reload the page and try again.")
        try:
            await self._repo.save_as(editor, year, marks)
        finally:
            # A save that failed here may still have been written (PocketBase answered too late, say).
            self._invalidate()
