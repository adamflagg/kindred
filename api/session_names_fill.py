"""The one-time fill of the sessions' short and tiny names, every season up to 2027.

    python -m api.session_names_fill [--write]

Lists each session that nobody has named, with the names its pages print today (`bunking/session_names.py` says which
are left out). A dry run is the default and touches nothing. Safe to run twice: it never writes over a name, and a
second run lists only the sessions the first left out. It runs in the API's container, with that container's PocketBase
address and account; `--write` refuses without POCKETBASE_URL.
"""

from __future__ import annotations

import argparse
import asyncio
import os
import sys
from collections.abc import Sequence
from itertools import groupby

from api.dependencies import create_task_pb_client, pb_url
from api.services.session_names_service import SessionNamesRepository, SessionNamesService
from bunking.session_names import NO_NAMES, FilledNames
from pocketbase import PocketBase


def _client() -> PocketBase:
    pb = create_task_pb_client()
    pb.authenticate()
    return pb


def _line(f: FilledNames) -> str:
    note = f"  [{f.note}]" if f.note else ""
    s = f.session
    return f"  {s.cm_id} {s.session_type}: {s.name} -> {f.names.short or '(none)'} | {f.names.tiny or '(none)'}{note}"


def _report(filled: Sequence[FilledNames], *, wrote: bool) -> list[str]:
    lines = []
    for year, rows in groupby(filled, key=lambda f: f.session.year):
        lines += [str(year), *(_line(f) for f in rows)]
    named = sum(f.names != NO_NAMES for f in filled)
    left = f"{len(filled) - named} left without a name."
    if wrote:
        return [*lines, f"Written: {named} sessions named, {left}"]
    return [*lines, f"Dry run: {named} sessions to name, {left} Nothing was written."]


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Store the names pages print today on every session up to 2027.")
    parser.add_argument("--write", action="store_true", help="write them; without it nothing is touched")
    args = parser.parse_args(argv)
    if args.write and not os.getenv("POCKETBASE_URL"):
        # The settings default to the local dev server: never write there silently.
        print("Set POCKETBASE_URL to the PocketBase to write to. Nothing was written.", file=sys.stderr)  # noqa: T201
        return 2
    print(f"PocketBase: {pb_url}")  # noqa: T201
    filled = asyncio.run(SessionNamesService(SessionNamesRepository(_client())).fill(write=args.write))
    print("\n".join(_report(filled, wrote=args.write)))  # noqa: T201
    return 0


if __name__ == "__main__":
    sys.exit(main())
