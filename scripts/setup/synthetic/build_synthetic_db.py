#!/usr/bin/env python3
"""Build the committable synthetic seed artifact (issue #1623). LOCAL ONLY.

Pipeline (never mutates the real DB — copies it via SQLite's backup API):
  1. backup real data.db -> scratch (folds WAL, leaves real untouched)
  2. select a tiny, referentially-closed subset (select_subset)
  3. prune kept tables to the subset; empty the high-risk drop-list tables, every
     lodging_* table (see LODGING_TABLE_PREFIX) and every aid_* table (see AID_TABLE_PREFIX)
  4. clear auth/system tables that carry real emails (users, _superusers, ...)
  5. apply the column policy (column_policy): empty every table it does not list, blank every
     column it does not keep, and REFUSE if a kept table has a column nobody classified; move
     every person/household/bunk-assignment id to a random fictional one, and give those rows fresh
     PocketBase record ids and one fixed created/updated time; number the camp's structure ids
     (sessions, cabins, bunk plans, divisions, ...) and those rows' record ids 1, 2, 3...; anonymize PII
     (anonymizer, with a per-build secret salt); relabel + token-scrub brand language (debrand)
  6. scrub _params (camp name / SMTP sender), clear every auth collection's OAuth2
     providers and rotate its token signing secrets, and strip brand-token schema columns
  7. VACUUM  <-- critical: physically purges deleted real rows from the file
  8. build-time leak scan (real-value denylist + camp tokens + system-table emptiness +
     no OAuth2 client secret and no token secret shared with the real DB + no person or
     household id shared with the real DB + the column policy);
     ABORT and write nothing if any violation is found
  9. gzip -> tests/fixtures/synthetic_pb/data.db.gz + MANIFEST.json

The people in the artifact are not reproducible from the source DB, on purpose: their id assignment and the
salt are drawn per build and never written down, so nothing in the repository maps a fixture row
back to a real id, school or city.

Usage:
  uv run python -m scripts.setup.synthetic.build_synthetic_db [--real-db PATH] [--out PATH]
"""

import argparse
import gzip
import hashlib
import json
import random
import secrets
import shutil
import sqlite3
import sys
import tempfile
from collections.abc import Iterable
from pathlib import Path

from scripts.setup.synthetic import anonymizer, column_policy, debrand, fixtures_pools, scan_leaks, select_subset

_REPO_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_REAL_DB = _REPO_ROOT / "pocketbase" / "pb_data" / "data.db"
DEFAULT_OUT = _REPO_ROOT / "tests" / "fixtures" / "synthetic_pb" / "data.db.gz"
DEFAULT_BRANDING = _REPO_ROOT / "config" / "branding.local.json"

# Auth/system tables that carry real emails/credentials -> emptied; CI creates its admin.
AUTH_TABLES = (
    "users",
    "user_roles",
    "_superusers",
    "_externalAuths",
    "_authOrigins",
    "_mfas",
    "_otps",
)
# System tables that must end up empty (verified post-build).
MUST_BE_EMPTY_SYSTEM = ("users", "_superusers", "_externalAuths", "_authOrigins", "_mfas", "_otps")


def _camp_scrub_config(branding: Path) -> tuple[list[tuple[str, str]], list[str]]:
    """Derive (scrub_replacements, gate_tokens) from the gitignored branding config.

    The real camp name is never hardcoded into this (public) module — it is read from
    ``branding.local.json`` at build time. Fails LOUDLY if the config is missing or
    yields no tokens: a silent fallback would leave the scrub and the leak gate
    scanning for nothing, so a regression could ship the real brand undetected.

    ``scrub_replacements`` are longest-token-first so a multi-word brand ("Camp X") is
    scrubbed before its substring ("X"); ``gate_tokens`` are the raw distinctive strings
    the leak scan asserts are absent from the artifact.
    """
    if not branding.is_file():
        raise FileNotFoundError(f"branding config required to derive camp scrub/gate tokens: {branding}")
    tokens = scan_leaks.build_camp_tokens(str(branding))
    if not tokens:
        raise ValueError(f"no camp tokens derived from {branding}; scrub + leak gate would do nothing")
    replacements = [
        (tok, "Camp Kindred" if tok.lower().startswith("camp ") else "Kindred")
        for tok in sorted(tokens, key=len, reverse=True)
    ]
    return replacements, tokens


