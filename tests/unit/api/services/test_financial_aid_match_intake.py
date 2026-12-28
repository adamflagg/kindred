"""The match job (spec A v2, Task 6): a match line CampMinder posted before Kindred knew records itself on the camper's
request (R-d), or makes a match-only request when the camper has none (R-e); a form filed later converts that request
(N10). The planner is pure (financial_aid_match_intake); the job runs inside the ledger's nightly tick.

Fictional only: the match fund is "Riverbend Match", a camp-side fund that is not by request, read from the fund terms.
Figures: Session 2 costs 2,000 and a tier-2 family's Round 1 is 1,500 (decisions_fakes)."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

import pytest

import api.schemas.financial_aid_decisions as schemas
from api.schemas.financial_aid_decisions import (
    AskIn,
    CancellationIn,
    GridRowOut,
    MatchIn,
    PostedIn,
    PostedRow,
    PreviewIn,
    Round3AmountIn,
    UnpostIn,
)
from api.services.financial_aid_campminder_money import D170Reads, aid_on_no_request_lines, family_camp_sessions
from api.services.financial_aid_casework_service import FinancialAidCaseworkService
from api.services.financial_aid_decisions_service import (
    CANCELLED_IN_KINDRED,
    DecisionRefusedError,
    FinancialAidDecisionsService,
)
from api.services.financial_aid_intake_service import season_lock
from api.services.financial_aid_intake_types import (
    ADDITION_SOURCE_MATCH,
    STATUS_DUPLICATE,
    STATUS_DUPLICATE_PENDING,
    AttendeeRow,
)
from api.services.financial_aid_match_intake import MatchOnly, MatchRecord, plan_campminder_matches
from api.services.financial_aid_queues import close_row, row_queues
from api.services.financial_aid_reports_facts import report_requests
from bunking.financial_aid.decisions import DecisionEvent, fold_rounds
from bunking.financial_aid.payer import Fund, FundTerms, PayerIndex
from bunking.financial_aid.reports.statistics import outcome_kinds
from tests.unit.api.services.decisions_fakes import (
    EMMA,
    T0,
    FakeDecisionsStore,
    FakeRules,
    approved,
    seed_line,
    seed_request,
)
from tests.unit.api.services.financial_aid_fakes import YEAR

MATCH_FUND = "riverbend_match"
OWN_AID = "own_aid"
LIAM = "reqliam00000001"
EMMA_P, LIAM_P, HOUSEHOLD = 1000011, 1000012, 1000001
SESSION_2, SESSION_2A, QUEST = 1000101, 1000102, 1000106
MAR8 = datetime(2027, 3, 8, 18, 0, tzinfo=UTC)
LEDGER = "system:ledger"
REGISTRAR = "registrar@example.com"


def _terms(key: str, side: str, *, by_request: bool = False) -> FundTerms:
    return FundTerms(key, 2017, side, by_request, frozenset(), False, False, "", "2026-12-07 00:00:00.000Z")  # type: ignore[arg-type]


def _index() -> PayerIndex:
    funds = {MATCH_FUND: Fund(MATCH_FUND, "Riverbend Match", False, ""), OWN_AID: Fund(OWN_AID, "Own aid", False, "")}
    terms = {(MATCH_FUND, 2017): _terms(MATCH_FUND, "camp"), (OWN_AID, 2017): _terms(OWN_AID, "camp", by_request=True)}
    return PayerIndex({}, funds, terms)


@pytest.fixture(autouse=True)
def _today_is_after_the_fictional_dates(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(schemas, "today", lambda: date(2027, 12, 31))


def _store() -> FakeDecisionsStore:
    store = FakeDecisionsStore()
    store.payer_index = _index()
    store.accepts_intake_writes = True
    store.attendees = [
        AttendeeRow(EMMA_P, HOUSEHOLD, SESSION_2, 2),
        AttendeeRow(LIAM_P, HOUSEHOLD, SESSION_2, 2),
        AttendeeRow(EMMA_P, HOUSEHOLD, QUEST, 2),
    ]
    store.synced_at = datetime(2027, 3, 10, 9, 0, tzinfo=UTC)
    return store


def _service(store: FakeDecisionsStore, rules: FakeRules | None = None) -> FinancialAidDecisionsService:
    async def rows(year: int) -> list[Any]:
        return []

    return FinancialAidDecisionsService(
        store,
        rules or FakeRules(approved()),
        rows,
        clock=lambda: T0,
        match_intake=FinancialAidCaseworkService(store),  # type: ignore[arg-type]
    )


def _match_line(store: FakeDecisionsStore, txn: int, amount: str, *, person: int = EMMA_P, **kwargs: Any) -> None:
    """A line the match fund pays, credited to `person` (Go attributes it to them when it names a session)."""
    seed_line(store, txn, amount, person=person, fund=MATCH_FUND, **kwargs)
    line = store.camp_lines[-1]
    store.camp_lines[-1] = replace(line, attributed_person_cm_id=person if line.attributed_session_cm_id else 0)


def _event(store: FakeDecisionsStore, request_id: str, kind: Any, **fields: Any) -> None:
    store.events.append(
        DecisionEvent(id=f"ev{len(store.events):013d}", request_id=request_id, round=1, kind=kind, created=T0, **fields)
    )


def _state(store: FakeDecisionsStore, request_id: str = EMMA) -> Any:
    return fold_rounds(store.events)[request_id][1]


def _new_events(store: FakeDecisionsStore, before: int) -> list[tuple[str, str, Decimal | None]]:
    return [(e.request_id, e.kind, e.amount) for e in store.events[before:]]


async def _grid_row(store: FakeDecisionsStore, request_id: str) -> GridRowOut:
    return next(r for r in (await _service(store).grid(YEAR)).rows if r.request_id == request_id)


# --- the planner (pure) -----------------------------------------------------------------------------------------------


async def _plan(store: FakeDecisionsStore) -> Any:
    season = await _service(store).season(YEAR)
    reads = D170Reads(
        list(season.requests.values()),
        list(store.additions),
        [],
        family_camp_sessions(season.sessions.values()),
        list(store.attendees),
    )
    lines = list(season.camp_lines)
    return plan_campminder_matches(season, aid_on_no_request_lines(lines, reads), lines, today=date(2027, 3, 9))


@pytest.mark.asyncio
async def test_the_planner_records_a_placed_match_line_and_makes_a_match_only_request_for_one_on_no_request() -> None:
    store = _store()
    seed_request(store, EMMA)
    _match_line(store, 9001, "500", session=SESSION_2)
    _match_line(store, 9002, "400", person=LIAM_P, session=SESSION_2)
    plan = await _plan(store)
    assert plan.record == (MatchRecord(EMMA, MATCH_FUND, Decimal(500), date(2027, 3, 8), tick=False),)
    (only,) = plan.create
    assert replace(only, lines=()) == MatchOnly(HOUSEHOLD, LIAM_P, SESSION_2, MATCH_FUND, Decimal(400), ())
    assert [line.transaction_cm_id for line in only.lines] == [9002]


# --- R-d: CampMinder-first on a request ------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_campminder_first_records_the_match_on_the_campers_request() -> None:
    """Round 1 not yet posted: the line's match is recorded on the request (as system:ledger, source campminder), and
    Round 1 prices again with it: the regular part goes down by the match (dollar rule), Round 1 stays 1,500. The match
    line alone is no tick: Round 1 waits for its regular line (one offer)."""
    store = _store()
    seed_request(store, EMMA)
    _match_line(store, 9001, "500", session=SESSION_2)
    out = await _service(store).ledger_ticks(YEAR)
    assert (out.matches_recorded, out.match_requests_created, out.ticked) == (1, 0, 0)
    (match,) = [e for e in store.events if e.kind == "match"]
    assert (match.request_id, match.amount, match.actor) == (EMMA, Decimal(500), LEDGER)
    assert dict(match.snapshot or {}) == {"fund": MATCH_FUND, "source": "campminder"}
    view = (await _service(store).season(YEAR)).priced[EMMA].view(1)
    assert view is not None
    assert (view.status, view.decided, view.match) == ("needs_offer", Decimal(1500), Decimal(500))
    row = await _grid_row(store, EMMA)
    assert row.unticked == []  # the match line is expected money, no Not reconciled reason


@pytest.mark.asyncio
async def test_campminder_first_on_a_posted_round_1_records_and_ticks_a_late_match() -> None:
    """Round 1 posted at 1,500 (its regular part): the line's match is a late match, recorded and ticked Posted at once
    from CampMinder's money (match + match_post), so Round 1 locks 2,000 and reads confirmed."""
    store = _store()
    seed_request(store, EMMA)
    _event(store, EMMA, "post", amount=Decimal(1500), effective_on=date(2027, 3, 8), lock_source="ledger")
    seed_line(store, 9000, "1500", posted=MAR8)
    _match_line(store, 9001, "500", session=SESSION_2)
    before = len(store.events)
    out = await _service(store).ledger_ticks(YEAR)
    assert (out.matches_recorded, out.ticked) == (1, 0)
    assert _new_events(store, before) == [(EMMA, "match", Decimal(500)), (EMMA, "match_post", Decimal(500))]
    post = store.events[-1]
    assert (post.lock_source, post.effective_on) == ("ledger", date(2027, 3, 8))
    state = _state(store)
    assert (state.locked_amount, state.late_match_posted) == (Decimal(2000), True)
    row = await _grid_row(store, EMMA)
    assert row.confirmation is not None
    assert row.confirmation.status == "confirmed"


