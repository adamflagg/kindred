"""G7-04 (c), owner 2026-12-10: "Fix (c): auto-untick Accepted when a round's CampMinder money disappears, with a
history note saying why." The overnight ledger run unchecks Accepted on an UNPOSTED round (from the first ticked
season) that CampMinder no longer holds any money for. A posted round, and a round CampMinder still holds money for
but the tick refuses or withholds, stay Accepted. Fictional only: Emma Johnson (EMMA)."""

from __future__ import annotations

from decimal import Decimal

import pytest

from api.schemas.financial_aid_decisions import UnpostIn
from bunking.financial_aid.decisions import DecisionEvent, fold_rounds
from tests.unit.api.services.decisions_fakes import ACTOR, FakeDecisionsStore, seed_line, seed_request
from tests.unit.api.services.financial_aid_fakes import YEAR
from tests.unit.api.services.test_financial_aid_decisions_service import EMMA, _event, _posted, _service
from tests.unit.api.services.test_financial_aid_not_reconciled_both_ways import _accept
from tests.unit.api.services.test_financial_aid_withheld_round_price import HIGH, LOW, _placed, _store

LEDGER = "system:ledger"


def _accepted(store: FakeDecisionsStore, request_id: str = EMMA, n: int = 1) -> bool:
    return fold_rounds(store.events)[request_id][n].accepted


def _unaccepts(store: FakeDecisionsStore) -> list[DecisionEvent]:
    return [e for e in store.events if e.kind == "unaccept"]


async def _accepted_c1(store: FakeDecisionsStore) -> None:
    """Round 1 accepted the same day CampMinder covers it in full (C1), before tonight's tick."""
    seed_request(store, EMMA)
    seed_line(store, 9001, "1500")
    await _service(store).tick_accepted(YEAR, _accept((EMMA, 1)), ACTOR)
    assert _accepted(store)  # the premise


@pytest.mark.asyncio
async def test_money_gone_before_the_tick_unchecks_accepted_with_a_note() -> None:
    store = FakeDecisionsStore()
    await _accepted_c1(store)
    store.camp_lines.clear()  # CampMinder reversed it: no money toward the round any more
    out = await _service(store).ledger_ticks(YEAR)
    assert not _accepted(store)
    (event,) = _unaccepts(store)
    assert (event.request_id, event.round, event.actor) == (EMMA, 1, LEDGER)
    assert event.note == "CampMinder no longer holds money for Round 1, so Accepted was unchecked by the ledger sync"
    assert (out.ticked, out.unaccepted) == (0, 1)


@pytest.mark.asyncio
async def test_money_still_covering_the_round_keeps_accepted_and_ticks_it() -> None:
    store = FakeDecisionsStore()
    await _accepted_c1(store)
    out = await _service(store).ledger_ticks(YEAR)
    assert (out.ticked, out.unaccepted, _unaccepts(store)) == (1, 0, [])
    assert _accepted(store)


@pytest.mark.asyncio
async def test_a_round_campminder_holds_only_part_of_stays_accepted() -> None:
    """The walk stops on a short posting: refused, but CampMinder still holds money for it."""
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    seed_line(store, 9001, "1300")
    _event(store, EMMA, 1, "accept")
    out = await _service(store).ledger_ticks(YEAR)
    assert (out.unaccepted, _accepted(store), _unaccepts(store)) == (0, True, [])


@pytest.mark.asyncio
async def test_a_round_the_tick_withholds_stays_accepted() -> None:
    """D152 withholds Round 1 for a person, CampMinder holds its money: not the money-gone case."""
    store = _store(then=LOW, now=HIGH)
    service, placed = await _placed(store)
    assert [n.round for n in placed.not_ticked] == [1]  # the premise: withheld
    _event(store, EMMA, 1, "accept")
    out = await service._decisions.ledger_ticks(YEAR)
    assert (out.ticked, out.unaccepted, _accepted(store)) == (0, 0, True)


@pytest.mark.asyncio
async def test_a_posted_round_stays_accepted_when_its_money_is_gone() -> None:
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    _posted(store, EMMA, 1, "1500")
    _event(store, EMMA, 1, "accept")
    out = await _service(store).ledger_ticks(YEAR)  # CampMinder holds nothing for it
    assert (out.unaccepted, _accepted(store), _unaccepts(store)) == (0, True, [])


