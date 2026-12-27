"""Tests for scripts/setup/synthetic/migrate_fixture.py (issue #1623 follow-up).

The script runs PocketBase's pending migrations on the committed synthetic fixture. A migration may
seed rows or add brand wording to tables the builder's anonymizer and de-brander never see here, so
the script must gate the result with the same leak scan the builder uses before it writes anything.
"""

import gzip
import shutil
import sqlite3
from pathlib import Path

from scripts.setup.synthetic import migrate_fixture

_REPO_ROOT = Path(__file__).resolve().parents[2]
ARTIFACT = _REPO_ROOT / "tests" / "fixtures" / "synthetic_pb" / "data.db.gz"


def _fixture_db(tmp_path: Path) -> Path:
    db = tmp_path / "data.db"
    with gzip.open(ARTIFACT, "rb") as fin, open(db, "wb") as fout:
        shutil.copyfileobj(fin, fout)
    return db


def test_committed_fixture_passes_the_leak_gate(tmp_path):
    assert migrate_fixture._leak_problems(_fixture_db(tmp_path), ["zzbrandtoken"]) == []


def test_leak_gate_catches_a_brand_token_in_a_kept_table(tmp_path):
    db = _fixture_db(tmp_path)
    conn = sqlite3.connect(db)
    conn.execute("UPDATE roles SET description = 'Run by zzbrandtoken staff' WHERE slug = 'development'")
    conn.commit()
    conn.close()
    assert migrate_fixture._leak_problems(db, ["zzbrandtoken"])


def test_leak_gate_catches_a_row_seeded_into_an_emptied_table(tmp_path):
    db = _fixture_db(tmp_path)
    conn = sqlite3.connect(db)
    (table,) = conn.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'aid\\_%' ESCAPE '\\' ORDER BY name"
    ).fetchone()
    cols = [r[1] for r in conn.execute(f"PRAGMA table_info([{table}])") if r[1] != "id"]
    names = ",".join(f"[{c}]" for c in cols)
    conn.execute(f"INSERT INTO [{table}] (id, {names}) VALUES ('x', {','.join(repr('') for _ in cols)})")
    conn.commit()
    conn.close()
    assert migrate_fixture._leak_problems(db, ["zzbrandtoken"])


def test_leak_gate_catches_a_row_in_a_table_the_policy_does_not_list(tmp_path):
    db = _fixture_db(tmp_path)
    conn = sqlite3.connect(db)
    cols = [r[1] for r in conn.execute("PRAGMA table_info([sync_runs])") if r[1] != "id"]
    names = ",".join(f"[{c}]" for c in cols)
    conn.execute(f"INSERT INTO sync_runs (id, {names}) VALUES ('x', {','.join(repr('') for _ in cols)})")
    conn.commit()
    conn.close()
    assert any("unclassified_table" in p for p in migrate_fixture._leak_problems(db, ["zzbrandtoken"]))


def test_leak_gate_catches_a_value_in_an_unclassified_column(tmp_path):
    db = _fixture_db(tmp_path)
    conn = sqlite3.connect(db)
    conn.execute("ALTER TABLE persons ADD COLUMN invented_new_column TEXT NOT NULL DEFAULT ''")
    conn.execute("UPDATE persons SET invented_new_column = 'Oak Valley Middle'")
    conn.commit()
    conn.close()
    assert any("unclassified_column" in p for p in migrate_fixture._leak_problems(db, ["zzbrandtoken"]))


def _people(db: Path) -> tuple[set[int], list[tuple[str, int, int, str]], list[tuple[str, int]], set[int]]:
    conn = sqlite3.connect(db)
    try:
        persons = conn.execute("SELECT id, cm_id, household_id, first_name FROM persons").fetchall()
        attendees = conn.execute("SELECT person, person_id FROM attendees").fetchall()
        households = {int(cm) for (cm,) in conn.execute("SELECT cm_id FROM households")}
        assignments = {int(cm) for (cm,) in conn.execute("SELECT cm_id FROM bunk_assignments")}
    finally:
        conn.close()
    ids = {int(cm) for _, cm, _, _ in persons} | {int(hh) for _, _, hh, _ in persons} | households | assignments
    return ids - {0}, persons, attendees, households


def test_rekey_gives_the_committed_fixture_new_people_ids_and_keeps_its_joins(tmp_path):
    """Re-keying needs no real data: it moves every person, household and bunk-assignment id of the
    committed fixture to a fresh fictional one, refakes the values derived from them, and keeps
    every row and join. The PocketBase record ids of those rows are replaced as well."""
    artifact = tmp_path / "data.db.gz"
    shutil.copy(ARTIFACT, artifact)
    before_ids, before_persons, _, _ = _people(_fixture_db(tmp_path))
    branding = tmp_path / "branding.local.json"
    branding.write_text('{"camp_name": "Camp Wildwood"}')

    assert migrate_fixture.rekey(artifact, branding) == 0

    after_db = tmp_path / "after" / "data.db"
    after_db.parent.mkdir()
    with gzip.open(artifact, "rb") as fin, open(after_db, "wb") as fout:
        shutil.copyfileobj(fin, fout)
    after_ids, after_persons, attendees, households = _people(after_db)
    assert not after_ids & before_ids, "a re-keyed id equals an old one"
    assert len(after_persons) == len(before_persons)
    person_cm = {pb: cm for pb, cm, _, _ in after_persons}
    assert all(person_cm[pb] == pid for pb, pid in attendees)
    assert {int(hh) for _, _, hh, _ in after_persons if hh} <= households
    # The PocketBase record ids are fresh too, so no row links back to the fixture it replaced.
    assert not {pb for pb, _, _, _ in after_persons} & {pb for pb, _, _, _ in before_persons}
    # The fake names follow the new ids, so they are drawn afresh.
    assert sorted(name for *_, name in after_persons) != sorted(name for *_, name in before_persons)


def test_a_refresh_keeps_no_statistics_free_pages_or_row_numbers(tmp_path):
    """PocketBase analyses the DB it migrates and SQLite numbers the rows as they come and go: the
    refresh writes a file that keeps neither, with every row unchanged."""
    db = _fixture_db(tmp_path)
    conn = sqlite3.connect(db)
    conn.execute("ANALYZE")
    conn.execute("UPDATE sqlite_stat1 SET stat = '987654 1'")
    conn.execute("UPDATE persons SET rowid = rowid + 5000")
    rows = conn.execute("SELECT * FROM persons ORDER BY rowid").fetchall()
    conn.commit()
    conn.close()
    artifact = tmp_path / "out" / "data.db.gz"
    artifact.parent.mkdir()

    assert migrate_fixture._compact_gate_and_write(db, artifact, ["zzbrandtoken"]) == 0

    after = tmp_path / "after.db"
    with gzip.open(artifact, "rb") as fin, open(after, "wb") as fout:
        shutil.copyfileobj(fin, fout)
    conn = sqlite3.connect(after)
    try:
        assert conn.execute("SELECT name FROM sqlite_master WHERE name LIKE 'sqlite_stat%'").fetchall() == []
        assert conn.execute("PRAGMA freelist_count").fetchone() == (0,)
        assert conn.execute("SELECT max(rowid) FROM persons").fetchone() == (len(rows),)
        assert conn.execute("SELECT * FROM persons ORDER BY rowid").fetchall() == rows
    finally:
        conn.close()