async def _late_match_undone(store: FakeDecisionsStore) -> FinancialAidDecisionsService:
    """The ledger recorded and ticked Emma's late 500 match on her posted 1,500 Round 1, and staff undid its Posted."""
    seed_request(store, EMMA)
    _event(store, EMMA, "post", amount=Decimal(1500), effective_on=date(2027, 3, 8), lock_source="ledger")
    seed_line(store, 9000, "1500", posted=MAR8)
    _match_line(store, 9001, "500", session=SESSION_2)
    service = _service(store)
    await service.ledger_ticks(YEAR)
    assert _state(store).late_match_posted is True
    await service.undo_posted(YEAR, UnpostIn(request_id=EMMA, round=1, match=True, reason="wrong camper"), REGISTRAR)
    return service


async def _match_stop(store: FakeDecisionsStore) -> list[tuple[int, str, bool]]:
    return [(u.round, u.code, u.match) for u in (await _grid_row(store, EMMA)).unticked or []]


@pytest.mark.asyncio
async def test_a_match_staff_undid_and_removed_comes_back_without_its_posted_tick() -> None:
    """Owner ruling 208 (2026-12-26). CampMinder still holds the match, so the next run shows it again, but a person
    took its Posted off, so only a person ticks it again. It stops at "undone", as after the undo alone."""
    store = _store()
    service = await _late_match_undone(store)
    after_the_undo = await _match_stop(store)
    await service.record_match(EMMA, MatchIn(fund_key=MATCH_FUND, amount=Decimal(0), note="wrong camper"), REGISTRAR)
    assert _state(store).match is None
    before = len(store.events)
    out = await service.ledger_ticks(YEAR)
    assert _new_events(store, before) == [(EMMA, "match", Decimal(500))]
    assert (out.matches_recorded, out.ticked) == (1, 0)
    state = _state(store)
    assert (state.match, state.late_match_posted, state.locked_amount) == (Decimal(500), False, Decimal(1500))
    assert await _match_stop(store) == after_the_undo == [(1, "undone", True)]
    # The night after, nothing more: it waits for a person, whose tick takes.
    before = len(store.events)
    await service.ledger_ticks(YEAR)
    assert store.events[before:] == []
    await service.tick_posted(
        YEAR, PostedIn(rows=[PostedRow(request_id=EMMA, round=1, amount=Decimal(500), match=True)]), REGISTRAR
    )
    assert _state(store).locked_amount == Decimal(2000)


