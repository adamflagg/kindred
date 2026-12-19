"""Owner 12-09 (Decide walk, 1A): a Round 3 decision waits until Round 2 is offered. Round 2 is offered once its Stage
reads Posted: ticked Posted in Kindred (whether or not CampMinder holds the money yet), or a C1 round CampMinder
already covers in full (it reads Posted before tonight's tick). "Needs an offer" (worked out, not offered), On hold
and Not decided refuse keying, previewing and approving a Round 3 amount. Fictional only: Emma Johnson (EMMA)."""

from __future__ import annotations

from datetime import timedelta
from decimal import Decimal
from types import SimpleNamespace
from typing import Any

import pytest

from api.schemas.financial_aid_decisions import PreviewIn, Round3AmountIn, Round3ApprovalIn
from api.services.financial_aid_decisions_service import (
    DecisionRefusedError,
    FinancialAidDecisionsService,
    _round2_open_refusal,
)
from bunking.financial_aid.decisions import RoundState
from tests.unit.api.services.decisions_fakes import ACTOR, T0, FakeDecisionsStore, seed_line, seed_request
from tests.unit.api.services.financial_aid_fakes import YEAR
from tests.unit.api.services.test_financial_aid_decisions_service import (
    EMMA,
    _event,
    _posted,
    _round3_ready,
    _service,
)

NOT_OFFERED = "Round 2 hasn't been offered yet"
FINANCE = "finance@example.com"


async def _round2(service: FinancialAidDecisionsService) -> tuple[str, bool | None, float | None]:
    """Emma's Round 2 on the live grid: (status, cm_pending, decided)."""
    row = next(r for r in (await service.grid(YEAR)).rows if r.request_id == EMMA)
    r2 = next(r for r in row.rounds if r.round == 2)
    return r2.status, r2.cm_pending, r2.decided


async def _decided_r2(store: FakeDecisionsStore) -> str:
    status, _, decided = await _round2(_service(store))
    assert status == "needs_offer"
    assert decided is not None
    return str(decided)


async def _assert_round3_open(service: FinancialAidDecisionsService) -> None:
    """Keying and previewing a Round 3 amount go through."""
    await service.preview(EMMA, PreviewIn(round=3, amount=Decimal(350)), can_approve=True)
    out = await service.key_round3_amount(EMMA, Round3AmountIn(amount=Decimal(350)), ACTOR, can_approve=True)
    assert out.written == 1


@pytest.mark.asyncio
async def test_a_round_3_amount_is_refused_while_round_2_needs_an_offer() -> None:
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    _round3_ready(store, offered=False)
    service = _service(store)
    assert (await _round2(service))[:2] == ("needs_offer", False)  # the premise: worked out, not offered
    ops = len(store.operations)
    with pytest.raises(DecisionRefusedError, match=NOT_OFFERED):
        await service.key_round3_amount(EMMA, Round3AmountIn(amount=Decimal(350)), ACTOR, can_approve=True)
    with pytest.raises(DecisionRefusedError, match=NOT_OFFERED):
        await service.preview(EMMA, PreviewIn(round=3, amount=Decimal(350)), can_approve=True)
    assert len(store.operations) == ops


@pytest.mark.asyncio
async def test_finance_cannot_approve_a_round_3_amount_while_round_2_needs_an_offer() -> None:
    """Approving decides Round 3, so it waits for the offer too; refusing decides nothing and goes through."""
    store = FakeDecisionsStore()
    seed_request(store, EMMA, session=1000102)  # a session that costs more than the award
    _round3_ready(store, offered=False)
    _event(store, EMMA, 3, "award", amount=Decimal(500), needs_approval=True)  # keyed before the guard existed
    service = _service(store)
    assert (await _round2(service))[0] == "needs_offer"  # the premise
    with pytest.raises(DecisionRefusedError, match=NOT_OFFERED):
        await service.decide_round3(
            EMMA, Round3ApprovalIn(approve=True, amount=Decimal(500), note="Finance, Jun 2"), FINANCE
        )
    refused = await service.decide_round3(
        EMMA, Round3ApprovalIn(approve=False, amount=Decimal(500), note="No"), FINANCE
    )
    assert refused.written == 1


