"""Intake makes Camperships requests from the adult aid Google Form (adult-aid form design PR 2; owner rulings 10-29).

From 2027 an adult-only Family Camp attendee (an "Adult Reg: Family Camp N" registration) and an adult-weekend guest
file the adult aid Google Form, not CampMinder's. PR 1 mirrors each response into aid_form_responses and matches it
to a person. This PR turns a matched, live response into a request:

  - GF-3 = B: each response is its own PERSON-level request, the same shape as an adult-weekend request, on the
    adult's own household. Two adults of one household at one weekend are two requests.
  - GF-2 = B: the response's own figures price that request, never the household application's. They are stored on
    the request (aid_requests.answers, answers_source "google_form") and NEVER fed to choose_household_answers, so a
    household that filed both forms raises no cross-form income_conflict.
  - The request's key is "gform:<weekend session id>", so a relabelled choice is the same request; its origin is
    "form" and its form_source "google_form".
  - IN-FORM-ONLY / IN-BUCKETS: aid is judged per bucket from that bucket's form plus enrolment. A linked adult enrolled
    in nothing of the response's bucket gets no request (counted, never a Session-unclear hold); the response stays
    linked, so the build after they enrol makes it.
  - GF-4 = C (owner: the form is no longer editable; staff own the request): before a decision an edit or newer
    response re-applies; a response deleted in Google is never applied, before or after a decision: the request
    stays and is flagged for Mark Reviewed. After a decision an edit is not applied either, and is flagged.
  - 2026 is frozen: nothing reads the mirror before GOOGLE_FORM_FIRST_SEASON (2027).

Fictional data only (tests/CLAUDE.md)."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, datetime
from types import SimpleNamespace

import pytest

from api.services.financial_aid_decisions_repository import decision_event
from api.services.financial_aid_google_form import GOOGLE_FORM_FIRST_SEASON
from api.services.financial_aid_intake_service import FinancialAidIntakeService
from api.services.financial_aid_intake_types import AttendeeRow, SessionRow, request_origin
from tests.unit.api.services.financial_aid_fakes import fa_row
from tests.unit.api.services.financial_aid_gform_fakes import (
    ADULT_REG_6,
    ADULT_WEEKEND_A,
    ADULT_WEEKEND_B,
    DANA,
    DANA_HOUSEHOLD,
    FAMILY_CAMP_6,
    GRACE,
    GRACE_HOUSEHOLD,
    RACHEL,
    RACHEL_HOUSEHOLD,
    RILEY,
    enrolled,
    form_response,
    gform_store,
)


def _flag_codes(request: object) -> set[str]:
    return {str(f.get("code")) for f in request.flags}  # type: ignore[attr-defined]


def _decide(store: object, request_id: str) -> None:
    """A Round 1 award recorded on the request: a decision exists from here on."""
    store.decision_events.append(  # type: ignore[attr-defined]
        decision_event(
            SimpleNamespace(
                id="dec000000000001",
                request=request_id,
                round=1,
                event="award",
                amount=300,
                created=datetime(2026, 12, 1, tzinfo=UTC),
                actor="registrar@example.com",
            )
        )
    )


def test_the_first_season_is_2027() -> None:
    assert GOOGLE_FORM_FIRST_SEASON == 2027


@pytest.mark.asyncio
async def test_a_matched_adult_weekend_response_makes_the_adults_own_request() -> None:
    store = gform_store(form_response(), attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A))
    report = await FinancialAidIntakeService(store).build(2027)
    request = store.request_for(person=RACHEL, program="adult_weekend")
    assert (request.household_cm_id, request.session_cm_id, request.status, request.ask) == (
        RACHEL_HOUSEHOLD,
        ADULT_WEEKEND_A,
        "active",
        400.0,
    )
    assert request.program_option_key == f"gform:{ADULT_WEEKEND_A}"
    assert request_origin(request.program_option_key) == "form"
    assert (request.answers_source, request.form_response_id, request.form_submitted_at) == (
        "google_form",
        "resp-rachel-1",
        "2026-11-05T17:00:00Z",
    )
    assert request.answers is not None
    assert (request.answers["total_gross_income"], request.answers["expected_gross_income"]) == (80000.0, 72000.0)
    # The household has no CampMinder form: intake still makes its application (a request needs one), blank.
    (application,) = store.applications.values()
    assert application.household_cm_id == RACHEL_HOUSEHOLD
    assert application.answers["total_gross_income"] is None
    assert request.application_id == application.id
    assert report.requests_created == 1


@pytest.mark.asyncio
async def test_an_adult_reg_family_camp_response_is_a_person_level_request_on_its_weekend() -> None:
    response = form_response(
        "resp-grace-1", person=GRACE, household=GRACE_HOUSEHOLD, program="family_camp", weekend=FAMILY_CAMP_6
    )
    store = gform_store(response, attendees=enrolled(GRACE, GRACE_HOUSEHOLD, ADULT_REG_6))
    await FinancialAidIntakeService(store).build(2027)
    request = store.request_for(person=GRACE, program="family_camp")
    assert (request.person_cm_id, request.household_cm_id, request.session_cm_id, request.status) == (
        GRACE,
        GRACE_HOUSEHOLD,
        FAMILY_CAMP_6,
        "active",
    )
    assert request.program_option_key == f"gform:{FAMILY_CAMP_6}"
    # A person-level request: no household headcount is written or flagged (pricing counts the one adult).
    assert "family_camp_headcount_missing" not in _flag_codes(request)


@pytest.mark.asyncio
@pytest.mark.parametrize("status", [8, 4, 1])  # applied, waitlisted, incomplete: registered, not enrolled
async def test_a_matched_adult_not_enrolled_in_the_bucket_gets_no_request(status: int) -> None:
    # IN-BUCKETS: a request with no enrolment is an intake bug, never a hold state. No "Session unclear" request.
    response = form_response()
    store = gform_store(response, attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A, status=status))
    report = await FinancialAidIntakeService(store).build(2027)
    assert store.requests == {}
    assert report.requests_created == 0
    assert report.form_responses_not_enrolled == 1
    # The response is left as it was: still linked, so a later build can make the request.
    assert store.form_responses == [response]


@pytest.mark.asyncio
async def test_an_adult_enrolled_only_in_another_bucket_gets_no_request() -> None:
    # Enrolled at Family Camp 6 (Adult Reg) and in no adult weekend: the adult-weekend response makes nothing.
    store = gform_store(form_response(), attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_REG_6))
    report = await FinancialAidIntakeService(store).build(2027)
    assert store.requests == {}
    assert report.form_responses_not_enrolled == 1


@pytest.mark.asyncio
async def test_an_adult_reg_enrolment_counts_for_its_family_camp_response() -> None:
    response = form_response(
        "resp-grace-1", person=GRACE, household=GRACE_HOUSEHOLD, program="family_camp", weekend=FAMILY_CAMP_6
    )
    store = gform_store(response, attendees=enrolled(GRACE, GRACE_HOUSEHOLD, ADULT_REG_6))
    report = await FinancialAidIntakeService(store).build(2027)
    assert store.request_for(person=GRACE, program="family_camp").status == "active"
    assert report.form_responses_not_enrolled == 0


@pytest.mark.asyncio
async def test_the_build_after_the_adult_enrols_makes_the_request() -> None:
    store = gform_store(form_response(), attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A, status=8))
    service = FinancialAidIntakeService(store)
    first = await service.build(2027)
    assert (store.requests, first.form_responses_not_enrolled) == ({}, 1)
    store.attendees = enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A)
    second = await service.build(2027)
    request = store.request_for(person=RACHEL, program="adult_weekend")
    assert (request.status, request.session_cm_id, request.form_response_id) == (
        "active",
        ADULT_WEEKEND_A,
        "resp-rachel-1",
    )
    assert (second.requests_created, second.form_responses_not_enrolled) == (1, 0)


@pytest.mark.asyncio
async def test_an_existing_request_is_not_withdrawn_when_the_adult_leaves_the_weekend() -> None:
    # Only creation waits on enrolment. A request already made keeps its spec, as a CampMinder answer's does when a
    # camper leaves a session (Family Camp models summer): it shows not enrolled for staff, never a silent withdraw.
    store = gform_store(form_response(), attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A))
    service = FinancialAidIntakeService(store)
    await service.build(2027)
    store.attendees = enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A, status=8)
    report = await service.build(2027)
    request = store.request_for(person=RACHEL, program="adult_weekend")
    assert request.status != "withdrawn"
    assert report.form_responses_not_enrolled == 0


@pytest.mark.asyncio
async def test_the_request_follows_only_the_responses_own_weekend() -> None:
    # Enrolled in two adult weekends: the response names A, so the request lands on A, never "Session unclear".
    store = gform_store(form_response(), attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A, 1000402))
    await FinancialAidIntakeService(store).build(2027)
    request = store.request_for(person=RACHEL, program="adult_weekend")
    assert (request.status, request.session_cm_id) == ("active", ADULT_WEEKEND_A)


@pytest.mark.asyncio
async def test_an_unclear_weekend_keys_the_request_by_the_normalised_choice() -> None:
    response = form_response(weekend=0, choice="Adult  Weekend A (Sep 10-12)")
    store = gform_store(response, attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A))
    await FinancialAidIntakeService(store).build(2027)
    request = store.request_for(person=RACHEL, program="adult_weekend")
    assert request.program_option_key == "gform:adult weekend a (sep 10-12)"
    assert (request.status, request.session_cm_id) == ("active", ADULT_WEEKEND_A)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "status", ["suggested", "registered_elsewhere", "not_registered", "unmatched", "ignored", "superseded"]
)
async def test_only_a_confirmed_or_staff_linked_response_makes_a_request(status: str) -> None:
    store = gform_store(
        form_response(match_status=status), attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A)
    )
    await FinancialAidIntakeService(store).build(2027)
    assert store.requests == {}


@pytest.mark.asyncio
async def test_a_staff_linked_response_makes_a_request() -> None:
    store = gform_store(
        form_response(match_status="staff"), attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A)
    )
    await FinancialAidIntakeService(store).build(2027)
    assert store.request_for(person=RACHEL, program="adult_weekend").status == "active"


@pytest.mark.asyncio
async def test_2026_never_reads_the_mirror() -> None:
    store = gform_store(form_response(), attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A))
    await FinancialAidIntakeService(store).build(2026)
    assert store.requests == {}
    assert 2026 not in store.form_years_read


@pytest.mark.asyncio
async def test_the_adults_figures_never_reach_the_household_application_and_raise_no_cross_form_conflict() -> None:
    # The household filed CampMinder's form for a child at $96,000; the mother's adult form says $104,000.
    child = 1000092
    store = gform_store(
        form_response(total_gross_income=104000.0, expected_gross_income=104000.0),
        attendees=[
            *enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A),
            *enrolled(child, RACHEL_HOUSEHOLD, 1000101),
        ],
        fa_rows=[
            fa_row(
                child,
                RACHEL_HOUSEHOLD,
                summer="Session 2",
                summer_ask=1500.0,
                total_gross_income=96000.0,
                expected_gross_income=96000.0,
            )
        ],
    )
    await FinancialAidIntakeService(store).build(2027)
    (application,) = store.applications.values()
    assert application.answers["total_gross_income"] == 96000.0
    assert "income_conflict" not in {f.get("code") for f in application.flags}
    assert application.member_person_cm_ids == (child,)
    adult = store.request_for(person=RACHEL, program="adult_weekend")
    assert adult.answers is not None
    assert adult.answers["total_gross_income"] == 104000.0
    summer = store.request_for(person=child, program="summer")
    assert (summer.answers, summer.answers_source) == (None, "")


@pytest.mark.asyncio
async def test_two_adults_of_one_household_at_one_weekend_are_two_requests() -> None:
    store = gform_store(
        form_response("resp-dana", person=DANA, household=DANA_HOUSEHOLD, program="family_camp", weekend=FAMILY_CAMP_6),
        form_response(
            "resp-riley",
            person=RILEY,
            household=DANA_HOUSEHOLD,
            program="family_camp",
            weekend=FAMILY_CAMP_6,
            ask=250.0,
            total_gross_income=50000.0,
        ),
        attendees=[*enrolled(DANA, DANA_HOUSEHOLD, ADULT_REG_6), *enrolled(RILEY, DANA_HOUSEHOLD, ADULT_REG_6)],
    )
    await FinancialAidIntakeService(store).build(2027)
    dana = store.request_for(person=DANA, program="family_camp")
    riley = store.request_for(person=RILEY, program="family_camp")
    assert (dana.status, riley.status) == ("active", "active")
    assert (dana.ask, riley.ask) == (400.0, 250.0)
    assert "ask_conflict" not in _flag_codes(dana) | _flag_codes(riley)
    assert riley.answers is not None
    assert riley.answers["total_gross_income"] == 50000.0
    (application,) = store.applications.values()
    assert "income_conflict" not in {f.get("code") for f in application.flags}


@pytest.mark.asyncio
async def test_an_unreadable_figure_stays_unknown_never_zero() -> None:
    response = form_response(
        total_gross_income=0.0,
        reported=("expected_gross_income",),
        notes={"total_gross_income": {"typed": "80-90k", "read": None, "note": "a range: not read"}},
    )
    store = gform_store(response, attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A))
    await FinancialAidIntakeService(store).build(2027)
    request = store.request_for(person=RACHEL, program="adult_weekend")
    assert request.answers is not None
    assert (request.answers["total_gross_income"], request.answers["expected_gross_income"]) == (None, 72000.0)


@pytest.mark.asyncio
async def test_a_reported_zero_income_is_a_real_zero() -> None:
    response = form_response(total_gross_income=0.0, reported=("total_gross_income", "expected_gross_income"))
    store = gform_store(response, attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A))
    await FinancialAidIntakeService(store).build(2027)
    request = store.request_for(person=RACHEL, program="adult_weekend")
    assert request.answers is not None
    assert request.answers["total_gross_income"] == 0.0


@pytest.mark.asyncio
async def test_a_rebuild_on_unchanged_inputs_writes_nothing() -> None:
    store = gform_store(form_response(), attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A))
    service = FinancialAidIntakeService(store)
    await service.build(2027)
    store.writes.clear()
    report = await service.build(2027)
    assert store.writes == []
    assert report.operation_id == ""


# -- GF-4: edits, newer responses and deletes ---------------------------------------------------------------------


@pytest.mark.asyncio
async def test_before_a_decision_an_edit_re_applies() -> None:
    store = gform_store(form_response(), attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A))
    service = FinancialAidIntakeService(store)
    await service.build(2027)
    store.form_responses = [form_response(submitted="2026-11-09T09:00:00Z", ask=500.0, total_gross_income=60000.0)]
    await service.build(2027)
    request = store.request_for(person=RACHEL, program="adult_weekend")
    assert request.answers is not None
    assert (request.ask, request.answers["total_gross_income"], request.form_submitted_at) == (
        500.0,
        60000.0,
        "2026-11-09T09:00:00Z",
    )
    assert not _flag_codes(request) & {"form_changed_after_decision", "form_response_deleted"}


@pytest.mark.asyncio
async def test_before_a_decision_a_newer_response_replaces_the_older_one() -> None:
    store = gform_store(form_response(), attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A))
    service = FinancialAidIntakeService(store)
    await service.build(2027)
    store.form_responses = [
        form_response(match_status="superseded", superseded_by="resp-rachel-2"),
        form_response("resp-rachel-2", submitted="2026-11-09T09:00:00Z", ask=450.0),
    ]
    await service.build(2027)
    request = store.request_for(person=RACHEL, program="adult_weekend")
    assert (request.ask, request.form_response_id, request.status) == (450.0, "resp-rachel-2", "active")


@pytest.mark.asyncio
async def test_two_live_linked_responses_for_one_weekend_take_the_newest() -> None:
    # A staff link is never superseded by the job ("PR 2 sees both"): the newest response still wins here.
    store = gform_store(
        form_response(match_status="staff"),
        form_response("resp-rachel-2", submitted="2026-11-09T09:00:00Z", ask=450.0),
        attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A),
    )
    await FinancialAidIntakeService(store).build(2027)
    request = store.request_for(person=RACHEL, program="adult_weekend")
    assert (request.ask, request.form_response_id) == (450.0, "resp-rachel-2")


@pytest.mark.asyncio
async def test_before_a_decision_a_response_deleted_in_google_is_flagged_and_the_request_stays() -> None:
    # GF-4 = C: staff own the request from the first link. A delete in Google is shown, never applied.
    store = gform_store(form_response(), attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A))
    service = FinancialAidIntakeService(store)
    await service.build(2027)
    request = store.request_for(person=RACHEL, program="adult_weekend")
    store.form_responses = [form_response(form_status="deleted")]
    await service.build(2027)
    after = store.requests[request.id]
    assert after.answers is not None
    assert (after.status, after.ask, after.answers["total_gross_income"], after.form_response_id) == (
        "active",
        400.0,
        80000.0,
        "resp-rachel-1",
    )
    assert "form_response_deleted" in _flag_codes(after)


@pytest.mark.asyncio
async def test_before_a_decision_mark_reviewed_clears_a_deleted_response_and_the_request_still_stays() -> None:
    store = gform_store(form_response(), attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A))
    service = FinancialAidIntakeService(store)
    await service.build(2027)
    request = store.request_for(person=RACHEL, program="adult_weekend")
    store.form_responses = [form_response(form_status="deleted")]
    await service.build(2027)
    (flag,) = [f for f in store.requests[request.id].flags if f.get("code") == "form_response_deleted"]
    store.requests[request.id] = replace(
        store.requests[request.id], form_change_reviewed=str(flag["detail"]["fingerprint"])
    )
    await service.build(2027)
    after = store.requests[request.id]
    assert after.status == "active"
    assert "form_response_deleted" not in _flag_codes(after)


@pytest.mark.asyncio
async def test_before_a_decision_a_deleted_response_with_a_newer_live_one_re_applies_the_newer() -> None:
    store = gform_store(form_response(), attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A))
    service = FinancialAidIntakeService(store)
    await service.build(2027)
    store.form_responses = [
        form_response(form_status="deleted"),
        form_response("resp-rachel-2", submitted="2026-11-09T09:00:00Z", ask=450.0),
    ]
    await service.build(2027)
    request = store.request_for(person=RACHEL, program="adult_weekend")
    assert (request.status, request.ask, request.form_response_id) == ("active", 450.0, "resp-rachel-2")
    assert "form_response_deleted" not in _flag_codes(request)


@pytest.mark.asyncio
async def test_before_a_decision_deleting_the_newest_response_does_not_fall_back_to_an_older_one() -> None:
    # The pull skips a deleted row when it groups, so the older response it had superseded is auto-linked again.
    # Re-applying that older one would apply the delete (GF-4 = C): the request keeps its response and is flagged.
    store = gform_store(
        form_response(match_status="superseded", superseded_by="resp-rachel-2"),
        form_response("resp-rachel-2", submitted="2026-11-09T09:00:00Z", ask=450.0),
        attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A),
    )
    service = FinancialAidIntakeService(store)
    await service.build(2027)
    store.form_responses = [
        form_response(),
        form_response("resp-rachel-2", submitted="2026-11-09T09:00:00Z", ask=450.0, form_status="deleted"),
    ]
    await service.build(2027)
    assert len(store.requests) == 1
    request = store.request_for(person=RACHEL, program="adult_weekend")
    assert (request.status, request.ask, request.form_response_id) == ("active", 450.0, "resp-rachel-2")
    assert "form_response_deleted" in _flag_codes(request)
    assert "form_changed_after_decision" not in _flag_codes(request)


@pytest.mark.asyncio
async def test_before_a_decision_staff_ignoring_the_response_still_withdraws_the_request() -> None:
    # Ignore… is staff's own act on the response (a test, a duplicate, not asking): not a silent change from Google.
    store = gform_store(form_response(), attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A))
    service = FinancialAidIntakeService(store)
    await service.build(2027)
    store.form_responses = [form_response(match_status="ignored", ignored_reason="a test response")]
    await service.build(2027)
    assert store.request_for(person=RACHEL, program="adult_weekend").status == "withdrawn"


@pytest.mark.asyncio
async def test_after_a_decision_an_edit_is_flagged_and_not_applied() -> None:
    store = gform_store(form_response(), attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A))
    service = FinancialAidIntakeService(store)
    await service.build(2027)
    request = store.request_for(person=RACHEL, program="adult_weekend")
    _decide(store, request.id)
    store.form_responses = [form_response(submitted="2026-12-10T09:00:00Z", ask=900.0, total_gross_income=20000.0)]
    await service.build(2027)
    after = store.requests[request.id]
    assert after.answers is not None
    assert (after.ask, after.answers["total_gross_income"], after.form_submitted_at) == (
        400.0,
        80000.0,
        "2026-11-05T17:00:00Z",
    )
    assert after.status == "active"
    assert "form_changed_after_decision" in _flag_codes(after)


@pytest.mark.asyncio
async def test_after_a_decision_a_newer_response_is_flagged_and_not_applied() -> None:
    store = gform_store(form_response(), attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A))
    service = FinancialAidIntakeService(store)
    await service.build(2027)
    request = store.request_for(person=RACHEL, program="adult_weekend")
    _decide(store, request.id)
    store.form_responses = [
        form_response(match_status="superseded", superseded_by="resp-rachel-2"),
        form_response("resp-rachel-2", submitted="2026-12-10T09:00:00Z", ask=900.0),
    ]
    await service.build(2027)
    assert len(store.requests) == 1
    after = store.requests[request.id]
    assert (after.ask, after.form_response_id) == (400.0, "resp-rachel-1")
    assert "form_changed_after_decision" in _flag_codes(after)


@pytest.mark.asyncio
async def test_after_a_decision_a_deleted_response_is_flagged_and_the_request_stays() -> None:
    store = gform_store(form_response(), attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A))
    service = FinancialAidIntakeService(store)
    await service.build(2027)
    request = store.request_for(person=RACHEL, program="adult_weekend")
    _decide(store, request.id)
    store.form_responses = [form_response(form_status="deleted")]
    await service.build(2027)
    after = store.requests[request.id]
    assert (after.status, after.ask) == ("active", 400.0)
    assert "form_response_deleted" in _flag_codes(after)


@pytest.mark.asyncio
async def test_after_a_decision_deleting_its_response_does_not_flag_the_older_one_as_a_second() -> None:
    # As before a decision: the older response the deleted one had superseded is auto-linked again. It was sent before
    # the decision, so the request is flagged for the delete, not for a second response.
    store = gform_store(
        form_response(match_status="superseded", superseded_by="resp-rachel-2"),
        form_response("resp-rachel-2", submitted="2026-11-09T09:00:00Z", ask=450.0),
        attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A),
    )
    service = FinancialAidIntakeService(store)
    await service.build(2027)
    request = store.request_for(person=RACHEL, program="adult_weekend")
    _decide(store, request.id)
    store.form_responses = [
        form_response(),
        form_response("resp-rachel-2", submitted="2026-11-09T09:00:00Z", ask=450.0, form_status="deleted"),
    ]
    await service.build(2027)
    assert len(store.requests) == 1
    after = store.requests[request.id]
    assert (after.status, after.ask, after.form_response_id) == ("active", 450.0, "resp-rachel-2")
    assert "form_response_deleted" in _flag_codes(after)
    assert "form_changed_after_decision" not in _flag_codes(after)


@pytest.mark.asyncio
async def test_a_family_ask_event_alone_is_not_a_decision() -> None:
    store = gform_store(form_response(), attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A))
    service = FinancialAidIntakeService(store)
    await service.build(2027)
    request = store.request_for(person=RACHEL, program="adult_weekend")
    store.decision_events.append(
        decision_event(
            SimpleNamespace(
                id="dec000000000002",
                request=request.id,
                round=2,
                event="ask",
                amount=200,
                created=datetime(2026, 12, 1, tzinfo=UTC),
                actor="registrar@example.com",
            )
        )
    )
    store.form_responses = [form_response(submitted="2026-12-10T09:00:00Z", ask=900.0)]
    await service.build(2027)
    assert store.requests[request.id].ask == 900.0


# -- a response whose adult is enrolled for another weekend than it chose --------------------------------------------

ADULT_WEEKEND_C = 1000403


def _candidates(request: object) -> list[int]:
    for flag in request.flags:  # type: ignore[attr-defined]
        if flag.get("code") == "unmatched_session":
            return list(flag["detail"]["candidates"])
    return []


def _three_weekends(*responses: object, attendees: list) -> object:  # type: ignore[type-arg]
    store = gform_store(*responses, attendees=attendees)  # type: ignore[arg-type]
    store.sessions.append(SessionRow(ADULT_WEEKEND_C, "Adult Weekend C", "adult", "2027-10-08"))
    return store


@pytest.mark.asyncio
async def test_a_linked_adult_enrolled_for_another_weekend_gets_the_request_on_that_weekend() -> None:
    # Link… promises "The request follows the registration": the form chose A, the adult is enrolled for B.
    store = gform_store(
        form_response(match_status="staff"), attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_B)
    )
    service = FinancialAidIntakeService(store)
    await service.build(2027)
    request = store.request_for(person=RACHEL, program="adult_weekend")
    assert (request.status, request.session_cm_id, request.program_option_key) == (
        "active",
        ADULT_WEEKEND_B,
        f"gform:{ADULT_WEEKEND_A}",
    )
    assert "session_differs_from_answer" in _flag_codes(request)
    # The hourly re-read builds again on the same inputs: nothing is undone.
    store.writes.clear()
    await service.build(2027)
    assert store.writes == []


@pytest.mark.asyncio
async def test_a_family_camp_response_follows_an_adult_reg_for_another_weekend() -> None:
    response = form_response(
        "resp-grace-1",
        person=GRACE,
        household=GRACE_HOUSEHOLD,
        program="family_camp",
        weekend=1000201,
        choice="Family Camp 5 (Aug 13-16)",
        match_status="staff",
    )
    store = gform_store(response, attendees=enrolled(GRACE, GRACE_HOUSEHOLD, ADULT_REG_6))
    await FinancialAidIntakeService(store).build(2027)
    request = store.request_for(person=GRACE, program="family_camp")
    assert (request.status, request.session_cm_id) == ("active", FAMILY_CAMP_6)


@pytest.mark.asyncio
async def test_two_other_weekends_are_the_choices_and_none_is_guessed() -> None:
    store = _three_weekends(
        form_response(match_status="staff"),
        attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_B, ADULT_WEEKEND_C),
    )
    await FinancialAidIntakeService(store).build(2027)  # type: ignore[arg-type]
    request = store.request_for(person=RACHEL, program="adult_weekend")  # type: ignore[attr-defined]
    assert (request.status, request.session_cm_id) == ("unmatched_session", 0)
    assert _candidates(request) == [ADULT_WEEKEND_B, ADULT_WEEKEND_C]


@pytest.mark.asyncio
async def test_a_second_response_for_the_same_weekend_keeps_the_request_on_the_registration() -> None:
    store = gform_store(
        form_response(match_status="staff"), attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_B)
    )
    service = FinancialAidIntakeService(store)
    await service.build(2027)
    store.form_responses.append(
        form_response("resp-rachel-2", submitted="2026-11-09T09:00:00Z", ask=450.0, match_status="staff")
    )
    await service.build(2027)
    assert len(store.requests) == 1
    request = store.request_for(person=RACHEL, program="adult_weekend")
    assert (request.status, request.session_cm_id, request.ask) == ("active", ADULT_WEEKEND_B, 450.0)


def _two_forms(newer_first: bool = False) -> tuple[object, object]:
    """One adult's two forms: one for weekend A, one for weekend B (the later, unless `newer_first`)."""
    a_day, b_day = ("2026-11-09", "2026-11-05") if newer_first else ("2026-11-05", "2026-11-09")
    return (
        form_response("resp-rachel-a", submitted=f"{a_day}T09:00:00Z", ask=400.0, match_status="staff"),
        form_response("resp-rachel-b", weekend=ADULT_WEEKEND_B, submitted=f"{b_day}T09:00:00Z", ask=250.0),
    )