@pytest.mark.asyncio
async def test_a_removed_matchs_money_never_ticks_an_appeal() -> None:
    """Why the line is not skipped: with no match standing, its 500 would read as a posted Round 2."""
    store = _store()
    service = await _late_match_undone(store)
    await service.record_match(EMMA, MatchIn(fund_key=MATCH_FUND, amount=Decimal(0), note="wrong camper"), REGISTRAR)
    await service.key_ask(EMMA, AskIn(round=2, amount=Decimal(400), asked_on=date(2027, 3, 9)), REGISTRAR)
    await service.ledger_ticks(YEAR)
    await service.ledger_ticks(YEAR)
    assert [e.round for e in store.events if e.kind == "post"] == [1]
    assert _state(store).late_match_posted is False


@pytest.mark.asyncio
async def test_a_match_staff_undid_but_left_recorded_is_left_as_it_is() -> None:
    store = _store()
    service = await _late_match_undone(store)
    before = len(store.events)
    out = await service.ledger_ticks(YEAR)
    assert (store.events[before:], out.matches_recorded, out.ticked) == ([], 0, 0)


@pytest.mark.asyncio
async def test_a_match_line_already_inside_round_1s_lock_records_nothing() -> None:
    """Round 1 recorded at CampMinder's 2,000 (Add a Request…) already holds the match line's money: recording it as a
    late match would count it twice, so nothing is recorded (a person decides)."""
    store = _store()
    seed_request(store, EMMA)
    _event(store, EMMA, "post", amount=Decimal(2000), effective_on=date(2027, 3, 8), lock_source="campminder_added")
    seed_line(store, 9000, "1500", posted=MAR8)
    _match_line(store, 9001, "500", session=SESSION_2)
    before = len(store.events)
    out = await _service(store).ledger_ticks(YEAR)
    assert out.matches_recorded == 0
    assert store.events[before:] == []


@pytest.mark.asyncio
async def test_campminder_first_places_the_match_on_the_lines_session() -> None:
    """N9: never split. A camper with two live requests: the line's session picks one; a line naming neither session
    waits (no auto-pick) and makes no request."""
    store = _store()
    seed_request(store, EMMA)
    seed_request(store, "reqemmaq0000001", session=QUEST)
    _match_line(store, 9001, "500", session=QUEST)
    out = await _service(store).ledger_ticks(YEAR)
    assert (out.matches_recorded, out.match_requests_created) == (1, 0)
    assert [(e.request_id, e.amount) for e in store.events if e.kind == "match"] == [("reqemmaq0000001", Decimal(500))]
    other = _store()
    seed_request(other, EMMA)
    seed_request(other, "reqemmaq0000001", session=QUEST)
    _match_line(other, 9001, "500")  # names no session
    out = await _service(other).ledger_ticks(YEAR)
    assert (out.matches_recorded, out.match_requests_created) == (0, 0)
    assert other.events == []


# --- R-e: a match-only request ---------------------------------------------------------------------------------------


async def _match_only(store: FakeDecisionsStore) -> str:
    """Liam has no request; CampMinder posted his 400 match on Session 2. The job makes his match-only request."""
    _match_line(store, 9002, "400", person=LIAM_P, session=SESSION_2)
    out = await _service(store).ledger_ticks(YEAR)
    assert out.match_requests_created == 1
    (request,) = [r for r in store.requests.values() if r.person_cm_id == LIAM_P]
    return request.id


@pytest.mark.asyncio
async def test_the_match_job_commits_under_the_season_lock_it_planned_under() -> None:
    """Scan #3462: the match-only request is planned under intake's season_lock (Add a Request…'s own planner), so it
    must also be committed under it: a staff Add a Request… or an intake build landing between the plan and the
    commit would otherwise collide with it or be written over (season_lock's own rule)."""
    store = _store()
    seed_request(store, EMMA)
    _match_line(store, 9002, "400", person=LIAM_P, session=SESSION_2)
    held: list[bool] = []
    commit = store.commit

    async def watched(writes: Any, **kwargs: Any) -> Any:
        if any(w.collection == "aid_request_additions" for w in writes):
            held.append(season_lock(YEAR).locked())
        return await commit(writes, **kwargs)

    store.commit = watched  # type: ignore[method-assign]
    out = await _service(store).ledger_ticks(YEAR)
    assert (out.match_requests_created, held) == (1, [True])
    assert not season_lock(YEAR).locked()


