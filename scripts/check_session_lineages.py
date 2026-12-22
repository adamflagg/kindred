#!/usr/bin/env python3
"""The semantic checker for the session lineage file (spec: session lineages §5). A local maintainer tool.

The Go validator (`cd pocketbase && go run ./cmd/lineage-check <file>`) proves the file is well formed. This proves the
rows say what you mean (the file's, or with no `--file` the database's own `session_lineages` table), against the
database's real sessions, using the same resolver every reader uses
(`bunking/session_lineage.py`):

  PROBLEM  a row that matches no live scope session (no such year and id, a fold or out-of-scope type, or retired)
  PROBLEM  a `lineage_season` that is not the year before or after the row's year (no reader looks there)
  PROBLEM  two `member` sessions of one lineage at one position (a reader would sum them as if they were parts)
  INFO     a row in an audited season with a named (non-`ID:`) key whose lineage has no prior: it pairs with nothing
           (to link a rename, give the earlier id's run the same key, or key the new row `ID:<old id>`)
  INFO     a lineage whose length changed from the season before (not a problem: 2027 shortens some programs)

Usage:
    uv run python scripts/check_session_lineages.py --db <data.db> [--file <session_lineages.json>] [--from YEAR]

With no `--file` the rows come from the database's `session_lineages` table. `--from` is the first season whose length changes are listed; it defaults to the latest season in the database minus one. The database is
opened read-only and never changed. Exit 0 when there is no problem, 1 when there is one, 2 when an input cannot be read.
Output stays on this terminal: the real file holds real session ids and programs, so it is never logged.
"""

from __future__ import annotations

import argparse
import json
import sqlite3
import sys
from collections.abc import Sequence
from pathlib import Path
from types import SimpleNamespace
from typing import Any

# Run by file path, Python puts scripts/ on sys.path instead of the repo root, and `bunking` fails to import `api`.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from bunking.session_lineage import (
    ID_KEY_PREFIX,
    ROLE_DUPLICATE,
    ROLE_PLACEHOLDER,
    SCOPE_TYPES,
    TARGET_ROLES,
    LineageRow,
    SessionLineages,
    rows_from_records,
)

MARKER_ROLES = frozenset({ROLE_PLACEHOLDER, ROLE_DUPLICATE})
_REQUIRED_FIELDS = ("year", "session_cm_id", "lineage_key")
_NUMBER_FIELDS = ("year", "session_cm_id", "lineage_season")


class InputError(Exception):
    """An input the checker cannot read (exit 2), as opposed to a problem the file has (exit 1)."""


def _label(session: Any) -> str:
    return f"({session.year}, {session.cm_id}) {session.name!r}"


def _is_retired(session: Any) -> bool:
    return bool(str(getattr(session, "retired_at", "") or "").strip())


def check(rows: list[LineageRow], sessions: list[Any]) -> list[str]:
    """The problems the file has against these sessions, one line each, sorted.

    Rows are checked in every season.
    """
    lineages = SessionLineages(rows, sessions)
    problems = _rows_without_a_session(rows, sessions)
    problems += _unreachable_lineage_seasons(rows)
    problems += _members_sharing_a_position(lineages)
    return sorted(problems)


def _rows_without_a_session(rows: list[LineageRow], sessions: list[Any]) -> list[str]:
    by_ref = {(int(s.year), int(s.cm_id)): s for s in sessions}
    problems: list[str] = []
    for index, row in enumerate(rows):
        where = f"row {index}: ({row.year}, {row.session_cm_id}) {row.lineage_key}"
        session = by_ref.get((row.year, row.session_cm_id))
        if session is None:
            problems.append(f"{where}: no session with that year and id")
        elif session.session_type not in SCOPE_TYPES and row.role not in MARKER_ROLES:
            # A placeholder/duplicate row is a marker, not a lineage: it may name a session of any type.
            problems.append(f"{where}: the session's type {session.session_type!r} is not a lineage type")
        elif _is_retired(session):
            problems.append(f"{where}: the session is retired")
    return problems


