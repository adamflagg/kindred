"""aid_decisions and aid_hold_events reads, and the names the Requests grid shows (campership sub-project
10a, follow-up 3b).

Extends the intake repository, so the decisions service reads the applications, requests,
corrections, sessions, payer shares and equity answers casework reads, converted the same way, and
writes through the same `commit` (sub-project 4a's commit_aid_writes)."""

from __future__ import annotations

import asyncio
import json
import re
from collections.abc import Collection, Iterable, Mapping
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any, Final

from api.constants.collections import (
    AID_APPLICATION_CORRECTIONS,
    AID_APPLICATIONS,
    AID_ATTRIBUTION_OVERRIDES,
    AID_CANCELLATIONS,
    AID_DECISIONS,
    AID_FUND_TERMS,
    AID_GRANT_PLACEMENTS,
    AID_GRANTS,
    AID_HOLD_EVENTS,
    AID_HOUSEHOLD_LINKS,
    AID_PAYER_SHARES,
    AID_POSTINGS,
    AID_RAISED_HOLDS,
    AID_REQUESTS,
    AID_SOURCES,
    ATTENDEES,
    CAMP_SESSIONS,
    PERSON_CUSTOM_VALUES,
    PERSONS,
    SYNC_RUNS,
)
from api.services.aid_sync_inputs import aid_sync_inputs
from api.services.financial_aid_cancellations import CancelEvent, EnrollmentState, parse_reason
from api.services.financial_aid_change_log_reads import fetch_change_log
from api.services.financial_aid_grant_hold import GrantHoldFacts, aid_families, fund_groups
from api.services.financial_aid_grant_placements import PlacementRecord, placement_record
from api.services.financial_aid_grants_register import Placement
from api.services.financial_aid_intake_repository import (
    EQUITY_FIELD_CM_IDS,
    FinancialAidIntakeRepository,
    allowlist_filter,
)
from api.services.financial_aid_intake_types import SessionRow
from api.services.financial_aid_ledger_service import (
    aid_dollars,
    effective_source_key,
    household_display_name,
    parse_pb_datetime,
    person_display_name,
)
from api.services.financial_aid_march_file import HouseholdAttendee
from api.services.financial_aid_money_ledger import LedgerLine
from api.services.financial_aid_raised_holds import RaisedHold, raised_hold_record
from api.services.financial_aid_reconciliation import (
    CampLine,
    LineOverride,
    SplitPart,
    camp_date,
    counted_line,
    counted_placement,
    override_placement,
    override_split,
)
from api.services.financial_aid_repository import FinancialAidRepository
from api.services.financial_aid_to_place import (
    LEFT_DISPOSITION,
    REMOVAL_SERVICES,
    TO_PLACE_FLAG,
    GrantLineRow,
    LeftLine,
    LineDetail,
    LinkRow,
    OverrideRow,
    SeasonLine,
    SinceCorrection,
    SinceLog,
    SinceRecords,
    SourceRow,
    Synced,
    SyncRemoval,
)
from api.services.pb_precise_datetime import aid_collection
from api.services.pb_read import pb_read
from api.utils.pb_filters import pb_escape
from bunking.financial_aid.change_log import COLLECTION as AID_CHANGE_LOG
from bunking.financial_aid.change_replay import LogRow
from bunking.financial_aid.decisions import EVENT_KINDS, HOLD_EVENT_KINDS, DecisionEvent, HoldEvent
from bunking.financial_aid.payer import LineMeaning, PayerIndex

# Events that carry no amount: PocketBase stores 0 for an unset number, which must not read as $0.
_NO_AMOUNT: Final = frozenset({"approve", "refuse", "unpost", "accept", "unaccept", "match_unpost", "unmark"})
_PB_ID: Final = re.compile(r"^[a-z0-9]{15}$")


def _date(value: Any) -> date | None:
    text = str(value or "").strip()
    return date.fromisoformat(text[:10]) if text else None


def _json_list(value: Any) -> list[Any]:
    if isinstance(value, str):
        value = json.loads(value) if value.strip() else None
    return list(value) if value else []


def _json_object(value: Any) -> dict[str, Any] | None:
    if isinstance(value, str):
        value = json.loads(value) if value.strip() else None
    return dict(value) if value else None


def decision_event(record: Any) -> DecisionEvent:
    """One aid_decisions record as an event."""
    kind = str(record.event)
    if kind not in EVENT_KINDS:
        raise ValueError(f"aid_decisions {record.id}: unknown event {kind!r}")
    created = parse_pb_datetime(getattr(record, "created", None))
    if created is None:
        raise ValueError(f"aid_decisions {record.id} has no created time")
    version = int(getattr(record, "rules_version", 0) or 0)
    return DecisionEvent(
        id=str(record.id),
        request_id=str(record.request),
        round=int(record.round),
        kind=kind,
        created=created,
        amount=None if kind in _NO_AMOUNT else Decimal(str(getattr(record, "amount", 0) or 0)),
        effective_on=_date(getattr(record, "effective_on", "")),
        statement_of_need=str(getattr(record, "statement_of_need", "") or ""),
        decision_type=str(getattr(record, "decision_type", "") or ""),
        needs_approval=bool(getattr(record, "needs_approval", False)),
        lock_source=str(getattr(record, "lock_source", "") or ""),
        rules_version=version or None,
        snapshot=_json_object(getattr(record, "snapshot", None)),
        note=str(getattr(record, "note", "") or ""),
        actor=str(getattr(record, "actor", "") or ""),
    )


