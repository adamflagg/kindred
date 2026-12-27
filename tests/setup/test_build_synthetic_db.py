"""Tests for scripts/setup/synthetic/build_synthetic_db.py.

The builder is LOCAL ONLY (it reads the real DB), so most of these tests cover the
pure, importable helpers only — chiefly that the camp scrub/gate tokens are derived
from the gitignored branding config and that a missing/empty config fails LOUDLY
rather than silently scrubbing nothing (issue #1623, leak-gate hardening).

The lodging-table tests (issue #2792) cover discovery-by-prefix and the
DROP_LIST_TABLES exclusion as pure-helper tests; ``test_build_empties_all_lodging_tables_by_prefix``
additionally drives the real ``build()`` pipeline end to end against a small,
self-contained fixture DB written to ``tmp_path`` — never the real dev DB and never
the committed artifact — because the defect it guards against is in the pipeline's
orchestration (does the emptying step actually run, in the right place, for every
``lodging_*`` table), not in a single pure helper.

A fictional camp name ("Camp Wildwood" / "Wildwood") stands in for the real brand.
"""

import gzip
import importlib
import json
import sqlite3
from pathlib import Path
from typing import Any

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
PRIVATE_BRANDING = REPO_ROOT / "config" / "branding.local.json"


@pytest.fixture
def build_mod():
    return importlib.import_module("scripts.setup.synthetic.build_synthetic_db")


@pytest.fixture
def scan_leaks_mod():
    return importlib.import_module("scripts.setup.synthetic.scan_leaks")


def _write_branding(path: Path, data: dict[str, str]) -> Path:
    path.write_text(json.dumps(data))
    return path


def test_camp_scrub_config_derives_from_branding(build_mod, tmp_path):
    branding = _write_branding(
        tmp_path / "branding.local.json",
        {"camp_name": "Camp Wildwood", "camp_name_short": "Wildwood"},
    )
    replacements, gate_tokens = build_mod._camp_scrub_config(branding)
    # longest-first so "Camp Wildwood" scrubs before its substring "Wildwood"
    assert replacements[0][0] == "Camp Wildwood"
    assert dict(replacements) == {"Camp Wildwood": "Camp Kindred", "Wildwood": "Kindred"}
    assert set(gate_tokens) == {"Camp Wildwood", "Wildwood"}


def test_builder_module_does_not_hardcode_the_brand(build_mod):
    """The real brand is never hardcoded into the (public) builder module.

    The brand is read from the private branding config at runtime, so this test
    names no brand itself (CI's private-names guard scans tracked files for it).
    It skips where that config is absent: CI, forks, a fresh clone.
    """
    if not PRIVATE_BRANDING.is_file():
        pytest.skip("private branding config absent")
    branding = json.loads(PRIVATE_BRANDING.read_text())
    brands = [b for b in (branding.get("camp_name"), branding.get("camp_name_short")) if b]
    if not brands:
        pytest.skip("private branding config names no camp")
    source = Path(build_mod.__file__).read_text()
    # any() over a generator, so a failure reports True/False and never the brand.
    assert not any(b in source for b in brands), "the builder module hardcodes the camp name"


def test_camp_scrub_config_missing_branding_fails_loud(build_mod, tmp_path):
    with pytest.raises(FileNotFoundError):
        build_mod._camp_scrub_config(tmp_path / "does_not_exist.json")


def test_camp_scrub_config_empty_tokens_fails_loud(build_mod, tmp_path):
    branding = _write_branding(tmp_path / "branding.local.json", {"unrelated": "value"})
    with pytest.raises(ValueError):
        build_mod._camp_scrub_config(branding)


# ---------------------------------------------------------------------------
# lodging_* table handling (issue #2792)
# ---------------------------------------------------------------------------

# A table name that exists nowhere in the codebase's lodging_* list — stands in for
# a future lodging table added after this fix, which discovery-by-prefix must still
# catch without anyone updating a hardcoded list.
_INVENTED_LODGING_TABLE = "lodging_totally_new_for_test"


