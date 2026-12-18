"""Carry each season's approved aid deadline (#3236) and session prices (#3048) onto the season record.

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
needs the same variables, else the local dev server.

Session prices (#3048) ride the same run. Per year the source is the newest rules version whose `cost` section is
approved or locked, read RAW: `cost.tuition` (one price per session cm_id) and `cost.family_rates` (written only
when both rates exist, together) go onto the matching camp_sessions row (cm_id + year). Rules, per session:
  - a session already holding the same price is "unchanged"; one holding a DIFFERENT price is a "conflict" and is
    never overwritten (the screen is the home once staff use it); nothing is ever blanked;
  - Camperships' price wins over the budget `session_fee`; a differing budget fee is listed as a conflict;
  - a budget fee for a session Camperships does not price is copied and listed under "check these"; a teen
    program's fee (config key `type_<name>`) is copied to each session of that program with no price, each also
    listed under "check these";
  - a price whose cm_id has no camp_sessions row that year is "no session" and nothing is invented;
  - a locked season (Round 1 posted) is written anyway and flagged LOCKED;
  - an AG session is skipped and never reported: its fee is its parent's (owner, 2026-12-18).

    uv run python -m scripts.financial_aid.carry_season_facts (--year N | --all) --drop-session-fee [--write]

removes the stale `session_fee` key from each budget config value (every other key, `participant_goal` included,
stays). A year whose prices have not been carried is refused and nothing in it is written. A blank or 0 fee never
refuses; nor does an AG session's (it inherits its parent's fee), nor a `session_<id>` fee whose session has no
camp_sessions row that year: it is dropped and listed as "dropped, no session". Dry run by default.
`--all` covers every year with aid rules plus every year with budget rows.

Run it as a module from the repository root (`-m`).
"""

from __future__ import annotations

import argparse
import asyncio
import functools
import os
import sys
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import date
from decimal import Decimal, InvalidOperation
from typing import Any, Literal

from api.constants.collections import AID_RULES
from api.services.financial_aid_rules_service import AidRulesRepository, FinancialAidRulesService
from api.services.pb_precise_datetime import aid_collection
from api.services.pb_read import pb_read
from api.services.season_facts_repository import SeasonFactsCorruptError, SeasonFactsRepository
from api.utils.pb_filters import pb_escape
from bunking.financial_aid.rules.season_facts import SessionPrice
from bunking.session_fees import AG_SESSION_TYPE
from pocketbase import PocketBase
from scripts.utils.auth import authenticate_pocketbase

Outcome = Literal["written", "unchanged", "missing", "conflict", "no_session", "refused", "dropped"]

BUDGET_CATEGORY = "budget"
SESSION_FEE = "session_fee"
_TEEN_PREFIX = "type_"
_SESSION_PREFIX = "session_"


@dataclass(frozen=True)
class CarryEntry:
    """One season's result. `deadline` is the approved date (None when missing); `existing` the config row's date."""

    year: int
    outcome: Outcome
    deadline: date | None = None
    existing: date | None = None
    raw: object = None  # a corrupt config value as stored (a conflict with no date to show); never overwritten
    locked: bool = False  # a season whose Round 1 has posted: the screen refuses it, only a superuser can set it
    # Price entries (#3048): subject is "deadline" for the entries above, else "price", "family rates", "budget fee"
    # or "session fee". cm_id names the session (None for a whole-year entry); value / existing_value are display
    # strings of the figures; check says why a copied figure needs a look ("" when it does not).
    subject: str = "deadline"
    cm_id: int | None = None
    value: str = ""
    existing_value: str = ""
    check: str = ""
    label: str = ""
    # Where a price's figure came from, for a conflict's wording: the approved rules, or a budget fee it was copied from.
    source: str = "the approved rules"
    no_session: bool = False  # a dropped session_fee whose session has no camp_sessions row that year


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

    @property
    def no_session(self) -> tuple[CarryEntry, ...]:
        return self._of("no_session")

    @property
    def refused(self) -> tuple[CarryEntry, ...]:
        return self._of("refused")

    @property
    def dropped(self) -> tuple[CarryEntry, ...]:
        return self._of("dropped")

    def __add__(self, other: CarryReport) -> CarryReport:
        return CarryReport(self.entries + other.entries, wrote=self.wrote)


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


@dataclass(frozen=True)
class BudgetRow:
    id: str
    config_key: str
    value: dict[str, Any]


