"""No code reads or writes the per-line classification who-pays PR 4 dropped (spec 2026-12-07 §5, §6).

Migration ``*_aid_who_pays_drop_legacy.js`` removes these fields:

- ``aid_sources``: source_family, funder_type, counts_as_aid, counts_toward_budget, implied_program_families,
  incentive, grantor_key, classified_by
- ``aid_postings``: source_family, funder_type, counts_toward_budget
- ``aid_grantors``: aliases, full_coverage, covers_canteen, eligibility, contacts, pays_after_camp_aid

A PocketBase write of a dropped field is refused or silently dropped, and a read returns nothing, so a leftover
reference is a bug that only shows on the real schema. This scans every tracked non-test Python, Go, TypeScript and
PocketBase hook file.

How a name is matched depends on whether it is unique to the dropped fields:

- **Unique names** (``source_family``, ``funder_type``, ``implied_program_families``, ``classified_by``,
  ``full_coverage``, ``covers_canteen``) name nothing else in the codebase, so any whole-word occurrence fails, in
  snake_case and in the camelCase / PascalCase spellings code derives from them (``SourceFamily``, ``FunderType``,
  ``classifiedBy``, ...).
- **Generic names** live on on other things: ``aid_fund_terms.incentive`` and ``.pays_after_camp_aid``,
  ``aid_grants.grantor_key`` (and every register row's), the aid rules' ``decision_types.*.counts_toward_budget`` and
  the Ledger summary's ``counts_toward_budget`` total, the Go applications sync's ``countsAsAidAnswer``, lodging and
  session ``aliases``, request ``contacts``, grant ``eligibility``. A bare word match would fail on all of them,
  so these fail only in a collection-scoped context:
  1. qualified by the collection: ``aid_sources.incentive``, ``aid_grantors.aliases``, ...;
  2. as a quoted key or a ``fields`` list entry (``"aliases"``, ``'pays_after_camp_aid'``, ``"id,aliases"``: the
     forms a record payload, a ``record.get``, a Go ``GetString`` or a PocketBase read's field list take) within
     ``WINDOW`` lines of a reference to the collection itself (``aid_grantors``, ``AID_GRANTORS``, Go's
     ``colAidGrantors``), which is where a payload for that collection is built;
  3. in the collection's generated PocketBase record type (``AidGrantorsRecord`` in pocketbase-types.ts), which
     must hold none of the dropped fields at all.

Allowed: ``pocketbase/pb_migrations/`` (history: the migrations that made and dropped them), the export script that
saves their values before the deploy, and ``season/historyModel.ts``, whose labels keep old History entries readable.
"""

from __future__ import annotations

import re
import subprocess
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]

UNIQUE = (
    "source_family",
    "funder_type",
    "implied_program_families",
    "classified_by",
    "full_coverage",
    "covers_canteen",
)

# Generic names, by the collection they were dropped from.
GENERIC: dict[str, tuple[str, ...]] = {
    "aid_sources": ("incentive", "grantor_key", "counts_as_aid", "counts_toward_budget"),
    "aid_postings": ("counts_toward_budget",),
    "aid_grantors": ("aliases", "eligibility", "contacts", "pays_after_camp_aid"),
}

ALL_DROPPED: dict[str, tuple[str, ...]] = {
    "aid_sources": (
        "source_family",
        "funder_type",
        "counts_as_aid",
        "counts_toward_budget",
        "implied_program_families",
        "incentive",
        "grantor_key",
        "classified_by",
    ),
    "aid_postings": ("source_family", "funder_type", "counts_toward_budget"),
    "aid_grantors": ("aliases", "full_coverage", "covers_canteen", "eligibility", "contacts", "pays_after_camp_aid"),
}

WINDOW = 8

ALLOWED = (
    "pocketbase/pb_migrations/",
    "scripts/financial_aid/export_legacy_classification.py",
    "frontend/src/components/camperships/season/historyModel.ts",
)

PB_TYPES = "frontend/src/types/pocketbase-types.ts"


def _camel(name: str) -> tuple[str, str]:
    parts = name.split("_")
    pascal = "".join(p.capitalize() for p in parts)
    return pascal, pascal[0].lower() + pascal[1:]


UNIQUE_PATTERN = re.compile(
    r"\b(?:"
    + "|".join(UNIQUE)
    + r")\b"
    # Spelled into an identifier: SourceFamily, ClassifiedSourceFamily, countsTowardBudget, aidSourceFamilyCampFA.
    + "|"
    + "|".join(spelling for name in UNIQUE for spelling in _camel(name))
)

QUALIFIED_PATTERN = re.compile(
    "|".join(rf"\b{collection}\.(?:{'|'.join(names)})\b" for collection, names in GENERIC.items())
)


def _collection_reference(collection: str) -> re.Pattern[str]:
    # A code reference to the collection: the quoted name ("aid_grantors"), Python's constant (AID_GRANTORS) or Go's
    # (colAidGrantors). Prose naming it in a comment or docstring is not one: those sit beside aid_fund_terms readers.
    pascal, _ = _camel(collection)
    return re.compile(rf"""["']{collection}["']|\b{collection.upper()}\b|\bcol{pascal}\b""")


