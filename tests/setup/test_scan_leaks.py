"""Tests for scripts/setup/synthetic/scan_leaks.py — the PII leak-proof gate.

The scanner is the crux of issue #1623: it must PROVE no real value survived into
the committed synthetic artifact. These tests plant deliberate leaks into a tiny
SQLite DB and assert the scanner flags each one, and that a clean DB passes.

No real DB and no running server — pure mockable unit tests (run in CI + pre-push).
"""

import importlib
import json
import sqlite3
from pathlib import Path
from types import ModuleType

import pytest


@pytest.fixture
def scan_module():
    return importlib.import_module("scripts.setup.synthetic.scan_leaks")


def _make_db(path: Path, *, persons_rows: list[tuple[object, ...]], financial_rows: list[tuple[object, ...]]) -> None:
    """Build a minimal artifact-shaped SQLite DB."""
    conn = sqlite3.connect(path)
    cur = conn.cursor()
    cur.execute(
        "CREATE TABLE persons (id TEXT PRIMARY KEY, first_name TEXT, last_name TEXT, "
        "primary_email TEXT, household_phone TEXT)"
    )
    cur.execute("CREATE TABLE financial_transactions (id TEXT PRIMARY KEY, amount NUMERIC)")
    cur.executemany(
        "INSERT INTO persons (id, first_name, last_name, primary_email, household_phone) VALUES (?, ?, ?, ?, ?)",
        persons_rows,
    )
    cur.executemany("INSERT INTO financial_transactions (id, amount) VALUES (?, ?)", financial_rows)
    conn.commit()
    conn.close()


# A fictional but distinctive "real" value used as a planted leak. NOT a real person.
PLANTED_REAL_NAME = "Zephyrina Quackenbush"


def test_flags_planted_real_name(tmp_path, scan_module):
    db = tmp_path / "artifact.db"
    _make_db(
        db,
        persons_rows=[("p1", "Zephyrina", "Quackenbush", "z.q@example.com", "555-0101")],
        financial_rows=[],
    )
    violations = scan_module.scan(str(db), denylist=[PLANTED_REAL_NAME], drop_list=["financial_transactions"])
    cats = {v.category for v in violations}
    assert "real_value_leak" in cats, f"expected a real_value_leak violation, got {violations}"


def test_flags_non_example_email_domain(tmp_path, scan_module):
    db = tmp_path / "artifact.db"
    _make_db(
        db,
        persons_rows=[("p1", "Emma", "Johnson", "emma.johnson@gmail.com", "555-0101")],
        financial_rows=[],
    )
    violations = scan_module.scan(str(db), denylist=[], drop_list=["financial_transactions"])
    cats = {v.category for v in violations}
    assert "bad_email_domain" in cats, f"expected bad_email_domain, got {violations}"


def test_flags_bad_phone_band(tmp_path, scan_module):
    db = tmp_path / "artifact.db"
    _make_db(
        db,
        persons_rows=[("p1", "Emma", "Johnson", "emma.johnson@example.com", "415-555-9999")],
        financial_rows=[],
    )
    violations = scan_module.scan(str(db), denylist=[], drop_list=["financial_transactions"])
    cats = {v.category for v in violations}
    assert "bad_phone" in cats, f"expected bad_phone, got {violations}"


def test_flags_nonempty_drop_list_table(tmp_path, scan_module):
    db = tmp_path / "artifact.db"
    _make_db(
        db,
        persons_rows=[("p1", "Emma", "Johnson", "emma.johnson@example.com", "555-0101")],
        financial_rows=[("f1", 1234.56)],
    )
    violations = scan_module.scan(str(db), denylist=[], drop_list=["financial_transactions"])
    cats = {v.category for v in violations}
    assert "nonempty_drop_table" in cats, f"expected nonempty_drop_table, got {violations}"
    assert any(v.table == "financial_transactions" for v in violations)


def test_clean_db_has_no_violations(tmp_path, scan_module):
    db = tmp_path / "artifact.db"
    _make_db(
        db,
        persons_rows=[("p1", "Emma", "Johnson", "emma.johnson@example.com", "555-0102")],
        financial_rows=[],
    )
    violations = scan_module.scan(str(db), denylist=[PLANTED_REAL_NAME], drop_list=["financial_transactions"])
    assert violations == [], f"clean DB should pass, got {violations}"


def _make_db_with_system_tables(path: Path, *, superusers_rows: list[tuple[object, ...]], params_value: str) -> None:
    """Build an artifact-shaped DB that also carries PB ``_``-prefixed system tables."""
    conn = sqlite3.connect(path)
    cur = conn.cursor()
    cur.execute("CREATE TABLE persons (id TEXT PRIMARY KEY, first_name TEXT, last_name TEXT)")
    cur.execute("INSERT INTO persons VALUES ('p1', 'Emma', 'Johnson')")
    cur.execute("CREATE TABLE _superusers (id TEXT PRIMARY KEY, email TEXT)")
    cur.executemany("INSERT INTO _superusers (id, email) VALUES (?, ?)", superusers_rows)
    cur.execute("CREATE TABLE _params (id TEXT PRIMARY KEY, value TEXT)")
    cur.execute("INSERT INTO _params (id, value) VALUES ('p', ?)", (params_value,))
    conn.commit()
    conn.close()


def test_flags_nonempty_auth_system_table(tmp_path, scan_module):
    """A regression that leaves real superusers (emails/creds) in the artifact must
    be caught — even though _data_tables() skips _-prefixed tables."""
    db = tmp_path / "artifact.db"
    _make_db_with_system_tables(
        db,
        superusers_rows=[("s1", "admin@example.com")],
        params_value='{"meta": {"appName": "Kindred"}}',
    )
    violations = scan_module.scan(str(db), denylist=None, drop_list=[])
    cats = {v.category for v in violations}
    assert "nonempty_system_table" in cats, f"expected nonempty_system_table, got {violations}"
    assert any(v.table == "_superusers" for v in violations)


def test_flags_real_email_domain_in_params(tmp_path, scan_module):
    """_params carries the SMTP sender / app URL; a non-example.com email domain there
    is a leak the data-table scan would never see (system tables are excluded)."""
    db = tmp_path / "artifact.db"
    _make_db_with_system_tables(
        db,
        superusers_rows=[],
        params_value='{"meta": {"senderAddress": "office@realcamp.org"}}',
    )
    violations = scan_module.scan(str(db), denylist=None, drop_list=[])
    cats = {v.category for v in violations}
    assert "bad_email_domain" in cats, f"expected bad_email_domain in _params, got {violations}"
    assert any(v.table == "_params" for v in violations)


