"""Every line of the Audit Log, ready to search.

A search has to look at the whole log, because the words on screen are written
from an entry's fields (admin_audit_log_words.py) and PocketBase holds only the
fields. Reading and wording every row takes seconds once there are thousands, so
each API process keeps the lines it has read. The log is append-only (the Go
hooks refuse every edit and delete), so a kept line never goes stale, and a
search reads just the newest rows.
"""

from __future__ import annotations

import asyncio
from collections.abc import Collection, Iterable
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from api.constants.collections import (
    ADMIN_AUDIT_LOG,
    CAMP_SESSIONS,
    CONFIG,
    LODGING_AREAS,
    LODGING_INGEST_ISSUES,
    LODGING_UNIT_ALIASES,
    LODGING_UNITS,
    PERMISSION_DESCRIPTIONS,
)
from api.schemas.admin_audit_log import AuditLogEntry
from api.services.admin_audit_log_words import other_names, plain, screen_words, season_code, typed_words
from api.services.pb_read import pb_read
from api.utils.pb_filters import pb_escape
from api.utils.session_metrics import TEEN_DISPLAY_NAMES
from bunking.rbac.permissions import PERMISSION_INFO, Permission, PermissionInfo

SIGN_IN = "sign_in"
VIEW_AS_START = "view_as_start"
VIEW_AS_STOP = "view_as_stop"
SESSION_LINEAGE = "session_lineage"
READ_SIZE = 500
# PocketBase refuses a filter past 200 clauses or 3,500 characters, and a session takes two clauses.
SESSIONS_PER_READ = 75
IDS_PER_READ = 100

# The fields of a lodging row that hold another record's id, by the table that record is in.
RECORD_FIELDS: dict[str, dict[str, str]] = {
    LODGING_UNITS: {"area": LODGING_AREAS, "parent_unit": LODGING_UNITS},
    LODGING_UNIT_ALIASES: {"member_units": LODGING_UNITS},
    LODGING_INGEST_ISSUES: {"resolved_alias": LODGING_UNIT_ALIASES, "suggested_session": CAMP_SESSIONS},
}
# The field that names a record of each of those tables, and the words for one that is gone.
RECORD_NAME: dict[str, tuple[str, str]] = {
    LODGING_AREAS: ("name", "a removed area"),
    LODGING_UNITS: ("name", "a removed unit"),
    LODGING_UNIT_ALIASES: ("alias_string", "a removed alias"),
    CAMP_SESSIONS: ("name", "a removed session"),
}

# The rows on Manage > Registration that stand for every session of a type, by what the page calls them.
TYPE_ROW_NAME = {**TEEN_DISPLAY_NAMES, "bmitzvah": "B*Mitzvah", "hebrew": "Hebrew"}

# What was Casework's own code until it was joined into the view one, and what the two were called then (owner ruling
# 310). A line that holds the old code, or was written before permissions had names, is older than that.
FORMER_CASEWORK = "financial_aid.casework"
CALLED_BEFORE_THE_JOIN = {Permission.FINANCIAL_AID_VIEW: "Family detail", FORMER_CASEWORK: "Casework"}

# The settings that left Summer > Setup with migration 1500000305, by what the page called them, and which were switches.
# Their rows are gone, and the lines about them stay.
SETTINGS_THAT_LEFT = {
    "constraint.level_progression.no_regression": "Prevent Level Regression",
    "constraint.level_progression.no_regression_penalty": "Regression Penalty",
    "objective.enable_first_boost": "Enable First-Pick Boost",
    "objective.source_multipliers.socialize_preference": "Socialize Preference Importance",
    "solver.auto_apply_enabled": "Auto-Apply Results",
    "solver.auto_apply_timeout": "Auto-Apply Delay (seconds)",
    "solver.time_limit.seconds": "Solver Time Limit",
    "soft.grade_spread.penalty": "Soft Grade Spread Penalty",
    "soft.age_spread.penalty": "Soft Age Spread Penalty",
    "smart_local_resolution.enabled": "Enable Smart Name Resolution",
    "smart_local_resolution.significant_connection_threshold": "Significant Connection Threshold",
    "smart_local_resolution.min_connections_for_auto_resolve": "Min Connections for Auto-Resolution",
    "smart_local_resolution.connection_score_weight": "Connection Score Weight",
    "smart_local_resolution.min_confidence_for_auto_resolve": "Min Confidence for Auto-Resolution",
    "smart_local_resolution.mutual_request_bonus": "Mutual Request Bonus",
    "smart_local_resolution.common_friends_weight": "Common Friends Weight",
    "smart_local_resolution.historical_bunking_weight": "Historical Bunking Weight",
}
SWITCHES_THAT_LEFT = {
    "constraint.level_progression.no_regression",
    "objective.enable_first_boost",
    "solver.auto_apply_enabled",
    "smart_local_resolution.enabled",
}

