"""Staff record the camp's match on a request, and tick a late one Posted by hand (spec A v2, Task 5).

Fictional only: the match fund is "Riverbend Match", a camp-side fund that is not by request, read from the fund terms.
Figures: Session 2 costs 2,000 and a tier-2 family's Round 1 is 1,500 (decisions_fakes)."""

from __future__ import annotations

from datetime import date
from decimal import Decimal
from typing import Any

import pytest

import api.schemas.financial_aid_decisions as schemas
from api.schemas.financial_aid_decisions import MatchIn, PostedIn, PostedRow, UnpostIn
from api.services.financial_aid_decisions_service import (
    DecisionChangedError,
    DecisionRefusedError,
    FinancialAidDecisionsService,
)
from bunking.financial_aid.decisions import DecisionEvent, fold_rounds
from bunking.financial_aid.payer import Fund, FundTerms, PayerIndex
from tests.unit.api.services.decisions_fakes import (
    ACTOR,
    EMMA,
    T0,
    FakeDecisionsStore,
    FakeRules,
    approved,
    seed_request,
)

MATCH_FUND = "riverbend_match"
OUTSIDE_FUND = "community_fund_a"
OWN_AID = "own_aid"


def _terms(key: str, side: str, *, by_request: bool = False) -> FundTerms:
    return FundTerms(key, 2017, side, by_request, frozenset(), False, False, "", "2026-12-07 00:00:00.000Z")  # type: ignore[arg-type]


def _index() -> PayerIndex:
    funds = {
        MATCH_FUND: Fund(MATCH_FUND, "Riverbend Match", False, ""),
        OUTSIDE_FUND: Fund(OUTSIDE_FUND, "Community Fund A", False, ""),
        OWN_AID: Fund(OWN_AID, "Camp's own aid", False, ""),
    }
    terms = {
        (MATCH_FUND, 2017): _terms(MATCH_FUND, "camp"),
        (OUTSIDE_FUND, 2017): _terms(OUTSIDE_FUND, "outside"),
        (OWN_AID, 2017): _terms(OWN_AID, "camp", by_request=True),
    }
    return PayerIndex({}, funds, terms)


