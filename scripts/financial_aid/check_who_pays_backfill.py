"""Read-only checks of the who-pays migration's backfill against the legacy rule, after it ran or before it runs.

    uv run python scripts/financial_aid/check_who_pays_backfill.py <path-to-db>
    uv run python scripts/financial_aid/check_who_pays_backfill.py --preflight <path-to-db>

Both open the SQLite file read-only and decide every aid line's payer and every fund's 2017 terms row from the old
fields, by the same rule as pocketbase/pb_migrations/1500000258_aid_who_pays.js (``decideWhoPays``). Both print the
DB's own keys and nothing else from the data.

The check (a DB the migration ran on) compares what was decided to what the DB holds and prints each mismatch. It
prints ``0 mismatches`` and exits 0 when clean, and exits 1 on any mismatch. Funds whose paying lines carry different
non-empty family sets are listed in a section of their own, ``funds whose lines disagree on families``, and are not
a mismatch: the migration STOPs on them, so any found afterwards came from live edits, which store the union.

``--preflight`` (a DB the migration has NOT run on: no payer column, no aid_fund_terms) runs only the migration's
STOP rules, so a production copy can be cleared before the boot that would run it: an outside or incentive line that
counts as aid and names no grantor, a grantor that does not exist, or a reserved or camp-side key; a funder_type with
no rule; families that are not a list; a fund whose lines carry different family sets (compared as sorted sets); mixed
incentive flags; both aid form questions; a grantor holding the reserved key; and an own_aid grantor that already
exists. It prints each STOP and exits 1, or prints ``preflight: 0 stops`` and exits 0.
"""

from __future__ import annotations

import json
import sqlite3
import sys
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Final

# Run by file path, Python puts this folder on sys.path, not the repo root, and `bunking` imports `api`.
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from bunking.financial_aid.payer import NOT_AID, OWN_AID_KEY, payer_from_legacy

TERMS_YEAR: Final = 2017
FORM_QUESTION_BY_FAMILY: Final = {"one_happy_camper": "one_happy_camper", "synagogue_federation": "synagogue"}


def _bool(value: Any) -> bool:
    if isinstance(value, str):
        return value.strip().lower() in ("1", "true")
    return bool(value)


def _stamp(value: Any) -> str:
    """A stored timestamp as one comparable string (PocketBase writes 'YYYY-MM-DD HH:MM:SS.mmmZ')."""
    return ("" if value is None else str(value)).replace("T", " ")


def _families(value: Any) -> list[str] | None:
    """A JSON column as a string list; None when the stored value is not a list of strings."""
    if value is None or value == "" or value == "null":
        return []
    try:
        parsed = json.loads(value) if isinstance(value, str) else value
    except json.JSONDecodeError:
        return None
    if parsed is None:
        return []
    if not isinstance(parsed, list) or not all(isinstance(f, str) for f in parsed):
        return None
    return parsed


@dataclass(frozen=True)
class Decision:
    """What the migration decides from the old fields: payer by description_key, terms by fund_key, the STOP reasons,
    and each outside fund's distinct non-empty family sets (one per line set, sorted and deduplicated)."""

    payers: dict[str, str]
    terms: dict[str, dict[str, Any]]
    stops: list[str]
    family_sets: dict[str, frozenset[str]]

    def disagreeing_funds(self) -> list[str]:
        """The funds whose lines carry different non-empty family sets: a STOP before the migration, a report after."""
        return sorted(fund for fund, sets in self.family_sets.items() if len(sets) > 1)


def _new_vote() -> dict[str, set[Any]]:
    return {"families": set(), "sets": set(), "incentive": set(), "questions": set()}


