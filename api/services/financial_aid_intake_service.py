"""Campership intake: rebuild one season's applications and requests
(sub-project 5; spec 9.1-9.2).

`build(year)` reads the FA mirror, staff's added requests (aid_request_additions, a
second spec source: a request the form never named), sessions, registrations, billing,
the season's approved rules (a session's program) and what aid_* already holds; plans
(financial_aid_intake_plan); and commits the plan as ONE operation through
sub-project 4a's commit_aid_writes (spec 14.4): each write and its
aid_change_log row in one batch, every row under the run's operation_id, actor
"system:intake". It is idempotent: a build on unchanged data writes nothing.
Every read names the build year, so a season N+1 build never sees season N
(both seasons stay open after the Oct 15 rollover: the primary N and the prior N-1).

Settled: intake's writes ARE logged (spec 14.4). Intake is neither a staff
write nor the CampMinder sync that spec 14.4 exempts -- it is Kindred's own
derivation onto Kindred-owned case records, so it goes through the one write
path every other aid_* change does. Each row carries actor "system:intake",
one operation_id per run, and a rebuild on unchanged data logs nothing.

A run over the batch limit (about 1,000 writes: a first build of a whole
season) is chunked, deliberately: intake derives everything from the mirror,
so a run left part-done is what the next run finishes.

A camper whose household changes within one aid family keeps their request (financial_aid_intake_plan): the
season's aid_household_links, staff links included, decide "one family" exactly as family_household_set
joins them, and every record the move touches is one write in the same operation, logged "move_household".

From 2027, a registration aid ask makes a request too (PR 4b, financial_aid_registration_ask): once the specs are
known the rule reads the dated ask history and every registration, its new additions join the specs of the SAME run,
and their rows are written in the run's one operation.

Called by the Go FA sync after it writes (POST /api/internal/financial-aid/intake).
Every build re-resolves each request's session from registration, so a camper who
enrolls or switches sessions is picked up on the next run. One build per season runs
at a time in this process. The unique indexes on aid_requests are the backstop
across processes.
"""

from __future__ import annotations

import asyncio
from collections import defaultdict
from collections.abc import Collection, Sequence
from dataclasses import dataclass, replace
from datetime import date
from typing import Any, Final, Protocol

from api.constants.collections import (
    AID_APPLICATION_CORRECTIONS,
    AID_APPLICATIONS,
    AID_PAYER_SHARES,
    AID_REQUEST_ADDITIONS,
    AID_REQUESTS,
)
from api.services.financial_aid_billing import AgeRule, BilledHeadcount, billed_headcounts
from api.services.financial_aid_cancellations import FIRST_REASONED_SEASON
from api.services.financial_aid_google_form import (
    GOOGLE_FORM_FIRST_SEASON,
    FormResponseRow,
    FormSpecs,
    form_response_specs,
    lost_sessions,
)
from api.services.financial_aid_grants_register import CANCELLED_STATUS_IDS
from api.services.financial_aid_household import build_request_specs, choose_household_answers
from api.services.financial_aid_intake_plan import (
    HouseholdIntake,
    IntakePlan,
    Move,
    RulesCheck,
    SameFamily,
    addition_moves,
    application_fields,
    camper_moves,
    plan_intake,
    request_fields,
    share_entity_id,
)
from api.services.financial_aid_intake_types import (
    ACTION_MOVE_HOUSEHOLD,
    FLAG_AWAITING_RULES,
    FLAG_NO_PROGRAM,
    INTAKE_ACTOR,
    INTAKE_RULES_SECTIONS,
    SHARE_SOURCE_INTAKE,
    STATUS_DUPLICATE,
    STATUS_DUPLICATE_PENDING,
    STATUS_UNMATCHED,
    STATUS_WITHDRAWN,
    AdditionRecord,
    ApplicationRecord,
    AttendeeRow,
    BillingLine,
    CorrectionRecord,
    EquityAnswers,
    FaRow,
    Flag,
    PayerShareRecord,
    RequestRecord,
    SessionRow,
)
from api.services.financial_aid_ledger_service import family_household_set
from api.services.financial_aid_registration_ask import (
    REGISTRATION_ASK_RULE_FIRST_SEASON,
    AskHistoryRow,
    AttendeeDates,
    RegistrationAskResult,
    addition_writes,
    registration_ask_additions,
)
from bunking.financial_aid.change_log import AidOperationResult, AidWrite, new_record_id
from bunking.financial_aid.headcount import is_infant
from bunking.financial_aid.rules import resolve_program
from bunking.financial_aid.rules.lookup import is_dependents_criterion
from bunking.financial_aid.rules.schema import YES_NO_ANSWER_FIELDS, AidRules
from bunking.logging_config import get_logger

