#!/usr/bin/env python3
"""The kit ratchet's baseline may not let any measure's total rise against main.

frontend/src/kit/kitRatchet.guard.test.ts holds every file to its count in
frontend/src/kit/kit-ratchet-baseline.json. This compares the PR's baseline with
the base branch's copy and fails when a measure's TOTAL rises, so a PR cannot
raise its own allowance. Paths may change: a rename or split that keeps the
total passes (owner ruling 2026-12-10); the vitest guard keeps each file exact.

`provisional` is the exception to the totals rule: it counts registry entries still
provisional, per registry file and family (key `kit/registry/<file>.tsx#<family>`),
and `capturedFamilies` lists the families whose capture has merged. A family in the
BASE's capturedFamilies is frozen: the sum of its provisional counts across every
registry file may only fall (consolidation lowers it), and the head may not drop it
from the list. A family only the head captures (the finishing PR) may still rise.

A measure the base copy lacks is new (the PR that adds it lists it here and in
the head copy), so it is skipped with a notice. A head that drops a measure the
base copy has fails: retiring a measure is not a way to lift its ceiling.

Exit 0 clean (or no base copy: the PR that introduces the file), 1 a total rose,
a measure was dropped, or a file is malformed.
"""

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any

MEASURES = (
    "nativeSelect",
    "listboxImport",
    "rawTable",
    "csvBypass",
    "darkUnpaired",
    "nativeDetails",
    "rawKbd",
    "rawDl",
    "chartColor",
    "rawSpinner",
    "rawNavLink",
    "rawPageBand",
    "rawCard",
    "windowConfirm",
    "toastImport",
    "nativeCheck",
    "globalButtonClass",
    "rawSup",
    "rawDateFormat",
    "handStyledButton",
    "handStyledBox",
    "provisional",
)
CAPTURED_KEY = "capturedFamilies"
PROVISIONAL_KEY = re.compile(r"^kit/registry/[a-z0-9-]+\.tsx#[a-z0-9-]+$")


def _is_count(n: object) -> bool:
    """A positive int. JSON true loads as a bool, which Python counts as an int; it is not a count."""
    return isinstance(n, int) and not isinstance(n, bool) and n > 0


def _load(path: Path, label: str, *, exact: bool) -> dict[str, Any] | None:
    """Read a baseline. The head must list exactly MEASURES plus capturedFamilies; the base may predate a new one."""
    try:
        data = json.loads(path.read_text())
    except (OSError, json.JSONDecodeError) as exc:
        print(f"::error::kit ratchet: cannot read the {label} baseline ({exc})")
        return None
    if not isinstance(data, dict) or (exact and set(data) != {*MEASURES, CAPTURED_KEY}):
        print(f"::error::kit ratchet: the {label} baseline must list exactly {', '.join((*MEASURES, CAPTURED_KEY))}")
        return None
    captured = data.get(CAPTURED_KEY, [])
    if (
        not isinstance(captured, list)
        or not all(isinstance(f, str) for f in captured)
        or len(set(captured)) != len(captured)
    ):
        print(f"::error::kit ratchet: {CAPTURED_KEY} in the {label} baseline must be a list of unique strings")
        return None
    for measure, counts in data.items():
        if measure == CAPTURED_KEY:
            continue
        if not isinstance(counts, dict) or not all(_is_count(n) for n in counts.values()):
            print(f"::error::kit ratchet: {measure} in the {label} baseline must map paths to positive counts")
            return None
        if measure == "provisional" and not all(PROVISIONAL_KEY.match(k) for k in counts):
            print(
                f"::error::kit ratchet: provisional in the {label} baseline must be keyed "
                "kit/registry/<file>.tsx#<family>"
            )
            return None
    return data


def _family_total(provisional: dict[str, int], family: str) -> int:
    """A family's provisional count summed over every registry file."""
    return sum(n for key, n in provisional.items() if key.endswith(f"#{family}"))


def _check_provisional(base: dict[str, Any], head: dict[str, Any]) -> bool:
    """True when a captured family's provisional count rose or the family was dropped."""
    failed = False
    base_prov, head_prov = base.get("provisional", {}), head.get("provisional", {})
    for family in base.get(CAPTURED_KEY, []):
        if family not in head.get(CAPTURED_KEY, []):
            failed = True
            print(f"::error::kit ratchet: the head drops captured family {family}; a captured family stays captured")
            continue
        was, now = _family_total(base_prov, family), _family_total(head_prov, family)
        if now > was:
            failed = True
            print(
                f"::error::kit ratchet: provisional for captured family {family} rose from {was} to {now}. "
                "A captured family's count only falls (C2 consolidation lowers it)."
            )
    return failed


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", type=Path, required=True, help="the base branch's baseline (may be absent)")
    parser.add_argument("--head", type=Path, required=True, help="this change's baseline")
    args = parser.parse_args()

    head = _load(args.head, "head", exact=True)
    if head is None:
        return 1
    if not args.base.exists():
        print("::notice::kit ratchet: no base baseline; skipping (the PR that introduces it)")
        return 0
    base = _load(args.base, "base", exact=False)
    if base is None:
        return 1

    failed = False
    for measure in sorted(set(base) - set(head)):
        failed = True
        print(
            f"::error::kit ratchet: the head baseline drops {measure}, which the base baseline has. "
            "A measure stays once it joins the ratchet."
        )
    totals = []
    for measure in MEASURES:
        if measure not in base:
            print(f"::notice::kit ratchet: {measure} is new (not in the base baseline); its total starts here")
            totals.append(f"{measure}={sum(head[measure].values())}")
            continue
        was, now = sum(base[measure].values()), sum(head[measure].values())
        totals.append(f"{measure}={now}")
        if measure != "provisional" and now > was:
            failed = True
            print(
                f"::error::kit ratchet: {measure} total rose from {was} to {now}. Use the kit's "
                "replacement instead of raising frontend/src/kit/kit-ratchet-baseline.json."
            )
    failed = _check_provisional(base, head) or failed
    print("kit ratchet: totals " + " ".join(totals))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
