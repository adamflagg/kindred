"""Where a request came from, on the grid row: the Requests list draws the household card's own mark (design-language
§6, "Requests and the household card draw this one mark"). Fictional only."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, date, datetime

import pytest

from api.constants.collections import AID_REQUESTS
from api.services.financial_aid_addition_view import addition_view, additions_by_request_key, additions_on
from api.services.financial_aid_intake_types import AdditionRecord, addition_option_key
from tests.unit.api.services.decisions_fakes import FakeDecisionsStore, log_seeded, log_update, seed_request
from tests.unit.api.services.financial_aid_fakes import YEAR
from tests.unit.api.services.test_financial_aid_decisions_service import EMMA, _service

SESSION = 1000101
STAFF, REGISTRATION, MATCH = "staff", "registration_ask", "campminder_match"


def _added(store: FakeDecisionsStore, source: str) -> AdditionRecord:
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
    ("source", "origin"),
    # One the retired registration rule left stored reads as an added request.
    [(STAFF, "added"), (REGISTRATION, "added"), (MATCH, "match")],
)
async def test_a_grid_row_says_where_its_request_came_from_as_the_household_card_does(source: str, origin: str) -> None:
    store = FakeDecisionsStore()
    _added(store, source)
    (row,) = (await _service(store).grid(YEAR)).rows
    found = row.came_from
    assert found is not None
    assert (found.origin, found.added_by, found.added_reason, found.added_at) == (
        origin,
        "registrar@example.com",
        "Called in before the form opened",
        "2027-01-22 18:00:00.000Z",
    )
    # The household card's own `addition` says the same of it, field for field.
    card = addition_view(store.requests[EMMA], additions_by_request_key(store.additions), {})
    assert card is not None
    assert found.model_dump() == {name: getattr(card, name) for name in type(found).model_fields}


@pytest.mark.asyncio
async def test_a_past_date_names_the_addition_that_stood_then_not_a_later_one() -> None:
    """Added in January, removed in February, added again in March: each day shows the addition of that day."""
    store = FakeDecisionsStore()
    first = _added(store, STAFF)
    store.additions[:] = [
        replace(first, retired_at="2027-02-10 18:00:00.000Z", retired_by="registrar@example.com"),
        replace(first, id="addemma00000002", actor="assistant@example.com", created="2027-03-08 18:00:00.000Z"),
    ]
    log_seeded(store, datetime(2027, 2, 1, 18, 0, tzinfo=UTC))
    service = _service(store)
    for day, actor in (
        (date(2027, 2, 5), "registrar"),
        (date(2027, 3, 1), "registrar"),
        (date(2027, 3, 9), "assistant"),
    ):
        (row,) = (await service.grid(YEAR, as_of=day)).rows
        assert row.came_from is not None
        assert row.came_from.added_by == f"{actor}@example.com", day


@pytest.mark.asyncio
async def test_a_past_date_before_a_camper_changed_household_still_says_where_the_request_came_from() -> None:
    """Intake moves the request (logged) and its addition (in place) to the camper's new household on March 3: on
    March 1 the request stands on the old one, and its addition is still the one that made it."""
    store = FakeDecisionsStore()
    old = _added(store, STAFF)
    log_seeded(store, datetime(2027, 2, 1, 18, 0, tzinfo=UTC))
    store.requests[EMMA] = replace(store.requests[EMMA], household_cm_id=1000009)
    store.additions[:] = [replace(old, household_cm_id=1000009)]
    moved = ({"household_cm_id": old.household_cm_id}, {"household_cm_id": 1000009})
    log_update(store, AID_REQUESTS, EMMA, *moved, datetime(2027, 3, 3, 18, 0, tzinfo=UTC))
    service = _service(store)
    for day, household in ((date(2027, 3, 1), old.household_cm_id), (date(2027, 3, 4), 1000009)):
        (row,) = (await service.grid(YEAR, as_of=day)).rows
        assert row.household_cm_id == household
        assert row.came_from is not None, day
        assert (row.came_from.origin, row.came_from.added_by) == ("added", "registrar@example.com")


def test_a_past_date_reads_an_addition_removed_since_as_still_live() -> None:
    """Two additions share a key, the older one live on the day: it stands, not the one already removed."""
    store = FakeDecisionsStore()
    kept = _added(store, STAFF)
    removed_later = replace(kept, retired_at="2027-03-10 18:00:00.000Z", retired_by="registrar@example.com")
    removed_before = replace(
        kept, id="addemma00000002", created="2027-01-23 18:00:00.000Z", retired_at="2027-01-24 18:00:00.000Z"
    )
    (standing,) = additions_by_request_key(additions_on([removed_later, removed_before], date(2027, 3, 1))).values()
    assert (standing.id, standing.live, standing.retired_by) == (kept.id, True, "")
