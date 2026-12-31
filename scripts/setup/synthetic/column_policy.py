#!/usr/bin/env python3
"""What the committed synthetic fixture may keep, column by column (issue #1623 follow-up).

The fixture is public, so this is an allowlist:

- A data table not in ``TABLE_POLICY`` is emptied. A new table never reaches the fixture by
  default.
- Every column of a listed table has a disposition. A column without one (a column a later
  migration adds) is blanked, and the builder and ``migrate_fixture`` refuse to write until
  someone classifies it here. ``scan_leaks.policy_violations`` fails any artifact holding a value
  in an unclassified column or a row in an unlisted table.

Dispositions:

- ``KEEP``: copied as is. Labels and settings of the camp's structure (sessions, cabins,
  divisions, config), CampMinder's code lists (``CODE_LIST_COLUMNS``), PocketBase record ids and
  timestamps, and the attributes the metrics suites count by (gender, grade, years at camp,
  enrolment dates). The record ids and times of the people tables (``PEOPLE_TABLES``) and the
  structure tables (``STRUCTURE_TABLES``) are the exception: ``remap_record_ids`` and
  ``remap_structure`` replace them, since a source row's record id or creation time is a key back
  to that row.
- ``BLANK``: reset to the column's declared default.
- ``FAKE``: rewritten by the anonymizer (``anonymizer.PERSONS_SPEC`` / ``HOUSEHOLDS_SPEC``).
- ``PERSON_ID`` / ``HOUSEHOLD_ID`` / ``ASSIGNMENT_ID``: a CampMinder id that points at a person,
  a household, or a person's bunk assignment. ``remap_people_ids`` gives each distinct value a
  random id in its kind's fictional band, one mapping per kind across every table, so joins hold.
  The bands sit far above any real CampMinder id, so ``scan_leaks`` can check them with no
  source DB.
- ``SESSION_ID`` / ``BUNK_ID`` / ... (``STRUCTURE_BANDS``): a CampMinder id of the camp's own
  structure. ``remap_structure`` numbers each kind 1, 2, 3... from the start of its fictional
  band, in every table and in the session-keyed ``config`` rows. Nothing is random, so a rebuild
  gives the same ids and a test may name one.

PocketBase's own ``_``-prefixed tables are outside this policy; the builder scrubs them itself.
"""

import json
import random
import re
import sqlite3
import string
from collections.abc import Callable
from itertools import count

KEEP = "keep"
BLANK = "blank"
FAKE = "fake"
PERSON_ID = "person_id"
HOUSEHOLD_ID = "household_id"
ASSIGNMENT_ID = "assignment_id"

# Fictional id bands, one per kind. Real CampMinder ids have at most eight digits.
ID_BANDS: dict[str, int] = {
    PERSON_ID: 910_000_000,
    HOUSEHOLD_ID: 920_000_000,
    ASSIGNMENT_ID: 930_000_000,
}
ID_BAND_SIZE = 10_000_000

SESSION_ID = "session_id"
BUNK_ID = "bunk_id"
AREA_ID = "area_id"
BUNK_PLAN_ID = "bunk_plan_id"
DIVISION_ID = "division_id"
SESSION_GROUP_ID = "session_group_id"
STAFF_POSITION_ID = "staff_position_id"
PROGRAM_AREA_ID = "program_area_id"
ORG_CATEGORY_ID = "org_category_id"

# Fictional id bands of the camp's structure, one per kind. The ids run from band + 1 with no gap,
# so ``band + real id`` cannot pass for a made-up one.
STRUCTURE_BANDS: dict[str, int] = {
    SESSION_ID: 940_000_000,
    BUNK_ID: 941_000_000,
    AREA_ID: 942_000_000,
    BUNK_PLAN_ID: 943_000_000,
    DIVISION_ID: 944_000_000,
    SESSION_GROUP_ID: 945_000_000,
    STAFF_POSITION_ID: 946_000_000,
    PROGRAM_AREA_ID: 947_000_000,
    ORG_CATEGORY_ID: 948_000_000,
}
STRUCTURE_BAND_SIZE = 1_000_000