def _quoted(names: tuple[str, ...]) -> re.Pattern[str]:
    # A quoted key, or one entry of a PocketBase "fields" list: "id,aliases,name".
    return re.compile(r"""["',](?:""" + "|".join(names) + r""")["',]""")


def _is_test(path: str) -> bool:
    name = path.rsplit("/", 1)[-1]
    return (
        path.startswith("tests/")
        or path.startswith("frontend/src/test/")
        or name.endswith("_test.go")
        or ".test." in name
        or name.startswith("test_")
        or name == "conftest.py"
    )


def _scanned_files() -> list[str]:
    out = subprocess.run(
        ["git", "ls-files", "*.py", "*.go", "*.ts", "*.tsx", "pocketbase/pb_hooks/*.js"],
        cwd=REPO_ROOT,
        check=True,
        capture_output=True,
        text=True,
    ).stdout.split()
    return [p for p in out if not _is_test(p) and not p.startswith(ALLOWED) and p != PB_TYPES]


def _generic_hits(path: str, lines: list[str]) -> list[str]:
    hits: list[str] = []
    for collection, names in GENERIC.items():
        ref, quoted = _collection_reference(collection), _quoted(names)
        near = {
            j
            for i, line in enumerate(lines)
            if ref.search(line)
            for j in range(max(0, i - WINDOW), min(len(lines), i + WINDOW + 1))
        }
        hits += [f"{path}:{j + 1}: {lines[j].strip()}" for j in sorted(near) if quoted.search(lines[j])]
    return hits


def find_references() -> list[str]:
    hits: list[str] = []
    for path in _scanned_files():
        full = REPO_ROOT / path
        if not full.is_file():
            continue
        lines = full.read_text(encoding="utf-8", errors="replace").splitlines()
        for i, line in enumerate(lines):
            if UNIQUE_PATTERN.search(line) or QUALIFIED_PATTERN.search(line):
                hits.append(f"{path}:{i + 1}: {line.strip()}")
        hits += _generic_hits(path, lines)
    return sorted(set(hits))


def _record_type_block(source: str, collection: str) -> str:
    pascal, _ = _camel(collection)
    match = re.search(rf"export type {pascal}Record(?:<[^>]*>)? = \{{(.*?)\n\}}", source, re.DOTALL)
    assert match, f"{PB_TYPES} has no {pascal}Record type"
    return match.group(1)


def test_no_code_references_a_dropped_field() -> None:
    hits = find_references()
    assert not hits, "References to fields who-pays PR 4 dropped:\n" + "\n".join(hits)


def test_generated_pocketbase_types_hold_no_dropped_field() -> None:
    source = (REPO_ROOT / PB_TYPES).read_text(encoding="utf-8")
    leftover = {
        collection: [name for name in names if re.search(rf"\b{name}\??:", _record_type_block(source, collection))]
        for collection, names in ALL_DROPPED.items()
    }
    assert not any(leftover.values()), f"{PB_TYPES} still declares {leftover}"


def test_the_guard_matches_what_it_should() -> None:
    """The matcher itself: unique names in any spelling, generic names only where scoped to their collection."""
    assert UNIQUE_PATTERN.search('rec.Set("source_family", x)')
    assert UNIQUE_PATTERN.search("type ClassifiedSourceFamily = str")
    assert UNIQUE_PATTERN.search("FunderType string")
    assert UNIQUE_PATTERN.search("row.classifiedBy")
    assert not UNIQUE_PATTERN.search("func countsAsAidAnswer(fieldName string) bool")
    assert not UNIQUE_PATTERN.search("source_families_by_fund = {}")
    assert QUALIFIED_PATTERN.search("aid_grantors.pays_after_camp_aid is gone")
    assert not QUALIFIED_PATTERN.search("aid_fund_terms.pays_after_camp_aid stays")
    assert _generic_hits("f.py", ['fund = {"key": k, "pays_after_camp_aid": p}', "write(AID_GRANTORS, fund)"])
    assert _generic_hits("f.go", ["rec, _ := app.FindRecordById(colAidSources, id)", 'rec.GetBool("incentive")'])
    assert not _generic_hits("f.py", ['terms = {"incentive": i, "pays_after_camp_aid": p}', "write(AID_FUND_TERMS)"])
    assert not _generic_hits("f.ts", ["const aliases = registry.aliases", "lodging_aliases"])
    assert not _generic_hits("rules.py", ['FixedSetting("decision_types.*.counts_toward_budget")'])
    # Prose naming the collection near an aid_fund_terms read is not a collection-scoped context.
    assert not _generic_hits(
        "t.py", ['    """An aid_fund_terms row. Funds come from aid_grantors."""', 'getattr(r, "incentive")']
    )
    assert not _generic_hits("r.py", ["# aid_sources classifies these", 'WORDS = ("grant", "incentive")'])
    assert _generic_hits("f.py", ['page(AID_POSTINGS, {"fields": "id,counts_toward_budget"})'])
    assert QUALIFIED_PATTERN.search("aid_sources.counts_as_aid")
