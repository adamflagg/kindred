"""#3155: the Holds line's clock. A manual hold keeps the day staff placed it; a check hold the calculator raised is
dated by the day Kindred first saw it (the raised-holds record); the earliest of a household's holds wins; a check
hold with no record yet stays undated. Fictional only: Liam's family reports 500, so placeholder_income holds him."""

from __future__ import annotations

from datetime import UTC, date, datetime
from typing import Any

import pytest

from api.services.financial_aid_decisions_service import FinancialAidDecisionsService
from api.services.financial_aid_raised_holds import RaisedHold
from api.services.financial_aid_today import hold_dates
from bunking.financial_aid.decisions import MANUAL_HOLD, HoldEvent
from tests.unit.api.services.decisions_fakes import ACTOR, T0, FakeDecisionsStore, FakeRules, approved, seed_request
from tests.unit.api.services.financial_aid_fakes import YEAR

pytestmark = pytest.mark.asyncio

LIAM = "reqliam00000001"
RAISED = datetime(2027, 3, 1, 20, 0, tzinfo=UTC)  # camp time: March 1, noon


async def _season(*, manual_on: datetime | None = None) -> Any:
    store = FakeDecisionsStore()
    seed_request(store, LIAM, household=1000002, person=1000021, income=500.0)
    if manual_on is not None:
        store.hold_events.append(
            HoldEvent(
                id="hev000000000001",
                request_id=LIAM,
                kind="place",
                code=MANUAL_HOLD,
                created=manual_on,
                note="Waiting",
                actor=ACTOR,
            )
        )

    async def rows(year: int) -> list[Any]:
        return []

    season = await FinancialAidDecisionsService(store, FakeRules(approved()), rows, clock=lambda: T0).season(YEAR)
    return season


async def test_a_check_hold_is_dated_by_the_day_it_was_first_raised() -> None:
    season = await _season()
    assert hold_dates(season, [RaisedHold(LIAM, "placeholder_income", RAISED)]) == {LIAM: date(2027, 3, 1)}


async def test_a_check_hold_with_no_record_yet_is_undated() -> None:
    assert hold_dates(await _season(), []) == {}


async def test_a_record_for_a_code_that_no_longer_holds_does_not_date_the_request() -> None:
    assert hold_dates(await _season(), [RaisedHold(LIAM, "household_income_conflict", RAISED)]) == {}


async def test_the_earliest_of_a_manual_and_a_check_hold_is_the_clock() -> None:
    placed = datetime(2027, 2, 10, 20, 0, tzinfo=UTC)
    season = await _season(manual_on=placed)
    assert hold_dates(season, [RaisedHold(LIAM, "placeholder_income", RAISED)]) == {LIAM: date(2027, 2, 10)}
    later = datetime(2027, 3, 20, 20, 0, tzinfo=UTC)
    season = await _season(manual_on=later)
    assert hold_dates(season, [RaisedHold(LIAM, "placeholder_income", RAISED)]) == {LIAM: date(2027, 3, 1)}


async def test_a_manual_hold_alone_keeps_the_day_staff_placed_it() -> None:
    placed = datetime(2027, 2, 10, 20, 0, tzinfo=UTC)
    assert hold_dates(await _season(manual_on=placed), []) == {LIAM: date(2027, 2, 10)}
