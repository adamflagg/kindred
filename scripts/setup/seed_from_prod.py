#!/usr/bin/env python3
"""Seed a clean dev PocketBase database with production data.

Injects application data rows from a prod DB copy into a dev DB that was
initialized by start_dev.sh. System/auth tables in the dev DB are never
touched — only data tables are copied via SQLite ATTACH + INSERT.

Staff's uploaded bunk notes are half in the database and half on disk: the notes are rows, the file
they came from is pb_data/bunk_requests/<year>_latest.csv. With prod's rows beside this machine's
own older file, the next sync would delete every note that file does not have. So after seeding the
file is set aside, or replaced by prod's (--prod-bunk-requests).

Usage:
    uv run python scripts/setup/seed_from_prod.py [--dev-db PATH] [--prod-db PATH]
        [--prod-bunk-requests PATH] [--dry-run]
"""

import argparse
import os
import shutil
import sqlite3
import subprocess
import sys
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

# Tables to skip — system/auth tables that should stay as dev-initialized.
# Matches anything starting with '_', plus 'users' and 'sqlite_*'.
SKIP_PREFIXES = ("_", "sqlite_")
SKIP_EXACT = {"users"}


def _get_data_tables(conn: sqlite3.Connection) -> set[str]:
    """Get the set of data table names from a database (excludes system tables)."""
    rows = conn.execute("SELECT name FROM sqlite_master WHERE type = 'table'").fetchall()
    tables = set()
    for (name,) in rows:
        if any(name.startswith(p) for p in SKIP_PREFIXES):
            continue
        if name in SKIP_EXACT:
            continue
        tables.add(name)
    return tables


def _get_columns(conn: sqlite3.Connection, table: str) -> list[str]:
    """Return the column names for a table, in declaration order."""
    return [row[1] for row in conn.execute(f"PRAGMA table_info([{table}])").fetchall()]


def _detect_column_drift(dev_db: str, prod_db: str, common: list[str]) -> dict[str, dict[str, list[str]]]:
    """Return per-table drift between dev and prod for the given shared tables.

    Result shape: {table: {"dev_only": [...], "prod_only": [...]}}.
    Empty for tables whose column sets match.
    """
    drift: dict[str, dict[str, list[str]]] = {}
    dev_conn = sqlite3.connect(dev_db)
    prod_conn = sqlite3.connect(prod_db)
    try:
        for table in common:
            dev_cols = set(_get_columns(dev_conn, table))
            prod_cols = set(_get_columns(prod_conn, table))
            if dev_cols == prod_cols:
                continue
            drift[table] = {
                "dev_only": sorted(dev_cols - prod_cols),
                "prod_only": sorted(prod_cols - dev_cols),
            }
    finally:
        dev_conn.close()
        prod_conn.close()
    return drift


def _ensure_owned_by_current_user(db_path: str) -> None:
    """Chown the db (and -wal/-shm siblings) to the current user via sudo if needed.

    Prod copies pulled from the VPS are owned by the container's non-root uid
    (e.g. 65532), which leaves the file readable but not writable. The WAL
    checkpoint below needs write access, so reset ownership up front.
    """
    db = Path(db_path)
    targets = [db]
    for suffix in ("-wal", "-shm"):
        sibling = db.with_name(db.name + suffix)
        if sibling.exists():
            targets.append(sibling)

    uid = os.geteuid()
    gid = os.getegid()
    needs_chown = [str(t) for t in targets if t.stat().st_uid != uid or t.stat().st_gid != gid]
    if not needs_chown:
        return

    if not shutil.which("sudo"):
        print(f"ERROR: {db_path} is not owned by current user and 'sudo' is unavailable")
        sys.exit(1)

    print(f"Chowning {len(needs_chown)} prod db file(s) to {uid}:{gid} (sudo)")
    subprocess.run(["sudo", "chown", f"{uid}:{gid}", *needs_chown], check=True)


def _checkpoint_and_cleanup_wal(db_path: str) -> None:
    """WAL-checkpoint the database and remove leftover WAL/SHM files."""
    conn = sqlite3.connect(db_path)
    conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    conn.execute("PRAGMA journal_mode=DELETE")
    conn.close()

    db = Path(db_path)
    for suffix in ("-wal", "-shm"):
        f = db.with_name(db.name + suffix)
        if f.exists():
            f.unlink()
            print(f"Removed {f.name}")


