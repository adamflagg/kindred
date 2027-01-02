"""Aid CampMinder holds keeps counting when its session is marked cancelled (owner, 377: "aid should be refunded,
presumably ... but if it didn't we should reflect it"; aid CampMinder shows as posted always counts). Only the money
CampMinder holds: no new aid for a session that does not run, and money CampMinder takes back stops counting.
Fictional families only; a tier-2 family's Round 1 is 1,500 (decisions_fakes)."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, date, datetime
from decimal import Decimal

import pytest

from api.schemas.financial_aid_decisions import GridRowOut, PostedIn, PostedRow
from api.services.financial_aid_decisions_service import FinancialAidDecisionsService, Season
from api.services.financial_aid_grants_register import Placement, RegisterRow
from api.services.financial_aid_intake_types import UNKNOWN_EQUITY
from api.services.financial_aid_march_file import march_shares
from api.services.financial_aid_reports_facts import report_requests
from api.services.financial_aid_to_place import placement_outcome, reclaw
from api.services.season_facts_rules import SeasonFactsRules
from bunking.financial_aid.decisions.budget import committed_money
from bunking.financial_aid.decisions.holds import MANUAL_HOLD
from tests.unit.api.services.decisions_fakes import (
    ACTOR,
    T0,
    FakeDecisionsStore,
    FakeRules,
    approved,
    log_seeded,
    seed_line,
    seed_request,
)
from tests.unit.api.services.financial_aid_fakes import YEAR, intake_rules
from tests.unit.api.services.season_facts_fakes import FakeFacts, prices_of
from tests.unit.api.services.test_financial_aid_decisions_service import EMMA, _event, _posted, _service
from tests.unit.api.services.test_financial_aid_holds_service import _hold
from tests.unit.bunking.financial_aid.fixtures import with_lever

MATCH_FUND = "summer_match"
SESSION_2 = 1000101
CANCELLED = "session_not_running"
JUN1 = datetime(2027, 6, 1, 18, 0, tzinfo=UTC)
JUL1 = datetime(2027, 7, 1, 18, 0, tzinfo=UTC)
SEEDED = datetime(2027, 2, 1, 18, 0, tzinfo=UTC)


def _rules(*, marked: bool) -> FakeRules:
    """Pricing's rules, with Emma's session marked cancelled (season_facts puts the mark there) or running."""
    return FakeRules(
        approved(with_lever(intake_rules(), "cost.not_running_session_cm_ids", [SESSION_2] if marked else []))
    )


def _of(store: FakeDecisionsStore, *, marked: bool = True) -> FinancialAidDecisionsService:
    return _service(store, _rules(marked=marked))


async def _row(store: FakeDecisionsStore, *, marked: bool = True) -> GridRowOut:
    (row,) = (await _of(store, marked=marked).grid(YEAR)).rows
    return row


async def _season(store: FakeDecisionsStore, *, marked: bool = True) -> Season:
    service = _of(store, marked=marked)
    return await service.with_unticked(await service.season(YEAR))


def _committed(season: Season) -> Decimal:
    priced = season.priced[EMMA]
    return sum((committed_money(priced, view) for view in priced.rounds), Decimal(0))


def _emma(*amounts: str) -> FakeDecisionsStore:
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    for n, amount in enumerate(amounts):
        seed_line(store, 9001 + n, amount)
    return store


# -- what CampMinder holds counts as the day before the mark -------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.parametrize("held", ["1500", "600", "1900"])
async def test_money_campminder_holds_reads_as_it_did_the_day_before_the_mark(held: str) -> None:
    """In full, short of the priced amount, and more than it: whatever a session that runs reads."""
    store = _emma(held)
    before, after = await _row(store, marked=False), await _row(store)
    assert after.rounds == before.rounds
    assert after.unticked == before.unticked
    assert after.stage == before.stage
    assert after.rounds[0].status == "needs_offer"
    budgets = [(await _of(store, marked=m).budget(YEAR)).model_dump() for m in (False, True)]
    assert budgets[0] == budgets[1]
    remaining = [(await _of(store, marked=m).remaining(YEAR)).model_dump() for m in (False, True)]
    assert remaining[0] == remaining[1]


@pytest.mark.asyncio
async def test_the_request_still_says_its_session_was_cancelled() -> None:
    assert [h.code for h in (await _row(_emma("1500"))).holds] == [CANCELLED]


@pytest.mark.asyncio
async def test_the_nightly_run_marks_it_posted() -> None:
    store = _emma("1500")
    assert (await _of(store).ledger_ticks(YEAR)).ticked == 1
    row = await _row(store)
    assert (row.rounds[0].status, row.rounds[0].posted) == ("posted", 1500.0)
    assert [h.code for h in row.holds] == [CANCELLED]


@pytest.mark.asyncio
async def test_the_nightly_run_leaves_a_short_posting_to_a_person() -> None:
    """As on a session that runs (D146): the round counts at its decided amount and Mark Posted is offered."""
    store = _emma("600")
    assert (await _of(store).ledger_ticks(YEAR)).ticked == 0
    row = await _row(store)
    assert [(u.code, u.mark_posted) for u in row.unticked or []] == [("short_posting", True)]
    await _of(store).tick_posted(
        YEAR, PostedIn(rows=[PostedRow(request_id=EMMA, round=1, amount=Decimal(1500))]), ACTOR
    )
    assert (await _row(store)).rounds[0].status == "posted"


# -- and nothing else does -----------------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_a_round_campminder_holds_nothing_for_stays_on_hold() -> None:
    store = _emma()
    row = await _row(store)
    assert (row.rounds[0].status, _committed(await _season(store))) == ("held", Decimal(0))
    with pytest.raises(Exception, match="on hold"):
        await _of(store).tick_posted(
            YEAR, PostedIn(rows=[PostedRow(request_id=EMMA, round=1, amount=Decimal(1500))]), ACTOR
        )


@pytest.mark.asyncio
@pytest.mark.parametrize("ticked", [False, True])
async def test_a_later_round_with_no_money_stays_on_hold(ticked: bool) -> None:
    store = _emma("1500")
    _event(store, EMMA, 2, "ask", amount=Decimal(400))
    if ticked:
        _posted(store, EMMA, 1, "1500")
    running = await _row(store, marked=False)
    assert running.rounds[1].status == "needs_offer"
    row = await _row(store)
    assert [r.status for r in row.rounds] == ["posted" if ticked else "needs_offer", "held"]
    assert _committed(await _season(store)) == Decimal(1500)


@pytest.mark.asyncio
async def test_a_later_round_campminder_holds_money_for_counts_too() -> None:
    store = _emma("1500", "200")
    _event(store, EMMA, 2, "ask", amount=Decimal(400))
    before, after = await _row(store, marked=False), await _row(store)
    assert after.rounds == before.rounds
    assert after.rounds[1].status == "needs_offer"


@pytest.mark.asyncio
async def test_any_other_hold_holds_as_today() -> None:
    store = _emma("1500")
    _hold(store, EMMA, "place", MANUAL_HOLD, note="Waiting for the tax form")
    before, after = await _row(store, marked=False), await _row(store)
    assert before.rounds[0].status == after.rounds[0].status == "held"
    assert (await _of(store).ledger_ticks(YEAR)).ticked == 0


@pytest.mark.asyncio
async def test_a_late_match_campminder_holds_is_no_money_for_a_later_round() -> None:
    """Round 1 posted, its match recorded since and in CampMinder: that money is the match's own tick's, not Round 2's."""
    store = _emma("1500", "500")
    _posted(store, EMMA, 1, "1500")
    _event(store, EMMA, 1, "match", amount=Decimal(500), snapshot={"fund": MATCH_FUND, "source": "staff"})
    _event(store, EMMA, 2, "ask", amount=Decimal(400))
    assert [r.status for r in (await _row(store)).rounds] == ["posted", "held"]


