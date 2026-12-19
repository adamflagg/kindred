"""Tests for scripts/setup/synthetic/anonymizer.py — deterministic fake-data engine.

Invariants (issue #1623 design §2):
- Same key (the fixture's fictional CampMinder id) -> same fake identity, everywhere, every run.
- Fake emails are always @example.com; fake phones always in the 555-0XXX band
  (so the leak scanner's shape checks pass).
- School/city/congregation map each real value to one fake value within a build, so rows and
  tables that share a real value still agree. The map mixes in a per-build secret salt, so the
  fake value is not a public function of the real one: two builds map the same value differently.
- JSON blobs (raw_data, parent_names, tags) are emptied, never find-replaced.
- The anonymized output passes scan_leaks against a denylist of the original values.

Pure mockable unit tests — tiny temp SQLite, no real DB, no server.
"""

import importlib
import re
import sqlite3
from pathlib import Path

import pytest


@pytest.fixture
def anon():
    return importlib.import_module("scripts.setup.synthetic.anonymizer")


@pytest.fixture
def scan():
    return importlib.import_module("scripts.setup.synthetic.scan_leaks")


# Distinctive fictional values used as planted "real" PII (NOT real people).
REAL_FIRST = "Zephyrina"
REAL_LAST = "Quackenbush"
REAL_EMAIL = "zephyrina.quackenbush@gmail.com"
REAL_SCHOOL = "Bumblewick Preparatory Academy"
REAL_CITY = "Snorklevania"


def _make_persons_db(path: Path) -> None:
    conn = sqlite3.connect(path)
    conn.execute(
        """
        CREATE TABLE persons (
            id TEXT PRIMARY KEY, cm_id NUMERIC, household_id NUMERIC,
            first_name TEXT, last_name TEXT, preferred_name TEXT,
            primary_email TEXT, secondary_email TEXT,
            school TEXT, normalized_school TEXT,
            address_city TEXT, normalized_city TEXT, address_state TEXT,
            normalized_congregation TEXT, birthdate TEXT,
            age NUMERIC, grade NUMERIC, gender TEXT,
            parent_names JSON, raw_data JSON, tags JSON
        )
        """
    )
    conn.execute(
        "INSERT INTO persons VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (
            "rec1",
            1001,
            5001,
            REAL_FIRST,
            REAL_LAST,
            REAL_FIRST,
            REAL_EMAIL,
            "",
            REAL_SCHOOL,
            REAL_SCHOOL,
            REAL_CITY,
            REAL_CITY,
            "CA",
            "Temple Beth Snorkle",
            "2012-04-15",
            13,
            7,
            "F",
            f'[{{"first": "Parenta", "last": "{REAL_LAST}", "relationship": "parent", "is_primary": true}}]',
            '{"ssn": "secret", "notes": "do not leak"}',
            '["returner", "vip"]',
        ),
    )
    conn.commit()
    conn.close()


def test_fake_identity_is_deterministic(anon):
    assert anon.fake_identity(1001) == anon.fake_identity(1001)
    assert anon.fake_identity("1001") == anon.fake_identity("1001")


def test_fake_identity_varies_across_keys(anon):
    names = {anon.fake_identity(k) for k in range(200)}
    assert len(names) > 50, "fake identities should be reasonably diverse across keys"


def test_fake_email_is_example_domain(anon):
    first, last = anon.fake_identity(1001)
    email = anon.fake_email(1001, first, last)
    assert email.endswith("@example.com")
    assert email == email.lower()


def test_fake_phone_matches_band(anon):
    for k in range(50):
        assert re.fullmatch(r"555-0\d{3}", anon.fake_phone(k)), anon.fake_phone(k)


SALT = "invented-test-salt"

_REAL_SCHOOLS = [f"Invented School {i}" for i in range(40)]


def test_fake_school_city_congregation_agree_within_one_salt(anon):
    for fake in (anon.fake_school_for, anon.fake_city_for, anon.fake_congregation_for):
        assert fake(REAL_SCHOOL, SALT) == fake(REAL_SCHOOL, SALT)
        # Case and spacing do not split one real value into two fake ones.
        assert fake(REAL_SCHOOL.upper(), SALT) == fake(REAL_SCHOOL, SALT)
    assert REAL_SCHOOL not in anon.fake_school_for(REAL_SCHOOL, SALT)


def test_two_salts_map_the_same_real_value_differently(anon):
    """With the salt secret, nobody holding the repository can recompute which fake value a known
    real school, city or congregation became."""
    for fake in (anon.fake_school_for, anon.fake_city_for, anon.fake_congregation_for):
        first = [fake(v, "salt-one") for v in _REAL_SCHOOLS]
        second = [fake(v, "salt-two") for v in _REAL_SCHOOLS]
        assert first != second, fake.__name__


