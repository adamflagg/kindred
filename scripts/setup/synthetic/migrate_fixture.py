#!/usr/bin/env python3
"""Bring the committed synthetic fixture up to the current migrations (issue #1623 follow-up).

The fixture (``tests/fixtures/synthetic_pb/data.db.gz``) is built once from real data by
``build_synthetic_db`` and then goes stale as migrations land: CD's metrics suites read it with
``SELECT <PERSON_FIELDS> FROM persons``, so a column added by a migration and read by metrics fails
CD after merge (#3431's ``persons.retired_at``, 2026-12-08). Rebuilding from real data is heavy and
needs a prod copy; this script instead runs PocketBase's own ``migrate up`` on the committed fixture,
then applies the builder's scrubs and table-emptying steps again (a migration may seed a row, such as
the camp's own aid fund), refuses to write if the builder's leak gate finds anything, and re-gzips it
with a fresh MANIFEST. No real data is read; the camp brand tokens come from the gitignored
branding config, as in the builder.

``tests/setup/test_fixture_migration_pin.py`` fails PR CI while any ``pocketbase/pb_migrations`` file is
missing from the fixture's ``_migrations`` table, so every new migration needs this refresh. Two
migration PRs in flight both rewrite the binary .gz: the second one re-runs this script after
rebasing, and never hand-merges the binary.

Every refresh also applies ``column_policy``: a table it does not list is emptied, and a column it
does not classify is blanked and stops the refresh until someone classifies it there.

Usage (from the repo root; needs Go and the gitignored branding config):
    uv run python -m scripts.setup.synthetic.migrate_fixture
builds PocketBase from this tree into a temp dir. ``--pocketbase <binary>`` skips the build.

    uv run python -m scripts.setup.synthetic.migrate_fixture --rekey
runs no migration. It gives every person, household and bunk assignment in the committed fixture a
fresh random fictional id and a fresh PocketBase record id (relations follow), refakes the names, emails and other values derived from those ids, and
re-salts the school, city and congregation maps, keeping every row and join. No real data is read.
"""

import argparse
import gzip
import json
import shutil
import sqlite3
import subprocess
import sys
import tempfile
from pathlib import Path

from scripts.setup.synthetic import anonymizer, build_synthetic_db, column_policy, debrand, scan_leaks, select_subset

_REPO_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_ARTIFACT = _REPO_ROOT / "tests" / "fixtures" / "synthetic_pb" / "data.db.gz"
MIGRATIONS = _REPO_ROOT / "pocketbase" / "pb_migrations"


# Gitignored per-deployment files PocketBase's admin UI writes locally (.gitignore). They are not part of
# the tracked schema, so neither the pin nor the refresh may count or apply them.
LOCAL_ONLY_MIGRATIONS = "*_updated_users.js"


def pending_migrations(db: Path, migrations: Path = MIGRATIONS) -> list[str]:
    """Migration files on disk that the fixture's ``_migrations`` table has not applied, sorted.
    Rows only the fixture has (PocketBase's built-in ``*.go`` ones, files since consolidated away)
    are ignored."""
    conn = sqlite3.connect(f"file:{db}?mode=ro", uri=True)
    try:
        applied = {row[0] for row in conn.execute("SELECT file FROM _migrations")}
    finally:
        conn.close()
    local_only = set(migrations.glob(LOCAL_ONLY_MIGRATIONS))
    return sorted(p.name for p in migrations.glob("*.js") if p.name not in applied and p not in local_only)


def refresh_message(pending: list[str]) -> str:
    listing = "\n".join(f"  - {name}" for name in pending)
    return (
        "the synthetic fixture (tests/fixtures/synthetic_pb/data.db.gz) has not applied these "
        f"migrations:\n{listing}\n"
        "Refresh it and commit the result (data.db.gz and MANIFEST.json):\n"
        "  uv run python -m scripts.setup.synthetic.migrate_fixture\n"
        "If another migration PR also refreshed the fixture, rebase and re-run this; never hand-merge the .gz.\n"
        "If you consolidated migrations: the merged CREATE must keep the original CREATE's exact filename "
        "(a renamed one reads as never applied, and `migrate up` then fails with a table-already-exists error, "
        "as prod's boot would). Restore the name instead of refreshing."
    )


