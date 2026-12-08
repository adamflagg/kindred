"""PocketBase reads for Reports › Development (Reports back end, Part B; clean spec §5.11, §9.4): the season's
registrations with their sessions and households, the people development counts (age, gender identity), the
earlier seasons' attendance (first-time), aid families
(aid_household_links), the sources, and who pays each one (the who-pays rule's index: a fund's incentive label, D88,
and its program families are its season terms). Its one write (Part C) is a Funding sources edit, through 4a.

Development never reads the raw person_custom_values table (§10) and, but for one carve-out, never
aid_postings.attributed_* (the grants register places outside lines; the camp's money comes from the decisions
season). The carve-out is `outside_credits`: an as-reported season's outside-only family's camper counts only where
the sync placed the line on one person (owner ruling 2026-10-16, #55), and that season's register is never built.

THE PAST SEASONS ARE ONE CACHED WINDOW. `earlier_attendance` used to filter attendees by the campers and
households it was asked about, 50 ids to a filter, households through `person.household_id` -- a join through a
relation, which SQLite cannot index. Measured in production, one open of Development made 82 of those reads and
18.7 s of database time, and the ZIP export repeated all of it. Now every enrolled registration of the window (2017
to the season before the report's, 18,922 rows on a production snapshot) is read once per report year, on the
(year, status_id) index, held as parsed AttendanceRecords in `development_history_cache`, and filtered in Python, so
the report and its ZIP export share one fill. The fill is one read PER SEASON, run concurrently under pb_read's cap
(kindred#3196): the SDK's get_full_list fetches its pages one request at a time and re-counts the filter on every
page, so a single read of the whole window chained 19 pages in series -- 7.3 s in production, twice the old chunks'
wall time for a third of their database work. Its tables (attendees, persons, camp_sessions) are written by the
CampMinder sync only, so `invalidate_server_caches` clears it when a finished sync writes one of them. Do not "fix"
this back to by-id chunks.

Single uvicorn process assumed (docker/Dockerfile.api): with workers this cache is per process.
"""

from __future__ import annotations

import asyncio
from collections.abc import Collection, Iterable, Sequence
from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Any, Final

from api.constants.collections import AID_REPORT_DEFINITIONS, ATTENDEES, CAMP_SESSIONS, PERSONS
from api.dependencies import development_history_cache
from api.schemas.financial_aid import SourceChangeOut
from api.services.financial_aid_grants_service import grantor_retired_at
from api.services.financial_aid_ledger_service import (
    aid_dollars,
    aid_lines,
    effective_source_key,
    last_changes,
    parse_pb_datetime,
    source_lines,
)
from api.services.financial_aid_reported_recipients_repository import ReportedRecipientsRepository, StoredRecipient
from api.services.financial_aid_repository import FinancialAidRepository
from api.services.lodging_cache import cached_by_year
from api.services.lodging_cache_warm import current_season_year
from api.services.pb_read import pb_read
from api.utils.pb_filters import pb_escape
from bunking.financial_aid.change_log import AidOperationResult, AidWrite, commit_aid_writes, race_conflict
from bunking.financial_aid.payer import PayerIndex
from bunking.financial_aid.reports.zips import HouseholdAddress
from bunking.pocketbase_batch import BatchRequestFailedError

PAGE_SIZE: Final = 1000
# The retired by-id read's ids per filter, under PocketBase's 3,500-character filter limit. The past-seasons read no longer
# chunks; the parity test still sizes its fixture past it, to prove the cached read answers what the chunks did.
ID_CHUNK: Final = 50
FIRST_HISTORY_SEASON: Final = 2017  # D99's default: no summer at camp in 2017 on
ENROLLED: Final = 2
CANCELLED_STATUS_IDS: Final = frozenset({32, 256})  # Go's aidCancelledStatusIDs
_FIELDS: Final = (
    "id,person_id,status_id,enrollment_date,effective_date,year,"
    "expand.person.household_id,expand.session.cm_id,expand.session.session_type,expand.session.start_date"
)
# What the past-seasons read depends on: the attendees it pages, the person each one expands to (its own household)
# and the session (expand.session). A sync that writes one of these clears development_history_cache.
DEVELOPMENT_HISTORY_TABLES: Final[tuple[str, ...]] = (ATTENDEES, PERSONS, CAMP_SESSIONS)


@dataclass(frozen=True)
class AttendanceRecord:
    person_cm_id: int
    household_cm_id: int
    session_cm_id: int
    session_type: str
    start: date | None
    status_id: int
    changed_on: date | None  # a cancelled row's day (CampMinder's PostDate); None otherwise
    year: int
    registered_on: date | None = None  # attendees.effective_date: the day the camper registered (Part C)


