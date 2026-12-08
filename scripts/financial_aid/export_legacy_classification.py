"""Export the per-line classification who-pays PR 4 drops, read-only, to JSON, before the deploy that drops it.

    uv run python scripts/financial_aid/export_legacy_classification.py <path-to-db> <output.json>

Run it against the PocketBase backup taken before the deploy (owner or prod agent). The backup is a .zip: extract
its ``data.db`` first and pass that file. Write the JSON beside the backup, never inside a repo tree: it holds funder
contacts and line descriptions. It opens the SQLite file read-only (SQLite still creates ``-wal`` and ``-shm``
files beside a WAL-mode database; the database file itself is never written) and writes the values of the columns
``1500000263_aid_who_pays_drop_legacy.js`` removes, keyed by each record's natural key:

- ``aid_sources``, by ``description_key``: source_family, funder_type, counts_as_aid, counts_toward_budget,
  implied_program_families, incentive, grantor_key, classified_by
- ``aid_grantors``, by ``key``: aliases, full_coverage, covers_canteen, eligibility, contacts, pays_after_camp_aid
- ``aid_postings``, by ``transaction_cm_id``: a list of that id's rows, each with its ``year`` and ``amount`` (the
  rest of the collection's unique key) and source_family, funder_type, counts_toward_budget

Booleans read as true/false and json columns as their parsed value (an unset one as null). The console shows only
the row counts, never the data. Exits 0 after writing; 1 when the database is missing or is not a SQLite file (the
.zip itself), has already lost the columns (run it on the backup from before the deploy), the output's directory does
not exist, or the output file already exists (it never overwrites); 2 on bad usage.
"""

from __future__ import annotations

import json
import sqlite3
import sys
from collections.abc import Sequence
from pathlib import Path
from typing import Any

# The columns PR 4 drops, by collection (the migration's list), with how each is stored.
_BOOL = "bool"
_JSON = "json"
_TEXT = "text"
DROPPED: dict[str, dict[str, str]] = {
    "aid_sources": {
        "source_family": _TEXT,
        "funder_type": _TEXT,
        "counts_as_aid": _BOOL,
        "counts_toward_budget": _BOOL,
        "implied_program_families": _JSON,
        "incentive": _BOOL,
        "grantor_key": _TEXT,
        "classified_by": _TEXT,
    },
    "aid_grantors": {
        "aliases": _JSON,
        "full_coverage": _BOOL,
        "covers_canteen": _TEXT,
        "eligibility": _TEXT,
        "contacts": _TEXT,
        "pays_after_camp_aid": _BOOL,
    },
    "aid_postings": {"source_family": _TEXT, "funder_type": _TEXT, "counts_toward_budget": _BOOL},
}
_KEY = {"aid_sources": "description_key", "aid_grantors": "key", "aid_postings": "transaction_cm_id"}

USAGE = "usage: export_legacy_classification.py <path-to-db> <output.json>"


class ExportError(Exception):
    """The database cannot be exported (missing, or its columns already dropped)."""


def _open(path: Path) -> sqlite3.Connection:
    if not path.is_file():
        raise ExportError(f"{path}: no such database file")
    # as_uri() percent-encodes the path, so a "?" or "#" in it is part of the file name, never URI syntax; mode=ro
    # never creates or writes the file.
    con = sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    return con


def _value(raw: Any, kind: str) -> Any:
    if kind == _BOOL:
        return bool(raw)
    if kind == _JSON:
        if raw is None or raw == "":
            return None
        try:
            return json.loads(raw)
        except TypeError, ValueError:
            return raw  # kept as stored: the export is a record, not a repair
    return "" if raw is None else raw


def _missing(con: sqlite3.Connection) -> list[str]:
    missing = []
    for table, columns in DROPPED.items():
        have = {row["name"] for row in con.execute(f"PRAGMA table_info({table})")}  # a fixed table name, never data
        missing += [f"{table}.{column}" for column in columns if column not in have]
    return missing


def export_db(path: Path) -> dict[str, dict[str, Any]]:
    """The dropped columns' values, by collection and natural key (the module docstring's shape)."""
    con = _open(path)
    try:
        try:
            missing = _missing(con)
        except sqlite3.DatabaseError as exc:  # a .zip or any other non-SQLite file fails on the first read
            raise ExportError(
                f"{path} is not a SQLite database ({exc}): extract data.db from the backup first and pass that"
            ) from exc
        if missing:
            raise ExportError(
                f"{path} has no {', '.join(missing)}: export from the backup taken before the deploy that dropped them"
            )
        out: dict[str, dict[str, Any]] = {}
        for table, columns in DROPPED.items():
            key = _KEY[table]
            extra = ["year", "amount"] if table == "aid_postings" else []
            select = ", ".join([key, *extra, *columns])
            rows = con.execute(
                f"SELECT {select} FROM {table} ORDER BY {key}, {', '.join([*extra, 'id'])}"
            )  # fixed names, never data
            by_key: dict[str, Any] = {}
            for row in rows:
                values = {column: _value(row[column], kind) for column, kind in columns.items()}
                if table == "aid_postings":
                    by_key.setdefault(str(row[key]), []).append(
                        {"year": row["year"], "amount": row["amount"], **values}
                    )
                else:
                    by_key[str(row[key])] = values
            out[table] = by_key
        return out
    finally:
        con.close()


def main(argv: Sequence[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    if len(args) != 2 or any(a.startswith("-") for a in args):
        print(USAGE, file=sys.stderr)
        return 2
    db, output = Path(args[0]), Path(args[1])
    if not output.parent.is_dir():
        print(f"{output.parent}: no such directory for the output (create it, outside any repo tree)", file=sys.stderr)
        return 1
    if output.exists():
        print(f"{output} exists; the export never overwrites one", file=sys.stderr)
        return 1
    try:
        exported = export_db(db)
    except ExportError as exc:
        print(str(exc), file=sys.stderr)
        return 1
    with output.open("x", encoding="utf-8") as fh:
        json.dump(exported, fh, indent=2, sort_keys=True)
        fh.write("\n")
    rows = {table: sum(len(v) if isinstance(v, list) else 1 for v in exported[table].values()) for table in DROPPED}
    counts = ", ".join(f"{rows[table]} {table}" for table in DROPPED)
    print(f"exported {counts} rows to {output}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
