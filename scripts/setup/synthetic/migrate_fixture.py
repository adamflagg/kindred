#!/usr/bin/env python3
"""Bring the committed synthetic fixture up to the current migrations (issue #1623 follow-up).

The fixture (``tests/fixtures/synthetic_pb/data.db.gz``) is built once from real data by
``build_synthetic_db`` and then goes stale as migrations land: CD's metrics suites read it with
``SELECT <PERSON_FIELDS> FROM persons``, so a column added by a migration and read by metrics fails
CD after merge (#3431's ``persons.retired_at``, 2026-12-08). Rebuilding from real data is heavy and
needs a prod copy; this script instead runs PocketBase's own ``migrate up`` on the committed fixture,
then applies the builder's scrubs and table-emptying steps again (a migration may seed a row, such as
the camp's own aid fund), and re-gzips it with a fresh MANIFEST. No real data is read.

Usage (from the repo root):
    cd pocketbase && go build -o /tmp/pb . && cd ..
    uv run python -m scripts.setup.synthetic.migrate_fixture --pocketbase /tmp/pb
    uv run python -m scripts.setup.synthetic.scan_leaks --artifact <gunzipped copy> --artifact-only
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

from scripts.setup.synthetic import anonymizer, build_synthetic_db, scan_leaks, select_subset

_REPO_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_ARTIFACT = _REPO_ROOT / "tests" / "fixtures" / "synthetic_pb" / "data.db.gz"
MIGRATIONS = _REPO_ROOT / "pocketbase" / "pb_migrations"


def migrate(artifact: Path, pocketbase: Path) -> int:
    work = Path(tempfile.mkdtemp(prefix="synthetic-migrate-"))
    pb_data = work / "pb_data"
    pb_data.mkdir()
    db = pb_data / "data.db"
    with gzip.open(artifact, "rb") as fin, open(db, "wb") as fout:
        shutil.copyfileobj(fin, fout)
    # PocketBase finds JS migrations in pb_migrations beside its binary or working dir.
    shutil.copytree(MIGRATIONS, work / "pb_migrations")
    subprocess.run([str(pocketbase), "migrate", "up", "--dir", str(pb_data)], cwd=work, check=True)

    conn = sqlite3.connect(db)
    conn.execute("PRAGMA foreign_keys=OFF")
    build_synthetic_db._empty_tables(conn, scan_leaks.DROP_LIST_TABLES)
    build_synthetic_db._empty_tables(conn, build_synthetic_db._lodging_tables(conn))
    build_synthetic_db._empty_tables(conn, build_synthetic_db._aid_tables(conn))
    build_synthetic_db._empty_tables(conn, build_synthetic_db.AUTH_TABLES)
    build_synthetic_db._scrub_params(conn)
    build_synthetic_db._scrub_auth_collection_options(conn)
    build_synthetic_db._strip_brand_schema_columns(conn)
    conn.commit()
    conn.execute("VACUUM")
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    conn.close()
    for suffix in ("-wal", "-shm"):
        sib = db.with_name(db.name + suffix)
        if sib.exists():
            sib.unlink()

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
    shutil.rmtree(work, ignore_errors=True)
    print(f"OK: {artifact} ({artifact.stat().st_size / 1024:.0f} KB)")
    return 0


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description="Run pending migrations on the committed synthetic fixture.")
    p.add_argument("--pocketbase", type=Path, required=True, help="a PocketBase binary built from this tree")
    p.add_argument("--artifact", type=Path, default=DEFAULT_ARTIFACT)
    args = p.parse_args(argv)
    return migrate(args.artifact, args.pocketbase)


if __name__ == "__main__":
    sys.exit(main())