def expected_who_pays(
    sources: list[dict[str, Any]], grantors: list[dict[str, Any]], *, pre_migration: bool = False
) -> Decision:
    """The migration's decision from the old fields. ``stops`` holds every STOP but the family disagreement, which
    ``family_sets`` carries (``Decision.disagreeing_funds``). ``pre_migration``: the DB has not run the migration, so
    an own_aid grantor in it is one the backfill did not make, a STOP (after it ran, the backfill's own is there)."""
    stops: list[str] = []
    grantor_by_key = {g["key"]: g for g in grantors}
    if NOT_AID in grantor_by_key:
        stops.append(f"grantor {NOT_AID}: holds the reserved key")
    if pre_migration and OWN_AID_KEY in grantor_by_key:
        stops.append(f"grantor {OWN_AID_KEY}: already exists; the backfill makes that fund itself")

    payers: dict[str, str] = {}
    votes: dict[str, dict[str, set[Any]]] = {}
    own_changed = ""
    for row in sorted(sources, key=lambda r: r["description_key"]):
        key = row["description_key"]
        funder_type = row["funder_type"] or ""
        counts = _bool(row["counts_as_aid"])
        grantor_key = row["grantor_key"] or ""
        payer = payer_from_legacy(funder_type, counts, grantor_key)
        if payer is None:
            stops.append(f"source {key}: the old fields cannot say who pays")
            continue
        if funder_type == "camp" and counts:
            own_changed = max(own_changed, _stamp(row["updated"]))
        if funder_type in ("outside", "incentive") and counts:
            if grantor_key not in grantor_by_key:
                stops.append(f"source {key}: the line's grantor does not exist")
                continue
            families = _families(row["implied_program_families"])
            if families is None:
                stops.append(f"source {key}: implied_program_families is not a list")
                continue
            vote = votes.setdefault(grantor_key, _new_vote())
            vote["families"].update(families)
            if families:
                vote["sets"].add(",".join(sorted(set(families))))
            vote["incentive"].add(_bool(row["incentive"]))
            question = FORM_QUESTION_BY_FAMILY.get(row["source_family"] or "")
            if question:
                vote["questions"].add(question)
        payers[key] = payer

    terms: dict[str, dict[str, Any]] = {
        OWN_AID_KEY: {
            "side": "camp",
            "by_request": True,
            "program_families": [],
            "incentive": False,
            "pays_after_camp_aid": False,
            "aid_form_question": "",
            "changed_at": own_changed,
        }
    }
    for fund_key in sorted(k for k in grantor_by_key if k not in (OWN_AID_KEY, NOT_AID)):
        vote = votes.get(fund_key, _new_vote())
        if len(vote["incentive"]) > 1:
            stops.append(f"grantor {fund_key}: its lines disagree on incentive")
        if len(vote["questions"]) > 1:
            stops.append(f"grantor {fund_key}: its lines answer both aid form questions")
        grantor = grantor_by_key[fund_key]
        terms[fund_key] = {
            "side": "outside",
            "by_request": False,
            "program_families": sorted(vote["families"]),
            "incentive": vote["incentive"] == {True},
            "pays_after_camp_aid": _bool(grantor["pays_after_camp_aid"]),
            "aid_form_question": next(iter(vote["questions"])) if len(vote["questions"]) == 1 else "",
            "changed_at": _stamp(grantor["updated"]),
        }
    family_sets = {fund: frozenset(vote["sets"]) for fund, vote in votes.items()}
    return Decision(payers=payers, terms=terms, stops=stops, family_sets=family_sets)


def _rows(con: sqlite3.Connection, table: str) -> list[dict[str, Any]]:
    return [dict(r) for r in con.execute(f"SELECT * FROM {table}")]  # a fixed table name, never data


def _open(path: Path) -> sqlite3.Connection:
    # as_uri() percent-encodes the path, so a "?" or "#" in it is part of the file name, never URI syntax.
    con = sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True)
    con.row_factory = sqlite3.Row
    return con