logger = get_logger(__name__)

_LOCKS: dict[tuple[int, int], asyncio.Lock] = {}


def season_lock(year: int) -> asyncio.Lock:
    """The one lock per season that intake's build and the casework writers share: a staff
    write that lands between a build's read and its commit would be overwritten by it.

    It lives in this process only. That holds today because docker/Dockerfile.api runs a single
    uvicorn worker; more worker processes would each have their own lock and void it (the unique
    indexes on aid_requests stay the only backstop across processes). Not reentrant: a holder
    must release it before it triggers a build.
    """
    # Keyed by event loop as well as season. An asyncio.Lock binds to the first
    # loop that contends for it, and a test run creates a fresh loop per test.
    return _LOCKS.setdefault((id(asyncio.get_running_loop()), year), asyncio.Lock())


class IntakeStore(Protocol):
    async def fetch_fa_rows(self, year: int) -> list[FaRow]: ...
    async def fetch_sessions(self, year: int) -> list[SessionRow]: ...
    async def fetch_registered_attendees(self, year: int) -> list[AttendeeRow]: ...
    async def fetch_family_camp_billing(self, year: int) -> list[BillingLine]: ...
    async def fetch_applications(self, year: int) -> list[ApplicationRecord]: ...
    async def fetch_requests(self, year: int, application_id: str | None = None) -> list[RequestRecord]: ...
    async def fetch_payer_shares(
        self, year: int, request_ids: Sequence[str] | None = None
    ) -> list[PayerShareRecord]: ...
    async def fetch_birthdates(self, year: int, person_cm_ids: Sequence[int]) -> dict[int, str]: ...
    async def fetch_equity_answers(self, year: int, person_cm_ids: Sequence[int]) -> dict[int, EquityAnswers]: ...
    async def fetch_request_additions(self, year: int) -> list[AdditionRecord]: ...
    async def fetch_household_links(self, year: int) -> list[Any]: ...
    async def fetch_corrections(self, year: int, application_id: str | None) -> list[CorrectionRecord]: ...
    async def fetch_registration_ask_history(self, year: int) -> list[AskHistoryRow]: ...
    async def fetch_attendee_dates(self, year: int) -> list[AttendeeDates]: ...
    # The adult aid Google Form (PR 2): the season's mirrored responses, and the requests with a decision (GF-4).
    async def fetch_form_response_rows(self, year: int) -> list[FormResponseRow]: ...
    async def fetch_decided_request_ids(self, year: int) -> frozenset[str]: ...
    async def fetch_last_sessions(self, year: int, request_ids: Collection[str]) -> dict[str, int]: ...
    async def load_intake_rules(self, year: int) -> AidRules | None: ...
    async def load_equity_rules(self, year: int) -> AidRules | None: ...
    async def commit(
        self,
        writes: Sequence[AidWrite],
        *,
        actor: str,
        operation_id: str | None = None,
        reason: str | None = None,
        require_reason: bool = False,
        allow_chunking: bool = False,
    ) -> AidOperationResult: ...


@dataclass(frozen=True)
class IntakeReport:
    year: int
    households: int
    applications_created: int
    applications_updated: int
    requests_created: int
    requests_updated: int
    unmatched_sessions: int
    duplicates_pending: int
    rows_without_household: int
    rows_without_request: int
    payer_shares_created: int = 0
    # Requests recorded but waiting for finance to approve the programs and cost sections.
    awaiting_approved_rules: int = 0
    # The aid_change_log operation this run's writes share; "" when it wrote nothing.
    operation_id: str = ""
    # Season-level notes for staff and admins. They never hold a request (spec 10.5): a hold
    # is per request, and these are about the season's form. See never_true_warnings.
    warnings: tuple[str, ...] = ()
    # Requests moved in place to another household of their aid family (a camper whose household changed).
    requests_moved: int = 0
    # The registration-ask rule (PR 4b, 2027 on): additions it made this run, and the open enrollments it could not
    # tie to an ask (one ask on a day that registered several sessions; an ask typed at no registration of this one).
    registration_ask_added: int = 0
    registration_ask_ambiguous: int = 0
    registration_ask_unattributed: int = 0
    # Why the run did nothing, "" when it ran: a season below AID_INTAKE_FLOOR_YEAR is never taken in.
    skipped_reason: str = ""
    # The adult aid Google Form (2027 on): linked responses whose adult is enrolled in nothing of the response's
    # bucket, so they made no request yet (IN-BUCKETS). The build after the adult enrols makes it.
    form_responses_not_enrolled: int = 0