def test_lodging_tables_discovered_by_prefix(build_mod, tmp_path):
    """``_lodging_tables`` finds every lodging_* table by name prefix alone,
    including one that no code anywhere lists (a stand-in for a future table),
    and never a non-lodging table."""
    db = tmp_path / "scratch.db"
    conn = sqlite3.connect(db)
    conn.execute("CREATE TABLE lodging_units (id TEXT PRIMARY KEY, name TEXT)")
    conn.execute("CREATE TABLE lodging_write_ins (id TEXT PRIMARY KEY, note TEXT)")
    conn.execute(f"CREATE TABLE {_INVENTED_LODGING_TABLE} (id TEXT PRIMARY KEY, value TEXT)")
    conn.execute("CREATE TABLE persons (id TEXT PRIMARY KEY, first_name TEXT)")
    conn.execute("CREATE TABLE config (id TEXT PRIMARY KEY, key TEXT)")
    conn.commit()

    found = set(build_mod._lodging_tables(conn))
    conn.close()

    assert found == {"lodging_units", "lodging_write_ins", _INVENTED_LODGING_TABLE}


def test_drop_list_tables_excludes_lodging(scan_leaks_mod):
    """The lodging_* tables must stay OFF scan_leaks.DROP_LIST_TABLES — the builder
    empties them directly, and listing them here would gate the leak scan on zero
    rows even once #2773 starts fabricating fictional lodging rows on purpose."""
    lodging_in_drop_list = [t for t in scan_leaks_mod.DROP_LIST_TABLES if t.startswith("lodging_")]
    assert lodging_in_drop_list == []


def _make_lodging_fixture_db(path: Path) -> None:
    """A tiny, self-contained 'real DB' stand-in with just enough schema for
    build() to run end to end: one session, >=1000 persons/households/attendees
    (the builder refuses anything smaller), and several lodging_* tables with
    rows — including one this test invented that no code list mentions."""
    conn = sqlite3.connect(path)
    cur = conn.cursor()

    cur.execute(
        "CREATE TABLE camp_sessions (id TEXT PRIMARY KEY, cm_id INTEGER, year INTEGER, session_type TEXT, name TEXT)"
    )
    cur.execute(
        "CREATE TABLE persons (id TEXT PRIMARY KEY, cm_id INTEGER, first_name TEXT, "
        "last_name TEXT, gender TEXT, grade INTEGER, household_id INTEGER)"
    )
    cur.execute("CREATE TABLE households (id TEXT PRIMARY KEY, cm_id INTEGER, greeting TEXT)")
    cur.execute(
        "CREATE TABLE attendees (id TEXT PRIMARY KEY, session TEXT, person TEXT, person_id INTEGER, status_id INTEGER)"
    )

    cur.execute("INSERT INTO camp_sessions VALUES ('1000001', 1, 2025, 'main', 'Session Alpha')")
    for i in range(1000):
        pid, hid = f"p{i}", f"h{i}"
        cur.execute(
            "INSERT INTO persons VALUES (?, ?, 'Emma', 'Johnson', 'F', 3, ?)",
            (pid, i, i),
        )
        cur.execute("INSERT INTO households VALUES (?, ?, 'The Johnson Family')", (hid, i))
        cur.execute("INSERT INTO attendees VALUES (?, '1000001', ?, ?, 2)", (f"a{i}", pid, i))

    # lodging_* tables with rows: two the codebase already knows about, plus one
    # invented only for this test.
    cur.execute("CREATE TABLE lodging_units (id TEXT PRIMARY KEY, name TEXT)")
    cur.execute("INSERT INTO lodging_units VALUES ('u1', 'a real cabin name')")
    cur.execute("CREATE TABLE lodging_write_ins (id TEXT PRIMARY KEY, note TEXT)")
    cur.execute("INSERT INTO lodging_write_ins VALUES ('w1', 'a real staff write-in')")
    cur.execute(f"CREATE TABLE {_INVENTED_LODGING_TABLE} (id TEXT PRIMARY KEY, value TEXT)")
    cur.execute(f"INSERT INTO {_INVENTED_LODGING_TABLE} VALUES ('x1', 'should never survive')")

    # a table the builder already handles (DROP_LIST_TABLES) — proves this fix
    # doesn't disturb the existing emptying behavior.
    cur.execute("CREATE TABLE financial_transactions (id TEXT PRIMARY KEY, amount NUMERIC)")
    cur.execute("INSERT INTO financial_transactions VALUES ('f1', 42)")

    _add_relation_schema(conn)
    conn.commit()
    conn.close()