# Brand-token schema columns on staff_applications (an empty, dropped table that no test
# reads). The repo's live CampMinder sync rename is deferred to its own PR, but the FIXTURE
# carries no data there, so we rename these EMPTY columns out of its schema so the camp name
# survives nowhere in the committed artifact — not even as a field identifier. _collections
# metadata is patched to match, keeping the fixture a valid, bootable PB DB.
_BRAND_SCHEMA_COLUMN_RENAMES = (
    ("why_tawonga", "why_camp"),
    ("tawonga_makes_think", "camp_word_association"),
)


def _backup_real(real_db: Path, dest: Path) -> None:
    """Consistent read-only copy of the real DB (folds WAL; never writes real)."""
    src = sqlite3.connect(f"file:{real_db}?mode=ro", uri=True)
    dst = sqlite3.connect(dest)
    try:
        src.backup(dst)
    finally:
        dst.close()
        src.close()


def _temp_ids_table(conn: sqlite3.Connection, name: str, ids: Iterable[object]) -> None:
    conn.execute(f"CREATE TEMP TABLE {name} (v)")
    conn.executemany(f"INSERT INTO {name} VALUES (?)", [(i,) for i in ids])


def _prune(conn: sqlite3.Connection, subset: select_subset.Subset) -> None:
    _temp_ids_table(conn, "keep_sessions", subset.session_pbids)
    _temp_ids_table(conn, "keep_persons", subset.person_pbids)
    _temp_ids_table(conn, "keep_households", subset.household_cmids)

    conn.execute("DELETE FROM camp_sessions WHERE id NOT IN (SELECT v FROM keep_sessions)")
    conn.execute("DELETE FROM persons WHERE id NOT IN (SELECT v FROM keep_persons)")
    conn.execute(
        "DELETE FROM attendees WHERE person NOT IN (SELECT v FROM keep_persons) "
        "OR session NOT IN (SELECT v FROM keep_sessions)"
    )
    conn.execute("DELETE FROM households WHERE cm_id NOT IN (SELECT v FROM keep_households)")
    if _exists(conn, "attendee_status_history"):
        conn.execute("DELETE FROM attendee_status_history WHERE person NOT IN (SELECT v FROM keep_persons)")
    if _exists(conn, "bunk_assignments"):
        conn.execute(
            "DELETE FROM bunk_assignments WHERE person NOT IN (SELECT v FROM keep_persons) "
            "OR session NOT IN (SELECT v FROM keep_sessions)"
        )
    if _exists(conn, "bunk_plans"):
        conn.execute("DELETE FROM bunk_plans WHERE session NOT IN (SELECT v FROM keep_sessions)")
    if _exists(conn, "bunks"):
        conn.execute(
            "DELETE FROM bunks WHERE id NOT IN (SELECT bunk FROM bunk_plans UNION SELECT bunk FROM bunk_assignments)"
        )


def _exists(conn: sqlite3.Connection, table: str) -> bool:
    return conn.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (table,)).fetchone() is not None


def _empty_tables(conn: sqlite3.Connection, tables: Iterable[str]) -> None:
    for t in tables:
        if _exists(conn, t):
            conn.execute(f"DELETE FROM [{t}]")


# Private weekend/Family Camp lodging registry (units, aliases, write-ins, drafts,
# scenarios, history, ingest issues, ...) — discovered by prefix, not a hardcoded
# list, so a future lodging_* table is emptied automatically instead of shipping
# into the artifact the first time someone forgets to add it here (kindred#2792).
# Deliberately kept OFF scan_leaks.DROP_LIST_TABLES: the builder empties these
# directly, and listing them there too would fail the leak gate the moment #2773
# starts fabricating fictional lodging rows on purpose.
LODGING_TABLE_PREFIX = "lodging_"