def _by_form(store: object) -> dict[str, object]:
    return {r.form_response_id: r for r in store.requests.values()}  # type: ignore[attr-defined]


@pytest.mark.asyncio
@pytest.mark.parametrize("newer_first", [False, True])
@pytest.mark.parametrize("arrive", ["together", "a_then_b", "b_then_a"])
async def test_the_form_naming_the_registered_weekend_holds_it_and_the_other_form_waits(
    arrive: str, newer_first: bool
) -> None:
    # Two undecided forms, one enrolment (B): B's own form is the one that counts, as it always was, and A's waits as a
    # possible duplicate of it, whichever was sent first and whichever was linked first.
    a, b = _two_forms(newer_first)
    first = {"together": [a, b], "a_then_b": [a], "b_then_a": [b]}[arrive]
    store = gform_store(*first, attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_B))  # type: ignore[arg-type]
    service = FinancialAidIntakeService(store)
    await service.build(2027)
    store.form_responses = [a, b]  # type: ignore[list-item]
    await service.build(2027)
    found = _by_form(store)
    mine, other = found["resp-rachel-b"], found["resp-rachel-a"]
    assert (mine.status, mine.session_cm_id, mine.ask) == ("active", ADULT_WEEKEND_B, 250.0)  # type: ignore[attr-defined]
    assert (other.status, other.duplicate_of) == ("duplicate_pending", mine.id)  # type: ignore[attr-defined]
    # The live request has a payer share, and the next build changes nothing.
    assert mine.id in {s.request_id for s in store.payer_shares.values()}  # type: ignore[attr-defined]
    store.writes.clear()
    await service.build(2027)
    assert store.writes == []