def test_flags_camp_token_in_params(tmp_path, scan_module):
    """A camp brand token surviving in _params settings is flagged when camp_tokens given."""
    db = tmp_path / "artifact.db"
    _make_db_with_system_tables(
        db,
        superusers_rows=[],
        params_value='{"meta": {"appName": "Wildwood"}}',
    )
    violations = scan_module.scan(str(db), denylist=None, drop_list=[], camp_tokens=["Wildwood"])
    cats = {v.category for v in violations}
    assert "camp_token" in cats, f"expected camp_token in _params, got {violations}"
    assert any(v.table == "_params" for v in violations)


def test_clean_system_tables_pass(tmp_path, scan_module):
    """Empty auth tables + a scrubbed _params (example.com sender, no camp token) pass."""
    db = tmp_path / "artifact.db"
    _make_db_with_system_tables(
        db,
        superusers_rows=[],
        params_value='{"meta": {"appName": "Kindred", "senderAddress": "support@example.com"}}',
    )
    violations = scan_module.scan(str(db), denylist=None, drop_list=[], camp_tokens=["Wildwood"])
    assert violations == [], f"clean system tables should pass, got {violations}"


def test_artifact_only_skips_denylist(tmp_path, scan_module):
    """--artifact-only mode (CI/pre-commit) has no real DB, so the denylist is empty;
    it must still catch shape + drop-list leaks but never crash on a missing denylist."""
    db = tmp_path / "artifact.db"
    _make_db(
        db,
        persons_rows=[("p1", "Zephyrina", "Quackenbush", "z.q@example.com", "555-0101")],
        financial_rows=[("f1", 99.0)],
    )
    # No denylist passed (artifact-only); the planted name is NOT flagged, but the
    # non-empty drop table still is.
    violations = scan_module.scan(str(db), denylist=None, drop_list=["financial_transactions"])
    cats = {v.category for v in violations}
    assert "real_value_leak" not in cats
    assert "nonempty_drop_table" in cats


# ---------------------------------------------------------------------------
# Jotform tables (kindred#2759, PR B of the adult-weekend Jotform plan)
# ---------------------------------------------------------------------------


def _make_db_with_jotform_tables(path: Path, *, rows: dict[str, list[tuple[object, ...]]]) -> None:
    """Build an artifact-shaped DB with the three Jotform tables. Answers can carry
    free-text names/medical/emergency-contact content synced with no PHI gate
    (kindred#2759's owner ruling), so a surviving row is a real PII leak."""
    conn = sqlite3.connect(path)
    cur = conn.cursor()
    cur.execute("CREATE TABLE jotform_forms (id TEXT PRIMARY KEY, form_id TEXT)")
    cur.execute("CREATE TABLE jotform_submissions (id TEXT PRIMARY KEY, submission_id TEXT)")
    cur.execute("CREATE TABLE jotform_answers (id TEXT PRIMARY KEY, answer_text TEXT)")
    cur.executemany("INSERT INTO jotform_forms (id, form_id) VALUES (?, ?)", rows.get("jotform_forms", []))
    cur.executemany(
        "INSERT INTO jotform_submissions (id, submission_id) VALUES (?, ?)", rows.get("jotform_submissions", [])
    )
    cur.executemany("INSERT INTO jotform_answers (id, answer_text) VALUES (?, ?)", rows.get("jotform_answers", []))
    conn.commit()
    conn.close()


def test_flags_nonempty_jotform_tables_via_default_drop_list(tmp_path, scan_module):
    """kindred#2759: jotform_forms/jotform_submissions/jotform_answers must be on the
    module's REAL default DROP_LIST_TABLES. Unlike the other tests in this file, this
    one deliberately does NOT override ``drop_list`` -- it fails until the three
    tables are actually added to the default tuple, which is the point: the synthetic
    builder only calls ``scan_leaks.DROP_LIST_TABLES`` (the default), so an override
    here would prove nothing about the real committed-artifact gate."""
    db = tmp_path / "artifact.db"
    _make_db_with_jotform_tables(
        db,
        rows={
            "jotform_forms": [("f1", "12345")],
            "jotform_submissions": [("s1", "67890")],
            "jotform_answers": [("a1", "Emma Johnson")],
        },
    )
    violations = scan_module.scan(str(db), denylist=None)
    cats_by_table = {v.table: v.category for v in violations}
    for table in ("jotform_forms", "jotform_submissions", "jotform_answers"):
        assert cats_by_table.get(table) == "nonempty_drop_table", (
            f"expected {table} on the default DROP_LIST_TABLES, got {violations}"
        )


def test_clean_jotform_tables_pass(tmp_path, scan_module):
    """Empty Jotform tables (the normal committed-artifact state) must not trip the
    check, using the module's real defaults (no overrides)."""
    db = tmp_path / "artifact.db"
    _make_db_with_jotform_tables(db, rows={})
    violations = scan_module.scan(str(db), denylist=None)
    assert violations == [], f"clean jotform tables should pass, got {violations}"


def _make_db_with_lodging_table(path: Path, *, table_name: str, rows: list[tuple[object, ...]]) -> None:
    """Build an artifact-shaped DB with a ``lodging_*`` table. ``table_name`` may be a
    name invented only for the test — the check must be prefix-based, not a fixed list."""
    conn = sqlite3.connect(path)
    cur = conn.cursor()
    cur.execute("CREATE TABLE persons (id TEXT PRIMARY KEY, first_name TEXT, last_name TEXT)")
    cur.execute("INSERT INTO persons VALUES ('p1', 'Emma', 'Johnson')")
    cur.execute(f"CREATE TABLE {table_name} (id TEXT PRIMARY KEY, note TEXT)")
    cur.executemany(f"INSERT INTO {table_name} (id, note) VALUES (?, ?)", rows)
    conn.commit()
    conn.close()


