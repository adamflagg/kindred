"""Campership ledger read service (sub-project 4).

Reads the aid_postings ledger the Go transform materializes and shapes it for
finance. Every figure is AID DOLLARS (positive), summed in Decimal and rounded
half-up to cents. The ambiguous bucket is shown and never split, and neither is
a family-level total.

Live and as of a date. aid_postings holds live rows and, as history, the credit
leg of every reversed pair with its reversal_date. With no date a posting counts
when it is not reversed. As of a date D it counts when it was posted before the
end of D in camp time and not reversed by then. The season is always the
posting's year, never derived from a date, and every as-of figure is POSTED
money (decided money belongs to sub-projects 10 and 11).

Flags. A flag is open unless aid_flag_dispositions holds a disposition for
(transaction, flag); an accepted flag stays visible.
"""

from __future__ import annotations

import asyncio
import re
from collections import Counter, defaultdict
from collections.abc import Iterable, Mapping
from datetime import UTC, date, datetime, time, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, Final, NamedTuple

from api.schemas.financial_aid import (
    AidLikeOutside,
    AidPostingLine,
    AidSourceRow,
    AidSourcesResponse,
    CampAidGroup,
    CampAidLevel,
    DanglingDisposition,
    DataQualityResponse,
    FaRequested,
    HouseholdDetailResponse,
    HouseholdEnrollment,
    NetAidTotal,
    NetTotalsResponse,
    OrphanReversal,
    ProgramSplit,
    SessionMismatch,
    SourceChangeOut,
    StaleStaffLink,
    SummaryCell,
    SummaryFund,
    SummaryFundCell,
    SummaryResponse,
    UnclassifiedSource,
    WhoPaid,
)
from api.services.camp_calendar import CAMP_TZ
from api.services.financial_aid_program_labels import ProgramLabelLoader
from api.services.financial_aid_repository import FaRequestRow, FinancialAidRepository
from api.services.lodging_cache_warm import current_season_year
from bunking.financial_aid.errors import FinancialAidError
from bunking.financial_aid.payer import LineMeaning, PayerIndex, Side

_CENT = Decimal("0.01")
_ZERO = Decimal(0)
_WHITESPACE = re.compile(r"\s+")
_HYPHEN = re.compile(r"\s*-\s*")
_DASHES = str.maketrans({"–": "-", "—": "-", "−": "-"})  # en, em, minus

# The OLD funder types whose aid_postings lines are grants (D55): outside grants and funds, and family incentives. No
# Ledger reader reads them any more (who pays a line is the rule's, bunking.financial_aid.payer); Development and the old
# classify / map writes still do, until their own switch and PR 4.
GRANT_FUNDER_TYPES: Final = frozenset({"outside", "incentive"})
# Go's attribution level for money a staff placement put on a request: what a split line's placed dollars read as on
# /summary (D151). Go never emits "decision" and a split's override places nothing, so Go infers a split line's level.
PLACED_BY_STAFF: Final = "override"

# F10's camp-aid shares (R3-2): which share each attribution level counts in. Anything else ("none", or a
# level Go adds later) is not placed. program_family is money attributed to a program (a Family Camp household
# request), so it is placed on a request; only "ambiguous" is at household level, the program table's "Household level"
# row (owner ruling, final audit).
_CAMP_AID_GROUP: Final[Mapping[str, CampAidGroup]] = {
    "override": "placed",
    "decision": "placed",
    "session": "placed",
    "person": "placed",
    "program_family": "placed",
    "ambiguous": "household",
}
_CAMP_AID_ORDER: Final[tuple[CampAidGroup, ...]] = ("placed", "household", "not_placed")
_SHARE = Decimal("0.0001")


def _who_paid_bucket(side: Side) -> str:
    """F10's columns, by who pays the line (who-pays spec §5): camp aid (the camp side), outside grants (an outside
    fund's), or a line nobody has decided. A line decided never aid has no column: no reader counts it."""
    if side == "camp":
        return "camp"
    return "outside" if side == "outside" else "unclassified"


# NetAidTotal.funder_type and AidPostingLine.funder_type, from who pays (who-pays spec §5's table): the old type's
# words, so a reader of those fields reads what it always did. "incentive" is gone (§8): an outside fund's line.
_FUNDER_WORD: Final[Mapping[Side, str]] = {
    "camp": "camp",
    "outside": "outside",
    "undecided": "unknown",
    "not_aid": "unknown",
}


def effective_source_key(posting: Any) -> str:
    """The description a posting reads as: its reclassification's when one names it, else its own (§5.5)."""
    return str(getattr(posting, "effective_source_key", "") or getattr(posting, "source_key", "") or "")