@pytest.mark.asyncio
async def test_a_decided_request_keeps_its_weekend_when_a_form_naming_it_arrives() -> None:
    a, b = _two_forms()
    store = gform_store(a, attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_B))  # type: ignore[arg-type]
    service = FinancialAidIntakeService(store)
    await service.build(2027)
    request = store.request_for(person=RACHEL, program="adult_weekend")
    _decide(store, request.id)
    store.form_responses = [a, b]  # type: ignore[list-item]
    await service.build(2027)
    assert store.requests[request.id].status == "active"
    assert _by_form(store)["resp-rachel-b"].status == "duplicate_pending"  # type: ignore[attr-defined]


@pytest.mark.asyncio
async def test_a_weekend_staff_settled_a_form_on_is_not_taken_by_a_form_naming_it() -> None:
    a, b = _two_forms()
    store = gform_store(a, attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_B))  # type: ignore[arg-type]
    service = FinancialAidIntakeService(store)
    await service.build(2027)
    request = store.request_for(person=RACHEL, program="adult_weekend")
    store.requests[request.id] = replace(request, session_resolution="staff")
    store.form_responses = [a, b]  # type: ignore[list-item]
    await service.build(2027)
    assert store.requests[request.id].status == "active"
    assert _by_form(store)["resp-rachel-b"].status == "duplicate_pending"  # type: ignore[attr-defined]


