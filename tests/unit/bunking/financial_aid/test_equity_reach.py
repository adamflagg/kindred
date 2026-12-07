"""D-D165 (owner, 2026-10-15): every equity answer is FAMILY or INDIVIDUAL.

Owner, verbatim: "if its a family type equity such as unemployed or single parent, it affects the family camp
registration, or all individuals on a summer camp if siblings both apply. if, however, only one sibling is eg:
transgender, only THAT sibling gets THAT individual equity boost."

So the schema lists, in one place, which aid-form answer is which (EQUITY_FIELD_REACH); a criterion's `source` names
the reach it reads (household = FAMILY, camper = INDIVIDUAL), and validation refuses a criterion that reads an answer
under the other reach, since it could never fire. The calculator meets a household (FAMILY) criterion from the
request's own answers OR the answers pooled from the rest of its family's aid forms (ApplicationInputs.family_answers);
a camper (INDIVIDUAL) criterion only ever reads that camper's own answers.

Fictional data only (tests/CLAUDE.md).
"""

from __future__ import annotations

from typing import Any

import pytest

from bunking.financial_aid.calculator.tiers import criterion_met, equity_shift, final_tier
from bunking.financial_aid.rules import validate_rules
from bunking.financial_aid.rules.schema import (
    EQUITY_FIELD_REACH,
    SOURCE_REACH,
    YES_NO_ANSWER_FIELDS,
    AidRules,
)
from tests.unit.bunking.financial_aid.fixtures import app, fictional_rules, req, with_lever, with_levers

# --- the classification, in one place -------------------------------------------------------------------------------


def test_the_classification_lists_every_aid_form_answer_a_boost_can_read() -> None:
    assert dict(EQUITY_FIELD_REACH) == {
        "unemployment": "family",
        "gov_subsidies": "family",
        "single_parent": "family",
        "dependents": "family",
        "bipoc": "individual",
        "gender_identity": "individual",
        "pronouns": "individual",
    }


def test_every_live_household_yes_no_question_is_classified_as_family() -> None:
    # A new yes/no question on the aid form must be classified before a boost can read it.
    assert {field: EQUITY_FIELD_REACH.get(field) for field in YES_NO_ANSWER_FIELDS} == dict.fromkeys(
        YES_NO_ANSWER_FIELDS, "family"
    )


def test_a_criterion_source_names_its_reach() -> None:
    assert dict(SOURCE_REACH) == {"household": "family", "camper": "individual"}


# --- validation: a criterion reading an answer under the other reach would never fire -------------------------------


def _probe(**criterion: Any) -> AidRules:
    base = [c.model_dump(mode="json") for c in fictional_rules().equity.criteria]
    probe = {"key": "probe", "label": "Probe", "match": "equals_any", "values": ["yes"], **criterion}
    return with_lever(fictional_rules(), "equity.criteria", [*base, probe])


@pytest.mark.parametrize(
    ("source", "field", "reach"),
    [
        ("camper", "unemployment", "family"),
        ("camper", "single_parent", "family"),
        ("household", "bipoc", "individual"),
        ("household", "gender_identity", "individual"),
    ],
)
def test_a_criterion_reading_an_answer_under_the_other_reach_is_refused(source: str, field: str, reach: str) -> None:
    rules = _probe(source=source, field=field)
    report = validate_rules(rules)
    (issue,) = [i for i in report.errors_in("equity") if i.code == "equity_reach_mismatch"]
    assert issue.path == f"equity.criteria.{len(rules.equity.criteria) - 1}.source"
    assert field in issue.message
    assert ("whole family" if reach == "family" else "one camper") in issue.message
    # It names the source that reads that kind of answer.
    assert issue.message.endswith("Set its source to " + ("household" if reach == "family" else "camper"))


def test_a_mismatch_through_an_also_field_is_refused() -> None:
    report = validate_rules(_probe(source="camper", field="bipoc", also_fields=["unemployment"]))
    assert "equity_reach_mismatch" in {i.code for i in report.errors}