@dataclass(frozen=True)
class OutsideCreditRecord:
    """A live credit an outside fund pays (aid_postings, by who pays it): who CampMinder posted it to (0 = the
    household), where the sync placed it, its effective description and the program family the sync placed it in."""

    household_cm_id: int
    person_cm_id: int
    attributed_person_cm_id: int
    attribution_level: str
    source_key: str
    program_family: str


@dataclass(frozen=True)
class StoredColumns:
    """A report's saved dated columns (aid_report_definitions, Part C): the record id ("" before the first save)
    and its {season, as_of} pairs."""

    id: str
    columns: tuple[tuple[int, date], ...]


@dataclass(frozen=True)
class PersonRecord:
    person_cm_id: int
    household_cm_id: int
    birthdate: date | None
    gender_identity_name: str
    gender_identity_write_in: str


@dataclass(frozen=True)
class SourceRecord:
    """One aid_sources row: the description and its name, and the line's OLD classification fields. Who pays it, and
    what that fund is in a season (side, incentive label, program families), are the who-pays rule's
    (`DevelopmentRepository.payer_index`); the old fields are read only by Set a Group's line write and its dual write
    of the fund's terms (who-pays PR 1), until PR 4 drops them."""

    id: str
    description_key: str
    source_name: str
    funder_type: str
    incentive: bool
    implied_program_families: tuple[str, ...]
    grantor_key: str = ""  # aid_sources.grantor_key: the description's funder in the grantor directory ("" = none)
    counts_as_aid: bool = True  # aid_sources.counts_as_aid: with grantor_key, whether the line pays through its fund
    source_family: str = ""  # aid_sources.source_family: which aid form question (if any) the line's fund answers


def _day(value: Any) -> date | None:
    text = str(value or "").strip()
    try:
        return date.fromisoformat(text[:10]) if text else None
    except ValueError:
        return None


def attendance_record(record: Any) -> AttendanceRecord:
    expand = getattr(record, "expand", None) or {}
    person = expand.get("person")
    session = expand.get("session")
    status = int(getattr(record, "status_id", 0) or 0)
    changed = parse_pb_datetime(getattr(record, "enrollment_date", None)) if status in CANCELLED_STATUS_IDS else None
    return AttendanceRecord(
        person_cm_id=int(getattr(record, "person_id", 0) or 0),
        household_cm_id=int(getattr(person, "household_id", 0) or 0),
        session_cm_id=int(getattr(session, "cm_id", 0) or 0),
        session_type=str(getattr(session, "session_type", "") or ""),
        start=_day(getattr(session, "start_date", "")),
        status_id=status,
        changed_on=changed.date() if changed is not None else None,
        year=int(getattr(record, "year", 0) or 0),
        registered_on=_day(getattr(record, "effective_date", "")),
    )


def person_record(record: Any) -> PersonRecord:
    return PersonRecord(
        person_cm_id=int(getattr(record, "cm_id", 0) or 0),
        household_cm_id=int(getattr(record, "household_id", 0) or 0),
        birthdate=_day(getattr(record, "birthdate", "")),
        gender_identity_name=str(getattr(record, "gender_identity_name", "") or ""),
        gender_identity_write_in=str(getattr(record, "gender_identity_write_in", "") or ""),
    )


def source_record(record: Any) -> SourceRecord:
    families = getattr(record, "implied_program_families", None) or []
    return SourceRecord(
        id=str(record.id),
        description_key=str(getattr(record, "description_key", "") or ""),
        source_name=str(getattr(record, "source_name", "") or "") or str(getattr(record, "description", "") or ""),
        funder_type=str(getattr(record, "funder_type", "") or ""),
        incentive=bool(getattr(record, "incentive", False)),
        implied_program_families=tuple(sorted(str(f) for f in families)),
        grantor_key=str(getattr(record, "grantor_key", "") or ""),
        counts_as_aid=bool(getattr(record, "counts_as_aid", False)),
        source_family=str(getattr(record, "source_family", "") or ""),
    )


def counted_source_lines(postings: Iterable[Any], payers: PayerIndex, year: int) -> dict[str, tuple[int, Decimal]]:
    """Each description's live lines in `year` and their net (Money > Sources' count, `source_lines`), by the
    description that classifies them now, leaving out every line decided never aid: the sync syncs a primary
    category's lines whatever their payer (who-pays spec §5), so such a line sits in aid_postings, counted on no
    description. An undecided line counts on its own (undecided) description, as it always did, in no fund's."""
    return source_lines(p for p, _ in aid_lines(postings, payers, year))


@dataclass(frozen=True)
class GrantorRecord:
    key: str
    name: str
    retired: bool  # kept for history (aid_grantors.retired_at, D160): it still names its descriptions' row