@pytest.mark.asyncio
async def test_campminder_first_with_no_request_creates_a_match_only_request() -> None:
    """R-e: an addition (source campminder_match) and its request on the line's session, keyed match:<session>, with a
    blank application and the default share; its Round 1 is the match, recorded and Posted at CampMinder's money."""
    store = _store()
    seed_request(store, EMMA)
    rules = FakeRules(approved())
    _match_line(store, 9002, "400", person=LIAM_P, session=SESSION_2)
    out = await _service(store, rules).ledger_ticks(YEAR)
    assert (out.match_requests_created, out.matches_recorded) == (1, 0)
    (addition,) = store.additions
    assert (addition.source, addition.person_cm_id, addition.session_cm_id, addition.ask) == (
        ADDITION_SOURCE_MATCH,
        LIAM_P,
        SESSION_2,
        400.0,
    )
    assert addition.reason == "CampMinder posted a match before a request existed"
    (request,) = [r for r in store.requests.values() if r.person_cm_id == LIAM_P]
    assert (request.program_option_key, request.status) == (f"match:{SESSION_2}", "active")
    assert [s.request_id for s in store.shares].count(request.id) == 1
    kinds = [(e.kind, e.amount, e.lock_source) for e in store.events if e.request_id == request.id]
    assert kinds == [("match", Decimal(400), ""), ("post", Decimal(400), "campminder_added")]
    post = store.events[-1]
    assert (post.snapshot or {}).get("match") == "400"
    view = (await _service(store).season(YEAR)).priced[request.id].view(1)
    assert view is not None
    assert (view.status, view.locked, view.match) == ("posted", Decimal(400), Decimal(400))


@pytest.mark.asyncio
async def test_a_match_only_round_1_locks_no_rules_section() -> None:
    store = _store()
    rules = FakeRules(approved())
    _match_line(store, 9002, "400", person=LIAM_P, session=SESSION_2)
    await _service(store, rules).ledger_ticks(YEAR)
    assert all(not sections for _, _, sections in rules.lock_calls)
    assert store.rules_writes == []


@pytest.mark.asyncio
async def test_a_match_only_request_is_in_no_queue_and_no_today_line() -> None:
    """Review Focus 3: no hold, not Waiting on family (its Round 1 is posted and never Accepted), not Needs an offer,
    and its line is no longer CampMinder aid on no request (D170)."""
    store = _store()
    request_id = await _match_only(store)
    row = await _grid_row(store, request_id)
    assert row.match_only is True
    assert row.holds == []
    assert row.queues == []
    assert row_queues(row) == []
    off = (await _service(store).budget(YEAR)).total.below.campminder_aid_off_requests
    assert off is None or off.amount == 0
    from api.services.financial_aid_today import build_today
    from tests.unit.api.services.test_financial_aid_today import _inputs

    today = build_today(_inputs([row]), casework=True, finance=False)
    assert today.casework is not None
    assert [(line.key, line.items) for line in today.casework if line.items] == []
    # The season bar's segments mirror those lists, so it counts the request nowhere either.
    assert today.stages is not None
    assert (today.stages.waiting_on_family, today.stages.live, today.stages.offered, today.stages.families) == (
        0,
        0,
        0,
        0,
    )
    finished = build_today(_inputs([close_row(row)]), casework=True, finance=False).stages
    assert finished is not None
    assert finished.closed == 0  # a done season: it was never a request anyone closed


@pytest.mark.asyncio
async def test_a_match_only_request_campminder_disagrees_with_still_shows_its_flag() -> None:
    """The bar skips a match-only request, its flag chips do not: once CampMinder's money disagrees with it, it is on
    Not reconciled, and the chip is the count of that list (D21)."""
    store = _store()
    request_id = await _match_only(store)
    row = (await _grid_row(store, request_id)).model_copy(update={"queues": ["not_reconciled", "to_reverse"]})
    from api.services.financial_aid_today import build_today
    from tests.unit.api.services.test_financial_aid_today import _inputs

    stages = build_today(_inputs([row]), casework=True, finance=False).stages
    assert stages is not None
    assert (stages.flags.not_reconciled, stages.flags.to_reverse, stages.live) == (1, 1, 0)


@pytest.mark.asyncio
async def test_a_match_only_or_converted_round_1_is_not_waiting_for_a_response() -> None:
    """RPT-23: nobody offered either family anything. A match-only Round 1 is CampMinder's match alone; a converted one
    still needs its offer. The match stays Awarded on both (N10)."""
    only = _store()
    only_id = await _match_only(only)
    converted = _store()
    await _converted(converted)
    for store, request_id in ((only, only_id), (converted, LIAM)):
        season = await _service(store).season(YEAR)
        (request,) = [r for r in report_requests(season, received={}, corrections=[]) if r.request_id == request_id]
        assert outcome_kinds(request) == frozenset()
        assert request.awarded() == Decimal(400)


@pytest.mark.asyncio
async def test_a_match_only_request_waits_on_no_family_even_unposted() -> None:
    """A match-only Round 1 a person un-ticked is still no offer anyone makes: not Needs an offer, not waiting."""
    store = _store()
    request_id = await _match_only(store)
    _event(store, request_id, "unpost")
    row = await _grid_row(store, request_id)
    assert row.queues == []