# -- the match alone: CampMinder's part counts, the rest of Round 1 is never offered -------------------------------


@pytest.mark.asyncio
async def test_a_match_alone_counts_and_the_rest_of_round_1_is_not_sent() -> None:
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    _event(store, EMMA, 1, "match", amount=Decimal(500), snapshot={"fund": MATCH_FUND, "source": "staff"})
    seed_line(store, 9001, "500", fund=MATCH_FUND)
    season = await _season(store)
    view = season.priced[EMMA].view(1)
    assert view is not None
    assert (view.status, view.match_in_campminder) == ("held", Decimal(500))
    assert _committed(season) == Decimal(500)
    assert march_shares(season.requests, season.priced, season.shares, in_campminder=season.in_campminder()) == []
    service = _of(store)
    left, whole = (await service.remaining(YEAR)).total, (await _of(_emma()).remaining(YEAR)).total
    assert left is not None
    assert whole is not None
    assert whole - left == 500.0
    assert (await service.ledger_ticks(YEAR)).ticked == 0


@pytest.mark.asyncio
async def test_statistics_counts_the_match_alone_as_the_budget_does() -> None:
    """Decided money, not Posted: Statistics and Rounds & budget name the same amount."""
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    _event(store, EMMA, 1, "match", amount=Decimal(500), snapshot={"fund": MATCH_FUND, "source": "staff"})
    seed_line(store, 9001, "500", fund=MATCH_FUND)
    (emma,) = report_requests(await _season(store), received={}, corrections=[])
    assert (emma.awarded(), emma.awarded(decided=True)) == (Decimal(0), Decimal(500))
    (nothing_there,) = report_requests(await _season(_emma()), received={}, corrections=[])
    assert nothing_there.awarded(decided=True) == Decimal(0)
    first = nothing_there.round(1)
    assert first is not None
    assert first.decided is None