def _upload_files(folder: Path) -> list[Path]:
    """The uploaded bunk notes files the sync reads: each season's CSV, and when they were sent.

    The dated backups the upload endpoint keeps beside them are read by nothing.
    """
    return sorted([*folder.glob("*_latest.csv"), *folder.glob("upload_metadata.json")])


def _check_uploads_access(folder: Path, prod_uploads: Path | None) -> None:
    """Stop before the database changes if the uploaded files can't be moved or copied after it.

    Finding out later would leave prod's notes beside this machine's older file. A folder pulled
    from the VPS can belong to the container's user, who alone may read it.
    """
    blocked = []
    if folder.is_dir() and not os.access(folder, os.R_OK | os.W_OK | os.X_OK):
        blocked.append(folder)
    if prod_uploads is not None and prod_uploads.is_dir():
        listable = os.access(prod_uploads, os.R_OK | os.X_OK)
        if not listable or not all(os.access(f, os.R_OK) for f in _upload_files(prod_uploads)):
            blocked.append(prod_uploads)
    if not blocked:
        return
    for path in blocked:
        print(f"ERROR: no permission to use the uploaded bunk notes files in {path}")
        print(f"  Run: sudo chown -R {os.geteuid()}:{os.getegid()} {path}")
    sys.exit(1)


def _settle_uploads(folder: Path, prod_uploads: Path | None, *, dry_run: bool) -> dict[str, object]:
    """Move this machine's uploaded files into a dated folder, then copy prod's in when supplied.

    Returns the summary entries, empty when there was nothing to do.
    """
    if prod_uploads is not None and prod_uploads.resolve() == folder.resolve():
        return {}  # Prod's folder is already in place.

    settled: dict[str, object] = {}
    if local := _upload_files(folder):
        stamp = datetime.now(ZoneInfo("America/Los_Angeles")).strftime("%Y-%m-%d-%H%M%S")
        aside = folder / f"set-aside-{stamp}"
        settled["uploads_set_aside"] = {"folder": str(aside), "files": [f.name for f in local]}
        if not dry_run:
            aside.mkdir()
            for f in local:
                f.rename(aside / f.name)

    if prod_uploads is not None:
        supplied = _upload_files(prod_uploads)
        settled["uploads_copied"] = [f.name for f in supplied]
        if not dry_run:
            folder.mkdir(exist_ok=True)
            for f in supplied:
                shutil.copy2(f, folder / f.name)  # copy2 keeps the date, which can stand in for the upload time
    return settled


# ---------------------------------------------------------------------------
# Main entry point
# ---------------------------------------------------------------------------