def _prefixed_tables(conn: sqlite3.Connection, prefix: str) -> list[str]:
    """Every table whose name starts with ``prefix``, discovered live from the
    scratch DB's schema. The prefix's own underscore is escaped so the SQL
    ``LIKE`` wildcard doesn't also match it."""
    like_pattern = prefix.replace("_", "\\_") + "%"
    rows = conn.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name LIKE ? ESCAPE '\\'",
        (like_pattern,),
    ).fetchall()
    return [r[0] for r in rows]


def _lodging_tables(conn: sqlite3.Connection) -> list[str]:
    """Every ``lodging_*`` table (kindred#2792)."""
    return _prefixed_tables(conn, LODGING_TABLE_PREFIX)


# Financial aid (campership): per-family awards, grants, decisions and their
# change history. Emptied wholesale and discovered by prefix, like lodging_*, so
# an aid_ table a later sub-project adds never ships into the committed artifact
# because nobody remembered this file. scan_leaks check 8 fails the build if a
# row survives.
AID_TABLE_PREFIX = "aid_"


def _aid_tables(conn: sqlite3.Connection) -> list[str]:
    """Every ``aid_*`` table."""
    return _prefixed_tables(conn, AID_TABLE_PREFIX)


# Session lineages: staff's links, first seeded from the private
# config/session_lineages.json, so a dev DB copy carries real session ids and keys. Emptied directly
# (one named table, not a prefix) and kept OFF scan_leaks.DROP_LIST_TABLES; scan_leaks
# check 12 fails the build if a row survives.
SESSION_LINEAGES_TABLE = "session_lineages"


def _scrub_params(conn: sqlite3.Connection) -> None:
    """Neutralize PB app settings: camp name / app URL / SMTP sender."""
    if not _exists(conn, "_params"):
        return
    row = conn.execute("SELECT id, value FROM _params LIMIT 1").fetchone()
    if not row:
        return
    pid, value = row
    try:
        settings = json.loads(value)
    except TypeError, ValueError:
        return
    meta = settings.get("meta")
    if isinstance(meta, dict):
        meta["appName"] = "Kindred"
        for url_key in ("appURL", "appUrl"):
            if url_key in meta:
                meta[url_key] = "http://localhost:8090"
        meta["senderName"] = "Kindred"
        meta["senderAddress"] = "support@example.com"
    smtp = settings.get("smtp")
    if isinstance(smtp, dict):
        smtp.update({"enabled": False, "host": "", "username": "", "password": "", "authMethod": ""})
    conn.execute("UPDATE _params SET value = ? WHERE id = ?", (json.dumps(settings), pid))


def _fixture_token_secret(collection_id: str, key: str) -> str:
    """The 50-character token secret the fixture carries for one collection's token
    kind. Derived from public, fixed inputs, never from the source DB."""
    return hashlib.sha256(f"{anonymizer.SEED}:auth-token-secret:{collection_id}:{key}".encode()).hexdigest()[:50]


def _scrub_auth_collection_options(conn: sqlite3.Connection) -> None:
    """Remove the source environment's credentials from every auth collection.

    PocketBase keeps them in ``_collections.options``, which the builder otherwise
    copies verbatim: the OIDC provider config (``oauth2.providers[]``, including its
    ``clientSecret``) and the token signing secrets (``authToken.secret`` and every
    other token config, found by shape via ``scan_leaks.token_option_keys``).
    Providers are cleared and OAuth2 disabled. Each token secret is replaced rather
    than blanked, because PocketBase refuses a secret shorter than 30 characters and
    the fixture must stay bootable. The replacement derives from the anonymizer's
    fixed seed, so the build stays reproducible; that is safe because the committed
    fixture publishes the value either way. Durations and every other option are kept."""
    if not _exists(conn, "_collections"):
        return
    rows = conn.execute("SELECT id, options FROM _collections WHERE type='auth'").fetchall()
    for cid, raw in rows:
        # Unparseable options are left as they are: scan_leaks reports them as
        # unreadable_auth_options and the build refuses to write the artifact.
        try:
            options = json.loads(raw) if raw else {}
        except TypeError, ValueError:
            continue
        if not isinstance(options, dict):
            continue
        oauth2 = options.get("oauth2")
        if isinstance(oauth2, dict):
            oauth2["providers"] = []
            oauth2["enabled"] = False
        for key in scan_leaks.token_option_keys(options):
            options[key]["secret"] = _fixture_token_secret(cid, key)
        conn.execute("UPDATE _collections SET options = ? WHERE id = ?", (json.dumps(options), cid))