@pytest.mark.parametrize(
    ("source", "field"),
    [
        ("household", "unemployment"),
        ("household", "single_parent"),
        ("camper", "bipoc"),
        ("camper", "pronouns"),
        ("camper", "special_note"),  # not on the list: nothing to disagree with
        ("household", "special_note"),
    ],
)
def test_a_criterion_reading_an_answer_under_its_own_reach_passes(source: str, field: str) -> None:
    assert "equity_reach_mismatch" not in validate_rules(_probe(source=source, field=field)).codes()


def test_the_fictional_season_matches_the_classification() -> None:
    assert "equity_reach_mismatch" not in validate_rules(fictional_rules()).codes()


# --- the calculator: a FAMILY answer reaches every applying member, an INDIVIDUAL one only its camper --------------


def _unemployment_counts() -> AidRules:
    return with_lever(fictional_rules(), "equity.weights", {"camp": {"unemployment": "1"}, "teen": {}, "family": {}})


def _tier(rules: AidRules, application: Any, **answers: Any) -> int:
    shift, _ = equity_shift(application, req(equity_answers=answers), rules.programs["summer"], rules)
    return final_tier(3, shift, rules)[0]


def test_a_family_answer_given_on_another_members_form_meets_a_household_criterion() -> None:
    rules = _unemployment_counts()
    assert _tier(rules, app(family_answers={"unemployment": "Yes"})) == 2


def test_the_requests_own_answer_still_meets_it_with_no_family_answers() -> None:
    rules = _unemployment_counts()
    assert _tier(rules, app(answers={"unemployment": "Yes"})) == 2


def test_neither_own_nor_family_answer_meets_nothing() -> None:
    rules = _unemployment_counts()
    assert _tier(rules, app(answers={"unemployment": "No"}, family_answers={"gov_subsidies": "Yes"})) == 3


def test_a_criterion_met_by_both_still_counts_once() -> None:
    rules = with_lever(fictional_rules(), "equity.weights", {"camp": {"unemployment": "0.5"}, "teen": {}, "family": {}})
    rules = with_lever(rules, "equity.aggregation", "floor")
    both = app(answers={"unemployment": "Yes"}, family_answers={"unemployment": "Yes"})
    assert _tier(rules, both) == 3  # 0.5 once, floored to no shift; counted twice it would be one tier


def test_a_family_answer_never_meets_a_camper_criterion() -> None:
    # INDIVIDUAL: only THAT camper's own answer boosts THAT camper, whatever the family's forms say.
    rules = fictional_rules()
    assert _tier(rules, app(family_answers={"bipoc": "Yes", "gender_identity": "trans"})) == 3
    assert _tier(rules, app(), bipoc="Yes") == 2


def test_the_family_dependents_count_meets_the_dependents_criterion_in_tier_shift_mode() -> None:
    weights = {"camp": {"dependents": "1"}, "teen": {}, "family": {}}
    shifting = with_levers(fictional_rules(), {"income.dependents_mode": "tier_shift", "equity.weights": weights})
    assert _tier(shifting, app(dependents=2, family_answers={"dependents": 4})) == 2
    assert _tier(shifting, app(dependents=2, family_answers={"dependents": 3})) == 3
    reducing = with_lever(shifting, "income.dependents_mode", "income_reduction")
    assert _tier(reducing, app(dependents=2, family_answers={"dependents": 5})) == 3


def test_criterion_met_reads_the_family_answers_for_an_also_field() -> None:
    rules = with_lever(
        fictional_rules(),
        "equity.criteria",
        [
            {
                "key": "hardship",
                "label": "Hardship",
                "source": "household",
                "field": "unemployment",
                "also_fields": ["gov_subsidies"],
                "match": "equals_any",
                "values": ["yes"],
            }
        ],
    )
    (criterion,) = rules.equity.criteria
    assert criterion_met(criterion, app(family_answers={"gov_subsidies": "Yes"}), req())
    assert not criterion_met(criterion, app(family_answers={"single_parent": "Yes"}), req())