# Kept ``*_id`` columns: values of CampMinder's own code lists, the same for every camp. The code
# reads them by value (``status_id`` 2 is "enrolled").
CODE_LIST_COLUMNS = frozenset({"start_grade_id", "end_grade_id", "gender_id", "partition_id", "status_id"})

# A session-keyed config row: ``session_<cm_id>`` (budget) or a bare ``<cm_id>`` (availability).
SESSION_CONFIG_KEY_RE = re.compile(r"^(session_)?(\d+)$")

# Re-keyed PocketBase record ids start with this, so scan_leaks can tell one from a copied id with
# no source DB. PocketBase record ids are 15 characters of [a-z0-9].
RECORD_ID_PREFIX = "synth"
RECORD_ID_LENGTH = 15
# The created/updated time every re-keyed row carries (PocketBase's own format).
FIXED_RECORD_TIME = "2026-01-01 00:00:00.000Z"


def _keep(*columns: str) -> dict[str, str]:
    return dict.fromkeys(columns, KEEP)


# PocketBase's bookkeeping columns, present on every collection.
_RECORD = _keep("id", "created", "updated")

TABLE_POLICY: dict[str, dict[str, str]] = {
    "persons": {
        **_RECORD,
        **_keep(
            "year",
            "retired_at",
            "is_camper",
            "partition_id",
            "gender",
            "grade",
            "grade_name",
            "years_at_camp",
            "last_year_attended",
            # PocketBase relation ids (record ids, not CampMinder ids).
            "household",
            "primary_childhood_household",
            "alternate_childhood_household",
            "division",
        ),
        "cm_id": PERSON_ID,
        "household_id": HOUSEHOLD_ID,
        "first_name": FAKE,
        "last_name": FAKE,
        "preferred_name": FAKE,
        "primary_email": FAKE,
        "secondary_email": FAKE,
        "school": FAKE,
        "normalized_school": FAKE,
        "address_city": FAKE,
        "normalized_city": FAKE,
        "address_state": FAKE,
        "normalized_congregation": FAKE,
        "age": FAKE,
        "birthdate": FAKE,
        "gender_identity_write_in": FAKE,
        "gender_pronoun_write_in": FAKE,
        "gender_identity_name": FAKE,
        "gender_pronoun_name": FAKE,
        "parent_names": FAKE,
        "raw_data": FAKE,
        "tags": FAKE,
        # Read by nothing the fixture serves, and each narrows down who a row is.
        "gender_identity_id": BLANK,
        "gender_pronoun_id": BLANK,
        "tshirt_size": BLANK,
        "lead_date": BLANK,
        "cm_lead_date": BLANK,
        "relatives": BLANK,
    },
    "households": {
        **_RECORD,
        **_keep("year", "retired_at"),
        "cm_id": HOUSEHOLD_ID,
        "greeting": FAKE,
        "mailing_title": FAKE,
        "alternate_mailing_title": FAKE,
        "billing_mailing_title": FAKE,
        "household_phone": FAKE,
        "away_phone": FAKE,
        "billing_address1": FAKE,
        "billing_address2": FAKE,
        "billing_city": FAKE,
        "billing_state": FAKE,
        "billing_postal_code": FAKE,
        "billing_country": FAKE,
        "aid_adults": BLANK,
    },
    "attendees": {
        **_RECORD,
        **_keep(
            "year",
            "retired_at",
            "person",
            "session",
            "status",
            "status_id",
            # The registration metrics count by these.
            "enrollment_date",
            "effective_date",
        ),
        "person_id": PERSON_ID,
        "last_updated_utc": BLANK,
    },
    "bunk_assignments": {
        **_RECORD,
        **_keep("year", "bunk", "bunk_plan", "person", "session"),
        "cm_id": ASSIGNMENT_ID,
    },
    # Camp structure: relabelled by debrand, its ids made up by remap_structure.
    "camp_sessions": {
        **_RECORD,
        **_keep(
            "year",
            "retired_at",
            "name",
            "session_type",
            "session_group",
            "sort_order",
            "start_date",
            "end_date",
            "start_grade_id",
            "end_grade_id",
            "gender_id",
            "is_active",
            "is_day",
            "is_for_adults",
            "is_for_children",
            "is_residential",
        ),
        "cm_id": SESSION_ID,
        "parent_id": SESSION_ID,
        "description": BLANK,
        # Real prices are production figures; the fixture carries none.
        "price": BLANK,
        "family_rate_standard": BLANK,
        "family_rate_infant": BLANK,
        # Typed by staff; the fixture carries none, so its sessions read by the rule in code.
        "short_name": BLANK,
        "tiny_name": BLANK,
        "names_given_for": BLANK,
    },
    "bunk_plans": {
        **_RECORD,
        **_keep("bunk", "code", "is_active", "name", "session", "year"),
        "cm_id": BUNK_PLAN_ID,
    },
    "bunks": {
        **_RECORD,
        **_keep("gender", "is_active", "name", "sort_order", "year"),
        "cm_id": BUNK_ID,
        "area_id": AREA_ID,
    },
    "divisions": {
        **_RECORD,
        **_keep(
            "assign_on_enrollment",
            "capacity",
            "description",
            "end_grade_id",
            "gender_id",
            "name",
            "staff_only",
            "start_grade_id",
            "parent_division",
        ),
        "cm_id": DIVISION_ID,
    },
    "session_groups": {
        **_RECORD,
        **_keep("description", "is_active", "name", "sort_order", "year"),
        "cm_id": SESSION_GROUP_ID,
    },
    "staff_positions": {**_RECORD, **_keep("name", "program_area"), "cm_id": STAFF_POSITION_ID},
    "staff_program_areas": {**_RECORD, **_keep("name"), "cm_id": PROGRAM_AREA_ID},
    "staff_org_categories": {**_RECORD, **_keep("name"), "cm_id": ORG_CATEGORY_ID},
    # Admin settings and role definitions: no camper data.
    "config": {**_RECORD, **_keep("category", "config_key", "description", "metadata", "subcategory", "value")},
    "config_sections": {
        **_RECORD,
        **_keep("description", "display_order", "expanded_by_default", "section_key", "title"),
    },
    "roles": {**_RECORD, **_keep("description", "name", "permissions", "slug")},
}

