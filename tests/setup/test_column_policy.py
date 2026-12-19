"""Tests for scripts/setup/synthetic/column_policy.py: what the synthetic fixture may keep.

The fixture is public, so the builder works from an allowlist: a data table the policy does not
list is emptied, and a column of a listed table that the policy does not classify is blanked. A
column only keeps a value because someone classified it. The CampMinder person, household and
bunk-assignment ids are moved into fictional bands, one mapping per kind, so joins still hold.

Every value here is invented. Pure unit tests: a temp SQLite file, no real DB, no server.
"""

import gzip
import importlib
import json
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
# PocketBase record ids and times of people rows are re-keyed too
# ---------------------------------------------------------------------------


def _add_record_schema(conn: sqlite3.Connection) -> None:
    """PocketBase's bookkeeping on the people DB: created/updated on every people table, a
    persons.household relation, a multi-valued relation from an unlisted table, and the
    ``_collections`` rows that declare each relation's target by collection id."""
    for table in ("persons", "households", "attendees", "bunk_assignments"):
        conn.execute(f"ALTER TABLE {table} ADD COLUMN created TEXT NOT NULL DEFAULT ''")
        conn.execute(f"ALTER TABLE {table} ADD COLUMN updated TEXT NOT NULL DEFAULT ''")
        conn.execute(f"UPDATE {table} SET created = '2024-03-05 17:42:11.318Z', updated = '2024-06-01 08:00:00.000Z'")
    conn.execute("ALTER TABLE persons ADD COLUMN household TEXT DEFAULT ''")
    conn.execute("UPDATE persons SET household = CASE id WHEN 'p3' THEN 'h2' ELSE 'h1' END")
    conn.execute("CREATE TABLE friend_groups (id TEXT PRIMARY KEY, members JSON DEFAULT '[]')")
    conn.execute("""INSERT INTO friend_groups VALUES ('g1', '["p1","p3"]')""")

    def rel(name: str, target: str, max_select: int = 1) -> dict[str, object]:
        return {"name": name, "type": "relation", "collectionId": target, "maxSelect": max_select}

    conn.execute("CREATE TABLE _collections (id TEXT PRIMARY KEY, name TEXT, fields JSON)")
    conn.executemany(
        "INSERT INTO _collections VALUES (?, ?, ?)",
        [
            ("c_persons", "persons", json.dumps([{"name": "id", "type": "text"}, rel("household", "c_households")])),
            ("c_households", "households", json.dumps([{"name": "id", "type": "text"}])),
            ("c_attendees", "attendees", json.dumps([rel("person", "c_persons"), rel("session", "c_sessions")])),
            ("c_assignments", "bunk_assignments", json.dumps([rel("person", "c_persons")])),
            ("c_groups", "friend_groups", json.dumps([rel("members", "c_persons", 20)])),
            ("c_sessions", "camp_sessions", json.dumps([])),
        ],
    )
    conn.commit()


def test_record_remap_gives_people_rows_fresh_prefixed_ids_and_every_relation_follows(policy, tmp_path):
    """The record ids came from the source DB, so each is a key back to it. Every people row gets a
    fresh one; every relation that points at a re-keyed row follows it, single- or multi-valued."""
    db = tmp_path / "scratch.db"
    _make_people_db(db)
    conn = sqlite3.connect(db)
    _add_record_schema(conn)
    old_ids = {i for t in policy.PEOPLE_TABLES for (i,) in conn.execute(f"SELECT id FROM [{t}]")}

    policy.remap_record_ids(conn, random.Random(1))

    new_ids = {i for t in policy.PEOPLE_TABLES for (i,) in conn.execute(f"SELECT id FROM [{t}]")}
    assert not new_ids & old_ids
    assert all(i.startswith(policy.RECORD_ID_PREFIX) and len(i) == 15 for i in new_ids)
    pb_to_cm = dict(conn.execute("SELECT id, cm_id FROM persons"))
    hh_to_cm = dict(conn.execute("SELECT id, cm_id FROM households"))
    # Each attendee and assignment still points at the same person; each person at its household.
    assert sorted((pb_to_cm[p], pid) for p, pid in conn.execute("SELECT person, person_id FROM attendees")) == [
        (1000001, 1000001),
        (1000002, 1000002),
        (1000003, 1000003),
    ]
    assert sorted(pb_to_cm[p] for (p,) in conn.execute("SELECT person FROM bunk_assignments")) == [1000001, 1000002]
    assert sorted((cm, hh_to_cm[h]) for cm, h in conn.execute("SELECT cm_id, household FROM persons")) == [
        (1000001, 5000001),
        (1000002, 5000001),
        (1000003, 5000002),
    ]
    ((members,),) = conn.execute("SELECT members FROM friend_groups").fetchall()
    assert sorted(pb_to_cm[p] for p in json.loads(members)) == [1000001, 1000003]
    # A relation to a table that is not re-keyed is left alone, and so are that table's ids.
    assert {s for (s,) in conn.execute("SELECT session FROM attendees")} == {"s1"}
    assert [g for (g,) in conn.execute("SELECT id FROM friend_groups")] == ["g1"]
    conn.close()


