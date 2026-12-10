"""G21-B2 (owner ruling 2026-12-10): Undo Posted is refused on a `campminder_added` round while CampMinder still holds
that money ("reverse it in CampMinder first"); once CampMinder reverses it, Undo works as normal. An ordinary posted
round (a person's tick, the ledger's tick) is never held by this. `undo_to` agrees: it names no figure for a round
Undo Posted refuses. Fictional only."""

from __future__ import annotations

from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

import pytest

import api.schemas.financial_aid_decisions as schemas
from api.schemas.financial_aid_decisions import GridRowOut, UnpostIn
from api.services.financial_aid_decisions_service import DecisionRefusedError
from api.services.financial_aid_reconciliation import CampLine
from tests.unit.api.services.decisions_fakes import ACTOR, EMMA, FakeDecisionsStore, seed_request
from tests.unit.api.services.financial_aid_fakes import YEAR
from tests.unit.api.services.test_financial_aid_decisions_service import _event, _service

PERSON = 1000011
HOUSEHOLD = 1000001
SESSION = 1000101


@pytest.fixture(autouse=True)
def _today_is_after_the_fictional_dates(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(schemas, "today", lambda: date(2027, 12, 31))


RECORDED = 59000001  # the CampMinder line Add a Request… recorded Round 1 from


def _line(*, reversed_: bool = False, amount: str = "1500", txn: int = RECORDED, person: int = PERSON) -> CampLine:
    return CampLine(
        transaction_cm_id=txn,
        household_cm_id=HOUSEHOLD,
        person_cm_id=person,
        amount=Decimal(amount),
        post_date=datetime(YEAR, 2, 20, 17, 0, tzinfo=UTC),
        is_reversed=reversed_,
        reversal_date=datetime(YEAR, 3, 1, 17, 0, tzinfo=UTC) if reversed_ else None,
        attributed_person_cm_id=person,
        attributed_session_cm_id=SESSION,
    )


def _store(lock_source: str, *, cm_reversed: bool | None) -> FakeDecisionsStore:
    """EMMA's Round 1 posted at $1,500 under `lock_source`; CampMinder holds a $1,500 line on her (live, or reversed
    when `cm_reversed`), or no line at all (None)."""
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    _post(store, lock_source)
    if cm_reversed is not None:
        store.camp_lines = [_line(reversed_=cm_reversed)]
    return store


def _post(store: FakeDecisionsStore, lock_source: str, *, recorded: tuple[int, ...] | None = (RECORDED,)) -> None:
    """Round 1's Posted row. A `campminder_added` one names the lines it recorded, as Add a Request… writes it
    (`_campminder_post`); `recorded=None` is one that names none (a match-only request's Posted moved onto the form's
    request, N10)."""
    added = (
        {"added": {"addition": "add000000000001", "transactions": list(recorded)}}
        if lock_source == "campminder_added" and recorded is not None
        else {}
    )
    _event(
        store,
        EMMA,
        1,
        "post",
        amount=Decimal(1500),
        effective_on=date(2027, 3, 9),
        lock_source=lock_source,
        rules_version=1,
        snapshot={"pool": "camp_pool", "counts_toward_budget": True, **added},
    )


async def _row(store: FakeDecisionsStore) -> GridRowOut:
    service = _service(store)
    season = await service.season(YEAR)
    return service.row_of(season, ({}, {}), EMMA, with_undo_to=True)


UNDO: Any = UnpostIn(request_id=EMMA, round=1, reason="Added to the wrong family")


@pytest.mark.asyncio
async def test_undo_is_refused_on_a_campminder_added_round_while_campminder_holds_the_money() -> None:
    store = _store("campminder_added", cm_reversed=False)
    with pytest.raises(DecisionRefusedError, match="reverse it in CampMinder first"):
        await _service(store).undo_posted(YEAR, UNDO, ACTOR)
    assert store.operations == []


@pytest.mark.asyncio
async def test_undo_works_on_a_campminder_added_round_once_campminder_reversed_the_money() -> None:
    store = _store("campminder_added", cm_reversed=True)
    out = await _service(store).undo_posted(YEAR, UNDO, ACTOR)
    assert out.written == 1


@pytest.mark.asyncio
async def test_undo_works_on_a_campminder_added_round_when_campminder_holds_no_line_on_it() -> None:
    store = _store("campminder_added", cm_reversed=None)
    out = await _service(store).undo_posted(YEAR, UNDO, ACTOR)
    assert out.written == 1


@pytest.mark.asyncio
@pytest.mark.parametrize("lock_source", ["tick", "ledger"])
async def test_an_ordinary_posted_round_undoes_as_before_even_while_campminder_holds_money(lock_source: str) -> None:
    store = _store(lock_source, cm_reversed=False)
    out = await _service(store).undo_posted(YEAR, UNDO, ACTOR)
    assert out.written == 1


@pytest.mark.asyncio
async def test_undo_to_names_no_figure_for_a_campminder_added_round_campminder_still_holds() -> None:
    (rnd,) = (await _row(_store("campminder_added", cm_reversed=False))).rounds
    assert rnd.undo_to is None


@pytest.mark.asyncio
async def test_undo_to_names_a_figure_once_campminder_reversed_the_money() -> None:
    (rnd,) = (await _row(_store("campminder_added", cm_reversed=True))).rounds
    assert rnd.undo_to is not None


@pytest.mark.asyncio
async def test_undo_to_for_an_ordinary_posted_round_is_unchanged_while_campminder_holds_money() -> None:
    (rnd,) = (await _row(_store("tick", cm_reversed=False))).rounds
    assert rnd.undo_to is not None


# -- "That money" is the lines the round recorded, wherever the ledger now places them (scan of #3497) ---------------


def _recorded_store(*lines: CampLine, recorded: tuple[int, ...] | None = (RECORDED,)) -> FakeDecisionsStore:
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    _post(store, "campminder_added", recorded=recorded)
    store.camp_lines = list(lines)
    return store


@pytest.mark.asyncio
async def test_undo_is_refused_while_campminder_holds_a_no_camper_line_the_round_recorded() -> None:
    """Add a Request… records a line credited to no camper when the camper is the household's one camper enrolled in
    the session. The ledger never places such a line on a camper's request (it waits at family level), so it is the
    recorded line, not the request's placed lines, that says CampMinder still holds the money."""
    store = _recorded_store(_line(person=0))
    with pytest.raises(DecisionRefusedError, match="reverse it in CampMinder first"):
        await _service(store).undo_posted(YEAR, UNDO, ACTOR)
    assert store.operations == []
    (rnd,) = (await _row(store)).rounds
    assert rnd.undo_to is None


@pytest.mark.asyncio
async def test_undo_works_once_campminder_reversed_a_no_camper_line_the_round_recorded() -> None:
    store = _recorded_store(_line(person=0, reversed_=True))
    out = await _service(store).undo_posted(YEAR, UNDO, ACTOR)
    assert out.written == 1


@pytest.mark.asyncio
async def test_undo_works_once_campminder_reversed_the_recorded_line_whatever_else_it_holds_on_the_request() -> None:
    """Staff recorded the wrong amount: CampMinder reversed the recorded line and posted the right one. The money the
    round recorded is gone, so Undo works ("after CampMinder reverses it, Undo works as normal"); the new line is not
    the round's."""
    store = _recorded_store(_line(reversed_=True), _line(txn=RECORDED + 1, amount="1200"))
    out = await _service(store).undo_posted(YEAR, UNDO, ACTOR)
    assert out.written == 1
    (rnd,) = (await _row(_recorded_store(_line(reversed_=True), _line(txn=RECORDED + 1, amount="1200")))).rounds
    assert rnd.undo_to is not None


@pytest.mark.asyncio
async def test_a_campminder_added_round_naming_no_lines_is_held_by_the_money_placed_on_its_request() -> None:
    """A match-only request's Posted moved onto the form's request (N10) names no lines: the request's own placed live
    money decides, as before."""
    held = _recorded_store(_line(), recorded=None)
    with pytest.raises(DecisionRefusedError, match="reverse it in CampMinder first"):
        await _service(held).undo_posted(YEAR, UNDO, ACTOR)
    out = await _service(_recorded_store(_line(reversed_=True), recorded=None)).undo_posted(YEAR, UNDO, ACTOR)
    assert out.written == 1