def grantor_record(record: Any) -> GrantorRecord:
    return GrantorRecord(
        key=str(getattr(record, "key", "") or ""),
        name=str(getattr(record, "name", "") or ""),
        retired=bool(grantor_retired_at(record)),
    )


class _PastSeasons:
    """`cached_by_year` wraps a `(self, year)` method, hence the class."""

    def __init__(self, pb: Any) -> None:
        self.pb = pb

    @cached_by_year(development_history_cache, tables=DEVELOPMENT_HISTORY_TABLES)
    async def past_enrolled(self, year: int) -> tuple[AttendanceRecord, ...]:
        """Every enrolled registration from 2017 to the season before `year`, parsed: the shared records are frozen,
        and no SDK row is held. Each season is its own read and the seasons overlap (see the module docstring)."""
        seasons = await asyncio.gather(
            *(self._enrolled_in(season) for season in range(FIRST_HISTORY_SEASON, int(year)))
        )
        # In id order across the window, as the single read's `sort: id` returned them.
        rows = sorted((row for season in seasons for row in season), key=lambda row: str(row.id))
        by_id = {str(row.id): row for row in rows}  # one record per attendee row, as the chunked read deduped
        return tuple(attendance_record(row) for row in by_id.values())

    async def _enrolled_in(self, season: int) -> list[Any]:
        rows: list[Any] = await pb_read(
            self.pb.collection(ATTENDEES).get_full_list,
            batch=PAGE_SIZE,
            query_params={
                "filter": f"year = {int(season)} && status_id = {ENROLLED}",
                "expand": "person,session",
                "fields": _FIELDS,
                "sort": "id",
            },
        )
        return rows