def ledger_run_covers(trigger: str, recorded_year: int, season: int) -> bool:
    """Whether a successful aid_postings or financial_transactions run counts for `season`: a
    scheduled (window) run recorded within season-1..season+1, or any other run (manual, pinned)
    recorded as that season."""
    if trigger in _SCHEDULED_TRIGGERS:
        return abs(recorded_year - season) <= 1
    return recorded_year == season


def camp_line(record: Any, meaning: LineMeaning | None = None) -> CampLine:
    """One camp-aid aid_postings record as a line, in aid dollars (CampMinder's sign flipped). `meaning` (who pays it,
    by the who-pays rule) names the match fund when a camp fund pays it (`CampLine.camp_fund_key`)."""
    return CampLine(
        transaction_cm_id=int(record.transaction_cm_id),
        household_cm_id=int(record.household_cm_id or 0),
        person_cm_id=int(record.person_cm_id or 0),
        amount=aid_dollars(record.amount),
        post_date=parse_pb_datetime(getattr(record, "post_date", None)),
        is_reversed=bool(record.is_reversed),
        reversal_date=parse_pb_datetime(getattr(record, "reversal_date", None)),
        attributed_person_cm_id=int(getattr(record, "attributed_person_cm_id", 0) or 0),
        attributed_session_cm_id=int(getattr(record, "attributed_session_cm_id", 0) or 0),
        program_family=str(getattr(record, "program_family", "") or ""),
        attribution_level=str(getattr(record, "attribution_level", "") or ""),
        description_key=str(getattr(record, "effective_source_key", "") or ""),
        recorded_at=parse_pb_datetime(getattr(record, "created", None)),
        updated_at=parse_pb_datetime(getattr(record, "updated", None)),
        camp_fund_key=meaning.payer if meaning is not None and meaning.camp_fund else "",
    )


def _birth_day(text: str) -> date | None:
    try:
        return date.fromisoformat(text[:10]) if text else None
    except ValueError:
        return None


def camper_name(record: Any) -> tuple[str, str]:
    """A persons record's first and last name as CampMinder holds them, never the preferred name (the March file)."""
    return (
        str(getattr(record, "first_name", "") or "").strip(),
        str(getattr(record, "last_name", "") or "").strip(),
    )


def ledger_line(record: Any, meaning: LineMeaning) -> LedgerLine:
    """Any aid_postings record the Ledger holds, as Money > Ledger reads it: its money and dates as a line (camp_line),
    and who pays it (`meaning`, the who-pays rule over its effective description: its side and fund)."""
    return LedgerLine(
        line=camp_line(record, meaning),
        side=meaning.side,
        source_key=effective_source_key(record),  # the description who pays is read from (its own when none moved it)
        flags=tuple(sorted({str(flag) for flag in _json_list(getattr(record, "flags", None))})),
        fund_key=meaning.payer if meaning.counts_as_aid else "",
    )


def line_override(record: Any) -> LineOverride:
    """An aid_attribution_overrides record: what it places, with the id its log rows carry, and the
    parts of a split (SP11-rest)."""
    return LineOverride(
        id=str(getattr(record, "id", "")),
        transaction_cm_id=int(record.transaction_cm_id),
        attributed_person_cm_id=int(record.attributed_person_cm_id or 0),
        attributed_session_cm_id=int(record.attributed_session_cm_id or 0),
        program_family=str(record.program_family or ""),
        split=override_split({"split": getattr(record, "split", None)}),
    )


def line_placement(record: Any) -> Placement | None:
    """An aid_attribution_overrides record as a placement; None for a reclassify-only override.
    Unlike the grants read, an override naming only a session places a line too (a Family Camp
    placement names no person)."""
    return override_placement(line_override(record).fields())


_CANCEL_KINDS: Final = frozenset({"cancel", "reopen"})
# Enrolled, cancelled, withdrawn: the only attendee statuses a cancellation turns on.
_ENROLLMENT_FILTER: Final = "status_id = 2 || status_id = 32 || status_id = 256"
# The statuses _ENROLLMENT_FILTER names, which stays the one place they are listed: fetch_enrollment_states now
# selects them in Python from layer 1's whole-season registrations.
_ENROLLMENT_STATUS_IDS: Final = frozenset(int(s) for s in re.findall(r"status_id = (\d+)", _ENROLLMENT_FILTER))


def cancel_event(record: Any) -> CancelEvent:
    """One aid_cancellations record as an event (sub-project 10b-2)."""
    kind = str(record.event)
    if kind not in _CANCEL_KINDS:
        raise ValueError(f"aid_cancellations {record.id}: unknown event {kind!r}")
    created = parse_pb_datetime(getattr(record, "created", None))
    if created is None:
        raise ValueError(f"aid_cancellations {record.id} has no created time")
    return CancelEvent(
        id=str(record.id),
        request_id=str(record.request),
        kind="cancel" if kind == "cancel" else "reopen",
        created=created,
        reason=parse_reason(getattr(record, "reason", "")),
        in_kindred=bool(getattr(record, "in_kindred", False)),
        note=str(getattr(record, "note", "") or ""),
        actor=str(getattr(record, "actor", "") or ""),
    )