def test_flags_nonempty_lodging_table_by_prefix(tmp_path, scan_module):
    """Issue #2802: any ``lodging_*`` table holding a row must fail --artifact-only
    (denylist=None, empty drop_list) — even a table name that exists nowhere else in
    the codebase, proving the check matches by name prefix, not a fixed table list."""
    db = tmp_path / "artifact.db"
    _make_db_with_lodging_table(
        db,
        table_name="lodging_totally_invented_test_table",
        rows=[("l1", "cabin note")],
    )
    violations = scan_module.scan(str(db), denylist=None, drop_list=[])
    cats = {v.category for v in violations}
    assert "nonempty_lodging_table" in cats, f"expected nonempty_lodging_table, got {violations}"
    assert any(v.table == "lodging_totally_invented_test_table" for v in violations)


def test_clean_lodging_table_passes(tmp_path, scan_module):
    """An empty lodging_* table (e.g. the real lodging_units) must not trip the check.
    Uses the module's real DROP_LIST_TABLES/MUST_BE_EMPTY_SYSTEM defaults (no overrides)
    to also confirm the check is denylist- and drop-list-independent in the passing case."""
    db = tmp_path / "artifact.db"
    _make_db_with_lodging_table(
        db,
        table_name="lodging_units",
        rows=[],
    )
    violations = scan_module.scan(str(db))
    assert violations == [], f"clean lodging table should pass, got {violations}"


def _make_db_with_session_lineages(path: Path, *, rows: list[tuple[object, ...]]) -> None:
    conn = sqlite3.connect(path)
    cur = conn.cursor()
    cur.execute("CREATE TABLE persons (id TEXT PRIMARY KEY, first_name TEXT, last_name TEXT)")
    cur.execute("INSERT INTO persons VALUES ('p1', 'Emma', 'Johnson')")
    cur.execute("CREATE TABLE session_lineages (id TEXT PRIMARY KEY, lineage_key TEXT)")
    cur.executemany("INSERT INTO session_lineages (id, lineage_key) VALUES (?, ?)", rows)
    conn.commit()
    conn.close()


def test_flags_nonempty_session_lineages(tmp_path, scan_module):
    """The private lineage rows must not reach the artifact: --artifact-only
    (no denylist, empty drop list) still fails on a populated table."""
    db = tmp_path / "artifact.db"
    _make_db_with_session_lineages(db, rows=[("l1", "WEEKEND:1")])
    violations = scan_module.scan(str(db), denylist=None, drop_list=[])
    assert "nonempty_session_lineages" in {v.category for v in violations}, violations
    assert any(v.table == "session_lineages" for v in violations)


def test_empty_session_lineages_passes(tmp_path, scan_module):
    db = tmp_path / "artifact.db"
    _make_db_with_session_lineages(db, rows=[])
    assert scan_module.scan(str(db)) == []


def _make_db_with_aid_table(path: Path, *, table_name: str, rows: list[tuple[object, ...]]) -> None:
    """An artifact-shaped DB with one ``aid_*`` table. ``table_name`` may be
    invented: the check must match by prefix, not a fixed list."""
    conn = sqlite3.connect(path)
    cur = conn.cursor()
    cur.execute("CREATE TABLE persons (id TEXT PRIMARY KEY, first_name TEXT, last_name TEXT)")
    cur.execute("INSERT INTO persons VALUES ('p1', 'Emma', 'Johnson')")
    cur.execute(f"CREATE TABLE {table_name} (id TEXT PRIMARY KEY, note TEXT)")
    cur.executemany(f"INSERT INTO {table_name} (id, note) VALUES (?, ?)", rows)
    conn.commit()
    conn.close()


def test_flags_nonempty_aid_table_by_prefix(tmp_path, scan_module):
    """Campership SP2: any ``aid_*`` row in the artifact is a leak of family
    financial data. --artifact-only mode (no denylist, empty drop list) must
    still catch it, for a table name no code lists."""
    db = tmp_path / "artifact.db"
    _make_db_with_aid_table(db, table_name="aid_totally_invented_test_table", rows=[("a1", "award note")])
    violations = scan_module.scan(str(db), denylist=None, drop_list=[])
    cats = {v.category for v in violations}
    assert "nonempty_aid_table" in cats, f"expected nonempty_aid_table, got {violations}"
    assert any(v.table == "aid_totally_invented_test_table" for v in violations)


def test_clean_aid_table_passes(tmp_path, scan_module):
    db = tmp_path / "artifact.db"
    _make_db_with_aid_table(db, table_name="aid_change_log", rows=[])
    violations = scan_module.scan(str(db))
    assert violations == [], f"an empty aid table should pass, got {violations}"


def _make_households_db(path: Path, *, aid_adults: str, with_persons: bool = True) -> None:
    """A DB with a households row carrying aid_adults JSON (and optionally an empty persons table)."""
    conn = sqlite3.connect(path)
    if with_persons:
        conn.execute("CREATE TABLE persons (id TEXT PRIMARY KEY, first_name TEXT, last_name TEXT)")
    conn.execute("CREATE TABLE households (id TEXT PRIMARY KEY, greeting TEXT, aid_adults TEXT)")
    conn.execute("INSERT INTO households (id, greeting, aid_adults) VALUES (?, ?, ?)", ("h1", "", aid_adults))
    conn.commit()
    conn.close()


# A fictional adult who exists ONLY in households.aid_adults: the persons sync never writes these
# adults as persons rows, so the persons columns cannot put their names on the denylist.
AID_ADULT_JSON = (
    '[{"cm_id": 1000051, "first": "Zephyrina", "last": "Quackenbush", "preferred": "Zeph", '
    '"role": 1, "is_guardian": true}]'
)


def test_denylist_includes_aid_adults_names(tmp_path, scan_module):
    real = tmp_path / "real.db"
    _make_households_db(real, aid_adults=AID_ADULT_JSON)
    denylist = scan_module.build_denylist_from_db(str(real))
    for name in ("Zephyrina", "Quackenbush", "Zeph"):
        assert name in denylist, f"{name!r} from households.aid_adults is missing from the denylist {denylist}"


def test_unfaked_aid_adult_name_in_artifact_is_flagged(tmp_path, scan_module):
    """The leak scan backs up the anonymizer: if _fake_aid_adults ever lets a real adult through
    (here the faker is skipped outright), the scan flags the name."""
    real = tmp_path / "real.db"
    _make_households_db(real, aid_adults=AID_ADULT_JSON)
    artifact = tmp_path / "artifact.db"
    _make_households_db(artifact, aid_adults=AID_ADULT_JSON, with_persons=False)
    violations = scan_module.scan(str(artifact), denylist=scan_module.build_denylist_from_db(str(real)))
    leaks = [v for v in violations if v.category == "real_value_leak"]
    assert leaks, f"expected the unfaked aid_adults name to be flagged, got {violations}"