@pytest.mark.asyncio
@pytest.mark.parametrize("id_order", ["decided_first", "decided_last"])
async def test_a_decided_request_takes_its_weekend_back_before_a_form_that_was_waiting_on_it(id_order: str) -> None:
    # Both lose the weekend when the adult leaves it, and both want it on return: the decided one has it again.
    a, b = _two_forms()
    store = gform_store(a, attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_B))  # type: ignore[arg-type]
    service = FinancialAidIntakeService(store)
    await service.build(2027)
    request = store.request_for(person=RACHEL, program="adult_weekend")
    if id_order == "decided_last":
        moved = replace(request, id="zzz000000000001")
        store.requests = {moved.id: moved}
        store.payer_shares = {k: replace(s, request_id=moved.id) for k, s in store.payer_shares.items()}
        store.change_log = [
            {**row, "entity_id": moved.id} if row["entity_id"] == request.id else row for row in store.change_log
        ]
        request = moved
    _decide(store, request.id)
    store.form_responses = [a, b]  # type: ignore[list-item]
    await service.build(2027)
    store.attendees = enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_B, status=8)
    await service.build(2027)
    assert {r.session_cm_id for r in store.requests.values()} == {0}
    store.attendees = enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_B)
    await service.build(2027)
    assert store.requests[request.id].status == "active"
    assert _by_form(store)["resp-rachel-b"].status == "duplicate_pending"  # type: ignore[attr-defined]