def _strip_brand_schema_columns(conn: sqlite3.Connection) -> None:
    """Rename brand-token columns out of the (empty) staff_applications physical schema so
    the camp name survives nowhere in the artifact — not even as a field identifier in the
    CREATE TABLE DDL. The matching rename inside PB's _collections metadata JSON is handled
    by scrub_tokens (which knows the right column). Safe: the table has 0 rows, no test
    reads it, and the two stay consistent so the fixture remains a bootable PB DB."""
    if not _exists(conn, "staff_applications"):
        return
    cols = {r[1] for r in conn.execute("PRAGMA table_info([staff_applications])").fetchall()}
    for old, new in _BRAND_SCHEMA_COLUMN_RENAMES:
        if old in cols:
            conn.execute(f"ALTER TABLE staff_applications RENAME COLUMN {old} TO {new}")


def sanitize(db_path: Path) -> list[str]:
    """Apply the column policy, move the people and structure ids to fictional ones and anonymize, in place.
    Returns ``table.column`` for each column of a kept table the policy does not classify; the
    caller must refuse to write an artifact while any remain (they are blanked meanwhile).

    The id assignment comes from the OS's random source and the school/city/congregation salt
    is drawn here; neither is returned, logged or stored."""
    conn = sqlite3.connect(db_path)
    try:
        conn.execute("PRAGMA foreign_keys=OFF")
        unclassified = column_policy.apply_policy(conn)
        if unclassified:
            conn.commit()
            return [f"{t}.{c}" for t, c in unclassified]
        rng = random.SystemRandom()
        column_policy.remap_people_ids(conn, rng)
        column_policy.remap_record_ids(conn, rng)
        column_policy.remap_structure(conn)
        conn.commit()
    finally:
        conn.close()
    anonymizer.anonymize_db(str(db_path), value_salt=secrets.token_hex(32))
    return []


def compact(db_path: Path) -> None:
    """Leave the DB as one compact file holding only its own rows, content and order unchanged.

    Deleting rows leaves three things SQLite keeps beside the cells: the planner statistics
    (dropped, not recomputed: these tables are too small for a query plan to need them, and
    PocketBase analyses its DB by itself), the row numbers (renumbered from 1) and the freed pages
    (``VACUUM``). ``scan_leaks.leftover_violations`` checks all three."""
    conn = sqlite3.connect(db_path)
    try:
        conn.execute("PRAGMA foreign_keys=OFF")
        for table in scan_leaks.statistics_tables(conn):
            conn.execute(f"DROP TABLE [{table}]")
        for table in scan_leaks.numbered_tables(conn):
            # Lowest first, so a new number is never above the old one and is always free.
            rowids = [rowid for (rowid,) in conn.execute(f"SELECT rowid FROM [{table}] ORDER BY rowid")]
            conn.executemany(
                f"UPDATE [{table}] SET rowid = ? WHERE rowid = ?",
                [(n, rowid) for n, rowid in enumerate(rowids, start=1) if n != rowid],
            )
        conn.commit()
        conn.execute("VACUUM")
        # Leave the DB in WAL mode to match prod: the metrics code opens it read-only and
        # runs `PRAGMA journal_mode=WAL`, which is a harmless no-op on a WAL db but a write
        # (and thus fails read-only) on a DELETE-mode db. TRUNCATE-checkpoint then drop the
        # now-empty -wal/-shm so the committed artifact is a single file.
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA wal_checkpoint(TRUNCATE)")
    finally:
        conn.close()
    for suffix in ("-wal", "-shm"):
        db_path.with_name(db_path.name + suffix).unlink(missing_ok=True)


def unclassified_message(columns: list[str]) -> str:
    listing = "\n".join(f"  - {c}" for c in columns)
    return (
        "these columns have no disposition in scripts/setup/synthetic/column_policy.py TABLE_POLICY:\n"
        f"{listing}\n"
        "Classify each (KEEP, BLANK, FAKE, or a people-id or structure-id kind) and run again. Until then nothing is written."
    )


