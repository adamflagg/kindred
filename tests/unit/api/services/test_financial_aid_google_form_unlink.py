"""What becomes of a linked adult aid form's request if staff take the form off its person (Form intake's Link to
Someone Else… and Ignore…, owner 2026-12-23).

The read says it before staff do it (`FormResponseOut.request`), so each case here also does it: the write, the hourly
job's re-pick of an earlier form (its supersede rule skips an ignored or re-linked response), then intake's rebuild,
and the request has to be where the read said it would be.

Fictional data only (tests/CLAUDE.md)."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, datetime
from types import SimpleNamespace

import pytest

from api.schemas.financial_aid_form_intake import FormIntakeResponse, FormResponseOut
from api.services.financial_aid_decisions_repository import decision_event
from api.services.financial_aid_form_intake import FormIntakeService
from api.services.financial_aid_google_form import FormResponseRow
from api.services.financial_aid_google_form_writes import FormResponseCaseworkService
from api.services.financial_aid_intake_service import FinancialAidIntakeService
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

FIRST, SECOND = "resp-rachel-1", "resp-rachel-2"
LATER = "2026-11-20T17:00:00Z"


def _store(*responses: FormResponseRow, weekend: int = ADULT_WEEKEND_A) -> FakeAidStore:
    """Rachel, whose forms they are, and Dana, whom staff may link one to: both enrolled for Adult Weekend A."""
    return gform_store(
        *responses,
        attendees=[
            *enrolled(RACHEL, RACHEL_HOUSEHOLD, weekend),
            *enrolled(DANA, DANA_HOUSEHOLD, ADULT_WEEKEND_A),
        ],
    )


async def _forms(store: FakeAidStore) -> FormIntakeResponse:
    await FinancialAidIntakeService(store).build(2027)
    return await FormIntakeService(store).forms(2027)


def _award(store: FakeAidStore) -> None:
    request = store.request_for(person=RACHEL, program="adult_weekend")
    store.decision_events.append(
        decision_event(SimpleNamespace(id="dec000000000001", request=request.id, round=1, event="award", amount=300,
                                       created=datetime(2026, 12, 1, tzinfo=UTC), actor=ACTOR))
    )  # fmt: skip


def _response(out: FormIntakeResponse, response_id: str) -> FormResponseOut:
    return next(r for r in out.form_responses if r.response_id == response_id)


async def _take_off(store: FakeAidStore, response_id: str, how: str) -> None:
    """The write and its rebuild, then what the job does next: the earlier form this one had replaced is the person's again."""
    service = FormResponseCaseworkService(store)
    record = next(r for r in store.form_responses if r.response_id == response_id)
    if how == "ignore":
        await service.ignore(2027, record.id, "duplicate", "", ACTOR)
    else:
        await service.link(2027, record.id, DANA, "", ACTOR)
    # The route rebuilds before the job's re-pick lands, so a request with nothing to stand on is withdrawn in between.
    await FinancialAidIntakeService(store).build(2027)
    store.form_responses = [
        replace(r, match_status="auto", superseded_by="") if r.superseded_by == response_id else r
        for r in store.form_responses
    ]


HOW = pytest.mark.parametrize("how", ["ignore", "link"])


@HOW
@pytest.mark.asyncio
async def test_with_no_decision_the_request_is_withdrawn(how: str) -> None:
    store = _store(form_response())
    request = _response(await _forms(store), FIRST).request
    assert request is not None
    assert (request.session_cm_id, request.if_unlinked) == (ADULT_WEEKEND_A, "withdrawn")
    await _take_off(store, FIRST, how)
    await _forms(store)
    rachels = next(r for r in store.requests.values() if r.id == request.request_id)
    assert rachels.status == "withdrawn"


@HOW
@pytest.mark.asyncio
async def test_after_a_decision_the_request_is_kept_and_flagged(how: str) -> None:
    store = _store(form_response())
    await _forms(store)
    _award(store)
    request = _response(await _forms(store), FIRST).request
    assert request is not None
    assert request.if_unlinked == "kept"
    await _take_off(store, FIRST, how)
    out = await _forms(store)
    (became,) = next(r for r in out.rows if r.person_cm_id == RACHEL).became
    assert (became.request_id, became.status) == (request.request_id, "active")
    assert became.form_change is not None
    assert (became.form_change.kind, became.form_change.cause) == ("deleted", "unlinked")