ID_KINDS = frozenset(ID_BANDS)

# The tables whose rows are people (each has a people-id column): their record ids and times are
# re-keyed by remap_record_ids.
PEOPLE_TABLES: tuple[str, ...] = tuple(
    sorted(t for t, cols in TABLE_POLICY.items() if any(kind in ID_KINDS for kind in cols.values()))
)

# The tables that hold the camp's structure, each with the four letters its made-up record ids carry:
# ``synth`` + letters + a six-digit row number.
STRUCTURE_RECORD_CODES: dict[str, str] = {
    "bunk_plans": "plan",
    "bunks": "bunk",
    "camp_sessions": "sess",
    "divisions": "divn",
    "session_groups": "grup",
    "staff_org_categories": "orgc",
    "staff_positions": "posn",
    "staff_program_areas": "area",
}
STRUCTURE_TABLES: tuple[str, ...] = tuple(STRUCTURE_RECORD_CODES)


def data_tables(conn: sqlite3.Connection) -> list[str]:
    """Every table except SQLite's own and PocketBase's ``_``-prefixed system tables."""
    rows = conn.execute(
        "SELECT name FROM sqlite_master WHERE type='table' "
        "AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_%' ESCAPE '\\' ORDER BY name"
    ).fetchall()
    return [r[0] for r in rows]


def columns_with_defaults(conn: sqlite3.Connection, table: str) -> list[tuple[str, str | None]]:
    """(column, declared default as SQL text) for each column of ``table``."""
    return [(r[1], r[4]) for r in conn.execute(f"PRAGMA table_info([{table}])")]


def unclassified_columns(conn: sqlite3.Connection) -> list[tuple[str, str]]:
    """(table, column) for each column of a listed table that has no disposition."""
    out: list[tuple[str, str]] = []
    for table in data_tables(conn):
        policy = TABLE_POLICY.get(table)
        if policy is None:
            continue
        out.extend((table, col) for col, _ in columns_with_defaults(conn, table) if col not in policy)
    return out


