"""D-D165 (owner, 2026-10-15): a FAMILY equity answer reaches every applying member; an INDIVIDUAL one only its camper.

Owner, verbatim: "if its a family type equity such as unemployed or single parent, it affects the family camp
registration, or all individuals on a summer camp if siblings both apply. if, however, only one sibling is eg:
transgender, only THAT sibling gets THAT individual equity boost."

What the engine already did: siblings' summer requests share their household's one CampMinder application, so a
household answer reaches each of them, and a household-level Family Camp registration is one request on it. What
it did not do: an adult aid form request (GF-2/GF-3 = B) is priced from its OWN form, so a family answer on one
adult's form never reached the other adult of the household at the same weekend, nor the household's own Family Camp
registration. The bridge now pools the FAMILY answers of the household's live requests per bucket (summer, B'mitzvah,
Family Camp, adult weekends: buckets never cross, IN-BUCKETS) into ApplicationInputs.family_answers.

Fictional data only (tests/CLAUDE.md).
"""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, date, datetime
from typing import Any

import pytest

from api.services.financial_aid_calc_inputs import (
    family_answers_by_request,
    pool_family_answers,
    pricing_answers,
)
from api.services.financial_aid_casework_service import FinancialAidCaseworkService
from api.services.financial_aid_corrections import APPLICATION_CORRECTABLE, effective_values
from api.services.financial_aid_intake_service import FinancialAidIntakeService
from api.services.financial_aid_intake_types import UNKNOWN_EQUITY, EquityAnswers
from bunking.financial_aid.calculator.tiers import equity_shift
from bunking.financial_aid.rules.schema import AidRules
from tests.unit.api.services.decisions_fakes import FakeDecisionsStore, log_seeded, seed_request
from tests.unit.api.services.financial_aid_fakes import YEAR, fa_row, intake_rules
from tests.unit.api.services.financial_aid_gform_fakes import (
    ADULT_REG_6,
    ADULT_WEEKEND_A,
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
from tests.unit.bunking.financial_aid.fixtures import with_lever

EMMA, LIAM = 1000011, 1000012  # Emma and Liam Johnson, siblings in household 1000001
CHILD = 1000102  # Grace Chen's grandchild, in Grace's household


def _family_unemployment_counts() -> AidRules:
    """The adult weekend's class ("family") gives unemployment a full tier."""
    return with_lever(intake_rules(), "equity.weights", {"camp": {}, "teen": {}, "family": {"unemployment": "1"}})


async def _built(store: Any) -> FinancialAidCaseworkService:
    await FinancialAidIntakeService(store).build(YEAR)
    return FinancialAidCaseworkService(store)


# --- what was already so: summer siblings on one application -------------------------------------------------------


@pytest.mark.asyncio
async def test_summer_siblings_share_a_family_answer_and_keep_their_own_individual_answers() -> None:
    store = gform_store(
        attendees=[*enrolled(EMMA, 1000001, 1000101), *enrolled(LIAM, 1000001, 1000101)],
        fa_rows=[
            fa_row(EMMA, 1000001, summer="Session 2", summer_ask=1500.0, total_gross_income=60000.0, unemployment=True),
            fa_row(LIAM, 1000001, summer="Session 2", summer_ask=1500.0, total_gross_income=60000.0),
        ],
    )
    store.equity = {EMMA: EquityAnswers(None, "", ""), LIAM: EquityAnswers(None, "Trans boy", "he/him")}
    casework = await _built(store)
    results = {
        r.request.person_cm_id: r
        for r in await casework.calculator_inputs_for(YEAR, 1000001, intake_rules())
        if r.request is not None
    }
    assert set(results) == {EMMA, LIAM}
    # FAMILY: both siblings' requests read the unemployment answer, whichever sibling's form gave it.
    assert all(r.application.answers.get("unemployment") == "Yes" for r in results.values())
    assert all(r.application.family_answers.get("unemployment") == "Yes" for r in results.values())
    # INDIVIDUAL: only Liam's request carries his gender identity, so only he can meet trans/non-binary.
    assert results[LIAM].request.equity_answers.get("gender_identity") == "Trans boy"  # type: ignore[union-attr]
    assert "gender_identity" not in results[EMMA].request.equity_answers  # type: ignore[union-attr]


# --- the gaps closed: adult aid form requests -----------------------------------------------------------------------


def _two_adults_at_one_weekend() -> Any:
    """Dana and Riley, one household, both at Adult Weekend A on their own forms. Only Dana's says unemployed."""
    return gform_store(
        form_response("resp-dana", person=DANA, household=DANA_HOUSEHOLD, unemployment=True),
        form_response("resp-riley", person=RILEY, household=DANA_HOUSEHOLD, ask=250.0),
        attendees=[*enrolled(DANA, DANA_HOUSEHOLD, ADULT_WEEKEND_A), *enrolled(RILEY, DANA_HOUSEHOLD, ADULT_WEEKEND_A)],
    )


@pytest.mark.asyncio
async def test_a_family_answer_on_one_adults_form_reaches_the_other_adult_at_the_weekend() -> None:
    store = _two_adults_at_one_weekend()
    casework = await _built(store)
    rules = _family_unemployment_counts()
    by_person = {
        r.request.person_cm_id: r
        for r in await casework.calculator_inputs_for(YEAR, DANA_HOUSEHOLD, rules)
        if r.request is not None
    }
    riley = by_person[RILEY]
    assert riley.application.answers.get("unemployment") != "Yes"  # her own form never said so
    assert riley.application.family_answers == {"unemployment": "Yes"}
    assert riley.request is not None
    shift, _ = equity_shift(riley.application, riley.request, rules.programs["adult_weekend"], rules)
    assert shift == 1
    assert by_person[DANA].application.family_answers == {"unemployment": "Yes"}


@pytest.mark.asyncio
async def test_an_adult_reg_request_and_the_households_family_camp_registration_share_family_answers() -> None:
    store = gform_store(
        form_response(
            "resp-grace", person=GRACE, household=GRACE_HOUSEHOLD, program="family_camp", weekend=FAMILY_CAMP_6,
            gov_subsidies=True,
        ),
        attendees=[*enrolled(GRACE, GRACE_HOUSEHOLD, ADULT_REG_6), *enrolled(CHILD, GRACE_HOUSEHOLD, FAMILY_CAMP_6)],
        fa_rows=[fa_row(CHILD, GRACE_HOUSEHOLD, fc="Family Camp 6", fc_ask=900.0, total_gross_income=70000.0,
                        unemployment=True)],
    )  # fmt: skip
    casework = await _built(store)
    results = [r for r in await casework.calculator_inputs_for(YEAR, GRACE_HOUSEHOLD, intake_rules()) if r.request]
    assert len(results) == 2  # the household's registration and Grace's own
    assert all(r.application.family_answers == {"unemployment": "Yes", "gov_subsidies": "Yes"} for r in results)


@pytest.mark.asyncio
async def test_a_family_answer_never_crosses_buckets() -> None:
    """IN-BUCKETS: the summer form's answers price summer; the adult form's price the adult weekend."""
    store = gform_store(
        form_response("resp-rachel", gov_subsidies=True),
        attendees=[*enrolled(RACHEL, RACHEL_HOUSEHOLD, ADULT_WEEKEND_A), *enrolled(EMMA, RACHEL_HOUSEHOLD, 1000101)],
        fa_rows=[fa_row(EMMA, RACHEL_HOUSEHOLD, summer="Session 2", summer_ask=1500.0, total_gross_income=60000.0,
                        unemployment=True)],
    )  # fmt: skip
    casework = await _built(store)
    by_program = {
        r.request.program_key: r
        for r in await casework.calculator_inputs_for(YEAR, RACHEL_HOUSEHOLD, intake_rules())
        if r.request is not None
    }
    assert by_program["adult_weekend"].application.family_answers == {"gov_subsidies": "Yes"}
    assert by_program["summer"].application.family_answers == {"unemployment": "Yes"}


@pytest.mark.asyncio
async def test_a_withdrawn_requests_form_reaches_no_one() -> None:
    store = _two_adults_at_one_weekend()
    await _built(store)
    dana = store.request_for(person=DANA, program="adult_weekend")
    riley = store.request_for(person=RILEY, program="adult_weekend")
    applications = dict(store.applications)
    withdrawn = replace(dana, status="withdrawn")
    family = family_answers_by_request([withdrawn, riley], applications, {})
    assert family[riley.id] == {}
    assert family_answers_by_request([dana, riley], applications, {})[riley.id] == {"unemployment": "Yes"}


@pytest.mark.asyncio
async def test_a_request_with_no_application_gets_no_family_answers() -> None:
    store = _two_adults_at_one_weekend()
    await _built(store)
    riley = store.request_for(person=RILEY, program="adult_weekend")
    assert family_answers_by_request([riley], {}, {}) == {}


@pytest.mark.asyncio
async def test_a_staff_correction_to_a_form_answer_is_what_reaches_the_family() -> None:
    store = _two_adults_at_one_weekend()
    casework = await _built(store)
    dana = store.request_for(person=DANA, program="adult_weekend")
    await casework.add_correction(
        YEAR, DANA_HOUSEHOLD, "unemployment", "false", "Back at work.", "registrar@example.com", request_id=dana.id
    )
    by_person = {
        r.request.person_cm_id: r
        for r in await casework.calculator_inputs_for(YEAR, DANA_HOUSEHOLD, intake_rules())
        if r.request is not None
    }
    assert by_person[RILEY].application.family_answers == {}


# --- the pool itself ------------------------------------------------------------------------------------------------


def _set(**answers: Any) -> Any:
    return effective_values(answers, APPLICATION_CORRECTABLE, [])


def test_a_yes_on_any_form_is_the_familys_yes_and_a_blank_or_no_is_never_passed_on() -> None:
    pooled = pool_family_answers([_set(unemployment=True), _set(unemployment=False, single_parent=False)])
    assert pooled == {"unemployment": "Yes"}
    assert pool_family_answers([_set(unemployment=False), _set()]) == {}
    assert pool_family_answers([]) == {}


def test_the_dependents_count_is_the_largest_any_form_gave() -> None:
    assert pool_family_answers([_set(num_children=2.0), _set(num_children=5.0), _set()]) == {"dependents": 5}
    assert pool_family_answers([_set(num_children=0.0)]) == {"dependents": 0}


def test_only_family_answers_are_pooled() -> None:
    # Income and the free-text notes are each request's own (GF-2 = B), never the family's.
    pooled = pool_family_answers([_set(total_gross_income=50000.0, special_circumstances="Moved in March")])
    assert pooled == {}


# --- the decisions service prices with the pool, today and on a past date -------------------------------------------


def _decisions_store() -> FakeDecisionsStore:
    """Emma's summer request on her household's application, and an own-answer request (an adult form's) in the same
    household and bucket whose form says unemployed."""
    store = FakeDecisionsStore()
    seed_request(store, "reqemma00000001", person=EMMA)
    seed_request(store, "reqform00000001", person=1000013)
    form = store.requests["reqform00000001"]
    store.requests[form.id] = replace(
        form, answers={"unemployment": True}, answers_source="google_form", equity=UNKNOWN_EQUITY
    )
    store.requests["reqemma00000001"] = replace(store.requests["reqemma00000001"], equity=UNKNOWN_EQUITY)
    return store


@pytest.mark.asyncio
async def test_the_season_prices_each_request_with_its_familys_pooled_answers() -> None:
    from tests.unit.api.services.test_financial_aid_decisions_service import _service

    season = await _service(_decisions_store()).season(YEAR)
    priced = season.priced["reqemma00000001"]
    assert priced.inputs is not None  # priced, not blocked
    assert priced.application.family_answers == {"unemployment": "Yes"}


@pytest.mark.asyncio
async def test_a_past_date_prices_with_the_familys_pooled_answers_as_they_stood() -> None:
    from tests.unit.api.services.test_financial_aid_decisions_service import _service

    store = _decisions_store()
    log_seeded(store, datetime(2027, 2, 1, 18, 0, tzinfo=UTC))
    past = await _service(store).past_season(YEAR, date(2027, 3, 8))
    priced = past.priced["reqemma00000001"]
    assert priced.inputs is not None  # rebuilt and priced, not gapped
    assert priced.application.family_answers == {"unemployment": "Yes"}


@pytest.mark.asyncio
async def test_a_past_date_never_pools_the_answers_of_a_request_it_could_not_rebuild() -> None:
    # 3c-2: a request whose history can't be replayed is carried with TODAY's record and never read as state. Its
    # form's family answer is today's too, so it must not reach a sibling request priced as the date stood.
    from tests.unit.api.services.test_financial_aid_decisions_service import _service

    store = _decisions_store()
    log_seeded(store, datetime(2027, 2, 1, 18, 0, tzinfo=UTC))
    store.change_log[:] = [row for row in store.change_log if row.entity_id != "reqform00000001"]
    past = await _service(store).past_season(YEAR, date(2027, 3, 8))
    priced = past.priced["reqemma00000001"]
    assert priced.inputs is not None  # Emma's own request is rebuilt and priced
    assert priced.application.family_answers == {}


def test_pricing_answers_of_the_pool_are_the_requests_own_for_a_form_request() -> None:
    # Guards the fixture above: the form request is priced from its own answers, not the application's.
    store = _decisions_store()
    form = store.requests["reqform00000001"]
    (application,) = store.applications
    assert pricing_answers(form, application, [])["unemployment"].effective == "true"