@HOW
@pytest.mark.asyncio
async def test_after_a_decision_the_earlier_form_coming_back_is_not_a_second_response(how: str) -> None:
    # The job links the replaced one again, but it came before the decision: what happened is that the form the request
    # was decided on left, which is what the editor said would be flagged.
    store = _store(
        form_response(FIRST, match_status="superseded", superseded_by=SECOND, ask=250.0),
        form_response(SECOND, submitted=LATER, ask=900.0),
    )
    await _forms(store)
    _award(store)
    request = _response(await _forms(store), SECOND).request
    assert request is not None
    assert request.if_unlinked == "kept"
    await _take_off(store, SECOND, how)
    out = await _forms(store)
    row = next(r for r in out.rows if r.person_cm_id == RACHEL)
    (became,) = row.became
    assert (became.request_id, became.status, became.ask) == (request.request_id, "active", 900.0)
    assert became.form_change is not None
    assert (became.form_change.kind, became.form_change.cause) == ("deleted", "unlinked")
    assert row.look_reasons == ["form_response_unlinked"]


@HOW
@pytest.mark.asyncio
async def test_with_an_earlier_form_the_request_goes_back_to_it(how: str) -> None:
    store = _store(
        form_response(FIRST, match_status="superseded", superseded_by=SECOND, ask=250.0),
        form_response(SECOND, submitted=LATER, ask=900.0),
    )
    out = await _forms(store)
    request = _response(out, SECOND).request
    assert request is not None
    assert request.if_unlinked == "repriced"
    # The replaced one makes no request, so there is nothing to say of it.
    assert _response(out, FIRST).request is None
    await _take_off(store, SECOND, how)
    await _forms(store)
    after = store.request_for(person=RACHEL, program="adult_weekend")
    assert (after.id, after.status, after.form_response_id, after.ask) == (request.request_id, "active", FIRST, 250.0)


@HOW
@pytest.mark.asyncio
async def test_an_adult_no_longer_enrolled_loses_the_request_even_with_an_earlier_form(how: str) -> None:
    # The rebuild after the write withdraws it, and once the earlier form is linked again only an enrolled adult gets a
    # request: the read must not promise it goes back.
    store = _store(
        form_response(FIRST, match_status="superseded", superseded_by=SECOND, ask=250.0),
        form_response(SECOND, submitted=LATER, ask=900.0),
    )
    await _forms(store)
    store.attendees = [a for a in store.attendees if a.person_cm_id != RACHEL]
    request = _response(await _forms(store), SECOND).request
    assert request is not None
    assert request.if_unlinked == "withdrawn"
    await _take_off(store, SECOND, how)
    await _forms(store)
    assert next(r for r in store.requests.values() if r.id == request.request_id).status == "withdrawn"


@HOW
@pytest.mark.asyncio
async def test_an_earlier_form_staff_linked_keeps_the_request_without_an_enrolment(how: str) -> None:
    # Never superseded, so it takes the request over in that same rebuild, enrolled or not.
    store = _store(
        form_response(FIRST, match_status="staff", ask=250.0), form_response(SECOND, submitted=LATER, ask=900.0)
    )
    await _forms(store)
    store.attendees = [a for a in store.attendees if a.person_cm_id != RACHEL]
    request = _response(await _forms(store), SECOND).request
    assert request is not None
    assert request.if_unlinked == "repriced"
    await _take_off(store, SECOND, how)
    await _forms(store)
    after = store.requests[request.request_id]
    # Session unclear with no enrolment, but still there and on the earlier form.
    assert (after.status, after.form_response_id, after.ask) == ("unmatched_session", FIRST, 250.0)


