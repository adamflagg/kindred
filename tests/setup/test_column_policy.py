"""Tests for scripts/setup/synthetic/column_policy.py: what the synthetic fixture may keep.

The fixture is public, so the builder works from an allowlist: a data table the policy does not
list is emptied, and a column of a listed table that the policy does not classify is blanked. A
column only keeps a value because someone classified it. The CampMinder person, household and
bunk-assignment ids are moved into fictional bands, one mapping per kind, so joins still hold.

Every value here is invented. Pure unit tests: a temp SQLite file, no real DB, no server.
"""

import gzip
import importlib
import random
import shutil
import sqlite3
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
ARTIFACT = REPO_ROOT / "tests" / "fixtures" / "synthetic_pb" / "data.db.gz"


@pytest.fixture
def policy():
    return importlib.import_module("scripts.setup.synthetic.column_policy")


@pytest.fixture
def anon():
    return importlib.import_module("scripts.setup.synthetic.anonymizer")


def _make_people_db(path: Path) -> None:
    """A PocketBase-shaped DB: people tables with invented CampMinder ids, plus tables the policy
    does not list (a sync log and an audit log holding free text about a person)."""
    conn = sqlite3.connect(path)
    conn.executescript(
        """
        CREATE TABLE persons (
            id TEXT PRIMARY KEY, cm_id NUMERIC DEFAULT 0, household_id NUMERIC DEFAULT 0,
            first_name TEXT DEFAULT '', last_name TEXT DEFAULT '', gender TEXT DEFAULT '',
            grade NUMERIC DEFAULT 0, year NUMERIC DEFAULT 0, lead_date TEXT NOT NULL DEFAULT '',
            relatives JSON DEFAULT NULL, invented_new_column TEXT NOT NULL DEFAULT ''
        );
        CREATE TABLE households (id TEXT PRIMARY KEY, cm_id NUMERIC DEFAULT 0, year NUMERIC DEFAULT 0);
        CREATE TABLE attendees (
            id TEXT PRIMARY KEY, person TEXT DEFAULT '', person_id NUMERIC DEFAULT 0,
            session TEXT DEFAULT '', status_id NUMERIC DEFAULT 0, year NUMERIC DEFAULT 0
        );
        CREATE TABLE bunk_assignments (
            id TEXT PRIMARY KEY, cm_id NUMERIC DEFAULT 0, person TEXT DEFAULT '', session TEXT DEFAULT '',
            year NUMERIC DEFAULT 0
        );
        CREATE TABLE sync_runs (id TEXT PRIMARY KEY, error TEXT DEFAULT '');
        CREATE TABLE admin_audit_log (id TEXT PRIMARY KEY, actor_name TEXT DEFAULT '', target_label TEXT DEFAULT '');
        CREATE TABLE _params (id TEXT PRIMARY KEY, value TEXT);
        """
    )
    conn.executemany(
        "INSERT INTO persons VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        [
            ("p1", 1000001, 5000001, "Emma", "Johnson", "F", 5, 2025, "2024-01-02", '[{"cm_id": 1000002}]', "x"),
            ("p2", 1000002, 5000001, "Liam", "Johnson", "M", 3, 2025, "2024-01-03", None, "y"),
            ("p3", 1000003, 5000002, "Olivia", "Chen", "F", 4, 2025, "", None, ""),
        ],
    )
    conn.executemany(
        "INSERT INTO households VALUES (?,?,?)",
        [("h1", 5000001, 2025), ("h2", 5000002, 2025), ("h3", 5000001, 2024)],
    )
    conn.executemany(
        "INSERT INTO attendees VALUES (?,?,?,?,?,?)",
        [
            ("a1", "p1", 1000001, "s1", 2, 2025),
            ("a2", "p2", 1000002, "s1", 2, 2025),
            ("a3", "p3", 1000003, "s1", 2, 2025),
        ],
    )
    conn.executemany(
        "INSERT INTO bunk_assignments VALUES (?,?,?,?,?)",
        [("b1", 7000001, "p1", "s1", 2025), ("b2", 7000002, "p2", "s1", 2025)],
    )
    conn.execute("INSERT INTO sync_runs VALUES ('r1', 'household of Emma Johnson at 12 Oak Lane failed')")
    conn.execute("INSERT INTO admin_audit_log VALUES ('l1', 'Riley Sam', 'Emma Johnson')")
    conn.execute("INSERT INTO _params VALUES ('settings', '{}')")
    conn.commit()
    conn.close()


def _count(conn: sqlite3.Connection, table: str) -> int:
    (n,) = conn.execute(f"SELECT count(*) FROM [{table}]").fetchone()
    return int(n)


