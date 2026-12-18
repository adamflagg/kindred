"""Carry each season's approved aid deadline onto its season-facts config row (#3236).

The aid application deadline moved out of the versioned aid rules (`milestones.application_deadline`) into a config
row edited on Manage › Registration. This one-off script copies what the rules last had approved onto that row, so a
season staff have not yet set on the screen keeps its deadline.

    uv run python -m scripts.financial_aid.carry_season_facts (--year 2027 | --all) [--dry-run | --write]

Dry run is the default: it prints what it would write and every conflict, and touches nothing. Rules per year:
  - the source is the NEWEST rules version whose milestones section is approved or locked, read RAW (the stored
    document, never one hydrated with the season's facts);
  - a config row that already holds that date is "unchanged"; a row holding a DIFFERENT date is a "conflict" and is
    reported with both dates but never overwritten (once staff use the screen, the screen is the home);
  - a year with no approved deadline is "missing";
  - it writes as the superuser, lock or no lock (a season whose Round 1 has posted is carried too), and it never
    deletes or blanks anything.

Environment: --write refuses unless POCKETBASE_URL is set, and needs POCKETBASE_URL, POCKETBASE_ADMIN_EMAIL and
POCKETBASE_ADMIN_PASSWORD (the config key is refused to every non-superuser). A dry run reads the same way, so it
needs the same variables, else the local dev server. PR B extends this file with the session prices.

Run it as a module from the repository root (`-m`).
"""

from __future__ import annotations

import argparse
import asyncio
import os
import sys
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import date
from typing import Any, Literal

from api.constants.collections import AID_RULES
from api.services.financial_aid_rules_service import AidRulesRepository, FinancialAidRulesService
from api.services.pb_precise_datetime import aid_collection
from api.services.pb_read import pb_read
from api.services.season_facts_repository import SeasonFactsCorruptError, SeasonFactsRepository
from pocketbase import PocketBase
from scripts.utils.auth import authenticate_pocketbase

Outcome = Literal["written", "unchanged", "missing", "conflict"]


@dataclass(frozen=True)
class CarryEntry:
    """One season's result. `deadline` is the approved date (None when missing); `existing` the config row's date."""

    year: int
    outcome: Outcome
    deadline: date | None = None
    existing: date | None = None
    raw: object = None  # a corrupt config value as stored (a conflict with no date to show); never overwritten
    locked: bool = (
        False  # a missing season whose Round 1 has posted: the screen refuses it, only a superuser can set it
    )


@dataclass(frozen=True)
class CarryReport:
    """Every season's entry, in the order asked. `written` holds what a dry run WOULD write, too."""

    entries: tuple[CarryEntry, ...]
    wrote: bool

    def _of(self, outcome: Outcome) -> tuple[CarryEntry, ...]:
        return tuple(entry for entry in self.entries if entry.outcome == outcome)

    @property
    def written(self) -> tuple[CarryEntry, ...]:
        return self._of("written")

    @property
    def unchanged(self) -> tuple[CarryEntry, ...]:
        return self._of("unchanged")

    @property
    def missing(self) -> tuple[CarryEntry, ...]:
        return self._of("missing")

    @property
    def conflicts(self) -> tuple[CarryEntry, ...]:
        return self._of("conflict")


def _rules_service(pb: Any) -> FinancialAidRulesService:
    """The RAW rules service (no season-facts hydration): it reads the stored document."""
    return FinancialAidRulesService(AidRulesRepository(pb, read_only=True))


async def approved_deadline(pb: Any, year: int) -> date | None:
    version = await _rules_service(pb).latest_approved(year, ["milestones"])
    return None if version is None else version.document.milestones.application_deadline


async def rules_years(pb: Any) -> list[int]:
    rows = await pb_read(aid_collection(pb, AID_RULES).get_full_list, query_params={"fields": "year"})
    return sorted({int(row.year) for row in rows})


async def carry_deadlines(pb: Any, years: Iterable[int], *, write: bool) -> CarryReport:
    facts = SeasonFactsRepository(pb)
    entries: list[CarryEntry] = []
    for year in years:
        deadline = await approved_deadline(pb, year)
        if deadline is None:
            entries.append(CarryEntry(year, "missing", locked=await facts.round_one_posted(year)))
            continue
        try:
            existing = (await facts.fetch(year)).application_deadline
        except SeasonFactsCorruptError as exc:  # report it and carry on with the other years; never overwrite it
            entries.append(CarryEntry(year, "conflict", deadline, raw=exc.raw))
            continue
        if existing == deadline:
            entries.append(CarryEntry(year, "unchanged", deadline, existing))
        elif existing is not None:
            entries.append(CarryEntry(year, "conflict", deadline, existing))
        else:
            if write:
                await facts.write_deadline(year, deadline)
            entries.append(CarryEntry(year, "written", deadline))
    return CarryReport(tuple(entries), wrote=write)


def format_report(report: CarryReport, *, url: str = "") -> str:
    lines = [f"PocketBase: {url}"] if url else []
    for entry in report.entries:
        if entry.outcome == "written":
            verb = "wrote" if report.wrote else "would write"
            lines.append(f"{entry.year}: {verb} the aid deadline {entry.deadline}")
        elif entry.outcome == "unchanged":
            lines.append(f"{entry.year}: unchanged (already {entry.existing})")
        elif entry.outcome == "missing":
            flag = " LOCKED, Round 1 has posted; the screen cannot set it." if entry.locked else ""
            lines.append(f"{entry.year}: no approved aid deadline in the rules; nothing to carry.{flag}")
        elif entry.existing is None:
            lines.append(
                f"{entry.year}: CONFLICT, the stored value {entry.raw!r} is not a date and was kept; "
                f"the approved rules had {entry.deadline}"
            )
        else:
            lines.append(
                f"{entry.year}: CONFLICT, kept {entry.existing} (set on Manage › Registration); "
                f"the approved rules had {entry.deadline}"
            )
    lines.append(
        f"{len(report.written)} {'written' if report.wrote else 'to write'}, {len(report.unchanged)} unchanged, "
        f"{len(report.missing)} missing, {len(report.conflicts)} conflicts"
    )
    if not report.wrote:
        lines.append("Dry run: nothing written (add --write to store it).")
    return "\n".join(lines)


def _client() -> PocketBase:  # authenticated from the environment
    return authenticate_pocketbase(os.getenv("POCKETBASE_URL", "http://localhost:8090"))


async def _run(years: Sequence[int] | None, *, write: bool) -> CarryReport:
    pb = _client()
    return await carry_deadlines(pb, years if years is not None else await rules_years(pb), write=write)


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Carry each season's approved aid deadline onto its config row.")
    which = parser.add_mutually_exclusive_group(required=True)
    which.add_argument("--year", type=int)
    which.add_argument("--all", action="store_true", help="every year that has aid rules")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--dry-run", action="store_true", help="the default: print what would be written")
    mode.add_argument("--write", action="store_true")
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    if args.write and not os.getenv("POCKETBASE_URL"):
        # authenticate_pocketbase defaults to the local dev server and dev credentials: never write there silently.
        print("Set POCKETBASE_URL to the PocketBase to write to. Nothing was written.", file=sys.stderr)
        return 2
    report = asyncio.run(_run(None if args.all else [args.year], write=args.write))
    print(format_report(report, url=os.getenv("POCKETBASE_URL", "http://localhost:8090")))
    return 0


if __name__ == "__main__":
    sys.exit(main())