def _add_relation_schema(conn: sqlite3.Connection) -> None:
    """PocketBase's ``_collections`` rows that declare the people tables' relations: the builder
    reads them to move a relation along with the record id it points at."""
    conn.execute(
        "CREATE TABLE IF NOT EXISTS _collections "
        "(id TEXT PRIMARY KEY, name TEXT, type TEXT, options JSON DEFAULT '{}', fields JSON DEFAULT '[]')"
    )
    person = {"name": "person", "type": "relation", "collectionId": "r_persons", "maxSelect": 1}
    conn.executemany(
        "INSERT INTO _collections (id, name, type, fields) VALUES (?, ?, 'base', ?)",
        [
            ("r_persons", "persons", "[]"),
            ("r_households", "households", "[]"),
            ("r_attendees", "attendees", json.dumps([person])),
        ],
    )


def _read_gzipped_sqlite(gz_path: Path, dest: Path) -> sqlite3.Connection:
    with gzip.open(gz_path, "rb") as fin, open(dest, "wb") as fout:
        fout.write(fin.read())
    return sqlite3.connect(dest)


def test_build_empties_all_lodging_tables_by_prefix(build_mod, tmp_path):
    """The acceptance test for #2792: a builder run against a DB with rows in
    several lodging_* tables — including one added only for this test — produces
    an artifact with zero rows in every lodging_* table, while a table the builder
    already handles (financial_transactions, on DROP_LIST_TABLES) is still emptied
    and real data still flows through the rest of the pipeline (some persons
    survive pruning)."""
    real_db = tmp_path / "fake_real_data.db"
    _make_lodging_fixture_db(real_db)

    branding = _write_branding(
        tmp_path / "branding.local.json",
        {"camp_name": "Camp Wildwood", "camp_name_short": "Wildwood"},
    )
    out = tmp_path / "out" / "data.db.gz"

    rc = build_mod.build(real_db, out, branding)
    assert rc == 0, "build() should succeed against a well-formed fixture DB"

    scratch = tmp_path / "artifact.db"
    conn = _read_gzipped_sqlite(out, scratch)
    try:
        lodging_tables = build_mod._lodging_tables(conn)
        assert lodging_tables, "fixture must actually contain lodging_* tables for this test to mean anything"
        assert _INVENTED_LODGING_TABLE in lodging_tables

        for table in lodging_tables:
            (n,) = conn.execute(f"SELECT count(*) FROM [{table}]").fetchone()
            assert n == 0, f"{table} should be emptied by the builder but has {n} row(s)"

        # already-handled table: still emptied, unaffected by this change
        (n_financial,) = conn.execute("SELECT count(*) FROM financial_transactions").fetchone()
        assert n_financial == 0

        # sanity: the pipeline still does real work, not just a wholesale wipe
        (n_persons,) = conn.execute("SELECT count(*) FROM persons").fetchone()
        assert n_persons > 0
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# session_lineages handling: private camp data, emptied directly (not by prefix)
# ---------------------------------------------------------------------------


def test_build_empties_session_lineages(build_mod, tmp_path):
    """The private lineage rows (real session ids and keys) never reach the
    artifact: a builder run against a DB holding some produces zero rows."""
    real_db = tmp_path / "fake_real_data.db"
    _make_lodging_fixture_db(real_db)
    conn = sqlite3.connect(real_db)
    conn.execute(
        "CREATE TABLE session_lineages (id TEXT PRIMARY KEY, year INTEGER, session_cm_id INTEGER, lineage_key TEXT)"
    )
    conn.execute("INSERT INTO session_lineages VALUES ('l1', 2026, 9100001, 'WEEKEND:1')")
    conn.commit()
    conn.close()

    branding = _write_branding(
        tmp_path / "branding.local.json",
        {"camp_name": "Camp Wildwood", "camp_name_short": "Wildwood"},
    )
    out = tmp_path / "out" / "data.db.gz"
    assert build_mod.build(real_db, out, branding) == 0

    conn = _read_gzipped_sqlite(out, tmp_path / "artifact.db")
    try:
        (n,) = conn.execute("SELECT count(*) FROM session_lineages").fetchone()
        assert n == 0, f"session_lineages should be emptied by the builder but has {n} row(s)"
    finally:
        conn.close()