def test_denylist_tolerates_malformed_aid_adults(tmp_path, scan_module):
    for i, bad in enumerate(("not json", '{"first": "Zephyrina"}', '["Zephyrina", 3]', "")):
        real = tmp_path / f"real{i}.db"
        _make_households_db(real, aid_adults=bad)
        assert "Zephyrina" not in scan_module.build_denylist_from_db(str(real))


# ---------------------------------------------------------------------------
# PocketBase _collections auth options: OAuth2 client secrets and token secrets
# ---------------------------------------------------------------------------

# Invented values only. A violation's detail must never echo either one back.
INVENTED_CLIENT_SECRET = "INVENTED-CLIENT-SECRET-not-a-real-one-0001"
INVENTED_SOURCE_TOKEN_SECRET = "invented-source-token-secret-aaaaaaaaaaaaaaaaaaaaaaaaaaaa"
_TOKEN_KEYS = ("authToken", "passwordResetToken", "emailChangeToken", "verificationToken", "fileToken")


def _auth_options(*, client_secret: str | None = "", token_secret: str = "fresh-random-secret") -> dict[str, object]:
    opts: dict[str, object] = {k: {"duration": 3600, "secret": f"{token_secret}-{k}"} for k in _TOKEN_KEYS}
    providers = []
    if client_secret is not None:
        providers.append({"name": "oidc", "clientId": "invented-client-id", "clientSecret": client_secret})
    opts["oauth2"] = {"enabled": bool(providers), "providers": providers}
    return opts


def _make_db_with_collections(path: Path, rows: list[tuple[str, str, str, str]]) -> None:
    """An artifact-shaped DB with a PB-like ``_collections`` table: (id, name, type, options)."""
    conn = sqlite3.connect(path)
    conn.execute("CREATE TABLE persons (id TEXT PRIMARY KEY, first_name TEXT, last_name TEXT)")
    conn.execute("INSERT INTO persons VALUES ('p1', 'Emma', 'Johnson')")
    conn.execute("CREATE TABLE _collections (id TEXT PRIMARY KEY, name TEXT, type TEXT, options JSON)")
    conn.executemany("INSERT INTO _collections (id, name, type, options) VALUES (?, ?, ?, ?)", rows)
    conn.commit()
    conn.close()


def test_flags_oauth_client_secret_in_artifact_only_mode(tmp_path, scan_module):
    """An OIDC clientSecret surviving in _collections is a credential leak. The
    --artifact-only scan (no denylist, no source DB) must still catch it."""
    db = tmp_path / "artifact.db"
    _make_db_with_collections(
        db,
        [
            ("c1", "users", "auth", json.dumps(_auth_options(client_secret=INVENTED_CLIENT_SECRET))),
            ("c2", "_superusers", "auth", json.dumps(_auth_options(client_secret=None))),
        ],
    )
    violations = scan_module.scan(str(db), denylist=None)
    hits = [v for v in violations if v.category == "oauth_client_secret"]
    assert hits, f"expected an oauth_client_secret violation, got {violations}"
    assert all(v.table == "_collections" for v in hits)
    assert not any(INVENTED_CLIENT_SECRET in str(v) for v in violations), "a violation echoed the secret"


def test_flags_client_secret_even_when_oauth2_disabled(tmp_path, scan_module):
    """Disabling OAuth2 does not remove the stored secret, so it is still a leak."""
    opts = _auth_options(client_secret=INVENTED_CLIENT_SECRET)
    opts["oauth2"]["enabled"] = False  # type: ignore[index]
    db = tmp_path / "artifact.db"
    _make_db_with_collections(db, [("c1", "users", "auth", json.dumps(opts))])
    violations = scan_module.scan(str(db), denylist=None)
    assert any(v.category == "oauth_client_secret" for v in violations), violations


def test_scrubbed_auth_collections_pass(tmp_path, scan_module):
    """No providers and fresh token secrets is the clean state and must not trip
    the check (real module defaults, no overrides)."""
    db = tmp_path / "artifact.db"
    _make_db_with_collections(
        db,
        [
            ("c1", "users", "auth", json.dumps(_auth_options(client_secret=None))),
            ("c2", "_superusers", "auth", json.dumps(_auth_options(client_secret=None))),
            ("c3", "persons", "base", "{}"),
        ],
    )
    assert scan_module.scan(str(db)) == []


def test_empty_client_secret_passes(tmp_path, scan_module):
    db = tmp_path / "artifact.db"
    _make_db_with_collections(db, [("c1", "users", "auth", json.dumps(_auth_options(client_secret="")))])
    assert scan_module.scan(str(db)) == []


def test_flags_token_secret_matching_source_db(tmp_path, scan_module):
    """Build time: a token secret copied verbatim from the source DB lets anyone
    holding the artifact sign tokens for that environment."""
    db = tmp_path / "artifact.db"
    _make_db_with_collections(
        db,
        [
            (
                "c1",
                "users",
                "auth",
                json.dumps(_auth_options(client_secret=None, token_secret=INVENTED_SOURCE_TOKEN_SECRET)),
            )
        ],
    )
    source = tmp_path / "source.db"
    _make_db_with_collections(
        source,
        [
            (
                "c1",
                "users",
                "auth",
                json.dumps(_auth_options(client_secret=None, token_secret=INVENTED_SOURCE_TOKEN_SECRET)),
            )
        ],
    )
    source_secrets = scan_module.read_auth_token_secrets(str(source))
    assert len(source_secrets) == len(_TOKEN_KEYS)
    violations = scan_module.scan(str(db), source_token_secrets=source_secrets)
    hits = [v for v in violations if v.category == "source_token_secret"]
    assert len(hits) == len(_TOKEN_KEYS), f"expected every copied token secret flagged, got {violations}"
    assert not any(INVENTED_SOURCE_TOKEN_SECRET in str(v) for v in violations), "a violation echoed the secret"


