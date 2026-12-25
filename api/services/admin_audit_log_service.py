"""Reads the admin audit log for the Manage > Audit Log tab (spec 2026-09-26 §6).

Through FastAPI's superuser client: `admin_audit_log` has all five PocketBase
rules null, and the router gates every call on `is_admin` first.

Three things the screen needs that the table does not hold directly:

* A view-as session is two rows (start, stop) sharing a `session_id`, and the
  screen shows ONE line. Stop rows are filtered out of the page and each start
  row on the page gets `ended` from its stop, so `total` counts lines.
* A session lineage edit holds its session's year and CampMinder id only, so
  each one on the page gets the session's name as its `target_label`.
* `q` finds the words on screen, which the table does not hold: the sentences are
  written from the fields. So a search reads a few columns of every row the other
  filters allow, works out each line's words (admin_audit_log_words.py), and then
  reads the page. Never the before/after values, which can be long and would
  surface family data in results.
"""

from __future__ import annotations

import asyncio
from collections.abc import Iterable, Sequence
from datetime import datetime
from typing import Any

from api.constants.collections import ADMIN_AUDIT_LOG, CAMP_SESSIONS
from api.schemas.admin_audit_log import AuditLogActor, AuditLogActors, AuditLogEntry, AuditLogPage
from api.services.admin_audit_log_words import SEARCH_COLUMNS, screen_text, typed_words
from api.utils.pb_filters import pb_escape

# The stored fields `q` matches as typed. before, after and detail are deliberately absent.
SEARCHED_FIELDS: tuple[str, ...] = ("actor_name", "actor_email", "target_label", "collection", "record_id", "fields")
ALL_FILTER_TYPES: tuple[str, ...] = ("access", "roles", "view_as", "settings", "pb_admin")
SIGN_IN = "sign_in"
VIEW_AS_STOP = "view_as_stop"
SESSION_LINEAGE = "session_lineage"
PAGE_SIZE = 500
# PocketBase's most per request; a search reads the whole log.
SEARCH_PAGE_SIZE = 1000
# Two clauses each, under PocketBase's 200 clauses and 3,500 characters a filter.
SESSIONS_PER_FILTER = 75
NEWEST_FIRST = "-created,-id"


def build_filter(*, types: Sequence[str], actor: str | None, q: str | None, sign_ins: bool) -> str:
    """The PocketBase filter for one screen state. Spaces around operators are
    required (pocketbase/CLAUDE.md); every user value goes through pb_escape."""
    clauses = [f"action != '{pb_escape(VIEW_AS_STOP)}'"]
    wanted = [t for t in ALL_FILTER_TYPES if t in set(types)]
    if wanted:
        if sign_ins:
            wanted.append(SIGN_IN)
        clauses.append("(" + " || ".join(f"type = '{pb_escape(t)}'" for t in wanted) + ")")
    elif not sign_ins:
        clauses.append(f"type != '{pb_escape(SIGN_IN)}'")
    if actor and actor.strip():
        clauses.append(f'actor_email = "{pb_escape(actor.strip())}"')
    if q and q.strip():
        needle = q.strip()
        clauses.append("(" + " || ".join(f'{field} ~ "{pb_escape(needle)}"' for field in SEARCHED_FIELDS) + ")")
    return " && ".join(clauses)


def _iso(value: Any) -> str:
    """The SDK parses `created` into a naive UTC datetime (seconds kept); send ISO-8601 Z."""
    if isinstance(value, datetime):
        return value.strftime("%Y-%m-%dT%H:%M:%SZ")
    return str(value or "")


def _json_object(value: Any) -> dict[str, Any] | None:
    return value if isinstance(value, dict) else None


def to_entry(record: Any) -> AuditLogEntry:
    return AuditLogEntry(
        id=record.id,
        created=_iso(record.created),
        type=record.type,
        action=record.action,
        actor_kind=record.actor_kind,
        actor_id=getattr(record, "actor_id", "") or "",
        actor_email=getattr(record, "actor_email", "") or "",
        actor_name=getattr(record, "actor_name", "") or "",
        collection=getattr(record, "collection", "") or "",
        record_id=getattr(record, "record_id", "") or "",
        target_label=getattr(record, "target_label", "") or "",
        before=_json_object(getattr(record, "before", None)),
        after=_json_object(getattr(record, "after", None)),
        fields=(getattr(record, "fields", "") or "").split(),
        session_id=getattr(record, "session_id", "") or "",
        detail=_json_object(getattr(record, "detail", None)),
        ip=getattr(record, "ip", "") or "",
    )


def _lineage_subject(item: AuditLogEntry) -> tuple[int, int] | None:
    """The (year, cm_id) a session lineage edit was made to."""
    if item.action != SESSION_LINEAGE:
        return None
    subject = (item.detail or {}).get("subject")
    if not isinstance(subject, dict):
        return None
    year, cm_id = subject.get("year"), subject.get("cm_id")
    return (year, cm_id) if isinstance(year, int) and isinstance(cm_id, int) else None