class DevelopmentRepository:
    def __init__(self, pb: Any) -> None:
        self.pb = pb
        self._aid = FinancialAidRepository(pb)

    async def _page(self, query: dict[str, Any]) -> list[Any]:
        rows: list[Any] = await pb_read(
            self.pb.collection(ATTENDEES).get_full_list, batch=PAGE_SIZE, query_params=query
        )
        return rows

    async def attendances(self, year: int) -> list[AttendanceRecord]:
        """The season's enrolled (2), cancelled (32) and withdrawn (256) registrations: a dated column needs the
        cancelled ones to tell who was still enrolled on its date."""
        rows = await self._page(
            {
                "filter": f"year = {int(year)} && (status_id = 2 || status_id = 32 || status_id = 256)",
                "expand": "person,session",
                "fields": _FIELDS,
                "sort": "id",
            }
        )
        return [attendance_record(row) for row in rows]

    async def registrants(self, year: int) -> set[int]:
        """Everyone with a registration that season, of ANY status (a camper who left early, 16, or was waitlisted,
        8, too): a Campership sheet row loads only for one of them. One read, the person id only."""
        rows = await self._page({"filter": f"year = {int(year)}", "fields": "person_id"})
        return {pid for row in rows if (pid := int(getattr(row, "person_id", 0) or 0)) > 0}

    async def earlier_attendance(
        self, year: int, person_cm_ids: Collection[int], household_cm_ids: Collection[int]
    ) -> list[AttendanceRecord]:
        """Enrolled registrations in the seasons from 2017 to the one before `year`, of these campers and of
        everyone in these households (first-time, D99). A registration's household is its person's OWN household
        that season (`expand.person.household_id`); ids at or below zero match nothing.

        Filtered in Python from the report year's cached whole read (see the module docstring), so a second ask in
        the same report year -- the ZIP export after Development -- reads nothing."""
        people = {int(i) for i in person_cm_ids if int(i) > 0}
        households = {int(i) for i in household_cm_ids if int(i) > 0}
        if not people and not households:
            return []
        # Shielded because the first caller's task runs the fill: a browser disconnect cancels that request, and must
        # not cancel the fill another request waits on (aid_sync_inputs does the same).
        history = await asyncio.shield(_PastSeasons(self.pb).past_enrolled(int(year)))
        return [r for r in history if r.person_cm_id in people or r.household_cm_id in households]

    async def persons(self, year: int, person_cm_ids: Collection[int]) -> list[PersonRecord]:
        return [person_record(row) for row in await self._aid.fetch_persons(year, person_cm_ids)]

    async def households(self, year: int, household_cm_ids: Collection[int]) -> dict[int, HouseholdAddress]:
        """The households' billing addresses (the ZIP read; households are year-scoped records)."""
        rows = await self._aid.fetch_households(year, household_cm_ids)
        return {
            int(row.cm_id): HouseholdAddress(
                str(getattr(row, "billing_postal_code", "") or ""), str(getattr(row, "billing_country", "") or "")
            )
            for row in rows
        }

    async def family_keys(self, year: int) -> dict[int, str]:
        """household -> its aid family (aid_household_links), excluded rows dropped."""
        out: dict[int, str] = {}
        for row in await self._aid.fetch_links(year):
            if not bool(getattr(row, "excluded", False)):
                out.setdefault(int(row.household_cm_id), str(row.family_key))
        return out

    async def sources(self) -> list[SourceRecord]:
        return [source_record(row) for row in await self._aid.fetch_sources()]

    async def payer_index(self) -> PayerIndex:
        """The who-pays rule's index (bunking.financial_aid.payer): each description's payer, the funds and every
        season's fund terms. Inside a page read's aid_build_reads scope its three reads are the ones `sources`,
        `grantors` and `fund_terms` share, so a Development read reads each table once."""
        return await self._aid.fetch_payer_index()

    async def grantors(self) -> list[GrantorRecord]:
        return [grantor_record(row) for row in await self._aid.fetch_grantors()]

    async def fund_terms(self) -> list[Any]:
        """Every aid_fund_terms record (who-pays spec §5): a Set a Group edit keeps its fund's season terms in step."""
        return await self._aid.fetch_fund_terms()

    async def current_season(self) -> int:
        """The current season: a terms edit to an earlier season pins the later ones up to here."""
        return await current_season_year(self.pb)

    async def report_columns(self, report: str) -> StoredColumns:
        rows: list[Any] = await pb_read(
            self.pb.collection(AID_REPORT_DEFINITIONS).get_full_list,
            batch=PAGE_SIZE,
            query_params={"filter": f"report = '{pb_escape(report)}'", "sort": "id"},
        )
        if not rows:
            return StoredColumns("", ())
        raw = getattr(rows[0], "columns", None) or []
        pairs = tuple(
            (int(c["season"]), date.fromisoformat(str(c["as_of"])[:10]))
            for c in raw
            if isinstance(c, dict) and "season" in c and "as_of" in c
        )
        return StoredColumns(str(rows[0].id), pairs)

    async def source(self, source_id: str) -> SourceRecord | None:
        row = await self._aid.get_source(source_id)
        return source_record(row) if row is not None else None

    async def reported_recipients(self, year: int) -> list[StoredRecipient]:
        """A past season's Campership sheet, as loaded (owner ruling 2026-10-16): its summer age lines' only source."""
        return await ReportedRecipientsRepository(self.pb).reported_recipients(year)

    async def outside_credits(self, year: int, payers: PayerIndex) -> list[OutsideCreditRecord]:
        """The season's live outside credits (#55: an outside-only family's camper, when certain): the lines an outside
        fund pays in `year`, by who pays their effective description (who-pays spec §5), never the sync's stamped
        funder_type. `aid_dollars > 0`: the column keeps CampMinder's sign, so a credit is negative there."""
        return [
            OutsideCreditRecord(
                household_cm_id=int(p.household_cm_id or 0),
                person_cm_id=int(p.person_cm_id or 0),
                attributed_person_cm_id=int(p.attributed_person_cm_id or 0),
                attribution_level=str(p.attribution_level or ""),
                source_key=key,
                program_family=str(p.program_family or ""),
            )
            for p in await self._aid.fetch_postings(year)
            if payers.meaning(key := effective_source_key(p), year).side == "outside" and aid_dollars(p.amount) > 0
        ]

    async def reported_recipient(self, record_id: str) -> StoredRecipient | None:
        return await ReportedRecipientsRepository(self.pb).reported_recipient(record_id)

    async def source_lines(self, year: int, payers: PayerIndex) -> dict[str, tuple[int, Decimal]]:
        """Each description's live lines this season and their net, by the description that classifies them now
        (after any reclassifying override), no line decided never aid (`counted_source_lines`): Money > Sources'
        count, so Funding sources' agrees with it."""
        return counted_source_lines(await self._aid.fetch_postings(year), payers, year)

    async def source_changes(self) -> dict[str, SourceChangeOut]:
        """Each aid_sources record's last logged edit, any season (Money > Sources' last change)."""
        return last_changes(await self._aid.fetch_source_changes())

    async def commit(self, writes: Sequence[AidWrite], *, actor: str, reason: str | None = None) -> AidOperationResult:
        """A Funding sources edit and its aid_change_log row, in one batch (4a). A batch that lost a race (the row
        someone removed first) is G6's AidWriteConflictError, answered 409 by _reports_http: nothing was written. Any
        other refused batch goes through as it is."""
        try:
            return await asyncio.to_thread(commit_aid_writes, self.pb, writes, actor=actor, reason=reason)
        except BatchRequestFailedError as exc:
            if (conflict := race_conflict(exc)) is not None:
                raise conflict from exc
            raise
