"""An in-memory twin of DevelopmentRepository (Reports back end, Parts B and C). Its one write (a Funding sources
edit) runs 4a's real commit_aid_writes over a fake batch. Fictional only (tests/CLAUDE.md)."""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import date
from decimal import Decimal
from types import SimpleNamespace
from typing import Any, Final, cast

import httpx

from api.constants.collections import AID_FUND_TERMS, AID_REPORT_DEFINITIONS, AID_REPORTED_RECIPIENTS, AID_SOURCES
from api.schemas.financial_aid import SourceChangeOut
from api.services.financial_aid_development_repository import (
    AttendanceRecord,
    GrantorRecord,
    OutsideCreditRecord,
    PersonRecord,
    SourceRecord,
    StoredColumns,
    counted_source_lines,
)
from api.services.financial_aid_fund_terms import fund_terms_from_record, fund_terms_record
from api.services.financial_aid_ledger_service import last_changes
from api.services.financial_aid_reported_recipients_repository import (
    StoredRecipient,
    recipient_fields,
    recipient_from_record,
)
from bunking.financial_aid.change_log import COLLECTION, AidOperationResult, AidWrite, commit_aid_writes
from bunking.financial_aid.payer import (
    BASE_TERMS_YEAR,
    NOT_AID,
    OWN_AID_KEY,
    UNDECIDED,
    Fund,
    FundTerms,
    PayerIndex,
)
from bunking.financial_aid.reports.zips import HouseholdAddress
from pocketbase import PocketBase
from tests.unit.api.services.financial_aid_fakes import _BatchTwin


def went(
    person: int,
    household: int,
    session: int = 1000101,
    *,
    session_type: str = "main",
    year: int = 2027,
    status: int = 2,
    start: date = date(2027, 6, 20),
    changed_on: date | None = None,
    registered_on: date | None = None,
) -> AttendanceRecord:
    return AttendanceRecord(person, household, session, session_type, start, status, changed_on, year, registered_on)


@dataclass(frozen=True)
class FixtureSource(SourceRecord):
    """A fixture's aid_sources row in the shorthand these tests were written in, before who pays (who-pays PR 4
    dropped these columns): the fake derives each line's payer and its fund's 2017 terms from them, as the PR 1
    backfill did, so a fixture need not spell out funds. Production's SourceRecord reads none of them."""

    funder_type: str = ""
    incentive: bool = False
    implied_program_families: tuple[str, ...] = ()
    grantor_key: str = ""
    counts_as_aid: bool = True
    source_family: str = ""


# The aid form question a fixture line's family answers, as the PR 1 backfill read it.
_FORM_QUESTION_BY_FAMILY: Final[Mapping[str, str]] = {
    "one_happy_camper": "one_happy_camper",
    "synagogue_federation": "synagogue",
}


def _fixture_payer(source: SourceRecord) -> str | None:
    """The PR 1 backfill's per-line rule over a fixture's shorthand (1500000258_aid_who_pays.js decideWhoPays); None
    where the backfill STOPs. A plain SourceRecord carries no shorthand: undecided."""
    if not isinstance(source, FixtureSource):
        return UNDECIDED
    funder_type, counts = source.funder_type, source.counts_as_aid
    if funder_type in ("", "unknown"):
        return UNDECIDED
    if funder_type == "camp":
        return OWN_AID_KEY if counts else NOT_AID
    if funder_type in ("outside", "incentive"):
        if not counts:
            return NOT_AID
        if source.grantor_key in ("", NOT_AID, OWN_AID_KEY):
            return None
        return source.grantor_key
    return None