def blank_sql(default: str | None) -> str:
    """The SQL a blanked column is set to: its declared default, else NULL. Defaults come from the
    schema, never from data."""
    return default if default is not None else "NULL"


def apply_policy(conn: sqlite3.Connection) -> list[tuple[str, str]]:
    """Empty every data table the policy does not list, and blank every ``BLANK`` and every
    unclassified column of the tables it does. Returns the unclassified columns, which the caller
    must refuse to ship until someone classifies them."""
    unclassified = unclassified_columns(conn)
    for table in data_tables(conn):
        policy = TABLE_POLICY.get(table)
        if policy is None:
            conn.execute(f"DELETE FROM [{table}]")
            continue
        for col, default in columns_with_defaults(conn, table):
            if policy.get(col, BLANK) == BLANK:
                conn.execute(f"UPDATE [{table}] SET [{col}] = {blank_sql(default)}")
    return unclassified


def _kind_columns(conn: sqlite3.Connection, kinds: frozenset[str]) -> list[tuple[str, str, str]]:
    present = set(data_tables(conn))
    out: list[tuple[str, str, str]] = []
    for table, policy in TABLE_POLICY.items():
        if table not in present:
            continue
        cols = {c for c, _ in columns_with_defaults(conn, table)}
        out.extend((table, col, kind) for col, kind in policy.items() if kind in kinds and col in cols)
    return out


def id_columns(conn: sqlite3.Connection) -> list[tuple[str, str, str]]:
    """(table, column, kind) for each people-id column present in the DB."""
    return _kind_columns(conn, ID_KINDS)


def structure_id_columns(conn: sqlite3.Connection) -> list[tuple[str, str, str]]:
    """(table, column, kind) for each structure-id column present in the DB."""
    return _kind_columns(conn, frozenset(STRUCTURE_BANDS))


def remap_people_ids(conn: sqlite3.Connection, rng: random.Random) -> int:
    """Give every distinct person, household and bunk-assignment id a random id in its kind's
    fictional band, the same one in every table, in place. Zero ("none") stays zero. The builder
    passes ``random.SystemRandom()``, so the assignment is neither recorded nor reproducible from
    anything in the repository. Returns the number of distinct ids moved."""
    moved = 0
    by_kind: dict[str, list[tuple[str, str]]] = {}
    for table, col, kind in id_columns(conn):
        by_kind.setdefault(kind, []).append((table, col))
    for kind, columns in sorted(by_kind.items()):
        values: set[int] = set()
        for table, col in columns:
            values.update(int(v) for (v,) in conn.execute(f"SELECT DISTINCT [{col}] FROM [{table}]") if v)
        if not values:
            continue
        if 2 * len(values) > ID_BAND_SIZE:  # pragma: no cover - a fixture is a few hundred rows
            raise ValueError(f"too many {kind} values for the fictional band")
        # Never an id the DB already holds: a re-key starts from ids inside the band, and handing one
        # back out would fail the re-key's own leak gate.
        taken = set(values)
        fictional: list[int] = []
        while len(fictional) < len(values):
            candidate = rng.randrange(ID_BANDS[kind], ID_BANDS[kind] + ID_BAND_SIZE)
            if candidate not in taken:
                taken.add(candidate)
                fictional.append(candidate)
        conn.execute("DROP TABLE IF EXISTS temp.people_id_map")
        conn.execute("CREATE TEMP TABLE people_id_map (old INTEGER PRIMARY KEY, new INTEGER)")
        conn.executemany("INSERT INTO people_id_map VALUES (?, ?)", zip(sorted(values), fictional, strict=True))
        # One UPDATE per column reads every old value through the map at once, so an id is never
        # moved twice even if a fictional value happened to equal another old one.
        for table, col in columns:
            conn.execute(
                f"UPDATE [{table}] SET [{col}] = (SELECT new FROM people_id_map WHERE old = [{table}].[{col}]) "
                f"WHERE [{col}] IN (SELECT old FROM people_id_map)"
            )
        conn.execute("DROP TABLE temp.people_id_map")
        moved += len(values)
    return moved


