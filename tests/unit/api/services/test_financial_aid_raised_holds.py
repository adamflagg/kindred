"""#3155: a check hold the calculator raises is dated the first time Kindred sees it, so Today's Holds line can say
how long a household has waited. The record is append-only: re-pricing never moves the day, and nothing is deleted.
Figures (decisions_fakes): Liam's family reports 500, so the placeholder_income check holds his request; Emma's
family prices to an award. Fictional only."""

from __future__ import annotations

from datetime import UTC, date, datetime, timedelta
from types import SimpleNamespace
from typing import Any

import pytest

from api.constants.collections import AID_RAISED_HOLDS
from api.services.financial_aid_decisions_service import FinancialAidDecisionsService
from api.services.financial_aid_raised_holds import RAISED_HOLDS_ACTOR, RaisedHold, raised_hold_record
from bunking.financial_aid.decisions import MANUAL_HOLD, HoldEvent
from tests.unit.api.services.decisions_fakes import ACTOR, T0, FakeDecisionsStore, FakeRules, approved, seed_request
from tests.unit.api.services.financial_aid_fakes import YEAR, intake_rules
from tests.unit.api.services.reports_fakes import posted

pytestmark = pytest.mark.asyncio

EMMA, LIAM = "reqemma00000001", "reqliam00000001"


def _service(store: FakeDecisionsStore, now: datetime = T0) -> FinancialAidDecisionsService:
    async def rows(year: int) -> list[Any]:
        return []

    return FinancialAidDecisionsService(store, FakeRules(approved()), rows, clock=lambda: now)


def _season() -> FakeDecisionsStore:
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    seed_request(store, LIAM, household=1000002, person=1000021, income=500.0)  # a placeholder income holds
    return store


async def test_a_check_hold_is_recorded_the_first_time_it_is_seen() -> None:
    store = _season()
    assert await _service(store).record_raised_holds(YEAR) == 1
    assert [(r.request_id, r.code) for r in store.raised_holds] == [(LIAM, "placeholder_income")]
    assert [row["actor"] for row in store.log] == [RAISED_HOLDS_ACTOR]
    assert [row["entity"] for row in store.log] == [AID_RAISED_HOLDS]


async def test_a_rerun_writes_nothing() -> None:
    store = _season()
    await _service(store).record_raised_holds(YEAR)
    operations = len(store.operations)
    assert await _service(store).record_raised_holds(YEAR) == 0
    assert len(store.operations) == operations


async def test_the_first_day_survives_a_later_run_at_another_time() -> None:
    """Re-pricing (a later run, the same hold) never restarts the clock: the stored row is the date."""
    store = _season()
    await _service(store, T0).record_raised_holds(YEAR)
    first = store.raised_holds[0].raised_at
    await _service(store, T0 + timedelta(days=9)).record_raised_holds(YEAR)
    assert [r.raised_at for r in store.raised_holds] == [first]


async def test_a_request_that_prices_without_a_hold_is_not_recorded() -> None:
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    assert await _service(store).record_raised_holds(YEAR) == 0
    assert store.raised_holds == []


async def test_a_released_check_hold_is_not_recorded() -> None:
    store = _season()
    store.hold_events.append(
        HoldEvent(
            id="hev000000000001",
            request_id=LIAM,
            kind="release",
            code="placeholder_income",
            created=T0,
            note="Called the family",
            actor=ACTOR,
        )
    )
    assert await _service(store).record_raised_holds(YEAR) == 0


async def test_a_manual_hold_is_never_recorded_here() -> None:
    """Staff's own hold has its own day (when it was placed); only the calculator's holds are dated by this record."""
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    store.hold_events.append(
        HoldEvent(
            id="hev000000000002",
            request_id=EMMA,
            kind="place",
            code=MANUAL_HOLD,
            created=T0,
            note="Waiting",
            actor=ACTOR,
        )
    )
    assert await _service(store).record_raised_holds(YEAR) == 0


async def test_the_record_is_read_back_with_the_day_it_was_made() -> None:
    row = SimpleNamespace(
        id="rh0000000000001",
        request="reqliam00000001",
        code="placeholder_income",
        created=datetime(2027, 3, 1, 3, 30, tzinfo=UTC).isoformat(),
    )
    assert raised_hold_record(row) == RaisedHold(LIAM, "placeholder_income", datetime(2027, 3, 1, 3, 30, tzinfo=UTC))
    assert RaisedHold(LIAM, "placeholder_income", datetime(2027, 3, 1, 3, 30, tzinfo=UTC)).day == date(2027, 2, 28)


async def test_the_same_check_on_a_later_round_gets_a_fresh_row_after_a_round_posts() -> None:
    """Owner, 2026-12-17: Round 1 posts, then the same check fires on the appeal round. That is a new hold with its
    own first day, so the recorder appends a second row, keyed by the round that had posted when it was raised."""
    store = _season()
    await _service(store, T0).record_raised_holds(YEAR)
    store.events.append(posted("ev0000000000009", LIAM, 1, "900", 2, on=date(2027, 3, 20)))
    assert await _service(store, T0 + timedelta(days=30)).record_raised_holds(YEAR) == 1
    assert [(r.code, r.after_round) for r in store.raised_holds] == [
        ("placeholder_income", 0),
        ("placeholder_income", 1),
    ]
    assert await _service(store, T0 + timedelta(days=31)).record_raised_holds(YEAR) == 0


async def test_a_season_with_no_session_priced_dates_no_hold_until_the_prices_are_carried() -> None:
    """PR B's deploy window (#3048): until the carry writes camp_sessions prices, every request prices with no
    tuition, so the missing-cost check fires on all of them. The record is never moved or deleted, so dating those
    holds would leave a false first day for good. It waits for the prices, as the ledger tick does."""
    rules = intake_rules()
    unpriced = rules.model_copy(update={"cost": rules.cost.model_copy(update={"tuition": {}, "family_rates": []})})

    async def rows(year: int) -> list[Any]:
        return []

    store = _season()
    service = FinancialAidDecisionsService(store, FakeRules(approved(unpriced)), rows, clock=lambda: T0)
    assert await service.record_raised_holds(YEAR) == 0
    assert store.raised_holds == []
    assert store.operations == []
