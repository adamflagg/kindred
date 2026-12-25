"""No request is made from an amount typed at registration (owner, 2026-12-25: "we do not create requests based solely
on the intent to apply for aid at the registration form"). The aid form, staff (Add a Request…) and a match CampMinder
posted make requests; an amount typed at registration is a signal Form intake shows.

Each shape here is one the retired rule (2027, PR 4b) made a request for. Fictional families only (tests/CLAUDE.md)."""

from __future__ import annotations

from dataclasses import replace

import pytest

from api.schemas.financial_aid_form_intake import FormIntakeRowOut
from api.services.financial_aid_casework_service import FinancialAidCaseworkService
from api.services.financial_aid_form_intake import FormIntakeService
from api.services.financial_aid_intake_types import (
    ADDITION_SOURCE_REGISTRATION_ASK,
    AdditionRecord,
    AttendeeRow,
)
from tests.unit.api.services.financial_aid_fakes import YEAR, FakeAidStore, fa_row
from tests.unit.api.services.test_financial_aid_registration_ask import (
    ACTOR,
    EMMA,
    JOHNSON,
    NOAH,
    SESSION_2,
    TWR,
    ask,
    build,
    make_store,
    register,
    summer,
)

FC3, FC6 = 1000201, 1000202


def _second_summer_session() -> FakeAidStore:
    """Emma's own form names Session 2; she typed $290 the day she signed up for the winter retreat."""
    store = make_store()
    store.fa_rows = [replace(summer(EMMA, JOHNSON, "Session 2"), registration_ask=290.0, camper_registration_ask=290.0)]
    register(store, EMMA, JOHNSON, SESSION_2, day="2026-11-12")
    register(store, EMMA, JOHNSON, TWR, day="2027-09-30")
    ask(store, EMMA, 290.0, "2027-09-30T21:14:05.120+00:00")
    return store


def _second_family_camp_weekend() -> FakeAidStore:
    """The family's form is for one Family Camp weekend; both kids typed $1,200 the day they signed up for another."""
    store = make_store()
    store.fa_rows = [
        fa_row(p, JOHNSON, fc="Family Camp 3", fc_ask=900.0, total_gross_income=85000.0) for p in (EMMA, NOAH)
    ]
    for person in (EMMA, NOAH):
        register(store, person, JOHNSON, FC3, day="2026-11-12")
        register(store, person, JOHNSON, FC6, day="2027-02-01")
        ask(store, person, 1200.0, "2027-02-01T18:00:00.000+00:00")
    return store


async def _row(store: FakeAidStore, person: int) -> FormIntakeRowOut:
    return next(r for r in (await FormIntakeService(store).forms(YEAR)).rows if r.person_cm_id == person)


def _requests(store: FakeAidStore) -> set[tuple[int, int, str]]:
    return {(r.person_cm_id, r.session_cm_id, r.status) for r in store.requests.values()}


@pytest.mark.asyncio
async def test_an_amount_typed_for_a_second_session_makes_no_request() -> None:
    store = _second_summer_session()
    await build(store)
    await build(store)
    assert _requests(store) == {(EMMA, SESSION_2, "active")}
    assert store.additions == {}


@pytest.mark.asyncio
async def test_amounts_typed_for_a_second_family_camp_weekend_make_no_family_request() -> None:
    store = _second_family_camp_weekend()
    await build(store)
    assert _requests(store) == {(0, FC3, "active")}
    assert store.additions == {}


@pytest.mark.asyncio
async def test_intake_does_not_read_the_amounts_typed_at_registration() -> None:
    store = _second_summer_session()

    async def refused(year: int) -> list[object]:
        raise AssertionError("intake read the registration amounts")

    store.fetch_registration_ask_history = refused  # type: ignore[method-assign, assignment]
    await build(store)