def _logical_dump_sha(db_path: Path) -> str:
    conn = sqlite3.connect(db_path)
    try:
        h = hashlib.sha256()
        for line in conn.iterdump():
            h.update(line.encode())
        return h.hexdigest()
    finally:
        conn.close()


def _row_counts(db_path: Path) -> dict[str, int]:
    conn = sqlite3.connect(db_path)
    try:
        counts = {}
        for (t,) in conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
        ):
            (counts[t],) = conn.execute(f"SELECT count(*) FROM [{t}]").fetchone()
        return counts
    finally:
        conn.close()


def _system_table_violations(
    db_path: Path, camp_tokens: list[str], source_token_secrets: frozenset[str] = frozenset()
) -> list[str]:
    """Belt-and-suspenders for _-prefixed tables (scan_leaks skips their cells).

    System tables hold schema/settings, not camper PII, so the name denylist would
    only false-match schema vocabulary (field names like 'city'/'staff'/'year').
    We check what DOES matter: auth tables are empty, the distinctive camp brand
    token is absent from _params/_collections, and no auth collection keeps an
    OAuth2 client secret or a token secret from the source DB.
    """
    problems: list[str] = []
    conn = sqlite3.connect(db_path)
    try:
        for t in MUST_BE_EMPTY_SYSTEM:
            if _exists(conn, t):
                (n,) = conn.execute(f"SELECT count(*) FROM [{t}]").fetchone()
                if n:
                    problems.append(f"{t} should be empty but has {n} row(s)")
        for t in ("_params", "_collections"):
            if not _exists(conn, t):
                continue
            for row in conn.execute(f"SELECT * FROM [{t}]"):
                for val in row:
                    if not isinstance(val, str):
                        continue
                    folded = val.casefold()
                    for ct in camp_tokens:
                        if ct.casefold() in folded:
                            problems.append(f"{t}: camp token {ct!r} present")
        problems.extend(str(v) for v in scan_leaks.auth_collection_violations(conn, source_token_secrets))
    finally:
        conn.close()
    return problems


def _policy_violations(db_path: Path) -> list[scan_leaks.Violation]:
    conn = sqlite3.connect(db_path)
    try:
        return scan_leaks.policy_violations(conn)
    finally:
        conn.close()