def test_rotated_token_secrets_pass_source_comparison(tmp_path, scan_module):
    db = tmp_path / "artifact.db"
    _make_db_with_collections(
        db, [("c1", "users", "auth", json.dumps(_auth_options(client_secret=None, token_secret="rotated")))]
    )
    source = tmp_path / "source.db"
    _make_db_with_collections(
        source,
        [
            (
                "c1",
                "users",
                "auth",
                json.dumps(_auth_options(client_secret=None, token_secret=INVENTED_SOURCE_TOKEN_SECRET)),
            )
        ],
    )
    source_secrets = scan_module.read_auth_token_secrets(str(source))
    assert scan_module.scan(str(db), source_token_secrets=source_secrets) == []


def test_unparseable_auth_options_fail_closed(tmp_path, scan_module):
    """If the scan cannot read an auth collection's options it cannot prove the
    secrets are gone, so it must fail rather than pass."""
    db = tmp_path / "artifact.db"
    _make_db_with_collections(db, [("c1", "users", "auth", "{not json")])
    violations = scan_module.scan(str(db), denylist=None)
    assert any(v.category == "unreadable_auth_options" for v in violations), violations


@pytest.mark.parametrize("raw", ['"{\\"oauth2\\": {}}"', "[]", "42", "null"])
def test_non_object_auth_options_fail_closed(tmp_path, scan_module, raw):
    """Options that parse as JSON but are not an object (a double-encoded string, a
    list, a scalar) cannot be shown to be free of secrets either, so they fail closed
    the same way unparseable options do."""
    db = tmp_path / "artifact.db"
    _make_db_with_collections(db, [("c1", "users", "auth", raw)])
    violations = scan_module.scan(str(db), denylist=None)
    assert any(v.category == "unreadable_auth_options" for v in violations), violations


def test_flags_copied_secret_under_a_token_key_it_does_not_know(tmp_path, scan_module):
    """Token secrets are found by shape, so a token kind added by a later PocketBase
    release is still compared against the source DB."""
    opts = _auth_options(client_secret=None, token_secret="rotated")
    opts["inventedFutureToken"] = {"duration": 600, "secret": INVENTED_SOURCE_TOKEN_SECRET}
    db = tmp_path / "artifact.db"
    _make_db_with_collections(db, [("c1", "users", "auth", json.dumps(opts))])
    source = tmp_path / "source.db"
    _make_db_with_collections(
        source, [("c1", "users", "auth", json.dumps({"inventedFutureToken": {"secret": INVENTED_SOURCE_TOKEN_SECRET}}))]
    )
    source_secrets = scan_module.read_auth_token_secrets(str(source))
    assert source_secrets == {INVENTED_SOURCE_TOKEN_SECRET}
    violations = scan_module.scan(str(db), source_token_secrets=source_secrets)
    assert [v.category for v in violations] == ["source_token_secret"], violations
    assert not any(INVENTED_SOURCE_TOKEN_SECRET in str(v) for v in violations)


# ---------------------------------------------------------------------------
# Check 13: session ids and budget fees are fictional (structural, every mode)
# ---------------------------------------------------------------------------


# Invented ids in the band column_policy numbers the fixture's sessions from.
FICTIONAL_SESSION = 940_000_002
FICTIONAL_PARENT_SESSION = 940_000_001


def _make_db_with_sessions(
    path: Path, *, cm_id: int, parent_id: int = 0, config_key: str = "", fee: int = 5000, goal: int = 100
) -> None:
    conn = sqlite3.connect(path)
    conn.execute("CREATE TABLE camp_sessions (id TEXT PRIMARY KEY, cm_id NUMERIC, parent_id NUMERIC)")
    conn.execute("INSERT INTO camp_sessions VALUES ('s1', ?, ?)", (cm_id, parent_id))
    conn.execute("CREATE TABLE config (id TEXT PRIMARY KEY, category TEXT, config_key TEXT, value JSON)")
    if config_key:
        conn.execute(
            "INSERT INTO config VALUES ('c1', 'budget', ?, ?)",
            (config_key, json.dumps({"participant_goal": goal, "session_fee": fee})),
        )
    conn.commit()
    conn.close()


def test_flags_a_session_id_below_the_fictional_range(tmp_path, scan_module):
    db = tmp_path / "artifact.db"
    _make_db_with_sessions(db, cm_id=1_000_404)
    violations = scan_module.scan(str(db), denylist=None, drop_list=[])
    assert [v.category for v in violations] == ["real_session_id"], violations
    assert "1000404" not in str(violations[0]), "the detail must not echo the id"


def test_flags_a_session_id_that_only_swaps_the_leading_digit(tmp_path, scan_module):
    """The range the fixture used before kept a real id's last six digits, which gives the id away."""
    db = tmp_path / "artifact.db"
    _make_db_with_sessions(db, cm_id=9_000_404)
    assert [v.category for v in scan_module.scan(str(db))] == ["real_session_id"]


def test_flags_a_parent_session_id_below_the_fictional_range(tmp_path, scan_module):
    db = tmp_path / "artifact.db"
    _make_db_with_sessions(db, cm_id=FICTIONAL_SESSION, parent_id=1_000_404)
    assert [v.category for v in scan_module.scan(str(db))] == ["real_session_id"]


@pytest.mark.parametrize("key", ["session_1000404", "1000404"])
def test_flags_a_session_keyed_config_row_below_the_fictional_range(tmp_path, scan_module, key):
    db = tmp_path / "artifact.db"
    _make_db_with_sessions(db, cm_id=FICTIONAL_SESSION, config_key=key)
    assert [v.category for v in scan_module.scan(str(db))] == ["real_session_id"]


def test_flags_a_budget_fee_off_the_fictional_ladder(tmp_path, scan_module):
    db = tmp_path / "artifact.db"
    _make_db_with_sessions(db, cm_id=FICTIONAL_SESSION, config_key=f"session_{FICTIONAL_SESSION}", fee=6123)
    assert [v.category for v in scan_module.scan(str(db))] == ["real_session_fee"]


def test_flags_a_participant_goal_off_the_fictional_ladder(tmp_path, scan_module):
    """The builder invents the goal as well as the fee, so the scan holds the artifact to both."""
    db = tmp_path / "artifact.db"
    _make_db_with_sessions(db, cm_id=FICTIONAL_SESSION, config_key=f"session_{FICTIONAL_SESSION}", goal=187)
    violations = scan_module.scan(str(db))
    assert [v.category for v in violations] == ["real_session_goal"], violations
    assert "187" not in str(violations[0]), "the detail must not echo the figure"