@pytest.mark.asyncio
async def test_the_match_job_is_idempotent() -> None:
    store = _store()
    seed_request(store, EMMA)
    _match_line(store, 9001, "500", session=SESSION_2)
    _match_line(store, 9002, "400", person=LIAM_P, session=SESSION_2)
    first = await _service(store).ledger_ticks(YEAR)
    assert (first.matches_recorded, first.match_requests_created) == (1, 1)
    operations = len(store.operations)
    again = await _service(store).ledger_ticks(YEAR)
    assert (again.matches_recorded, again.match_requests_created, again.ticked) == (0, 0, 0)
    assert len(store.operations) == operations


@pytest.mark.asyncio
async def test_a_reversed_match_line_records_and_creates_nothing() -> None:
    store = _store()
    seed_request(store, EMMA)
    reversed_at = datetime(2027, 3, 9, 18, 0, tzinfo=UTC)
    _match_line(store, 9001, "500", session=SESSION_2, reversed_at=reversed_at)
    _match_line(store, 9002, "400", person=LIAM_P, session=SESSION_2, reversed_at=reversed_at)
    out = await _service(store).ledger_ticks(YEAR)
    assert (out.matches_recorded, out.match_requests_created) == (0, 0)
    assert store.operations == []


@pytest.mark.asyncio
async def test_a_camper_not_enrolled_gets_no_match_only_request() -> None:
    """R-e: a match line for a camper with no enrolled registration in its session makes nothing (it waits on D170),
    and the rest of the job still runs."""
    store = _store()
    seed_request(store, EMMA)
    _match_line(store, 9001, "500", session=SESSION_2)
    _match_line(store, 9003, "400", person=1000013, session=SESSION_2)  # nobody enrolled by that id
    out = await _service(store).ledger_ticks(YEAR)
    assert (out.matches_recorded, out.match_requests_created) == (1, 0)
    assert not any(r.person_cm_id == 1000013 for r in store.requests.values())


# --- N10: a form after a match-only request converts it ----------------------------------------------------------------


@pytest.mark.asyncio
async def test_a_form_after_a_match_only_request_converts_it() -> None:
    """N10: Liam's form arrives after his match-only request; intake made it duplicate_pending on the match-only one.
    The job converts: the form's request takes over (active, with the default share), keeps Round 1's match lock, and
    its regular part prices against that match and is offered as Round 1 (Needs an offer), never Round 2. The
    match-only request closes as replaced (duplicate of the form's), its lock undone and its match removed."""
    store = _store()
    match_only = await _match_only(store)
    seed_request(store, LIAM, person=LIAM_P, ask=4000.0)
    store.requests[LIAM] = replace(store.requests[LIAM], status=STATUS_DUPLICATE_PENDING, duplicate_of=match_only)
    store.shares = [s for s in store.shares if s.request_id != LIAM]  # a pending duplicate carries no share
    out = await _service(store).ledger_ticks(YEAR)
    assert out.matches_recorded == 0
    assert (store.requests[match_only].status, store.requests[match_only].duplicate_of) == (STATUS_DUPLICATE, LIAM)
    assert (store.requests[LIAM].status, store.requests[LIAM].duplicate_of) == ("active", "")
    assert [s.request_id for s in store.shares].count(LIAM) == 1
    old = _state(store, match_only)
    assert (old.posted, old.match) == (False, None)
    new = _state(store, LIAM)
    assert (new.match, new.match_fund, new.match_in_lock) == (Decimal(400), MATCH_FUND, Decimal(400))
    convert = next(e for e in store.events if e.request_id == match_only and e.kind == "unpost")
    assert convert.note == "Replaced by the form's request"
    season = await _service(store).season(YEAR)
    r1, r2 = season.priced[LIAM].view(1), season.priced[LIAM].view(2)
    assert r1 is not None
    # The regular part prices against the locked match (1,500 - 400 = 1,100), offered with it as Round 1.
    assert (r1.status, r1.decided, r1.match) == ("needs_offer", Decimal(1500), Decimal(400))
    assert r2 is None or r2.status != "needs_offer"
    row = await _grid_row(store, LIAM)
    assert "needs_offer" in (row.queues or [])
    assert row.unticked == []  # the match line on it is the match Round 1 offers with its regular part
    again = await _service(store).ledger_ticks(YEAR)
    assert (again.ticked, again.matches_recorded, again.match_requests_created) == (0, 0, 0)
    # Once the regular 1,100 is posted too, Round 1 ticks whole (1,500), its lock still holding the match.
    seed_line(store, 9010, "1100", person=LIAM_P)
    assert (await _service(store).ledger_ticks(YEAR)).ticked == 1
    whole = _state(store, LIAM)
    assert (whole.locked_amount, whole.match_in_lock, (whole.snapshot or {}).get("regular_open")) == (
        Decimal(1500),
        Decimal(400),
        None,
    )


@pytest.mark.asyncio
@pytest.mark.parametrize("named", [LIAM, EMMA])
async def test_two_forms_waiting_on_one_match_only_request_convert_it_once(named: str) -> None:
    """Two adult aid forms of one person can both wait on their match-only request: one chose its session, one chose
    another and only followed the registration there. The one that chose it takes over; the other goes on waiting (one
    active request per person and session, or PocketBase refuses the whole batch)."""
    store = _store()
    match_only = await _match_only(store)
    elsewhere = {"code": "session_differs_from_answer", "detail": {"named_session_cm_id": 1000109}}
    for rid in (LIAM, EMMA):
        seed_request(store, rid, person=LIAM_P, ask=4000.0)
        store.requests[rid] = replace(
            store.requests[rid],
            status=STATUS_DUPLICATE_PENDING,
            duplicate_of=match_only,
            flags=() if rid == named else (elsewhere,),
        )
    await _service(store).ledger_ticks(YEAR)
    (other,) = {LIAM, EMMA} - {named}
    assert (store.requests[named].status, store.requests[other].status) == ("active", STATUS_DUPLICATE_PENDING)
    assert (store.requests[match_only].status, store.requests[match_only].duplicate_of) == (STATUS_DUPLICATE, named)
    assert other not in fold_rounds(store.events)  # nothing moved to the one still waiting