class BudgetFees:
    """The `budget` config rows (category budget, subcategory the year): per-session `session_<cm_id>` and per-teen-
    program `type_<name>`. Written as the superuser."""

    def __init__(self, pb: Any) -> None:
        self.pb = pb

    async def rows_for(self, year: int) -> list[Any]:
        rows: list[Any] = await pb_read(
            self.pb.collection("config").get_full_list,
            query_params={
                "filter": f'category = "{pb_escape(BUDGET_CATEGORY)}" && subcategory = "{pb_escape(str(year))}"'
            },
        )
        return rows

    async def years(self) -> list[int]:
        rows = await pb_read(
            self.pb.collection("config").get_full_list,
            query_params={"filter": f'category = "{pb_escape(BUDGET_CATEGORY)}"', "fields": "subcategory"},
        )
        return sorted({int(r.subcategory) for r in rows if str(getattr(r, "subcategory", "")).isdigit()})

    async def write_value(self, year: int, key: str, value: dict[str, Any]) -> None:
        for row in await self.rows_for(year):
            if row.config_key == key:
                await asyncio.to_thread(self.pb.collection("config").update, row.id, {"value": value})


def _money(value: object) -> Decimal | None:
    """A stored fee as money; blank, zero or not a number is no fee."""
    if value is None or isinstance(value, bool):
        return None
    try:
        amount = Decimal(str(value))
    except InvalidOperation:
        return None
    return amount if amount > 0 else None


def _show(amount: Decimal | None) -> str:
    return "" if amount is None else format(amount.normalize(), "f")


def _budget_fees(rows: Iterable[Any]) -> tuple[dict[int, Decimal], dict[str, Decimal]]:
    """The year's budget fees: by session cm_id, and by teen program name. Rows with no usable fee are skipped."""
    by_session: dict[int, Decimal] = {}
    by_program: dict[str, Decimal] = {}
    for row in rows:
        key = str(getattr(row, "config_key", ""))
        value = getattr(row, "value", None)
        fee = _money(value.get(SESSION_FEE)) if isinstance(value, dict) else None
        if fee is None:
            continue
        if key.startswith(_SESSION_PREFIX) and key[len(_SESSION_PREFIX) :].isdigit():
            by_session[int(key[len(_SESSION_PREFIX) :])] = fee
        elif key.startswith(_TEEN_PREFIX) and len(key) > len(_TEEN_PREFIX):
            by_program[key[len(_TEEN_PREFIX) :]] = fee
    return by_session, by_program


async def approved_cost(pb: Any, year: int) -> tuple[dict[int, Decimal], dict[int, tuple[Decimal, Decimal]]]:
    """The newest approved rules' tuition by cm_id and Family Camp (standard, infant) rates by cm_id, read RAW."""
    version = await _rules_service(pb).latest_approved(year, ["cost"])
    if version is None:
        return {}, {}
    cost = version.document.cost
    tuition = {int(cm_id): Decimal(price) for cm_id, price in cost.tuition.items() if _money(price) is not None}
    rates = {
        rate.session_cm_id: (Decimal(rate.standard), Decimal(rate.infant))
        for rate in cost.family_rates
        if _money(rate.standard) is not None and _money(rate.infant) is not None
    }
    return tuition, rates


def _price_entry(
    into: list[CarryEntry],
    year: int,
    locked: bool,
    outcome: Outcome,
    subject: str,
    cm_id: int,
    value: str = "",
    existing: str = "",
    check: str = "",
    source: str = "the approved rules",
) -> None:
    into.append(
        CarryEntry(
            year,
            outcome,
            cm_id=cm_id,
            subject=subject,
            value=value,
            existing_value=existing,
            check=check,
            locked=locked,
            source=source,
        )
    )


