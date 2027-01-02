#!/usr/bin/env python3
"""PII leak-proof gate for the synthetic seed artifact (issue #1623).

Scans every data-table cell of a SQLite artifact and asserts the ABSENCE of leaks:

1. ``nonempty_drop_table`` — any high-risk table that must be empty has rows.
   This is the strongest guarantee: the entire medical/financial/essay/custom-value
   PII surface is dropped wholesale, so a zero-row count proves it is gone.
2. ``bad_email_domain`` — an email-shaped value whose domain is not ``example.com``.
3. ``bad_phone`` — a phone-shaped value outside the fake ``555-0XXX`` band.
4. ``real_value_leak`` — a token from the (build-time-only) real-value denylist.
5. ``camp_token`` — a camp brand token (e.g. from the gitignored branding config).
6. ``nonempty_lodging_table`` — any table whose name starts with ``lodging_`` has rows.
   Denylist-independent and matched by name prefix (kindred#2802), so the private
   lodging registry / write-ins can never reach the artifact even if the builder's
   own emptying (kindred#2792) regresses.
7. ``nonempty_system_table`` — a PB ``_``-prefixed auth/system table that must be
   empty (no real users/emails/credentials) still has rows.
8. ``nonempty_aid_table`` — any table whose name starts with ``aid_`` has rows.
   Financial aid (campership) holds per-family awards, grants and their change
   history. Matched by prefix, denylist-independent, like check 6.
9. ``oauth_client_secret`` — an auth collection in PB's ``_collections`` still
   stores a non-empty OAuth2 ``clientSecret``. Runs in every mode: a credential
   needs no denylist to be recognised.
10. ``source_token_secret`` — an auth collection's token signing secret
   (``authToken`` and friends) equals one in the source DB. Build time only, since
   only the build has the source DB to compare against.
11. ``unreadable_auth_options`` — an auth collection's options are not a readable
   JSON object, so checks 9 and 10 cannot prove the secrets are gone. Fails closed.
12. ``nonempty_session_lineages`` — the ``session_lineages`` table has rows. Private
   lineage data (real session ids and keys); denylist-independent, named directly.
13. ``real_session_id`` — a CampMinder session id below ``FICTIONAL_SESSION_ID_MIN``, in
   ``camp_sessions.cm_id`` / ``parent_id`` or a session-keyed ``config`` row
   (``session_<id>`` / ``<id>``). ``real_session_fee`` — a budget row (any key) whose fee is
   not on ``FICTIONAL_SESSION_FEES``; ``real_session_goal`` — one whose enrolment goal is not
   on ``FICTIONAL_PARTICIPANT_GOALS``. Structural, so they run in every mode and need no
   list of the real ids or prices: the builder (``column_policy.remap_structure`` and
   ``debrand.fictionalize_session_budgets``) replaces them all.
14. ``source_id_overlap`` — a person, household or bunk-assignment id in the artifact equals a
   person or household id in the source DB (``read_people_ids``). Build time only. The artifact
   ids are read from every column ``column_policy`` classifies as a people id, every column
   named ``*person_id`` / ``*household_id``, and every ``cm_id`` / ``person_id`` /
   ``household_id`` key inside a JSON cell, so an id column the policy forgot is still caught.
15. ``foreign_statistics`` / ``free_pages`` / ``foreign_row_number`` — what SQLite keeps beside the
   cells must fit the artifact's own rows: planner statistics (``sqlite_stat*``) that ``ANALYZE`` on
   the artifact would not write, pages freed by a delete and never vacuumed, and row numbers that do
   not run from 1 to the table's row count. The builder's ``compact`` clears all three.

``policy_violations`` holds the artifact to ``column_policy`` and runs in every mode:
``unclassified_table`` (rows in a data table the policy does not list), ``unclassified_column``
(a value in a column the policy does not classify), ``unblanked_column`` (a value in a column it
classifies ``BLANK``), ``real_people_id`` (a people id outside its fictional band),
``real_structure_id`` (a CampMinder id of a session, cabin, cabin area, bunk plan, division, session
group, staff position, program area or org category outside that kind's fictional band, in a column, a
session-keyed ``config`` row or a JSON cell, or a kind whose ids do not run 1, 2, 3... from the start of
its band), and ``real_record_id`` / ``real_record_time`` (a people or structure row whose PocketBase
record id is not a made-up one or whose creation time is not ``FIXED_RECORD_TIME``, or a relation to
such a table holding an id that is not made up). The builder, ``migrate_fixture`` and this module's CLI all run it; ``scan``
itself does not, so its cell checks stay usable on tables outside the policy.

The denylist/email/phone/camp scans run over the data tables (``_``-prefixed system
tables are excluded — their schema vocabulary false-matches the name denylist). The
auth-emptiness, ``_params`` settings and ``_collections`` auth-secret checks cover the
system tables that DO matter, so the committed artifact self-verifies in CI without
the real DB.

Two modes:
- **full** (build time): denylist + camp tokens supplied from the real DB / local
  branding config (never committed) → catches real names/schools/essays directly.
- **--artifact-only** (pre-commit / CI): no real DB present, so denylist/camp tokens
  are empty; the drop-list-row-count-zero, lodging-table-row-count-zero and
  email/phone shape checks still run and catch the same content (the high-risk
  tables are simply absent).

Exit code is non-zero if any violation is found.
"""

import argparse
import json
import re
import sqlite3
import sys
from collections import Counter
from collections.abc import Iterator, Set
from contextlib import closing
from dataclasses import dataclass

from scripts.setup.synthetic import column_policy