# --- N12: an approved outside One Happy Camper grant and a match --------------------------------------------------------


def _ohc_grant(request_id: str = EMMA, amount: str = "500") -> Any:
    from tests.unit.api.services.decisions_fakes import grant_row

    return replace(grant_row(request_id, amount), aid_form_question="one_happy_camper", grantor_key="ohc_outside")


def _priced_with(register: list[Any], store: FakeDecisionsStore) -> FinancialAidDecisionsService:
    async def rows(year: int) -> list[Any]:
        return register

    return FinancialAidDecisionsService(store, FakeRules(approved()), rows, clock=lambda: T0)


@pytest.mark.asyncio
async def test_an_approved_ohc_grant_and_a_match_are_never_both_offset() -> None:
    """N12 (Settlements, as the controller ruled in fix round 1): the MATCH is priced, and the outside One Happy Camper
    grant's offset is left out of the request's counted grants, so the two are never both offset; the request row
    flags it (`ohc_both`)."""
    store = _store()
    seed_request(store, EMMA)
    _event(store, EMMA, "match", amount=Decimal(500), snapshot={"fund": MATCH_FUND, "source": "staff"})
    both = _priced_with([_ohc_grant()], store)
    view = (await both.season(YEAR)).priced[EMMA].view(1)
    assert view is not None
    assert (view.decided, view.match) == (Decimal(1500), Decimal(500))  # regular 1,000 + the match; no grant offset
    row = next(r for r in (await both.grid(YEAR)).rows if r.request_id == EMMA)
    assert row.ohc_both is True
    match_alone = (await _priced_with([], store).season(YEAR)).priced[EMMA].view(1)
    assert match_alone is not None
    assert (match_alone.decided, match_alone.match) == (Decimal(1500), Decimal(500))
    grant_alone = _store()
    seed_request(grant_alone, EMMA)
    plain = _priced_with([_ohc_grant()], grant_alone)
    alone = next(r for r in (await plain.grid(YEAR)).rows if r.request_id == EMMA)
    assert (alone.ohc_both, alone.total_decided) == (False, 1000.0)


@pytest.mark.asyncio
async def test_a_match_only_requests_money_counts_in_the_pool_of_its_session() -> None:
    """Ruling (b): a match-only request has no program of its own, so its money counts in the pool of the session it
    is on (as a camp fund's line on a camper with no request counts in the session's pool), never in No pool."""
    store = _store()
    request_id = await _match_only(store)
    view = (await _service(store).season(YEAR)).priced[request_id].view(1)
    assert view is not None
    assert view.pool is not None  # Session 2 is a summer session: the fixture's rules put it in a pool
    pools = {p.pool: p for p in (await _service(store).budget(YEAR)).pools}
    assert "" not in pools
    assert pools[view.pool].rounds[0].posted == 400.0


# --- Task 6 fix round 1 ------------------------------------------------------------------------------------------------


async def _converted(store: FakeDecisionsStore) -> str:
    """Liam's match-only request (400 posted at CampMinder's money), then his form's request, converted overnight."""
    match_only = await _match_only(store)
    seed_request(store, LIAM, person=LIAM_P, ask=4000.0)
    store.requests[LIAM] = replace(store.requests[LIAM], status=STATUS_DUPLICATE_PENDING, duplicate_of=match_only)
    store.shares = [s for s in store.shares if s.request_id != LIAM]
    await _service(store).ledger_ticks(YEAR)
    return match_only


def _outside_grant(request_id: str, amount: str, recorded: datetime) -> Any:
    from tests.unit.api.services.decisions_fakes import grant_row

    return replace(grant_row(request_id, amount), recorded_at=recorded)


@pytest.mark.asyncio
async def test_a_grant_recorded_after_a_conversion_lowers_the_unoffered_regular_part() -> None:
    """Fix I1: a converted Round 1 holds only the match; its regular part was never offered, so an outside grant
    recorded after the conversion night still lowers it (1,500 - 400 match - 300 grant = 800, Round 1 = 1,200)."""
    store = _store()
    await _converted(store)
    later = _priced_with([_outside_grant(LIAM, "300", datetime(2027, 4, 1, 17, 0, tzinfo=UTC))], store)
    view = (await later.season(YEAR)).priced[LIAM].view(1)
    assert view is not None
    assert (view.status, view.decided, view.match) == ("needs_offer", Decimal(1200), Decimal(400))


@pytest.mark.asyncio
async def test_a_converted_round_1_takes_no_appeal_before_its_offer() -> None:
    """Fix I1: Round 1 isn't posted until its regular part is (N10: never Round 2), so no appeal can start on it."""

    store = _store()
    await _converted(store)
    body = AskIn(round=2, amount=Decimal(300), asked_on=date(2027, 4, 2), note="Family emailed")
    with pytest.raises(DecisionRefusedError, match="Round 1 needs to show as posted"):
        await _service(store).key_ask(LIAM, body, "registrar@example.com")