async def carry_prices(pb: Any, years: Iterable[int], *, write: bool) -> CarryReport:
    facts = SeasonFactsRepository(pb)
    budget = BudgetFees(pb)
    entries: list[CarryEntry] = []
    for year in years:
        tuition, rates = await approved_cost(pb, year)
        by_session, by_program = _budget_fees(await budget.rows_for(year))
        sessions = {p.cm_id: p for p in await facts.fetch_prices(year)}
        types = await facts.fetch_session_types(year)
        locked = await facts.round_one_posted(year)
        # An AG session's fee is its parent's (owner, 2026-12-18): never written, so never reported either.
        ag = {cm_id for cm_id, session_type in types.items() if session_type == AG_SESSION_TYPE}

        # Budget fees by session: its own key first, else its teen program's.
        fees: dict[int, tuple[Decimal, str]] = {cm_id: (fee, "budget fee") for cm_id, fee in by_session.items()}
        for cm_id, session_type in types.items():
            if cm_id not in fees and session_type in by_program:
                fees[cm_id] = (by_program[session_type], f"program {session_type!r} fee")

        updates: dict[int, SessionPrice] = {}
        year_entries: list[CarryEntry] = []

        add = functools.partial(_price_entry, year_entries, year, locked)

        for cm_id in sorted((set(tuition) | set(rates) | set(fees)) - ag):
            current = updates.get(cm_id) or sessions.get(cm_id)
            if current is None:
                what = "price" if cm_id in tuition else "budget fee" if cm_id in fees else "family rates"
                add("no_session", what, cm_id, _show(tuition.get(cm_id) or (fees.get(cm_id) or (None,))[0]))
                continue
            new_price, check, source = tuition.get(cm_id), "", "the approved rules"
            if new_price is None and cm_id in fees:
                new_price, check = fees[cm_id][0], f"copied from the {fees[cm_id][1]}, not from Camperships"
                source = f"the {fees[cm_id][1]}"
            elif new_price is not None and cm_id in fees and fees[cm_id][0] != new_price:
                add("conflict", "budget fee", cm_id, _show(new_price), _show(fees[cm_id][0]))  # informational
            merged = current
            if new_price is not None:
                if current.price is None:
                    merged = SessionPrice(cm_id, new_price, current.family_rate_standard, current.family_rate_infant)
                    add("written", "price", cm_id, _show(new_price), check=check)
                elif current.price == new_price:
                    add("unchanged", "price", cm_id, _show(new_price), _show(current.price))
                else:
                    add("conflict", "price", cm_id, _show(new_price), _show(current.price), source=source)
            if cm_id in rates:
                standard, infant = rates[cm_id]
                shown = f"standard {_show(standard)}, infant {_show(infant)}"
                held = (current.family_rate_standard, current.family_rate_infant)
                if held == (None, None):
                    merged = SessionPrice(cm_id, merged.price, standard, infant)
                    add("written", "family rates", cm_id, shown)
                elif held == (standard, infant):
                    add("unchanged", "family rates", cm_id, shown, shown)
                else:
                    add("conflict", "family rates", cm_id, shown, f"standard {_show(held[0])}, infant {_show(held[1])}")
            if merged is not current:
                updates[cm_id] = merged
        if write and updates:
            await facts.write_prices(year, list(updates.values()))
        entries.extend(year_entries)
    return CarryReport(tuple(entries), wrote=write)


async def drop_session_fee(pb: Any, years: Iterable[int], *, write: bool) -> CarryReport:
    """Remove `session_fee` from each year's budget config values, once the year's prices are carried."""
    facts = SeasonFactsRepository(pb)
    budget = BudgetFees(pb)
    entries: list[CarryEntry] = []
    for year in years:
        rows = [r for r in await budget.rows_for(year) if isinstance(r.value, dict) and SESSION_FEE in r.value]
        if not rows:
            entries.append(CarryEntry(year, "unchanged", subject="session fee", label="no session_fee left"))
            continue
        prices = await facts.fetch_prices(year)
        sessions = {p.cm_id for p in prices}
        types = await facts.fetch_session_types(year)
        # An AG session's fee is its parent's (owner, 2026-12-18), so it never needs one of its own.
        priced = {p.cm_id for p in prices if p.price is not None} | {
            cm_id for cm_id, session_type in types.items() if session_type == AG_SESSION_TYPE
        }
        missing: set[int] = set()
        orphans: set[str] = set()  # session_<id> rows whose session has no camp_sessions row that year
        for row in rows:
            if _money(row.value[SESSION_FEE]) is None:
                continue  # a blank fee has nothing to carry, whatever its key names
            key = str(row.config_key)
            if key.startswith(_SESSION_PREFIX) and key[len(_SESSION_PREFIX) :].isdigit():
                cm_id = int(key[len(_SESSION_PREFIX) :])
                if cm_id not in sessions:
                    orphans.add(key)  # ruling B7b: no session to carry to never blocks the drop
                    continue
                needed = {cm_id}
            elif key.startswith(_TEEN_PREFIX):
                needed = {cm_id for cm_id, t in types.items() if t == key[len(_TEEN_PREFIX) :]}
                if not needed:
                    missing.add(-1)  # a program with no session this year has nothing carried to
            else:
                needed = set()
            missing |= needed - priced
        if missing:
            ids = ", ".join(str(m) for m in sorted(missing) if m != -1)
            entries.append(
                CarryEntry(
                    year,
                    "refused",
                    subject="session fee",
                    label=f"prices not carried; sessions without one: {ids or 'none found'}",
                )
            )
            continue
        for row in rows:
            if write:
                await budget.write_value(
                    year, str(row.config_key), {k: v for k, v in row.value.items() if k != SESSION_FEE}
                )
            entries.append(
                CarryEntry(
                    year,
                    "dropped",
                    subject="session fee",
                    label=str(row.config_key),
                    no_session=str(row.config_key) in orphans,
                )
            )
    return CarryReport(tuple(entries), wrote=write)