# `before` and `after` hold families' data and can be 20 KB a side, so only the parts that choose a sentence's words
# are asked for, and none of them is kept but a setting's own value.
COLUMNS = ",".join(
    (
        "id,created,type,action,actor_kind,actor_id,actor_email,actor_name,collection,record_id,target_label",
        "fields,session_id,detail,after.is_admin,after.cancelled_at",
        *(
            f"{side}.{field}"
            for side in ("before", "after")
            for field in ("price", "family_rate_standard", "family_rate_infant", "short_name", "tiny_name", "value")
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


def _is_setting(item: AuditLogEntry) -> bool:
    return item.type == "settings" and item.collection == "config"


def _session_of(item: AuditLogEntry) -> tuple[int, int] | None:
    """The (year, cm_id) of the session a lineage edit, a goal or a grades line is about."""
    if code := season_code(item):
        category, season, key = code
        number = key.removeprefix("session_")
        return (int(season), int(number)) if category != "registration" and number.isdecimal() else None
    if item.action != SESSION_LINEAGE:
        return None
    subject = (item.detail or {}).get("subject")
    if not isinstance(subject, dict):
        return None
    year, cm_id = subject.get("year"), subject.get("cm_id")
    return (year, cm_id) if isinstance(year, int) and isinstance(cm_id, int) else None


@dataclass(frozen=True, slots=True)
class Names:
    """What the ids and codes on some lines are called now."""

    sessions: dict[tuple[int, int], str]
    settings: dict[str, str]
    permissions: dict[str, str]
    # By record id, the ones that are gone included.
    records: dict[str, str]
    # The codes of the settings that are on or off.
    switches: frozenset[str]


NO_NAMES = Names({}, {}, {}, {}, frozenset())


def _record_ids(item: AuditLogEntry) -> set[tuple[str, str]]:
    """The (table, id) of every record a lodging line holds under Before and After."""
    if item.type != "settings":
        return set()
    held: set[tuple[str, str]] = set()
    for field, table in RECORD_FIELDS.get(item.collection, {}).items():
        for side in (item.before, item.after):
            value = (side or {}).get(field)
            ids = value if isinstance(value, list) else [value]
            # A list too long for the log is stored as a note, "[truncated: 5000 bytes]".
            held |= {(table, one) for one in ids if isinstance(one, str) and one.isalnum()}
    return held


def _record_names(pb: Any, items: Iterable[AuditLogEntry]) -> dict[str, str]:
    held = {pair for item in items for pair in _record_ids(item)}
    names: dict[str, str] = {}
    for table in sorted({table for table, _ in held}):
        field, gone = RECORD_NAME[table]
        ids = sorted(record_id for in_table, record_id in held if in_table == table)
        names |= dict.fromkeys(ids, gone)
        for start in range(0, len(ids), IDS_PER_READ):
            either = " || ".join(f'id = "{pb_escape(record_id)}"' for record_id in ids[start : start + IDS_PER_READ])
            rows = pb.collection(table).get_full_list(
                batch=READ_SIZE, query_params={"filter": either, "fields": f"id,{field}"}
            )
            names |= {row.id: name for row in rows if (name := getattr(row, field))}
    return names


def read_names(pb: Any, items: Iterable[AuditLogEntry]) -> Names:
    items = list(items)
    subjects = sorted({subject for item in items if (subject := _session_of(item))})
    sessions: dict[tuple[int, int], str] = {}
    for start in range(0, len(subjects), SESSIONS_PER_READ):
        some = subjects[start : start + SESSIONS_PER_READ]
        rows = pb.collection(CAMP_SESSIONS).get_full_list(
            batch=READ_SIZE,
            query_params={
                "filter": " || ".join(f"(year = {year} && cm_id = {cm_id})" for year, cm_id in some),
                "fields": "year,cm_id,name",
            },
        )
        sessions |= {(int(row.year), int(row.cm_id)): row.name for row in rows if row.name}
    settings = dict(SETTINGS_THAT_LEFT)
    switches = set(SWITCHES_THAT_LEFT)
    if any(_is_setting(item) and not season_code(item) for item in items):
        # Without the rows that are a season's (`season_code`): those have no name of their own.
        rows = pb.collection(CONFIG).get_full_list(
            batch=READ_SIZE,
            query_params={
                "filter": 'category != "budget" && category != "session_availability" && category != "registration"',
                "fields": "category,subcategory,config_key,metadata",
            },
        )
        for row in rows:
            metadata = _json_object(row.metadata) or {}
            code = ".".join(part for part in (row.category, row.subcategory, row.config_key) if part)
            friendly = metadata.get("friendly_name")
            if isinstance(friendly, str) and friendly:
                settings[code] = friendly
            if metadata.get("component_type") == "toggle":
                switches.add(code)
    permissions: dict[str, str] = {}
    if any(item.collection == "roles" for item in items):
        rows = pb.collection(PERMISSION_DESCRIPTIONS).get_full_list(
            batch=READ_SIZE, query_params={"filter": 'name != ""', "fields": "codename,name"}
        )
        given = {row.codename: row.name for row in rows}
        permissions = {code: _standing_alone(info, given.get(code)) for code, info in PERMISSION_INFO.items()}
    return Names(sessions, settings, permissions, _record_names(pb, items), frozenset(switches))


def _standing_alone(info: PermissionInfo, given: str | None) -> str:
    """A permission's name away from its area's heading, as `withPermissionNames` (permissionNames.ts) writes it."""
    if not given:
        return info.label
    if info.label == info.short:
        return given
    starts_a_word = given[0].isupper() and not given[1:2].isupper()  # "ZIP totals" keeps its capital
    return f"{info.area}: {given[0].lower() + given[1:] if starts_a_word else given}"


def named(item: AuditLogEntry, names: Names) -> AuditLogEntry:
    """The line with the name its id or code stands for: a lineage edit's in `target_label`, which holds nothing, and any
    other's in `detail.called`, so its code stays the label. A role's permissions are named in
    `detail.permission_names`. A line whose name is gone keeps the id or code. A lodging line's Before and After hold
    other records' ids, each named in `detail.record_names`, and `detail.on_off` marks a setting that is a switch."""
    subject = _session_of(item)
    if item.action == SESSION_LINEAGE:
        session = names.sessions.get(subject) if subject else None
        return item.model_copy(update={"target_label": f"{session} ({subject[0]})"}) if subject and session else item
    more: dict[str, Any] = {}
    if called := _called(item, subject, names):
        more["called"] = called
    if item.collection == "roles":
        held = [side.get("permissions") for side in (item.before, item.after) if side]
        codes = {code for codes in held if isinstance(codes, list) for code in codes if isinstance(code, str)}
        said = names.permissions
        if FORMER_CASEWORK in codes:
            said = said | {code: f"Camperships: {name.lower()}" for code, name in CALLED_BEFORE_THE_JOIN.items()}
        more["permission_names"] = {code: said[code] for code in codes & said.keys()}
    if records := {held: names.records[held] for _, held in _record_ids(item) if held in names.records}:
        more["record_names"] = records
    if _is_setting(item) and item.target_label in names.switches:
        more["on_off"] = True
    return item.model_copy(update={"detail": {**(item.detail or {}), **more}}) if more else item


def _called(item: AuditLogEntry, subject: tuple[int, int] | None, names: Names) -> str | None:
    if item.collection == PERMISSION_DESCRIPTIONS:
        # A row from before permissions had names holds the code only.
        if (item.detail or {}).get("called"):
            return None
        info = PERMISSION_INFO.get(item.target_label)
        return CALLED_BEFORE_THE_JOIN.get(item.target_label) or (info.short if info else None)
    if not _is_setting(item):
        return None
    if subject:
        return names.sessions.get(subject)
    code = season_code(item)
    if code is None:
        return names.settings.get(item.target_label)
    kind = code[2].removeprefix("type_")
    return TYPE_ROW_NAME.get(kind, kind.upper()) if kind != code[2] else None


@dataclass(frozen=True, slots=True)
class _Line:
    id: str
    type: str
    actor_email: str
    # The stored names, and `other_names`, found by any part of them.
    stored: str
    words: str
    # Kept only where the words depend on something outside the row: how a preview ended, what a session or a setting
    # is called.
    entry: AuditLogEntry | None


def _line(row: Any) -> _Line:
    entry = to_entry(row)
    stored = (
        entry.actor_name,
        entry.actor_email,
        entry.target_label,
        entry.collection,
        entry.record_id,
        " ".join(entry.fields),
        *other_names(entry),
    )
    open_ended = entry.action in (VIEW_AS_START, VIEW_AS_STOP, SESSION_LINEAGE) or _is_setting(entry)
    return _Line(
        id=entry.id,
        type=entry.type,
        actor_email=entry.actor_email,
        stored=plain("\n".join(stored)),
        words="" if open_ended else screen_words(named(entry, NO_NAMES)),
        entry=entry if open_ended else None,
    )


class AuditLogLines:
    def __init__(self) -> None:
        # Not a threading.Lock: a search waiting on that holds a thread the whole API shares, for the seconds the
        # first read of a big log takes.
        self._reading = asyncio.Lock()
        self._lines: list[_Line] = []  # newest first

    async def search(self, pb: Any, q: str, *, types: Collection[str], actor: str) -> list[str]:
        """The ids of the lines `q` finds among these types and this person's (everyone's when blank), newest first:
        one of the line's stored names holds `q` as typed, or the line holds every word of it."""
        async with self._reading:
            lines = await pb_read(self._read, pb)
        return await pb_read(self._find, pb, lines, q, types=types, actor=actor)

    def _find(self, pb: Any, lines: list[_Line], q: str, *, types: Collection[str], actor: str) -> list[str]:
        ends = _preview_ends(lines)
        asked = [
            line
            for line in lines
            if line.type in types
            and (not actor or line.actor_email == actor)
            and not (line.entry and line.entry.action == VIEW_AS_STOP)
        ]
        names = read_names(pb, [line.entry for line in asked if line.entry])
        typed, words = plain(q.strip()), typed_words(q)

        def on_screen(line: _Line) -> str:
            if line.entry is None:
                return line.words
            ended = ends.get((line.entry.session_id, line.entry.actor_id))
            return screen_words(named(line.entry.model_copy(update={"ended": ended}), names))

        def found(line: _Line) -> bool:
            if typed in line.stored:
                return True
            shown = on_screen(line)
            # A number is looked for on screen only: a record id is random, and many hold a digit on its own.
            return bool(words) and all(
                word.search(shown) or (not is_number and word.search(line.stored)) for word, is_number in words
            )

        return [line.id for line in asked if found(line)]

    def _read(self, pb: Any) -> list[_Line]:
        """Every line in the log now. Reads newest first and stops once the count says nothing is missing: one read
        when little is new, and as far back as it takes when a slow save landed behind newer rows."""
        known = {line.id: line for line in self._lines}
        seen: dict[str, _Line] = {}
        page = 1
        while True:
            got = pb.collection(ADMIN_AUDIT_LOG).get_list(page, READ_SIZE, {"sort": "-created,-id", "fields": COLUMNS})
            for row in got.items:
                seen[row.id] = known.get(row.id) or _line(row)
            if len(known.keys() | seen.keys()) == got.total_items:
                # What was not read again is older than all that was. PocketBase's order is kept as it came: it sorts
                # on the milliseconds, which the SDK drops from `created`.
                seen |= {row_id: line for row_id, line in known.items() if row_id not in seen}
                break
            if page * READ_SIZE >= got.total_items or not got.items:
                break  # the whole log was read: anything known beyond it was another database's
            page += 1
        self._lines = list(seen.values())
        return self._lines


def _preview_ends(lines: list[_Line]) -> dict[tuple[str, str], str]:
    """When each preview ended, by its session and whose it was; the first stop counts."""
    return {
        (line.entry.session_id, line.entry.actor_id): line.entry.created
        for line in lines  # newest first, so the first stop is the last one written here
        if line.entry and line.entry.action == VIEW_AS_STOP
    }
