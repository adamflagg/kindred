#!/usr/bin/env python3
"""De-branding for the synthetic seed (issue #1623).

Two passes:
1. ``relabel_db`` — rewrite camp-identifying NAME/description columns of the kept
   lookup tables to generic labels ("Session N", "Cabin N", "Division N", ...).
2. ``scrub_tokens`` — a final belt-and-suspenders sweep that replaces any residual
   brand token across EVERY text cell of EVERY table (data + system), so a token
   embedded somewhere the relabel pass didn't cover (config values, _params, etc.)
   cannot survive. The build-time leak scan is the proof this worked.

Two more passes move the figures a real session carries into invented ones:
``remap_session_ids`` (CampMinder session ids into the fictional range) and
``fictionalize_session_budgets`` (each session's budget fee and goal). The leak scan's
check 13 holds the artifact to both, with no list of the real values.
"""

import json
import re
import sqlite3
import zlib

from scripts.setup.synthetic.scan_leaks import (
    FICTIONAL_PARTICIPANT_GOALS,
    FICTIONAL_SESSION_FEES,
    FICTIONAL_SESSION_ID_MIN,
)

# table -> (name_column, generic_prefix). description columns (if present) are blanked.
_RELABEL: dict[str, tuple[str, str]] = {
    "camp_sessions": ("name", "Session"),
    "session_groups": ("name", "Group"),
    "divisions": ("name", "Division"),
    "bunks": ("name", "Cabin"),
    "bunk_plans": ("name", "Cabin"),
    "staff_positions": ("name", "Position"),
    "staff_program_areas": ("name", "Area"),
    "staff_org_categories": ("name", "Org"),
    "person_tag_defs": ("name", "Tag"),
}

_DESCRIPTION_COLUMNS = ("description",)


def _columns(conn: sqlite3.Connection, table: str) -> set[str]:
    return {r[1] for r in conn.execute(f"PRAGMA table_info([{table}])").fetchall()}


def _table_exists(conn: sqlite3.Connection, table: str) -> bool:
    return conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone() is not None


def relabel_db(db_path: str) -> None:
    """Rewrite camp-identifying names to generic, sequential labels (in place)."""
    conn = sqlite3.connect(db_path)
    try:
        for table, (name_col, prefix) in _RELABEL.items():
            if not _table_exists(conn, table):
                continue
            cols = _columns(conn, table)
            if name_col not in cols:
                continue
            rows = conn.execute(f"SELECT rowid FROM [{table}] ORDER BY rowid").fetchall()
            for n, (rowid,) in enumerate(rows, start=1):
                conn.execute(f"UPDATE [{table}] SET [{name_col}] = ? WHERE rowid = ?", (f"{prefix} {n}", rowid))
            for desc_col in _DESCRIPTION_COLUMNS:
                if desc_col in cols:
                    conn.execute(f"UPDATE [{table}] SET [{desc_col}] = '' WHERE [{desc_col}] != ''")
        conn.commit()
    finally:
        conn.close()


def _text_columns(conn: sqlite3.Connection, table: str) -> list[str]:
    return [
        r[1]
        for r in conn.execute(f"PRAGMA table_info([{table}])").fetchall()
        if str(r[2]).upper() in ("TEXT", "JSON", "") or "CHAR" in str(r[2]).upper()
    ]


def _all_tables(conn: sqlite3.Connection) -> list[str]:
    return [
        r[0]
        for r in conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"
        ).fetchall()
    ]


def scrub_tokens(db_path: str, replacements: list[tuple[str, str]]) -> int:
    """Replace each (token, replacement) across every text cell of every table.

    Matching is CASE-INSENSITIVE: brand tokens hide in lowercase emails/URLs
    ("info@acme.org") and uppercase shouting, which a case-sensitive SQL REPLACE
    would silently miss. ``replacements`` should be ordered longest-token-first so
    a multi-word brand ("Camp Acme") is handled before its substring ("Acme").
    Returns the number of cells actually changed (no inflation from no-op matches).
    """
    patterns = [(re.compile(re.escape(token), re.IGNORECASE), repl) for token, repl in replacements]
    conn = sqlite3.connect(db_path)
    changed = 0
    try:
        for table in _all_tables(conn):
            cols = _text_columns(conn, table)
            if not cols:
                continue
            for col in cols:
                rows = conn.execute(f"SELECT rowid, [{col}] FROM [{table}] WHERE [{col}] IS NOT NULL").fetchall()
                for rowid, value in rows:
                    original = str(value)
                    scrubbed = original
                    for pat, repl in patterns:
                        scrubbed = pat.sub(repl, scrubbed)
                    if scrubbed != original:
                        conn.execute(f"UPDATE [{table}] SET [{col}] = ? WHERE rowid = ?", (scrubbed, rowid))
                        changed += 1
        conn.commit()
    finally:
        conn.close()
    return changed