# ---------------------------------------------------------------------------
# Policy constants
# ---------------------------------------------------------------------------

ALLOWED_EMAIL_DOMAIN = "example.com"
# Fake phones are minted as ``555-0XXX`` (see anonymizer). Anything else is a leak.
ALLOWED_PHONE_RE = re.compile(r"^555-0\d{3}$")

# High-risk tables that the subset builder empties wholesale. NONE are read by any
# requires_pb_db test, so the artifact must contain zero rows for each. Mirrors the
# design's emptyTables list (docs/plans/issue-1623-synthetic-seed-design.md).
DROP_LIST_TABLES: tuple[str, ...] = (
    "bunk_requests",
    "original_bunk_requests",
    "debug_pipeline_summary",
    "debug_pipeline_traces",
    "debug_pipeline_runs",
    "debug_parse_results",
    "solver_runs",
    "saved_scenarios",
    "financial_aid_applications",
    "financial_transactions",
    "financial_categories",
    "payment_methods",
    "quest_registrations",
    "family_camp_adults",
    "family_camp_medical",
    "family_camp_registrations",
    "staff",
    "staff_applications",
    "staff_vehicle_info",
    "staff_skills",
    "person_custom_values",
    "household_custom_values",
    # Dropped from the schema by migration 1500000299; stays here for the reason given at camper_history below.
    "household_demographics",
    "custom_field_defs",
    "person_tag_defs",
    "camper_dietary",
    "camper_transportation",
    # camper_history was dropped from the schema in kindred#2366 (migration
    # 1500000157), but this entry MUST stay: build_synthetic_db copies the real
    # data.db and never runs migrations, so any prod snapshot captured before that
    # migration is applied still carries the table with ~36.7k real camper rows.
    # Deleting this line as a "dead reference" would let them into the artifact.
    "camper_history",
    "normalized_mappings",
    "geo_overrides",
    "locked_groups",
    "locked_group_members",
    "bunk_assignments_draft",
    "bunk_request_sources",
    "sheets_workbooks",
    "enrollment_snapshots",
    # Adult-weekend Jotform pull (kindred#2759, migration 1500000180). Stores every
    # answered question generically -- names, medical, emergency contacts -- with no
    # PHI gate or allowlist, so a surviving row is a real leak. Unlike lodging_*,
    # these are NOT prefix-discovered, so they must be listed explicitly here for
    # both halves of the gate: build_synthetic_db's _empty_tables(conn,
    # scan_leaks.DROP_LIST_TABLES) wipes them, and the scan below fails loud if any
    # row ever survives into the committed artifact.
    "jotform_forms",
    "jotform_submissions",
    "jotform_answers",
    # Board notes (1500000189): staff free text about real people. Plan-only
    # rows would also dangle, since saved_scenarios is emptied above.
    "subject_notes",
    # Pre-Check's "Leave both" (1500000307): two real campers and the staff member's name.
    "left_pairs",
)

# PB ``_``-prefixed auth/system tables that must hold zero rows in the artifact (no
# real users, emails, or credentials). _data_tables() excludes ``_``-prefixed tables
# from the cell scans (their schema vocabulary false-matches the name denylist), so the
# gate asserts these are empty explicitly — otherwise a scrubbing regression that left
# real superusers/auth rows would slip past the standing CI/pre-commit gate.
MUST_BE_EMPTY_SYSTEM: tuple[str, ...] = (
    "users",
    "user_roles",
    "_superusers",
    "_externalAuths",
    "_authOrigins",
    "_mfas",
    "_otps",
)

# Find email- and phone-shaped substrings inside any cell value (incl. JSON text).
_EMAIL_RE = re.compile(r"[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}")
_PHONE_RE = re.compile(r"(?<!\d)(?:\(\d{3}\)\s*|\d{3}[-.\s])?\d{3}[-.\s]\d{4}(?!\d)")

# Fictional CampMinder session ids start here. Real session ids are far below it, so any session id
# under it in the artifact came from real data (check 13).
FICTIONAL_SESSION_ID_MIN = column_policy.STRUCTURE_BANDS[column_policy.SESSION_ID]
# The only fees and goals a session budget row may carry in the artifact: round, invented figures,
# never a real session's price or enrolment goal.
FICTIONAL_SESSION_FEES: tuple[int, ...] = (4000, 4500, 5000, 5500, 6000)
FICTIONAL_PARTICIPANT_GOALS: tuple[int, ...] = (50, 75, 100, 125, 150)

# Denylist tokens shorter than this are ignored (too generic / false-positive prone).
_MIN_DENY_TOKEN_LEN = 3

# Tables classified non-PII by the #1623 inventory: admin config knobs (free-text
# descriptions / metadata) and RBAC role labels. They hold NO camper data, so the
# real-name denylist would only false-match generic English prose ("grade", "delay",
# "time"). The camp-token, email/phone-shape, and drop-list checks STILL run on them.
_NAME_SCAN_EXCLUDE = frozenset({"config", "config_sections", "roles"})