def enrollment_state(record: Any) -> EnrollmentState:
    """One attendees record (expanded person and session) as an enrollment state."""
    expand = getattr(record, "expand", None) or {}
    changed = parse_pb_datetime(getattr(record, "enrollment_date", None))
    return EnrollmentState(
        person_cm_id=int(record.person_id or 0),
        household_cm_id=int(getattr(expand.get("person"), "household_id", 0) or 0),
        session_cm_id=int(getattr(expand.get("session"), "cm_id", 0) or 0),
        status_id=int(record.status_id or 0),
        changed_on=camp_date(changed) if changed is not None else None,
    )


def hold_event(record: Any) -> HoldEvent:
    """One aid_hold_events record as an event (follow-up 3b)."""
    kind = str(record.event)
    if kind not in HOLD_EVENT_KINDS:
        raise ValueError(f"aid_hold_events {record.id}: unknown event {kind!r}")
    created = parse_pb_datetime(getattr(record, "created", None))
    if created is None:
        raise ValueError(f"aid_hold_events {record.id} has no created time")
    return HoldEvent(
        id=str(record.id),
        request_id=str(record.request),
        kind=kind,
        code=str(record.code),
        created=created,
        note=str(getattr(record, "note", "") or ""),
        actor=str(getattr(record, "actor", "") or ""),
        fact=_json_object(getattr(record, "fact", None)),
    )


# source_key too: who pays a line is its effective description's, else its own description's (effective_source_key).
_LINE_FIELDS = (
    "transaction_cm_id,household_cm_id,person_cm_id,amount,post_date,is_reversed,reversal_date,"
    "attributed_person_cm_id,attributed_session_cm_id,program_family,attribution_level,effective_source_key,source_key"
)

# Money > Ledger reads every funder's line, with Kindred's recorded times (the recorded axis). Who pays it is read by
# the rule.
_LEDGER_FIELDS = f"{_LINE_FIELDS},flags,created,updated"
# sync_runs.trigger values a current-season queue records (sync/orchestrator.go). Only `daily` runs
# aid_postings and financial_transactions today; each such run spans seasons N-1..N+1, but Go records it
# with year = the configured season N (UsesSeasonWindow; the rolling transactions sync).
_SCHEDULED_TRIGGERS: Final = frozenset({"hourly", "daily", "weekly"})
# The ledger's syncs: aid_postings rebuilds from the financial_transactions mirror (sync/aid_postings.go).
_LEDGER_SERVICE: Final = "aid_postings"
_TRANSACTIONS_SERVICE: Final = "financial_transactions"
_RUN_PAGE = 100
_HOLD_SEASON_FIELDS = "id,request,event,code,note,actor,created"
_POSTING_FIELDS = "id,request,round,event,created,amount,effective_on,snapshot"  # snapshot: a converted lock (regular_open) does not post Round 1
# D16b: the aid_change_log entities whose rows say something that prices a request changed. aid_rules is read
# apart (approved_as_of_each); auto household links are read from their own `updated`, and who pays (a description's
# decided_at, the season's fund terms' changed_at) from those columns (who-pays spec §5), never from aid_fund_terms' log
# rows: a pin logs under the pinned season, so another season's edit would read as this one's. A grantor's log row
# is not read: since who-pays PR 4 a grantor holds only its name, notes and archive state, none of which prices.
_SINCE_PLAIN: Final = (
    AID_REQUESTS,
    AID_APPLICATIONS,
    AID_PAYER_SHARES,
    AID_DECISIONS,
    AID_HOLD_EVENTS,
    AID_CANCELLATIONS,
)
# ...and those whose rows must be read with their before and after, which name a grant's household or person.
_SINCE_NAMED: Final = (AID_ATTRIBUTION_OVERRIDES, AID_GRANTS, AID_HOUSEHOLD_LINKS)
# An override's and a commitment's own fields saying whose grant it is: a log row keeps only the fields that changed.
_SINCE_TODAY: Final[Mapping[str, tuple[str, ...]]] = {
    AID_ATTRIBUTION_OVERRIDES: ("transaction_cm_id", "attributed_person_cm_id", "split"),
    AID_GRANTS: ("household_cm_id", "person_cm_id"),
}


def _terms_changed_since(rows: Iterable[Any], year: int, floor: datetime) -> list[Synced]:
    """D16b's fund terms (who-pays spec §5): for each fund, the aid_fund_terms row `year` reads (its own, else the
    latest earlier season's, payer.terms_for), when that row's changed_at is after the floor. A later season's row,
    or an earlier one `year` no longer reads, is another season's: an edit to another season never changes this one
    (an edit pins the later seasons first, each keeping the changed_at it read). An undated row never changed."""
    read: dict[str, Any] = {}
    for row in rows:
        row_year = int(row.year)
        if row_year <= year and (str(row.fund_key) not in read or row_year > int(read[str(row.fund_key)].year)):
            read[str(row.fund_key)] = row
    out: list[Synced] = []
    for key, row in sorted(read.items()):
        changed = parse_pb_datetime(getattr(row, "changed_at", None))
        if changed is not None and changed > floor:
            out.append(Synced("aid_fund_terms", changed, key=key))
    return out