@pytest.mark.parametrize("key", ["type_scit", "type_tli"])
def test_flags_a_fee_on_a_budget_row_keyed_by_session_type(tmp_path, scan_module, key):
    """Teen programs keep their budget under a session-type key, not a session id; their figures are just as real."""
    db = tmp_path / "artifact.db"
    _make_db_with_sessions(db, cm_id=FICTIONAL_SESSION, config_key=key, fee=6123, goal=187)
    assert sorted(v.category for v in scan_module.scan(str(db))) == ["real_session_fee", "real_session_goal"]


def test_fictional_session_ids_and_fees_pass(tmp_path, scan_module):
    db = tmp_path / "artifact.db"
    _make_db_with_sessions(
        db,
        cm_id=FICTIONAL_SESSION,
        parent_id=FICTIONAL_PARENT_SESSION,
        config_key=f"session_{FICTIONAL_SESSION}",
        fee=5000,
    )
    assert scan_module.scan(str(db)) == []


# ---------------------------------------------------------------------------
# Check 14: no person or household id in the artifact equals one in the source DB
# ---------------------------------------------------------------------------

# Invented ids standing in for the source DB's CampMinder ids.
SOURCE_PERSON = 1_000_001
SOURCE_HOUSEHOLD = 5_000_001
FICTIONAL_PERSON = 910_000_001
FICTIONAL_HOUSEHOLD = 920_000_001


def _make_source_db(path: Path) -> None:
    conn = sqlite3.connect(path)
    conn.execute("CREATE TABLE persons (id TEXT PRIMARY KEY, cm_id NUMERIC, household_id NUMERIC, relatives JSON)")
    conn.execute("CREATE TABLE households (id TEXT PRIMARY KEY, cm_id NUMERIC, aid_adults JSON)")
    conn.execute("CREATE TABLE attendees (id TEXT PRIMARY KEY, person_id NUMERIC)")
    conn.execute(
        "INSERT INTO persons VALUES ('p1', ?, ?, ?)",
        (SOURCE_PERSON, SOURCE_HOUSEHOLD, json.dumps([{"cm_id": 1_000_002}])),
    )
    conn.execute("INSERT INTO persons VALUES ('p0', 0, 0, NULL)")
    conn.execute("INSERT INTO households VALUES ('h1', ?, ?)", (SOURCE_HOUSEHOLD, json.dumps([{"cm_id": 2_000_001}])))
    conn.execute("INSERT INTO attendees VALUES ('a1', ?)", (SOURCE_PERSON,))
    conn.commit()
    conn.close()


def _make_people_artifact(path: Path, *, person: int, household: int, attendee: int, relatives: str = "") -> None:
    conn = sqlite3.connect(path)
    conn.execute("CREATE TABLE persons (id TEXT PRIMARY KEY, cm_id NUMERIC, household_id NUMERIC, relatives JSON)")
    conn.execute("CREATE TABLE households (id TEXT PRIMARY KEY, cm_id NUMERIC)")
    conn.execute("CREATE TABLE attendees (id TEXT PRIMARY KEY, person_id NUMERIC)")
    conn.execute("INSERT INTO persons VALUES ('p1', ?, ?, ?)", (person, household, relatives or None))
    conn.execute("INSERT INTO households VALUES ('h1', ?)", (household,))
    conn.execute("INSERT INTO attendees VALUES ('a1', ?)", (attendee,))
    conn.commit()
    conn.close()


def test_read_people_ids_collects_every_person_and_household_id_of_the_source(tmp_path, scan_module):
    source = tmp_path / "source.db"
    _make_source_db(source)
    assert scan_module.read_people_ids(str(source)) == {SOURCE_PERSON, SOURCE_HOUSEHOLD, 1_000_002, 2_000_001}


@pytest.mark.parametrize(
    ("person", "household", "attendee", "where"),
    [
        (SOURCE_PERSON, FICTIONAL_HOUSEHOLD, FICTIONAL_PERSON, "persons"),
        (FICTIONAL_PERSON, SOURCE_HOUSEHOLD, FICTIONAL_PERSON, "households"),
        (FICTIONAL_PERSON, FICTIONAL_HOUSEHOLD, SOURCE_PERSON, "attendees"),
    ],
)
def test_flags_a_person_or_household_id_copied_from_the_source(
    tmp_path, scan_module, person, household, attendee, where
):
    db = tmp_path / "artifact.db"
    _make_people_artifact(db, person=person, household=household, attendee=attendee)
    source = tmp_path / "source.db"
    _make_source_db(source)
    violations = scan_module.scan(str(db), source_people_ids=scan_module.read_people_ids(str(source)))
    assert {v.category for v in violations} == {"source_id_overlap"}, violations
    assert any(v.table == where for v in violations), violations
    for v in violations:
        assert str(SOURCE_PERSON) not in str(v), "a detail echoed an id"
        assert str(SOURCE_HOUSEHOLD) not in str(v), "a detail echoed an id"


def test_flags_a_source_id_inside_a_json_cell(tmp_path, scan_module):
    db = tmp_path / "artifact.db"
    _make_people_artifact(
        db,
        person=FICTIONAL_PERSON,
        household=FICTIONAL_HOUSEHOLD,
        attendee=FICTIONAL_PERSON,
        relatives=json.dumps([{"cm_id": 1_000_002, "relationship": "sibling"}]),
    )
    source = tmp_path / "source.db"
    _make_source_db(source)
    violations = scan_module.scan(str(db), source_people_ids=scan_module.read_people_ids(str(source)))
    assert [(v.category, v.table) for v in violations] == [("source_id_overlap", "persons")], violations


def test_fictional_people_ids_pass_the_source_overlap_check(tmp_path, scan_module):
    db = tmp_path / "artifact.db"
    _make_people_artifact(db, person=FICTIONAL_PERSON, household=FICTIONAL_HOUSEHOLD, attendee=FICTIONAL_PERSON)
    source = tmp_path / "source.db"
    _make_source_db(source)
    assert scan_module.scan(str(db), source_people_ids=scan_module.read_people_ids(str(source))) == []


# ---------------------------------------------------------------------------
# The column policy gate: allowlisted tables, classified columns, fictional people ids
# ---------------------------------------------------------------------------