# Non-identifying noise tokens excluded from the denylist. A 28k-name denylist
# inevitably contains common English words (a real school "First Hebrew", a camper
# "Summer"); those words also appear in our OWN generic output (relabeled "Area N",
# pronoun columns, regenerated parent_names JSON keys, t-shirt sizes), so matching
# them produces false leaks. Excluding them is safe: the columns that carry real
# names are anonymized outright, and the drop-list removes the free-text tables.
_STOPWORD_TOKENS = frozenset(
    {
        # email / URL scaffolding
        "com",
        "org",
        "net",
        "edu",
        "gov",
        "www",
        "http",
        "https",
        "mailto",
        "gmail",
        "yahoo",
        "hotmail",
        "outlook",
        "icloud",
        "aol",
        "comcast",
        "example",
        # pronouns (gender_pronoun_name column)
        "she",
        "her",
        "hers",
        "herself",
        "him",
        "his",
        "himself",
        "they",
        "them",
        "their",
        "theirs",
        "themselves",
        # structural / JSON keys we generate
        "first",
        "last",
        "primary",
        "parent",
        "relationship",
        "name",
        "none",
        "null",
        "true",
        "false",
        "item",
        "type",
        "value",
        # generic relabel words we mint
        "session",
        "group",
        "division",
        "cabin",
        "position",
        "area",
        "tag",
        "returner",
        # t-shirt / size / generic attributes
        "adult",
        "youth",
        "small",
        "medium",
        "large",
        "child",
        # minted labels (households greeting -> "The X Family")
        "family",
        # enrollment status enums (attendees.status)
        "enrolled",
        "cancelled",
        "canceled",
        "waitlist",
        "waitlisted",
        "pending",
        "withdrawn",
        "declined",
        "active",
        "inactive",
        "confirmed",
        "registered",
        "complete",
        "completed",
        "incomplete",
        # session_type enums (camp_sessions.session_type) — needed by tests, controlled vocab
        "main",
        "embedded",
        "quest",
        "teen",
        "hebrew",
        "school",
        "scit",
        "tli",
        "bmitzvah",
        "other",
        "residential",
        # grade ordinals (persons.grade_name, CampMinder's fixed vocabulary: "1st" .. "12th+")
        *(f"{n}th" for n in range(4, 13)),
        "1st",
        "2nd",
        "3rd",
        # very common stopwords
        "the",
        "and",
        "for",
        "with",
        "camp",
    }
)


@dataclass(frozen=True)
class Violation:
    category: str
    table: str
    detail: str

    def __str__(self) -> str:  # pragma: no cover - cosmetic
        return f"[{self.category}] {self.table}: {self.detail}"


def _data_tables(conn: sqlite3.Connection) -> list[str]:
    rows = conn.execute(
        "SELECT name FROM sqlite_master WHERE type='table' "
        "AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_%' ESCAPE '\\' "
        "ORDER BY name"
    ).fetchall()
    return [r[0] for r in rows]


def _table_exists(conn: sqlite3.Connection, table: str) -> bool:
    return conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone() is not None


_WORD_SPLIT_RE = re.compile(r"[^a-z0-9]+")


def _denylist_token_set(denylist: list[str] | None) -> set[str]:
    """Split denylist entries into a set of whole-word, case-folded tokens.

    Set membership against each cell's tokenized words is O(words) per cell —
    far faster than per-token regex when the denylist has tens of thousands of
    real names/schools (build-time use), while staying whole-word (no substring
    false positives like 'sam' inside 'samuel')."""
    tokens: set[str] = set()
    for entry in denylist or []:
        if entry is None:
            continue
        for tok in _WORD_SPLIT_RE.split(str(entry).casefold()):
            if len(tok) >= _MIN_DENY_TOKEN_LEN and not tok.isdigit() and tok not in _STOPWORD_TOKENS:
                tokens.add(tok)
    return tokens


def _iter_cells(conn: sqlite3.Connection, table: str) -> Iterator[tuple[str, str]]:
    """Yield (column, value_str) for every non-empty cell in a table."""
    cols = [r[1] for r in conn.execute(f"PRAGMA table_info([{table}])").fetchall()]
    if not cols:
        return
    for row in conn.execute(f"SELECT * FROM [{table}]"):
        for col, val in zip(cols, row, strict=True):
            if val is None:
                continue
            s = str(val)
            if s:
                yield col, s


def _auth_collection_options(conn: sqlite3.Connection) -> Iterator[tuple[str, object]]:
    """Yield (collection name, parsed options) for every auth collection in
    ``_collections``. Options that are not a JSON object (invalid JSON, or valid JSON
    of another shape such as a double-encoded string) are yielded as ``None``."""
    if not _table_exists(conn, "_collections"):
        return
    for name, raw in conn.execute("SELECT name, options FROM _collections WHERE type='auth'"):
        try:
            options = json.loads(raw) if raw else {}
        except TypeError, ValueError:
            options = None
        yield str(name), options if isinstance(options, dict) else None


def _client_secret_paths(node: object, path: str = "options") -> Iterator[str]:
    """JSON paths of every non-empty ``clientSecret`` anywhere inside ``node``.

    Walks the whole options object rather than only ``oauth2.providers`` so a
    secret moved by a future PocketBase layout change is still caught."""
    if isinstance(node, dict):
        for key, value in node.items():
            child = f"{path}.{key}"
            if key == "clientSecret" and value:
                yield child
            else:
                yield from _client_secret_paths(value, child)
    elif isinstance(node, list):
        for i, value in enumerate(node):
            yield from _client_secret_paths(value, f"{path}[{i}]")


def token_option_keys(options: object) -> list[str]:
    """Keys of the token configs in an auth collection's options.

    PocketBase keeps each token kind's signing secret at the top level of
    ``_collections.options`` (``{"authToken": {"secret": ..., "duration": ...}, ...}``),
    and whoever holds one can sign tokens of that kind for the environment the DB
    came from. They are found by shape, any top-level object holding ``secret``,
    rather than by a fixed list of names, so a token kind added by a later
    PocketBase release is still scrubbed and scanned."""
    if not isinstance(options, dict):
        return []
    return [key for key, value in options.items() if isinstance(value, dict) and "secret" in value]