def test_anonymize_db_draws_a_fresh_salt_when_none_is_given(anon, tmp_path):
    """The default is a secret salt drawn per call, never a fixed public one."""
    results = set()
    for i in range(6):
        db = tmp_path / f"s{i}.db"
        _make_persons_db(db)
        conn = sqlite3.connect(db)
        conn.executemany(
            "INSERT INTO persons (id, cm_id, school) VALUES (?, ?, ?)",
            [(f"extra{j}", 2000 + j, school) for j, school in enumerate(_REAL_SCHOOLS)],
        )
        conn.commit()
        conn.close()
        anon.anonymize_db(str(db))
        conn = sqlite3.connect(db)
        results.add(tuple(r for (r,) in conn.execute("SELECT school FROM persons ORDER BY id")))
        conn.close()
    assert len(results) > 1


def test_anonymize_db_rounds_age_down_to_whole_years_and_fixes_state(anon, tmp_path):
    db = tmp_path / "subset.db"
    _make_persons_db(db)
    conn = sqlite3.connect(db)
    conn.execute("UPDATE persons SET age = 11.73, address_state = 'ZQ'")
    conn.commit()
    conn.close()
    anon.anonymize_db(str(db), value_salt=SALT)
    conn = sqlite3.connect(db)
    age, state = conn.execute("SELECT age, address_state FROM persons").fetchone()
    conn.close()
    assert age == 11
    assert state == anon.FIXED_STATE


def test_anonymize_db_fixes_household_billing_state_and_country(anon, tmp_path):
    db = tmp_path / "subset.db"
    conn = sqlite3.connect(db)
    conn.execute(
        "CREATE TABLE households (id TEXT PRIMARY KEY, cm_id NUMERIC, billing_state TEXT, billing_country TEXT)"
    )
    conn.execute("INSERT INTO households VALUES ('h1', 5001, 'ZQ', 'ZQLAND')")
    conn.execute("INSERT INTO households VALUES ('h2', 5002, '', '')")
    conn.commit()
    conn.close()
    anon.anonymize_db(str(db), value_salt=SALT)
    conn = sqlite3.connect(db)
    rows = conn.execute("SELECT billing_state, billing_country FROM households ORDER BY id").fetchall()
    conn.close()
    assert rows == [(anon.FIXED_STATE, anon.FIXED_COUNTRY), ("", "")]


def test_anonymize_db_replaces_pii_and_empties_json(anon, tmp_path):
    db = tmp_path / "subset.db"
    _make_persons_db(db)
    anon.anonymize_db(str(db))

    conn = sqlite3.connect(db)
    row = dict(
        zip(
            [d[0] for d in conn.execute("SELECT * FROM persons").description],
            conn.execute("SELECT * FROM persons").fetchone(),
            strict=True,
        )
    )
    conn.close()

    # Referential keys preserved
    assert row["cm_id"] == 1001
    assert row["household_id"] == 5001
    # Solver-relevant quasi-identifiers kept
    assert row["age"] == 13
    assert row["grade"] == 7
    assert row["gender"] == "F"
    # PII replaced
    assert row["first_name"] != REAL_FIRST
    assert row["last_name"] != REAL_LAST
    assert row["primary_email"].endswith("@example.com")
    assert REAL_SCHOOL not in (row["school"] or "")
    assert REAL_CITY not in (row["address_city"] or "")
    # birthdate nulled
    assert row["birthdate"] in (None, "")
    # JSON blobs emptied (not find-replaced)
    assert row["raw_data"] in (None, "", "{}")
    assert row["tags"] in (None, "", "[]")
    # parent_names regenerated — must not contain the real surname
    assert REAL_LAST not in (row["parent_names"] or "")


def test_anonymize_db_is_deterministic(anon, tmp_path):
    db1 = tmp_path / "a.db"
    db2 = tmp_path / "b.db"
    _make_persons_db(db1)
    _make_persons_db(db2)
    anon.anonymize_db(str(db1), value_salt=SALT)
    anon.anonymize_db(str(db2), value_salt=SALT)

    def rows(p):
        conn = sqlite3.connect(p)
        out = conn.execute("SELECT * FROM persons ORDER BY cm_id").fetchall()
        conn.close()
        return out

    assert rows(db1) == rows(db2)


def test_anonymized_db_passes_leak_scan(anon, scan, tmp_path):
    db = tmp_path / "subset.db"
    _make_persons_db(db)
    anon.anonymize_db(str(db))
    denylist = [REAL_FIRST, REAL_LAST, REAL_EMAIL, REAL_SCHOOL, REAL_CITY]
    violations = scan.scan(str(db), denylist=denylist, drop_list=[])
    assert violations == [], f"anonymized DB should pass leak scan, got {violations}"