def aid_lines(postings: Iterable[Any], payers: PayerIndex, year: int) -> list[tuple[Any, LineMeaning]]:
    """The postings that are in the Ledger, each with what it means (who-pays spec §5, read once per line from the
    one index the read built): every line but one decided never aid. The sync syncs a primary category's lines
    whatever their payer, so a not-aid line now sits in aid_postings stamped with the old camp copies; it was never
    in the Ledger before, and it is in no figure, list or flag here. An undecided line stays: it is listed, as it
    always was, and counted in no camp or outside total."""
    out: list[tuple[Any, LineMeaning]] = []
    for p in postings:
        meaning = payers.meaning(effective_source_key(p), year)
        if meaning.side != "not_aid":
            out.append((p, meaning))
    return out


def _fund_cell(meaning: LineMeaning, funds: dict[str, SummaryFund]) -> str:
    """The fund a line's summary cell is under, noting the fund in `funds`: its payer when a fund pays it, else "" (an
    undecided line, including one naming a fund that is missing or has no terms by the season)."""
    if meaning.fund is None or meaning.terms is None:
        return ""
    if meaning.payer not in funds:
        funds[meaning.payer] = SummaryFund(key=meaning.payer, name=meaning.fund.name, side=meaning.terms.side)
    return meaning.payer


class NamedSource(NamedTuple):
    """A description as CampMinder writes it, and its aid_sources record id (Money › Funders' `?row=`)."""

    description: str
    source_id: str


def needs_group(source: Any) -> bool:
    """D100 by the OLD fields: an outside (or still-incentive) source with no reporting group (no implied program
    family). No reader uses it now (who-pays PR 2): every one reads the who-pays rule's LineMeaning.needs_group (the
    fund's group in the season). It goes with the old fields in PR 4."""
    return str(source.funder_type) in GRANT_FUNDER_TYPES and not list(source.implied_program_families or [])


def who_paid(side: Side) -> WhoPaid | None:
    """D88's "who paid", from the side who pays the description (who-pays spec §5): the camp's own money, or another
    funder's; None while nobody has decided, or when it is decided never aid."""
    if side == "camp":
        return "the camp"
    if side == "outside":
        return "another funder"
    return None


class FinancialAidNotFoundError(FinancialAidError, LookupError):
    """The requested ledger row, source, link or disposition does not exist."""


class FinancialAidValidationError(FinancialAidError, ValueError):
    """The request is well-formed but not allowed."""


def aid_dollars(amount: Any) -> Decimal:
    return -Decimal(str(amount or 0))


def money(value: Decimal) -> float:
    return float(value.quantize(_CENT, rounding=ROUND_HALF_UP))


def _net_posted(rows: Iterable[Any]) -> Decimal:
    """The net of raw CampMinder-signed ``amount`` values (no sign flip) —
    used for figures that stay in CampMinder's posted sign, not aid dollars."""
    return sum((Decimal(str(r.amount or 0)) for r in rows), _ZERO)


def program_bucket(posting: Any) -> str:
    family = str(posting.program_family or "")
    if family:
        return family
    return "unattributed" if posting.attribution_level == "none" else "ambiguous"


def normalize_aid_label(s: str) -> str:
    """Python twin of Go's normalizeAidLabel (sync/aid_program_family.go)."""
    s = s.strip().lower().translate(_DASHES)
    s = _WHITESPACE.sub(" ", s)
    return _HYPHEN.sub(" - ", s).strip()


def family_household_set(links: Iterable[Any], household_cm_id: int) -> list[int]:
    """Python twin of Go's aidFamilyIndex.HouseholdSet, which returns nothing
    for household <= 0."""
    household_cm_id = int(household_cm_id)
    if household_cm_id <= 0:
        return []
    keys_by_household: dict[int, set[str]] = defaultdict(set)
    households_by_key: dict[str, set[int]] = defaultdict(set)
    for link in links:
        if link.excluded:
            continue
        h = int(link.household_cm_id)
        keys_by_household[h].add(str(link.family_key))
        households_by_key[str(link.family_key)].add(h)
    seen = {household_cm_id}
    queue = [household_cm_id]
    while queue:
        current = queue.pop()
        for key in keys_by_household[current]:
            for other in households_by_key[key]:
                if other not in seen:
                    seen.add(other)
                    queue.append(other)
    return sorted(seen)


def as_of_cutoff(day: date) -> datetime:
    """The first instant after ``day`` ends in camp time, in UTC."""
    return datetime.combine(day + timedelta(days=1), time.min, tzinfo=CAMP_TZ).astimezone(UTC)