def _unreachable_lineage_seasons(rows: list[LineageRow]) -> list[str]:
    """A set `lineage_season` that is not `year - 1` or `year + 1`: readers look at neighbouring seasons only."""
    return [
        f"row {index}: ({row.year}, {row.session_cm_id}) {row.lineage_key}: lineage_season {row.lineage_season} "
        f"is not {row.year - 1} or {row.year + 1}, so no reader finds the session there"
        for index, row in enumerate(rows)
        if row.lineage_season and abs(row.lineage_season - row.year) != 1
    ]


def _members_sharing_a_position(lineages: SessionLineages) -> list[str]:
    members: dict[tuple[str, int], list[Any]] = {}
    for session in lineages.live_sessions():
        lineage = lineages.lineage_of(int(session.year), int(session.cm_id))
        if lineage is not None and lineage.role == "member":
            members.setdefault((lineage.key, lineage.position), []).append(session)
    return [
        f"{key} has {len(found)} members at {position}: " + ", ".join(_label(s) for s in found)
        for (key, position), found in members.items()
        if len(found) > 1
    ]


def length_changes(rows: list[LineageRow], sessions: list[Any], audit_from: int) -> list[str]:
    """Information lines: each lineage-season (from `audit_from`) whose length differs from the season before.

    A lineage-season is every member/part at one position; its length is the longest of them (the resolver's
    `length_change`, with its tolerance), compared with the same on its `prior`.
    """
    lineages = SessionLineages(rows, sessions)
    seen: set[tuple[str, int]] = set()
    found: list[tuple[int, str, str]] = []
    for session in lineages.live_sessions():
        if int(session.year) < audit_from:
            continue
        lineage = lineages.lineage_of(int(session.year), int(session.cm_id))
        if lineage is None or lineage.role not in TARGET_ROLES or (lineage.key, lineage.position) in seen:
            continue
        seen.add((lineage.key, lineage.position))
        now = lineages.same_session_in(int(session.year), int(session.cm_id), lineage.position)
        change = SessionLineages.length_change(lineages.prior(int(session.year), int(session.cm_id)), now)
        if change is not None:
            line = f"length changed: {lineage.key} at {lineage.position}: {change[0]} nights before, {change[1]} now"
            found.append((lineage.position, lineage.key, line))
    return [line for _, _, line in sorted(found)]


def named_keys_without_prior(rows: list[LineageRow], sessions: list[Any], audit_from: int) -> list[str]:
    """Information lines: a row (from `audit_from`) with a named key, not `ID:`, that pairs with no earlier session.

    Often right (a new program), but it is also what a rename looks like when the earlier id's run carries no row
    for the same key, so it is worth one look.
    """
    lineages = SessionLineages(rows, sessions)
    live = {(int(s.year), int(s.cm_id)) for s in lineages.live_sessions()}
    found = [
        f"named key without a prior: {row.lineage_key} at ({row.year}, {row.session_cm_id}): nothing earlier shares it"
        for row in rows
        if row.year >= audit_from
        and row.role in TARGET_ROLES
        and not row.lineage_key.startswith(ID_KEY_PREFIX)
        and (row.year, row.session_cm_id) in live
        and not lineages.prior(row.year, row.session_cm_id)
    ]
    return sorted(found)


# -- reading the inputs -----------------------------------------------------------------------------------------------


def open_readonly(path: Path) -> sqlite3.Connection:
    """The database, read-only (`mode=ro`): the checker cannot change it or create a file beside it."""
    return sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True)


def read_sessions(path: Path) -> list[Any]:
    """Every `camp_sessions` row (any type: the resolver and the row check decide what is in scope)."""
    if not path.is_file():
        raise InputError(f"database not found: {path}")
    try:
        conn = open_readonly(path)
        try:
            columns = {r[1] for r in conn.execute("PRAGMA table_info(camp_sessions)")}
            if not columns:
                raise InputError("the database has no camp_sessions table")
            retired = "COALESCE(retired_at, '')" if "retired_at" in columns else "''"
            found = conn.execute(
                f"SELECT year, cm_id, name, session_type, start_date, end_date, {retired} AS retired_at "
                "FROM camp_sessions ORDER BY year, cm_id"
            ).fetchall()
        finally:
            conn.close()
    except sqlite3.Error as error:
        raise InputError(f"cannot read the database: {error}") from error
    return [
        SimpleNamespace(
            year=int(r[0]),
            cm_id=int(r[1]),
            name=r[2],
            session_type=r[3],
            start_date=r[4],
            end_date=r[5],
            retired_at=r[6],
        )
        for r in found
    ]


