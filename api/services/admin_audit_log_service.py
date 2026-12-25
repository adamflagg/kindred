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
  written from the fields. admin_audit_log_lines.py finds the lines, over the
  whole log, and this reads the page of them. Never the before/after values,
  which can be long and would surface family data in results.
"""

from __future__ import annotations

import asyncio
from collections.abc import Sequence
from typing import Any

from api.constants.collections import ADMIN_AUDIT_LOG, CAMP_SESSIONS
from api.schemas.admin_audit_log import AuditLogActor, AuditLogActors, AuditLogEntry, AuditLogPage
from api.services.admin_audit_log_lines import (
    SIGN_IN,
    VIEW_AS_STOP,
    AuditLogLines,
    lineage_subject,
    stamp,
    to_entry,
)
from api.utils.pb_filters import pb_escape

ALL_FILTER_TYPES: tuple[str, ...] = ("access", "roles", "view_as", "settings", "pb_admin")
PAGE_SIZE = 500


def build_filter(*, types: Sequence[str], actor: str | None, sign_ins: bool) -> str:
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
    return " && ".join(clauses)


class AdminAuditLogService:
    def __init__(self, pb: Any, lines: AuditLogLines | None = None) -> None:
        self.pb = pb
        self.lines = lines or AuditLogLines()

    async def list_page(
        self, *, types: Sequence[str], actor: str | None, q: str | None, sign_ins: bool, page: int, per_page: int
    ) -> AuditLogPage:
        if q and q.strip():
            wanted = [t for t in ALL_FILTER_TYPES if t in set(types)] or list(ALL_FILTER_TYPES)
            found = await asyncio.to_thread(
                self.lines.search,
                self.pb,
                q,
                types={*wanted, SIGN_IN} if sign_ins else set(wanted),
                actor=(actor or "").strip(),
            )
            rows, total = await self._read_lines(found[(page - 1) * per_page : page * per_page]), len(found)
        else:
            query = {"filter": build_filter(types=types, actor=actor, sign_ins=sign_ins), "sort": "-created,-id"}
            result = await asyncio.to_thread(self.pb.collection(ADMIN_AUDIT_LOG).get_list, page, per_page, query)
            rows, total = result.items, result.total_items
        items = [to_entry(r) for r in rows]
        await self._attach_view_as_ends(items)
        await self._attach_session_names(items)
        return AuditLogPage(items=items, page=page, per_page=per_page, total=total)

    async def _read_lines(self, ids: list[str]) -> list[Any]:
        """One page's rows, whole, in the order given."""
        if not ids:
            return []
        either = " || ".join(f"id = '{pb_escape(row_id)}'" for row_id in ids)
        rows = await asyncio.to_thread(
            self.pb.collection(ADMIN_AUDIT_LOG).get_full_list, batch=PAGE_SIZE, query_params={"filter": either}
        )
        return sorted(rows, key=lambda row: ids.index(row.id))

    async def _attach_view_as_ends(self, items: list[AuditLogEntry]) -> None:
        sessions = sorted({i.session_id for i in items if i.action == "view_as_start" and i.session_id})
        if not sessions:
            return
        either = " || ".join(f'session_id = "{pb_escape(s)}"' for s in sessions)
        stops = await asyncio.to_thread(
            self.pb.collection(ADMIN_AUDIT_LOG).get_full_list,
            batch=PAGE_SIZE,
            query_params={"filter": f"action = '{pb_escape(VIEW_AS_STOP)}' && ({either})", "sort": "created"},
        )
        # Keyed by (session_id, actor_id): a stop from a different actor than the
        # start must not end it -- one admin cannot end another admin's preview
        # on screen.
        ended: dict[tuple[str, str], str] = {}
        for stop in stops:
            key = (stop.session_id, getattr(stop, "actor_id", "") or "")
            ended.setdefault(key, stamp(stop.created))  # the first stop ends the session
        for item in items:
            if item.action == "view_as_start":
                item.ended = ended.get((item.session_id, item.actor_id))

    async def _attach_session_names(self, items: list[AuditLogEntry]) -> None:
        subjects = {item.id: subject for item in items if (subject := lineage_subject(item))}
        if not subjects:
            return
        either = " || ".join(f"(year = {year} && cm_id = {cm_id})" for year, cm_id in sorted(set(subjects.values())))
        rows = await asyncio.to_thread(
            self.pb.collection(CAMP_SESSIONS).get_full_list,
            batch=PAGE_SIZE,
            query_params={"filter": either, "fields": "year,cm_id,name"},
        )
        names = {(int(row.year), int(row.cm_id)): row.name for row in rows}
        for item in items:
            subject = subjects.get(item.id)
            if subject and names.get(subject):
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