def relation_columns(conn: sqlite3.Connection) -> list[tuple[str, str, str]]:
    """(table, column, target table) for every relation field PocketBase's schema declares."""
    if not conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='_collections'").fetchone():
        raise ValueError("no _collections table: cannot tell which columns point at a re-keyed row")
    names = dict(conn.execute("SELECT id, name FROM _collections"))
    out: list[tuple[str, str, str]] = []
    for table, fields in conn.execute("SELECT name, fields FROM _collections"):
        for field in json.loads(fields or "[]"):
            if field.get("type") == "relation" and field.get("collectionId") in names:
                out.append((table, field["name"], names[field["collectionId"]]))
    return out


def _fresh_record_id(rng: random.Random, taken: set[str]) -> str:
    alphabet = string.ascii_lowercase + string.digits
    while True:
        new = RECORD_ID_PREFIX + "".join(rng.choice(alphabet) for _ in range(RECORD_ID_LENGTH - len(RECORD_ID_PREFIX)))
        if new not in taken:
            return new


def relation_record_ids(value: object) -> list[str]:
    """The record ids in one relation cell, single- or multi-valued."""
    if isinstance(value, str) and value.startswith("["):
        return [str(v) for v in json.loads(value) if v]
    return [str(value)] if value else []


def _rekey_table(
    conn: sqlite3.Connection,
    table: str,
    relations: list[tuple[str, str, str]],
    new_id: Callable[[str, set[str]], str],
) -> int:
    """Give every row of ``table`` the record id ``new_id(old id, ids in use)`` returns and the time
    ``FIXED_RECORD_TIME``, and rewrite every relation that points at one. A relation naming a row the DB
    does not hold (another year's household, say) moves too, to the same new id wherever that row is
    named, so no source record id survives. Returns the number of rows."""
    present = set(data_tables(conn))
    if table not in present:
        return 0
    old_ids = [i for (i,) in conn.execute(f"SELECT id FROM [{table}] ORDER BY rowid")]
    cells: list[tuple[str, str, int, str, list[str]]] = []
    for source, col, target in relations:
        if target != table or source not in present or col not in {c for c, _ in columns_with_defaults(conn, source)}:
            continue
        for rowid, value in conn.execute(f"SELECT rowid, [{col}] FROM [{source}] WHERE [{col}] != '' ORDER BY rowid"):
            cells.append((source, col, rowid, value, relation_record_ids(value)))
    named = [i for *_, ids in cells for i in ids]
    taken = {*old_ids, *named}
    mapping: dict[str, str] = {}
    for old in [*old_ids, *named]:
        if old not in mapping:
            mapping[old] = new_id(old, taken)
            taken.add(mapping[old])
    cols = {c for c, _ in columns_with_defaults(conn, table)}
    stamps = [c for c in ("created", "updated") if c in cols]
    sets = ", ".join(["[id] = ?", *(f"[{c}] = ?" for c in stamps)])
    conn.executemany(
        f"UPDATE [{table}] SET {sets} WHERE [id] = ?",
        [(mapping[old], *([FIXED_RECORD_TIME] * len(stamps)), old) for old in old_ids],
    )
    for source, col, rowid, value, ids in cells:
        moved = [mapping[i] for i in ids]
        if moved != ids:
            new_value = json.dumps(moved, separators=(",", ":")) if value.startswith("[") else moved[0]
            conn.execute(f"UPDATE [{source}] SET [{col}] = ? WHERE rowid = ?", (new_value, rowid))
    return len(old_ids)


def remap_record_ids(conn: sqlite3.Connection, rng: random.Random) -> int:
    """Give every row of ``PEOPLE_TABLES`` a fresh random PocketBase record id (``RECORD_ID_PREFIX``
    plus random characters), and move every relation that points at one with it (``_rekey_table``).
    Relations are read from ``_collections``; without it this refuses rather than guess. Returns the
    number of rows moved."""
    relations = relation_columns(conn)
    return sum(
        _rekey_table(conn, table, relations, lambda _old, taken: _fresh_record_id(rng, taken))
        for table in PEOPLE_TABLES
    )