@dataclass
class FakeDevelopmentStore:
    registrations: list[AttendanceRecord] = field(default_factory=list)
    earlier: list[AttendanceRecord] = field(default_factory=list)
    people: list[PersonRecord] = field(default_factory=list)
    homes: dict[int, HouseholdAddress] = field(default_factory=dict)
    families: dict[int, str] = field(default_factory=dict)
    source_rows: list[SourceRecord] = field(default_factory=list)
    grantor_rows: list[GrantorRecord] = field(default_factory=list)
    posting_rows: list[Any] = field(
        default_factory=list
    )  # this season's live aid_postings (the real source_lines reads them)
    change_rows: list[Any] = field(
        default_factory=list
    )  # aid_change_log rows about aid_sources (the real last_changes reads them)
    earlier_reads: list[tuple[frozenset[int], frozenset[int]]] = field(default_factory=list)
    # aid_reported_recipients: a past season's Campership sheet, as loaded (owner ruling 2026-10-16)
    recipient_rows: list[StoredRecipient] = field(default_factory=list)
    recipient_reads: list[int] = field(default_factory=list)
    credit_rows: dict[int, list[OutsideCreditRecord]] = field(default_factory=dict)  # #55: by season
    columns: StoredColumns = field(default_factory=lambda: StoredColumns("", ()))
    log: list[dict[str, Any]] = field(default_factory=list)  # every aid_change_log row that committed
    operations: list[list[AidWrite]] = field(default_factory=list)  # every commit attempted
    terms_rows: list[Any] = field(default_factory=list)  # aid_fund_terms records (who-pays spec §5)
    season: int = 2027  # the current season: an edit to an earlier one pins the later seasons up to here
    # aid_sources.payer by description_key. A source not named here reads as the PR 1 backfill decided it from its old
    # fields (`_backfilled_payer`).
    payers: dict[str, str] = field(default_factory=dict)
    payer_reads: int = 0  # how many times a who-pays index was read

    async def fund_terms(self) -> list[Any]:
        self._backfill()
        return list(self.terms_rows)

    async def payer_index(self) -> PayerIndex:
        """The who-pays rule's index over this store's rows, as the database holds them after the PR 1 backfill: each
        source's payer (`payers`, else the backfill's), the funds (`grantor_rows`, and any fund a payer names that the
        fixture gives no directory row), and every fund's terms (`terms_rows`, backfilled). Most fixtures predate
        funds, hence the defaults."""
        self.payer_reads += 1
        self._backfill()
        payers = self._payers()
        funds = {g.key: Fund(g.key, g.name, g.retired, "") for g in self.grantor_rows}
        for key in set(payers.values()) - {UNDECIDED, NOT_AID} - set(funds):
            funds[key] = Fund(key, key, False, "")
        terms = {(t.fund_key, t.year): t for t in map(fund_terms_from_record, self.terms_rows)}
        return PayerIndex(payers, funds, terms)

    def _payers(self) -> dict[str, str]:
        return {s.description_key: self._payer(s) for s in self.source_rows}

    def _backfill(self) -> None:
        """A fund a payer names with no aid_fund_terms row gets the one 2017 row the PR 1 backfill writes from its
        lines (`_backfilled_terms`), stored as the backfill stores it, so a reader and a writer read the same terms."""
        payers = self._payers()
        stored = {str(r.fund_key) for r in self.terms_rows}
        for key in sorted(set(payers.values()) - {UNDECIDED, NOT_AID} - stored):
            lines = [s for s in self.source_rows if payers[s.description_key] == key]
            record = fund_terms_record(_backfilled_terms(key, lines))
            self.terms_rows.append(SimpleNamespace(id=f"aftbf{len(self.terms_rows):010d}", **record))

    def _payer(self, source: SourceRecord) -> str:
        return self.payers.get(source.description_key, _backfilled_payer(source))

    async def current_season(self) -> int:
        return self.season

    async def attendances(self, year: int) -> list[AttendanceRecord]:
        """As DevelopmentRepository.attendances: the season's enrolled, cancelled and withdrawn registrations."""
        return [r for r in self.registrations if r.year == year and r.status_id in {2, 32, 256}]

    async def registrants(self, year: int) -> set[int]:
        """As DevelopmentRepository.registrants: everyone with a registration that season, of any status."""
        return {r.person_cm_id for r in self.registrations if r.year == year}

    async def earlier_attendance(
        self, year: int, person_cm_ids: Iterable[int], household_cm_ids: Iterable[int]
    ) -> list[AttendanceRecord]:
        persons, households = frozenset(person_cm_ids), frozenset(household_cm_ids)
        self.earlier_reads.append((persons, households))
        return [
            r for r in self.earlier if r.year < year and (r.person_cm_id in persons or r.household_cm_id in households)
        ]

    async def persons(self, year: int, person_cm_ids: Iterable[int]) -> list[PersonRecord]:
        wanted = set(person_cm_ids)
        return [p for p in self.people if p.person_cm_id in wanted]

    async def households(self, year: int, household_cm_ids: Iterable[int]) -> dict[int, HouseholdAddress]:
        wanted = set(household_cm_ids)
        return {h: a for h, a in self.homes.items() if h in wanted}

    async def family_keys(self, year: int) -> dict[int, str]:
        return dict(self.families)

    async def sources(self) -> list[SourceRecord]:
        return list(self.source_rows)

    async def grantors(self) -> list[GrantorRecord]:
        return list(self.grantor_rows)

    async def reported_recipients(self, year: int) -> list[StoredRecipient]:
        self.recipient_reads.append(year)
        return [r for r in self.recipient_rows if r.recipient.year == year]

    async def outside_credits(self, year: int, payers: PayerIndex | None = None) -> list[OutsideCreditRecord]:
        """The credits as given: which lines are outside credits is the real repository's (tested there)."""
        return list(self.credit_rows.get(year, []))

    async def reported_recipient(self, record_id: str) -> StoredRecipient | None:
        return next((r for r in self.recipient_rows if r.id == record_id), None)

    async def source_lines(self, year: int, payers: PayerIndex | None = None) -> dict[str, tuple[int, Decimal]]:
        return counted_source_lines(self.posting_rows, payers or await self.payer_index(), year)

    async def source_changes(self) -> dict[str, SourceChangeOut]:
        return last_changes(self.change_rows)

    async def report_columns(self, report: str) -> StoredColumns:
        return self.columns

    async def source(self, source_id: str) -> SourceRecord | None:
        return next((s for s in self.source_rows if s.id == source_id), None)

    async def commit(self, writes: Sequence[AidWrite], *, actor: str, reason: str | None = None) -> AidOperationResult:
        self.operations.append(list(writes))
        return commit_aid_writes(cast(PocketBase, _BatchTwin(self)), writes, actor=actor, reason=reason)

    def apply_batch(self, requests: list[dict[str, Any]]) -> httpx.Response:
        results: list[dict[str, Any]] = []
        for item in requests:
            parts = item["url"].strip("/").split("/")
            collection, body = parts[2], dict(item.get("body") or {})
            if collection == COLLECTION:
                self.log.append(body)
            elif collection == AID_SOURCES and item["method"] == "PATCH":
                at = next(i for i, s in enumerate(self.source_rows) if s.id == parts[4])
                current = self.source_rows[at]
                families = body.get("implied_program_families", current.implied_program_families)
                self.source_rows[at] = replace(
                    current,
                    implied_program_families=tuple(families),
                    incentive=bool(body.get("incentive", current.incentive)),
                )
            elif collection == AID_FUND_TERMS:
                self._write_terms(item["method"], parts, body)
            elif collection == AID_REPORTED_RECIPIENTS:
                self._write_recipient(item["method"], parts, body)
            elif collection == AID_REPORT_DEFINITIONS:
                pairs = tuple((int(c["season"]), date.fromisoformat(c["as_of"])) for c in body["columns"])
                self.columns = StoredColumns(self.columns.id or "rdf000000000001", pairs)
            else:
                raise AssertionError(f"development must not write {collection} ({item['method']})")
            results.append({"status": 200, "body": {**body, "id": parts[-1]}})
        return httpx.Response(200, json=results)

    def _write_terms(self, method: str, parts: list[str], body: dict[str, Any]) -> None:
        if method == "POST":
            record_id = str(body.pop("id", "") or f"aft{len(self.terms_rows) + 1:012d}")
            self.terms_rows.append(SimpleNamespace(id=record_id, **body))
            return
        at = next(i for i, r in enumerate(self.terms_rows) if r.id == parts[4])
        self.terms_rows[at] = SimpleNamespace(**{**vars(self.terms_rows[at]), **body})

    def _write_recipient(self, method: str, parts: list[str], body: dict[str, Any]) -> None:
        if method == "POST":
            record_id = str(body.pop("id", "") or f"rrc{len(self.recipient_rows) + 1:012d}")
            self.recipient_rows.append(recipient_from_record(SimpleNamespace(id=record_id, **body)))
            return
        at = next(i for i, r in enumerate(self.recipient_rows) if r.id == parts[4])
        if method == "DELETE":
            del self.recipient_rows[at]
            return
        current = self.recipient_rows[at]
        merged = {**_recipient_body(current), **body}
        self.recipient_rows[at] = recipient_from_record(SimpleNamespace(id=current.id, **merged))


