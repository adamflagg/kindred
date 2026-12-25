"""Every line of the Audit Log, ready to search.

A search has to look at the whole log, because the words on screen are written
from an entry's fields (admin_audit_log_words.py) and PocketBase holds only the
fields. Reading and wording every row takes seconds once there are thousands, so
each API process keeps the lines it has read. The log is append-only (the Go
hooks refuse every edit and delete), so a kept line never goes stale, and a
search reads just the newest rows.
"""

from __future__ import annotations

import threading
from collections.abc import Collection
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from api.constants.collections import ADMIN_AUDIT_LOG, CAMP_SESSIONS
from api.schemas.admin_audit_log import AuditLogEntry
from api.services.admin_audit_log_words import plain, screen_words, typed_words

SIGN_IN = "sign_in"
VIEW_AS_START = "view_as_start"
VIEW_AS_STOP = "view_as_stop"
SESSION_LINEAGE = "session_lineage"
READ_SIZE = 500
# Two clauses each: PocketBase refuses a filter past 200 clauses or 3,500 characters.
SESSIONS_PER_READ = 75

# `before` and `after` hold families' data and can be 20 KB a side, so only the parts that choose a sentence's words
# are asked for, and none of them is kept.
COLUMNS = ",".join(
    (
        "id,created,type,action,actor_kind,actor_id,actor_email,actor_name,collection,record_id,target_label",
        "fields,session_id,detail,after.is_admin",
        *(
            f"{side}.{field}"
            for side in ("before", "after")
            for field in ("price", "family_rate_standard", "family_rate_infant", "value")
        ),
    )
)


def stamp(value: Any) -> str:
    """The SDK parses `created` into a naive UTC datetime (seconds kept); send ISO-8601 Z."""
    if isinstance(value, datetime):
        return value.strftime("%Y-%m-%dT%H:%M:%SZ")
    return str(value or "")


def _json_object(value: Any) -> dict[str, Any] | None:
    return value if isinstance(value, dict) else None


def to_entry(record: Any) -> AuditLogEntry:
    return AuditLogEntry(
        id=record.id,
        created=stamp(record.created),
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


def lineage_subject(item: AuditLogEntry) -> tuple[int, int] | None:
    """The (year, cm_id) a session lineage edit was made to."""
    if item.action != SESSION_LINEAGE:
        return None
    subject = (item.detail or {}).get("subject")
    if not isinstance(subject, dict):
        return None
    year, cm_id = subject.get("year"), subject.get("cm_id")
    return (year, cm_id) if isinstance(year, int) and isinstance(cm_id, int) else None


@dataclass(frozen=True, slots=True)
class _Line:
    order: tuple[Any, str]
    type: str
    actor_email: str
    # The stored names, found by any part of them.
    stored: str
    words: str
    # Kept only where the words depend on something outside the row: how a preview ended, what a session is called.
    entry: AuditLogEntry | None

    @property
    def id(self) -> str:
        return self.order[1]


def _line(row: Any) -> _Line:
    entry = to_entry(row)
    stored = (
        entry.actor_name,
        entry.actor_email,
        entry.target_label,
        entry.collection,
        entry.record_id,
        " ".join(entry.fields),
    )
    open_ended = entry.action in (VIEW_AS_START, VIEW_AS_STOP, SESSION_LINEAGE)
    return _Line(
        order=(row.created, entry.id),
        type=entry.type,
        actor_email=entry.actor_email,
        stored=plain("\n".join(stored)),
        words="" if open_ended else screen_words(entry),
        entry=entry if open_ended else None,
    )


class AuditLogLines:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._lines: list[_Line] = []  # newest first

    def search(self, pb: Any, q: str, *, types: Collection[str], actor: str) -> list[str]:
        """The ids of the lines `q` finds among these types and this person's (everyone's when blank), newest first:
        one of the line's stored names holds `q` as typed, or the line holds every word of it."""
        lines = self._read(pb)
        ends = _preview_ends(lines)
        asked = [
            line
            for line in lines
            if line.type in types
            and (not actor or line.actor_email == actor)
            and not (line.entry and line.entry.action == VIEW_AS_STOP)
        ]
        names = _session_names(pb, asked)
        typed, words = plain(q.strip()), typed_words(q)

        def text(line: _Line) -> str:
            if line.entry is None:
                return f"{line.words}\n{line.stored}"
            subject = lineage_subject(line.entry)
            said = line.entry.model_copy(
                update={
                    "ended": ends.get((line.entry.session_id, line.entry.actor_id)),
                    "target_label": names.get(subject, "") if subject else line.entry.target_label,
                }
            )
            return f"{screen_words(said)}\n{line.stored}"

        def found(line: _Line) -> bool:
            if typed in line.stored:
                return True
            looked_in = text(line)
            return bool(words) and all(word.search(looked_in) for word in words)

        return [line.id for line in asked if found(line)]

    def _read(self, pb: Any) -> list[_Line]:
        """Every line in the log now. Reads newest first and stops once the count says nothing is missing: one read
        when little is new, and as far back as it takes when a slow save landed behind newer rows."""
        with self._lock:
            known = {line.id: line for line in self._lines}
            seen: dict[str, _Line] = {}
            page = 1
            while True:
                got = pb.collection(ADMIN_AUDIT_LOG).get_list(
                    page, READ_SIZE, {"sort": "-created,-id", "fields": COLUMNS}
                )
                for row in got.items:
                    seen[row.id] = known.get(row.id) or _line(row)
                if len(known.keys() | seen.keys()) == got.total_items:
                    seen = known | seen
                    break
                if page * READ_SIZE >= got.total_items or not got.items:
                    break  # the whole log was read: anything known beyond it was another database's
                page += 1
            if seen.keys() != known.keys():
                self._lines = sorted(seen.values(), key=lambda line: line.order, reverse=True)
            return self._lines


def _preview_ends(lines: list[_Line]) -> dict[tuple[str, str], str]:
    """When each preview ended, by its session and whose it was; the first stop counts."""
    return {
        (line.entry.session_id, line.entry.actor_id): line.entry.created
        for line in lines  # newest first, so the first stop is the last one written here
        if line.entry and line.entry.action == VIEW_AS_STOP
    }


def _session_names(pb: Any, lines: list[_Line]) -> dict[tuple[int, int], str]:
    """The name and year each session lineage edit shows, by the session's year and CampMinder id."""
    subjects = sorted({subject for line in lines if line.entry and (subject := lineage_subject(line.entry))})
    names: dict[tuple[int, int], str] = {}
    for start in range(0, len(subjects), SESSIONS_PER_READ):
        some = subjects[start : start + SESSIONS_PER_READ]
        rows = pb.collection(CAMP_SESSIONS).get_full_list(
            batch=READ_SIZE,
            query_params={
                "filter": " || ".join(f"(year = {year} && cm_id = {cm_id})" for year, cm_id in some),
                "fields": "year,cm_id,name",
            },
        )
        names |= {(int(row.year), int(row.cm_id)): f"{row.name} ({int(row.year)})" for row in rows if row.name}
    return names