# Owner ruling: "2024 and prior dont need aid lists". Intake creates and changes nothing for an earlier season;
# the aid-form mirror (the Go financial_aid_applications sync) still refreshes it.
AID_INTAKE_FLOOR_YEAR: Final = 2025
# CLOSED-SEASONS-DONE (owner ruling NG-01, CSD-8): the internal trigger builds nothing for a done season (older than
# N-1, aid_season_state) and answers with this skip, so a replay never rewrites a closed season's requests.
INTAKE_CLOSED_SEASON: Final = "closed season: its requests are history"

INTAKE_REASON: Final = "intake rebuild"
_CLOSED_STATUSES = frozenset({STATUS_DUPLICATE, STATUS_WITHDRAWN})
# The first season a run reads the season's dated registrations (any status): the registration-ask rule's, or a
# CampMinder cancellation's (FIRST_REASONED_SEASON).
_DATED_FIRST_SEASON: Final = min(REGISTRATION_ASK_RULE_FIRST_SEASON, FIRST_REASONED_SEASON)
_DEFAULT_SHARE_REASON = "intake default: one share of 100% for the application's household"


def plan_writes(
    year: int,
    plan: IntakePlan,
    applications: Sequence[ApplicationRecord],
    requests: Sequence[RequestRecord],
    corrections: Sequence[CorrectionRecord] = (),
    shares: Sequence[PayerShareRecord] = (),
) -> list[AidWrite]:
    """The plan as sub-project 4a writes, in dependency order: applications, a re-home's moves,
    request updates, request creates, then default payer shares. New records get their ids here, so
    a request names its new application, a pending duplicate its new holder and a share its
    new request, all in one operation.

    Updates go before creates because PocketBase checks the one-active-request-per-slot
    index on every statement: a run frees a slot by withdrawing its active holder, moving it
    with registration, or stepping it down, and that must land before a new request claims it
    (a family correcting its answer to the session staff already resolved). Within the
    updates, the planner (`_write_order`) writes each row leaving a slot before the one that
    claims it: a withdrawn or moved holder before the request moving in, the pending
    duplicate it promotes or the stranded duplicate it revives. One update may name a
    request created in this run: a stranded duplicate re-pointed to its survivor's reworded
    replacement. `duplicate_of` is a text field, not a relation, so the order does not
    matter there; the new id is swapped in.

    An update logs the record's fields before it as `before`; the helper keeps only what
    changed. A status move is logged as action "status" (spec 12.1 as-of).

    A re-home (plan.*_moves) writes each moved record once, logged "move_household" with only the
    household (and a request's application) as before/after: the application re-keyed in place first, then
    the request, its own corrections when its application changes (`corrections`: the request's old
    application's, read by the service) and its default share, then the camper's additions. A request moves
    onto its new household's application, whichever it is after this run's creates and re-keys. A payer
    share is the exception to "once": its log key names its household (share_entity_id) and the as-of read
    replays shares by that key, so its move is the old key's delete and the new key's create (`shares`: the
    season's, for the fields the new row carries), as casework re-homes a share. None of these touches a
    one-active slot (a camper's is per person), so they go before the run's other updates, and together:
    a run over the batch limit is chunked, and a move split across chunks would strand what a later chunk
    held, since the next run sees the request already moved."""
    application_ids = {a.household_cm_id: a.id for a in applications}
    applications_by_id = {a.id: a for a in applications}
    requests_by_id = {r.id: r for r in requests}
    household_of = {r.id: r.household_cm_id for r in requests}
    status_moves = {change.record_ref for change in plan.status_changes}
    refs = {create.ref: new_record_id() for create in plan.request_creates}
    writes: list[AidWrite] = []
    for household_cm_id, payload in plan.application_creates:
        application_ids[household_cm_id] = new_record_id()
        writes.append(
            AidWrite(
                collection=AID_APPLICATIONS,
                action="create",
                year=year,
                record_id=application_ids[household_cm_id],
                data={**payload, "year": year, "household_cm_id": household_cm_id},
            )
        )
    for move in plan.application_moves:
        if application_ids.get(move.from_household) == move.record_id:
            del application_ids[move.from_household]
        application_ids[move.to_household] = move.record_id
        writes.append(_move_write(year, AID_APPLICATIONS, move))
    shares_by_id = {s.id: s for s in shares}
    share_moves: dict[str, list[Move]] = defaultdict(list)
    for move in plan.share_moves:
        share_moves[move.request_id].append(move)
    for move in plan.request_moves:
        record = requests_by_id[move.record_id]
        household_of[record.id] = move.to_household
        application_id = application_ids[move.to_household]
        moved: dict[str, Any] = {"household_cm_id": move.to_household}
        before: dict[str, Any] = {"household_cm_id": move.from_household}
        if application_id != record.application_id:
            moved["application"], before["application"] = application_id, record.application_id
        writes.append(
            AidWrite(
                collection=AID_REQUESTS,
                action="update",
                year=year,
                record_id=record.id,
                before=before,
                data=moved,
                log_action=ACTION_MOVE_HOUSEHOLD,
            )
        )
        if application_id != record.application_id:
            writes.extend(
                AidWrite(
                    collection=AID_APPLICATION_CORRECTIONS,
                    action="update",
                    year=c.year,
                    record_id=c.id,
                    before={"application": c.application_id},
                    data={"application": application_id},
                    log_action=ACTION_MOVE_HOUSEHOLD,
                )
                for c in sorted(corrections, key=lambda c: c.id)
                if c.request_id == record.id and c.application_id == record.application_id
            )
        for share_move in share_moves.get(record.id, ()):
            writes.extend(_share_move_writes(year, share_move, shares_by_id[share_move.record_id]))
    writes.extend(_move_write(year, AID_REQUEST_ADDITIONS, move) for move in plan.addition_moves)
    for record_id, changes in plan.application_updates:
        writes.append(
            AidWrite(
                collection=AID_APPLICATIONS,
                action="update",
                year=year,
                record_id=record_id,
                before=application_fields(applications_by_id[record_id]),
                data=changes,
                log_action="status" if record_id in status_moves else None,
            )
        )
    for record_id, changes in plan.request_updates:
        writes.append(
            AidWrite(
                collection=AID_REQUESTS,
                action="update",
                year=year,
                record_id=record_id,
                before=request_fields(requests_by_id[record_id]),
                data={k: refs.get(v, v) if k == "duplicate_of" else v for k, v in changes.items()},
                log_action="status" if record_id in status_moves else None,
            )
        )
    for create in plan.request_creates:
        request_id = refs[create.ref]
        household_of[request_id] = create.household_cm_id
        data = {
            **create.payload,
            "duplicate_of": refs.get(create.duplicate_of_ref, create.duplicate_of_ref),
            "year": year,
            "application": application_ids[create.household_cm_id],
        }
        writes.append(AidWrite(collection=AID_REQUESTS, action="create", year=year, record_id=request_id, data=data))
    for ref in plan.share_creates:
        request_id = refs.get(ref, ref)
        household_cm_id = household_of[request_id]
        writes.append(
            AidWrite(
                collection=AID_PAYER_SHARES,
                action="create",
                year=year,
                data={
                    "year": year,
                    "request": request_id,
                    "household_cm_id": household_cm_id,
                    "share_pct": 100,
                    "source": SHARE_SOURCE_INTAKE,
                    "actor": INTAKE_ACTOR,
                    "note": "",
                },
                entity_id=share_entity_id(request_id, household_cm_id),
                reason=_DEFAULT_SHARE_REASON,
            )
        )
    return writes