class AdminAuditLogService:
    def __init__(self, pb: Any) -> None:
        self.pb = pb

    async def list_page(
        self, *, types: Sequence[str], actor: str | None, q: str | None, sign_ins: bool, page: int, per_page: int
    ) -> AuditLogPage:
        if q and q.strip():
            return await self._search_page(
                everything=build_filter(types=types, actor=actor, q=None, sign_ins=sign_ins),
                as_typed=build_filter(types=types, actor=actor, q=q, sign_ins=sign_ins),
                q=q,
                page=page,
                per_page=per_page,
            )
        query = {"filter": build_filter(types=types, actor=actor, q=None, sign_ins=sign_ins), "sort": NEWEST_FIRST}
        result = await asyncio.to_thread(self.pb.collection(ADMIN_AUDIT_LOG).get_list, page, per_page, query)
        items = [to_entry(r) for r in result.items]
        await self._attach_view_as_ends(items)
        await self._attach_session_names(items)
        return AuditLogPage(items=items, page=page, per_page=per_page, total=result.total_items)

    async def _search_page(self, *, everything: str, as_typed: str, q: str, page: int, per_page: int) -> AuditLogPage:
        """One page of what `q` finds: a line whose stored names hold it as typed, or whose words hold each of its."""
        rows, stored = await asyncio.gather(
            self._read_all({"filter": everything, "sort": NEWEST_FIRST, "fields": SEARCH_COLUMNS}),
            self._read_all({"filter": as_typed, "fields": "id"}),
        )
        # By id: a row written while the pages are read pushes the last one onto the next page too.
        lines = {row.id: to_entry(row) for row in rows}
        await self._attach_view_as_ends(lines.values(), every_session=True)
        await self._attach_session_names(lines.values())
        words, held = typed_words(q), {row.id for row in stored}

        def found(line: AuditLogEntry) -> bool:
            if line.id in held:
                return True
            text = screen_text(line) if words else ""
            return bool(words) and all(word.search(text) for word in words)

        matches = await asyncio.to_thread(lambda: [line for line in lines.values() if found(line)])
        shown = {line.id: line for line in matches[(page - 1) * per_page : page * per_page]}
        if not shown:
            return AuditLogPage(items=[], page=page, per_page=per_page, total=len(matches))
        either = " || ".join(f"id = '{pb_escape(line_id)}'" for line_id in shown)
        whole = {row.id: to_entry(row) for row in await self._read_all({"filter": either})}
        items = [
            whole[line.id].model_copy(update={"ended": line.ended, "target_label": line.target_label})
            for line in shown.values()
        ]
        return AuditLogPage(items=items, page=page, per_page=per_page, total=len(matches))

    async def _read_all(self, query: dict[str, Any]) -> list[Any]:
        rows: list[Any] = await asyncio.to_thread(
            self.pb.collection(ADMIN_AUDIT_LOG).get_full_list, batch=SEARCH_PAGE_SIZE, query_params=query
        )
        return rows

    async def _attach_view_as_ends(self, items: Iterable[AuditLogEntry], *, every_session: bool = False) -> None:
        """`every_session` reads all the stops, for a list too long to name each session in the filter."""
        starts = [i for i in items if i.action == "view_as_start"]
        sessions = sorted({i.session_id for i in starts if i.session_id})
        if not sessions:
            return
        wanted = f"action = '{pb_escape(VIEW_AS_STOP)}'"
        if not every_session:
            wanted += " && (" + " || ".join(f'session_id = "{pb_escape(s)}"' for s in sessions) + ")"
        stops = await asyncio.to_thread(
            self.pb.collection(ADMIN_AUDIT_LOG).get_full_list,
            batch=PAGE_SIZE,
            query_params={"filter": wanted, "sort": "created", "fields": "session_id,actor_id,created"},
        )
        # Keyed by (session_id, actor_id): a stop from a different actor than the
        # start must not end it -- one admin cannot end another admin's preview
        # on screen.
        ended: dict[tuple[str, str], str] = {}
        for stop in stops:
            key = (stop.session_id, getattr(stop, "actor_id", "") or "")
            ended.setdefault(key, _iso(stop.created))  # the first stop ends the session
        for item in starts:
            item.ended = ended.get((item.session_id, item.actor_id))

    async def _attach_session_names(self, items: Iterable[AuditLogEntry]) -> None:
        edits = [(item, subject) for item in items if (subject := _lineage_subject(item))]
        subjects = sorted({subject for _, subject in edits})
        names: dict[tuple[int, int], str] = {}
        for start in range(0, len(subjects), SESSIONS_PER_FILTER):
            some = subjects[start : start + SESSIONS_PER_FILTER]
            rows = await asyncio.to_thread(
                self.pb.collection(CAMP_SESSIONS).get_full_list,
                batch=PAGE_SIZE,
                query_params={
                    "filter": " || ".join(f"(year = {year} && cm_id = {cm_id})" for year, cm_id in some),
                    "fields": "year,cm_id,name",
                },
            )
            names |= {(int(row.year), int(row.cm_id)): row.name for row in rows}
        for item, subject in edits:
            if names.get(subject):
                item.target_label = f"{names[subject]} ({subject[0]})"

    async def list_actors(self) -> AuditLogActors:
        rows = await asyncio.to_thread(
            self.pb.collection(ADMIN_AUDIT_LOG).get_full_list,
            batch=PAGE_SIZE,
            query_params={"filter": 'actor_email != ""', "fields": "actor_email,actor_name", "sort": "-created"},
        )
        names: dict[str, str] = {}
        for row in rows:  # newest first: the most recent non-empty name wins
            email = row.actor_email
            if email not in names or (not names[email] and row.actor_name):
                names[email] = row.actor_name or ""
        actors = [AuditLogActor(email=email, name=name) for email, name in names.items()]
        actors.sort(key=lambda a: ((a.name or a.email).lower(), a.email))
        return AuditLogActors(actors=actors)
