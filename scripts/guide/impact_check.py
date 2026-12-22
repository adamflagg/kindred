"""Docs-impact gate (spec §3.3): a staff-visible change pairs a guide branch or says why not.

A `feat` always pairs one: it gives staff a new page, chart, report or area of
the app, so `Docs: none` is no answer for it (owner, 2026-12-17). The
`type-override` label waives that half when the type is right anyway.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

_EXCLUDED = re.compile(r"(\.(test|spec)\.|^frontend/src/test/|/types/api-generated/|pocketbase-types\.ts$)")
_STAFF_VISIBLE = re.compile(
    r"^(frontend/src/.*\.(tsx|ts|css)$|bunking/rbac/permissions\.py$|scripts/guide/facts\.json$"
    r"|frontend/src/help/helpKeys\.json$|api/(routers|services)/)"
)
_DOCS_NONE = re.compile(r"^Docs: none [—–-] \S.*$")
_FENCE_OPEN = re.compile(r"^(`{3,}|~{3,})")
_FEAT = re.compile(r"^feat(\([^)]*\))?!?: ")
OVERRIDE_LABEL = "type-override"
# Not 2: argparse exits 2 on a usage error, which would read as a feat verdict.
FEAT_EXIT = 3


def needs_docs(changed: list[str]) -> bool:
    return any(_STAFF_VISIBLE.search(p) and not _EXCLUDED.search(p) for p in changed)


def has_docs_none(body: str) -> bool:
    # The open fence's marker run. CommonMark: only a bare run of the same
    # character, at least as long, closes it (```` is not closed by ```).
    fence = ""
    for line in body.splitlines():
        s = line.strip()
        if fence:
            if s and set(s) == {fence[0]} and len(s) >= len(fence):
                fence = ""
            continue
        if m := _FENCE_OPEN.match(s):
            fence = m.group(1)
            continue
        if _DOCS_NONE.match(s):
            return True
    return False


def _feat_without_guide(title: str, labels: list[str], paired_has_commits: bool) -> bool:
    return bool(_FEAT.match(title)) and not paired_has_commits and OVERRIDE_LABEL not in labels


def decide(
    changed: list[str], body: str, paired_has_commits: bool, *, title: str = "", labels: list[str] | None = None
) -> tuple[bool, str]:
    if _feat_without_guide(title, labels or [], paired_has_commits):
        return False, (
            "a `feat` gives staff a new page, chart, report or area of the app, so it pairs a guide branch; "
            "`Docs: none` does not answer it. If staff get nothing new, retype it: `improve` or `fix` for a "
            "change to something that exists, `refactor` for a phase staff cannot use yet "
            "(docs/reference/commit-conventions.md). If it is a feat the guide has nothing to add for, "
            f"add the `{OVERRIDE_LABEL}` label."
        )
    if not needs_docs(changed):
        return True, "no staff-visible files changed"
    if paired_has_commits:
        return True, "paired guide branch has changes"
    if has_docs_none(body):
        return True, "Docs: none line present"
    return False, (
        "staff-visible change without a paired guide branch; add one, or a line 'Docs: none — <reason>' to the PR body"
    )


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--changed-file", type=Path, required=True)
    ap.add_argument("--body-file", type=Path, required=True)
    ap.add_argument("--paired-has-commits", choices=["true", "false"], required=True)
    ap.add_argument("--title", default="", help="the PR title; pass as --title=VALUE")
    ap.add_argument("--labels-json", default="[]", help="the PR's label names, a JSON list")
    a = ap.parse_args()
    paired = a.paired_has_commits == "true"
    labels = json.loads(a.labels_json or "[]")
    if _feat_without_guide(a.title, labels, paired):
        _, why = decide([], "", paired, title=a.title, labels=labels)
        print(f"::error title=A feat pairs a guide branch::{why}")
        return FEAT_EXIT
    ok, why = decide(
        [p for p in a.changed_file.read_text().splitlines() if p.strip()],
        a.body_file.read_text(),
        paired,
    )
    print(f"docs impact: {'pass' if ok else 'FAIL'} ({why})")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