def _make_policy_db(path: Path) -> None:
    conn = sqlite3.connect(path)
    conn.execute(
        "CREATE TABLE persons (id TEXT PRIMARY KEY, cm_id NUMERIC DEFAULT 0, household_id NUMERIC DEFAULT 0, "
        "gender TEXT NOT NULL DEFAULT '', invented_new_column TEXT NOT NULL DEFAULT '')"
    )
    conn.execute("CREATE TABLE sync_runs (id TEXT PRIMARY KEY, error TEXT NOT NULL DEFAULT '')")
    conn.execute(
        "INSERT INTO persons VALUES ('synth0000000001', ?, ?, 'F', '')",
        (FICTIONAL_PERSON, FICTIONAL_HOUSEHOLD),
    )
    conn.commit()
    conn.close()


def test_policy_gate_passes_a_fixture_that_follows_the_policy(tmp_path, scan_module):
    db = tmp_path / "artifact.db"
    _make_policy_db(db)
    conn = sqlite3.connect(db)
    assert scan_module.policy_violations(conn) == []
    conn.close()


def test_policy_gate_flags_rows_in_a_table_the_policy_does_not_list(tmp_path, scan_module):
    db = tmp_path / "artifact.db"
    _make_policy_db(db)
    conn = sqlite3.connect(db)
    conn.execute("INSERT INTO sync_runs VALUES ('r1', 'household of Emma Johnson failed')")
    violations = scan_module.policy_violations(conn)
    conn.close()
    assert [(v.category, v.table) for v in violations] == [("unclassified_table", "sync_runs")], violations
    assert "Emma" not in str(violations[0])


def test_policy_gate_flags_a_value_in_an_unclassified_column(tmp_path, scan_module):
    db = tmp_path / "artifact.db"
    _make_policy_db(db)
    conn = sqlite3.connect(db)
    conn.execute("UPDATE persons SET invented_new_column = 'Riverside Elementary'")
    violations = scan_module.policy_violations(conn)
    conn.close()
    assert [(v.category, v.table) for v in violations] == [("unclassified_column", "persons")], violations
    assert "invented_new_column" in violations[0].detail
    assert "Riverside" not in str(violations[0])


@pytest.mark.parametrize(("column", "value"), [("cm_id", SOURCE_PERSON), ("household_id", SOURCE_HOUSEHOLD)])
def test_policy_gate_flags_a_people_id_outside_its_fictional_band(tmp_path, scan_module, column, value):
    """Structural, so it runs in --artifact-only mode (CI, pre-commit) with no source DB."""
    db = tmp_path / "artifact.db"
    _make_policy_db(db)
    conn = sqlite3.connect(db)
    conn.execute(f"UPDATE persons SET {column} = ?", (value,))
    violations = scan_module.policy_violations(conn)
    conn.close()
    assert [(v.category, v.table) for v in violations] == [("real_people_id", "persons")], violations
    assert str(value) not in str(violations[0])


def test_policy_gate_flags_a_people_row_whose_record_id_was_not_rekeyed(tmp_path, scan_module):
    """A PocketBase record id copied from the source DB is a key back to it. Structural: a re-keyed
    id carries column_policy.RECORD_ID_PREFIX, so --artifact-only mode needs no source DB."""
    db = tmp_path / "artifact.db"
    _make_policy_db(db)
    conn = sqlite3.connect(db)
    conn.execute("UPDATE persons SET id = 'abcdefghij12345'")
    violations = scan_module.policy_violations(conn)
    conn.close()
    assert [(v.category, v.table) for v in violations] == [("real_record_id", "persons")], violations
    assert "abcdefghij12345" not in str(violations[0])


def test_policy_gate_flags_a_people_row_whose_created_time_was_kept(tmp_path, scan_module):
    """The creation time of a source row is a key back to it too; re-keyed rows carry one fixed time."""
    db = tmp_path / "artifact.db"
    _make_policy_db(db)
    conn = sqlite3.connect(db)
    conn.execute("ALTER TABLE persons ADD COLUMN created TEXT NOT NULL DEFAULT ''")
    conn.execute("UPDATE persons SET created = '2024-03-05 17:42:11.318Z'")
    violations = scan_module.policy_violations(conn)
    conn.close()
    assert [(v.category, v.table) for v in violations] == [("real_record_time", "persons")], violations
    assert "17:42" not in str(violations[0])


def test_policy_gate_flags_a_relation_to_a_people_row_that_was_not_rekeyed(tmp_path, scan_module):
    """A relation can name a people row the artifact does not hold; its value is still a record id
    from the source DB. Every relation to a people table must hold re-keyed ids only."""
    db = tmp_path / "artifact.db"
    _make_policy_db(db)
    conn = sqlite3.connect(db)
    conn.execute("ALTER TABLE persons ADD COLUMN household TEXT NOT NULL DEFAULT ''")
    conn.execute("UPDATE persons SET household = 'abcdefghij12345'")
    conn.execute("CREATE TABLE _collections (id TEXT PRIMARY KEY, name TEXT, fields JSON)")
    relation = {"name": "household", "type": "relation", "collectionId": "c_households", "maxSelect": 1}
    conn.executemany(
        "INSERT INTO _collections VALUES (?, ?, ?)",
        [("c_persons", "persons", json.dumps([relation])), ("c_households", "households", "[]")],
    )
    violations = scan_module.policy_violations(conn)
    conn.close()
    assert [(v.category, v.table) for v in violations] == [("real_record_id", "persons")], violations
    assert "abcdefghij12345" not in str(violations[0])


def test_policy_gate_passes_a_relation_holding_rekeyed_ids(tmp_path, scan_module):
    db = tmp_path / "artifact.db"
    _make_policy_db(db)
    conn = sqlite3.connect(db)
    conn.execute("ALTER TABLE persons ADD COLUMN household TEXT NOT NULL DEFAULT ''")
    conn.execute("UPDATE persons SET household = 'synth0000000002'")
    conn.execute("CREATE TABLE _collections (id TEXT PRIMARY KEY, name TEXT, fields JSON)")
    relation = {"name": "household", "type": "relation", "collectionId": "c_households", "maxSelect": 1}
    conn.executemany(
        "INSERT INTO _collections VALUES (?, ?, ?)",
        [("c_persons", "persons", json.dumps([relation])), ("c_households", "households", "[]")],
    )
    assert scan_module.policy_violations(conn) == []
    conn.close()