def test_drop_list_tables_excludes_session_lineages(scan_leaks_mod):
    """Like lodging_*: emptied by the builder directly and checked by its own scan
    category, so it stays off DROP_LIST_TABLES."""
    assert "session_lineages" not in scan_leaks_mod.DROP_LIST_TABLES


# ---------------------------------------------------------------------------
# aid_* table handling (campership SP2)
# ---------------------------------------------------------------------------

_INVENTED_AID_TABLE = "aid_totally_new_for_test"


def test_aid_tables_discovered_by_prefix(build_mod, tmp_path):
    """``_aid_tables`` finds every aid_* table by prefix alone, including one no
    code lists, and never a table that merely contains 'aid'."""
    db = tmp_path / "scratch.db"
    conn = sqlite3.connect(db)
    conn.execute("CREATE TABLE aid_change_log (id TEXT PRIMARY KEY, entity TEXT)")
    conn.execute(f"CREATE TABLE {_INVENTED_AID_TABLE} (id TEXT PRIMARY KEY, value TEXT)")
    conn.execute("CREATE TABLE financial_aid_applications (id TEXT PRIMARY KEY, year INTEGER)")
    conn.execute("CREATE TABLE aidx_unrelated (id TEXT PRIMARY KEY)")
    conn.execute("CREATE TABLE persons (id TEXT PRIMARY KEY, first_name TEXT)")
    conn.commit()
    found = set(build_mod._aid_tables(conn))
    conn.close()
    assert found == {"aid_change_log", _INVENTED_AID_TABLE}


def test_build_empties_aid_tables(build_mod):
    """The emptying step is wired into build(): a regression that drops the call
    is caught here, not by the build-time scan aborting on someone's laptop."""
    source = Path(build_mod.__file__).read_text()
    assert "_empty_tables(conn, _aid_tables(conn))" in source


def test_subject_notes_are_emptied_from_the_synthetic_seed(scan_leaks_mod):
    """Board notes are staff free text about real campers and families. The
    builder empties every DROP_LIST_TABLES table and the leak gate fails if a
    row survives, so the table belongs on that list (board notes, 1500000189)."""
    assert "subject_notes" in scan_leaks_mod.DROP_LIST_TABLES


# ---------------------------------------------------------------------------
# _collections auth options: OAuth2 client secrets and token signing secrets
# ---------------------------------------------------------------------------

# Invented values only. Neither is a real credential.
_INVENTED_CLIENT_SECRET = "INVENTED-CLIENT-SECRET-not-a-real-one-0002"
_INVENTED_SOURCE_SECRET = "invented-source-token-secret-bbbbbbbbbbbbbbbbbbbbbbbbbbbb"
_TOKEN_KEYS = ("authToken", "passwordResetToken", "emailChangeToken", "verificationToken", "fileToken")


def _source_auth_options(name: str, *, with_oauth: bool) -> dict[str, object]:
    opts: dict[str, object] = {
        k: {"duration": 3600, "secret": f"{_INVENTED_SOURCE_SECRET}-{name}-{k}"} for k in _TOKEN_KEYS
    }
    providers = (
        [
            {
                "name": "oidc",
                "clientId": "invented-client-id",
                "clientSecret": _INVENTED_CLIENT_SECRET,
                "authURL": "https://idp.example.com/authorize",
            }
        ]
        if with_oauth
        else []
    )
    opts["oauth2"] = {"enabled": with_oauth, "providers": providers, "mappedFields": {"name": "name"}}
    opts["passwordAuth"] = {"enabled": True, "identityFields": ["email"]}
    return opts


