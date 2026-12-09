"""A request made from the aid form, on a session CampMinder cancelled (owner 2026-12-09: "agreed re: the cancel fix for
3463").

Intake re-resolves a form request from registration on every run, and only an ENROLLED registration sets a session. So
when CampMinder cancels the only session (of that kind of program) a form request sat on, the next run found no enrolled
candidate and left the request "session unclear" with no candidates: no ✕ chip, no Needs a look, no Give a Reason, only
"not enrolled", while Today counted it under "Session not settled". The ruling: in that case the request KEEPS its
session and is treated exactly like a rule-made request CampMinder cancelled (Give a Reason…, counted once on Today's
"Cancelled: give a reason" line), and Requests and Form intake agree.

Scope: the no-remaining-enrolled-candidate case only. A camper who switched to another enrolled session of the same kind
of program keeps today's behaviour (the request follows the registration), as does a waitlisted one; and nothing changes
before cancel reasons exist (2027). Fictional families only."""

from __future__ import annotations

import pytest

from api.schemas.financial_aid_form_intake import FormIntakeRowOut
from api.services.financial_aid_cancellations import cancellations_by_request, needs_reason
from api.services.financial_aid_form_intake import FormIntakeService, _enrollment_states
from api.services.financial_aid_intake_types import STATUS_ACTIVE, STATUS_UNMATCHED, RequestRecord
from tests.unit.api.services.financial_aid_fakes import YEAR, FakeAidStore, fa_row
from tests.unit.api.services.test_financial_aid_form_intake_b3 import _dated_status
from tests.unit.api.services.test_financial_aid_registration_ask import (
    EMMA,
    JOHNSON,
    NOAH,
    SESSION_2,
    TASTE_1,
    build,
    make_store,
    register,
    set_status,
    summer,
)

FC3 = 1000201


async def _row(store: FakeAidStore, person: int, household: int = JOHNSON) -> FormIntakeRowOut:
    rows = (await FormIntakeService(store).forms(YEAR)).rows
    return next(r for r in rows if (r.household_cm_id, r.person_cm_id) == (household, person))


def _form_request(store: FakeAidStore, person: int = EMMA) -> RequestRecord:
    (found,) = [r for r in store.requests.values() if r.person_cm_id == person and r.program_option_key]
    return found


async def _emma_session_2_then_cancelled() -> FakeAidStore:
    """Emma's own form names Session 2, her only summer session; CampMinder then cancels it (Mar 2)."""
    store = make_store()
    store.fa_rows = [summer(EMMA, JOHNSON, "Session 2", 2500.0)]
    register(store, EMMA, JOHNSON, SESSION_2, day="2026-10-05")
    await build(store)
    assert _form_request(store).session_cm_id == SESSION_2
    _dated_status(store, EMMA, SESSION_2, 32, "2027-03-02")
    await build(store)
    return store


@pytest.mark.asyncio
async def test_a_form_request_on_the_only_session_campminder_cancelled_keeps_its_session() -> None:
    store = await _emma_session_2_then_cancelled()
    request = _form_request(store)
    assert (request.session_cm_id, request.status) == (SESSION_2, STATUS_ACTIVE)
    assert "not_enrolled" in {f.get("code") for f in request.flags}


@pytest.mark.asyncio
async def test_form_intake_asks_for_the_reason_as_it_does_for_a_rule_made_request() -> None:
    store = await _emma_session_2_then_cancelled()
    request = _form_request(store)
    emma = await _row(store, EMMA)
    assert [(s.session_cm_id, s.status, s.on, s.request_id, s.campminder_cancelled) for s in emma.left_sessions] == [
        (SESSION_2, "cancelled", "2027-03-02", request.id, True)
    ]
    assert (emma.look_reasons, emma.needs_look) == (["cancelled_no_reason"], True)
    (became,) = emma.became
    assert (became.session_cm_id, became.candidate_session_cm_ids, became.status) == (SESSION_2, [], "active")