def test_policy_gate_flags_a_value_left_in_a_column_classified_blank(tmp_path, scan_module):
    db = tmp_path / "artifact.db"
    _make_policy_db(db)
    conn = sqlite3.connect(db)
    conn.execute("ALTER TABLE persons ADD COLUMN lead_date TEXT NOT NULL DEFAULT ''")
    conn.execute("UPDATE persons SET lead_date = '2024-01-02'")
    violations = scan_module.policy_violations(conn)
    conn.close()
    assert [(v.category, v.table) for v in violations] == [("unblanked_column", "persons")], violations
    assert "2024" not in str(violations[0])


def test_grade_ordinals_never_count_as_real_values(scan_module):
    """persons.grade_name is CampMinder's fixed grade vocabulary ("5th", "12th+"), kept for the
    metrics. A real school such as "5th Street Academy" puts the same word on the denylist, which
    then fails every build on the grade labels; the ordinals are vocabulary, not identifiers."""
    tokens = scan_module._denylist_token_set(["5th Street Academy", "Riverside 1st Avenue", "3rd Ward", "12th Hall"])
    assert not tokens & {"1st", "2nd", "3rd", "5th", "8th", "12th"}
    assert "riverside" in tokens


# ---------------------------------------------------------------------------
# Leftovers SQLite keeps outside the cells: planner statistics, free pages, row numbers
# ---------------------------------------------------------------------------


def _leftover_db(path: Path, *statements: str) -> Path:
    """Three clean persons with an index, then ``statements``."""
    _make_db(
        path,
        persons_rows=[(f"p{i}", "Emma", "Johnson", "emma.johnson@example.com", "555-0101") for i in range(3)],
        financial_rows=[],
    )
    conn = sqlite3.connect(path, isolation_level=None)
    conn.execute("CREATE INDEX idx_persons_last ON persons (last_name)")
    for statement in statements:
        conn.execute(statement)
    conn.close()
    return path


def _categories(scan_module: ModuleType, db: Path) -> list[tuple[str, str]]:
    return [(v.category, v.table) for v in scan_module.scan(str(db))]


@pytest.mark.parametrize(
    "statement",
    [
        "UPDATE sqlite_stat1 SET stat = '7 7' WHERE idx = 'idx_persons_last'",  # another row count
        "UPDATE sqlite_stat1 SET stat = '3 1' WHERE idx = 'idx_persons_last'",  # another spread of values
        "INSERT INTO sqlite_stat1 VALUES ('persons', 'idx_gone', '3 1')",  # an index the file lacks
    ],
)
def test_flags_planner_statistics_that_do_not_fit_their_table(tmp_path, scan_module, statement):
    db = _leftover_db(tmp_path / "artifact.db", "ANALYZE", statement)
    assert _categories(scan_module, db) == [("foreign_statistics", "persons")]


def test_flags_planner_statistics_for_an_empty_table(tmp_path, scan_module):
    db = _leftover_db(
        tmp_path / "artifact.db",
        "ANALYZE",
        "INSERT INTO sqlite_stat1 VALUES ('financial_transactions', NULL, '7')",
    )
    assert _categories(scan_module, db) == [("foreign_statistics", "financial_transactions")]


def test_a_files_own_planner_statistics_pass(tmp_path, scan_module):
    db = _leftover_db(tmp_path / "artifact.db", "ANALYZE")
    before = db.read_bytes()
    assert _categories(scan_module, db) == []
    assert db.read_bytes() == before, "the scan must not write to the artifact"


def test_flags_statistics_samples_the_file_cannot_explain_without_printing_them(tmp_path, scan_module):
    """sqlite_stat4 holds whole sample values. Not every SQLite build can create the table, so the
    test plants it the way the file would carry it."""
    db = _leftover_db(tmp_path / "artifact.db")
    conn = sqlite3.connect(db)
    conn.execute("CREATE TABLE placeholder (tbl, idx, neq, nlt, ndlt, sample)")
    conn.execute(
        "INSERT INTO placeholder VALUES ('persons', 'idx_persons_last', '1', '0', '0', ?)", (PLANTED_REAL_NAME,)
    )
    conn.execute("PRAGMA writable_schema=ON")
    conn.execute(
        "UPDATE sqlite_master SET name = 'sqlite_stat4', tbl_name = 'sqlite_stat4', "
        "sql = 'CREATE TABLE sqlite_stat4(tbl,idx,neq,nlt,ndlt,sample)' WHERE name = 'placeholder'"
    )
    conn.commit()
    conn.close()
    violations = scan_module.scan(str(db))
    assert [(v.category, v.table) for v in violations] == [("foreign_statistics", "persons")]
    assert "Quackenbush" not in str(violations)


def test_flags_free_pages(tmp_path, scan_module):
    """A page freed by a delete can still hold the deleted rows, where no cell scan reads them."""
    db = _leftover_db(
        tmp_path / "artifact.db",
        "CREATE TABLE config (id TEXT PRIMARY KEY, value TEXT)",
        "INSERT INTO config VALUES ('c1', hex(randomblob(20000)))",
        "DELETE FROM config",
    )
    assert [c for c, _ in _categories(scan_module, db)] == ["free_pages"]


def test_flags_gaps_in_the_row_numbers(tmp_path, scan_module):
    db = _leftover_db(tmp_path / "artifact.db", "UPDATE persons SET rowid = 900 WHERE id = 'p2'")
    assert _categories(scan_module, db) == [("foreign_row_number", "persons")]


def test_flags_row_numbers_in_a_system_table(tmp_path, scan_module):
    db = _leftover_db(
        tmp_path / "artifact.db",
        "CREATE TABLE _migrations (file TEXT PRIMARY KEY, applied INTEGER)",
        "INSERT INTO _migrations (rowid, file, applied) VALUES (12, '1_a.js', 0)",
    )
    assert _categories(scan_module, db) == [("foreign_row_number", "_migrations")]


def test_an_integer_primary_key_is_content_not_a_row_number(tmp_path, scan_module):
    db = _leftover_db(
        tmp_path / "artifact.db",
        "CREATE TABLE keyed (id INTEGER PRIMARY KEY, value TEXT)",
        "INSERT INTO keyed VALUES (12, 'x')",
        "CREATE TABLE unnumbered (id TEXT PRIMARY KEY, value TEXT) WITHOUT ROWID",
        "INSERT INTO unnumbered VALUES ('a', 'x')",
    )
    assert _categories(scan_module, db) == []
