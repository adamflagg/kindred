#!/usr/bin/env python3
"""The kit ratchet's baseline may not let any measure's total rise against main.

frontend/src/kit/kitRatchet.guard.test.ts holds every file to its count in
frontend/src/kit/kit-ratchet-baseline.json. This compares the PR's baseline with
the base branch's copy and fails when a measure's TOTAL rises, so a PR cannot
raise its own allowance. Paths may change: a rename or split that keeps the
total passes (owner ruling 2026-12-10); the vitest guard keeps each file exact.

Exit 0 clean (or no base copy: the PR that introduces the file), 1 a total rose
or a file is malformed.
"""

import argparse
import json
import sys
from pathlib import Path

MEASURES = ("nativeSelect", "listboxImport", "rawTable", "csvBypass")


def _load(path: Path, label: str) -> dict[str, dict[str, int]] | None:
    try:
        data = json.loads(path.read_text())
    except (OSError, json.JSONDecodeError) as exc:
        print(f"::error::kit ratchet: cannot read the {label} baseline ({exc})")
        return None
    if not isinstance(data, dict) or set(data) != set(MEASURES):
        print(f"::error::kit ratchet: the {label} baseline must list exactly {', '.join(MEASURES)}")
        return None
    for measure in MEASURES:
        counts = data[measure]
        if not isinstance(counts, dict) or not all(isinstance(n, int) and n > 0 for n in counts.values()):
            print(f"::error::kit ratchet: {measure} in the {label} baseline must map paths to positive counts")
            return None
    return data


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", type=Path, required=True, help="the base branch's baseline (may be absent)")
    parser.add_argument("--head", type=Path, required=True, help="this change's baseline")
    args = parser.parse_args()

    head = _load(args.head, "head")
    if head is None:
        return 1
    if not args.base.exists():
        print("::notice::kit ratchet: no base baseline; skipping (the PR that introduces it)")
        return 0
    base = _load(args.base, "base")
    if base is None:
        return 1

    rose = False
    totals = []
    for measure in MEASURES:
        was, now = sum(base[measure].values()), sum(head[measure].values())
        totals.append(f"{measure}={now}")
        if now > was:
            rose = True
            print(
                f"::error::kit ratchet: {measure} total rose from {was} to {now}. Use the kit's "
                "replacement instead of raising frontend/src/kit/kit-ratchet-baseline.json."
            )
    print("kit ratchet: totals " + " ".join(totals))
    return 1 if rose else 0


if __name__ == "__main__":
    sys.exit(main())