@pytest.mark.asyncio
async def test_an_earlier_form_staff_link_after_the_decided_one_left_is_flagged() -> None:
    # The decided form was Dana's, and staff reviewed that. Rachel's own, sent earlier, is new to the request: staff
    # linked it, the job did not bring it back.
    store = _store(form_response(FIRST, match_status="suggested", ask=250.0), form_response(SECOND, submitted=LATER))
    await _forms(store)
    _award(store)
    await _take_off(store, SECOND, "link")
    await _forms(store)
    request = next(r for r in store.requests.values() if r.person_cm_id == RACHEL)
    service = FormResponseCaseworkService(store)
    await service.review_form_change(2027, request.id, ACTOR)
    record = next(r for r in store.form_responses if r.response_id == FIRST)
    await service.link(2027, record.id, RACHEL, "", ACTOR)
    row = next(r for r in (await _forms(store)).rows if r.person_cm_id == RACHEL)
    assert row.look_reasons == ["form_changed_after_decision"]


@pytest.mark.asyncio
async def test_a_moved_form_does_not_show_the_other_persons_earlier_form() -> None:
    # Until the job reads the form again, Rachel's earlier form still names the moved one as what replaced it.
    store = _store(
        form_response(FIRST, match_status="superseded", superseded_by=SECOND, ask=250.0),
        form_response(SECOND, submitted=LATER, ask=900.0),
    )
    assert [r.response_id for r in _response(await _forms(store), SECOND).superseded] == [FIRST]
    record = next(r for r in store.form_responses if r.response_id == SECOND)
    await FormResponseCaseworkService(store).link(2027, record.id, DANA, "", ACTOR)
    assert _response(await _forms(store), SECOND).superseded == []


@HOW
@pytest.mark.asyncio
async def test_a_second_form_flagged_after_a_decision_leaves_the_request_as_it_is(how: str) -> None:
    store = _store(form_response(FIRST))
    await _forms(store)
    _award(store)
    store.form_responses = [
        form_response(FIRST, match_status="superseded", superseded_by=SECOND),
        form_response(SECOND, submitted=LATER, ask=900.0),
    ]
    request = _response(await _forms(store), SECOND).request
    assert request is not None
    assert request.if_unlinked == "unchanged"
    await _take_off(store, SECOND, how)
    out = await _forms(store)
    (became,) = next(r for r in out.rows if r.person_cm_id == RACHEL).became
    assert (became.request_id, became.status, became.ask) == (request.request_id, "active", 400.0)
    assert became.form_change is None  # the form it was decided on is Rachel's again: nothing left to look at


@pytest.mark.asyncio
async def test_a_form_deleted_in_google_still_withdraws_its_undecided_request_when_ignored() -> None:
    store = _store(form_response())
    await _forms(store)
    store.form_responses = [form_response(form_status="deleted")]
    request = _response(await _forms(store), FIRST).request
    assert request is not None
    assert request.if_unlinked == "withdrawn"
    await _take_off(store, FIRST, "ignore")
    await _forms(store)
    assert next(r for r in store.requests.values() if r.id == request.request_id).status == "withdrawn"


@pytest.mark.parametrize("status", ["suggested", "registered_elsewhere", "not_registered", "ignored"])
@pytest.mark.asyncio
async def test_a_form_no_person_holds_has_no_request(status: str) -> None:
    out = await _forms(_store(form_response(match_status=status)))
    response = _response(out, FIRST)
    assert response.request is None
    assert "request" not in response.model_dump(mode="json")


@pytest.mark.asyncio
async def test_a_linked_adult_not_enrolled_yet_has_no_request() -> None:
    store = gform_store(form_response(), attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A, status=8))
    assert _response(await _forms(store), FIRST).request is None


@pytest.mark.asyncio
async def test_a_request_on_another_weekend_than_the_form_chose_names_the_weekend_it_is_on() -> None:
    request = _response(await _forms(_store(form_response(), weekend=ADULT_WEEKEND_B)), FIRST).request
    assert request is not None
    assert (request.session_cm_id, request.if_unlinked) == (ADULT_WEEKEND_B, "withdrawn")


@pytest.mark.asyncio
async def test_a_request_already_withdrawn_is_not_named_again() -> None:
    store = _store(form_response())
    await _forms(store)
    record = next(iter(store.requests.values()))
    store.requests[record.id] = replace(record, status="withdrawn")
    out = await FormIntakeService(store).forms(2027)
    assert _response(out, FIRST).request is None