@pytest.mark.asyncio
@pytest.mark.parametrize("changed", [False, True])
@pytest.mark.parametrize("enrolments", [(1000402, 1000401), (1000402, 1000403)])
async def test_a_decided_request_stays_on_the_weekend_it_was_decided_for(
    enrolments: tuple[int, ...], changed: bool
) -> None:
    # Decided on B; the adult then also enrols for the weekend the form chose, or for a third, and may write again.
    store = _three_weekends(
        form_response(match_status="staff"), attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_B)
    )
    service = FinancialAidIntakeService(store)  # type: ignore[arg-type]
    await service.build(2027)
    request = store.request_for(person=RACHEL, program="adult_weekend")  # type: ignore[attr-defined]
    _decide(store, request.id)
    store.attendees = enrolled(RACHEL, RACHEL_HOUSEHOLD, *enrolments)  # type: ignore[attr-defined]
    if changed:
        store.form_responses = [  # type: ignore[attr-defined]
            form_response(match_status="staff", submitted="2026-12-10T09:00:00Z", ask=900.0)
        ]
    await service.build(2027)
    after = store.requests[request.id]  # type: ignore[attr-defined]
    assert (after.status, after.session_cm_id, after.ask) == ("active", ADULT_WEEKEND_B, 400.0)
    assert ("form_changed_after_decision" in _flag_codes(after)) is changed