# ---------------------------------------------------------------------------
# Allowlist: unlisted tables are emptied, unclassified columns blanked
# ---------------------------------------------------------------------------


def test_apply_policy_empties_every_data_table_the_policy_does_not_list(policy, tmp_path):
    db = tmp_path / "scratch.db"
    _make_people_db(db)
    conn = sqlite3.connect(db)
    policy.apply_policy(conn)
    assert _count(conn, "sync_runs") == 0
    assert _count(conn, "admin_audit_log") == 0
    # Listed tables keep their rows; PocketBase's own _-prefixed tables are left to the builder.
    assert _count(conn, "persons") == 3
    assert _count(conn, "_params") == 1
    conn.close()


def test_apply_policy_blanks_unclassified_and_blank_columns_and_keeps_the_rest(policy, tmp_path):
    db = tmp_path / "scratch.db"
    _make_people_db(db)
    conn = sqlite3.connect(db)
    unclassified = policy.apply_policy(conn)
    assert unclassified == [("persons", "invented_new_column")]
    rows = conn.execute(
        "SELECT invented_new_column, lead_date, relatives, gender, grade FROM persons ORDER BY id"
    ).fetchall()
    conn.close()
    assert [r[0] for r in rows] == ["", "", ""], "an unclassified column must be blanked, not passed through"
    assert [r[1] for r in rows] == ["", "", ""], "lead_date is classified blank"
    assert [r[2] for r in rows] == [None, None, None], "relatives is classified blank"
    assert [(r[3], r[4]) for r in rows] == [("F", 5), ("M", 3), ("F", 4)], "kept columns must survive"


def test_unclassified_columns_lists_only_columns_of_listed_tables(policy, tmp_path):
    db = tmp_path / "scratch.db"
    _make_people_db(db)
    conn = sqlite3.connect(db)
    assert policy.unclassified_columns(conn) == [("persons", "invented_new_column")]
    conn.close()


def test_every_anonymizer_column_is_classified_fake_and_every_fake_column_is_anonymized(policy, anon):
    """The anonymizer's transform specs and the policy's FAKE dispositions name the same columns, so a
    column cannot be classified as faked without a transform that fakes it."""
    specs = {"persons": anon.PERSONS_SPEC, "households": anon.HOUSEHOLDS_SPEC}
    for table, columns in policy.TABLE_POLICY.items():
        fake = {c for c, d in columns.items() if d == policy.FAKE}
        assert fake == set(specs.get(table, {})), table


# ---------------------------------------------------------------------------
# CampMinder people ids move into fictional bands
# ---------------------------------------------------------------------------


def test_remap_moves_every_people_id_into_its_band_consistently(policy, tmp_path):
    db = tmp_path / "scratch.db"
    _make_people_db(db)
    conn = sqlite3.connect(db)
    source_ids = {1000001, 1000002, 1000003, 5000001, 5000002, 7000001, 7000002}
    policy.remap_people_ids(conn, random.Random(1))

    persons = conn.execute("SELECT id, cm_id, household_id FROM persons ORDER BY id").fetchall()
    households = conn.execute("SELECT id, cm_id FROM households ORDER BY id").fetchall()
    attendees = conn.execute("SELECT person, person_id FROM attendees ORDER BY id").fetchall()
    assignments = [cm for (cm,) in conn.execute("SELECT cm_id FROM bunk_assignments ORDER BY id")]
    conn.close()

    person_band = policy.ID_BANDS[policy.PERSON_ID]
    household_band = policy.ID_BANDS[policy.HOUSEHOLD_ID]
    assignment_band = policy.ID_BANDS[policy.ASSIGNMENT_ID]
    every = [cm for _, cm, _ in persons] + [hh for _, _, hh in persons] + [cm for _, cm in households]
    every += [pid for _, pid in attendees] + assignments
    assert not set(every) & source_ids, "no output id may equal an input id"
    assert all(person_band <= cm < person_band + policy.ID_BAND_SIZE for _, cm, _ in persons)
    assert all(household_band <= cm < household_band + policy.ID_BAND_SIZE for _, cm in households)
    assert all(assignment_band <= cm < assignment_band + policy.ID_BAND_SIZE for cm in assignments)
    # Joins hold: each attendee still names its person's id, each person its household's id.
    person_cm = {pb: cm for pb, cm, _ in persons}
    assert all(person_cm[pb] == pid for pb, pid in attendees)
    household_cms = {cm for _, cm in households}
    assert {hh for _, _, hh in persons} <= household_cms
    # Two persons who shared a household still share one; two household rows of one household agree.
    assert persons[0][2] == persons[1][2] != persons[2][2]
    assert households[0][1] == households[2][1] != households[1][1]
    assert len({cm for _, cm, _ in persons}) == 3
    assert len(set(assignments)) == 2