def seed_from_prod(
    *,
    dev_db: str,
    prod_db: str,
    dry_run: bool = False,
    allow_skip: bool = False,
    prod_uploads: str | None = None,
) -> dict[str, object]:
    """Inject prod data into a clean dev database.

    Args:
        dev_db: Path to the clean dev data.db (target).
        prod_db: Path to the prod data-prod.db (source).
        dry_run: If True, report what would change without modifying.
        allow_skip: If True, fall back to warn-and-continue when prod has
            tables dev doesn't (or vice versa). Default False fails fast —
            dropping a whole table's worth of rows is the silent-empty
            symptom that masked #1338, and a hard error makes the drift
            visible (#1339 ask #2).
        prod_uploads: A copy of prod's pb_data/bunk_requests folder, to put in
            place of this machine's. Without it this machine's files are set
            aside and the next sync has no file to read.

    Returns:
        Summary dict with table names and row counts.
    """
    # Validate inputs
    if not Path(dev_db).is_file():
        print(f"ERROR: Dev database not found: {dev_db}")
        sys.exit(1)
    if not Path(prod_db).is_file():
        print(f"ERROR: Prod database not found: {prod_db}")
        sys.exit(1)
    uploads_dir = Path(dev_db).parent / "bunk_requests"
    prod_uploads_dir = Path(prod_uploads) if prod_uploads else None
    _check_uploads_access(uploads_dir, prod_uploads_dir)
    if prod_uploads_dir is not None and not any(prod_uploads_dir.glob("*_latest.csv")):
        print(f"ERROR: No uploaded bunk notes file (<year>_latest.csv) in {prod_uploads_dir}")
        sys.exit(1)

    # Reset ownership on prod copy (VPS dumps land owned by the container uid),
    # then WAL-checkpoint the prod DB. Both mutate prod, so skip in dry-run.
    if not dry_run:
        _ensure_owned_by_current_user(prod_db)
        _checkpoint_and_cleanup_wal(prod_db)

    # Discover data tables in both databases
    dev_conn = sqlite3.connect(dev_db)
    dev_tables = _get_data_tables(dev_conn)
    dev_conn.close()

    prod_conn = sqlite3.connect(prod_db)
    prod_tables = _get_data_tables(prod_conn)
    prod_conn.close()

    # Determine table sets
    common = sorted(dev_tables & prod_tables)
    prod_only = sorted(prod_tables - dev_tables)
    dev_only = sorted(dev_tables - prod_tables)

    # Detect column-level drift inside shared tables (e.g. a column dropped
    # by a migration that landed in dev but not yet deployed to prod). The
    # old bulk INSERT ... SELECT * would crash on the column-count mismatch
    # and leave dev frozen at the last successful seed.
    column_drift = _detect_column_drift(dev_db, prod_db, common)

    if prod_only or dev_only or column_drift:
        if prod_only:
            print(f"WARNING: Skipping {len(prod_only)} tables in prod but not dev: {', '.join(prod_only)}")
        if dev_only:
            print(f"WARNING: Skipping {len(dev_only)} tables in dev but not prod: {', '.join(dev_only)}")
        for table, cols in column_drift.items():
            if cols["prod_only"]:
                print(
                    f"WARNING: column drift on {table} — prod has columns dev doesn't: {', '.join(cols['prod_only'])}"
                )
            if cols["dev_only"]:
                print(f"WARNING: column drift on {table} — dev has columns prod doesn't: {', '.join(cols['dev_only'])}")
        if not allow_skip:
            print(
                "\nERROR: schema drift detected between dev and prod. Dropping a "
                "whole table's (or column's) worth of rows silently is the failure "
                "mode #1338 fixed at the query level; refusing to perpetuate it at "
                "the seed level. Re-run with --allow-skip if the drift is "
                "intentional (intersection columns will be copied; drifted columns "
                "skipped)."
            )
            sys.exit(1)

    summary: dict[str, object] = {}

    if dry_run:
        # Report what WOULD be copied by reading counts from prod
        tables_copied: dict[str, int] = {}
        prod_conn = sqlite3.connect(prod_db)
        for table in common:
            count: int = prod_conn.execute(f"SELECT COUNT(*) FROM [{table}]").fetchone()[0]
            tables_copied[table] = count
        prod_conn.close()

        summary["tables_copied"] = tables_copied
        if prod_only:
            summary["skipped_prod_only"] = prod_only
        if dev_only:
            summary["skipped_dev_only"] = dev_only
        if column_drift:
            summary["column_drift"] = column_drift
        summary.update(_settle_uploads(uploads_dir, prod_uploads_dir, dry_run=True))

        print("DRY RUN — no changes made")
        _print_summary(summary, dry_run=True)
        return summary

    # Connect to dev DB, ATTACH prod DB, and copy data
    conn = sqlite3.connect(dev_db)
    cur = conn.cursor()

    try:
        # Disable FK checks during copy (prod data is already consistent)
        cur.execute("PRAGMA foreign_keys=OFF")

        # ATTACH prod database
        cur.execute("ATTACH DATABASE ? AS prod", (prod_db,))

        # Precompute the intersection column list per table — copying via an
        # explicit list (instead of SELECT *) silently drops any drifted
        # columns rather than crashing the whole INSERT on a count mismatch.
        prod_conn_cols = sqlite3.connect(prod_db)
        try:
            shared_cols: dict[str, list[str]] = {}
            for table in common:
                dev_cols = set(_get_columns(conn, table))
                prod_cols = set(_get_columns(prod_conn_cols, table))
                shared_cols[table] = sorted(dev_cols & prod_cols)
        finally:
            prod_conn_cols.close()

        tables_copied = {}
        for table in common:
            col_list = ", ".join(f"[{c}]" for c in shared_cols[table])
            cur.execute(f"DELETE FROM main.[{table}]")
            cur.execute(f"INSERT INTO main.[{table}] ({col_list}) SELECT {col_list} FROM prod.[{table}]")
            count = cur.execute(f"SELECT COUNT(*) FROM main.[{table}]").fetchone()[0]
            tables_copied[table] = count

        conn.commit()

        cur.execute("DETACH DATABASE prod")
        cur.execute("PRAGMA foreign_keys=ON")
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

    summary["tables_copied"] = tables_copied
    if prod_only:
        summary["skipped_prod_only"] = prod_only
    if dev_only:
        summary["skipped_dev_only"] = dev_only
    if column_drift:
        summary["column_drift"] = column_drift
    summary.update(_settle_uploads(uploads_dir, prod_uploads_dir, dry_run=False))

    _print_summary(summary)
    return summary