@pytest.mark.asyncio
async def test_a_decided_request_is_never_carried_to_another_weekend_by_registration() -> None:
    # Decided on A, then the adult leaves A for B: B is offered to staff, and the decision never moves by itself.
    store = gform_store(form_response(), attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A))
    service = FinancialAidIntakeService(store)
    await service.build(2027)
    request = store.request_for(person=RACHEL, program="adult_weekend")
    _decide(store, request.id)
    store.attendees = enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_B)
    await service.build(2027)
    after = store.requests[request.id]
    assert (after.status, after.session_cm_id) == ("unmatched_session", 0)
    assert _candidates(after) == [ADULT_WEEKEND_B]


@pytest.mark.asyncio
async def test_a_decided_request_waits_for_staff_when_its_adult_moves_to_the_weekend_the_form_chose() -> None:
    # Decided on B (the form chose A), then the adult leaves B for A: the B decision must not land on A by itself, not
    # on the first build and not on the next, when the request holds no session.
    store = gform_store(
        form_response(match_status="staff"), attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_B)
    )
    service = FinancialAidIntakeService(store)
    await service.build(2027)
    request = store.request_for(person=RACHEL, program="adult_weekend")
    _decide(store, request.id)
    store.attendees = enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A)
    for _ in range(2):
        await service.build(2027)
        after = store.requests[request.id]
        assert (after.status, after.session_cm_id) == ("unmatched_session", 0)
        assert _candidates(after) == [ADULT_WEEKEND_A]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("then", "kept"), [((ADULT_WEEKEND_B,), None), ((ADULT_WEEKEND_A, ADULT_WEEKEND_B), ADULT_WEEKEND_A)]
)
async def test_a_decided_request_whose_forms_weekend_was_never_read_does_not_move_either(
    then: tuple[int, ...], kept: int | None
) -> None:
    store = gform_store(
        form_response(match_status="staff", weekend=0, choice="Fall Weekend"),
        attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A),
    )
    service = FinancialAidIntakeService(store)
    await service.build(2027)
    request = store.request_for(person=RACHEL, program="adult_weekend")
    assert request.session_cm_id == ADULT_WEEKEND_A
    _decide(store, request.id)
    store.attendees = enrolled(RACHEL, RACHEL_HOUSEHOLD, *then)
    for _ in range(2):
        await service.build(2027)
        after = store.requests[request.id]
        assert (after.status, after.session_cm_id) == (
            ("active", kept) if kept is not None else ("unmatched_session", 0)
        )