@pytest.mark.asyncio
async def test_form_intake_tells_the_amount_as_a_signal_on_the_session_no_request_holds() -> None:
    """The words the page already has: the session is a gap to look at, with the amount beside it and Add a Request…."""
    store = _second_summer_session()
    await build(store)
    emma = await _row(store, EMMA)
    assert [g.session_cm_id for g in emma.gap_sessions] == [TWR]
    assert (emma.why_not, emma.why_not_detail) == ("enrolled_no_request", None)
    assert emma.registration_ask is not None
    assert emma.registration_ask.amount == 290.0
    assert (emma.look_reasons, emma.can_add) == (["enrolled_no_request"], True)


@pytest.mark.asyncio
async def test_form_intake_tells_what_each_kid_typed_for_a_weekend_no_request_holds() -> None:
    store = _second_family_camp_weekend()
    await build(store)
    family = await _row(store, 0)
    assert [g.session_cm_id for g in family.gap_sessions] == [FC6]
    assert (family.why_not, family.why_not_detail) == ("enrolled_no_request", None)
    # The family's row carries the amounts here alone: registration_ask is a camper's.
    assert family.registration_ask is None
    assert [(f.session_cm_id, f.amounts) for f in family.family_asks] == [(FC6, [1200.0, 1200.0])]


# -- a request the rule made before it was retired: staff's to keep or remove, never intake's -----------------------------


async def _stored_rule_made() -> tuple[FakeAidStore, AdditionRecord]:
    """What a nightly could have left: the addition the rule wrote, and the request intake made from it."""
    store = _second_summer_session()
    addition = AdditionRecord(
        id="addemma00000001",
        year=YEAR,
        household_cm_id=JOHNSON,
        person_cm_id=EMMA,
        program_key="summer",
        session_cm_id=TWR,
        ask=290.0,
        source=ADDITION_SOURCE_REGISTRATION_ASK,
        reason="CampMinder registration ask $290, typed 2027-09-30 at this session's registration",
        actor="system:registration_ask",
        created="2027-10-01 10:00:00.000Z",
    )
    store.additions[addition.id] = addition
    await build(store)
    return store, addition


@pytest.mark.asyncio
async def test_intake_keeps_a_stored_rule_made_request_even_when_the_camper_leaves() -> None:
    store, addition = await _stored_rule_made()
    (request,) = [r for r in store.requests.values() if r.session_cm_id == TWR]
    assert (request.status, request.program_option_key, request.ask) == ("active", f"registration_ask:{TWR}", 290.0)
    await build(store)
    assert store.requests[request.id] == request
    store.attendees = [AttendeeRow(EMMA, JOHNSON, SESSION_2, 2)]
    await build(store)
    assert store.requests[request.id].status == "active"
    assert store.additions == {addition.id: addition}


@pytest.mark.asyncio
async def test_form_intake_reads_a_stored_rule_made_request_as_an_added_one() -> None:
    store, addition = await _stored_rule_made()
    emma = await _row(store, EMMA)
    (became,) = [b for b in emma.became if b.session_cm_id == TWR]
    assert (became.origin, became.status, became.addition_id) == ("added", "active", addition.id)
    assert (became.added_by, became.added_reason) == (addition.actor, addition.reason)
    assert (emma.gap_sessions, emma.look_reasons) == ([], [])


@pytest.mark.asyncio
async def test_staff_can_remove_a_stored_rule_made_request_and_it_stays_removed() -> None:
    store, addition = await _stored_rule_made()
    removed = await FinancialAidCaseworkService(store).retire_addition(YEAR, addition.id, "No aid form", ACTOR)
    assert removed.request.status == "withdrawn"
    await build(store)
    assert [r.status for r in store.requests.values() if r.session_cm_id == TWR] == ["withdrawn"]
    assert [a.id for a in store.additions.values() if a.live] == []
    # The session is a gap again, with the amount as the signal.
    assert [g.session_cm_id for g in (await _row(store, EMMA)).gap_sessions] == [TWR]