def _move_write(year: int, collection: str, move: Move) -> AidWrite:
    return AidWrite(
        collection=collection,
        action="update",
        year=year,
        record_id=move.record_id,
        before={"household_cm_id": move.from_household},
        data={"household_cm_id": move.to_household},
        log_action=ACTION_MOVE_HOUSEHOLD,
    )


def _share_move_writes(year: int, move: Move, share: PayerShareRecord) -> list[AidWrite]:
    """A default share's move: the old "<request>:<household>" key's delete, then the new key's create, so the as-of
    read (_shares_as_of) replays the share on its new household from the move on (see plan_writes)."""
    fields: dict[str, Any] = {
        "year": share.year,
        "request": share.request_id,
        "household_cm_id": move.from_household,
        "share_pct": f"{share.share_pct.normalize():f}",
        "source": share.source,
        "actor": share.actor,
        "note": share.note,
    }
    return [
        AidWrite(
            collection=AID_PAYER_SHARES,
            action="delete",
            year=year,
            record_id=share.id,
            before=fields,
            log_action=ACTION_MOVE_HOUSEHOLD,
            entity_id=share_entity_id(move.request_id, move.from_household),
        ),
        AidWrite(
            collection=AID_PAYER_SHARES,
            action="create",
            year=year,
            data={**fields, "household_cm_id": move.to_household},
            log_action=ACTION_MOVE_HOUSEHOLD,
            entity_id=share_entity_id(move.request_id, move.to_household),
        ),
    ]


def same_family_of(links: Sequence[Any]) -> SameFamily:
    """Whether two households are one aid family this season: the season's aid_household_links (staff links
    included, excluded rows joining nothing), joined as family_household_set joins them. Cached per household."""
    families: dict[int, frozenset[int]] = {}

    def same(a: int, b: int) -> bool:
        if a not in families:
            families[a] = frozenset(family_household_set(links, a))
        return b in families[a]

    return same


