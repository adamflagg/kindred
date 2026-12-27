"""The synthetic fixture carries made-up ids for the camp's own structure too.

CampMinder numbers the sessions, cabins, cabin areas, bunk plans, divisions, session groups, staff
positions, program areas and org categories. ``column_policy.remap_structure`` numbers each kind 1, 2, 3...
from the start of its own fictional band, in every table that holds or refers to one, and re-keys those
rows' PocketBase record ids. Nothing is random: every rebuild gives the same ids.

Every value here is invented. Pure unit tests: a temp SQLite file, no real DB, no server.
"""

import gzip
import itertools
import json
import shutil
import sqlite3
from pathlib import Path

import pytest

from scripts.setup.synthetic import column_policy as policy
from scripts.setup.synthetic import scan_leaks

REPO_ROOT = Path(__file__).resolve().parents[2]
ARTIFACT = REPO_ROOT / "tests" / "fixtures" / "synthetic_pb" / "data.db.gz"

SESSION = policy.STRUCTURE_BANDS[policy.SESSION_ID]
BUNK = policy.STRUCTURE_BANDS[policy.BUNK_ID]
AREA = policy.STRUCTURE_BANDS[policy.AREA_ID]
PLAN = policy.STRUCTURE_BANDS[policy.BUNK_PLAN_ID]


def _rel(name: str, target: str, max_select: int = 1) -> dict[str, object]:
    return {"name": name, "type": "relation", "collectionId": f"c_{target}", "maxSelect": max_select}


def _make_structure_db(path: Path) -> sqlite3.Connection:
    """Sessions, cabins and bunk plans of two seasons (the ids repeat across them, as in CampMinder), the
    session-keyed config rows, and an attendee that points at a session."""
    conn = sqlite3.connect(path)
    conn.executescript(
        """
        CREATE TABLE camp_sessions (
            id TEXT PRIMARY KEY, cm_id NUMERIC DEFAULT 0, parent_id NUMERIC DEFAULT 0, year NUMERIC DEFAULT 0,
            created TEXT DEFAULT '', updated TEXT DEFAULT ''
        );
        CREATE UNIQUE INDEX one_session_a_year ON camp_sessions (cm_id, year);
        CREATE TABLE bunks (
            id TEXT PRIMARY KEY, cm_id NUMERIC DEFAULT 0, area_id NUMERIC DEFAULT 0, year NUMERIC DEFAULT 0
        );
        CREATE UNIQUE INDEX one_bunk_a_year ON bunks (cm_id, year);
        CREATE TABLE bunk_plans (
            id TEXT PRIMARY KEY, cm_id NUMERIC DEFAULT 0, bunk TEXT DEFAULT '', session TEXT DEFAULT '',
            year NUMERIC DEFAULT 0
        );
        CREATE TABLE config (id TEXT PRIMARY KEY, category TEXT, config_key TEXT, value JSON DEFAULT NULL);
        CREATE UNIQUE INDEX one_config_key ON config (category, config_key);
        CREATE TABLE attendees (id TEXT PRIMARY KEY, session TEXT DEFAULT '', sessions JSON DEFAULT '[]');
        CREATE TABLE _collections (id TEXT PRIMARY KEY, name TEXT, fields JSON);
        """
    )
    stamp = "2024-03-05 17:42:11.318Z"
    conn.executemany(
        "INSERT INTO camp_sessions VALUES (?, ?, ?, ?, ?, ?)",
        [
            ("srcsession00001", 1_000_410, 1_000_404, 2025, stamp, stamp),
            ("srcsession00002", 1_000_404, 0, 2025, stamp, stamp),
            ("srcsession00003", 1_000_404, 0, 2026, stamp, stamp),
        ],
    )
    conn.executemany(
        "INSERT INTO bunks VALUES (?, ?, ?, ?)",
        [
            ("srcbunk00000001", 1_702, 31, 2025),
            ("srcbunk00000002", 1_701, 32, 2025),
            ("srcbunk00000003", 1_701, 32, 2026),
        ],
    )
    conn.executemany(
        "INSERT INTO bunk_plans VALUES (?, ?, ?, ?, ?)",
        [
            ("srcplan00000001", 88, "srcbunk00000001", "srcsession00001", 2025),
            ("srcplan00000002", 88, "srcbunk00000002", "srcsession00002", 2025),
        ],
    )
    conn.executemany(
        "INSERT INTO config (id, category, config_key) VALUES (?, ?, ?)",
        [
            ("c1", "budget", "session_1000404"),
            ("c2", "session_availability", "1000404"),
            ("c3", "budget", "session_1000500"),  # a session the fixture has no row for
            ("c4", "registration", "open_reg_date"),
        ],
    )
    conn.execute(
        "INSERT INTO attendees VALUES ('synth0000000001', 'srcsession00002', ?)",
        (json.dumps(["srcsession00001", "srcsession00003"]),),
    )
    conn.executemany(
        "INSERT INTO _collections VALUES (?, ?, ?)",
        [
            ("c_camp_sessions", "camp_sessions", "[]"),
            ("c_bunks", "bunks", "[]"),
            ("c_bunk_plans", "bunk_plans", json.dumps([_rel("bunk", "bunks"), _rel("session", "camp_sessions")])),
            (
                "c_attendees",
                "attendees",
                json.dumps([_rel("session", "camp_sessions"), _rel("sessions", "camp_sessions", 9)]),
            ),
        ],
    )
    conn.commit()
    return conn