def _token_secrets(options: object) -> Iterator[tuple[str, str]]:
    """(token key, secret) for each non-empty token signing secret in ``options``."""
    if not isinstance(options, dict):
        return
    for key in token_option_keys(options):
        secret = options[key]["secret"]
        if isinstance(secret, str) and secret:
            yield key, secret


def read_auth_token_secrets(db_path: str) -> frozenset[str]:
    """Every token signing secret held by the auth collections of the DB at
    ``db_path``, opened read-only. Used at build time to prove none of the source
    DB's secrets reached the artifact."""
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    try:
        return frozenset(secret for _, opts in _auth_collection_options(conn) for _, secret in _token_secrets(opts))
    finally:
        conn.close()


def auth_collection_violations(
    conn: sqlite3.Connection, source_token_secrets: Set[str] = frozenset()
) -> list[Violation]:
    """Checks 9-11 over ``_collections``. A detail names the collection and the
    field, never the secret value, so a failing scan log leaks nothing."""
    violations: list[Violation] = []
    for name, opts in _auth_collection_options(conn):
        if opts is None:
            violations.append(
                Violation("unreadable_auth_options", "_collections", f"{name}: options are not a JSON object")
            )
            continue
        for path in _client_secret_paths(opts):
            violations.append(Violation("oauth_client_secret", "_collections", f"{name}: non-empty {path}"))
        for key, secret in _token_secrets(opts):
            if secret in source_token_secrets:
                violations.append(
                    Violation(
                        "source_token_secret", "_collections", f"{name}: {key} token secret copied from source DB"
                    )
                )
    return violations


def _as_int(value: object) -> int | None:
    try:
        return int(float(str(value)))
    except ValueError:
        return None


def session_figure_violations(conn: sqlite3.Connection, present: Set[str]) -> list[Violation]:
    """Check 13. A detail names where the figure sits, never the figure itself."""
    violations: list[Violation] = []
    if "camp_sessions" in present:
        cols = {r[1] for r in conn.execute("PRAGMA table_info([camp_sessions])")}
        for col in ("cm_id", "parent_id"):
            if col not in cols:
                continue
            (n,) = conn.execute(
                f"SELECT count(*) FROM camp_sessions WHERE [{col}] > 0 AND [{col}] < ?", (FICTIONAL_SESSION_ID_MIN,)
            ).fetchone()
            if n:
                violations.append(
                    Violation("real_session_id", "camp_sessions", f"{col}: {n} id(s) below the fictional range")
                )
    if "config" in present:
        cols = {r[1] for r in conn.execute("PRAGMA table_info([config])")}
        if {"config_key", "category", "value"} <= cols:
            for category, key, value in conn.execute("SELECT category, config_key, value FROM config"):
                m = column_policy.SESSION_CONFIG_KEY_RE.match(str(key or ""))
                if m is not None and int(m.group(2)) < FICTIONAL_SESSION_ID_MIN:
                    violations.append(
                        Violation("real_session_id", "config", f"{category}: a session-keyed row below the range")
                    )
                # Every budget row, whatever its key: teen programs are budgeted under ``type_<name>``.
                if category != "budget":
                    continue
                try:
                    figures = json.loads(value) if value else {}
                except TypeError, ValueError:
                    figures = {}
                if not isinstance(figures, dict):
                    figures = {}
                fee = figures.get("session_fee")
                if fee is not None and _as_int(fee) not in FICTIONAL_SESSION_FEES:
                    violations.append(Violation("real_session_fee", "config", "budget: a fee off the fictional ladder"))
                goal = figures.get("participant_goal")
                if goal is not None and _as_int(goal) not in FICTIONAL_PARTICIPANT_GOALS:
                    violations.append(
                        Violation("real_session_goal", "config", "budget: a goal off the fictional ladder")
                    )
    return violations


_PEOPLE_JSON_KEYS = frozenset({"cm_id", "person_id", "household_id"})


def _json_people_ids(node: object) -> Iterator[int]:
    """Every integer under a ``cm_id`` / ``person_id`` / ``household_id`` key, at any depth."""
    if isinstance(node, dict):
        for key, value in node.items():
            if key in _PEOPLE_JSON_KEYS and isinstance(value, int | float | str) and _as_int(value):
                yield int(_as_int(value) or 0)
            else:
                yield from _json_people_ids(value)
    elif isinstance(node, list):
        for value in node:
            yield from _json_people_ids(value)


def _cell_json_people_ids(value: object) -> Iterator[int]:
    if not isinstance(value, str) or value[:1] not in ("[", "{"):
        return
    try:
        parsed = json.loads(value)
    except ValueError:
        return
    yield from _json_people_ids(parsed)


def read_people_ids(db_path: str) -> frozenset[int]:
    """Every CampMinder person and household id in the DB at ``db_path``, opened read-only:
    persons, households, attendees and bunk assignments, and the ids inside the persons'
    relatives and the households' adults. Used at build time to prove none reached the artifact."""
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    ids: set[int] = set()
    try:
        present = set(_data_tables(conn))
        for table, cols in (
            ("persons", ("cm_id", "household_id")),
            ("households", ("cm_id",)),
            ("attendees", ("person_id",)),
            ("bunk_assignments", ("cm_id",)),
        ):
            if table not in present:
                continue
            have = {r[1] for r in conn.execute(f"PRAGMA table_info([{table}])")}
            for col in cols:
                if col in have:
                    ids.update(int(v) for (v,) in conn.execute(f"SELECT DISTINCT [{col}] FROM [{table}]") if v)
        for table, col in (("persons", "relatives"), ("households", "aid_adults")):
            if table in present and col in {r[1] for r in conn.execute(f"PRAGMA table_info([{table}])")}:
                for (raw,) in conn.execute(f"SELECT [{col}] FROM [{table}]"):
                    ids.update(_cell_json_people_ids(raw))
    finally:
        conn.close()
    ids.discard(0)
    return frozenset(ids)


