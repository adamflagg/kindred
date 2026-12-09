"""Update amount (OD-19, owner 2026-12-08): a rule-made request whose family changed its registration ask is corrected to
the new amount AND Marked Reviewed in one commit. A correction is a review, so the stamp is written every time, even
over an earlier one. The addition is checked as Mark Reviewed checks it (it exists in the season, the rule made it, it
is live), and must be the corrected request's own. Fictional families only."""

from __future__ import annotations

from dataclasses import replace

import pytest

from api.schemas.financial_aid_intake import CorrectionCreate
from api.services.financial_aid_casework_service import (
    CaseworkNotFoundError,
    CaseworkValidationError,
    FinancialAidCaseworkService,
)
from tests.unit.api.services.financial_aid_fakes import YEAR, FakeAidStore
from tests.unit.api.services.test_financial_aid_registration_ask import ACTOR, EMMA, JOHNSON, TWR, build, rule_made
from tests.unit.api.services.test_financial_aid_registration_ask_od19 import _captured, _fired_store


async def _ready() -> tuple[FakeAidStore, str, str]:
    store = _fired_store()
    await build(store)
    _captured(store, 600.0, "2027-10-05T21:00:00.000+00:00", "2027-10-06 04:00:00.000Z")
    (request,) = [r for r in store.requests.values() if r.person_cm_id == EMMA and r.session_cm_id == TWR]
    (addition,) = rule_made(store)
    return store, request.id, addition.id


@pytest.mark.asyncio
async def test_the_correction_and_the_review_are_one_operation() -> None:
    store, request_id, addition_id = await _ready()
    before = len(store.operations)
    out = await FinancialAidCaseworkService(store).add_correction(
        YEAR, JOHNSON, "ask", "600", "Family changed it", ACTOR, request_id, review_addition_id=addition_id
    )
    assert out.new_value == "600.00"
    assert len(store.operations) == before + 1
    actions = [row["action"] for row in store.change_log[-2:]]
    assert sorted(actions) == ["correct", "review_added_request"]
    assert store.additions[addition_id].reviewed_by == ACTOR
    assert store.additions[addition_id].reviewed_at


@pytest.mark.asyncio
async def test_an_already_reviewed_addition_is_stamped_again() -> None:
    store, request_id, addition_id = await _ready()
    store.additions[addition_id] = replace(
        store.additions[addition_id], reviewed_at="2027-10-01 00:00:00.000Z", reviewed_by="earlier@example.com"
    )
    await FinancialAidCaseworkService(store).add_correction(
        YEAR, JOHNSON, "ask", "600", "", ACTOR, request_id, review_addition_id=addition_id
    )
    assert store.additions[addition_id].reviewed_by == ACTOR
    assert store.additions[addition_id].reviewed_at != "2027-10-01 00:00:00.000Z"
    (stamp,) = [row for row in store.change_log if row["action"] == "review_added_request"]
    assert stamp["before"]["reviewed_by"] == "earlier@example.com"


@pytest.mark.asyncio
async def test_a_correction_without_a_review_stamps_nothing() -> None:
    store, request_id, addition_id = await _ready()
    await FinancialAidCaseworkService(store).add_correction(YEAR, JOHNSON, "ask", "600", "", ACTOR, request_id)
    assert store.additions[addition_id].reviewed_at == ""
    assert not [row for row in store.change_log if row["action"] == "review_added_request"]


async def _refused(store: FakeAidStore, request_id: str, addition_id: str, field: str = "ask") -> None:
    before = len(store.operations)
    await FinancialAidCaseworkService(store).add_correction(
        YEAR, JOHNSON, field, "600", "", ACTOR, request_id, review_addition_id=addition_id
    )
    raise AssertionError(f"not refused; {len(store.operations) - before} operations")


@pytest.mark.asyncio
async def test_an_unknown_addition_is_refused_and_nothing_is_written() -> None:
    store, request_id, _ = await _ready()
    before = len(store.operations)
    with pytest.raises(CaseworkNotFoundError):
        await _refused(store, request_id, "nosuchaddition1")
    assert len(store.operations) == before


@pytest.mark.asyncio
async def test_another_seasons_addition_is_refused() -> None:
    store, request_id, addition_id = await _ready()
    store.additions[addition_id] = replace(store.additions[addition_id], year=YEAR - 1)
    before = len(store.operations)
    with pytest.raises(CaseworkNotFoundError):
        await _refused(store, request_id, addition_id)
    assert len(store.operations) == before


@pytest.mark.asyncio
async def test_a_staff_addition_is_refused() -> None:
    store, request_id, addition_id = await _ready()
    store.additions[addition_id] = replace(store.additions[addition_id], source="staff")
    with pytest.raises(CaseworkValidationError):
        await _refused(store, request_id, addition_id)


@pytest.mark.asyncio
async def test_a_removed_addition_is_refused() -> None:
    store, request_id, addition_id = await _ready()
    store.additions[addition_id] = replace(
        store.additions[addition_id], retired_at="2027-10-07 00:00:00.000Z", retired_by=ACTOR
    )
    before = len(store.operations)
    with pytest.raises(CaseworkValidationError):
        await _refused(store, request_id, addition_id)
    assert len(store.operations) == before


@pytest.mark.asyncio
async def test_an_addition_that_is_not_the_requests_own_is_refused() -> None:
    store, request_id, addition_id = await _ready()
    store.additions[addition_id] = replace(store.additions[addition_id], person_cm_id=EMMA + 1)
    before = len(store.operations)
    with pytest.raises(CaseworkValidationError):
        await _refused(store, request_id, addition_id)
    assert len(store.operations) == before


@pytest.mark.asyncio
async def test_a_review_rides_only_on_a_request_ask_correction() -> None:
    store, _, addition_id = await _ready()
    with pytest.raises(CaseworkValidationError):
        await _refused(store, "", addition_id, field="total_gross_income")


def test_the_body_carries_the_addition_to_review() -> None:
    assert CorrectionCreate(field="ask", new_value="600").review_addition_id == ""
    body = CorrectionCreate(field="ask", new_value="600", request_id="req000000000001", review_addition_id="a" * 15)
    assert body.review_addition_id == "a" * 15
    with pytest.raises(ValueError):
        CorrectionCreate(field="ask", new_value="600", review_addition_id="a" * 16)