def _print_summary(summary: dict[str, object], *, dry_run: bool = False) -> None:
    """Print a summary of changes made (or would be made)."""
    prefix = "Would inject" if dry_run else "Injected"
    tables = summary.get("tables_copied", {})
    assert isinstance(tables, dict)
    total_rows = sum(tables.values())

    print(f"\n{'=' * 50}")
    print(f"  {prefix} prod data into dev database")
    print(f"{'=' * 50}")
    print(f"  Tables: {len(tables)}")
    print(f"  Total rows: {total_rows}")
    for table, count in sorted(tables.items()):
        print(f"    {table}: {count}")

    skipped_prod = summary.get("skipped_prod_only")
    if isinstance(skipped_prod, list) and skipped_prod:
        print(f"  Skipped (prod only): {', '.join(skipped_prod)}")
    skipped_dev = summary.get("skipped_dev_only")
    if isinstance(skipped_dev, list) and skipped_dev:
        print(f"  Skipped (dev only): {', '.join(skipped_dev)}")

    aside = summary.get("uploads_set_aside")
    if isinstance(aside, dict):
        verb = "Would set aside" if dry_run else "Set aside"
        print(f"  {verb} this machine's uploaded bunk notes files: {', '.join(aside['files'])}")
        print(f"    in {aside['folder']}")
        print("    Left in place, an older file could make the next sync delete prod's newer notes.")
    copied = summary.get("uploads_copied")
    if isinstance(copied, list):
        print(f"  {'Would copy' if dry_run else 'Copied'} prod's uploaded bunk notes files: {', '.join(copied)}")

    print(f"{'=' * 50}")


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------


def main() -> int:
    parser = argparse.ArgumentParser(description="Seed a dev PocketBase database with production data.")
    parser.add_argument(
        "--dev-db",
        default=None,
        help="Path to dev data.db (default: pocketbase/pb_data/data.db)",
    )
    parser.add_argument(
        "--prod-db",
        default=None,
        help="Path to prod data-prod.db (default: pocketbase/pb_data/data-prod.db)",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Report what would change without modifying",
    )
    parser.add_argument(
        "--allow-skip",
        action="store_true",
        help="Continue (with warning) when dev/prod schemas drift instead of failing",
    )
    parser.add_argument(
        "--prod-bunk-requests",
        default=None,
        help="Path to a copy of prod's pb_data/bunk_requests folder, put in place of this machine's "
        "(default: this machine's files are set aside)",
    )
    args = parser.parse_args()

    # Auto-detect project root
    project_root = Path(__file__).resolve().parent.parent.parent

    # Default paths
    dev_db = args.dev_db or str(project_root / "pocketbase" / "pb_data" / "data.db")
    prod_db = args.prod_db or str(project_root / "pocketbase" / "pb_data" / "data-prod.db")

    seed_from_prod(
        dev_db=dev_db,
        prod_db=prod_db,
        dry_run=args.dry_run,
        allow_skip=args.allow_skip,
        prod_uploads=args.prod_bunk_requests,
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