def _add_collections_table(conn: sqlite3.Connection) -> None:
    """A PB-like ``_collections`` table: users (OIDC configured), _superusers, and a
    base collection whose options must pass through untouched."""
    conn.execute(
        "CREATE TABLE IF NOT EXISTS _collections "
        "(id TEXT PRIMARY KEY, name TEXT, type TEXT, options JSON DEFAULT '{}', fields JSON DEFAULT '[]')"
    )
    conn.executemany(
        "INSERT INTO _collections (id, name, type, options) VALUES (?, ?, ?, ?)",
        [
            ("c_users", "users", "auth", json.dumps(_source_auth_options("users", with_oauth=True))),
            ("c_super", "_superusers", "auth", json.dumps(_source_auth_options("_superusers", with_oauth=False))),
            ("c_persons", "persons", "base", json.dumps({"note": "base options stay as they are"})),
        ],
    )


def _auth_options_by_name(conn: sqlite3.Connection) -> dict[str, dict[str, Any]]:
    return {n: json.loads(o) for n, o in conn.execute("SELECT name, options FROM _collections WHERE type='auth'")}


def test_scrub_auth_collection_options_clears_oauth_and_rotates_secrets(build_mod, tmp_path):
    conn = sqlite3.connect(tmp_path / "scratch.db")
    _add_collections_table(conn)
    before = _auth_options_by_name(conn)

    build_mod._scrub_auth_collection_options(conn)

    after = _auth_options_by_name(conn)
    seen: set[str] = set()
    for name, opts in after.items():
        assert opts["oauth2"]["providers"] == [], f"{name}: oauth2 providers must be cleared"
        assert opts["oauth2"]["enabled"] is False, f"{name}: oauth2 must be disabled"
        for key in _TOKEN_KEYS:
            new = opts[key]["secret"]
            assert new != before[name][key]["secret"], f"{name}.{key}: secret was not rotated"
            # PocketBase rejects a token secret shorter than 30 characters.
            assert isinstance(new, str), f"{name}.{key}: rotated secret must be a string"
            assert len(new) >= 30, f"{name}.{key}: rotated secret too short"
            seen.add(new)
            assert opts[key]["duration"] == before[name][key]["duration"], "token duration must be kept"
        assert opts["passwordAuth"] == before[name]["passwordAuth"], "unrelated options must be kept"
    assert len(seen) == 2 * len(_TOKEN_KEYS), "every rotated secret must be distinct"

    (base_opts,) = conn.execute("SELECT options FROM _collections WHERE name='persons'").fetchone()
    assert json.loads(base_opts) == {"note": "base options stay as they are"}
    conn.close()


def test_system_table_violations_flag_surviving_client_secret(build_mod, tmp_path):
    db = tmp_path / "scratch.db"
    conn = sqlite3.connect(db)
    _add_collections_table(conn)
    conn.commit()
    conn.close()

    problems = build_mod._system_table_violations(db, ["Camp Wildwood"])
    assert any("client" in p.lower() and "secret" in p.lower() for p in problems), problems
    assert not any(_INVENTED_CLIENT_SECRET in p for p in problems), "a problem echoed the secret"


def test_system_table_violations_flag_token_secret_copied_from_source(build_mod, scan_leaks_mod, tmp_path):
    source = tmp_path / "source.db"
    conn = sqlite3.connect(source)
    _add_collections_table(conn)
    conn.commit()
    conn.close()
    artifact = tmp_path / "artifact.db"
    conn = sqlite3.connect(artifact)
    _add_collections_table(conn)
    # Clear only the OAuth provider: the token secrets are still the source's.
    for cid, opts in conn.execute("SELECT id, options FROM _collections WHERE type='auth'").fetchall():
        o = json.loads(opts)
        o["oauth2"] = {"enabled": False, "providers": []}
        conn.execute("UPDATE _collections SET options=? WHERE id=?", (json.dumps(o), cid))
    conn.commit()
    conn.close()

    source_secrets = scan_leaks_mod.read_auth_token_secrets(str(source))
    problems = build_mod._system_table_violations(artifact, ["Camp Wildwood"], source_secrets)
    assert len([p for p in problems if "token secret" in p.lower()]) == 2 * len(_TOKEN_KEYS), problems
    assert not any(_INVENTED_SOURCE_SECRET in p for p in problems), "a problem echoed the secret"


