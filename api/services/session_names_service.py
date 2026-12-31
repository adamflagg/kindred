"""What each session is called (`bunking/session_names.py` holds the rules): a person's save, the names a new season's
sessions start with, and the one-time fill of the seasons the old rule named.

A person's save goes through PocketBase's own route (`pocketbase/seasonfacts`), which writes it and its Audit Log rows
in one transaction. The other two write the records directly, as nobody's.
"""

from __future__ import annotations

import asyncio
from collections.abc import Mapping
from typing import Any, Final

from api.constants.collections import ATTENDEES, CAMP_SESSIONS, SESSION_LINEAGES
from api.services.pb_read import pb_read
from api.services.season_facts_repository import Editor
from bunking.logging_config import get_logger
from bunking.session_lineage import SessionLineages, rows_from_records
from bunking.session_lineage_edits import holder_ids
from bunking.session_name_rule import LAST_RULE_SEASON
from bunking.session_names import (
    NO_NAMES,
    FilledNames,
    NamedSession,
    Names,
    SessionBox,
    carried_names,
    checked_names,
    filled_names,
    session_boxes,
    sessions_from_records,
)

logger = get_logger(__name__)

NAMES_ROUTE: Final = "/api/custom/season-facts/session-names"


class SessionNamesRepository:
    def __init__(self, pb: Any) -> None:
        self.pb = pb

    async def sessions(self) -> list[Any]:
        """Every session of every season: a holder is found, and a forerunner looked for, in earlier ones."""
        rows: list[Any] = await pb_read(self.pb.collection(CAMP_SESSIONS).get_full_list)
        return rows

    async def lineage_rows(self) -> list[Any]:
        rows: list[Any] = await pb_read(self.pb.collection(SESSION_LINEAGES).get_full_list)
        return rows

    async def signed_up(self) -> frozenset[str]:
        """The record ids of the sessions anybody ever signed up for, whatever became of it."""
        rows = await pb_read(self.pb.collection(ATTENDEES).get_full_list, query_params={"fields": "id,session"})
        return frozenset(str(r.session) for r in rows)

    async def save_as(self, editor: Editor, year: int, names: Mapping[int, Names]) -> None:
        rows = [{"cm_id": cm_id, "short_name": n.short, "tiny_name": n.tiny} for cm_id, n in names.items()]
        request = {
            "method": "POST",
            "body": {"year": year, "by": editor.email, "names": rows},
            "headers": {"X-Real-IP": editor.ip},  # what PocketBase logs as the address, as Caddy sends it
        }
        await asyncio.to_thread(self.pb.send, NAMES_ROUTE, request)

    async def write(self, record_id: str, short: str, tiny: str, given_for: str) -> None:
        body = {"short_name": short, "tiny_name": tiny, "names_given_for": given_for}
        await asyncio.to_thread(self.pb.collection(CAMP_SESSIONS).update, record_id, body)


class _Seasons:
    """Every season's sessions, with what tells a holder and a forerunner."""

    def __init__(self, records: list[Any], lineage_records: list[Any]) -> None:
        self.sessions = sessions_from_records(records)
        self.record_ids = {(int(r.year), int(r.cm_id)): str(r.id) for r in records}
        self._lineage_records = lineage_records

    def of(self, year: int) -> list[NamedSession]:
        return [s for s in self.sessions if s.year == year]

    def holders(self, year: int) -> frozenset[int]:
        return holder_ids(self._lineage_records, self.sessions, year)

    def lineages(self) -> SessionLineages:
        return SessionLineages(rows_from_records(self._lineage_records), self.sessions)


class SessionNamesService:
    def __init__(self, repository: SessionNamesRepository) -> None:
        self._repo = repository

    async def _read(self) -> _Seasons:
        return _Seasons(*await asyncio.gather(self._repo.sessions(), self._repo.lineage_rows()))

    async def boxes(self, year: int) -> list[SessionBox]:
        """Every session of `year` staff can name, with what its two boxes hold."""
        seasons = await self._read()
        return session_boxes(seasons.of(year), seasons.holders(year))

    async def save(self, year: int, asked: Mapping[int, Names], editor: Editor) -> None:
        """All or nothing: one name that can't stand refuses the whole save (`SessionNamesError`)."""
        seasons = await self._read()
        names = checked_names(seasons.of(year), asked, seasons.holders(year))
        if names:
            await self._repo.save_as(editor, year, names)

    async def carry(self, year: int) -> int:
        """Give each session of `year` nobody has named yet the names of the session it continues; how many got one.

        Safe to run after every sync: a session that has names, or whose names staff cleared, is left alone. A season
        the old rule still names takes none, or its pages would change before the fill has run."""
        if year <= LAST_RULE_SEASON:
            return 0
        seasons = await self._read()
        carried = carried_names(year, seasons.sessions, seasons.lineages(), seasons.holders(year))
        for cm_id, names in carried.items():
            await self._repo.write(seasons.record_ids[(year, cm_id)], names.short, names.tiny, names.given_for)
        if carried:
            logger.info("Session names carried into a new season year=%s sessions=%s", year, len(carried))
        return len(carried)

    async def fill(self, *, write: bool = False) -> list[FilledNames]:
        """Every session up to `LAST_RULE_SEASON` that nobody has named, by season, with the names it gets. Writes them
        only when told to; a second run finds only the sessions the first left out."""
        seasons = await self._read()
        signed_up = await self._repo.signed_up()
        filled: list[FilledNames] = []
        for year in sorted({s.year for s in seasons.sessions if s.year <= LAST_RULE_SEASON}):
            season = seasons.of(year)
            used = {s.cm_id for s in season if seasons.record_ids[(year, s.cm_id)] in signed_up}
            filled += filled_names(season, used, seasons.holders(year))
        if write:
            for f in filled:
                if f.names != NO_NAMES:
                    record_id = seasons.record_ids[(f.session.year, f.session.cm_id)]
                    await self._repo.write(record_id, f.names.short, f.names.tiny, f.session.name)
        return filled