def _people_id_columns(conn: sqlite3.Connection, present: Set[str]) -> list[tuple[str, str]]:
    """The policy's people-id columns, plus any column named like one, in any data table."""
    cols = {(t, c) for t, c, _ in column_policy.id_columns(conn)}
    for table in present:
        for (col,) in ((r[1],) for r in conn.execute(f"PRAGMA table_info([{table}])")):
            if col.endswith(("person_id", "household_id")):
                cols.add((table, col))
    return sorted(cols)


def source_id_overlap_violations(
    conn: sqlite3.Connection, present: Set[str], source_people_ids: Set[int]
) -> list[Violation]:
    """Check 14. A detail names the column and a count, never an id."""
    violations: list[Violation] = []
    for table, col in _people_id_columns(conn, present):
        hits = sum(1 for (v,) in conn.execute(f"SELECT [{col}] FROM [{table}]") if _as_int(v) in source_people_ids)
        if hits:
            violations.append(
                Violation("source_id_overlap", table, f"{col}: {hits} id(s) equal a source DB person/household id")
            )
    for table in sorted(present):
        hits_by_col: dict[str, int] = {}
        for col, value in _iter_cells(conn, table):
            n = sum(1 for i in _cell_json_people_ids(value) if i in source_people_ids)
            if n:
                hits_by_col[col] = hits_by_col.get(col, 0) + n
        for col, n in sorted(hits_by_col.items()):
            violations.append(
                Violation("source_id_overlap", table, f"{col} (JSON): {n} id(s) equal a source DB person/household id")
            )
    return violations


def statistics_tables(conn: sqlite3.Connection) -> list[str]:
    """SQLite's planner statistics tables: ``sqlite_stat1``, and ``sqlite_stat4`` with its sample values."""
    return [
        name
        for (name,) in conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'sqlite\\_stat%' ESCAPE '\\' ORDER BY name"
        )
    ]


def numbered_tables(conn: sqlite3.Connection) -> list[str]:
    """Tables whose row number (``rowid``) SQLite assigns by itself. ``WITHOUT ROWID`` tables have
    none, and an ``INTEGER PRIMARY KEY`` is the row number under another name, so it is content."""
    tables = []
    for _, name, kind, _, without_rowid, _ in conn.execute("PRAGMA main.table_list").fetchall():
        if kind != "table" or without_rowid or name.startswith("sqlite_"):
            continue
        keys = [col_type for _, _, col_type, _, _, pk in conn.execute(f"PRAGMA table_info([{name}])") if pk]
        if len(keys) != 1 or keys[0].upper() != "INTEGER":
            tables.append(name)
    return sorted(tables)


def _statistics(conn: sqlite3.Connection) -> Counter[tuple[str, tuple[object, ...]]]:
    return Counter((t, tuple(row)) for t in statistics_tables(conn) for row in conn.execute(f"SELECT * FROM [{t}]"))


def leftover_violations(conn: sqlite3.Connection) -> list[Violation]:
    """Check 15. Structural, so it runs in every mode. A detail never shows a statistic or a sample."""
    violations: list[Violation] = []
    found = _statistics(conn)
    if found:
        # Analysed in a copy: the scan must not write to the artifact. A build without sqlite_stat4
        # support explains none of its rows, which then fail.
        with closing(sqlite3.connect(":memory:")) as own:
            conn.backup(own)
            for table in statistics_tables(own):
                own.execute(f"DROP TABLE [{table}]")
            own.execute("ANALYZE")
            foreign = found - _statistics(own)
        for (table, statistics), n in sorted(Counter((str(row[0]), t) for t, row in foreign.elements()).items()):
            violations.append(
                Violation("foreign_statistics", table, f"{statistics}: {n} row(s) do not fit the table's own rows")
            )
    (free,) = conn.execute("PRAGMA freelist_count").fetchone()
    if free:
        violations.append(Violation("free_pages", "(file)", f"{free} freed page(s) not vacuumed"))
    for table in numbered_tables(conn):
        rows, low, high = conn.execute(f"SELECT count(*), min(rowid), max(rowid) FROM [{table}]").fetchone()
        if rows and (low, high) != (1, rows):
            violations.append(Violation("foreign_row_number", table, "row numbers do not run from 1 to the row count"))
    return violations