def test_build_strips_oauth_client_secret_and_rotates_token_secrets(build_mod, scan_leaks_mod, tmp_path):
    """End to end: a source DB with OIDC configured on users yields an artifact with
    no OAuth provider, no client secret, and no token secret shared with the source,
    and the artifact-only leak scan (what pre-commit and CD run) passes on it."""
    real_db = tmp_path / "fake_real_data.db"
    _make_lodging_fixture_db(real_db)
    conn = sqlite3.connect(real_db)
    _add_collections_table(conn)
    conn.commit()
    conn.close()
    source_secrets = scan_leaks_mod.read_auth_token_secrets(str(real_db))
    assert len(source_secrets) == 2 * len(_TOKEN_KEYS)

    branding = _write_branding(tmp_path / "branding.local.json", {"camp_name": "Camp Wildwood"})
    out = tmp_path / "out" / "data.db.gz"
    assert build_mod.build(real_db, out, branding) == 0

    raw = gzip.decompress(out.read_bytes())
    assert _INVENTED_CLIENT_SECRET.encode() not in raw, "client secret survived in the artifact bytes"
    assert _INVENTED_SOURCE_SECRET.encode() not in raw, "a source token secret survived in the artifact bytes"

    artifact = tmp_path / "artifact.db"
    conn = _read_gzipped_sqlite(out, artifact)
    try:
        for name, opts in _auth_options_by_name(conn).items():
            assert opts["oauth2"]["providers"] == [], name
            for key in _TOKEN_KEYS:
                assert opts[key]["secret"] not in source_secrets, f"{name}.{key} kept the source secret"
    finally:
        conn.close()
    assert scan_leaks_mod.scan(str(artifact), denylist=None) == []


def test_scrub_rotates_a_token_secret_under_a_key_it_does_not_know(build_mod, tmp_path):
    """A token kind added by a later PocketBase release is still a signing secret.
    The scrub finds token configs by shape (a top-level object holding ``secret``),
    not by a fixed key list, so the new kind is rotated too."""
    conn = sqlite3.connect(tmp_path / "scratch.db")
    _add_collections_table(conn)
    (opts,) = conn.execute("SELECT options FROM _collections WHERE id='c_users'").fetchone()
    o = json.loads(opts)
    o["inventedFutureToken"] = {"duration": 600, "secret": f"{_INVENTED_SOURCE_SECRET}-future"}
    conn.execute("UPDATE _collections SET options=? WHERE id='c_users'", (json.dumps(o),))

    build_mod._scrub_auth_collection_options(conn)

    after = _auth_options_by_name(conn)["users"]["inventedFutureToken"]
    assert _INVENTED_SOURCE_SECRET not in after["secret"]
    assert len(after["secret"]) >= 30
    assert after["duration"] == 600
    conn.close()


def test_scrub_is_deterministic_across_builds(build_mod, tmp_path):
    """Rotated secrets derive from the fixed seed, which is safe because the fixture
    publishes them either way. (The people ids and the school/city salt, by contrast,
    are drawn per build on purpose: see column_policy and anonymizer.)"""
    results = []
    for i in range(2):
        conn = sqlite3.connect(tmp_path / f"scratch{i}.db")
        _add_collections_table(conn)
        build_mod._scrub_auth_collection_options(conn)
        results.append(_auth_options_by_name(conn))
        conn.close()
    assert results[0] == results[1]


# ---------------------------------------------------------------------------
# CampMinder people ids and the column policy (allowlist)
# ---------------------------------------------------------------------------


def _source_people_ids(db: Path) -> set[int]:
    conn = sqlite3.connect(db)
    ids = {int(v) for (v,) in conn.execute("SELECT cm_id FROM persons UNION SELECT household_id FROM persons") if v}
    ids |= {int(v) for (v,) in conn.execute("SELECT cm_id FROM households") if v}
    conn.close()
    return ids