@pytest.mark.asyncio
async def test_requests_and_today_count_it_once_as_a_cancellation_that_needs_a_reason() -> None:
    """Requests' Session not settled reads an unmatched status; its Cancelled: give a reason reads the household page's
    cancellations_by_request. The kept request is only the second's, and Form intake's Today line leaves it out."""
    store = await _emma_session_2_then_cancelled()
    request = _form_request(store)
    assert request.status != STATUS_UNMATCHED
    cancellation = cancellations_by_request(
        store.requests.values(), [], _enrollment_states(store.attendee_dates), store.sessions
    )[request.id]
    assert (cancellation.by, cancellation.on is not None, needs_reason(cancellation, YEAR)) == (
        "campminder",
        True,
        True,
    )
    look = await FormIntakeService(store).needs_a_look(YEAR)
    assert [r for r in look.rows if (r.household_cm_id, r.person_cm_id) == (JOHNSON, EMMA)] == []


@pytest.mark.asyncio
async def test_a_family_camp_form_request_on_the_only_weekend_campminder_cancelled_keeps_it_too() -> None:
    """The family's own Family Camp answer makes a household request; the same gap, the same fix."""
    store = make_store()
    store.fa_rows = [fa_row(EMMA, JOHNSON, fc="Family Camp 3", fc_ask=1000.0, total_gross_income=85000.0)]
    register(store, EMMA, JOHNSON, FC3, day="2026-10-01")
    register(store, NOAH, JOHNSON, FC3, day="2026-10-01")
    await build(store)
    _dated_status(store, EMMA, FC3, 32, "2027-03-02")
    _dated_status(store, NOAH, FC3, 32, "2027-03-02")
    await build(store)
    (request,) = [r for r in store.requests.values() if r.person_cm_id == 0]
    assert (request.session_cm_id, request.status) == (FC3, STATUS_ACTIVE)
    household = await _row(store, 0)
    assert [(s.session_cm_id, s.campminder_cancelled) for s in household.left_sessions] == [(FC3, True)]
    assert household.look_reasons == ["cancelled_no_reason"]


# -- what the ruling leaves as it was ----------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_a_camper_who_switched_to_another_enrolled_session_of_the_program_keeps_todays_behaviour() -> None:
    """Out of the ruling's scope: the request follows the registration to the camper's one enrolled summer session."""
    store = make_store()
    store.fa_rows = [summer(EMMA, JOHNSON, "Session 2", 2500.0)]
    register(store, EMMA, JOHNSON, SESSION_2, day="2026-10-05")
    await build(store)
    _dated_status(store, EMMA, SESSION_2, 32, "2027-03-02")
    register(store, EMMA, JOHNSON, TASTE_1, day="2027-03-02")
    await build(store)
    request = _form_request(store)
    assert (request.session_cm_id, request.status) == (TASTE_1, STATUS_ACTIVE)
    emma = await _row(store, EMMA)
    assert (emma.left_sessions, emma.look_reasons) == ([], [])


@pytest.mark.asyncio
async def test_a_waitlisted_only_session_still_leaves_the_request_unmatched() -> None:
    """Not a cancellation: CampMinder never carries aid for a waitlisted-only camper (owner 2026-09-30), so the request
    is not kept on the session."""
    store = make_store()
    store.fa_rows = [summer(EMMA, JOHNSON, "Session 2", 2500.0)]
    register(store, EMMA, JOHNSON, SESSION_2, day="2026-10-05")
    await build(store)
    set_status(store, EMMA, SESSION_2, 8)
    await build(store)
    request = _form_request(store)
    assert (request.session_cm_id, request.status) == (0, STATUS_UNMATCHED)


@pytest.mark.asyncio
async def test_before_cancel_reasons_exist_the_request_still_turns_unmatched() -> None:
    """2026 is untouched: no cancellation there asks for a reason (clean spec §5.6)."""
    store = make_store()
    store.fa_rows = [summer(EMMA, JOHNSON, "Session 2", 2500.0)]
    register(store, EMMA, JOHNSON, SESSION_2, day="2025-10-05")
    await build(store, 2026)
    _dated_status(store, EMMA, SESSION_2, 32, "2026-03-02")
    await build(store, 2026)
    request = _form_request(store)
    assert (request.session_cm_id, request.status) == (0, STATUS_UNMATCHED)