@pytest.fixture(autouse=True)
def _today_is_after_the_fictional_dates(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(schemas, "today", lambda: date(2027, 12, 31))


def _store() -> FakeDecisionsStore:
    store = FakeDecisionsStore()
    store.payer_index = _index()
    seed_request(store, EMMA)
    return store


def _service(store: FakeDecisionsStore) -> FinancialAidDecisionsService:
    async def rows(year: int) -> list[Any]:
        return []

    return FinancialAidDecisionsService(store, FakeRules(approved()), rows, clock=lambda: T0)


def _event(store: FakeDecisionsStore, kind: Any, **fields: Any) -> None:
    store.events.append(
        DecisionEvent(id=f"ev{len(store.events):013d}", request_id=EMMA, round=1, kind=kind, created=T0, **fields)
    )


def _match(store: FakeDecisionsStore, amount: str = "500") -> None:
    _event(store, "match", amount=Decimal(amount), snapshot={"fund": MATCH_FUND, "source": "staff"})


def _posted(store: FakeDecisionsStore, amount: str, snapshot: dict[str, Any] | None = None) -> None:
    _event(
        store,
        "post",
        amount=Decimal(amount),
        effective_on=date(2027, 3, 9),
        lock_source="tick",
        rules_version=1,
        snapshot={"pool": "camp_pool", "counts_toward_budget": True, **(snapshot or {})},
    )


def _body(amount: str = "500", fund: str = MATCH_FUND) -> MatchIn:
    return MatchIn(fund_key=fund, amount=Decimal(amount), note="The camp's match was approved")


def _state(store: FakeDecisionsStore) -> Any:
    return fold_rounds(store.events)[EMMA][1]


def _late_tick(amount: str = "500") -> PostedIn:
    return PostedIn(
        rows=[PostedRow(request_id=EMMA, round=1, amount=Decimal(amount), match=True)], posted_on=date(2027, 3, 9)
    )


async def _late_match_posted(store: FakeDecisionsStore) -> FinancialAidDecisionsService:
    """Round 1 posted at 1,000 with no match in its lock, a match of 500 recorded afterwards and ticked Posted."""
    service = _service(store)
    _posted(store, "1000")
    _match(store)
    await service.tick_posted(2027, _late_tick(), ACTOR)
    return service


@pytest.mark.asyncio
async def test_staff_record_a_match_on_round_1() -> None:
    store = _store()
    out = await _service(store).record_match(EMMA, _body(), ACTOR)
    assert (out.written, out.unchanged) == (1, 0)
    event = store.events[-1]
    assert (event.kind, event.round, event.amount, event.actor) == ("match", 1, Decimal(500), ACTOR)
    assert (event.snapshot or {}).get("fund") == MATCH_FUND
    assert _state(store).match == Decimal(500)
    view = (await _service(store).season(2027)).priced[EMMA].view(1)
    assert view is not None
    assert (view.match, view.match_fund) == (Decimal(500), MATCH_FUND)


@pytest.mark.asyncio
async def test_the_same_match_again_writes_nothing() -> None:
    store = _store()
    service = _service(store)
    await service.record_match(EMMA, _body(), ACTOR)
    out = await service.record_match(EMMA, _body(), ACTOR)
    assert (out.written, out.unchanged) == (0, 1)


@pytest.mark.asyncio
async def test_zero_removes_an_unlocked_match() -> None:
    store = _store()
    service = _service(store)
    regular_only = (await service.season(2027)).priced[EMMA].view(1)
    assert regular_only is not None
    await service.record_match(EMMA, _body(), ACTOR)
    out = await service.record_match(EMMA, _body("0"), ACTOR)
    assert out.written == 1
    after = (await _service(store).season(2027)).priced[EMMA].view(1)
    assert after is not None
    assert after.decided == regular_only.decided  # Round 1 is back to the regular-only figure
    assert _state(store).match is None
    view = (await _service(store).season(2027)).priced[EMMA].view(1)
    assert view is not None
    assert view.match == 0
    assert (await service.record_match(EMMA, _body("0"), ACTOR)).unchanged == 1  # nothing left to remove


@pytest.mark.asyncio
async def test_a_match_lock_refuses_a_change() -> None:
    store = _store()
    _match(store)
    _posted(store, "1500", {"match": "500", "fund": MATCH_FUND})
    with pytest.raises(DecisionRefusedError, match="Undo Round 1's Posted first"):
        await _service(store).record_match(EMMA, _body("600"), ACTOR)
    with pytest.raises(DecisionRefusedError, match="Undo Round 1's Posted first"):
        await _service(store).record_match(EMMA, _body("0"), ACTOR)


@pytest.mark.asyncio
async def test_a_posted_late_match_refuses_a_change() -> None:
    store = _store()
    service = await _late_match_posted(store)
    with pytest.raises(DecisionRefusedError, match="Undo the match's Posted first"):
        await service.record_match(EMMA, _body("600"), ACTOR)


@pytest.mark.asyncio
async def test_a_late_match_not_yet_ticked_can_still_change() -> None:
    store = _store()
    _posted(store, "1000")
    _match(store)
    await _service(store).record_match(EMMA, _body("600"), ACTOR)
    assert _state(store).match == Decimal(600)


@pytest.mark.asyncio
@pytest.mark.parametrize("fund", [OUTSIDE_FUND, OWN_AID, "no_such_fund"])
async def test_only_a_match_fund_can_be_recorded(fund: str) -> None:
    store = _store()
    with pytest.raises(DecisionRefusedError, match="not a match fund"):
        await _service(store).record_match(EMMA, _body(fund=fund), ACTOR)
    assert store.events == []


@pytest.mark.asyncio
async def test_a_request_that_is_not_live_refuses() -> None:
    store = _store()
    store.requests[EMMA] = store.requests[EMMA].__class__(**{**store.requests[EMMA].__dict__, "status": "withdrawn"})
    with pytest.raises(DecisionRefusedError):
        await _service(store).record_match(EMMA, _body(), ACTOR)


@pytest.mark.asyncio
async def test_a_match_only_request_refuses() -> None:
    from api.services.financial_aid_intake_types import ADDITION_SOURCE_MATCH, addition_option_key

    store = _store()
    store.requests[EMMA] = store.requests[EMMA].__class__(
        **{**store.requests[EMMA].__dict__, "program_option_key": addition_option_key(ADDITION_SOURCE_MATCH, 1000101)}
    )
    with pytest.raises(DecisionRefusedError, match="comes from CampMinder"):
        await _service(store).record_match(EMMA, _body(), ACTOR)


@pytest.mark.asyncio
async def test_a_late_match_ticks_posted_by_hand() -> None:
    store = _store()
    service = _service(store)
    _posted(store, "1000")
    _match(store)
    before = (await service.season(2027)).priced[EMMA].view(1)
    assert before is not None
    assert before.late_match_due == Decimal(500)
    out = await service.tick_posted(2027, _late_tick(), ACTOR)
    assert (out.written, out.total_locked) == (1, 500.0)
    event = store.events[-1]
    assert (event.kind, event.round, event.amount, event.lock_source) == ("match_post", 1, Decimal(500), "tick")
    assert event.effective_on == date(2027, 3, 9)
    state = _state(store)
    assert (state.late_match_posted, state.locked_amount) == (True, Decimal(1500))
    after = (await service.season(2027)).priced[EMMA].view(1)
    assert after is not None
    assert after.late_match_due == 0
    assert (await service.tick_posted(2027, _late_tick(), ACTOR)).unchanged == 1  # ticked again: nothing new


@pytest.mark.asyncio
async def test_the_match_tick_refuses_a_stale_amount() -> None:
    store = _store()
    _posted(store, "1000")
    _match(store)
    with pytest.raises(DecisionChangedError) as raised:
        await _service(store).tick_posted(2027, _late_tick("400"), ACTOR)
    assert [(r.confirmed, r.decided_now) for r in raised.value.rows] == [(400.0, 500.0)]
    assert [e.kind for e in store.events] == ["post", "match"]


@pytest.mark.asyncio
async def test_a_match_tick_with_no_late_match_due_refuses() -> None:
    store = _store()
    _posted(store, "1000")  # no match recorded
    with pytest.raises(DecisionRefusedError, match="no late match"):
        await _service(store).tick_posted(2027, _late_tick(), ACTOR)


@pytest.mark.asyncio
async def test_a_match_tick_is_round_1_only() -> None:
    row = PostedRow(request_id=EMMA, round=2, amount=Decimal(500), match=True)
    store = _store()
    _posted(store, "1000")
    _match(store)
    with pytest.raises(DecisionRefusedError, match="Round 1"):
        await _service(store).tick_posted(2027, PostedIn(rows=[row], posted_on=date(2027, 3, 9)), ACTOR)


@pytest.mark.asyncio
async def test_round_1_undo_waits_for_the_late_matchs_undo() -> None:
    store = _store()
    service = await _late_match_posted(store)
    with pytest.raises(DecisionRefusedError, match="Undo the match's Posted first"):
        await service.undo_posted(2027, UnpostIn(request_id=EMMA, round=1, reason="Entered in error"), ACTOR)
    out = await service.undo_posted(
        2027, UnpostIn(request_id=EMMA, round=1, reason="Match ticked early", match=True), ACTOR
    )
    assert out.written == 1
    assert [e.kind for e in store.events][-1] == "match_unpost"
    state = _state(store)
    assert (state.late_match_posted, state.locked_amount, state.posted) == (False, Decimal(1000), True)
    await service.undo_posted(2027, UnpostIn(request_id=EMMA, round=1, reason="Entered in error"), ACTOR)
    assert [e.kind for e in store.events][-1] == "unpost"


@pytest.mark.asyncio
async def test_undoing_a_match_that_is_not_posted_writes_nothing() -> None:
    store = _store()
    _posted(store, "1000")
    _match(store)
    out = await _service(store).undo_posted(2027, UnpostIn(request_id=EMMA, round=1, reason="x", match=True), ACTOR)
    assert (out.written, out.unchanged) == (0, 1)


@pytest.mark.asyncio
async def test_a_match_can_be_removed_after_its_fund_stops_being_a_match_fund() -> None:
    store = _store()
    service = _service(store)
    await service.record_match(EMMA, _body(), ACTOR)
    store.payer_index = PayerIndex({}, {}, {})  # the fund is gone from the season
    assert (await service.record_match(EMMA, _body("0"), ACTOR)).written == 1
    assert _state(store).match is None
    with pytest.raises(DecisionRefusedError):  # but a new match still needs a match fund
        await service.record_match(EMMA, _body(), ACTOR)


@pytest.mark.asyncio
async def test_the_refusal_never_shows_a_raw_fund_key() -> None:
    with pytest.raises(DecisionRefusedError) as raised:
        await _service(_store()).record_match(EMMA, _body(fund=OUTSIDE_FUND), ACTOR)
    assert OUTSIDE_FUND not in str(raised.value)
    assert "not a match fund" in str(raised.value)


@pytest.mark.asyncio
async def test_a_fund_name_is_never_the_raw_key() -> None:
    """With no name known, the grid reads no fund name rather than the key."""
    store = _store()
    _match(store)
    store.payer_index = PayerIndex({}, {}, {})
    service = _service(store)
    season = await service.season(2027)
    row = service.row_of(season, ({}, {}), EMMA)
    round_1 = row.rounds[0]
    assert round_1.match == 500.0
    assert round_1.match_fund_name in (None, "")


@pytest.mark.asyncio
async def test_round_1_names_the_recorded_match_even_when_its_money_is_not_inside_it() -> None:
    """A late match waiting for its offer is in no `match` (Round 1's money holds it not), but staff recorded it: the
    row says so, with the fund's name, so the match form opens on it. With nothing recorded it says nothing."""
    store = _store()
    service = _service(store)
    _posted(store, "1000")
    _match(store)
    season = await service.season(2027)
    round_1 = service.row_of(season, ({}, {}), EMMA).rounds[0]
    assert round_1.match is None
    assert (round_1.match_recorded, round_1.match_recorded_fund_name) == (500.0, "Riverbend Match")

    bare = _store()
    _posted(bare, "1000")
    bare_row = _service(bare).row_of(await _service(bare).season(2027), ({}, {}), EMMA)
    assert (bare_row.rounds[0].match_recorded, bare_row.rounds[0].match_recorded_fund_name) == (None, None)


@pytest.mark.asyncio
async def test_round_1_carries_the_recorded_match_fund_key_even_when_the_fund_is_gone() -> None:
    """The form finds the standing fund by its key, never its name: the key is exposed, and it survives the fund
    leaving the season (no name known). With nothing recorded it is None."""
    store = _store()
    _match(store)
    service = _service(store)
    assert service.row_of(await service.season(2027), ({}, {}), EMMA).rounds[0].match_fund_key == "riverbend_match"

    store.payer_index = PayerIndex({}, {}, {})  # the fund is gone from the season
    gone = service.row_of(await service.season(2027), ({}, {}), EMMA).rounds[0]
    assert (gone.match_fund_key, gone.match_fund_name) == ("riverbend_match", None)

    bare = _store()
    bare_service = _service(bare)
    assert bare_service.row_of(await bare_service.season(2027), ({}, {}), EMMA).rounds[0].match_fund_key is None
