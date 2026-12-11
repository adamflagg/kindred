#!/usr/bin/env python3
"""The kit ratchet's baseline may not let any measure's total rise against main.

frontend/src/kit/kitRatchet.guard.test.ts holds every file to its count in
frontend/src/kit/kit-ratchet-baseline.json. This compares the PR's baseline with
the base branch's copy and fails when a measure's TOTAL rises, so a PR cannot
raise its own allowance. Paths may change: a rename or split that keeps the
total passes (owner ruling 2026-12-10); the vitest guard keeps each file exact.

A measure the base copy lacks is new (the PR that adds it lists it here and in
the head copy), so it is skipped with a notice. A head that drops a measure the
base copy has fails: retiring a measure is not a way to lift its ceiling.

Exit 0 clean (or no base copy: the PR that introduces the file), 1 a total rose,
a measure was dropped, or a file is malformed.
"""

import argparse
import json
import sys
from pathlib import Path

MEASURES = ("nativeSelect", "listboxImport", "rawTable", "csvBypass", "darkUnpaired")


def _is_count(n: object) -> bool:
    """A positive int. JSON true loads as a bool, which Python counts as an int; it is not a count."""
    return isinstance(n, int) and not isinstance(n, bool) and n > 0


def _load(path: Path, label: str, *, exact: bool) -> dict[str, dict[str, int]] | None:
    """Read a baseline. The head must list exactly MEASURES; the base may predate a new measure."""
    try:
        data = json.loads(path.read_text())
    except (OSError, json.JSONDecodeError) as exc:
        print(f"::error::kit ratchet: cannot read the {label} baseline ({exc})")
        return None
    if not isinstance(data, dict) or (exact and set(data) != set(MEASURES)):
        print(f"::error::kit ratchet: the {label} baseline must list exactly {', '.join(MEASURES)}")
        return None
    for measure, counts in data.items():
        if not isinstance(counts, dict) or not all(_is_count(n) for n in counts.values()):
            print(f"::error::kit ratchet: {measure} in the {label} baseline must map paths to positive counts")
            return None
    return data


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
        if now > was:
            failed = True
            print(
                f"::error::kit ratchet: {measure} total rose from {was} to {now}. Use the kit's "
                "replacement instead of raising frontend/src/kit/kit-ratchet-baseline.json."
            )
    print("kit ratchet: totals " + " ".join(totals))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