def _rules_check(rules: AidRules | None, sessions: Sequence[SessionRow]) -> RulesCheck:
    """What the approved rules say about a resolved session (owner ruling Q4). No approved
    programs and cost sections yet: the request waits, visibly, and nothing is resolved."""
    if rules is None:
        waiting = Flag(FLAG_AWAITING_RULES, {"sections": list(INTAKE_RULES_SECTIONS)})
        return lambda session_cm_id: [waiting]
    approved: AidRules = rules
    by_id = {s.cm_id: s for s in sessions}
    session_types = {s.cm_id: s.session_type for s in sessions}

    def check(session_cm_id: int) -> list[Flag]:
        row = by_id.get(session_cm_id)
        parent_id = row.parent_cm_id if row is not None else 0
        ag_parent = (parent_id, session_types.get(parent_id)) if parent_id > 0 else None
        if resolve_program(approved, session_cm_id, session_types.get(session_cm_id), ag_parent=ag_parent) is None:
            return [Flag(FLAG_NO_PROGRAM, {"session_cm_id": session_cm_id})]
        return []

    return check


async def billed_for(
    store: _BillingStore,
    year: int,
    sessions: Sequence[SessionRow],
    households: Sequence[int],
    billing: Sequence[BillingLine] | None = None,
) -> dict[tuple[int, int], BilledHeadcount]:
    """The billed family-camp headcount per (household, session) for `households`, as intake prices a household
    request: billing lines counted under the infant rule (under 2 on the session's first day; Task 4, owner
    2026-10-08). Shared with casework's add, so an added Family Camp request carries the headcount intake would."""
    if billing is None:
        if not households:
            return {}
        billing = await store.fetch_family_camp_billing(year)
    first_days = {s.cm_id: _day(s.start_date) for s in sessions}
    people = [line.person_cm_id for line in billing if line.person_cm_id > 0]
    births = {p: _day(text) for p, text in (await store.fetch_birthdates(year, people)).items()}

    def infant(person_cm_id: int, session_cm_id: int) -> bool | None:
        return is_infant(births.get(person_cm_id), first_days.get(session_cm_id))

    rule: AgeRule = infant
    return dict(billed_headcounts(billing, households, rule))


class _BillingStore(Protocol):
    async def fetch_family_camp_billing(self, year: int) -> list[BillingLine]: ...
    async def fetch_birthdates(self, year: int, person_cm_ids: Sequence[int]) -> dict[int, str]: ...


def rules_check_for(rules: AidRules | None, sessions: Sequence[SessionRow]) -> RulesCheck:
    """The flags the season's approved programs raise for a resolved session (see _rules_check); public for
    casework's add, which plans its request exactly as intake would."""
    return _rules_check(rules, sessions)


def _day(text: str) -> date | None:
    """A PocketBase date or date-time string ("2027-08-20 00:00:00.000Z"), or None."""
    try:
        return date.fromisoformat(text[:10]) if text else None
    except ValueError:
        return None


def _awaiting(plan: IntakePlan, existing: Sequence[RequestRecord]) -> int:
    """Live requests whose flags, after this run, say they wait for approved rules."""
    state: dict[str, tuple[str, list[Any]]] = {r.id: (r.status, [dict(f) for f in r.flags]) for r in existing}
    for record_id, changes in plan.request_updates:
        status, flags = state[record_id]
        state[record_id] = (str(changes.get("status", status)), list(changes.get("flags", flags)))
    rows = [*state.values(), *((str(c.payload["status"]), list(c.payload["flags"])) for c in plan.request_creates)]
    return sum(
        1
        for status, flags in rows
        if status not in _CLOSED_STATUSES and any(f.get("code") == FLAG_AWAITING_RULES for f in flags)
    )


FIELD_NEVER_TRUE: Final = "equity_field_never_true"


def never_true_labels(rules: AidRules | None, fa_rows: Sequence[FaRow]) -> dict[str, str]:
    """The yes/no fields the approved equity rules weight that no applicant this season answered yes
    (spec 18 U-C7), each with the label of the first criterion, in rules order, whose `field` or
    `also_fields` holds it. Today shows them (§6.4); the intake run logs them (never_true_warnings)."""
    if rules is None or not fa_rows:
        return {}
    weighted = {key for weights in rules.equity.weights.values() for key, weight in weights.items() if weight > 0}
    labels: dict[str, str] = {}
    for criterion in rules.equity.criteria:
        # A switched-off criterion moves no one (§8.6), so nobody answering its question yes is not news.
        if (
            criterion.enabled
            and criterion.key in weighted
            and criterion.source == "household"
            and not is_dependents_criterion(criterion)
        ):
            for field in (criterion.field, *criterion.also_fields):
                if field in YES_NO_ANSWER_FIELDS:
                    labels.setdefault(field, criterion.label)
    return {f: label for f, label in labels.items() if not any(bool(row.answers.get(f)) for row in fa_rows)}