def _add_unlisted_tables(db: Path) -> None:
    """A sync log and an audit log, each naming a person in free text: neither table is on the
    builder's policy, so neither may reach the artifact."""
    conn = sqlite3.connect(db)
    conn.execute("CREATE TABLE sync_runs (id TEXT PRIMARY KEY, error TEXT)")
    conn.execute("INSERT INTO sync_runs VALUES ('r1', 'household of Emma Johnson at 12 Oak Lane failed')")
    conn.execute("CREATE TABLE admin_audit_log (id TEXT PRIMARY KEY, actor_name TEXT, ip TEXT)")
    conn.execute("INSERT INTO admin_audit_log VALUES ('l1', 'Riley Sam', '198.51.100.23')")
    conn.commit()
    conn.close()


def test_build_gives_people_fictional_ids_that_still_join(build_mod, tmp_path):
    """No person or household id in the artifact equals one in the source DB, and every attendee
    still names its person's id and every person its household's id."""
    real_db = tmp_path / "fake_real_data.db"
    _make_lodging_fixture_db(real_db)
    source_ids = _source_people_ids(real_db)
    branding = _write_branding(tmp_path / "branding.local.json", {"camp_name": "Camp Wildwood"})
    out = tmp_path / "out" / "data.db.gz"
    assert build_mod.build(real_db, out, branding) == 0

    conn = _read_gzipped_sqlite(out, tmp_path / "artifact.db")
    try:
        persons = conn.execute("SELECT id, cm_id, household_id FROM persons").fetchall()
        households = {int(cm) for (cm,) in conn.execute("SELECT cm_id FROM households")}
        attendees = conn.execute("SELECT person, person_id FROM attendees").fetchall()
    finally:
        conn.close()
    assert persons, "the pipeline must keep some persons for this test to mean anything"
    artifact_ids = {int(cm) for _, cm, _ in persons} | {int(hh) for _, _, hh in persons} | households
    artifact_ids |= {int(pid) for _, pid in attendees}
    assert not (artifact_ids - {0}) & source_ids, "an artifact id equals a source id"
    person_cm = {pb: cm for pb, cm, _ in persons}
    assert all(person_cm[pb] == pid for pb, pid in attendees)
    assert {int(hh) for _, _, hh in persons if hh} <= households


def test_build_empties_tables_its_policy_does_not_list(build_mod, tmp_path):
    real_db = tmp_path / "fake_real_data.db"
    _make_lodging_fixture_db(real_db)
    _add_unlisted_tables(real_db)
    branding = _write_branding(tmp_path / "branding.local.json", {"camp_name": "Camp Wildwood"})
    out = tmp_path / "out" / "data.db.gz"
    assert build_mod.build(real_db, out, branding) == 0
    conn = _read_gzipped_sqlite(out, tmp_path / "artifact.db")
    try:
        for table in ("sync_runs", "admin_audit_log"):
            (n,) = conn.execute(f"SELECT count(*) FROM [{table}]").fetchone()
            assert n == 0, f"{table} is on no policy list but kept {n} row(s)"
    finally:
        conn.close()


def test_build_refuses_a_column_nobody_classified(build_mod, tmp_path, capsys):
    """A column the policy does not classify is never passed through: the build names it and stops
    until someone classifies it in column_policy.TABLE_POLICY."""
    real_db = tmp_path / "fake_real_data.db"
    _make_lodging_fixture_db(real_db)
    conn = sqlite3.connect(real_db)
    conn.execute("ALTER TABLE persons ADD COLUMN invented_new_column TEXT NOT NULL DEFAULT ''")
    conn.execute("UPDATE persons SET invented_new_column = 'Hillcrest High'")
    conn.commit()
    conn.close()
    branding = _write_branding(tmp_path / "branding.local.json", {"camp_name": "Camp Wildwood"})
    out = tmp_path / "out" / "data.db.gz"
    assert build_mod.build(real_db, out, branding) == 1
    assert not out.exists()
    assert "persons.invented_new_column" in capsys.readouterr().err


