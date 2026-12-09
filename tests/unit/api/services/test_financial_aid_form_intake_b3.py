"""Form intake "B3" (owner 2026-12-08: "contemplate what the registrar actually needs to know to do his job"): the facts the new
Sessions and What to do columns read that the row did not carry before.

- `left_sessions`: a session a request still stands on that the camper (or, for a household row, the household) is no
  longer enrolled in, with its CampMinder status and the day it changed ("Liam cancelled S3 (Mar 2) but its request is
  still open"). Waitlisted and cancelled sessions with nothing standing on them are left out: nothing to do.
- `family_asks`: a Family Camp household row's campers' registration amounts for a weekend, so "both kids entered
  $1,200" and "the kids entered different amounts ($1,200 and $800)" can be said.

Both are left out of the JSON when empty, so a 2026 row serializes exactly as before. Fictional families only."""

from __future__ import annotations

from dataclasses import replace

import pytest

from api.schemas.financial_aid_form_intake import FormIntakeRowOut
from api.services.financial_aid_form_intake import FormIntakeService
from api.services.financial_aid_registration_ask import AttendeeDates, registration_ask_additions
from tests.unit.api.services.financial_aid_fakes import YEAR, FakeAidStore
from tests.unit.api.services.test_financial_aid_registration_ask import (
    EMMA,
    JOHNSON,
    NOAH,
    QUEST,
    SEASON_SESSIONS,
    SESSION_2,
    TASTE_1,
    ask,
    build,
    make_store,
    register,
    set_status,
    summer,
)
from tests.unit.api.services.test_financial_aid_registration_ask_od19 import FC3, FC6, FC6_DAY, fc_filed

ASK_DAY = "2026-11-12"
ASK_AT = "2026-11-12T18:00:00.000+00:00"


def _dated_status(store: FakeAidStore, person: int, session: int, status: int, on: str) -> None:
    """A status change on `on` (CampMinder's PostDate, stored at 19:00Z: the same camp day)."""
    set_status(store, person, session, status)
    store.attendee_dates = [
        AttendeeDates(
            a.person_cm_id, a.household_cm_id, a.session_cm_id, a.status_id, a.effective_date, f"{on} 19:00:00.000Z"
        )
        if (a.person_cm_id, a.session_cm_id) == (person, session)
        else a
        for a in store.attendee_dates
    ]


async def _row(store: FakeAidStore, person: int, household: int = JOHNSON) -> FormIntakeRowOut:
    rows = (await FormIntakeService(store).forms(YEAR)).rows
    return next(r for r in rows if (r.household_cm_id, r.person_cm_id) == (household, person))


def _made_under_the_household_reading(store: FakeAidStore) -> None:
    """The rule-made request Noah's ask made BEFORE per-camper filing (owner 2026-12-09), when Emma's summer answer filed
    for the whole household: the rule run as it read then (his filing standing in for hers). No cleanup was ruled, so
    such a request still stands and Form intake still says what to do about its session; today's rule never makes it
    again (its slot is taken) and never makes one like it."""
    (addition,) = registration_ask_additions(
        YEAR,
        fa_rows=[summer(NOAH, JOHNSON, "Session 2")],
        sessions=SEASON_SESSIONS,
        attendees=store.attendee_dates,
        history=store.ask_history,
        additions=[],
        requests=[],
    ).additions
    store.additions[addition.id] = addition


def _dropped_backup() -> FakeAidStore:
    """Noah's ask made a Taste of Camp 1 request (under the household reading: _made_under_the_household_reading); he
    then cleared Quest's waitlist and cancelled Taste of Camp 1. Per camper his own summer form would hold a summer
    session of his, and a staff-held request's whole summer program says whether CampMinder cancelled it, so only a
    request made before the ruling can be left with nothing in summer holding him."""
    store = make_store()
    store.fa_rows = [summer(EMMA, JOHNSON, "Session 2")]
    register(store, EMMA, JOHNSON, SESSION_2, day="2026-10-01")
    register(store, NOAH, JOHNSON, TASTE_1, day=ASK_DAY)
    register(store, NOAH, JOHNSON, QUEST, day=ASK_DAY, status=8)
    ask(store, NOAH, 1500.0, ASK_AT)
    _made_under_the_household_reading(store)
    return store


@pytest.mark.asyncio
async def test_a_request_left_on_a_cancelled_session_names_the_status_and_the_day() -> None:
    store = _dropped_backup()
    await build(store)
    set_status(store, NOAH, QUEST, 2)
    _dated_status(store, NOAH, TASTE_1, 32, "2027-03-02")
    await build(store)
    noah = await _row(store, NOAH)
    assert [(s.session_cm_id, s.status, s.on) for s in noah.left_sessions] == [(TASTE_1, "cancelled", "2027-03-02")]


@pytest.mark.asyncio
async def test_a_waitlisted_session_with_no_request_on_it_is_not_listed() -> None:
    store = _dropped_backup()
    await build(store)
    noah = await _row(store, NOAH)
    # Taste of Camp 1 (enrolled) holds the request; Quest is waitlisted with nothing on it: nothing to do.
    assert noah.left_sessions == []


@pytest.mark.asyncio
async def test_a_withdrawn_request_on_a_left_session_is_not_listed() -> None:
    """Nothing stands on it any more, so there is nothing to do about the session."""
    store = _dropped_backup()
    await build(store)
    set_status(store, NOAH, QUEST, 2)
    _dated_status(store, NOAH, TASTE_1, 32, "2027-03-02")
    await build(store)
    for r in store.requests.values():
        if r.session_cm_id == TASTE_1:
            store.requests[r.id] = replace(r, status="withdrawn")
    noah = await _row(store, NOAH)
    assert noah.left_sessions == []


def _two_fc_store(*asks: tuple[int, float, str]) -> FakeAidStore:
    store = make_store()
    store.fa_rows = [fc_filed()]
    for person in (EMMA, NOAH):
        register(store, person, JOHNSON, FC3, day="2026-10-01")
        register(store, person, JOHNSON, FC6, day="2027-03-01")
    for person, amount, at in asks:
        ask(store, person, amount, at)
    return store


@pytest.mark.asyncio
async def test_a_household_row_carries_each_campers_amount_when_the_asks_differ() -> None:
    store = _two_fc_store((EMMA, 1200.0, FC6_DAY), (NOAH, 800.0, "2027-03-01T18:05:00.000+00:00"))
    await build(store)
    family = await _row(store, 0)
    assert [(f.session_cm_id, sorted(f.amounts)) for f in family.family_asks] == [(FC6, [800.0, 1200.0])]


@pytest.mark.asyncio
async def test_a_household_row_carries_both_campers_amounts_behind_a_rule_made_request() -> None:
    store = _two_fc_store((EMMA, 1200.0, FC6_DAY), (NOAH, 1200.0, "2027-03-01T18:05:00.000+00:00"))
    await build(store)
    family = await _row(store, 0)
    assert [(f.session_cm_id, f.amounts) for f in family.family_asks] == [(FC6, [1200.0, 1200.0])]


@pytest.mark.asyncio
async def test_a_camper_row_carries_no_family_asks_and_neither_field_reaches_the_json_when_empty() -> None:
    store = _dropped_backup()
    await build(store)
    emma = await _row(store, EMMA)
    assert emma.family_asks == []
    dumped = emma.model_dump()
    assert "left_sessions" not in dumped
    assert "family_asks" not in dumped