def read_rows(path: Path) -> list[LineageRow]:
    """The file's `rows` (its `format_version` and `_notes` are not this checker's business)."""
    try:
        document = json.loads(path.read_text())
    except OSError as error:
        raise InputError(f"cannot read the file: {error}") from error
    except ValueError as error:
        raise InputError(f"the file is not valid JSON: {error}") from error
    records = document.get("rows") if isinstance(document, dict) else None
    if not isinstance(records, list):
        raise InputError("the file has no rows list")
    if not records:
        raise InputError("the file has an empty rows list (a lineage file with no rows is refused at boot)")
    rows: list[LineageRow] = []
    for index, record in enumerate(records):
        if not isinstance(record, dict):
            raise InputError(f"row {index}: not an object")
        rows.extend(_checked_rows(index, record))
    return rows


def _checked_rows(index: int, record: dict[str, Any]) -> list[LineageRow]:
    """One record as rows, after the required and numeric fields are checked (an `InputError` otherwise)."""
    for name in _REQUIRED_FIELDS:
        if record.get(name) in (None, ""):
            raise InputError(f"row {index}: missing field {name}")
    for name in _NUMBER_FIELDS:
        try:
            float(record.get(name) or 0)
        except TypeError, ValueError:
            raise InputError(f"row {index}: field {name} is not a number") from None
    return rows_from_records([record])


def read_table_rows(path: Path) -> list[LineageRow]:
    """The database's own `session_lineages` rows (a stored 0 `lineage_season` reads as unset)."""
    try:
        conn = open_readonly(path)
        try:
            columns = {r[1] for r in conn.execute("PRAGMA table_info(session_lineages)")}
            if not columns:
                raise InputError("the database has no session_lineages table")
            found = conn.execute(
                "SELECT year, session_cm_id, lineage_key, role, lineage_season, note FROM session_lineages "
                "ORDER BY year, session_cm_id, lineage_key"
            ).fetchall()
        finally:
            conn.close()
    except sqlite3.Error as error:
        raise InputError(f"cannot read the database: {error}") from error
    if not found:
        raise InputError("session_lineages is empty (the table holds no rows to check)")
    keys = ("year", "session_cm_id", "lineage_key", "role", "lineage_season", "note")
    rows: list[LineageRow] = []
    for index, record in enumerate(found):
        rows.extend(_checked_rows(index, dict(zip(keys, record, strict=True))))
    return rows


# -- the command ------------------------------------------------------------------------------------------------------


def _plural(count: int, noun: str) -> str:
    return f"{count} {noun}" + ("" if count == 1 else "s")


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Check a session lineage file, or the database's own rows, against its real sessions."
    )
    parser.add_argument("--db", required=True, type=Path, help="PocketBase data.db (opened read-only)")
    parser.add_argument(
        "--file",
        type=Path,
        help="the lineage JSON file (config/session_lineages.json); without it the database's own rows are checked",
    )
    parser.add_argument(
        "--from",
        dest="audit_from",
        type=int,
        help="first audited season (default: the latest season in the database, minus one)",
    )
    args = parser.parse_args(argv)

    try:
        sessions = read_sessions(args.db)
        rows = read_rows(args.file) if args.file is not None else read_table_rows(args.db)
    except InputError as error:
        print(f"error: {error}", file=sys.stderr)
        return 2
    if not sessions:
        print("error: the database has no sessions", file=sys.stderr)
        return 2

    latest = max(int(s.year) for s in sessions)
    audit_from: int = args.audit_from if args.audit_from is not None else latest - 1

    problems = check(rows, sessions)
    changes = length_changes(rows, sessions, audit_from)
    unpaired = named_keys_without_prior(rows, sessions, audit_from)
    for line in problems:
        print(f"PROBLEM  {line}")
    for line in changes + unpaired:
        print(f"INFO     {line}")
    print(
        f"audited from {audit_from} (latest season in the database: {latest}): "
        f"{_plural(len(problems), 'problem')}, {_plural(len(changes) + len(unpaired), 'information line')}"
    )
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