def build(real_db: Path, out: Path, branding: Path) -> int:
    if not real_db.is_file():
        print(f"ERROR: real DB not found: {real_db}", file=sys.stderr)
        return 2

    # Derive the brand scrub/gate tokens from the gitignored branding config up front,
    # so we never start a build that would silently scrub nothing (fail loud, no work).
    try:
        camp_replacements, camp_tokens = _camp_scrub_config(branding)
    except (FileNotFoundError, ValueError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2

    work = Path(tempfile.mkdtemp(prefix="synthetic-seed-"))
    try:
        return _build_in(work, real_db, out, camp_replacements, camp_tokens)
    finally:
        # The scratch copy holds the source DB's data: remove it on every exit.
        shutil.rmtree(work, ignore_errors=True)


def _build_in(
    work: Path, real_db: Path, out: Path, camp_replacements: list[tuple[str, str]], camp_tokens: list[str]
) -> int:
    scratch = work / "data.db"
    print(f"[1/9] backing up real DB -> {scratch}")
    _backup_real(real_db, scratch)

    conn = sqlite3.connect(scratch)
    conn.execute("PRAGMA foreign_keys=OFF")
    (persons_total,) = conn.execute("SELECT count(*) FROM persons").fetchone()
    if persons_total < 1000:
        conn.close()
        print(f"ERROR: real DB looks empty (persons={persons_total}); refusing.", file=sys.stderr)
        return 2

    print("[2/9] selecting subset")
    subset = select_subset.select_subset(conn)
    print(
        f"      sessions={len(subset.session_pbids)} persons={len(subset.person_pbids)} "
        f"households={len(subset.household_cmids)}"
    )

    print("[3/9] pruning kept tables")
    _prune(conn, subset)
    print("[3/9] emptying drop-list tables")
    _empty_tables(conn, scan_leaks.DROP_LIST_TABLES)
    print("[3/9] emptying lodging_* tables (discovered by prefix)")
    _empty_tables(conn, _lodging_tables(conn))
    print("[3/9] emptying aid_* tables (discovered by prefix)")
    _empty_tables(conn, _aid_tables(conn))
    print("[3/9] emptying session_lineages")
    _empty_tables(conn, [SESSION_LINEAGES_TABLE])
    print("[4/9] clearing auth/system tables")
    _empty_tables(conn, AUTH_TABLES)
    conn.commit()
    conn.close()

    print("[5/9] column policy, fictional ids, anonymizing PII")
    unclassified = sanitize(scratch)
    if unclassified:
        print(f"ERROR: {unclassified_message(unclassified)}", file=sys.stderr)
        return 1
    print("[5/9] de-branding (relabel + token scrub)")
    debrand.relabel_db(str(scratch))
    debrand.fictionalize_session_budgets(str(scratch))
    # Branding-derived brand strings + the staff_applications field identifiers; the
    # latter renames the field name inside PB's _collections JSON metadata.
    debrand.scrub_tokens(str(scratch), camp_replacements + list(_BRAND_SCHEMA_COLUMN_RENAMES))

    print("[6/9] scrubbing _params, auth collection secrets + brand-token schema columns")
    conn = sqlite3.connect(scratch)
    _scrub_params(conn)
    _scrub_auth_collection_options(conn)
    _strip_brand_schema_columns(conn)
    conn.commit()
    conn.close()

    print("[7/9] compacting (purging deleted real rows and what SQLite keeps beside the rows)")
    compact(scratch)

    print("[8/9] leak scan")
    denylist = sorted(set(scan_leaks.build_denylist_from_db(str(real_db))))
    pool = fixtures_pools.pool_tokens()
    deny_tokens = scan_leaks._denylist_token_set(denylist) - pool
    # camp_tokens derived from branding above (no hardcoded brand fallback).
    source_token_secrets = scan_leaks.read_auth_token_secrets(str(real_db))

    violations = scan_leaks.scan(
        str(scratch),
        denylist=list(deny_tokens),
        camp_tokens=camp_tokens,
        source_token_secrets=source_token_secrets,
        source_people_ids=scan_leaks.read_people_ids(str(real_db)),
    )
    violations.extend(_policy_violations(scratch))
    sys_problems = _system_table_violations(scratch, camp_tokens, source_token_secrets)
    if violations or sys_problems:
        print("\nLEAK SCAN FAILED — refusing to write artifact.", file=sys.stderr)
        for v in violations[:50]:
            print(f"  {v}", file=sys.stderr)
        for p in sys_problems[:50]:
            print(f"  [system] {p}", file=sys.stderr)
        return 1

    print("[9/9] writing artifact + manifest")
    out.parent.mkdir(parents=True, exist_ok=True)
    with open(scratch, "rb") as fin, gzip.open(out, "wb", compresslevel=9) as fout:
        shutil.copyfileobj(fin, fout)
    counts = _row_counts(scratch)
    manifest = {
        "source_issue": 1623,
        "seed": anonymizer.SEED,
        "target_years": list(select_subset.TARGET_YEARS),
        "row_counts": counts,
        "logical_dump_sha256": _logical_dump_sha(scratch),
        "artifact_bytes": out.stat().st_size,
    }
    out.with_name("MANIFEST.json").write_text(json.dumps(manifest, indent=2) + "\n")

    nonzero = {t: n for t, n in counts.items() if n}
    print(f"\nOK — wrote {out} ({out.stat().st_size / 1024:.0f} KB)")
    print(f"non-empty tables ({len(nonzero)}): " + ", ".join(f"{t}={n}" for t, n in sorted(nonzero.items())))
    return 0


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description="Build the synthetic seed artifact (local only).")
    p.add_argument("--real-db", type=Path, default=DEFAULT_REAL_DB)
    p.add_argument("--out", type=Path, default=DEFAULT_OUT)
    p.add_argument("--branding", type=Path, default=DEFAULT_BRANDING)
    args = p.parse_args(argv)
    return build(args.real_db, args.out, args.branding)


if __name__ == "__main__":
    raise SystemExit(main())