def never_true_fields(rules: AidRules | None, fa_rows: Sequence[FaRow]) -> tuple[str, ...]:
    """The never-true yes/no fields alone, in criteria order (see never_true_labels)."""
    return tuple(never_true_labels(rules, fa_rows))


def never_true_warnings(rules: AidRules | None, fa_rows: Sequence[FaRow]) -> tuple[str, ...]:
    """A yes/no answer the approved equity rules weight that no applicant this season answered
    yes (spec 18 U-C7: warn when no one answered).

    The mirror stores a blank yes/no as False, so "answered No" and "never asked" look the same
    on any one row. Across a whole season they do not: a weighted question nobody answered yes
    was most likely dropped from the form, and its weight silently reaches no family. Staff and
    finance should look at the form or the weight. Nothing is held."""
    return tuple(
        f"{FIELD_NEVER_TRUE}: {field} (0 of {len(fa_rows)} applicants)" for field in never_true_fields(rules, fa_rows)
    )


def _final_statuses(plan: IntakePlan, existing: Sequence[RequestRecord]) -> list[str]:
    changed = {rid: changes.get("status") for rid, changes in plan.request_updates}
    statuses = [str(changed.get(r.id) or r.status) for r in existing]
    statuses.extend(str(create.payload["status"]) for create in plan.request_creates)
    return statuses


