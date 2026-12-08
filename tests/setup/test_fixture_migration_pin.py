"""Pin: the committed synthetic fixture must have applied every migration on disk.

CD's metrics suites read ``tests/fixtures/synthetic_pb/data.db.gz`` directly, and PR CI never runs
them, so a migration that changes a column can merge green and fail CD after (#3431's
``persons.retired_at``, 2026-12-08). This is the broad guard behind the narrow PERSON_FIELDS one in
``test_load_synthetic_ci.py``: any new file in ``pocketbase/pb_migrations`` fails PR CI until the
fixture is refreshed with ``scripts/setup/synthetic/migrate_fixture.py``.

The fixture's ``_migrations`` table also holds PocketBase's own built-in ``*.go`` rows; those are
fixture-only and ignored. The repo registers no Go migrations of its own (checked below).
"""

import gzip
import re
import shutil
import sqlite3
from pathlib import Path

from scripts.setup.synthetic import migrate_fixture

_REPO_ROOT = Path(__file__).resolve().parents[2]
ARTIFACT = _REPO_ROOT / "tests" / "fixtures" / "synthetic_pb" / "data.db.gz"
MIGRATIONS = _REPO_ROOT / "pocketbase" / "pb_migrations"
GO_SOURCE = _REPO_ROOT / "pocketbase"


def _db_with_applied(tmp_path: Path, files: list[str]) -> Path:
    db = tmp_path / "data.db"
    conn = sqlite3.connect(db)
    conn.execute("CREATE TABLE _migrations (file VARCHAR(255) PRIMARY KEY NOT NULL, applied INTEGER NOT NULL)")
    conn.executemany("INSERT INTO _migrations VALUES (?, 0)", [(f,) for f in files])
    conn.commit()
    conn.close()
    return db


def _migration_dir(tmp_path: Path, names: list[str]) -> Path:
    d = tmp_path / "pb_migrations"
    d.mkdir()
    for n in names:
        (d / n).write_text("// migration\n")
    return d


def test_pending_lists_disk_migrations_the_fixture_lacks(tmp_path):
    db = _db_with_applied(tmp_path, ["1_a.js", "2_b.js"])
    disk = _migration_dir(tmp_path, ["1_a.js", "2_b.js", "3_c.js", "4_d.js"])
    assert migrate_fixture.pending_migrations(db, disk) == ["3_c.js", "4_d.js"]


def test_pending_ignores_fixture_only_rows(tmp_path):
    db = _db_with_applied(tmp_path, ["1640988000_init.go", "1_a.js", "9_removed_by_consolidation.js"])
    disk = _migration_dir(tmp_path, ["1_a.js"])
    assert migrate_fixture.pending_migrations(db, disk) == []


def test_pending_ignores_non_js_files_on_disk(tmp_path):
    db = _db_with_applied(tmp_path, [])
    disk = _migration_dir(tmp_path, ["1_a.js", "README.md"])
    assert migrate_fixture.pending_migrations(db, disk) == ["1_a.js"]


def test_pending_ignores_gitignored_local_only_migrations(tmp_path):
    db = _db_with_applied(tmp_path, [])
    disk = _migration_dir(tmp_path, ["1_a.js", "1796756854_updated_users.js"])
    assert migrate_fixture.pending_migrations(db, disk) == ["1_a.js"]


def test_pending_is_sorted_by_filename(tmp_path):
    db = _db_with_applied(tmp_path, [])
    disk = _migration_dir(tmp_path, ["20_b.js", "3_a.js"])
    assert migrate_fixture.pending_migrations(db, disk) == ["20_b.js", "3_a.js"]


def test_failure_message_lists_missing_migrations_and_the_refresh_command():
    msg = migrate_fixture.refresh_message(["3_c.js", "4_d.js"])
    assert "3_c.js" in msg
    assert "4_d.js" in msg
    assert "uv run python -m scripts.setup.synthetic.migrate_fixture" in msg


def test_failure_message_tells_a_consolidation_author_to_keep_the_create_filename():
    msg = migrate_fixture.refresh_message(["3_c.js"])
    assert "consolidat" in msg
    assert "exact filename" in msg


def test_fixture_has_applied_every_migration_on_disk(tmp_path):
    db = tmp_path / "data.db"
    with gzip.open(ARTIFACT, "rb") as fin, open(db, "wb") as fout:
        shutil.copyfileobj(fin, fout)
    pending = migrate_fixture.pending_migrations(db, MIGRATIONS)
    assert pending == [], migrate_fixture.refresh_message(pending)


def test_repo_registers_no_go_migrations_of_its_own():
    """The pin compares JS files only. A Go migration registered in code (``m.Register`` in the
    pocketbase module's own packages) would be applied by ``migrate up`` yet invisible to the pin,
    so it fails here until the pin learns to read it. The fixture's ``*.go`` rows are PocketBase's
    built-ins, which live in its module, not in this tree."""
    pattern = re.compile(r"\b(?:m|migrations|core\.AppMigrations)\.Register\(|AppMigrations\.Register\(")
    offenders = [
        str(p.relative_to(_REPO_ROOT))
        for p in GO_SOURCE.rglob("*.go")
        if not p.name.endswith("_test.go") and pattern.search(p.read_text(errors="ignore"))
    ]
    assert offenders == [], f"Go migrations registered in code are not covered by the fixture pin: {offenders}"


def test_main_builds_pocketbase_when_no_binary_is_given(monkeypatch, tmp_path):
    seen: dict[str, Path] = {}
    monkeypatch.setattr(migrate_fixture, "build_pocketbase", lambda dest: dest / "pb-built")
    monkeypatch.setattr(migrate_fixture, "migrate", lambda artifact, pb, branding: seen.update(pb=pb) or 0)
    assert migrate_fixture.main(["--artifact", str(tmp_path / "x.gz")]) == 0
    assert seen["pb"].name == "pb-built"


def test_main_uses_the_given_binary_without_building(monkeypatch, tmp_path):
    seen: dict[str, Path] = {}
    monkeypatch.setattr(migrate_fixture, "build_pocketbase", lambda dest: (_ for _ in ()).throw(AssertionError))
    monkeypatch.setattr(migrate_fixture, "migrate", lambda artifact, pb, branding: seen.update(pb=pb) or 0)
    assert migrate_fixture.main(["--pocketbase", str(tmp_path / "mine"), "--artifact", str(tmp_path / "x.gz")]) == 0
    assert seen["pb"] == tmp_path / "mine"