def _all(conn: sqlite3.Connection, sql: str) -> list[tuple[object, ...]]:
    return conn.execute(sql).fetchall()


def test_each_kind_is_numbered_from_the_start_of_its_band_in_every_table(tmp_path):
    conn = _make_structure_db(tmp_path / "s.db")
    policy.remap_structure(conn)
    assert _all(conn, "SELECT cm_id, parent_id, year FROM camp_sessions ORDER BY rowid") == [
        (SESSION + 2, SESSION + 1, 2025),
        (SESSION + 1, 0, 2025),
        (SESSION + 1, 0, 2026),
    ]
    assert _all(conn, "SELECT cm_id, area_id FROM bunks ORDER BY rowid") == [
        (BUNK + 2, AREA + 1),
        (BUNK + 1, AREA + 2),
        (BUNK + 1, AREA + 2),
    ]
    assert _all(conn, "SELECT DISTINCT cm_id FROM bunk_plans") == [(PLAN + 1,)]
    # A session keeps one id wherever it is named, a config row's key included.
    assert [k for (k,) in _all(conn, "SELECT config_key FROM config ORDER BY id")] == [
        f"session_{SESSION + 1}",
        f"{SESSION + 1}",
        f"session_{SESSION + 3}",
        "open_reg_date",
    ]
    conn.close()


def test_structure_rows_get_made_up_record_ids_and_every_relation_follows(tmp_path):
    conn = _make_structure_db(tmp_path / "s.db")
    policy.remap_structure(conn)
    assert [i for (i,) in _all(conn, "SELECT id FROM camp_sessions ORDER BY rowid")] == [
        "synthsess000001",
        "synthsess000002",
        "synthsess000003",
    ]
    assert _all(conn, "SELECT id, bunk, session FROM bunk_plans ORDER BY rowid") == [
        ("synthplan000001", "synthbunk000001", "synthsess000001"),
        ("synthplan000002", "synthbunk000002", "synthsess000002"),
    ]
    ((session, sessions),) = _all(conn, "SELECT session, sessions FROM attendees")
    assert session == "synthsess000002"
    assert json.loads(str(sessions)) == ["synthsess000001", "synthsess000003"]
    times = _all(conn, "SELECT DISTINCT created, updated FROM camp_sessions")
    assert times == [(policy.FIXED_RECORD_TIME, policy.FIXED_RECORD_TIME)]
    conn.close()


def test_a_relation_to_a_structure_row_the_fixture_does_not_hold_gets_a_made_up_id(tmp_path):
    conn = _make_structure_db(tmp_path / "s.db")
    conn.execute("DELETE FROM bunks WHERE id = 'srcbunk00000002'")
    policy.remap_structure(conn)
    assert _all(conn, "SELECT bunk FROM bunk_plans ORDER BY rowid") == [("synthbunk000001",), ("synthbunk000003",)]
    conn.close()