class FinancialAidIntakeService:
    def __init__(self, store: IntakeStore) -> None:
        self._store = store

    async def build(self, year: int) -> IntakeReport:
        if year < AID_INTAKE_FLOOR_YEAR:
            logger.info("Financial-aid intake skipped: year < floor year=%s floor=%s", year, AID_INTAKE_FLOOR_YEAR)
            return IntakeReport(year, 0, 0, 0, 0, 0, 0, 0, 0, 0, skipped_reason="year below intake floor")
        async with season_lock(year):
            return await self._build(year)

    async def _build(self, year: int) -> IntakeReport:
        store = self._store
        # Two gathers, not one: typeshed types asyncio.gather precisely for at most six
        # awaitables; beyond that every result becomes a union and mypy strict fails.
        fa_rows, sessions, attendees, billing, rules = await asyncio.gather(
            store.fetch_fa_rows(year),
            store.fetch_sessions(year),
            store.fetch_registered_attendees(year),
            store.fetch_family_camp_billing(year),
            store.load_intake_rules(year),
        )
        applications, requests, shares, equity_rules, additions, links = await asyncio.gather(
            store.fetch_applications(year),
            store.fetch_requests(year),
            store.fetch_payer_shares(year),
            store.load_equity_rules(year),
            store.fetch_request_additions(year),
            store.fetch_household_links(year),
        )
        same_family = same_family_of(links)
        # The adult aid Google Form (PR 2), 2027 on: a THIRD spec source, beside the CampMinder rows and the additions,
        # never merged into a household's rows (GF-2 = B: the response's figures price its own request only).
        # Every registration of the season, any status: the registration-ask rule's match, and (from the first season
        # cancel reasons exist) the registrations CampMinder cancelled, where a form request with no enrolled session
        # left keeps its own (owner 2026-12-09, _session_choice). None before either reads them.
        dated = await store.fetch_attendee_dates(year) if year >= _DATED_FIRST_SEASON else []
        cancelled = [
            AttendeeRow(d.person_cm_id, d.household_cm_id, d.session_cm_id, d.status_id)
            for d in (dated if year >= FIRST_REASONED_SEASON else ())
            if d.status_id in CANCELLED_STATUS_IDS
        ]
        form = await self._form_specs(year, sessions, attendees, requests, cancelled)
        by_household: dict[int, list[FaRow]] = defaultdict(list)
        without_household = 0
        for row in fa_rows:
            if row.household_cm_id <= 0:
                without_household += 1
            else:
                by_household[row.household_cm_id].append(row)
        attendees_by_household: dict[int, list[AttendeeRow]] = defaultdict(list)
        attendees_by_person: dict[int, list[AttendeeRow]] = defaultdict(list)
        for attendee in attendees:
            attendees_by_household[attendee.household_cm_id].append(attendee)
            attendees_by_person[attendee.person_cm_id].append(attendee)
        cancelled_by_household: dict[int, list[AttendeeRow]] = defaultdict(list)
        cancelled_by_person: dict[int, list[AttendeeRow]] = defaultdict(list)
        for gone in cancelled:
            cancelled_by_household[gone.household_cm_id].append(gone)
            cancelled_by_person[gone.person_cm_id].append(gone)

        def intake_households(live_additions: Sequence[AdditionRecord]) -> tuple[list[HouseholdIntake], int]:
            # Staff's additions are the second spec source. A household with one and no form row (registration only,
            # or no CampMinder form at all) still gets an application, with blank answers staff fill by correction.
            additions_by_household: dict[int, list[AdditionRecord]] = defaultdict(list)
            for addition in live_additions:
                additions_by_household[addition.household_cm_id].append(addition)
            found: list[HouseholdIntake] = []
            skipped = 0
            for household_cm_id in sorted({*by_household, *additions_by_household, *form.by_household}):
                rows = by_household.get(household_cm_id, [])
                added = additions_by_household.get(household_cm_id, [])
                relevant = {id(a): a for a in attendees_by_household[household_cm_id]}
                gone = {id(a): a for a in cancelled_by_household[household_cm_id]}
                for person_cm_id in {*(row.person_cm_id for row in rows), *(a.person_cm_id for a in added)}:
                    relevant.update({id(a): a for a in attendees_by_person[person_cm_id]})
                    gone.update({id(a): a for a in cancelled_by_person[person_cm_id]})
                specs = (
                    *build_request_specs(
                        household_cm_id,
                        rows,
                        sessions,
                        list(relevant.values()),
                        added,
                        year=year,
                        cancelled=list(gone.values()),
                    ),
                    *form.by_household.get(household_cm_id, ()),
                )
                if not specs:
                    skipped += len(rows)
                    continue
                answers, flags = choose_household_answers(rows)
                members = tuple(sorted({row.person_cm_id for row in rows}))
                found.append(HouseholdIntake(household_cm_id, members, answers, flags, specs))
            return found, skipped

        live = [a for a in additions if a.live]
        households, without_request = intake_households(live)
        # A camper whose requests move to another household of their family takes their additions there too, and
        # the season's requests are built again from where the additions now are: the added request then moves
        # with the camper's form request in this run, and the next run finds everything already in place.
        moved_additions = addition_moves(live, camper_moves(households, requests, same_family))
        if moved_additions:
            moved = {m.record_id: m.to_household for m in moved_additions}
            live = [replace(a, household_cm_id=moved[a.id]) if a.id in moved else a for a in live]
            households, without_request = intake_households(live)
        # PR 4b: the registration-ask rule, once the specs are known. Its additions make their requests in this run.
        asked = await self._registration_ask(year, fa_rows, sessions, households, requests, additions, dated)
        if asked.additions:
            households, without_request = intake_households([*live, *asked.additions])

        family_households = [h.household_cm_id for h in households if any(s.person_cm_id == 0 for s in h.requests)]
        billed = await billed_for(store, year, sessions, family_households, billing)
        # 3c-2: each camper-level request records its camper's equity answers, so a past date can price
        # them as they stood. Live pricing keeps reading the synced answers (owner ruling 2026-09-30).
        people = sorted({s.person_cm_id for h in households for s in h.requests if s.person_cm_id > 0})
        equity = await self._store.fetch_equity_answers(year, people)
        plan = plan_intake(
            households,
            applications,
            requests,
            billed,
            frozenset(s.request_id for s in shares),
            _rules_check(rules, sessions),
            equity=equity,
            same_family=same_family,
            payer_shares=shares,
            addition_moves=moved_additions,
        )
        if plan.unmoved_campers:
            logger.warning(
                "Financial-aid intake kept withdraw-and-create for campers whose household change matched more than "
                "one household of their aid family year=%s persons=%s",
                year,
                plan.unmoved_campers,
            )
        corrections = await self._moved_corrections(year, plan, requests)
        operation_id = await self._commit(year, plan, applications, requests, corrections, shares, asked.additions)
        statuses = _final_statuses(plan, requests)
        report = IntakeReport(
            year=year,
            households=len(households),
            applications_created=len(plan.application_creates),
            applications_updated=len(plan.application_updates),
            requests_created=len(plan.request_creates),
            requests_updated=len(plan.request_updates),
            unmatched_sessions=statuses.count(STATUS_UNMATCHED),
            duplicates_pending=statuses.count(STATUS_DUPLICATE_PENDING),
            rows_without_household=without_household + form.without_household,
            rows_without_request=without_request,
            payer_shares_created=len(plan.share_creates),
            awaiting_approved_rules=_awaiting(plan, requests),
            operation_id=operation_id,
            warnings=never_true_warnings(equity_rules, fa_rows),
            requests_moved=len(plan.request_moves),
            registration_ask_added=len(asked.additions),
            registration_ask_ambiguous=len(asked.ambiguous),
            registration_ask_unattributed=len(asked.unattributed),
            form_responses_not_enrolled=form.not_enrolled,
        )
        for warning in report.warnings:
            logger.warning("Financial-aid intake season warning year=%s %s", year, warning)
        logger.info(
            "Financial-aid intake built year=%s households=%s created=%s updated=%s unmatched=%s pending=%s "
            "awaiting_approved_rules=%s rows_without_request=%s rows_without_household=%s moved=%s "
            "registration_ask_added=%s registration_ask_ambiguous=%s registration_ask_unattributed=%s "
            "form_responses_not_enrolled=%s operation_id=%s",
            year,
            report.households,
            report.requests_created,
            report.requests_updated,
            report.unmatched_sessions,
            report.duplicates_pending,
            report.awaiting_approved_rules,
            report.rows_without_request,
            report.rows_without_household,
            report.requests_moved,
            report.registration_ask_added,
            report.registration_ask_ambiguous,
            report.registration_ask_unattributed,
            report.form_responses_not_enrolled,
            report.operation_id,
        )
        return report

    async def _form_specs(
        self,
        year: int,
        sessions: Sequence[SessionRow],
        attendees: Sequence[AttendeeRow],
        requests: Sequence[RequestRecord],
        cancelled: Sequence[AttendeeRow],
    ) -> FormSpecs:
        """The adult aid form's request specs (financial_aid_google_form). Before its first season it reads nothing.
        The decisions are read only when a form request exists: GF-4 asks only whether one of those is decided."""
        if year < GOOGLE_FORM_FIRST_SEASON:
            return FormSpecs()
        responses = await self._store.fetch_form_response_rows(year)
        if not responses and not any(r.program_option_key.startswith("gform:") for r in requests):
            return FormSpecs()
        decided = await self._store.fetch_decided_request_ids(year)
        lost = lost_sessions(requests, decided)
        held = await self._store.fetch_last_sessions(year, lost) if lost else {}
        return form_response_specs(year, responses, sessions, attendees, requests, decided, held, cancelled)

    async def _moved_corrections(
        self, year: int, plan: IntakePlan, requests: Sequence[RequestRecord]
    ) -> list[CorrectionRecord]:
        """The corrections of every application a moving request leaves (one whose application is not re-keyed with
        it); plan_writes moves the request's own. Read only when a run has such a move: most runs read none."""
        rekeyed = {m.record_id for m in plan.application_moves}
        by_id = {r.id: r for r in requests}
        left = sorted({by_id[m.record_id].application_id for m in plan.request_moves} - rekeyed)
        found: list[CorrectionRecord] = []
        for application_id in left:
            found.extend(await self._store.fetch_corrections(year, application_id))
        return found

    async def _registration_ask(
        self,
        year: int,
        fa_rows: Sequence[FaRow],
        sessions: Sequence[SessionRow],
        households: Sequence[HouseholdIntake],
        requests: Sequence[RequestRecord],
        additions: Sequence[AdditionRecord],
        dated: Sequence[AttendeeDates],
    ) -> RegistrationAskResult:
        """The registration-ask rule over this run's specs (financial_aid_registration_ask), with the season's dated
        registrations `_build` read. Before its first season it reads nothing and makes nothing."""
        if year < REGISTRATION_ASK_RULE_FIRST_SEASON:
            return RegistrationAskResult()
        history = await self._store.fetch_registration_ask_history(year)
        return registration_ask_additions(
            year,
            fa_rows=fa_rows,
            sessions=sessions,
            attendees=dated,
            history=history,
            additions=additions,
            requests=requests,
            specs=[spec for household in households for spec in household.requests],
        )

    async def _commit(
        self,
        year: int,
        plan: IntakePlan,
        applications: Sequence[ApplicationRecord],
        requests: Sequence[RequestRecord],
        corrections: Sequence[CorrectionRecord] = (),
        shares: Sequence[PayerShareRecord] = (),
        asked: Sequence[AdditionRecord] = (),
    ) -> str:
        """One run is one operation (spec 14.4). Chunking is allowed on purpose: a run over
        the batch limit is a first build of a whole season, and the next run finishes one
        left part-done. A run under the limit is still one atomic batch. The registration-ask rule's
        additions (`asked`) go first: the run's request creates are made from them."""
        writes = [*addition_writes(year, asked), *plan_writes(year, plan, applications, requests, corrections, shares)]
        if not writes:
            return ""
        result = await self._store.commit(writes, actor=INTAKE_ACTOR, reason=INTAKE_REASON, allow_chunking=True)
        return result.operation_id