def parse_pb_datetime(value: Any) -> datetime | None:
    """A PocketBase date ("2026-03-02 17:00:00.000Z" or a datetime) as aware UTC; None when blank."""
    if isinstance(value, datetime):
        return value if value.tzinfo is not None else value.replace(tzinfo=UTC)
    text = str(value or "").strip()
    if not text:
        return None
    parsed = datetime.fromisoformat(text)
    return parsed if parsed.tzinfo is not None else parsed.replace(tzinfo=UTC)


def live_at(posting: Any, cutoff: datetime | None) -> bool | None:
    """Whether the posting counts: live now (cutoff None) or live at the cutoff.
    None means it cannot be placed in time (no post date, or reversed with no
    reversal date)."""
    reversed_ = bool(posting.is_reversed)
    if cutoff is None:
        return not reversed_
    posted = parse_pb_datetime(posting.post_date)
    if posted is None:
        return None
    if posted >= cutoff:
        return False
    if not reversed_:
        return True
    reversal = parse_pb_datetime(posting.reversal_date)
    if reversal is None:
        return None
    return reversal >= cutoff


def _accepted_index(dispositions: Iterable[Any]) -> dict[tuple[int, str], str]:
    return {(int(d.transaction_cm_id), str(d.flag)): str(d.disposition) for d in dispositions}


accepted_index = _accepted_index  # public for the household page's posting lines (slice 1)


def _flags_of(posting: Any, accepted: Mapping[tuple[int, str], str]) -> tuple[list[str], dict[str, str]]:
    txn = int(posting.transaction_cm_id)
    flags = [str(f) for f in (posting.flags or [])]
    open_flags = sorted(f for f in flags if (txn, f) not in accepted)
    accepted_flags = {f: accepted[(txn, f)] for f in sorted(flags) if (txn, f) in accepted}
    return open_flags, accepted_flags


def posting_line(posting: Any, accepted: Mapping[tuple[int, str], str], meaning: LineMeaning) -> AidPostingLine:
    """One posting as the household views list it. Its funder type and whether it counts toward the budget are who
    pays it (`meaning`, the rule's), never the sync's stamped copies; its source family is still the stamped one."""
    open_flags, accepted_flags = _flags_of(posting, accepted)
    return AidPostingLine(
        transaction_cm_id=int(posting.transaction_cm_id),
        household_cm_id=int(posting.household_cm_id or 0),
        amount=money(aid_dollars(posting.amount)),
        source_key=str(posting.source_key),
        effective_source_key=effective_source_key(posting),
        source_family=str(posting.source_family or "unclassified"),
        funder_type=_FUNDER_WORD[meaning.side],
        counts_toward_budget=meaning.counts_toward_budget,
        post_date=str(posting.post_date or ""),
        is_reversed=bool(posting.is_reversed),
        reversal_date=str(posting.reversal_date or ""),
        transaction_note=str(posting.transaction_note or ""),
        attribution_level=str(posting.attribution_level),
        attribution_method=str(posting.attribution_method),
        program_family=str(posting.program_family or ""),
        attributed_person_cm_id=int(posting.attributed_person_cm_id or 0),
        attributed_session_cm_id=int(posting.attributed_session_cm_id or 0),
        candidate_program_families=list(posting.candidate_program_families or []),
        open_flags=open_flags,
        accepted_flags=accepted_flags,
    )


def household_display_name(household: Any | None, cm_id: int) -> str:
    if household is not None:
        for field in ("mailing_title", "greeting"):
            value = str(getattr(household, field, "") or "").strip()
            if value:
                return value
    return f"Household {cm_id}"


def person_display_name(person: Any) -> str:
    first = str(getattr(person, "preferred_name", "") or "").strip() or str(person.first_name or "").strip()
    return f"{first} {str(person.last_name or '').strip()}".strip()


def _requested(rows: Iterable[FaRequestRow], family: Iterable[int]) -> FaRequested:
    members = set(family)
    picked = [r for r in rows if r.household_cm_id in members]
    return FaRequested(
        summer=max((r.summer for r in picked), default=0.0),
        family_camp=max((r.family_camp for r in picked), default=0.0),
        bmitzvah=max((r.bmitzvah for r in picked), default=0.0),
    )


def _total(postings: Iterable[Any]) -> Decimal:
    return sum((aid_dollars(p.amount) for p in postings), _ZERO)


