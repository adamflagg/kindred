"""Tests for scripts/setup/synthetic/debrand.py — generic relabeling + token scrub.

De-branding strips camp-identifying language from the surviving subset:
- session/bunk/division/group/staff names -> generic ("Session N", "Cabin N", ...).
- a final token scrub replaces any residual brand token across ALL text columns.
"""

import importlib
import json
import sqlite3
from pathlib import Path

import pytest


@pytest.fixture
def debrand():
    return importlib.import_module("scripts.setup.synthetic.debrand")


def _make_db(path: Path) -> None:
    conn = sqlite3.connect(path)
    c = conn.cursor()
    c.execute("CREATE TABLE camp_sessions (id TEXT PRIMARY KEY, name TEXT, description TEXT)")
    c.execute("CREATE TABLE bunks (id TEXT PRIMARY KEY, name TEXT)")
    c.execute("CREATE TABLE divisions (id TEXT PRIMARY KEY, name TEXT)")
    c.execute("CREATE TABLE config (id TEXT PRIMARY KEY, config_key TEXT, value TEXT)")
    c.execute("INSERT INTO camp_sessions VALUES ('s1', 'Wildwood Mountain Quest', 'Best of Camp Wildwood')")
    c.execute("INSERT INTO camp_sessions VALUES ('s2', 'Sierra Session', '')")
    c.execute("INSERT INTO bunks VALUES ('b1', 'Eagle Wildwood')")
    c.execute("INSERT INTO divisions VALUES ('d1', 'Wildwood Juniors')")
    c.execute("INSERT INTO config VALUES ('c1', 'welcome_text', 'Welcome to Camp Wildwood!')")
    conn.commit()
    conn.close()


def test_relabel_makes_names_generic(debrand, tmp_path):
    db = tmp_path / "x.db"
    _make_db(db)
    debrand.relabel_db(str(db))
    conn = sqlite3.connect(db)
    names = [r[0] for r in conn.execute("SELECT name FROM camp_sessions ORDER BY id")]
    bunk = conn.execute("SELECT name FROM bunks").fetchone()[0]
    div = conn.execute("SELECT name FROM divisions").fetchone()[0]
    conn.close()
    assert all("Wildwood" not in n for n in names), names
    assert names[0].startswith("Session")
    assert bunk.startswith("Cabin")
    assert div.startswith("Division")


def test_scrub_token_is_case_insensitive(debrand, tmp_path):
    """The brand survives in lowercase emails/URLs and uppercase shouting; a
    case-sensitive REPLACE would miss those. The scrub must remove every case
    variant and count only cells it actually changed (no inflated ``changed``)."""
    db = tmp_path / "ci.db"
    conn = sqlite3.connect(db)
    conn.execute("CREATE TABLE config (id TEXT PRIMARY KEY, config_key TEXT, value TEXT)")
    conn.execute("INSERT INTO config VALUES ('c1', 'support_email', 'info@wildwood.org')")
    conn.execute("INSERT INTO config VALUES ('c2', 'shout', 'WELCOME TO WILDWOOD')")
    conn.execute("INSERT INTO config VALUES ('c3', 'unrelated', 'no brand here')")
    conn.commit()
    conn.close()
    # canonical-case replacement list; lowercase/uppercase cells must still be scrubbed
    changed = debrand.scrub_tokens(str(db), [("Camp Wildwood", "Camp Kindred"), ("Wildwood", "Kindred")])
    conn = sqlite3.connect(db)
    vals = dict(conn.execute("SELECT config_key, value FROM config"))
    conn.close()
    assert "wildwood" not in vals["support_email"].casefold(), vals
    assert "wildwood" not in vals["shout"].casefold(), vals
    assert vals["unrelated"] == "no brand here"
    # exactly the two brand-bearing cells changed — not the untouched third row
    assert changed == 2, changed


def test_scrub_token_replaces_brand_everywhere(debrand, tmp_path):
    db = tmp_path / "x.db"
    _make_db(db)
    # longest-first so "Camp Wildwood" -> "Camp Kindred" before "Wildwood" -> "Kindred"
    debrand.scrub_tokens(str(db), [("Camp Wildwood", "Camp Kindred"), ("Wildwood", "Kindred")])
    conn = sqlite3.connect(db)
    val = conn.execute("SELECT value FROM config WHERE config_key='welcome_text'").fetchone()[0]
    # every text cell across every table must be brand-free
    leaked = []
    for (tbl,) in conn.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"):
        for row in conn.execute(f"SELECT * FROM [{tbl}]"):
            for v in row:
                if isinstance(v, str) and "Wildwood" in v:
                    leaked.append((tbl, v))
    conn.close()
    assert val == "Welcome to Camp Kindred!"
    assert leaked == [], f"brand token leaked: {leaked}"


# ---------------------------------------------------------------------------
# Session ids and budget figures: the artifact carries fictional ones
# ---------------------------------------------------------------------------