@pytest.mark.asyncio
async def test_staffs_own_session_on_a_linked_request_is_kept() -> None:
    store = _three_weekends(
        form_response(match_status="staff"),
        attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_B, ADULT_WEEKEND_C),
    )
    service = FinancialAidIntakeService(store)  # type: ignore[arg-type]
    await service.build(2027)
    request = store.request_for(person=RACHEL, program="adult_weekend")  # type: ignore[attr-defined]
    store.requests[request.id] = replace(  # type: ignore[attr-defined]
        request, session_cm_id=ADULT_WEEKEND_C, session_resolution="staff", status="active"
    )
    await service.build(2027)
    after = store.requests[request.id]  # type: ignore[attr-defined]
    assert (after.status, after.session_cm_id) == ("active", ADULT_WEEKEND_C)


_GONE = [
    pytest.param(enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A, status=8), [], id="waitlisted"),
    # A cancelled registration is no row at all: intake reads only the registered statuses.
    pytest.param([], [], id="cancelled"),
    pytest.param(
        enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_B), [ADULT_WEEKEND_B], id="moved to another weekend and back"
    ),
]


@pytest.mark.asyncio
@pytest.mark.parametrize("changed", [False, True])
@pytest.mark.parametrize("builds_away", [1, 2])
@pytest.mark.parametrize(("away", "choices"), _GONE)
async def test_a_decided_request_returns_to_its_weekend_when_its_adult_does(
    away: list[AttendeeRow],
    choices: list[int],
    builds_away: int,
    changed: bool,
) -> None:
    # While the adult is away the request holds no session, as every form request does; back on the weekend it was
    # decided at, it has that weekend again without staff.
    store = gform_store(form_response(), attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A))
    service = FinancialAidIntakeService(store)
    await service.build(2027)
    request = store.request_for(person=RACHEL, program="adult_weekend")
    _decide(store, request.id)
    if changed:
        store.form_responses = [form_response(submitted="2026-12-10T09:00:00Z", ask=900.0)]
    store.attendees = away
    for _ in range(builds_away):
        await service.build(2027)
        gone = store.requests[request.id]
        assert (gone.status, gone.session_cm_id) == ("unmatched_session", 0)
        assert _candidates(gone) == choices
    store.attendees = enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A)
    await service.build(2027)
    back = store.requests[request.id]
    assert (back.status, back.session_cm_id, back.ask) == ("active", ADULT_WEEKEND_A, 400.0)