def test_remap_leaves_a_zero_id_alone(policy, tmp_path):
    """Zero means "no household" in CampMinder's data; it is not an id and stays zero."""
    db = tmp_path / "scratch.db"
    _make_people_db(db)
    conn = sqlite3.connect(db)
    conn.execute("UPDATE persons SET household_id = 0 WHERE id = 'p3'")
    policy.remap_people_ids(conn, random.Random(1))
    (hh,) = conn.execute("SELECT household_id FROM persons WHERE id = 'p3'").fetchone()
    conn.close()
    assert hh == 0


def test_remap_does_not_keep_the_order_of_the_source_ids(policy, tmp_path):
    """A random assignment, not an offset: the order of the source ids (which follows how long a
    family has been with the camp) must not carry over into the fictional ids."""
    orders = set()
    for seed in range(8):
        db = tmp_path / f"scratch{seed}.db"
        _make_people_db(db)
        conn = sqlite3.connect(db)
        policy.remap_people_ids(conn, random.Random(seed))
        ranked = [pb for (pb,) in conn.execute("SELECT id FROM persons ORDER BY cm_id")]
        conn.close()
        orders.add(tuple(ranked))
    assert len(orders) > 1


def test_remap_never_hands_out_an_id_the_db_already_holds(policy, tmp_path, monkeypatch):
    """Re-keying a fixture whose ids already sit in the band: a fresh id equal to a current one
    would fail rekey's own leak gate (source_id_overlap). With a band of six and three ids taken,
    the only valid draws are the three free slots."""
    monkeypatch.setattr(policy, "ID_BAND_SIZE", 6)
    band = policy.ID_BANDS[policy.PERSON_ID]
    for seed in range(20):
        db = tmp_path / f"scratch{seed}.db"
        _make_people_db(db)
        conn = sqlite3.connect(db)
        conn.execute("DELETE FROM attendees")
        for offset, pb in enumerate(("p1", "p2", "p3")):
            conn.execute("UPDATE persons SET cm_id = ? WHERE id = ?", (band + offset, pb))
        policy.remap_people_ids(conn, random.Random(seed))
        after = {cm for (cm,) in conn.execute("SELECT cm_id FROM persons")}
        conn.close()
        assert after == {band + 3, band + 4, band + 5}, seed


def test_remap_differs_between_builds(policy, tmp_path):
    results = []
    for seed in (1, 2):
        db = tmp_path / f"scratch{seed}.db"
        _make_people_db(db)
        conn = sqlite3.connect(db)
        policy.remap_people_ids(conn, random.Random(seed))
        results.append(conn.execute("SELECT cm_id FROM persons ORDER BY id").fetchall())
        conn.close()
    assert results[0] != results[1]


# ---------------------------------------------------------------------------
# The committed fixture follows the policy
# ---------------------------------------------------------------------------


@pytest.fixture
def fixture_conn(tmp_path):
    db = tmp_path / "data.db"
    with gzip.open(ARTIFACT, "rb") as fin, open(db, "wb") as fout:
        shutil.copyfileobj(fin, fout)
    conn = sqlite3.connect(db)
    yield conn
    conn.close()


def test_committed_fixture_classifies_every_column_of_every_kept_table(policy, fixture_conn):
    """A migration that adds a column to a kept table must classify it (column_policy.TABLE_POLICY)
    before the fixture is refreshed: migrate_fixture blanks it and refuses until then."""
    assert policy.unclassified_columns(fixture_conn) == []


def test_committed_fixture_keeps_rows_only_in_listed_tables(policy, fixture_conn):
    nonempty = {t for t in policy.data_tables(fixture_conn) if _count(fixture_conn, t)}
    assert nonempty <= set(policy.TABLE_POLICY)


def test_committed_fixture_people_ids_are_all_fictional(policy, fixture_conn):
    for table, column, kind in policy.id_columns(fixture_conn):
        band = policy.ID_BANDS[kind]
        (outside,) = fixture_conn.execute(
            f"SELECT count(*) FROM [{table}] WHERE [{column}] != 0 AND ([{column}] < ? OR [{column}] >= ?)",
            (band, band + policy.ID_BAND_SIZE),
        ).fetchone()
        assert outside == 0, f"{table}.{column}: {outside} id(s) outside the fictional band"
