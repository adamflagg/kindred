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