def source_row(s: Any, meaning: LineMeaning) -> AidSourceRow:
    """One description as Money › Sources lists it. Who paid and whether it needs a group are who pays it (`meaning`:
    its payer's fund in the season read, who-pays spec §5); its other fields are the registry's own, as stored."""
    return AidSourceRow(
        id=str(s.id),
        description_key=str(s.description_key),
        description=str(s.description or ""),
        source_name=str(s.source_name or ""),
        source_family=str(s.source_family),
        funder_type=str(s.funder_type),
        counts_as_aid=bool(s.counts_as_aid),
        counts_toward_budget=bool(s.counts_toward_budget),
        grantor_key=str(getattr(s, "grantor_key", "") or ""),
        implied_program_families=list(s.implied_program_families or []),
        classified_by=str(s.classified_by),
        note=str(s.note or ""),
        needs_group=meaning.needs_group,
        who_paid=who_paid(meaning.side),
        incentive=bool(getattr(s, "incentive", False)),
        payer=str(getattr(s, "payer", "") or ""),
        side=meaning.side,
        decided_at=str(getattr(s, "decided_at", "") or ""),
    )


def source_lines(postings: Iterable[Any]) -> dict[str, tuple[int, Decimal]]:
    """Each description's live lines this season and their net in aid dollars, keyed by the description that
    classifies them now (effective_source_key: after a reclassifying override, the target's; §5.5). Reversed lines
    are out: fetch_postings reads live rows only."""
    counts: Counter[str] = Counter()
    amounts: dict[str, Decimal] = defaultdict(Decimal)
    for p in postings:
        key = effective_source_key(p)
        counts[key] += 1
        amounts[key] += aid_dollars(p.amount)
    return {key: (counts[key], amounts[key]) for key in counts}


def _logged_at(row: Any) -> tuple[datetime, str]:
    return (parse_pb_datetime(getattr(row, "created", None)) or datetime.min.replace(tzinfo=UTC), str(row.id))


def last_changes(rows: Iterable[Any]) -> dict[str, SourceChangeOut]:
    """Each aid_sources record's last logged edit (D105: who and why), by record id: the latest log row naming it."""
    out: dict[str, SourceChangeOut] = {}
    for row in sorted(rows, key=_logged_at):
        at = parse_pb_datetime(getattr(row, "created", None))
        if at is not None:
            out[str(row.entity_id)] = SourceChangeOut(by=str(row.actor or ""), at=at, note=str(row.reason or ""))
    return out


def _unclassified(lines: Iterable[tuple[Any, LineMeaning]], sources: Mapping[str, Any]) -> list[UnclassifiedSource]:
    """Live lines nobody has decided who pays (who-pays spec §5: undecided, including a description aid_sources doesn't
    know), by the description that classifies them now (effective_source_key: a line an override moved onto a decided
    source is resolved; §5.5)."""
    unclassified: dict[str, list[Any]] = defaultdict(list)
    for p, meaning in lines:
        if meaning.side == "undecided":
            unclassified[effective_source_key(p)].append(p)
    return [
        UnclassifiedSource(
            source_key=key,
            description=str(sources[key].description) if key in sources else "",
            postings=len(items),
            amount=money(_total(items)),
        )
        for key, items in sorted(unclassified.items())
    ]