def preflight_db(path: Path) -> list[str]:
    """Every STOP the migration would throw on this (pre-migration) DB; empty when it would run."""
    con = _open(path)
    try:
        sources, grantors = _rows(con, "aid_sources"), _rows(con, "aid_grantors")
    finally:
        con.close()
    decision = expected_who_pays(sources, grantors, pre_migration=True)
    disagreeing = [
        f"grantor {fund}: its lines carry different program families" for fund in decision.disagreeing_funds()
    ]
    return [f"STOP: {s}" for s in [*decision.stops, *disagreeing]]


def _normalise_actual(row: sqlite3.Row) -> dict[str, Any]:
    families = _families(row["program_families"])
    return {
        "side": row["side"] or "",
        "by_request": _bool(row["by_request"]),
        "program_families": sorted(families) if families is not None else None,
        "incentive": _bool(row["incentive"]),
        "pays_after_camp_aid": _bool(row["pays_after_camp_aid"]),
        "aid_form_question": row["aid_form_question"] or "",
        "changed_at": _stamp(row["changed_at"]),
    }


def _check(path: Path) -> tuple[list[str], list[str]]:
    """(every mismatch between the backfill the DB holds and the legacy rule, the funds whose lines disagree on
    families)."""
    con = _open(path)
    try:
        sources, grantors = _rows(con, "aid_sources"), _rows(con, "aid_grantors")
        actual_terms = {
            r["fund_key"]: _normalise_actual(r)
            for r in con.execute("SELECT * FROM aid_fund_terms WHERE year = ?", (TERMS_YEAR,))
        }
    finally:
        con.close()

    decision = expected_who_pays(sources, grantors)
    payers, terms = decision.payers, decision.terms
    problems = [f"STOP: {s}" for s in decision.stops]
    for row in sources:
        key = row["description_key"]
        if key not in payers:
            continue  # already a STOP
        if (row["payer"] or "") != payers[key]:
            problems.append(f"source {key}: payer is {row['payer']!r}, rule says {payers[key]!r}")
        if _stamp(row["decided_at"]) != _stamp(row["updated"]):
            problems.append(f"source {key}: decided_at is not the line's updated")
    if OWN_AID_KEY not in {g["key"] for g in grantors}:
        problems.append(f"grantor {OWN_AID_KEY}: missing")
    for fund_key, want in terms.items():
        have = actual_terms.get(fund_key)
        if have is None:
            problems.append(f"terms {fund_key}: no {TERMS_YEAR} row")
            continue
        for field, value in want.items():
            if have[field] != value:
                problems.append(f"terms {fund_key}: {field} is {have[field]!r}, rule says {value!r}")
    for fund_key in sorted(set(actual_terms) - set(terms)):
        problems.append(f"terms {fund_key}: a {TERMS_YEAR} row with no fund behind it")
    disagreeing = [
        f"grantor {fund}: " + " | ".join(sorted(decision.family_sets[fund])) for fund in decision.disagreeing_funds()
    ]
    return problems, disagreeing


def check_db(path: Path) -> list[str]:
    """Every mismatch between the backfill the DB holds and the legacy rule; empty when they agree. A fund whose lines
    disagree on families is not one (``_check``'s second list)."""
    return _check(path)[0]


def main(argv: Sequence[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    preflight = args[:1] == ["--preflight"]
    if preflight:
        args = args[1:]
    if len(args) != 1 or args[0].startswith("-"):
        print("usage: check_who_pays_backfill.py [--preflight] <path-to-db>", file=sys.stderr)
        return 2
    if preflight:
        stops = preflight_db(Path(args[0]))
        for line in stops:
            print(line)
        print(f"preflight: {len(stops)} stops")
        return 1 if stops else 0
    problems, disagreeing = _check(Path(args[0]))
    for line in problems:
        print(line)
    if disagreeing:
        print("funds whose lines disagree on families (stored as their union; reported, not a mismatch):")
        for line in disagreeing:
            print(f"  {line}")
    print(f"{len(problems)} mismatches")
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main())