def policy_violations(conn: sqlite3.Connection) -> list[Violation]:
    """The artifact follows ``column_policy``: no rows in an unlisted data table, no value in an
    unclassified or ``BLANK`` column, and every people and structure id a made-up one. Structural, so it needs
    no source DB. A detail names the table and column, never a value."""
    violations: list[Violation] = []
    for table in column_policy.data_tables(conn):
        policy = column_policy.TABLE_POLICY.get(table)
        if policy is None:
            (n,) = conn.execute(f"SELECT count(*) FROM [{table}]").fetchone()
            if n:
                violations.append(Violation("unclassified_table", table, f"{n} row(s) in a table no policy lists"))
            continue
        for col, default in column_policy.columns_with_defaults(conn, table):
            disposition = policy.get(col)
            if disposition not in (None, column_policy.BLANK):
                continue
            blank = column_policy.blank_sql(default)
            (n,) = conn.execute(
                f"SELECT count(*) FROM [{table}] WHERE NOT ([{col}] IS NULL OR [{col}] = '' OR [{col}] = 0 "
                f"OR [{col}] IN ('[]', '{{}}', 'null') OR [{col}] IS {blank})"
            ).fetchone()
            if not n:
                continue
            if disposition is None:
                violations.append(
                    Violation("unclassified_column", table, f"{col}: {n} value(s) in a column no policy classifies")
                )
            else:
                violations.append(Violation("unblanked_column", table, f"{col}: {n} value(s) in a column kept blank"))
    for table, col, kind in column_policy.id_columns(conn):
        low = column_policy.ID_BANDS[kind]
        (n,) = conn.execute(
            f"SELECT count(*) FROM [{table}] WHERE [{col}] != 0 AND ([{col}] < ? OR [{col}] >= ?)",
            (low, low + column_policy.ID_BAND_SIZE),
        ).fetchone()
        if n:
            violations.append(Violation("real_people_id", table, f"{col}: {n} id(s) outside the fictional band"))
    violations.extend(_structure_id_violations(conn))
    present = set(column_policy.data_tables(conn))
    for table in (*column_policy.PEOPLE_TABLES, *column_policy.STRUCTURE_TABLES):
        if table not in present:
            continue
        n = sum(1 for (i,) in conn.execute(f"SELECT id FROM [{table}]") if not _is_made_up_record_id(table, str(i)))
        if n:
            violations.append(Violation("real_record_id", table, f"id: {n} record id(s) not re-keyed"))
        # Only ``created``: a migration that saves a row bumps ``updated`` to the day it ran,
        # which is no key back to the source.
        if "created" in {c for c, _ in column_policy.columns_with_defaults(conn, table)}:
            (n,) = conn.execute(
                f"SELECT count(*) FROM [{table}] WHERE created != ?", (column_policy.FIXED_RECORD_TIME,)
            ).fetchone()
            if n:
                violations.append(Violation("real_record_time", table, f"created: {n} source creation time(s) kept"))
    violations.extend(_relation_record_violations(conn, present))
    return violations


# The JSON keys that name a CampMinder structure id, or a list of them, each with its kind. The artifact keeps no JSON cell
# holding one today; one a later column brings must be made up before it ships.
_STRUCTURE_JSON_KEYS: dict[str, str] = {
    f"{kind.removesuffix('_id')}{suffix}": kind
    for kind in column_policy.STRUCTURE_BANDS
    for suffix in ("_id", "_ids", "_cm_id", "_cm_ids")
}


def _json_structure_ids(node: object) -> Iterator[tuple[str, int]]:
    """(kind, id) for each number under a structure-id key, alone or in a list, at any depth."""
    if isinstance(node, dict):
        for key, value in node.items():
            kind = _STRUCTURE_JSON_KEYS.get(str(key))
            if kind is not None:
                for item in value if isinstance(value, list) else [value]:
                    if number := _as_int(item):
                        yield kind, number
            yield from _json_structure_ids(value)
    elif isinstance(node, list):
        for value in node:
            yield from _json_structure_ids(value)


def _structure_id_violations(conn: sqlite3.Connection) -> list[Violation]:
    """``real_structure_id``. A detail names the place, the kind and a count, never an id."""

    def outside(kind: str, value: int) -> bool:
        low = column_policy.STRUCTURE_BANDS[kind]
        return value != 0 and not low < value < low + column_policy.STRUCTURE_BAND_SIZE

    found: Counter[tuple[str, str, str]] = Counter()
    for table, col, kind in column_policy.structure_id_columns(conn):
        for (value,) in conn.execute(f"SELECT [{col}] FROM [{table}]"):
            found[table, col, kind] += outside(kind, _as_int(value) or 0)
    for _, _, cm_id in column_policy.session_config_rows(conn):
        found["config", "config_key", column_policy.SESSION_ID] += outside(column_policy.SESSION_ID, cm_id)
    for table in column_policy.data_tables(conn):
        for col, cell in _iter_cells(conn, table):
            if cell[0] not in "[{":
                continue
            try:
                parsed = json.loads(cell)
            except ValueError:
                continue
            for kind, number in _json_structure_ids(parsed):
                found[table, f"{col} (JSON)", kind] += outside(kind, number)
    violations = [
        Violation("real_structure_id", table, f"{col}: {n} {kind}(s) outside the fictional band")
        for (table, col, kind), n in sorted(found.items())
        if n
    ]
    for kind, ids in column_policy.structure_ids(conn).items():
        made_up = {i for i in ids if not outside(kind, i)}
        low = column_policy.STRUCTURE_BANDS[kind]
        if made_up != set(range(low + 1, low + 1 + len(made_up))):
            violations.append(Violation("real_structure_id", "(ids)", f"{kind}s do not run 1, 2, 3... in their band"))
    return violations


def _is_made_up_record_id(table: str, record_id: str) -> bool:
    if table in column_policy.STRUCTURE_TABLES:
        return column_policy.is_structure_record_id(table, record_id)
    return record_id.startswith(column_policy.RECORD_ID_PREFIX)