def _asks() -> list[AskIn]:
    """An appeal and a Round 3 ask. Built inside the test: AskIn refuses a future day (the autouse fixture)."""
    return [
        AskIn(round=2, amount=Decimal(300), asked_on=date(2027, 4, 2), note="Family emailed"),
        AskIn(round=3, amount=Decimal(300), asked_on=date(2027, 4, 2), statement_of_need="A parent lost their job"),
    ]


@pytest.mark.asyncio
async def test_a_match_only_request_takes_no_appeal_and_says_the_family_needs_an_aid_form() -> None:
    """Owner 2026-12-23: the camp's match on its own is not an offer, so there is nothing to appeal; an ask keyed there
    would sit in no queue. The write, the preview and the Requests row refuse it in one sentence staff can act on."""
    store = _store()
    request_id = await _match_only(store)
    service, before = _service(store), len(store.events)
    row = await _grid_row(store, request_id)
    assert row.appeal_refusal == (
        "This request holds only the camp's match from CampMinder, so there is no offer to appeal. The family needs an"
        " aid form first: once it's in, it takes over this request overnight."
    )
    for ask in _asks():
        with pytest.raises(DecisionRefusedError) as refused:
            await service.key_ask(request_id, ask, "registrar@example.com")
        assert str(refused.value) == row.appeal_refusal
    with pytest.raises(DecisionRefusedError) as previewed:
        await service.preview(request_id, PreviewIn(round=2, amount=Decimal(300)), can_approve=False)
    assert str(previewed.value) == row.appeal_refusal
    assert store.events[before:] == []


@pytest.mark.asyncio
async def test_a_match_only_request_takes_no_round_3_amount_and_the_write_says_what_the_preview_says() -> None:
    """The amount's write must not send staff to key an ask that key_ask refuses: it says what the preview says."""
    store = _store()
    request_id = await _match_only(store)
    service, before = _service(store), len(store.events)
    with pytest.raises(DecisionRefusedError) as previewed:
        await service.preview(request_id, PreviewIn(round=3, amount=Decimal(300)), can_approve=False)
    with pytest.raises(DecisionRefusedError) as refused:
        await service.key_round3_amount(
            request_id, Round3AmountIn(amount=Decimal(300)), "registrar@example.com", can_approve=False
        )
    assert str(refused.value) == str(previewed.value) == (await _grid_row(store, request_id)).appeal_refusal
    assert store.events[before:] == []


@pytest.mark.asyncio
async def test_a_cancelled_match_only_request_says_it_is_cancelled_on_the_row_and_the_write() -> None:
    """The row and the write refuse in one order: the cancellation first, then the match."""
    store = _store()
    request_id = await _match_only(store)
    service = _service(store)
    await service.set_cancellation(
        request_id, CancellationIn(cancelled=True, reason="medical"), "registrar@example.com"
    )
    row = await _grid_row(store, request_id)
    with pytest.raises(DecisionRefusedError) as refused:
        await service.key_ask(request_id, _asks()[0], "registrar@example.com")
    assert row.appeal_refusal == str(refused.value) == CANCELLED_IN_KINDRED


@pytest.mark.asyncio
async def test_a_match_a_form_took_over_takes_an_appeal_once_round_1_is_posted() -> None:
    """The refusal is the match-only request's alone: the form's request, holding the same match, appeals as any other
    once its Round 1 is offered, and the appeal is on the Appeals list."""
    store = _store()
    await _converted(store)
    _event(store, LIAM, "post", amount=Decimal(1500), effective_on=date(2027, 4, 1), lock_source="tick")
    assert (await _grid_row(store, LIAM)).appeal_refusal is None
    await _service(store).key_ask(LIAM, _asks()[0], "registrar@example.com")
    row = await _grid_row(store, LIAM)
    assert [r.ask for r in row.rounds if r.round == 2] == [300.0]
    assert "appeals" in row_queues(row)


@pytest.mark.asyncio
async def test_a_round_1_the_match_covers_in_full_takes_an_appeal() -> None:
    """A priced Round 1 that is all match is still an offer the family can answer, so its appeal stays as today."""
    store = _store()
    seed_request(store, EMMA)
    _event(store, EMMA, "match", amount=Decimal(500), snapshot={"fund": MATCH_FUND, "source": "campminder"})
    priced = {"match": "500", "result": {"outcome": "decided"}}  # staff's own offer keeps its pricing result
    _event(store, EMMA, "post", amount=Decimal(500), effective_on=date(2027, 4, 1), lock_source="tick", snapshot=priced)
    row = await _grid_row(store, EMMA)
    assert [(r.round, r.status, r.decided, r.match) for r in row.rounds] == [(1, "posted", 500.0, 500.0)]
    assert (row.match_only, row.appeal_refusal) == (False, None)
    await _service(store).key_ask(EMMA, _asks()[0], "registrar@example.com")
    assert "appeals" in row_queues(await _grid_row(store, EMMA))


@pytest.mark.asyncio
async def test_the_converted_match_lock_still_refuses_a_match_change() -> None:
    """The match moved with its CampMinder lock: it can't be changed on the form's request."""
    from api.schemas.financial_aid_decisions import MatchIn

    store = _store()
    await _converted(store)
    body = MatchIn(fund_key=MATCH_FUND, amount=Decimal(600), note="The match changed")
    with pytest.raises(DecisionRefusedError):
        await _service(store).record_match(LIAM, body, "registrar@example.com")