def test_record_remap_gives_a_relation_to_a_row_outside_the_subset_a_fresh_id(policy, tmp_path):
    """The subset keeps a person whose relation points at a people row it did not keep (another
    year's household, say). That value is still a source record id: it gets a fresh prefixed id,
    the same one wherever the same row is named, single- or multi-valued."""
    db = tmp_path / "scratch.db"
    _make_people_db(db)
    conn = sqlite3.connect(db)
    _add_record_schema(conn)
    conn.execute("UPDATE persons SET household = 'hgone0000000001' WHERE id IN ('p2', 'p3')")
    conn.execute("""UPDATE friend_groups SET members = '["p1","pgone0000000001"]'""")
    conn.commit()

    policy.remap_record_ids(conn, random.Random(1))

    households = {h for (h,) in conn.execute("SELECT id FROM households")}
    dangling = [h for (h,) in conn.execute("SELECT household FROM persons") if h not in households]
    assert len(dangling) == 2
    assert len(set(dangling)) == 1
    assert dangling[0].startswith(policy.RECORD_ID_PREFIX)
    assert len(dangling[0]) == 15
    ((members,),) = conn.execute("SELECT members FROM friend_groups").fetchall()
    assert all(m.startswith(policy.RECORD_ID_PREFIX) for m in json.loads(members))
    conn.close()


def test_record_remap_sets_one_fixed_time_on_people_rows(policy, tmp_path):
    db = tmp_path / "scratch.db"
    _make_people_db(db)
    conn = sqlite3.connect(db)
    _add_record_schema(conn)
    policy.remap_record_ids(conn, random.Random(1))
    times = {t for table in policy.PEOPLE_TABLES for t in conn.execute(f"SELECT created, updated FROM [{table}]")}
    conn.close()
    assert times == {(policy.FIXED_RECORD_TIME, policy.FIXED_RECORD_TIME)}


def test_record_remap_refuses_without_the_relation_schema(policy, tmp_path):
    """Without ``_collections`` it cannot tell which columns point at a re-keyed row, and guessing
    would silently break joins."""
    db = tmp_path / "scratch.db"
    _make_people_db(db)
    conn = sqlite3.connect(db)
    with pytest.raises(ValueError, match="_collections"):
        policy.remap_record_ids(conn, random.Random(1))
    conn.close()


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


def test_committed_fixture_people_record_ids_and_times_are_all_fictional(policy, fixture_conn):
    for table in policy.PEOPLE_TABLES:
        (kept,) = fixture_conn.execute(
            f"SELECT count(*) FROM [{table}] WHERE substr(id, 1, ?) != ? OR created != ? OR updated != ?",
            (len(policy.RECORD_ID_PREFIX), policy.RECORD_ID_PREFIX, policy.FIXED_RECORD_TIME, policy.FIXED_RECORD_TIME),
        ).fetchone()
        assert kept == 0, f"{table}: {kept} row(s) keep a source record id or time"


def test_committed_fixture_relations_to_people_rows_hold_rekeyed_ids_only(policy, fixture_conn):
    """A relation naming a people row the fixture does not hold still carried that row's record id."""
    people = set(policy.PEOPLE_TABLES)
    for table, column, target in policy.relation_columns(fixture_conn):
        if target not in people:
            continue
        values = [v for (v,) in fixture_conn.execute(f"SELECT [{column}] FROM [{table}] WHERE [{column}] != ''")]
        ids = [i for v in values for i in (json.loads(v) if v.startswith("[") else [v])]
        kept = sum(not i.startswith(policy.RECORD_ID_PREFIX) for i in ids)
        assert kept == 0, f"{table}.{column}: {kept} relation value(s) keep a source record id"