def _relation_record_violations(conn: sqlite3.Connection, present: set[str]) -> list[Violation]:
    """Every relation to a people or structure table holds made-up ids only, including one naming a row the
    artifact does not hold. Needs ``_collections`` to know the relations; a DB without it has none."""
    if "_collections" not in {n for (n,) in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}:
        return []
    rekeyed = {*column_policy.PEOPLE_TABLES, *column_policy.STRUCTURE_TABLES}
    violations: list[Violation] = []
    for table, col, target in column_policy.relation_columns(conn):
        if target not in rekeyed or table not in present:
            continue
        if col not in {c for c, _ in column_policy.columns_with_defaults(conn, table)}:
            continue
        n = 0
        for (value,) in conn.execute(f"SELECT [{col}] FROM [{table}] WHERE [{col}] != ''"):
            n += sum(1 for i in column_policy.relation_record_ids(value) if not _is_made_up_record_id(target, i))
        if n:
            violations.append(Violation("real_record_id", table, f"{col}: {n} relation value(s) not re-keyed"))
    return violations


def scan(
    db_path: str,
    *,
    denylist: list[str] | None = None,
    drop_list: tuple[str, ...] | list[str] = DROP_LIST_TABLES,
    camp_tokens: list[str] | None = None,
    name_scan_exclude: frozenset[str] = _NAME_SCAN_EXCLUDE,
    source_token_secrets: Set[str] = frozenset(),
    source_people_ids: Set[int] = frozenset(),
) -> list[Violation]:
    """Return every leak Violation found in the artifact at ``db_path`` (empty == clean).

    ``source_token_secrets`` (build time, from ``read_auth_token_secrets`` on the
    source DB) turns on check 10; checks 9 and 11 always run. ``source_people_ids``
    (build time, from ``read_people_ids``) turns on check 14."""
    violations: list[Violation] = []
    deny_tokens = _denylist_token_set(denylist)
    camp_lower = [t.casefold() for t in (camp_tokens or []) if t]

    conn = sqlite3.connect(db_path)
    try:
        present = set(_data_tables(conn))

        # 1. drop-list tables must be empty
        for table in drop_list:
            if table not in present:
                continue
            (n,) = conn.execute(f"SELECT count(*) FROM [{table}]").fetchone()
            if n:
                violations.append(Violation("nonempty_drop_table", table, f"{n} row(s) in dropped table"))

        # 6. every lodging_* table must be empty (kindred#2802). Denylist-independent
        # and matched by NAME PREFIX rather than a fixed list, mirroring the system-table
        # check below: a --artifact-only run (empty denylist, no real DB) must still catch
        # a regression that lets a real cabin name / write-in reach the artifact, and a
        # newly added lodging_* table is covered automatically. Deliberately NOT folded
        # into DROP_LIST_TABLES — build_synthetic_db empties these tables directly, and
        # putting them on the drop list too would fail this gate the moment #2773 starts
        # fabricating fictional lodging rows on purpose (that will need a narrow, tested
        # exemption here, not removal of this check).
        for table in sorted(present):
            if not table.startswith("lodging_"):
                continue
            (n,) = conn.execute(f"SELECT count(*) FROM [{table}]").fetchone()
            if n:
                violations.append(Violation("nonempty_lodging_table", table, f"{n} row(s) in lodging table"))

        # 12. session_lineages must be empty. Private lineage rows (real session ids
        # and keys) are staff's links, in every copy of a real database; the builder
        # empties the table directly, and this gate catches a regression in --artifact-only
        # mode with no denylist. Not on DROP_LIST_TABLES, same reasoning as check 6.
        if "session_lineages" in present:
            (n,) = conn.execute("SELECT count(*) FROM [session_lineages]").fetchone()
            if n:
                violations.append(
                    Violation("nonempty_session_lineages", "session_lineages", f"{n} row(s) in lineage table")
                )

        # 13. session ids and session fees are fictional (structural; every mode).
        violations.extend(session_figure_violations(conn, present))

        # 8. every aid_* table must be empty (campership SP2). Same shape and
        # reasoning as check 6: prefix-matched so a future aid_ table is covered,
        # and it runs in --artifact-only mode with no denylist. Case-insensitive
        # match, matching the Go guard and SQL LIKE.
        for table in sorted(present):
            if not table.lower().startswith("aid_"):
                continue
            (n,) = conn.execute(f"SELECT count(*) FROM [{table}]").fetchone()
            if n:
                violations.append(Violation("nonempty_aid_table", table, f"{n} row(s) in financial aid table"))

        # 14. no people id copied from the source DB (build time).
        if source_people_ids:
            violations.extend(source_id_overlap_violations(conn, present, source_people_ids))

        # 2-5. cell-level scans across every surviving table
        for table in present:
            for col, value in _iter_cells(conn, table):
                for m in _EMAIL_RE.finditer(value):
                    domain = m.group(0).rsplit("@", 1)[-1].casefold()
                    if domain != ALLOWED_EMAIL_DOMAIN:
                        violations.append(Violation("bad_email_domain", table, f"{col}: domain {domain!r}"))
                for m in _PHONE_RE.finditer(value):
                    token = m.group(0).strip()
                    if not ALLOWED_PHONE_RE.match(token):
                        violations.append(Violation("bad_phone", table, f"{col}: phone {token!r}"))
                folded = value.casefold()
                if deny_tokens and table not in name_scan_exclude:
                    hits = deny_tokens.intersection(_WORD_SPLIT_RE.split(folded))
                    if hits:
                        violations.append(Violation("real_value_leak", table, f"{col}: matched {sorted(hits)[:3]}"))
                for tok in camp_lower:
                    if tok in folded:
                        violations.append(Violation("camp_token", table, f"{col}: matched camp token"))

        # 7. system tables: _data_tables() skips ``_``-prefixed tables (schema vocab
        # false-matches the name denylist), so check the two things that DO matter here:
        #   - auth/system tables hold no rows (no real users/emails/credentials)
        #   - _params settings carry no real email domain or camp brand token
        for table in MUST_BE_EMPTY_SYSTEM:
            if not _table_exists(conn, table):
                continue
            (n,) = conn.execute(f"SELECT count(*) FROM [{table}]").fetchone()
            if n:
                violations.append(Violation("nonempty_system_table", table, f"{n} row(s) in system table"))
        if _table_exists(conn, "_params"):
            for col, value in _iter_cells(conn, "_params"):
                for m in _EMAIL_RE.finditer(value):
                    domain = m.group(0).rsplit("@", 1)[-1].casefold()
                    if domain != ALLOWED_EMAIL_DOMAIN:
                        violations.append(Violation("bad_email_domain", "_params", f"{col}: domain {domain!r}"))
                folded = value.casefold()
                for tok in camp_lower:
                    if tok in folded:
                        violations.append(Violation("camp_token", "_params", f"{col}: matched camp token"))

        # 9-11. _collections auth options: no OAuth2 client secret, no token secret
        # shared with the source DB, and options readable enough to prove both.
        violations.extend(auth_collection_violations(conn, source_token_secrets))

        # 15. what SQLite keeps beside the cells fits the rows.
        violations.extend(leftover_violations(conn))
    finally:
        conn.close()
    return violations