@pytest.mark.asyncio
async def test_round_2_ticked_posted_but_not_yet_in_campminder_lets_round_3_through() -> None:
    """Offered is enough: Round 2 need not be in CampMinder yet (V1, a hand tick awaiting tonight's sync)."""
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    _round3_ready(store, offered=False)
    _posted(store, EMMA, 2, await _decided_r2(store))
    service = _service(store)
    assert (await _round2(service))[:2] == ("posted", True)  # the premise: ticked, CampMinder hasn't caught up
    await _assert_round3_open(service)


@pytest.mark.asyncio
async def test_a_c1_round_2_campminder_covers_in_full_lets_round_3_through() -> None:
    """A C1 Round 2 (CampMinder covers it in full, tonight's tick posts it) reads Posted, so it is offered."""
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    _round3_ready(store, offered=False)
    r2 = await _decided_r2(store)
    seed_line(store, 9001, str(Decimal(1500) + Decimal(r2)))
    service = _service(store)
    assert (await _round2(service))[:2] == ("needs_offer", True)  # the premise: C1, it reads Posted
    await _assert_round3_open(service)


@pytest.mark.asyncio
async def test_round_2_money_campminder_holds_but_not_reconciled_points_to_not_reconciled_not_an_offer() -> None:
    """Review 12-09: CampMinder holds some of Round 2's money but the walk can't tick it (here a short posting), so it
    sits under Not reconciled. Telling staff to offer Round 2 would invite posting the family twice: the refusal
    points to Not reconciled instead."""
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    _round3_ready(store, offered=False)
    seed_line(store, 9001, str(Decimal(1500) + Decimal(await _decided_r2(store)) - Decimal(100)))
    service = _service(store)
    assert (await _round2(service))[:2] == ("needs_offer", False)  # the premise: not C1
    for call in (
        service.key_round3_amount(EMMA, Round3AmountIn(amount=Decimal(350)), ACTOR, can_approve=True),
        service.preview(EMMA, PreviewIn(round=3, amount=Decimal(350)), can_approve=True),
    ):
        with pytest.raises(DecisionRefusedError, match="Not reconciled") as refused:
            await call
        assert "offer" not in str(refused.value).lower()


@pytest.mark.asyncio
async def test_round_2_posted_in_kindred_and_campminder_lets_round_3_through() -> None:
    store = FakeDecisionsStore()
    seed_request(store, EMMA, session=1000102)  # a session that costs more than the award
    _round3_ready(store, offered=False)
    r2 = await _decided_r2(store)
    _posted(store, EMMA, 2, r2)
    seed_line(store, 9001, str(Decimal(1500) + Decimal(r2)))
    store.synced_at = T0 + timedelta(days=1)  # the sync has seen the posted money
    service = _service(store)
    assert (await _round2(service))[:2] == ("posted", False)  # the premise: posted, the sync has seen it
    _event(store, EMMA, 3, "award", amount=Decimal(500), needs_approval=True)
    approved = await service.decide_round3(
        EMMA, Round3ApprovalIn(approve=True, amount=Decimal(500), note="Finance, Jun 2"), FINANCE
    )
    assert approved.written == 1
    await _assert_round3_open(service)


def _priced(status: str) -> Any:
    return SimpleNamespace(view=lambda n: SimpleNamespace(status=status) if n == 2 else None)


_APPEAL = {2: RoundState(round=2, ask=Decimal(400))}


@pytest.mark.parametrize(
    ("status", "pending", "words"),
    [
        ("held", False, "Round 2 is on hold"),
        ("not_decided", False, "Round 2 isn't decided yet"),
        ("needs_offer", False, NOT_OFFERED),
        ("needs_offer", True, None),  # C1: reads Posted
        ("posted", False, None),
    ],
)
def test_the_guard_names_why_round_2_is_not_offered(status: str, pending: bool, words: str | None) -> None:
    refusal = _round2_open_refusal(_APPEAL, _priced(status), pending=pending)
    if words is None:
        assert refusal is None
    else:
        assert refusal is not None
        assert refusal.startswith(words)


def test_with_no_appeal_the_seasons_rules_decide_not_the_guard() -> None:
    assert _round2_open_refusal({}, _priced("needs_offer")) is None
    assert _round2_open_refusal(_APPEAL, None) is None
