"""What linking an adult aid form does to a request its person already has (Link…'s candidates read,
`LinkCandidateOut.request`), said before staff save it.

Each case does it too: the link, then intake's rebuild, and the requests have to be what the read said.

Fictional data only (tests/CLAUDE.md)."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, datetime
from types import SimpleNamespace

import pytest

from api.schemas.financial_aid_form_intake import LinkCandidateOut, LinkRequestOut
from api.services.financial_aid_decisions_repository import decision_event
from api.services.financial_aid_google_form import FormResponseRow
from api.services.financial_aid_google_form_writes import FormResponseCaseworkService
from api.services.financial_aid_intake_service import FinancialAidIntakeService
from api.services.financial_aid_intake_types import CorrectionRecord
from tests.unit.api.services.financial_aid_fakes import FakeAidStore
from tests.unit.api.services.financial_aid_gform_fakes import (
    ACTOR,
    ADULT_WEEKEND_A,
    ADULT_WEEKEND_B,
    DANA,
    DANA_HOUSEHOLD,
    RACHEL,
    RACHEL_HOUSEHOLD,
    enrolled,
    form_response,
    gform_store,
)

HERS, SECOND = "resp-rachel-1", "resp-rachel-2"
EARLIER, LATER = "2026-10-20T17:00:00Z", "2026-11-20T17:00:00Z"
MAYBE = (
    {
        "person_cm_id": RACHEL,
        "household_cm_id": RACHEL_HOUSEHOLD,
        "signals": ["name"],
        "session_cm_ids": [ADULT_WEEKEND_A],
    },
)


def _store(*responses: FormResponseRow) -> FakeAidStore:
    return gform_store(
        *responses,
        attendees=[
            *enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A),
            *enrolled(DANA, DANA_HOUSEHOLD, ADULT_WEEKEND_A),
        ],
    )


def _to_link(*, submitted: str = LATER, weekend: int = ADULT_WEEKEND_A) -> FormResponseRow:
    """A form no person holds yet, that may be Rachel's: it asks for $650."""
    return form_response(
        SECOND, match_status="suggested", submitted=submitted, weekend=weekend, ask=650.0, candidates=MAYBE
    )


async def _build(store: FakeAidStore) -> None:
    await FinancialAidIntakeService(store).build(2027)


def _record(store: FakeAidStore, response_id: str) -> str:
    return next(r.id for r in store.form_responses if r.response_id == response_id)


async def _offered(store: FakeAidStore, response_id: str = SECOND) -> LinkCandidateOut:
    out = await FormResponseCaseworkService(store).link_candidates(2027, _record(store, response_id))
    return next(c for c in out.candidates if c.person_cm_id == RACHEL)


async def _link(store: FakeAidStore, response_id: str = SECOND) -> None:
    await FormResponseCaseworkService(store).link(2027, _record(store, response_id), RACHEL, "", ACTOR)
    await _build(store)


def _rachels(store: FakeAidStore) -> list[tuple[float, str]]:
    return sorted((r.ask, r.status) for r in store.requests.values() if r.person_cm_id == RACHEL)


def _award(store: FakeAidStore) -> None:
    request = store.request_for(person=RACHEL, program="adult_weekend")
    store.decision_events.append(
        decision_event(SimpleNamespace(id="dec000000000001", request=request.id, round=1, event="award", amount=300,
                                       created=datetime(2026, 12, 1, tzinfo=UTC), actor=ACTOR))
    )  # fmt: skip


@pytest.mark.asyncio
async def test_a_first_form_touches_no_request() -> None:
    store = _store(_to_link())
    await _build(store)
    assert (await _offered(store)).request is None
    await _link(store)
    assert _rachels(store) == [(650.0, "active")]


@pytest.mark.asyncio
async def test_a_newer_form_takes_over_her_request_while_nothing_is_decided() -> None:
    store = _store(form_response(HERS, ask=800.0), _to_link())
    await _build(store)
    assert (await _offered(store)).request == LinkRequestOut(
        session_cm_id=ADULT_WEEKEND_A, ask=800.0, ask_after=650.0, if_linked="repriced"
    )
    await _link(store)
    assert _rachels(store) == [(650.0, "active")]


@pytest.mark.asyncio
async def test_an_ask_staff_corrected_stays_as_they_corrected_it() -> None:
    store = _store(form_response(HERS, ask=800.0), _to_link())
    await _build(store)
    request = store.request_for(person=RACHEL, program="adult_weekend")
    store.corrections.append(
        CorrectionRecord("cor000000000001", 2027, request.application_id, request.id, "ask", "700", "800", "She called",
                         ACTOR, "2026-11-10 12:00:00.000Z")
    )  # fmt: skip
    assert (await _offered(store)).request == LinkRequestOut(
        session_cm_id=ADULT_WEEKEND_A, ask=700.0, ask_after=700.0, if_linked="repriced"
    )