def _backfilled_payer(source: SourceRecord) -> str:
    """The payer the PR 1 backfill gives a line from its old fields. An outside line naming no grantor, where the
    backfill STOPs, is paid by a fund keyed by its own description: the old fixtures' one-description funders."""
    payer = _fixture_payer(source)
    return source.description_key if payer is None else payer


def _backfilled_terms(fund_key: str, lines: Sequence[SourceRecord]) -> FundTerms:
    """The 2017 row the backfill writes for a fund from the lines it pays: the camp's own fund by request with no
    program list; an outside fund paying the union of its lines' families, with the incentive label they agree on
    (none when they disagree, as the first dual write leaves it) and the one aid form question they answer."""
    camp = fund_key == OWN_AID_KEY
    shorthand = [line for line in lines if isinstance(line, FixtureSource)]
    flags = {line.incentive for line in shorthand}
    questions = {q for line in shorthand if (q := _FORM_QUESTION_BY_FAMILY.get(line.source_family))}
    return FundTerms(
        fund_key=fund_key,
        year=BASE_TERMS_YEAR,
        side="camp" if camp else "outside",
        by_request=camp,
        program_families=frozenset()
        if camp
        else frozenset(f for line in shorthand for f in line.implied_program_families),
        incentive=not camp and flags == {True},
        pays_last=False,
        aid_form_question=questions.pop() if len(questions) == 1 else "",
        changed_at="",
    )


def _recipient_body(stored: StoredRecipient) -> dict[str, Any]:
    return recipient_fields(stored.recipient)