def test_a_config_row_keyed_zero_never_gives_no_parent_an_id(tmp_path):
    """Zero is "none", in ``parent_id`` and in a config key alike."""
    conn = _make_structure_db(tmp_path / "s.db")
    conn.execute("INSERT INTO config (id, category, config_key) VALUES ('c5', 'budget', 'session_0')")
    policy.remap_structure(conn)
    assert _all(conn, "SELECT parent_id FROM camp_sessions WHERE rowid = 2") == [(0,)]
    assert _all(conn, "SELECT config_key FROM config WHERE id = 'c5'") == [("session_0",)]
    conn.close()


def test_two_builds_give_the_same_ids_and_a_refresh_changes_nothing(tmp_path):
    dumps = []
    for name in ("a.db", "b.db"):
        conn = _make_structure_db(tmp_path / name)
        policy.remap_structure(conn)
        dumps.append(list(conn.iterdump()))
        policy.remap_structure(conn)
        dumps.append(list(conn.iterdump()))
        conn.close()
    assert dumps[0] == dumps[1] == dumps[2] == dumps[3]


def test_a_refresh_numbers_a_new_row_after_the_ones_already_moved(tmp_path):
    """A migration may add a structure row to the committed fixture: the ids it holds must not move."""
    conn = _make_structure_db(tmp_path / "s.db")
    policy.remap_structure(conn)
    before = _all(conn, "SELECT id, cm_id FROM bunks ORDER BY rowid")
    conn.execute("INSERT INTO bunks VALUES ('srcbunk00000009', 1500, 32, 2026)")
    policy.remap_structure(conn)
    after = _all(conn, "SELECT id, cm_id FROM bunks ORDER BY rowid")
    assert after == [*before, ("synthbunk000004", BUNK + 3)]
    conn.close()


def test_a_refresh_after_a_row_went_away_closes_the_gap(tmp_path):
    """The leak check refuses a gap, so the later ids of that kind move down, in every table alike."""
    conn = _make_structure_db(tmp_path / "s.db")
    policy.remap_structure(conn)
    conn.execute("DELETE FROM bunks WHERE cm_id = ?", (BUNK + 1,))
    policy.remap_structure(conn)
    assert _all(conn, "SELECT id, cm_id FROM bunks") == [("synthbunk000001", BUNK + 1)]
    assert scan_leaks.policy_violations(_drop_attendee_extras(conn)) == []
    conn.close()


def test_every_table_with_a_structure_id_has_its_record_ids_moved_too():
    kinds = set(policy.STRUCTURE_BANDS)
    assert {t for t, cols in policy.TABLE_POLICY.items() if kinds & set(cols.values())} == set(policy.STRUCTURE_TABLES)
    assert all(len(code) == 4 for code in policy.STRUCTURE_RECORD_CODES.values())
    assert len(set(policy.STRUCTURE_RECORD_CODES.values())) == len(policy.STRUCTURE_RECORD_CODES)


def test_the_bands_of_all_kinds_are_apart():
    spans = [(low, low + policy.ID_BAND_SIZE) for low in policy.ID_BANDS.values()]
    spans += [(low, low + policy.STRUCTURE_BAND_SIZE) for low in policy.STRUCTURE_BANDS.values()]
    spans.sort()
    assert all(end <= start for (_, end), (start, _) in itertools.pairwise(spans))


def test_only_the_shared_code_lists_are_kept_as_they_are():
    """A kept ``*_id`` column must be one of CampMinder's own code lists (grade, gender, status, ...), the
    same for every camp. Any other one is an id of this camp's data and needs a band."""
    kept = {
        c for cols in policy.TABLE_POLICY.values() for c, d in cols.items() if d == policy.KEEP and c.endswith("_id")
    }
    assert kept == policy.CODE_LIST_COLUMNS


# ---------------------------------------------------------------------------
# The leak check
# ---------------------------------------------------------------------------


@pytest.fixture
def clean_conn(tmp_path):
    conn = _make_structure_db(tmp_path / "clean.db")
    policy.remap_structure(conn)
    yield conn
    conn.close()


def test_the_leak_check_passes_made_up_structure_ids(clean_conn):
    assert scan_leaks.policy_violations(_drop_attendee_extras(clean_conn)) == []


