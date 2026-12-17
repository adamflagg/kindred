"""Staff mark a 2027+ summer request with a full-cost award type from the season's rules, take the mark off, preview
the price it would give, and a typed request is held while no outside grant sits on the camper (CS-5).

Fictional only: the fictional rules hold `full_cost_program` (Round 1, full_cost kind, extra amount 50),
`appeal_top_up` (Round 2, top_up kind) and `discretionary` (Round 3). Figures as decisions_fakes: Session 2 costs 2,000
and a tier-2 family's Round 1 is 1,500."""

from __future__ import annotations

from dataclasses import replace
from datetime import date
from decimal import Decimal
from typing import Any

import pytest

import api.schemas.financial_aid_decisions as schemas
from api.schemas.financial_aid_decisions import AwardTypeIn, AwardTypePreviewIn, HoldReleaseIn
from api.services.financial_aid_decisions_service import DecisionRefusedError, FinancialAidDecisionsService
from api.services.financial_aid_grants_register import RegisterRow
from bunking.financial_aid.decisions import DecisionEvent, fold_rounds
from tests.unit.api.services.decisions_fakes import (
    ACTOR,
    EMMA,
    T0,
    FakeDecisionsStore,
    FakeRules,
    approved,
    grant_row,
    seed_request,
)

TYPE = "full_cost_program"
HOLD = "full_cost_share_missing"