def test_build_fails_when_a_source_people_id_reaches_the_artifact(build_mod, monkeypatch, tmp_path, capsys):
    """The leak gate compares the artifact's people ids with the source DB's: with the remap
    disabled, the build refuses to write anything."""
    policy = importlib.import_module("scripts.setup.synthetic.column_policy")
    monkeypatch.setattr(policy, "remap_people_ids", lambda conn, rng: 0)
    real_db = tmp_path / "fake_real_data.db"
    _make_lodging_fixture_db(real_db)
    branding = _write_branding(tmp_path / "branding.local.json", {"camp_name": "Camp Wildwood"})
    out = tmp_path / "out" / "data.db.gz"
    assert build_mod.build(real_db, out, branding) == 1
    assert not out.exists()
    assert "source_id_overlap" in capsys.readouterr().err


def test_build_removes_its_scratch_copy_when_the_gate_fails(build_mod, monkeypatch, tmp_path):
    """The scratch copy of the source DB is deleted on every exit, not only on success."""
    policy = importlib.import_module("scripts.setup.synthetic.column_policy")
    monkeypatch.setattr(policy, "remap_people_ids", lambda conn, rng: 0)
    work = tmp_path / "work"
    monkeypatch.setattr(build_mod.tempfile, "mkdtemp", lambda prefix="": work.mkdir() or str(work))
    real_db = tmp_path / "fake_real_data.db"
    _make_lodging_fixture_db(real_db)
    branding = _write_branding(tmp_path / "branding.local.json", {"camp_name": "Camp Wildwood"})
    assert build_mod.build(real_db, tmp_path / "out" / "data.db.gz", branding) == 1
    assert not work.exists()


def test_build_writes_no_statistics_free_pages_or_row_number_gaps(build_mod, tmp_path):
    """Pruning rows leaves what SQLite keeps beside the cells: planner statistics, freed pages and
    each row's number. The artifact holds none of it."""
    real_db = tmp_path / "fake_real_data.db"
    _make_lodging_fixture_db(real_db)
    conn = sqlite3.connect(real_db)
    conn.execute("ANALYZE")
    conn.close()
    branding = _write_branding(tmp_path / "branding.local.json", {"camp_name": "Camp Wildwood"})
    out = tmp_path / "out" / "data.db.gz"

    assert build_mod.build(real_db, out, branding) == 0

    conn = _read_gzipped_sqlite(out, tmp_path / "artifact.db")
    try:
        assert conn.execute("SELECT name FROM sqlite_master WHERE name LIKE 'sqlite_stat%'").fetchall() == []
        assert conn.execute("PRAGMA freelist_count").fetchone() == (0,)
        for table in ("persons", "households", "attendees"):
            numbers = [n for (n,) in conn.execute(f"SELECT rowid FROM {table} ORDER BY rowid")]
            assert numbers
            assert numbers == list(range(1, len(numbers) + 1)), table
    finally:
        conn.close()


def test_compact_keeps_every_row_and_its_order(build_mod, tmp_path):
    db = tmp_path / "data.db"
    conn = sqlite3.connect(db)
    conn.execute("CREATE TABLE bunks (id TEXT PRIMARY KEY, name TEXT)")
    conn.executemany(
        "INSERT INTO bunks (rowid, id, name) VALUES (?, ?, ?)",
        [(4, "z", "Cabin 1"), (5, "a", "Cabin 2"), (90, "m", "")],
    )
    conn.execute("CREATE TABLE keyed (id INTEGER PRIMARY KEY, name TEXT)")
    conn.execute("INSERT INTO keyed VALUES (12, 'x')")
    conn.commit()
    conn.close()

    build_mod.compact(db)

    conn = sqlite3.connect(db)
    try:
        assert conn.execute("SELECT rowid, id, name FROM bunks ORDER BY rowid").fetchall() == [
            (1, "z", "Cabin 1"),
            (2, "a", "Cabin 2"),
            (3, "m", ""),
        ]
        assert conn.execute("SELECT id FROM bunks WHERE id = 'm'").fetchall() == [("m",)]
        assert conn.execute("SELECT * FROM keyed").fetchall() == [(12, "x")]
        assert conn.execute("PRAGMA integrity_check").fetchone() == ("ok",)
        assert conn.execute("PRAGMA journal_mode").fetchone() == ("wal",)
    finally:
        conn.close()