@pytest.mark.asyncio
async def test_a_decided_request_returns_to_the_weekend_it_was_decided_at_not_the_one_its_form_names() -> None:
    # The form chose A; the request followed the adult to B and was decided there.
    store = _three_weekends(
        form_response(match_status="staff"), attendees=enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_B)
    )
    service = FinancialAidIntakeService(store)  # type: ignore[arg-type]
    await service.build(2027)
    request = store.request_for(person=RACHEL, program="adult_weekend")  # type: ignore[attr-defined]
    _decide(store, request.id)
    for weekend, held in ((ADULT_WEEKEND_A, 0), (ADULT_WEEKEND_C, 0), (ADULT_WEEKEND_B, ADULT_WEEKEND_B)):
        store.attendees = enrolled(RACHEL, RACHEL_HOUSEHOLD, weekend)  # type: ignore[attr-defined]
        await service.build(2027)
        assert store.requests[request.id].session_cm_id == held  # type: ignore[attr-defined]


@pytest.mark.asyncio
@pytest.mark.parametrize("submitted", ["2026-11-05T17:00:00Z", "2026-12-10T09:00:00Z"])
async def test_relinking_a_decided_requests_response_makes_the_new_persons_request(submitted: str) -> None:
    # Decided for Rachel, then staff Link… the response to Grace: Grace has a request, and Rachel's stays decided.
    store = gform_store(
        form_response(),
        attendees=[
            *enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A),
            *enrolled(GRACE, GRACE_HOUSEHOLD, ADULT_WEEKEND_A),
        ],
    )
    service = FinancialAidIntakeService(store)
    await service.build(2027)
    rachels = store.request_for(person=RACHEL, program="adult_weekend")
    _decide(store, rachels.id)
    store.form_responses = [
        form_response(person=GRACE, household=GRACE_HOUSEHOLD, match_status="staff", submitted=submitted)
    ]
    await service.build(2027)
    graces = store.request_for(person=GRACE, program="adult_weekend")
    assert (graces.status, graces.session_cm_id, graces.household_cm_id) == ("active", ADULT_WEEKEND_A, GRACE_HOUSEHOLD)
    after = store.requests[rachels.id]
    assert (after.status, after.session_cm_id, after.person_cm_id, after.ask) == (
        "active",
        ADULT_WEEKEND_A,
        RACHEL,
        400.0,
    )
    assert "form_response_deleted" in _flag_codes(after)  # Form intake reads it as unlinked: the response is still live
    assert "form_changed_after_decision" not in _flag_codes(after)
    store.writes.clear()
    await service.build(2027)
    assert store.writes == []