class FinancialAidDecisionsRepository(FinancialAidIntakeRepository):
    async def fetch_fund_names(self) -> dict[str, str]:
        """Each fund's name by key (aid_grantors): what a scenario's frozen season keeps of who pays."""
        return {str(row.key): str(row.name) for row in await FinancialAidRepository(self.pb).fetch_grantors()}

    async def fetch_payer_index(self) -> PayerIndex:
        """Who pays, as every reader folds it: record_match asks it which funds are match funds this season."""
        return await FinancialAidRepository(self.pb).fetch_payer_index()

    async def fetch_change_log(self, year: int, entity: str) -> list[LogRow]:
        return await fetch_change_log(self.pb, year, entity)

    async def fetch_decision_events(self, year: int) -> list[DecisionEvent]:
        rows = await self._page(AID_DECISIONS, {"filter": f"year = {int(year)}", "sort": "created,id"})
        return [decision_event(row) for row in rows]

    async def fetch_round_one_posting_events(self, year: int) -> list[DecisionEvent]:
        """The season's Round 1 post and unpost events, with the snapshot (`_converted_lock` reads it): all `fold_rounds` needs to say whether Round 1
        stands posted (only those two kinds change `posted`, and rounds fold independently)."""
        rows = await self._page(
            AID_DECISIONS,
            {
                "filter": f'year = {int(year)} && round = 1 && (event = "post" || event = "unpost")',
                "sort": "created,id",
                "fields": _POSTING_FIELDS,
            },
        )
        return [decision_event(row) for row in rows]

    async def fetch_request_events(self, request_id: str) -> list[DecisionEvent]:
        if not _PB_ID.fullmatch(request_id):
            raise ValueError(f"{request_id!r} is not a record id")
        rows = await self._page(AID_DECISIONS, {"filter": f'request = "{pb_escape(request_id)}"', "sort": "created,id"})
        return [decision_event(row) for row in rows]

    async def fetch_hold_events(self, year: int) -> list[HoldEvent]:
        # No `fact`: only the write path reads a release's snapshot, and the season read runs often.
        rows = await self._page(
            AID_HOLD_EVENTS,
            {"filter": f"year = {int(year)}", "fields": _HOLD_SEASON_FIELDS, "sort": "created,id"},
        )
        return [hold_event(row) for row in rows]

    async def fetch_grant_placements(self, year: int) -> list[PlacementRecord]:
        """The season's grant placement log (3c-2), in recorded order."""
        rows = await self._page(AID_GRANT_PLACEMENTS, {"filter": f"year = {int(year)}", "sort": "created,id"})
        return [placement_record(row) for row in rows]

    async def fetch_raised_holds(self, year: int) -> list[RaisedHold]:
        """The season's calculator holds and the day each was first raised (#3155), in recorded order."""
        rows = await self._page(AID_RAISED_HOLDS, {"filter": f"year = {int(year)}", "sort": "created,id"})
        return [raised_hold_record(row) for row in rows]

    async def fetch_request_hold_events(self, request_id: str) -> list[HoldEvent]:
        if not _PB_ID.fullmatch(request_id):
            raise ValueError(f"{request_id!r} is not a record id")
        rows = await self._page(
            AID_HOLD_EVENTS, {"filter": f'request = "{pb_escape(request_id)}"', "sort": "created,id"}
        )
        return [hold_event(row) for row in rows]

    async def fetch_cancellations(self, year: int) -> list[CancelEvent]:
        rows = await self._page(AID_CANCELLATIONS, {"filter": f"year = {int(year)}", "sort": "created,id"})
        return [cancel_event(row) for row in rows]

    async def fetch_request_cancellations(self, request_id: str) -> list[CancelEvent]:
        if not _PB_ID.fullmatch(request_id):
            raise ValueError(f"{request_id!r} is not a record id")
        rows = await self._page(
            AID_CANCELLATIONS, {"filter": f'request = "{pb_escape(request_id)}"', "sort": "created,id"}
        )
        return [cancel_event(row) for row in rows]

    async def fetch_enrollment_states(
        self, year: int, person_cm_ids: Collection[int], household_cm_ids: Collection[int]
    ) -> list[EnrollmentState]:
        """The enrolled, cancelled and withdrawn registrations of these campers (camper-level requests)
        and of everyone in these households (household-level, Family Camp, requests), with each person's
        household and session, each registration once, in PocketBase-id order.

        Answered from layer 1 (aid_sync_inputs), which holds the WHOLE season's registrations: the old rule here
        ("never the whole season: only the people the requests name") read them in chunks through
        `person.household_id`, a filter through a relation that SQLite cannot index. The selection is the same
        filter, evaluated in Python over the same rows: the registration's own person_id, or its person's own
        household_id (not the childhood households)."""
        people = {int(i) for i in person_cm_ids if int(i) > 0}
        households = {int(i) for i in household_cm_ids if int(i) > 0}
        if not people and not households:
            return []
        inputs = await aid_sync_inputs(self.pb, year)
        rows = [
            row
            for registrations in inputs.attendees_by_person_cm_id.values()
            for row in registrations
            if int(row.status_id or 0) in _ENROLLMENT_STATUS_IDS
            and (
                int(row.person_id or 0) in people
                or int(getattr((getattr(row, "expand", None) or {}).get("person"), "household_id", 0) or 0)
                in households
            )
        ]
        return [enrollment_state(row) for row in sorted(rows, key=lambda r: str(r.id))]

    async def fetch_names(
        self, year: int, household_cm_ids: Collection[int], person_cm_ids: Collection[int]
    ) -> tuple[dict[int, str], dict[int, str]]:
        """The grid's family and camper names, the way the ledger and grants reads name them."""
        ledger = FinancialAidRepository(self.pb)
        households, persons = await asyncio.gather(
            ledger.fetch_households(year, household_cm_ids), ledger.fetch_persons(year, person_cm_ids)
        )
        return (
            {int(h.cm_id): household_display_name(h, int(h.cm_id)) for h in households},
            {int(p.cm_id): person_display_name(p) for p in persons},
        )

    async def fetch_camper_names(self, year: int, person_cm_ids: Collection[int]) -> dict[int, tuple[str, str]]:
        """Each camper's first and last name as CampMinder holds them (the March file's columns); a person with no
        record this season is left out, and reads blank."""
        persons = await FinancialAidRepository(self.pb).fetch_persons(year, person_cm_ids)
        return {int(p.cm_id): camper_name(p) for p in persons}

    async def fetch_household_attendees(self, year: int, household_cm_ids: Collection[int]) -> list[HouseholdAttendee]:
        """Every registration this season of the people in these households, with their birthdate (the March file's
        Family Camp child). Membership is Go's attribution rule: a person's own household or their primary or alternate
        childhood household (fetch_household_persons_by_household). Both reads are answered from layer 1
        (aid_sync_inputs): the season's people and registrations, read whole and joined in Python."""
        repo = FinancialAidRepository(self.pb)
        by_household = await repo.fetch_household_persons_by_household(year, household_cm_ids)
        people = {int(p.cm_id): p for members in by_household.values() for p in members}
        if not people:
            return []
        enrolments = await repo.fetch_enrollments(year, people)
        out: list[HouseholdAttendee] = []
        for household, members in by_household.items():
            member_ids = {int(p.cm_id) for p in members}
            for row in enrolments:
                person = int(row.person_id or 0)
                if person not in member_ids:
                    continue
                session = (getattr(row, "expand", None) or {}).get("session")
                born = str(getattr(people[person], "birthdate", "") or "")
                out.append(
                    HouseholdAttendee(
                        household,
                        person,
                        int(getattr(session, "cm_id", 0) or 0),
                        int(row.status_id or 0),
                        _birth_day(born),
                    )
                )
        return out

    async def _season_lines(self, year: int, fields: str) -> list[tuple[Any, LineMeaning]]:
        """Every aid_postings row of the season, live and reversed, each with who pays it: one season load and one
        who-pays index (whose three small reads a season build shares, aid_build_reads), never a read per line and
        never a filter on a stamped classification copy (who-pays spec §5, §5a)."""
        rows, payers = await asyncio.gather(
            self._page(
                AID_POSTINGS, {"filter": f"year = {int(year)}", "sort": "transaction_cm_id,id", "fields": fields}
            ),
            FinancialAidRepository(self.pb).fetch_payer_index(),
        )
        return [(row, payers.meaning(effective_source_key(row), int(year))) for row in rows]

    async def _sessions_by_id(self, year: int) -> dict[int, SessionRow]:
        return {s.cm_id: s for s in await self.fetch_sessions(year)}

    async def fetch_ledger_lines(self, year: int) -> list[LedgerLine]:
        """Every aid_postings line of the season in the Ledger, live and reversed, with when Kindred recorded and last
        wrote it (the recorded as-of axis): Money > Ledger's family rows and the lines behind their totals. A line
        decided never aid is left out: the sync syncs one now, but it was never in the Ledger (who-pays spec §5)."""
        return [
            ledger_line(row, meaning)
            for row, meaning in await self._season_lines(year, _LEDGER_FIELDS)
            if meaning.side != "not_aid"
        ]

    async def fetch_camp_lines(self, year: int, *, recorded_times: bool = False) -> list[CampLine]:
        """The season's camp-aid lines, live and reversed (spec §5.5): the lines the camp's own side pays by the
        who-pays rule over each line's effective description (who-pays spec §7).
        A line decided never aid, one nobody has decided and one whose description has no source row are none.
        Each is on the session its aid counts for (counted_line), so D170, the ledger, Form intake and the match job
        all read an Adult Reg guest's aid on the weekend their request is on.
        `recorded_times` also reads when Kindred recorded and last wrote each row, which only a past read needs
        (as_recorded)."""
        fields = f"{_LINE_FIELDS},created,updated" if recorded_times else _LINE_FIELDS
        rows, sessions = await asyncio.gather(self._season_lines(year, fields), self._sessions_by_id(year))
        return [counted_line(camp_line(row, meaning), sessions) for row, meaning in rows if meaning.side == "camp"]

    async def fetch_season_lines(self, year: int) -> tuple[list[CampLine], list[SeasonLine]]:
        """The season build's lines from one season load (fix round 1, I2, #3436): its camp lines, as fetch_camp_lines
        picks them, and every line of the season, camp or not, slim (who it is on, its description, who pays it, on
        which side), which To place's changed-since check looks a family's lines up in. No postings read of its own."""
        rows, sessions = await asyncio.gather(self._season_lines(year, _LINE_FIELDS), self._sessions_by_id(year))
        camp = [counted_line(camp_line(row, meaning), sessions) for row, meaning in rows if meaning.side == "camp"]
        lines = [
            SeasonLine(
                int(row.transaction_cm_id),
                int(row.household_cm_id or 0),
                int(row.person_cm_id or 0),
                int(row.attributed_person_cm_id or 0),
                effective_source_key(row),
                meaning.payer,
                meaning.side,
                meaning.by_request,
            )
            for row, meaning in rows
        ]
        return camp, lines

    async def fetch_household_links(self, year: int) -> list[Any]:
        """The season's aid_household_links rows (D26), as the 2026 loader reads them (family_household_set)."""
        return await FinancialAidRepository(self.pb).fetch_links(year)

    async def fetch_grant_hold_facts(self, year: int) -> GrantHoldFacts:
        """What CS-30's hold reads beyond the priced season, as plain data a scenario snapshot can freeze: the
        season's families of linked households, and each fund's reporting group this season."""
        repository = FinancialAidRepository(self.pb)
        links, payers = await asyncio.gather(repository.fetch_links(year), repository.fetch_payer_index())
        return GrantHoldFacts(families=aid_families(links), fund_groups=fund_groups(payers, int(year)))

    async def fetch_line_placements(self, year: int) -> dict[int, Placement]:
        overrides, sessions = await asyncio.gather(
            FinancialAidRepository(self.pb).fetch_overrides(year), self._sessions_by_id(year)
        )
        placements = (line_placement(row) for row in overrides)
        return {p.transaction_cm_id: counted_placement(p, sessions) for p in placements if p is not None}

    async def fetch_line_splits(self, year: int) -> dict[int, tuple[SplitPart, ...]]:
        """The lines a person split across requests (SP11-rest, D12), each with its parts."""
        overrides = (line_override(row) for row in await FinancialAidRepository(self.pb).fetch_overrides(year))
        return {o.transaction_cm_id: o.split for o in overrides if o.split}

    async def fetch_line_details(self, year: int) -> dict[int, LineDetail]:
        """Each camp-aid line's description after any reclassification, and Go's posting flags (To place). The camp-aid
        lines are fetch_camp_lines': the camp side's by the who-pays rule, so no flag of a not-aid line reaches To
        place."""
        lines = await self._season_lines(
            year, "transaction_cm_id,effective_source_key,source_key,flags,transaction_note"
        )
        details: dict[int, LineDetail] = {}
        for row in (row for row, meaning in lines if meaning.side == "camp"):
            # one row per transaction today; two would keep the first description, every flag
            txn = int(row.transaction_cm_id)
            known = details.get(txn)
            flags = {str(flag) for flag in _json_list(getattr(row, "flags", None))}
            details[txn] = LineDetail(
                txn,
                known.description_key if known is not None else str(row.effective_source_key or ""),
                tuple(sorted(flags | set(known.flags if known is not None else ()))),
                known.note if known is not None and known.note else str(getattr(row, "transaction_note", "") or ""),
            )
        return details

    async def fetch_override_rows(self, year: int) -> dict[int, OverrideRow]:
        """Every override in full, as To place's writes read and log it. Not `line_override`: that one omits
        the source, source_key_override and note, which a rewrite must carry."""
        return {
            int(row.transaction_cm_id): OverrideRow(
                id=str(row.id),
                transaction_cm_id=int(row.transaction_cm_id),
                attributed_person_cm_id=int(row.attributed_person_cm_id or 0),
                attributed_session_cm_id=int(row.attributed_session_cm_id or 0),
                program_family=str(row.program_family or ""),
                source_key_override=str(row.source_key_override or ""),
                source=str(row.source or ""),
                note=str(row.note or ""),
                split=override_split({"split": getattr(row, "split", None)}),
            )
            for row in await FinancialAidRepository(self.pb).fetch_overrides(year)
        }

    async def fetch_left_lines(self, year: int) -> dict[int, LeftLine]:
        """The lines left at family level (D58): To place's own aid_flag_dispositions rows."""
        return {
            int(row.transaction_cm_id): LeftLine(str(row.id), int(row.transaction_cm_id), str(row.note or ""))
            for row in await FinancialAidRepository(self.pb).fetch_dispositions(year)
            if str(row.flag) == TO_PLACE_FLAG and str(row.disposition) == LEFT_DISPOSITION
        }

    async def fetch_source_rows(self, year: int) -> dict[str, SourceRow]:
        """The description registry, as Reclassify checks it and To place names a line's description: each
        description with who pays its lines in `year` by the who-pays rule (spec §5), never the old copies. The index
        is folded from the same aid_sources read the rows come from, beside one read each of the funds and their
        terms (shared with the rest of a read that opened a scope, aid_build_reads)."""
        from api.services.financial_aid_fund_terms import payer_index_from_records  # noqa: PLC0415 - it imports this module

        repo = FinancialAidRepository(self.pb)
        sources, grantors, terms = await asyncio.gather(
            repo.fetch_sources(), repo.fetch_grantors(), repo.fetch_fund_terms()
        )
        payers = payer_index_from_records(sources, grantors, terms)
        return {
            str(row.description_key): SourceRow(
                description_key=str(row.description_key),
                description=str(row.description or row.description_key),
                side=payers.meaning(str(row.description_key), int(year)).side,
            )
            for row in sources
        }

    async def fetch_changed_since(self, year: int, floor: datetime, *, persons: bool) -> SinceRecords:
        """Everything that prices a request recorded or changed after `floor` (D16b), one bounded read per
        collection, year-scoped and trimmed to the fields the check reads, run concurrently. `persons` reads
        the people CampMinder changed too, only when the rules weigh a camper answer kept there (its
        `updated` churns daily). Every household link of the season is read: the family is today's."""
        at = floor.astimezone(UTC).strftime("%Y-%m-%d %H:%M:%S.") + f"{floor.astimezone(UTC).microsecond // 1000:03d}Z"
        after = f"created > '{pb_escape(at)}'"
        touched = f"(created > '{pb_escape(at)}' || updated > '{pb_escape(at)}')"
        season = f"year = {int(year)}"

        def entities(names: Collection[str]) -> str:
            return " || ".join(f"entity = '{pb_escape(name)}'" for name in names)

        def page(collection: str, filter_: str, fields: str, **extra: str) -> Any:
            return self._page(collection, {"filter": filter_, "fields": fields, "sort": "id", **extra})

        services = " || ".join(f"service = '{pb_escape(name)}'" for name in sorted(REMOVAL_SERVICES))
        reads = [
            page(
                AID_CHANGE_LOG, f"{season} && {after} && ({entities(_SINCE_PLAIN)})", "entity,entity_id,action,created"
            ),
            page(
                AID_CHANGE_LOG,
                f"{season} && {after} && ({entities(_SINCE_NAMED)})",
                "entity,entity_id,action,created,before,after",
            ),
            # `field` too: changed_since skips a legacy include_override row by it, and PocketBase returns only the
            # fields asked for.
            page(AID_APPLICATION_CORRECTIONS, f"{season} && {after}", "application,request,field,created"),
            # Retired rows included, unlike every enrollment read (NG-02 = D): this read finds what CHANGED, and a
            # closed season's registration CampMinder stopped returning has changed -- the Saturday all-seasons pass (or a
            # closed-season replay) stamps retired_at, which moves `updated`. Skipping it would hide a removal the sync
            # no longer reports as a deletion. The nightly (N, N-1) still deletes, and reaches To place by deleted_count.
            page(
                ATTENDEES,
                f"{season} && {touched}",
                "person_id,created,updated,expand.person.household_id,expand.session.cm_id",
                expand="person,session",
            ),
            page(
                PERSON_CUSTOM_VALUES,
                f"{season} && ({allowlist_filter(EQUITY_FIELD_CM_IDS)}) && {touched}",
                "created,updated,expand.person.cm_id",
                expand="person",
            ),
            page(CAMP_SESSIONS, f"{season} && {touched}", "cm_id,created,updated"),
            # Only the lines touched since the floor: a family's every line, touched or not (scan fix 1, #3436), is
            # the cached season's own (Season.season_lines, fix round 1), never a season-wide read here.
            page(
                AID_POSTINGS,
                f"{season} && {touched}",  # every payer: a line moved into camp aid is a grant that moved
                "transaction_cm_id,household_cm_id,person_cm_id,attributed_person_cm_id,effective_source_key,"
                "created,updated",
            ),
            # Who pays (who-pays spec §5): a description's payer decided after the floor (decided_at, never the
            # record's `updated`, which the who-pays migration and the sync move without deciding anything; payers
            # span seasons), and every fund's terms rows up to the season, so the row the season reads is told apart
            # from an earlier one it no longer reads (changed_at: when side, pays-last or program families changed).
            page(AID_SOURCES, f"decided_at > '{pb_escape(at)}'", "description_key,decided_at"),
            page(AID_FUND_TERMS, f"year <= {int(year)}", "fund_key,year,changed_at"),
            page(AID_HOUSEHOLD_LINKS, season, "household_cm_id,family_key,excluded,created,updated"),
            page(
                SYNC_RUNS,
                f"year >= {int(year) - 1} && year <= {int(year) + 1} && deleted_count > 0 && dry_run = false && ended > '{pb_escape(at)}' && "
                f"({services})",
                "service,ended",
            ),
            # Withdrawn commitments included. A logged record was written with its log row (commit_aid_writes), so
            # `updated` reaches every one.
            *(page(name, f"{season} && {touched}", ",".join(("id", *fields))) for name, fields in _SINCE_TODAY.items()),
        ]
        if persons:
            reads.append(page(PERSONS, f"{season} && {touched}", "cm_id,household_id,created,updated"))
        (
            plain,
            named,
            corrections,
            attendees,
            equity,
            sessions,
            postings,
            sources,
            terms,
            links,
            runs,
            overrides,
            commitments,
            *people,
        ) = await asyncio.gather(*reads)

        def when(row: Any) -> datetime:
            stamps = [parse_pb_datetime(getattr(row, f, None)) for f in ("created", "updated")]
            dated = [s for s in stamps if s is not None]
            if not dated:  # as log() does: an undated record can't be placed against the floor, so say so
                raise ValueError(
                    f"{type(row).__name__} record {getattr(row, 'id', '')!r} has no created or updated time"
                )
            return max(dated)

        def expanded(row: Any, name: str) -> Any:
            expand = getattr(row, "expand", None) or {}
            return expand.get(name) if isinstance(expand, dict) else None

        def log(row: Any) -> SinceLog:
            created = parse_pb_datetime(row.created)
            if created is None:
                raise ValueError(f"aid_change_log {row.entity_id} has no created time")
            return SinceLog(
                str(row.entity),
                str(row.entity_id),
                str(row.action or ""),
                created,
                _json_object(getattr(row, "before", None)),
                _json_object(getattr(row, "after", None)),
            )

        synced = [
            *(
                Synced(
                    "attendees",
                    when(r),
                    person_cm_id=int(r.person_id or 0),
                    household_cm_id=int(getattr(expanded(r, "person"), "household_id", 0) or 0),
                    session_cm_id=int(getattr(expanded(r, "session"), "cm_id", 0) or 0),
                )
                for r in attendees
            ),
            *(
                Synced(
                    "person_custom_values", when(r), person_cm_id=int(getattr(expanded(r, "person"), "cm_id", 0) or 0)
                )
                for r in equity
            ),
            *(Synced("camp_sessions", when(r), session_cm_id=int(r.cm_id or 0)) for r in sessions),
            *(
                Synced("aid_sources", decided, key=str(r.description_key))
                for r in sources
                if (decided := parse_pb_datetime(getattr(r, "decided_at", None))) is not None and decided > floor
            ),
            *_terms_changed_since(terms, int(year), floor),
            *(
                Synced("persons", when(r), person_cm_id=int(r.cm_id or 0), household_cm_id=int(r.household_id or 0))
                for rows in people
                for r in rows
            ),
        ]
        return SinceRecords(
            log=tuple(log(r) for r in (*plain, *named)),
            corrections=tuple(
                SinceCorrection(
                    str(r.application or ""),
                    str(getattr(r, "request", "") or ""),
                    when(r),
                    str(getattr(r, "field", "") or ""),
                )
                for r in corrections
            ),
            synced=tuple(synced),
            grant_lines=tuple(
                GrantLineRow(
                    int(r.transaction_cm_id),
                    int(r.household_cm_id or 0),
                    int(r.person_cm_id or 0),
                    int(r.attributed_person_cm_id or 0),
                    str(r.effective_source_key or ""),
                    parse_pb_datetime(getattr(r, "created", None)),
                    parse_pb_datetime(getattr(r, "updated", None)),
                )
                for r in postings
            ),
            links=tuple(LinkRow(int(r.household_cm_id), str(r.family_key), bool(r.excluded), when(r)) for r in links),
            removals=tuple(
                SyncRemoval(str(r.service), ended) for r in runs if (ended := parse_pb_datetime(r.ended)) is not None
            ),
            today={
                (name, str(r.id)): {f: getattr(r, f, None) for f in _SINCE_TODAY[name]}
                for name, rows in ((AID_ATTRIBUTION_OVERRIDES, overrides), (AID_GRANTS, commitments))
                for r in rows
            },
        )

    async def fetch_line_overrides(self, year: int) -> list[LineOverride]:
        """Every override as it stands now: the replay's `current` for a past read (3c-1). As its log rows word it: the
        past ledger puts each on the session it counts for once replayed (counted_placement)."""
        return [line_override(row) for row in await FinancialAidRepository(self.pb).fetch_overrides(year)]

    async def fetch_last_ledger_sync(self, year: int) -> datetime | None:
        """When the season's ledger was last read from CampMinder: a tick after it awaits tonight's sync
        (D59). aid_postings rebuilds from the financial_transactions mirror, so after a failed
        transactions run it rebuilds stale rows with a clean success (aid_postings.go's F2 case). The
        time is therefore the OLDER of the starts of the last successful covering run of each; None
        (awaiting) while either has none. A start, not an end: a posting made during a run may have
        been read before it was made.

        This errs toward "awaiting" a little longer after a manual run of the window, which Go records
        under the one season it named. TODO(owner): exact coverage needs Go to record the seasons a run
        covered (sync_runs has only `year`)."""
        ledger, transactions = await asyncio.gather(
            self._last_covering_run(_LEDGER_SERVICE, year), self._last_covering_run(_TRANSACTIONS_SERVICE, year)
        )
        if ledger is None or transactions is None:
            return None
        return min(ledger, transactions)

    async def _last_covering_run(self, service: str, year: int) -> datetime | None:
        """The start of `service`'s newest successful run covering the season (`ledger_run_covers`), of
        its newest `_RUN_PAGE` successful runs in the season's window. A dry run (`dry_run`) wrote nothing,
        so it covers nothing and is skipped."""
        result = await pb_read(
            aid_collection(self.pb, SYNC_RUNS).get_list,
            1,
            _RUN_PAGE,
            query_params={
                "filter": (
                    f'service = "{pb_escape(service)}" && status = "success" && dry_run = false && year >= {int(year) - 1} && year <= {int(year) + 1}'
                ),
                "sort": "-started,-id",
                "fields": "started,trigger,year",
            },
        )
        for run in result.items:
            if ledger_run_covers(str(getattr(run, "trigger", "")), int(getattr(run, "year", 0) or 0), year):
                return parse_pb_datetime(getattr(run, "started", None))
        return None