@pytest.mark.asyncio
async def test_a_season_before_the_first_ticked_one_is_untouched() -> None:
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    _event(store, EMMA, 1, "accept")
    out = await _service(store).ledger_ticks(2026)
    assert (out.unaccepted, _accepted(store), _unaccepts(store)) == (0, True, [])


@pytest.mark.asyncio
async def test_a_second_run_writes_nothing() -> None:
    store = FakeDecisionsStore()
    await _accepted_c1(store)
    store.camp_lines.clear()
    service = _service(store)
    await service.ledger_ticks(YEAR)
    ops = len(store.operations)
    out = await service.ledger_ticks(YEAR)
    assert (out.unaccepted, len(store.operations), len(_unaccepts(store))) == (0, ops, 1)


@pytest.mark.asyncio
async def test_the_unaccept_rides_the_nights_ticks_in_one_operation() -> None:
    store = FakeDecisionsStore()
    await _accepted_c1(store)
    seed_request(store, "reqliam00000001", person=1000012)
    seed_line(store, 9002, "1500", person=1000012)
    _event(store, "reqliam00000001", 1, "accept")
    store.camp_lines[:] = [ln for ln in store.camp_lines if ln.transaction_cm_id != 9001]
    before = len(store.operations)
    out = await _service(store).ledger_ticks(YEAR)
    assert (out.ticked, out.unaccepted) == (1, 1)
    assert len(store.operations) == before + 1


async def _round_2_accepted_c1(store: FakeDecisionsStore) -> None:
    """Round 1 posted and covered; Round 2 decided at $300 and accepted the day CampMinder covers it in full (C1)."""
    seed_request(store, EMMA)
    seed_line(store, 9001, "1500")
    _posted(store, EMMA, 1, "1500")
    _event(store, EMMA, 2, "ask", amount=Decimal(400))  # decided $300
    seed_line(store, 9002, "300")
    await _service(store).tick_accepted(YEAR, _accept((EMMA, 2)), ACTOR)
    assert _accepted(store, n=2)  # the premise


@pytest.mark.asyncio
async def test_a_later_rounds_money_gone_unchecks_it() -> None:
    store = FakeDecisionsStore()
    await _round_2_accepted_c1(store)
    store.camp_lines[:] = [ln for ln in store.camp_lines if ln.transaction_cm_id != 9002]
    out = await _service(store).ledger_ticks(YEAR)
    assert (out.unaccepted, _accepted(store, n=2)) == (1, False)


@pytest.mark.asyncio
async def test_a_round_past_where_the_walk_stops_stays_accepted_while_campminder_holds_its_money() -> None:
    """The walk stops at the first round it refuses and reports nothing after it (G7-05). A person un-ticks Round 1;
    CampMinder still holds every dollar for both rounds, so Round 2's Accepted must stand (only money-gone is ruled)."""
    store = FakeDecisionsStore()
    await _round_2_accepted_c1(store)
    service = _service(store)
    await service.undo_posted(YEAR, UnpostIn(request_id=EMMA, round=1, reason="Ticked the wrong family"), ACTOR)
    out = await service.ledger_ticks(YEAR)
    assert (out.unaccepted, _accepted(store, n=2), _unaccepts(store)) == (0, True, [])


@pytest.mark.asyncio
async def test_the_note_is_the_history_lines_reason() -> None:
    """The household page's history shows the change log row's reason, not the decision row's note: the why must
    ride there too, or staff see only "acceptance undone"."""
    store = FakeDecisionsStore()
    await _accepted_c1(store)
    store.camp_lines.clear()
    await _service(store).ledger_ticks(YEAR)
    (write,) = [w for op in store.operations for w in op if w.log_action == "unaccept"]
    assert write.reason == "CampMinder no longer holds money for Round 1, so Accepted was unchecked by the ledger sync"


@pytest.mark.asyncio
async def test_a_withdrawn_requests_round_stays_accepted_while_campminder_holds_its_money() -> None:
    """The walk skips a request that is not live, so it names none of its rounds; CampMinder's money on a withdrawn
    request that holds posted money is its closed lines (D54), and it is still there."""
    store = FakeDecisionsStore()
    seed_request(store, EMMA, status="withdrawn")
    seed_line(store, 9001, "1500")
    seed_line(store, 9002, "300")
    _posted(store, EMMA, 1, "1500")
    _event(store, EMMA, 2, "ask", amount=Decimal(400))
    _event(store, EMMA, 2, "accept")
    out = await _service(store).ledger_ticks(YEAR)
    assert (out.unaccepted, _accepted(store, n=2)) == (0, True)