@pytest.mark.asyncio
async def test_a_form_older_than_hers_changes_nothing() -> None:
    store = _store(form_response(HERS, ask=800.0), _to_link(submitted=EARLIER))
    await _build(store)
    assert (await _offered(store)).request == LinkRequestOut(
        session_cm_id=ADULT_WEEKEND_A, ask=800.0, ask_after=800.0, if_linked="unchanged"
    )
    await _link(store)
    assert _rachels(store) == [(800.0, "active")]


@pytest.mark.asyncio
@pytest.mark.parametrize(("submitted", "outcome", "flagged"), [(LATER, "kept", True), (EARLIER, "unchanged", False)])
async def test_a_decided_request_stays_and_only_a_newer_form_flags_it(
    submitted: str, outcome: str, flagged: bool
) -> None:
    store = _store(form_response(HERS, ask=800.0), _to_link(submitted=submitted))
    await _build(store)
    _award(store)
    request = (await _offered(store)).request
    assert request is not None
    assert (request.ask, request.if_linked) == (800.0, outcome)
    await _link(store)
    assert _rachels(store) == [(800.0, "active")]
    codes = [f["code"] for f in store.request_for(person=RACHEL, program="adult_weekend").flags]
    assert ("form_changed_after_decision" in codes) is flagged


@pytest.mark.asyncio
@pytest.mark.parametrize(("hers", "other"), [(ADULT_WEEKEND_A, ADULT_WEEKEND_B), (ADULT_WEEKEND_B, ADULT_WEEKEND_A)])
async def test_a_form_for_another_weekend_makes_a_second_request_on_the_one_she_is_in(hers: int, other: int) -> None:
    # Whichever form chose the weekend she is in keeps it, and the other request waits as a possible duplicate.
    store = _store(form_response(HERS, ask=800.0, weekend=hers), _to_link(weekend=other))
    await _build(store)
    assert (await _offered(store)).request == LinkRequestOut(
        session_cm_id=ADULT_WEEKEND_A, ask=800.0, ask_after=800.0, if_linked="second"
    )
    await _link(store)
    waits = 650.0 if hers == ADULT_WEEKEND_A else 800.0
    stays = 800.0 if hers == ADULT_WEEKEND_A else 650.0
    assert _rachels(store) == sorted([(stays, "active"), (waits, "duplicate_pending")])


@pytest.mark.asyncio
async def test_a_request_closed_as_a_duplicate_is_not_the_one_it_reports() -> None:
    # Hers for another weekend was closed as a duplicate of the one for the weekend she is in. A newer form for that
    # other weekend feeds only the closed one: her live request stays as it was, and the read has to say so.
    third = "resp-rachel-3"
    store = _store(
        form_response(HERS, ask=800.0, weekend=ADULT_WEEKEND_A),
        form_response("resp-rachel-0", ask=500.0, weekend=ADULT_WEEKEND_B),
        form_response(third, match_status="suggested", submitted=LATER, weekend=ADULT_WEEKEND_B, ask=650.0,
                      candidates=MAYBE),
    )  # fmt: skip
    await _build(store)
    live = next(r for r in store.requests.values() if r.person_cm_id == RACHEL and r.status == "active")
    waits = next(r for r in store.requests.values() if r.person_cm_id == RACHEL and r.status == "duplicate_pending")
    store.requests[waits.id] = replace(waits, status="duplicate", duplicate_of=live.id)
    assert (await _offered(store, third)).request == LinkRequestOut(
        session_cm_id=ADULT_WEEKEND_A, ask=800.0, ask_after=800.0, if_linked="unchanged"
    )
    await _link(store, third)
    assert (store.requests[live.id].ask, store.requests[live.id].status) == (800.0, "active")
    assert store.requests[waits.id].status == "duplicate"


@pytest.mark.asyncio
async def test_a_form_taken_off_someone_else_says_it_too() -> None:
    # Link to Someone Else…: the form is Dana's until it is saved.
    store = _store(
        form_response(HERS, ask=800.0),
        form_response(SECOND, person=DANA, household=DANA_HOUSEHOLD, submitted=LATER, ask=650.0, candidates=MAYBE),
    )
    await _build(store)
    request = (await _offered(store)).request
    assert request is not None
    assert (request.ask, request.if_linked) == (800.0, "repriced")
    await _link(store)
    assert _rachels(store) == [(650.0, "active")]


@pytest.mark.asyncio
async def test_a_person_found_by_the_search_carries_it_too() -> None:
    store = _store(form_response(HERS, ask=800.0), _to_link())
    store.searchable_people = [
        SimpleNamespace(cm_id=RACHEL, household_id=RACHEL_HOUSEHOLD, first_name="Rachel", last_name="Garcia", birthdate="")
    ]  # fmt: skip
    await _build(store)
    out = await FormResponseCaseworkService(store).link_candidates(2027, _record(store, SECOND), "Garcia")
    (found,) = out.candidates
    assert found.request is not None
    assert (found.request.ask, found.request.if_linked) == (800.0, "repriced")