@pytest.mark.asyncio
async def test_a_match_recorded_after_round_1_posted_is_owed_no_offer() -> None:
    store = _emma("1500")
    _posted(store, EMMA, 1, "1500")
    _event(store, EMMA, 1, "match", amount=Decimal(500), snapshot={"fund": MATCH_FUND, "source": "staff"})
    assert _committed(await _season(store, marked=False)) == Decimal(2000)
    season = await _season(store)
    assert _committed(season) == Decimal(1500)
    assert march_shares(season.requests, season.priced, season.shares, in_campminder=season.in_campminder()) == []


# -- money CampMinder takes back -----------------------------------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.parametrize("ticked", [False, True])
async def test_money_campminder_took_back_stops_counting(ticked: bool) -> None:
    """Ticked or not. A session that runs keeps a live request's posted money when CampMinder reverses it, since a
    repost may follow (test_financial_aid_clawback_gate); nothing is reposted for a session that does not run."""
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    seed_line(store, 9001, "1500", posted=T0, reversed_at=JUN1)
    if ticked:
        _posted(store, EMMA, 1, "1500")
    season = await _season(store)
    assert _committed(season) == Decimal(0)
    row = await _row(store)
    assert row.rounds[0].clawed_back is ticked
    assert row.rounds[0].status == ("posted" if ticked else "held")
    if ticked:
        (again,) = reclaw(season, season.ledger, [EMMA])
        assert again.rounds[0].clawed_back


@pytest.mark.asyncio
async def test_an_unconfirmed_duplicate_keeps_its_posted_money_there_too() -> None:
    """Owner, 2026-10-02: staff still resolve the pair in Requests > Duplicates, whatever its session did."""
    store = FakeDecisionsStore()
    seed_request(store, EMMA, status="duplicate_pending")
    seed_line(store, 9001, "1500", posted=T0, reversed_at=JUN1)
    _posted(store, EMMA, 1, "1500")
    season = await _season(store)
    assert _committed(season) == Decimal(1500)
    (again,) = reclaw(season, season.ledger, [EMMA])
    assert not again.rounds[0].clawed_back


@pytest.mark.asyncio
async def test_a_posting_marked_by_hand_that_campminder_never_showed_stands() -> None:
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    _posted(store, EMMA, 1, "1500")
    assert _committed(await _season(store)) == Decimal(1500)


# -- a past date, and To place -------------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_a_past_date_counts_what_campminder_held_then() -> None:
    async def no_grants(year: int) -> list[RegisterRow]:
        return []

    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    seed_line(store, 9001, "1500", posted=T0, reversed_at=JUN1)
    store.requests[EMMA] = replace(store.requests[EMMA], equity=UNKNOWN_EQUITY)
    log_seeded(store, SEEDED)
    service = FinancialAidDecisionsService(store, _rules(marked=True), no_grants, clock=lambda: JUL1)
    then = await service.past_season(YEAR, date(2027, 5, 1))
    later = await service.past_season(YEAR, date(2027, 6, 5))
    assert (_committed(then), _committed(later)) == (Decimal(1500), Decimal(0))


@pytest.mark.asyncio
async def test_a_date_before_the_mark_reads_as_it_did_then() -> None:
    """The mark counts from the day staff made it: a May date still shows the offer that was open in May."""

    async def no_grants(year: int) -> list[RegisterRow]:
        return []

    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    store.requests[EMMA] = replace(store.requests[EMMA], equity=UNKNOWN_EQUITY)
    log_seeded(store, SEEDED)
    facts = FakeFacts(prices={YEAR: prices_of(intake_rules())}, cancelled={YEAR: {SESSION_2: JUN1}})
    rules = SeasonFactsRules(_rules(marked=False), facts)
    service = FinancialAidDecisionsService(store, rules, no_grants, clock=lambda: JUL1)
    then = await service.past_season(YEAR, date(2027, 5, 1))
    later = await service.past_season(YEAR, date(2027, 6, 5))
    assert [s.priced[EMMA].rounds[0].status for s in (then, later)] == ["needs_offer", "held"]
    assert (await service.season(YEAR)).priced[EMMA].rounds[0].status == "held"


@pytest.mark.asyncio
async def test_to_place_says_the_tick_the_placed_money_will_make() -> None:
    """The registrar confirms what the next run does: money placed on the request stops its hold there too."""
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    seed_request(store, "reqliam00000001", person=1000012)
    seed_line(store, 9001, "1500", person=0)
    season = await _season(store)
    assert season.priced[EMMA].rounds[0].status == "held"
    there = Placement(transaction_cm_id=9001, person_cm_id=1000011, session_cm_id=SESSION_2, program_family="summer")
    outcome = placement_outcome(season, {9001: there}, {}, [EMMA], today=date(2027, 7, 1))
    assert [(t.request_id, t.round, t.amount) for t in outcome.ticks] == [(EMMA, 1, Decimal(1500))]
