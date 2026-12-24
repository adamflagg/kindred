"""Where a request came from, on the grid row: the Requests list draws the household card's own mark (design-language
§6, "Requests and the household card draw this one mark"). Fictional only."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, date, datetime

import pytest

from api.services.financial_aid_addition_view import addition_view, additions_by_request_key
from api.services.financial_aid_intake_types import AdditionRecord, addition_option_key
from tests.unit.api.services.decisions_fakes import FakeDecisionsStore, log_seeded, seed_request
from tests.unit.api.services.financial_aid_fakes import YEAR
from tests.unit.api.services.test_financial_aid_decisions_service import EMMA, _service

SESSION = 1000101
STAFF, REGISTRATION, MATCH = "staff", "registration_ask", "campminder_match"


def _added(store: FakeDecisionsStore, source: str, *, reviewed_at: str = "", reviewed_by: str = "") -> AdditionRecord:
    """Emma's request, made from an addition of `source` instead of the aid form."""
    request = replace(seed_request(store, EMMA), program_option_key=addition_option_key(source, SESSION))
    store.requests[EMMA] = request
    addition = AdditionRecord(
        id="addemma00000001",
        year=YEAR,
        household_cm_id=request.household_cm_id,
        person_cm_id=request.person_cm_id,
        program_key=request.program_key,
        session_cm_id=SESSION,
        ask=800.0,
        source=source,
        reason="Called in before the form opened",
        actor="registrar@example.com",
        created="2027-01-22 18:00:00.000Z",
        reviewed_at=reviewed_at,
        reviewed_by=reviewed_by,
    )
    store.additions.append(addition)
    return addition


@pytest.mark.asyncio
async def test_a_request_from_the_aid_form_names_no_origin() -> None:
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    (row,) = (await _service(store).grid(YEAR)).rows
    assert row.came_from is None


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("source", "over", "origin", "reviewed"),
    [
        (STAFF, {}, "added", None),
        (REGISTRATION, {}, "registration_ask", False),
        (
            REGISTRATION,
            {"reviewed_at": "2027-02-02 18:00:00.000Z", "reviewed_by": "assistant@example.com"},
            "registration_ask",
            True,
        ),
        (MATCH, {}, "match", None),
    ],
)
async def test_a_grid_row_says_where_its_request_came_from_as_the_household_card_does(
    source: str, over: dict[str, str], origin: str, reviewed: bool | None
) -> None:
    store = FakeDecisionsStore()
    addition = _added(store, source, **over)
    (row,) = (await _service(store).grid(YEAR)).rows
    found = row.came_from
    assert found is not None
    assert (found.origin, found.reviewed, found.added_by, found.added_reason, found.added_at) == (
        origin,
        reviewed,
        "registrar@example.com",
        "Called in before the form opened",
        "2027-01-22 18:00:00.000Z",
    )
    assert (found.reviewed_by, found.reviewed_at) == (addition.reviewed_by, addition.reviewed_at)
    # The household card's own `addition` says the same of it, field for field.
    card = addition_view(store.requests[EMMA], additions_by_request_key(store.additions), {})
    assert card is not None
    assert found.model_dump() == {name: getattr(card, name) for name in type(found).model_fields}


@pytest.mark.asyncio
async def test_a_past_date_shows_a_request_unreviewed_until_the_day_it_was_reviewed() -> None:
    """The review is dated at camp: 2027-03-10 07:30 UTC is still March 9 there."""
    store = FakeDecisionsStore()
    _added(store, REGISTRATION, reviewed_at="2027-03-10 07:30:00.000Z", reviewed_by="assistant@example.com")
    log_seeded(store, datetime(2027, 2, 1, 18, 0, tzinfo=UTC))
    service = _service(store)
    (before,) = (await service.grid(YEAR, as_of=date(2027, 3, 8))).rows
    (after,) = (await service.grid(YEAR, as_of=date(2027, 3, 9))).rows
    assert before.came_from is not None
    assert after.came_from is not None
    assert (before.came_from.reviewed, before.came_from.reviewed_by, before.came_from.reviewed_at) == (False, "", "")
    assert (after.came_from.reviewed, after.came_from.reviewed_by) == (True, "assistant@example.com")