def build_pocketbase(dest: Path) -> Path:
    """Build PocketBase from this tree (the migrations it applies are the ones on disk)."""
    binary = dest / "pocketbase"
    subprocess.run(["go", "build", "-o", str(binary), "."], cwd=_REPO_ROOT / "pocketbase", check=True)
    return binary


def _leak_problems(db: Path, camp_tokens: list[str], source_people_ids: frozenset[int] = frozenset()) -> list[str]:
    """The builder's artifact-side leak gate, plus the column policy. A migration can seed a row or add
    brand wording to a table this script does not empty, and the builder's anonymizer and de-brander do
    not run here. ``source_people_ids`` (a re-key) also fails any id the fixture held before."""
    problems = [str(v) for v in scan_leaks.scan(str(db), camp_tokens=camp_tokens, source_people_ids=source_people_ids)]
    conn = sqlite3.connect(db)
    try:
        problems.extend(str(v) for v in scan_leaks.policy_violations(conn))
    finally:
        conn.close()
    problems.extend(f"[system] {p}" for p in build_synthetic_db._system_table_violations(db, camp_tokens))
    return problems


def migrate(artifact: Path, pocketbase: Path, branding: Path = build_synthetic_db.DEFAULT_BRANDING) -> int:
    # Same fail-loud rule as the builder: without the brand tokens the gate would scan for nothing.
    try:
        _, camp_tokens = build_synthetic_db._camp_scrub_config(branding)
    except (FileNotFoundError, ValueError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    work = Path(tempfile.mkdtemp(prefix="synthetic-migrate-"))
    try:
        return _migrate_in(work, artifact, pocketbase, camp_tokens)
    finally:
        shutil.rmtree(work, ignore_errors=True)


def _migrate_in(work: Path, artifact: Path, pocketbase: Path, camp_tokens: list[str]) -> int:
    pb_data = work / "pb_data"
    pb_data.mkdir()
    db = pb_data / "data.db"
    with gzip.open(artifact, "rb") as fin, open(db, "wb") as fout:
        shutil.copyfileobj(fin, fout)
    # PocketBase finds JS migrations in pb_migrations beside its binary or working dir.
    shutil.copytree(MIGRATIONS, work / "pb_migrations", ignore=shutil.ignore_patterns(LOCAL_ONLY_MIGRATIONS))
    subprocess.run([str(pocketbase), "migrate", "up", "--dir", str(pb_data)], cwd=work, check=True)
    # Prod's boot-time OnServe hook (pocketbase/main.go) runs this; it drops _migrations rows for files a
    # consolidation deleted, so the fixture's history matches prod's.
    subprocess.run([str(pocketbase), "migrate", "history-sync", "--dir", str(pb_data)], cwd=work, check=True)

    conn = sqlite3.connect(db)
    conn.execute("PRAGMA foreign_keys=OFF")
    build_synthetic_db._empty_tables(conn, scan_leaks.DROP_LIST_TABLES)
    build_synthetic_db._empty_tables(conn, build_synthetic_db._lodging_tables(conn))
    build_synthetic_db._empty_tables(conn, build_synthetic_db._aid_tables(conn))
    build_synthetic_db._empty_tables(conn, build_synthetic_db.AUTH_TABLES)
    build_synthetic_db._scrub_params(conn)
    build_synthetic_db._scrub_auth_collection_options(conn)
    build_synthetic_db._strip_brand_schema_columns(conn)
    unclassified = column_policy.apply_policy(conn)
    conn.commit()
    conn.close()
    if unclassified:
        message = build_synthetic_db.unclassified_message([f"{t}.{c}" for t, c in unclassified])
        print(f"ERROR: {message}", file=sys.stderr)
        return 1
    # Session ids and budget figures: a migration may seed a session-keyed row, and the fixture was first
    # built before the builder made these fictional. Both passes are idempotent.
    debrand.remap_session_ids(str(db))
    debrand.fictionalize_session_budgets(str(db))
    return _compact_gate_and_write(db, artifact, camp_tokens)


def _compact_gate_and_write(
    db: Path, artifact: Path, camp_tokens: list[str], source_people_ids: frozenset[int] = frozenset()
) -> int:
    conn = sqlite3.connect(db)
    conn.execute("VACUUM")
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    conn.close()
    for suffix in ("-wal", "-shm"):
        sib = db.with_name(db.name + suffix)
        if sib.exists():
            sib.unlink()

    problems = _leak_problems(db, camp_tokens, source_people_ids)
    if problems:
        print("\nLEAK SCAN FAILED - refusing to write the artifact.", file=sys.stderr)
        for problem in problems[:50]:
            print(f"  {problem}", file=sys.stderr)
        return 1

    # mtime=0 and no file name in the header: the same DB always gzips to the same bytes.
    with open(db, "rb") as fin, open(artifact, "wb") as raw:
        with gzip.GzipFile(filename="", mode="wb", fileobj=raw, compresslevel=9, mtime=0) as fout:
            shutil.copyfileobj(fin, fout)
    manifest = {
        "source_issue": 1623,
        "seed": anonymizer.SEED,
        "target_years": list(select_subset.TARGET_YEARS),
        "row_counts": build_synthetic_db._row_counts(db),
        "logical_dump_sha256": build_synthetic_db._logical_dump_sha(db),
        "artifact_bytes": artifact.stat().st_size,
    }
    artifact.with_name("MANIFEST.json").write_text(json.dumps(manifest, indent=2) + "\n")
    print(f"OK: {artifact} ({artifact.stat().st_size / 1024:.0f} KB)")
    return 0


def rekey(artifact: Path, branding: Path = build_synthetic_db.DEFAULT_BRANDING) -> int:
    """Give the committed fixture fresh fictional people ids and freshly salted fake values, in place
    (``build_synthetic_db.sanitize``), and refuse to write if any id it held before survives."""
    try:
        _, camp_tokens = build_synthetic_db._camp_scrub_config(branding)
    except (FileNotFoundError, ValueError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    work = Path(tempfile.mkdtemp(prefix="synthetic-rekey-"))
    try:
        db = work / "data.db"
        with gzip.open(artifact, "rb") as fin, open(db, "wb") as fout:
            shutil.copyfileobj(fin, fout)
        before = scan_leaks.read_people_ids(str(db))
        unclassified = build_synthetic_db.sanitize(db)
        if unclassified:
            print(f"ERROR: {build_synthetic_db.unclassified_message(unclassified)}", file=sys.stderr)
            return 1
        return _compact_gate_and_write(db, artifact, camp_tokens, before)
    finally:
        shutil.rmtree(work, ignore_errors=True)


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description="Run pending migrations on the committed synthetic fixture.")
    p.add_argument(
        "--pocketbase",
        type=Path,
        default=None,
        help="a PocketBase binary built from this tree (default: go build one into a temp dir)",
    )
    p.add_argument("--artifact", type=Path, default=DEFAULT_ARTIFACT)
    p.add_argument("--branding", type=Path, default=build_synthetic_db.DEFAULT_BRANDING)
    p.add_argument(
        "--rekey",
        action="store_true",
        help="run no migration; give every person, household and bunk assignment a fresh fictional id",
    )
    args = p.parse_args(argv)
    if args.rekey:
        return rekey(args.artifact, args.branding)
    if args.pocketbase is not None:
        return migrate(args.artifact, args.pocketbase, args.branding)
    with tempfile.TemporaryDirectory(prefix="synthetic-pb-bin-") as bin_dir:
        try:
            binary = build_pocketbase(Path(bin_dir))
        except (OSError, subprocess.CalledProcessError) as exc:
            print(f"Building PocketBase failed ({exc}). Install Go, or pass --pocketbase <binary>.", file=sys.stderr)
            return 1
        return migrate(args.artifact, binary, args.branding)


if __name__ == "__main__":
    sys.exit(main())