_SESSION_CONFIG_KEY_RE = re.compile(r"^(session_)?(\d+)$")


def fictional_session_id(cm_id: int) -> int:
    """The fictional stand-in for a CampMinder session id: the same last six digits, moved up into the
    fictional range, so ids keep their order and adjacency (a test that pairs a session with the next one
    still holds). Zero ("no parent") and ids already in the range are returned unchanged."""
    if cm_id <= 0 or cm_id >= FICTIONAL_SESSION_ID_MIN:
        return cm_id
    return FICTIONAL_SESSION_ID_MIN + cm_id % 1_000_000


def remap_session_ids(db_path: str) -> int:
    """Move every CampMinder session id into the fictional range, in place: ``camp_sessions.cm_id`` and
    ``parent_id``, and the session-keyed ``config`` rows (``session_<id>``, ``<id>``). One mapping for every
    table, so relations hold. Idempotent. Raises ValueError, writing nothing, when two real ids would share
    one fictional id. Returns the number of distinct ids moved."""
    conn = sqlite3.connect(db_path)
    try:
        id_cols = (
            [c for c in ("cm_id", "parent_id") if c in _columns(conn, "camp_sessions")]
            if _table_exists(conn, "camp_sessions")
            else []
        )
        has_config = _table_exists(conn, "config") and "config_key" in _columns(conn, "config")
        real: set[int] = set()
        for col in id_cols:
            real.update(int(v) for (v,) in conn.execute(f"SELECT [{col}] FROM camp_sessions") if v)
        config_rows: list[tuple[int, str, str, int]] = []
        if has_config:
            for rowid, key in conn.execute("SELECT rowid, config_key FROM config"):
                m = _SESSION_CONFIG_KEY_RE.match(str(key or ""))
                if m:
                    config_rows.append((rowid, m.group(1) or "", m.group(2), int(m.group(2))))
                    real.add(int(m.group(2)))
        mapping = {cm_id: fictional_session_id(cm_id) for cm_id in real if fictional_session_id(cm_id) != cm_id}
        targets: dict[int, int] = {}
        for cm_id, fictional in mapping.items():
            other = targets.setdefault(fictional, cm_id)
            if other != cm_id or fictional in real:
                raise ValueError(
                    "two session ids collide on one fictional id: two real ids share their last six digits"
                    " (widen fictional_session_id), or a real-id row duplicates one already remapped"
                )
        for cm_id, fictional in mapping.items():
            for col in id_cols:
                conn.execute(f"UPDATE camp_sessions SET [{col}] = ? WHERE [{col}] = ?", (fictional, cm_id))
        for rowid, prefix, _digits, cm_id in config_rows:
            if cm_id in mapping:
                conn.execute("UPDATE config SET config_key = ? WHERE rowid = ?", (f"{prefix}{mapping[cm_id]}", rowid))
        conn.commit()
        return len(mapping)
    finally:
        conn.close()


def fictionalize_session_budgets(db_path: str) -> int:
    """Give every budget row (``config`` category ``budget``: ``session_<id>``, and the teen programs'
    ``type_<name>``) an invented fee and enrolment goal, picked from the fictional ladders by the session id
    (or, for any other key, a checksum of it) so a refresh is stable. Any other key in the row is kept.
    Returns the number of rows changed."""
    conn = sqlite3.connect(db_path)
    changed = 0
    try:
        if not _table_exists(conn, "config"):
            return 0
        rows = conn.execute("SELECT rowid, config_key, value FROM config WHERE category = 'budget'").fetchall()
        for rowid, key, raw in rows:
            m = _SESSION_CONFIG_KEY_RE.match(str(key or ""))
            try:
                figures = json.loads(raw) if raw else {}
            except ValueError:
                continue
            if not isinstance(figures, dict):
                continue
            pick = int(m.group(2)) if m else zlib.crc32(str(key or "").encode())
            updated = dict(figures)
            if "session_fee" in updated:
                updated["session_fee"] = FICTIONAL_SESSION_FEES[pick % len(FICTIONAL_SESSION_FEES)]
            if "participant_goal" in updated:
                updated["participant_goal"] = FICTIONAL_PARTICIPANT_GOALS[pick % len(FICTIONAL_PARTICIPANT_GOALS)]
            if updated != figures:
                conn.execute("UPDATE config SET value = ? WHERE rowid = ?", (json.dumps(updated), rowid))
                changed += 1
        conn.commit()
        return changed
    finally:
        conn.close()