@pytest.mark.asyncio
async def test_the_conversion_retires_the_match_only_addition() -> None:
    """Minor (a): the match-only request's addition retires in the conversion batch, so intake stops building it."""
    store = _store()
    await _converted(store)
    (addition,) = store.additions
    assert addition.retired_at != ""
    assert addition.retired_by == LEDGER
    assert addition.retire_reason == "Replaced by the form's request"


@pytest.mark.asyncio
async def test_a_match_line_inside_a_round_1_recorded_at_campminders_money_is_never_recorded_again() -> None:
    """Minor (b): Round 1 recorded at CampMinder's 2,000 named the match line among its transactions. A Round 2 posting
    not yet ticked (500) must not make that line look like money beyond the lock and record the match twice."""
    store = _store()
    seed_request(store, EMMA)
    _event(
        store,
        EMMA,
        "post",
        amount=Decimal(2000),
        effective_on=date(2027, 3, 8),
        lock_source="campminder_added",
        snapshot={"added": {"addition": "add000000000001", "transactions": [9000, 9001]}},
    )
    seed_line(store, 9000, "1500", posted=MAR8)
    _match_line(store, 9001, "500", session=SESSION_2)
    seed_line(store, 9003, "500", posted=MAR8)  # Round 2's posting, not ticked yet
    before = len(store.events)
    out = await _service(store).ledger_ticks(YEAR)
    assert out.matches_recorded == 0
    assert [e.kind for e in store.events[before:] if e.kind.startswith("match")] == []


class _RefusingMatches(FakeDecisionsStore):
    """A store whose PocketBase refuses the batch carrying the match job's writes, and commits every other."""

    async def commit(self, writes: Any, **kwargs: Any) -> Any:
        from bunking.pocketbase_batch import BatchError

        if any((w.data or {}).get("event") == "match" for w in writes):
            self.operations.append(list(writes))
            raise BatchError("the batch was refused")
        return await super().commit(writes, **kwargs)


@pytest.mark.asyncio
async def test_a_refused_match_write_still_ticks_the_season() -> None:
    """Fix I3: the match job's batch refused must not stop the night's ticks: it is logged and counted, and the walk
    still ticks what CampMinder covers."""
    store = _RefusingMatches()
    store.payer_index = _index()
    store.accepts_intake_writes = True
    store.attendees = _store().attendees
    seed_request(store, EMMA)
    seed_request(store, "reqolivia000001", household=1000003, person=1000031)
    _match_line(store, 9001, "500", session=SESSION_2)
    seed_line(store, 9005, "1500", household=1000003, person=1000031, posted=MAR8)
    out = await _service(store).ledger_ticks(YEAR)
    assert (out.ticked, out.matches_recorded, out.match_writes_failed) == (1, 0, 1)
    assert [e.request_id for e in store.events] == ["reqolivia000001"]


@pytest.mark.asyncio
async def test_ohc_both_reconciles_the_match_line() -> None:
    """N12 as settled: the match is priced (Round 1 = 1,000 regular + 500 match) and the outside OHC grant's offset
    is left out, so the 1,000 + 500 lines tick it whole and it reads confirmed, never over."""
    store = _store()
    seed_request(store, EMMA)
    _event(store, EMMA, "match", amount=Decimal(500), snapshot={"fund": MATCH_FUND, "source": "staff"})
    seed_line(store, 9000, "1000", posted=MAR8)
    _match_line(store, 9001, "500", session=SESSION_2)
    service = _priced_with([_ohc_grant()], store)
    assert (await service.ledger_ticks(YEAR)).ticked == 1
    store.synced_at = datetime(2027, 3, 10, 9, 0, tzinfo=UTC)
    row = next(r for r in (await service.grid(YEAR)).rows if r.request_id == EMMA)
    assert row.confirmation is not None
    assert (row.confirmation.status, row.confirmation.locked) == ("confirmed", 1500.0)
    assert row.ohc_both is True


@pytest.mark.asyncio
async def test_an_ohc_grant_left_out_of_the_offset_is_still_shown() -> None:
    """N12: only the offset is left out. The register (Money › Grants, the household page) still holds the outside
    One Happy Camper line on the request, counting."""
    store = _store()
    seed_request(store, EMMA)
    _event(store, EMMA, "match", amount=Decimal(500), snapshot={"fund": MATCH_FUND, "source": "staff"})
    season = await _priced_with([_ohc_grant()], store).season(YEAR)
    (row,) = season.register
    assert (row.counts, row.aid_form_question, [s.request_id for s in row.requests]) == (
        True,
        "one_happy_camper",
        [EMMA],
    )
    assert season.inputs[EMMA].grants == ()


@pytest.mark.asyncio
async def test_money_grants_says_the_ohc_grant_offsets_nothing_beside_the_match() -> None:
    """N12: Money › Grants still lists the outside One Happy Camper grant on the request, and says why it lowers no
    round there: the camp's match is priced instead. Without a match it offsets Round 1 as before."""
    from api.services.financial_aid_grant_offsets import share_offset

    store = _store()
    seed_request(store, EMMA)
    _event(store, EMMA, "match", amount=Decimal(500), snapshot={"fund": MATCH_FUND, "source": "staff"})
    grant = _ohc_grant()
    season = await _priced_with([grant], store).season(YEAR)
    assert share_offset(grant, grant.requests[0], season).offsets == "match_priced"
    plain = _store()
    seed_request(plain, EMMA)
    alone = await _priced_with([grant], plain).season(YEAR)
    assert (
        share_offset(grant, grant.requests[0], alone).offsets,
        share_offset(grant, grant.requests[0], alone).round,
    ) == (
        "round",
        1,
    )