def _price_line(entry: CarryEntry, wrote: bool) -> str:
    where = f"session {entry.cm_id}" if entry.cm_id is not None else entry.label
    lock = (
        " LOCKED, Round 1 has posted; the screen cannot set it." if entry.locked and entry.outcome == "written" else ""
    )
    if entry.outcome == "written":
        verb = "wrote" if wrote else "would write"
        return f"{entry.year}: {verb} {entry.subject} {entry.value} on {where}{lock}"
    if entry.outcome == "unchanged":
        return f"{entry.year}: {where} {entry.subject} unchanged (already {entry.existing_value or entry.label})"
    if entry.outcome == "no_session":
        return f"{entry.year}: no session {entry.cm_id} in camp_sessions for the {entry.subject} {entry.value}; nothing written"
    if entry.outcome == "refused":
        return f"{entry.year}: REFUSED, {entry.label}; nothing was dropped"
    if entry.outcome == "dropped":
        verb = "dropped" if wrote else "would drop"
        orphan = " (dropped, no session: none in camp_sessions that year)" if entry.no_session else ""
        return f"{entry.year}: {verb} session_fee from {entry.label}{orphan}"
    if entry.subject == "budget fee":
        return f"{entry.year}: CONFLICT, {where} budget fee {entry.existing_value} differs from the Camperships price {entry.value}; the price was used"
    return (
        f"{entry.year}: CONFLICT, {where} kept {entry.subject} {entry.existing_value} (already on the session); "
        f"{entry.source} had {entry.value}"
    )


def format_report(report: CarryReport, *, url: str = "") -> str:
    lines = [f"PocketBase: {url}"] if url else []
    for entry in report.entries:
        if entry.subject != "deadline":
            lines.append(_price_line(entry, report.wrote))
        elif entry.outcome == "written":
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
    checks = [e for e in report.written if e.check]
    if checks:
        lines.append("Check these (copied from the old budget fee, never confirmed by Camperships):")
        lines.extend(f"  {e.year}: session {e.cm_id} price {e.value}, {e.check}" for e in checks)
    lines.append(
        f"{len(report.written)} {'written' if report.wrote else 'to write'}, {len(report.unchanged)} unchanged, "
        f"{len(report.missing)} missing, {len(report.conflicts)} conflicts"
        + (f", {len(report.no_session)} with no session" if report.no_session else "")
        + (f", {len(report.refused)} refused" if report.refused else "")
        + (f", {len(report.dropped)} {'dropped' if report.wrote else 'to drop'}" if report.dropped else "")
    )
    if not report.wrote:
        lines.append("Dry run: nothing written (add --write to store it).")
    return "\n".join(lines)


def _client() -> PocketBase:  # authenticated from the environment
    return authenticate_pocketbase(os.getenv("POCKETBASE_URL", "http://localhost:8090"))


async def _all_years(pb: Any) -> list[int]:
    return sorted(set(await rules_years(pb)) | set(await BudgetFees(pb).years()))


async def _run(years: Sequence[int] | None, *, write: bool) -> CarryReport:
    pb = _client()
    chosen = years if years is not None else await _all_years(pb)
    deadlines = await carry_deadlines(pb, chosen, write=write)
    return deadlines + await carry_prices(pb, chosen, write=write)


async def _run_drop(years: Sequence[int] | None, *, write: bool) -> CarryReport:
    pb = _client()
    return await drop_session_fee(pb, years if years is not None else await _all_years(pb), write=write)


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Carry each season's aid deadline and session prices onto the record.")
    which = parser.add_mutually_exclusive_group(required=True)
    which.add_argument("--year", type=int)
    which.add_argument("--all", action="store_true", help="every year with aid rules or budget rows")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--dry-run", action="store_true", help="the default: print what would be written")
    mode.add_argument("--write", action="store_true")
    parser.add_argument(
        "--drop-session-fee", action="store_true", help="instead, remove the old session_fee from the budget rows"
    )
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    if args.write and not os.getenv("POCKETBASE_URL"):
        # authenticate_pocketbase defaults to the local dev server and dev credentials: never write there silently.
        print("Set POCKETBASE_URL to the PocketBase to write to. Nothing was written.", file=sys.stderr)
        return 2
    run = _run_drop if args.drop_session_fee else _run
    report = asyncio.run(run(None if args.all else [args.year], write=args.write))
    print(format_report(report, url=os.getenv("POCKETBASE_URL", "http://localhost:8090")))
    return 0


if __name__ == "__main__":
    sys.exit(main())