@pytest.fixture(autouse=True)
def _today_is_after_the_fictional_dates(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(schemas, "today", lambda: date(2027, 12, 31))


def _store() -> FakeDecisionsStore:
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    return store


def _service(store: FakeDecisionsStore, register: list[RegisterRow] | None = None) -> FinancialAidDecisionsService:
    async def rows(year: int) -> list[RegisterRow]:
        return register or []

    return FinancialAidDecisionsService(store, FakeRules(approved()), rows, clock=lambda: T0)


def _event(store: FakeDecisionsStore, kind: Any, n: int = 1, **fields: Any) -> None:
    store.events.append(
        DecisionEvent(id=f"ev{len(store.events):013d}", request_id=EMMA, round=n, kind=kind, created=T0, **fields)
    )


def _typed(store: FakeDecisionsStore) -> None:
    _event(store, "award", amount=Decimal(0), decision_type=TYPE)


def _posted(store: FakeDecisionsStore, amount: str = "1500") -> None:
    _event(
        store,
        "post",
        amount=Decimal(amount),
        effective_on=date(2027, 3, 9),
        lock_source="tick",
        rules_version=1,
        snapshot={"pool": "camp_pool", "counts_toward_budget": True},
    )


def _mark(key: str | None = TYPE, note: str = "On the partner's list") -> AwardTypeIn:
    return AwardTypeIn(type_key=key, note=note)


def _state(store: FakeDecisionsStore) -> Any:
    return fold_rounds(store.events)[EMMA][1]


# --- the write ----------------------------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_staff_mark_a_request_with_a_full_cost_type_as_a_round_1_award_event() -> None:
    store = _store()
    out = await _service(store).set_award_type(EMMA, _mark(), ACTOR)
    assert (out.written, out.unchanged) == (1, 0)
    event = store.events[-1]
    assert (event.kind, event.round, event.decision_type, event.actor, event.note) == (
        "award",
        1,
        TYPE,
        ACTOR,
        "On the partner's list",
    )
    assert _state(store).discretionary_type == TYPE


@pytest.mark.asyncio
async def test_marking_the_type_already_marked_writes_nothing() -> None:
    store = _store()
    service = _service(store)
    await service.set_award_type(EMMA, _mark(), ACTOR)
    out = await service.set_award_type(EMMA, _mark(), ACTOR)
    assert (out.written, out.unchanged) == (0, 1)
    assert len(store.events) == 1


@pytest.mark.asyncio
async def test_taking_the_mark_off_writes_an_unmark_event_and_the_fold_clears_the_type() -> None:
    store = _store()
    service = _service(store)
    await service.set_award_type(EMMA, _mark(), ACTOR)
    out = await service.set_award_type(EMMA, _mark(None, "Marked the wrong camper"), ACTOR)
    assert (out.written, out.unchanged) == (1, 0)
    event = store.events[-1]
    assert (event.kind, event.round, event.note) == ("unmark", 1, "Marked the wrong camper")
    assert _state(store).discretionary_type == ""


@pytest.mark.asyncio
async def test_taking_off_a_mark_that_is_not_there_writes_nothing() -> None:
    store = _store()
    out = await _service(store).set_award_type(EMMA, _mark(None), ACTOR)
    assert (out.written, out.unchanged) == (0, 1)
    assert store.events == []


@pytest.mark.asyncio
async def test_a_type_the_rules_do_not_have_is_refused() -> None:
    with pytest.raises(DecisionRefusedError, match="not one of 2027's award types"):
        await _service(_store()).set_award_type(EMMA, _mark("no_such_type"), ACTOR)


@pytest.mark.asyncio
@pytest.mark.parametrize("key", ["appeal_top_up", "discretionary"])
async def test_a_type_that_is_not_a_round_1_full_cost_kind_is_refused(key: str) -> None:
    store = _store()
    with pytest.raises(DecisionRefusedError, match="not one of 2027's award types"):
        await _service(store).set_award_type(EMMA, _mark(key), ACTOR)
    assert store.events == []


@pytest.mark.asyncio
async def test_a_request_of_a_season_before_2027_is_refused() -> None:
    store = _store()
    store.requests[EMMA] = replace(store.requests[EMMA], year=2026)
    with pytest.raises(DecisionRefusedError, match="2027"):
        await _service(store).set_award_type(EMMA, _mark(), ACTOR)
    assert store.events == []


@pytest.mark.asyncio
async def test_a_family_camp_request_is_refused() -> None:
    store = FakeDecisionsStore()
    seed_request(store, EMMA, session=1000201)
    with pytest.raises(DecisionRefusedError, match="summer"):
        await _service(store).set_award_type(EMMA, _mark(), ACTOR)
    assert store.events == []


@pytest.mark.asyncio
async def test_a_posted_round_1_refuses_a_mark_and_an_unmark_and_stays_as_it_was() -> None:
    store = _store()
    _posted(store)
    service = _service(store)
    with pytest.raises(DecisionRefusedError, match="Round 1 is posted"):
        await service.set_award_type(EMMA, _mark(), ACTOR)
    _typed(store)
    with pytest.raises(DecisionRefusedError, match="Round 1 is posted"):
        await service.set_award_type(EMMA, _mark(None, "Take it off"), ACTOR)
    assert [e.kind for e in store.events] == ["post", "award"]


@pytest.mark.asyncio
async def test_another_type_already_on_a_later_round_is_refused() -> None:
    store = _store()
    _event(store, "award", 3, amount=Decimal(100), decision_type="discretionary")
    with pytest.raises(DecisionRefusedError, match="another award type"):
        await _service(store).set_award_type(EMMA, _mark(), ACTOR)


@pytest.mark.asyncio
async def test_a_note_is_required() -> None:
    with pytest.raises(ValueError):
        AwardTypeIn(type_key=TYPE, note="  ")


# --- the preview --------------------------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_the_preview_prices_round_1_as_if_the_type_were_set_and_writes_nothing() -> None:
    store = _store()
    out = await _service(store, [grant_row(EMMA, "1500")]).preview_award_type(EMMA, AwardTypePreviewIn(type_key=TYPE))
    # full cost 2,000, less the 1,500 grant, plus the type's 50 extra
    assert out.round1_after == 550.0
    assert out.round1_before is not None
    assert out.round1_before != out.round1_after
    assert (out.label, out.extra_amount, out.cost, out.outside_grants) == ("Full-cost program", 50.0, 2000.0, 1500.0)
    assert (store.events, store.operations, store.log) == ([], [], [])


@pytest.mark.asyncio
async def test_the_preview_of_normal_tables_prices_without_the_type() -> None:
    store = _store()
    _typed(store)
    out = await _service(store, [grant_row(EMMA, "1500")]).preview_award_type(EMMA, AwardTypePreviewIn(type_key=None))
    assert out.round1_before == 550.0
    assert out.round1_after != 550.0
    assert out.label is None


@pytest.mark.asyncio
async def test_the_preview_is_refused_as_the_write_is() -> None:
    store = _store()
    _posted(store)
    with pytest.raises(DecisionRefusedError, match="Round 1 is posted"):
        await _service(store).preview_award_type(EMMA, AwardTypePreviewIn(type_key=TYPE))
    with pytest.raises(DecisionRefusedError, match="not one of 2027's award types"):
        await _service(_store()).preview_award_type(EMMA, AwardTypePreviewIn(type_key="appeal_top_up"))


# --- the hold -----------------------------------------------------------------------------------------------------


async def _hold_codes(store: FakeDecisionsStore, register: list[RegisterRow] | None = None) -> list[str]:
    season = await _service(store, register).season(2027)
    return [issue.code for issue in season.priced[EMMA].holds]


@pytest.mark.asyncio
async def test_a_typed_request_with_no_outside_grant_is_held() -> None:
    store = _store()
    _typed(store)
    assert HOLD in await _hold_codes(store)
    row = (await _service(store).season(2027)).priced[EMMA].holds[0]
    assert "Full-cost program" in row.message  # the type's label, from the rules' data


@pytest.mark.asyncio
async def test_a_typed_request_with_a_grant_on_the_camper_is_not_held() -> None:
    store = _store()
    _typed(store)
    assert HOLD not in await _hold_codes(store, [grant_row(EMMA, "1500")])


@pytest.mark.asyncio
async def test_an_untyped_request_never_raises_the_hold() -> None:
    assert HOLD not in await _hold_codes(_store())


@pytest.mark.asyncio
async def test_a_release_with_a_note_lifts_the_hold() -> None:
    store = _store()
    _typed(store)
    service = _service(store)
    await service.set_hold_release(
        EMMA, HoldReleaseIn(code=HOLD, released=True, note="The grant comes in March"), ACTOR
    )
    assert HOLD not in [i.code for i in (await service.season(2027)).priced[EMMA].holds]


@pytest.mark.asyncio
async def test_the_preview_shows_the_price_even_while_the_new_type_would_hold_the_offer() -> None:
    """No grant is on the camper yet, so the typed request would be held; the preview still says what Round 1 becomes."""
    out = await _service(_store()).preview_award_type(EMMA, AwardTypePreviewIn(type_key=TYPE))
    assert (out.round1_before, out.round1_after) == (1500.0, 2050.0)


# --- the row (the card's chip, receipt and breakdown; the Requests row's chip) ------------------------------------------


async def _row(store: FakeDecisionsStore, register: list[RegisterRow] | None = None) -> Any:
    return (await _service(store, register).grid(2027)).rows[0]


@pytest.mark.asyncio
async def test_a_marked_request_row_carries_the_type_its_receipt_and_its_breakdown() -> None:
    store = _store()
    await _service(store).set_award_type(EMMA, _mark(), ACTOR)
    typed = (await _row(store, [grant_row(EMMA, "1500")])).award_type
    assert (typed.key, typed.label, typed.kind, typed.extra_amount) == (TYPE, "Full-cost program", "full_cost", 50.0)
    assert (typed.marked_by, typed.note) == (ACTOR, "On the partner's list")
    assert typed.marked_at is not None
    # cost 2,000 less the 1,500 grant, plus the 50 extra: Round 1 is 550 and the family pays nothing
    assert (typed.outside_grants, typed.extra_in_award, typed.family_pays) == (1500.0, 50.0, 0.0)


@pytest.mark.asyncio
async def test_an_unmarked_or_never_marked_request_row_carries_no_type() -> None:
    store = _store()
    assert (await _row(store)).award_type is None
    await _service(store).set_award_type(EMMA, _mark(), ACTOR)
    await _service(store).set_award_type(EMMA, _mark(None, "Wrong camper"), ACTOR)
    assert (await _row(store)).award_type is None


@pytest.mark.asyncio
async def test_a_type_that_is_not_full_cost_is_not_a_marked_award_type_on_the_row() -> None:
    store = _store()
    _event(store, "award", 3, amount=Decimal(100), decision_type="discretionary")
    assert (await _row(store)).award_type is None