def _drop_attendee_extras(conn: sqlite3.Connection) -> sqlite3.Connection:
    """``attendees.sessions`` exists only to test a multi-valued relation; no policy classifies it."""
    conn.execute("UPDATE attendees SET sessions = '[]'")
    return conn


@pytest.mark.parametrize(
    ("statement", "table", "kind"),
    [
        ("UPDATE bunks SET cm_id = 1702 WHERE rowid = 1", "bunks", "bunk_id"),
        ("UPDATE bunks SET area_id = 1702", "bunks", "area_id"),
        ("UPDATE bunk_plans SET cm_id = 1702", "bunk_plans", "bunk_plan_id"),
        ("UPDATE camp_sessions SET parent_id = 1702 WHERE rowid = 1", "camp_sessions", "session_id"),
        ("UPDATE config SET config_key = '1702' WHERE id = 'c2'", "config", "session_id"),
        ("""UPDATE config SET value = '{"notes": [{"bunk_cm_id": 1702}]}' WHERE id = 'c4'""", "config", "bunk_id"),
        ("""UPDATE config SET value = '{"bunk_cm_ids": [1702]}' WHERE id = 'c4'""", "config", "bunk_id"),
        ("""UPDATE config SET value = '{"session_ids": ["1702"]}' WHERE id = 'c4'""", "config", "session_id"),
    ],
)
def test_the_leak_check_fails_on_a_real_structure_id(clean_conn, statement, table, kind):
    _drop_attendee_extras(clean_conn).execute(statement)
    violations = scan_leaks.policy_violations(clean_conn)
    assert {(v.category, v.table) for v in violations} == {("real_structure_id", table)}, violations
    assert any(kind in v.detail for v in violations), violations
    assert not any("1702" in str(v) for v in violations), "a detail echoed the id"


def test_the_leak_check_fails_on_an_id_moved_into_the_band_by_an_offset(clean_conn):
    """``band + real id`` sits inside the band and gives the real id away: the ids must run 1, 2, 3..."""
    _drop_attendee_extras(clean_conn).execute("UPDATE bunks SET cm_id = ? WHERE rowid = 1", (BUNK + 1_702,))
    violations = scan_leaks.policy_violations(clean_conn)
    assert [v.category for v in violations] == ["real_structure_id"], violations
    assert "bunk_id" in violations[0].detail
    assert "1702" not in str(violations[0])


@pytest.mark.parametrize("record_id", ["srcbunk00000001", "synth0000000001"])
def test_the_leak_check_fails_on_a_structure_row_or_relation_with_another_record_id(clean_conn, record_id):
    conn = _drop_attendee_extras(clean_conn)
    conn.execute("UPDATE bunks SET id = ? WHERE rowid = 1", (record_id,))
    conn.execute("UPDATE bunk_plans SET bunk = ? WHERE rowid = 1", (record_id,))
    violations = scan_leaks.policy_violations(conn)
    assert {(v.category, v.table) for v in violations} == {
        ("real_record_id", "bunks"),
        ("real_record_id", "bunk_plans"),
    }


def test_the_leak_check_fails_on_a_structure_row_with_its_source_time(clean_conn):
    _drop_attendee_extras(clean_conn).execute("UPDATE camp_sessions SET created = '2024-03-05 17:42:11.318Z'")
    violations = scan_leaks.policy_violations(clean_conn)
    assert [(v.category, v.table) for v in violations] == [("real_record_time", "camp_sessions")], violations


# ---------------------------------------------------------------------------
# The committed fixture
# ---------------------------------------------------------------------------


def test_the_committed_fixture_is_what_the_remap_gives(tmp_path):
    """The next refresh or rebuild leaves every structure id where it is."""
    db = tmp_path / "data.db"
    with gzip.open(ARTIFACT, "rb") as fin, open(db, "wb") as fout:
        shutil.copyfileobj(fin, fout)
    conn = sqlite3.connect(db)
    tables = [*policy.STRUCTURE_TABLES, "config", "persons", "attendees", "bunk_assignments"]
    before = {t: _all(conn, f"SELECT * FROM [{t}] ORDER BY rowid") for t in tables}
    policy.remap_structure(conn)
    changed = [t for t in tables if _all(conn, f"SELECT * FROM [{t}] ORDER BY rowid") != before[t]]
    conn.close()
    assert changed == []