def session_config_rows(conn: sqlite3.Connection) -> list[tuple[int, str, int]]:
    """(row number, key prefix, session id) for each session-keyed ``config`` row."""
    if "config" not in data_tables(conn) or "config_key" not in {c for c, _ in columns_with_defaults(conn, "config")}:
        return []
    rows = []
    for rowid, key in conn.execute("SELECT rowid, config_key FROM config ORDER BY rowid"):
        if (m := SESSION_CONFIG_KEY_RE.match(str(key or ""))) and int(m.group(2)):
            rows.append((rowid, m.group(1) or "", int(m.group(2))))
    return rows


def structure_ids(conn: sqlite3.Connection) -> dict[str, set[int]]:
    """The distinct ids of each structure kind, wherever the DB names one. Zero ("none") is not an id."""
    ids: dict[str, set[int]] = {kind: set() for kind in STRUCTURE_BANDS}
    for table, col, kind in structure_id_columns(conn):
        ids[kind].update(int(v) for (v,) in conn.execute(f"SELECT DISTINCT [{col}] FROM [{table}]") if v)
    ids[SESSION_ID].update(cm_id for _, _, cm_id in session_config_rows(conn))
    return ids


def is_structure_record_id(table: str, record_id: str) -> bool:
    return re.fullmatch(rf"{RECORD_ID_PREFIX}{STRUCTURE_RECORD_CODES[table]}\d{{6}}", record_id) is not None


def _remap_structure_ids(conn: sqlite3.Connection) -> None:
    mapping: dict[str, dict[int, int]] = {}
    for kind, ids in structure_ids(conn).items():
        band = STRUCTURE_BANDS[kind]
        # The ids already in the band come first, so a refresh numbers a new row after them.
        ordered = sorted(ids, key=lambda i: (not band < i < band + STRUCTURE_BAND_SIZE, i))
        mapping[kind] = {old: band + n for n, old in enumerate(ordered, start=1)}
    for table, col, kind in structure_id_columns(conn):
        # By way of the negative number: a new id may still be another row's old one.
        conn.executemany(
            f"UPDATE [{table}] SET [{col}] = ? WHERE [{col}] = ?", [(-n, o) for o, n in mapping[kind].items()]
        )
        conn.execute(f"UPDATE [{table}] SET [{col}] = -[{col}] WHERE [{col}] < 0")
    rows = session_config_rows(conn)
    if not rows:
        return
    conn.executemany(
        "UPDATE config SET config_key = ? WHERE rowid = ?", [(f"moving_{rowid}", rowid) for rowid, _, _ in rows]
    )
    conn.executemany(
        "UPDATE config SET config_key = ? WHERE rowid = ?",
        [(f"{prefix}{mapping[SESSION_ID][cm_id]}", rowid) for rowid, prefix, cm_id in rows],
    )


def remap_structure(conn: sqlite3.Connection) -> None:
    """Make up every id of the camp's structure, in place: the CampMinder ids (``STRUCTURE_BANDS``) and
    the PocketBase record ids and times of ``STRUCTURE_TABLES``, with every relation that points at one.
    The same rows always get the same ids, and running it again changes nothing. A row added since gets the
    next number. When a row went away, the later CampMinder ids of its kind move down to close the gap
    (``scan_leaks`` refuses one), so a test that names an id must follow."""
    relations = relation_columns(conn)
    _remap_structure_ids(conn)
    for table, code in STRUCTURE_RECORD_CODES.items():
        numbers = count(1)

        def new_id(
            old: str, taken: set[str], table: str = table, code: str = code, numbers: count[int] = numbers
        ) -> str:
            if is_structure_record_id(table, old):
                return old
            return next(i for n in numbers if (i := f"{RECORD_ID_PREFIX}{code}{n:06d}") not in taken)

        _rekey_table(conn, table, relations, new_id)
