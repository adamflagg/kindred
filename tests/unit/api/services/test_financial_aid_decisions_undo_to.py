"""UB-3020-0 / OD-27 (owner bulk ruling 2026-12-06): a posted round carries `undo_to`, the amount Undo Posted would
return it to, so the undo form can say "Undoing returns Round N to today's $X". It is what the round prices to once
its tick is gone, on today's rules; the locked amount is not it. Fictional only."""

from __future__ import annotations

from datetime import date
from decimal import Decimal

import pytest

import api.schemas.financial_aid_decisions as schemas
from api.schemas.financial_aid_decisions import GridRowOut
from bunking.financial_aid.decisions import DecisionEvent
from tests.unit.api.services.decisions_fakes import T0, FakeDecisionsStore, seed_request
from tests.unit.api.services.financial_aid_fakes import YEAR
from tests.unit.api.services.test_financial_aid_decisions_service import EMMA, LIAM, _event, _posted, _service


@pytest.fixture(autouse=True)
def _today_is_after_the_fictional_dates(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(schemas, "today", lambda: date(2027, 12, 31))


async def _row(store: FakeDecisionsStore, request_id: str, *, with_undo_to: bool = True) -> GridRowOut:
    service = _service(store)
    season = await service.season(YEAR)
    return service.row_of(season, ({}, {}), request_id, with_undo_to=with_undo_to)


@pytest.mark.asyncio
async def test_a_posted_round_names_what_undoing_it_returns_it_to() -> None:
    """Round 1 posted at $1,300 while today's rules work it out to $1,500 (an unposted twin shows that figure)."""
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    seed_request(store, LIAM, household=1000002, person=1000021)
    _posted(store, EMMA, 1, "1300")
    (posted,) = (await _row(store, EMMA)).rounds
    (unposted,) = (await _row(store, LIAM)).rounds
    assert unposted.decided == 1500.0
    assert (posted.posted, posted.undo_to) == (1300.0, 1500.0)


@pytest.mark.asyncio
async def test_an_unposted_round_has_no_undo_to() -> None:
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    row = await _row(store, EMMA)
    assert [r.undo_to for r in row.rounds] == [None]


@pytest.mark.asyncio
async def test_a_round_with_a_later_round_posted_has_no_undo_to_because_its_undo_is_refused() -> None:
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    _posted(store, EMMA, 1, "1500")
    _event(store, EMMA, 2, "ask", amount=Decimal(400))
    _posted(store, EMMA, 2, "300")
    row = await _row(store, EMMA)
    by_round = {r.round: r.undo_to for r in row.rounds}
    assert by_round[1] is None
    assert by_round[2] is not None


@pytest.mark.asyncio
async def test_an_accepted_posted_round_has_no_undo_to_because_its_undo_is_refused() -> None:
    """`undo_posted` refuses while Accepted is ticked ("Uncheck Accepted on Round 1 first"), so no figure is named."""
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    _posted(store, EMMA, 1, "1300")
    _event(store, EMMA, 1, "accept")
    assert [r.undo_to for r in (await _row(store, EMMA)).rounds] == [None]


@pytest.mark.asyncio
async def test_a_read_only_loaded_round_has_no_undo_to() -> None:
    """A round the 2026 load reproduced from the sheet can't be undone (`_reproduced_refusal`), so no hint."""
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    store.events.append(
        DecisionEvent(
            id="ev0000000000000",
            request_id=EMMA,
            round=1,
            kind="post",
            created=T0,
            amount=Decimal(1300),
            effective_on=date(2027, 3, 9),
            lock_source="reproduced",
            rules_version=1,
            snapshot={"pool": "camp_pool", "counts_toward_budget": True},
        )
    )
    row = await _row(store, EMMA)
    assert [r.undo_to for r in row.rounds] == [None]


@pytest.mark.asyncio
async def test_the_grid_leaves_undo_to_out_because_it_re_prices_a_request_per_posted_round() -> None:
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    _posted(store, EMMA, 1, "1300")
    (row,) = (await _service(store).grid(YEAR)).rows
    assert [r.undo_to for r in row.rounds] == [None]
    assert [r.undo_to for r in (await _row(store, EMMA, with_undo_to=False)).rounds] == [None]
    assert [r.undo_to for r in (await _row(store, EMMA)).rounds] == [1500.0]


@pytest.mark.asyncio
async def test_a_round_1_with_its_late_match_posted_has_no_undo_to_because_its_undo_is_refused() -> None:
    """`undo_posted` refuses ("Undo the match's Posted first, then undo Round 1's Posted"), so no figure is named until
    the match's own tick is undone."""
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    _posted(store, EMMA, 1, "1300")
    _event(store, EMMA, 1, "match", amount=Decimal(200), snapshot={"fund": "camp_match"})
    _event(store, EMMA, 1, "match_post", amount=Decimal(200), lock_source="tick")
    assert [r.undo_to for r in (await _row(store, EMMA)).rounds] == [None]
    _event(store, EMMA, 1, "match_unpost")
    assert [r.undo_to for r in (await _row(store, EMMA)).rounds] != [None]