class FinancialAidLedgerService:
    def __init__(self, repo: FinancialAidRepository, *, program_labels: ProgramLabelLoader | None = None) -> None:
        self.repo = repo
        self._program_labels = program_labels  # family (or rules key) → shared program word, by season; None: no labels

    async def _labels(self, year: int) -> Mapping[str, str]:
        return await self._program_labels(year) if self._program_labels is not None else {}

    async def _who_pays(self) -> tuple[PayerIndex, list[Any], list[Any]]:
        """The who-pays index, folded from ONE read each of aid_sources, aid_grantors and aid_fund_terms, with the
        source and grantor rows it was folded from, so a read that also needs those rows reads them no second time."""
        from api.services.financial_aid_fund_terms import payer_index_from_records  # noqa: PLC0415 - it imports this module

        sources, grantors, terms = await asyncio.gather(
            self.repo.fetch_sources(), self.repo.fetch_grantors(), self.repo.fetch_fund_terms()
        )
        return payer_index_from_records(sources, grantors, terms), sources, grantors

    async def _aid_lines(
        self, year: int, *households: Any, **postings: Any
    ) -> tuple[list[tuple[Any, LineMeaning]], PayerIndex, dict[str, Any]]:
        """The season's postings in the Ledger, each with who pays it (aid_lines), the index that said so, and the
        source rows by description key: one postings read and one read of each who-pays table, never per line."""
        rows, (payers, sources, _) = await asyncio.gather(
            self.repo.fetch_postings(year, *households, **postings), self._who_pays()
        )
        return aid_lines(rows, payers, year), payers, {str(s.description_key): s for s in sources}

    async def _counted(self, year: int, as_of: date | None) -> tuple[list[tuple[Any, LineMeaning]], int]:
        """The Ledger's postings that count now (as_of None) or as of the date, each with who pays it, and how many were
        left out of an as-of figure for want of a date."""
        cutoff = as_of_cutoff(as_of) if as_of is not None else None
        lines, _, _ = await (self._aid_lines(year) if cutoff is None else self._aid_lines(year, include_reversed=True))
        counted: list[tuple[Any, LineMeaning]] = []
        undated = 0
        for p, meaning in lines:
            verdict = live_at(p, cutoff)
            if verdict is None:
                undated += 1
            elif verdict:
                counted.append((p, meaning))
        return counted, undated

    async def sources(self, year: int | None = None) -> AidSourcesResponse:
        """Money › Sources (§8.1): every description in the registry with its classification, D88's who paid (and
        the mapped grantor's name), D100's needs-a-group check and D105's last logged change; with `year`, also the
        season's live lines each description classifies and their net. Without it no postings are read. Who paid and
        needs-a-group are who pays the description in `year`, or in the current season when none is named; a line
        decided never aid is no line here."""
        (payers, sources, grantors), changes = await asyncio.gather(self._who_pays(), self.repo.fetch_source_changes())
        season = year if year is not None else await current_season_year(self.repo.pb)
        names = {str(g.key): str(g.name) for g in grantors}
        last = last_changes(changes)
        counted = (
            source_lines(p for p, _ in aid_lines(await self.repo.fetch_postings(year), payers, year))
            if year is not None
            else {}
        )
        rows: list[AidSourceRow] = []
        for s in sources:
            row = source_row(s, payers.meaning(str(s.description_key), season))
            update: dict[str, Any] = {"grantor_name": names.get(row.grantor_key, ""), "last_change": last.get(row.id)}
            if year is not None:
                lines, amount = counted.get(row.description_key, (0, _ZERO))
                update |= {"lines": lines, "amount": money(amount)}
            rows.append(row.model_copy(update=update))
        return AidSourcesResponse(year=year, sources=rows)

    async def household(self, year: int, household_cm_id: int) -> HouseholdDetailResponse:
        links = await self.repo.fetch_links(year)
        family = family_household_set(links, household_cm_id)
        lines, _, _ = await self._aid_lines(year, family, include_reversed=True)
        if not lines:
            raise FinancialAidNotFoundError(f"household {household_cm_id} has no aid ledger rows in {year}")
        accepted = _accepted_index(await self.repo.fetch_dispositions(year))
        people = await self.repo.fetch_household_persons(year, family)
        names = {int(p.cm_id): person_display_name(p) for p in people}
        enrollments = await self.repo.fetch_enrollments(year, sorted(names))
        households = {int(h.cm_id): h for h in await self.repo.fetch_households(year, family)}
        requests = await self.repo.fetch_fa_requests(year, family)
        history = sorted(lines, key=lambda pm: (str(pm[0].post_date or ""), int(pm[0].transaction_cm_id)))
        return HouseholdDetailResponse(
            year=year,
            household_cm_id=household_cm_id,
            display_name=household_display_name(households.get(household_cm_id), household_cm_id),
            family_households=family,
            total_aid=money(_total(p for p, _ in lines if not p.is_reversed)),
            postings=[posting_line(p, accepted, meaning) for p, meaning in history],
            enrollments=sorted(
                (
                    HouseholdEnrollment(
                        person_cm_id=int(e.person_id),
                        name=names.get(int(e.person_id), ""),
                        session_cm_id=int(e.expand["session"].cm_id),
                        session_name=str(e.expand["session"].name),
                        session_type=str(e.expand["session"].session_type),
                        status=str(e.status or ""),
                    )
                    for e in enrollments
                    if (getattr(e, "expand", None) or {}).get("session") is not None
                ),
                key=lambda e: (e.person_cm_id, e.session_cm_id),
            ),
            fa_requested=_requested(requests, family),
        )

    async def summary(
        self, year: int, as_of: date | None = None, *, split_placed: Mapping[int, Decimal] | None = None
    ) -> SummaryResponse:
        """F10: posted totals by program × source family (§8.1), and by program × fund (who-pays spec §7: `fund_cells`
        and the `funds` they name; the family cells stay until the screen moves to funds). `split_placed` (a live read
        from the first ticked season) is Kindred's placement of each split camp-aid line (D151): its placed dollars
        count at "override", as a whole-line staff placement does, never at the level Go's attribution leaves a split
        line at. Without it the levels are Go's. No total and no cell moves either way. Also F10's split by who paid
        (R3-2): `by_program`, the season's three figures, and camp aid's shares by how far it was placed (a split
        line's placed dollars count as placed, D151).

        Who pays each line is the rule's, read once per line from one index (aid_lines): camp aid and what counts
        toward the budget are the camp side, outside grants an outside fund's, and an undecided line is listed under
        "unclassified" (fund "") and counted in neither. A line decided never aid is in nothing."""
        postings, undated = await self._counted(year, as_of)
        names = await self._labels(year)
        amounts: dict[tuple[str, str], Decimal] = defaultdict(Decimal)
        counts: Counter[tuple[str, str]] = Counter()
        households: dict[tuple[str, str], set[int]] = defaultdict(set)
        fund_amounts: dict[tuple[str, str], Decimal] = defaultdict(Decimal)
        fund_counts: Counter[tuple[str, str]] = Counter()
        fund_households: dict[tuple[str, str], set[int]] = defaultdict(set)
        funds: dict[str, SummaryFund] = {}
        by_level: dict[str, Decimal] = defaultdict(Decimal)
        split: dict[str, dict[str, Decimal]] = defaultdict(lambda: defaultdict(Decimal))
        split_postings: Counter[str] = Counter()
        split_households: dict[str, set[int]] = defaultdict(set)
        season: dict[str, Decimal] = defaultdict(Decimal)
        camp_levels: dict[str, Decimal] = defaultdict(Decimal)
        total = budget = _ZERO
        for p, meaning in postings:
            dollars = aid_dollars(p.amount)
            key = (program_bucket(p), str(p.source_family or "unclassified"))
            amounts[key] += dollars
            counts[key] += 1
            households[key].add(int(p.household_cm_id or 0))
            fund_key = _fund_cell(meaning, funds)
            fund_amounts[(key[0], fund_key)] += dollars
            fund_counts[(key[0], fund_key)] += 1
            fund_households[(key[0], fund_key)].add(int(p.household_cm_id or 0))
            who = _who_paid_bucket(meaning.side)
            split[key[0]][who] += dollars
            split_postings[key[0]] += 1
            split_households[key[0]].add(int(p.household_cm_id or 0))
            season[who] += dollars
            placed = _ZERO
            if split_placed is not None and meaning.side == "camp":
                placed = min(split_placed.get(int(p.transaction_cm_id), _ZERO), dollars)
            if placed:
                by_level[PLACED_BY_STAFF] += placed
            if dollars != placed or not placed:
                by_level[str(p.attribution_level)] += dollars - placed
            if who == "camp":
                if placed:
                    camp_levels["placed"] += placed
                if dollars != placed or not placed:
                    camp_levels[_CAMP_AID_GROUP.get(str(p.attribution_level), "not_placed")] += dollars - placed
            total += dollars
            if meaning.counts_toward_budget:
                budget += dollars
        cells = [
            SummaryCell(
                program=k[0],
                program_label=names.get(k[0], ""),
                source_family=k[1],
                amount=money(amounts[k]),
                postings=counts[k],
                households=len(households[k]),
            )
            for k in sorted(amounts)
        ]
        fund_cells = [
            SummaryFundCell(
                program=k[0],
                program_label=names.get(k[0], ""),
                fund_key=k[1],
                amount=money(fund_amounts[k]),
                postings=fund_counts[k],
                households=len(fund_households[k]),
            )
            for k in sorted(fund_amounts)
        ]
        by_program = [
            ProgramSplit(
                program=program,
                program_label=names.get(program, ""),
                camp_aid=money(split[program]["camp"]),
                outside_grants=money(split[program]["outside"]),
                unclassified=money(split[program]["unclassified"]),
                total=money(sum(split[program].values(), _ZERO)),
                postings=split_postings[program],
                households=len(split_households[program]),
            )
            for program in sorted(split)
        ]
        camp = season["camp"]
        camp_aid_levels = [
            CampAidLevel(
                group=group,
                amount=money(camp_levels[group]),
                share=float((camp_levels[group] / camp).quantize(_SHARE, rounding=ROUND_HALF_UP)) if camp > 0 else 0.0,
            )
            for group in _CAMP_AID_ORDER
        ]
        return SummaryResponse(
            year=year,
            as_of=as_of.isoformat() if as_of else None,
            total_aid=money(total),
            counts_toward_budget=money(budget),
            by_level={k: money(v) for k, v in by_level.items()},
            by_level_basis="placements" if split_placed is not None else "attribution",
            cells=cells,
            funds=sorted(funds.values(), key=lambda f: (f.side != "camp", f.name.casefold(), f.key)),
            fund_cells=fund_cells,
            undated_postings=undated,
            by_program=by_program,
            camp_aid=money(camp),
            outside_grants=money(season["outside"]),
            unclassified=money(season["unclassified"]),
            camp_aid_levels=camp_aid_levels,
        )

    async def net_totals(self, year: int, as_of: date | None = None) -> NetTotalsResponse:
        """Net aid by posting household, description, program, camper and session (sub-project 11's seam). Who pays a
        group is its description's (one per group, as the description is in the key), by the rule: its funder type,
        fund and budget flag. A line decided never aid is in no group."""
        postings, undated = await self._counted(year, as_of)
        links = await self.repo.fetch_links(year)
        groups: dict[tuple[int, str, str, int, int], list[Any]] = defaultdict(list)
        meanings: dict[str, LineMeaning] = {}
        for p, meaning in postings:
            key = (
                int(p.household_cm_id or 0),
                effective_source_key(p),
                program_bucket(p),
                int(p.attributed_person_cm_id or 0),
                int(p.attributed_session_cm_id or 0),
            )
            groups[key].append(p)
            meanings[key[1]] = meaning
        rows = []
        for (household, source_key, program, person, session), items in groups.items():
            family = family_household_set(links, household) if household > 0 else []
            first = items[0]
            meaning = meanings[source_key]
            rows.append(
                NetAidTotal(
                    posting_household_cm_id=household,
                    family_id=min(family) if family else 0,
                    family_households=family,
                    effective_source_key=source_key,
                    source_family=str(first.source_family or "unclassified"),
                    funder_type=_FUNDER_WORD[meaning.side],
                    counts_toward_budget=meaning.counts_toward_budget,
                    fund_key=meaning.payer if meaning.counts_as_aid else "",
                    program=program,
                    attributed_person_cm_id=person,
                    attributed_session_cm_id=session,
                    amount=money(_total(items)),
                    postings=len(items),
                    levels=dict(Counter(str(p.attribution_level) for p in items)),
                    last_post_date=max(str(p.post_date or "") for p in items),
                )
            )
        rows.sort(
            key=lambda r: (
                r.family_id,
                r.posting_household_cm_id,
                r.effective_source_key,
                r.program,
                r.attributed_person_cm_id,
                r.attributed_session_cm_id,
            )
        )
        return NetTotalsResponse(
            year=year,
            as_of=as_of.isoformat() if as_of else None,
            total_aid=money(_total(p for p, _ in postings)),
            undated_postings=undated,
            rows=rows,
        )

    async def needs_group_sources(self, year: int) -> list[str]:
        """The descriptions that need a reporting group and classify a live line this season (Today's finance line,
        D100), by key. A line counts under the description that classifies it now (effective_source_key)."""
        return list(await self.needs_group_descriptions(year))

    async def needs_group_descriptions(self, year: int) -> dict[str, NamedSource]:
        """`needs_group_sources`, each key with its description as CampMinder writes it and its record id (Today's
        development chips name the description and open its Funders row, audit D8/X5), in key order. A description
        needs a group when who pays its lines is an outside fund with no group this season (who-pays spec §5)."""
        lines, _, sources = await self._aid_lines(year)
        needing = {effective_source_key(p) for p, meaning in lines if meaning.needs_group}
        return {
            key: NamedSource(str(getattr(sources[key], "description", "") or key), str(sources[key].id))
            for key in sorted(needing)
            if key in sources
        }

    async def unclassified_sources(self, year: int) -> list[UnclassifiedSource]:
        """Data quality's undecided descriptions alone (slice 1's Today), from the postings and who pays them."""
        lines, _, sources = await self._aid_lines(year)
        return _unclassified(lines, sources)

    async def data_quality(self, year: int) -> DataQualityResponse:
        """The ledger's data checks, over the lines in the Ledger (aid_lines): a line decided never aid is synced now
        and flagged by the sync like any other, but nothing here raises it, counts it, or treats it as known."""
        lines, payers, sources = await self._aid_lines(year, include_reversed=True)
        every = [p for p, _ in lines]
        live = [(p, meaning) for p, meaning in lines if not p.is_reversed]
        postings = [p for p, _ in live]
        overrides = await self.repo.fetch_overrides(year)
        dispositions = await self.repo.fetch_dispositions(year)
        links = await self.repo.fetch_links(year)
        reversed_rows = await self.repo.fetch_reversed_aid(year)
        accepted = _accepted_index(dispositions)

        legs: dict[int, list[Any]] = defaultdict(list)
        for r in reversed_rows:
            legs[int(r.cm_id)].append(r)
        orphans = []
        for txn, rows in sorted(legs.items()):
            net = _net_posted(rows)
            if net != 0:
                orphans.append(
                    OrphanReversal(
                        transaction_cm_id=txn, household_cm_id=int(rows[0].household_cm_id or 0), net_posted=money(net)
                    )
                )

        open_counts: Counter[str] = Counter()
        accepted_counts: Counter[str] = Counter()
        flagged = []
        for p, meaning in sorted(live, key=lambda pm: int(pm[0].transaction_cm_id)):
            opened, closed = _flags_of(p, accepted)
            open_counts.update(opened)
            accepted_counts.update(closed.keys())
            if opened:
                flagged.append(posting_line(p, accepted, meaning))

        known = {int(p.transaction_cm_id) for p in every}
        active = [lk for lk in links if not lk.excluded]
        members_by_key: Counter[str] = Counter(str(lk.family_key) for lk in active)
        # An excluded staff row blocks an auto merge into its family_key. If that
        # key no longer exists among the auto links -- a re-keyed family -- the
        # exclusion is a no-op nobody is watching (item 7, final review ruling).
        auto_keys = {str(lk.family_key) for lk in links if lk.source == "auto"}
        cross, unknown = await self._off_season_sessions(year)
        return DataQualityResponse(
            year=year,
            unclassified_sources=_unclassified(live, sources),
            orphan_reversal_legs=orphans,
            flag_counts=dict(open_counts),
            accepted_flag_counts=dict(accepted_counts),
            flagged_postings=flagged,
            no_enrollment_postings=sum(1 for p in postings if p.attribution_level == "none"),
            dangling_overrides=sorted(
                int(o.transaction_cm_id) for o in overrides if int(o.transaction_cm_id) not in known
            ),
            dangling_dispositions=[
                DanglingDisposition(transaction_cm_id=int(d.transaction_cm_id), flag=str(d.flag))
                for d in sorted(dispositions, key=lambda d: (int(d.transaction_cm_id), str(d.flag)))
                if int(d.transaction_cm_id) not in known
            ],
            stale_staff_links=[
                StaleStaffLink(id=str(lk.id), household_cm_id=int(lk.household_cm_id), family_key=str(lk.family_key))
                for lk in links
                if lk.source == "staff"
                and (
                    (not lk.excluded and members_by_key[str(lk.family_key)] < 2)
                    or (lk.excluded and str(lk.family_key) not in auto_keys)
                )
            ],
            cross_season_sessions=cross,
            unknown_sessions=unknown,
            aid_like_outside_categories=await self._aid_like_outside(year, sources, known, payers),
        )

    async def _off_season_sessions(self, year: int) -> tuple[list[SessionMismatch], list[SessionMismatch]]:
        rows = await self.repo.fetch_off_season_session_rows(year, await self.repo.fetch_session_ids(year))
        by_session: dict[int, list[Any]] = defaultdict(list)
        for r in rows:
            by_session[int(r.session_cm_id)].append(r)
        seasons = await self.repo.fetch_session_seasons(sorted(by_session)) if by_session else {}
        cross: list[SessionMismatch] = []
        unknown: list[SessionMismatch] = []
        for session, items in sorted(by_session.items()):
            others = sorted(seasons.get(session, set()) - {year})
            mismatch = SessionMismatch(
                session_cm_id=session,
                transactions=len(items),
                other_seasons=others,
                net_posted=money(_net_posted(items)),
            )
            (cross if others else unknown).append(mismatch)
        return cross, unknown

    async def _aid_like_outside(
        self, year: int, sources: dict[str, Any], in_ledger: set[int], payers: PayerIndex
    ) -> list[AidLikeOutside]:
        """Rows outside the aid categories whose description reads like aid: like a description a fund pays this season
        (who-pays spec §5), and not one already ruled never aid."""
        meaning = {key: payers.meaning(key, year) for key in sources}
        aid_descriptions = sorted(
            {str(s.description) for key, s in sources.items() if meaning[key].counts_as_aid and s.description}
        )
        rows = await self.repo.fetch_aid_like_outside(year, aid_descriptions)
        groups: dict[tuple[int, str], list[Any]] = defaultdict(list)
        for r in rows:
            if int(r.cm_id) in in_ledger:
                continue  # a 3839 row classified as aid is already in the ledger
            key = normalize_aid_label(str(r.description or ""))
            if key in sources and meaning[key].side == "not_aid":
                continue  # staff or the config file already ruled this description is not aid
            groups[(int(r.financial_category_cm_id or 0), str(r.description or ""))].append(r)
        return [
            AidLikeOutside(
                category_cm_id=category,
                description=description,
                transactions=len(items),
                net_posted=money(_net_posted(items)),
            )
            for (category, description), items in sorted(groups.items())
        ]