def _make_session_db(path: Path, sessions: list[tuple[str, int, int, int]], config: list[tuple[str, str, str]]) -> None:
    conn = sqlite3.connect(path)
    conn.execute("CREATE TABLE camp_sessions (id TEXT PRIMARY KEY, cm_id NUMERIC, parent_id NUMERIC, year NUMERIC)")
    conn.execute("CREATE TABLE config (id TEXT PRIMARY KEY, category TEXT, config_key TEXT, value JSON)")
    conn.executemany("INSERT INTO camp_sessions VALUES (?, ?, ?, ?)", sessions)
    conn.executemany(
        "INSERT INTO config (id, category, config_key, value) VALUES (?, ?, ?, ?)",
        [(f"c{i}", cat, key, value) for i, (cat, key, value) in enumerate(config)],
    )
    conn.commit()
    conn.close()


def test_fictional_session_id_keeps_the_last_six_digits_in_the_fictional_range(debrand):
    """Order and adjacency survive (a test pairing a session with its neighbour still works)."""
    assert debrand.fictional_session_id(1_000_404) == 9_000_404
    assert debrand.fictional_session_id(1_000_405) == 9_000_405
    assert debrand.fictional_session_id(9_100_001) == 9_100_001  # already fictional: unchanged
    assert debrand.fictional_session_id(0) == 0  # "no parent"


def test_remap_moves_every_session_id_consistently(debrand, tmp_path):
    db = tmp_path / "s.db"
    _make_session_db(
        db,
        sessions=[("s1", 1_000_404, 0, 2025), ("s2", 1_000_404, 0, 2026), ("s3", 1_000_410, 1_000_404, 2026)],
        config=[
            ("budget", "session_1000404", '{"participant_goal": 10, "session_fee": 100}'),
            ("session_availability", "1000410", '{"capacity_override": null}'),
            ("registration", "open_reg_date", '"2025-12-03"'),
        ],
    )
    debrand.remap_session_ids(str(db))
    conn = sqlite3.connect(db)
    sessions = conn.execute("SELECT id, cm_id, parent_id FROM camp_sessions ORDER BY id").fetchall()
    keys = sorted(r[0] for r in conn.execute("SELECT config_key FROM config"))
    conn.close()
    assert sessions == [("s1", 9_000_404, 0), ("s2", 9_000_404, 0), ("s3", 9_000_410, 9_000_404)]
    assert keys == ["9000410", "open_reg_date", "session_9000404"]


def test_remap_is_idempotent(debrand, tmp_path):
    """migrate_fixture runs it on every refresh, over an artifact it already remapped."""
    db = tmp_path / "s.db"
    _make_session_db(db, sessions=[("s1", 1_000_404, 0, 2026)], config=[("budget", "session_1000404", "{}")])
    debrand.remap_session_ids(str(db))
    debrand.remap_session_ids(str(db))
    conn = sqlite3.connect(db)
    assert conn.execute("SELECT cm_id FROM camp_sessions").fetchone() == (9_000_404,)
    assert conn.execute("SELECT config_key FROM config").fetchone() == ("session_9000404",)
    conn.close()


def test_remap_fails_loud_when_two_real_ids_would_share_a_fictional_one(debrand, tmp_path):
    db = tmp_path / "s.db"
    _make_session_db(db, sessions=[("s1", 1_000_404, 0, 2026), ("s2", 2_000_404, 0, 2026)], config=[])
    with pytest.raises(ValueError, match="collide"):
        debrand.remap_session_ids(str(db))


def test_budget_rows_get_fictional_fees_and_goals(debrand, tmp_path):
    """A session's budget row holds its real price and enrolment goal; the artifact keeps the shape, not the
    figures."""
    db = tmp_path / "s.db"
    _make_session_db(
        db,
        sessions=[],
        config=[
            ("budget", "session_9000404", '{"participant_goal": 187, "session_fee": 6123}'),
            ("budget", "session_9000405", '{"participant_goal": 9, "session_fee": 1234.0}'),
        ],
    )
    debrand.fictionalize_session_budgets(str(db))
    conn = sqlite3.connect(db)
    values = [json.loads(v) for (v,) in conn.execute("SELECT value FROM config ORDER BY config_key")]
    conn.close()
    for value in values:
        assert value["session_fee"] in debrand.FICTIONAL_SESSION_FEES, value
        assert value["participant_goal"] in debrand.FICTIONAL_PARTICIPANT_GOALS, value
    assert set(values[0]) == {"participant_goal", "session_fee"}


def test_budget_rows_keyed_by_session_type_get_fictional_figures_too(debrand, tmp_path):
    """Teen programs keep their budget under ``type_<name>``; their price and goal are as real as a session's."""
    db = tmp_path / "s.db"
    _make_session_db(
        db,
        sessions=[],
        config=[("budget", "type_scit", '{"participant_goal": 187, "session_fee": 6123}')],
    )
    debrand.fictionalize_session_budgets(str(db))
    debrand.fictionalize_session_budgets(str(db))
    conn = sqlite3.connect(db)
    (raw,) = conn.execute("SELECT value FROM config").fetchone()
    conn.close()
    value = json.loads(raw)
    assert value["session_fee"] in debrand.FICTIONAL_SESSION_FEES, value
    assert value["participant_goal"] in debrand.FICTIONAL_PARTICIPANT_GOALS, value