def main(argv: list[str] | None = None) -> int:  # pragma: no cover - CLI wiring
    parser = argparse.ArgumentParser(description="Scan a synthetic artifact for PII leaks.")
    parser.add_argument("--artifact", required=True, help="Path to the SQLite artifact to scan.")
    parser.add_argument(
        "--artifact-only",
        action="store_true",
        help="CI/pre-commit mode: shape + drop-list checks only (no real-value denylist).",
    )
    parser.add_argument("--real-db", help="Real DB to derive the name/school denylist (build-time).")
    parser.add_argument("--branding", help="branding.local.json to derive the camp token (build-time).")
    args = parser.parse_args(argv)

    denylist: list[str] | None = None
    camp_tokens: list[str] | None = None
    source_token_secrets: frozenset[str] = frozenset()
    source_people_ids: frozenset[int] = frozenset()
    if not args.artifact_only:
        if args.real_db:
            denylist = build_denylist_from_db(args.real_db)
            source_token_secrets = read_auth_token_secrets(args.real_db)
            source_people_ids = read_people_ids(args.real_db)
        if args.branding:
            camp_tokens = build_camp_tokens(args.branding)

    violations = scan(
        args.artifact,
        denylist=denylist,
        camp_tokens=camp_tokens,
        source_token_secrets=source_token_secrets,
        source_people_ids=source_people_ids,
    )
    conn = sqlite3.connect(args.artifact)
    try:
        violations.extend(policy_violations(conn))
    finally:
        conn.close()
    if violations:
        print(f"LEAK SCAN FAILED — {len(violations)} violation(s):", file=sys.stderr)
        for v in violations:
            print(f"  {v}", file=sys.stderr)
        return 1
    print("LEAK SCAN PASSED — no PII leaks detected.")
    return 0


def build_denylist_from_db(real_db: str) -> list[str]:  # pragma: no cover - build-time only
    """Collect real name/school/congregation tokens from the real DB (never committed)."""
    conn = sqlite3.connect(real_db)
    values: set[str] = set()
    try:
        cols = [
            ("persons", ("first_name", "last_name", "preferred_name", "school", "normalized_congregation")),
            ("households", ("greeting",)),
        ]
        for table, fields in cols:
            present = {r[1] for r in conn.execute(f"PRAGMA table_info([{table}])").fetchall()}
            usable = [f for f in fields if f in present]
            if not usable:
                continue
            sel = ", ".join(f"[{f}]" for f in usable)
            for row in conn.execute(f"SELECT {sel} FROM [{table}]"):
                for v in row:
                    if v:
                        values.add(str(v))
        # households.aid_adults names adults who are never persons rows, so the persons columns above
        # cannot cover them; without this the anonymizer's _fake_aid_adults would be their only guard.
        if "aid_adults" in {r[1] for r in conn.execute("PRAGMA table_info([households])").fetchall()}:
            for (raw,) in conn.execute("SELECT [aid_adults] FROM [households]"):
                values.update(_aid_adult_names(raw))
    finally:
        conn.close()
    return sorted(values)


def _aid_adult_names(raw: object) -> list[str]:
    """The first, last and preferred names in one households.aid_adults value; [] when it is not a list of objects."""
    try:
        adults = json.loads(str(raw)) if raw else []
    except ValueError:
        return []
    if not isinstance(adults, list):
        return []
    return [
        str(adult[key])
        for adult in adults
        if isinstance(adult, dict)
        for key in ("first", "last", "preferred")
        if adult.get(key)
    ]


def build_camp_tokens(branding_path: str) -> list[str]:  # pragma: no cover - build-time only
    """Extract the camp brand token(s) from the (gitignored) branding config."""
    with open(branding_path) as fh:
        data = json.load(fh)
    tokens: set[str] = set()
    for key in (
        "camp_name",
        "camp_name_short",
        "camp_short_name",
        "sso_display_name",
        "organization_name",
        "page_title",
    ):
        val = data.get(key)
        if isinstance(val, str) and val.strip():
            # Keep DISTINCTIVE whole strings only — splitting into words yields generic
            # tokens ("Camp", "Dashboard", "SSO") that false-match schema/table names.
            tokens.add(val.strip())
    return sorted(tokens)


if __name__ == "__main__":  # pragma: no cover
    raise SystemExit(main())
