"""Data-quality checks: staff-set severity and thresholds, and they never change the status.

A "hold" tells sub-project 10 not to finalize until staff look (the owner's 2026-09-25
rename of "block"); a "warn" only informs. award_above_cost always holds.
"""

from decimal import Decimal
from typing import Any

import pytest

from bunking.financial_aid.calculator.engine import calculate
from bunking.financial_aid.calculator.quality import LOWER_TOLERANCE, award_to_lower, cost_lowering
from bunking.financial_aid.calculator.result import CalcResult
from bunking.financial_aid.rules.schema import AidRules
from tests.unit.bunking.financial_aid.fixtures import app, fictional_rules, req, with_lever, with_levers


def _run(rules: AidRules | None = None, app_fields: dict[str, Any] | None = None, **request: Any) -> CalcResult:
    return calculate(app(**(app_fields or {})), req(**request), rules or fictional_rules())


def _codes(result: CalcResult) -> dict[str, str]:
    return {i.code: i.severity for i in result.issues}


def test_a_clean_request_raises_nothing() -> None:
    assert _run().issues == []


@pytest.mark.parametrize(
    ("app_fields", "request_fields", "code", "severity", "lever_changes"),
    [
        ({}, {"ask": "4500"}, "ask_above_cost", "warn", None),
        ({"prior_year_gross": "500000", "current_year_gross": "500000"}, {}, "income_above", "warn", None),
        ({"medical_expenses": "36000"}, {}, "expense_above", "warn", None),
        (
            {},
            {"grants_applicable": [{"amount": "100", "state": "committed"}, {"amount": "200", "state": "committed"}]},
            "multiple_grants",
            "warn",
            None,
        ),
        ({"prior_year_gross": "0", "current_year_gross": "0"}, {}, "placeholder_income", "hold", None),
        (
            # Tier 2's total percentage is raised to the maximum (100%), which lands R1+R2 at
            # exactly cost; a Round 3 award on top then genuinely exceeds it. (A full-cost award
            # with its named extra is a separate, by-design case -- see
            # test_a_full_cost_awards_named_extra_does_not_raise_it.)
            {},
            {"appeal_amount": "2000", "round2_decided": True, "round3_amount": "500", "round3_statement_of_need": True},
            "award_above_cost",
            "hold",
            {"round2.tables.camp.tiers.2.total_pct": "100"},
        ),
        ({}, {"ask": "3200", "appeal_amount": "1000"}, "appeal_above_ask", "warn", None),
        ({"dependents": 20}, {}, "implausible_dependents", "warn", None),
        (
            {},
            {"person_cm_id": None, "program_key": "family_camp", "session_cm_id": 1000201},
            "family_cost_missing",
            "hold",
            None,
        ),
        ({"prior_year_confirmed": "90000"}, {}, "py_confirm_tier_change", "warn", None),
    ],
)
def test_each_check_fires_with_its_severity(
    app_fields: dict[str, Any],
    request_fields: dict[str, Any],
    code: str,
    severity: str,
    lever_changes: dict[str, Any] | None,
) -> None:
    # (pytest reserves the name "request" for its own fixture.)
    rules = with_levers(fictional_rules(), lever_changes) if lever_changes else None
    result = _run(rules, app_fields=app_fields, **request_fields)
    assert _codes(result).get(code) == severity


def test_a_holding_check_does_not_change_the_status() -> None:
    result = _run(app_fields={"prior_year_gross": "0", "current_year_gross": "0"})
    assert result.status == "ok"


def test_expense_above_compares_the_counted_excess() -> None:
    # 33,000 medical is a 29,000 excess over the 4,000 threshold: under 30,000.
    assert "expense_above" not in _codes(_run(app_fields={"medical_expenses": "33000"}))


def test_a_confirmed_figure_that_keeps_the_tier_is_not_flagged() -> None:
    assert "py_confirm_tier_change" not in _codes(_run(app_fields={"prior_year_confirmed": "61000"}))


def test_a_disabled_check_is_silent() -> None:
    rules = with_lever(fictional_rules(), "quality_checks.checks.ask_above_cost.enabled", False)
    assert "ask_above_cost" not in _codes(_run(rules, ask="4500"))


def test_severity_is_a_lever() -> None:
    rules = with_lever(fictional_rules(), "quality_checks.checks.ask_above_cost.severity", "hold")
    assert _codes(_run(rules, ask="4500"))["ask_above_cost"] == "hold"


def test_threshold_is_a_lever() -> None:
    rules = with_lever(fictional_rules(), "quality_checks.checks.income_above.threshold", "50000")
    assert "income_above" in _codes(_run(rules))


# Each check's boundary is the one its message states: "above" and "more than" exclude the
# threshold, "at or below" includes it.


@pytest.mark.parametrize(("threshold", "fires"), [("60000", False), ("59999", True)])
def test_income_above_excludes_the_threshold(threshold: str, fires: bool) -> None:
    # The default household reports 60,000 both years, so its adjusted income is 60,000.
    rules = with_lever(fictional_rules(), "quality_checks.checks.income_above.threshold", threshold)
    assert ("income_above" in _codes(_run(rules))) is fires


@pytest.mark.parametrize(("medical", "fires"), [("34000", False), ("34001", True)])
def test_expense_above_excludes_the_threshold(medical: str, fires: bool) -> None:
    # 34,000 medical is a 30,000 excess over the 4,000 threshold: exactly the 30,000 limit.
    assert ("expense_above" in _codes(_run(app_fields={"medical_expenses": medical}))) is fires


def test_one_outside_grant_is_not_several() -> None:
    assert "multiple_grants" not in _codes(_run(grants_applicable=[{"amount": "100", "state": "committed"}]))


@pytest.mark.parametrize(("gross", "fires"), [("1000", True), ("1001", False)])
def test_placeholder_income_includes_the_threshold(gross: str, fires: bool) -> None:
    result = _run(app_fields={"prior_year_gross": gross, "current_year_gross": gross})
    assert ("placeholder_income" in _codes(result)) is fires


def test_placeholder_income_ignores_a_staff_entered_override_with_no_gross_figures() -> None:
    # No gross figures were ever reported; the override is the real income. That is not
    # a placeholder, even though both gross fields read as "at or below the threshold" if
    # treated as absent-means-zero.
    app_fields = {
        "prior_year_gross": None,
        "current_year_gross": None,
        "income_override": {"mode": "staff_entered", "amount": "80000"},
    }
    assert "placeholder_income" not in _codes(_run(app_fields=app_fields))


def test_placeholder_income_ignores_a_confirmed_only_application_with_no_gross_figures() -> None:
    app_fields = {"prior_year_gross": None, "current_year_gross": None, "prior_year_confirmed": "80000"}
    assert "placeholder_income" not in _codes(_run(app_fields=app_fields))


def test_a_full_cost_awards_named_extra_does_not_raise_it() -> None:
    # Same shape as the sheet's Round 1: 100% of cost plus the decision type's own extra_amount
    # lands the total above cost by design. The extra is a lever staff set on purpose, not a
    # quality problem.
    result = _run(
        app_fields={"prior_year_gross": "100000", "current_year_gross": "100000"},
        ask="5000",
        decision_type="full_cost_program",
    )
    assert "award_above_cost" not in _codes(result)


def test_ask_above_cost_and_award_above_cost_are_silent_when_cost_is_unknown() -> None:
    result = _run(app_fields={}, person_cm_id=None, program_key="family_camp", session_cm_id=1000201)
    assert result.cost is None
    codes = _codes(result)
    assert "ask_above_cost" not in codes
    assert "award_above_cost" not in codes


def test_appeal_above_ask_is_silent_when_r1_is_unknown() -> None:
    rules = with_lever(fictional_rules(), "awards.minimum_when_cost_unknown", False)
    result = _run(rules, session_cm_id=1000999, appeal_amount="1000")
    assert result.status == "needs_input"
    assert result.r1 is None
    assert "appeal_above_ask" not in _codes(result)


# --- award_above_cost: never above cost before the offer (spec section 2 item 19) ----------

_OVER_COST: dict[str, Any] = {
    "appeal_amount": "2000",
    "round2_decided": True,
    "round3_amount": "500",
    "round3_statement_of_need": True,
}


def _over_cost_rules(**changes: Any) -> AidRules:
    return with_levers(fictional_rules(), {"round2.tables.camp.tiers.2.total_pct": "100", **changes})


@pytest.mark.parametrize(
    "configured",
    [
        {"quality_checks.checks.award_above_cost.severity": "warn"},
        {"quality_checks.checks.award_above_cost.enabled": False},
    ],
)
def test_award_above_cost_always_holds_whatever_the_season_says(configured: dict[str, Any]) -> None:
    # Owner ruling 2026-09-25: the check always holds and cannot be made a warning or
    # switched off. Validation refuses such a setting; the engine never honours one.
    assert _codes(_run(_over_cost_rules(**configured), **_OVER_COST))["award_above_cost"] == "hold"


def test_award_above_cost_runs_when_the_season_does_not_list_it() -> None:
    rules = _over_cost_rules()
    checks = {k: v for k, v in rules.quality_checks.checks.items() if k != "award_above_cost"}
    rules = rules.model_copy(update={"quality_checks": rules.quality_checks.model_copy(update={"checks": checks})})
    assert _codes(_run(rules, **_OVER_COST))["award_above_cost"] == "hold"


def test_award_above_cost_counts_a_grant_on_a_program_grants_do_not_offset() -> None:
    # B'mitzvah is not in offset_programs, so the grant does not reduce Round 1 (75% of
    # 3,000 = 2,250) -- but it is money the family has, and 2,250 + 1,000 is above 3,000.
    result = _run(
        program_key="bmitzvah",
        session_cm_id=1000301,
        grants_applicable=[{"amount": "1000", "state": "committed"}],
    )
    assert result.grants_offset == 0
    assert _codes(result)["award_above_cost"] == "hold"


def test_award_above_cost_counts_a_committed_grant_when_only_received_ones_offset() -> None:
    rules = with_lever(fictional_rules(), "grants.count_when", "received")
    result = _run(rules, grants_applicable=[{"amount": "2000", "state": "committed"}])
    assert result.grants_offset == 0
    assert _codes(result)["award_above_cost"] == "hold"


def test_a_grant_that_arrives_after_the_offer_may_take_the_family_above_cost() -> None:
    # Only a grant known before the camp's offer counts toward the cap; one recorded after
    # the Round 1 decision (the offer) is accepted, and nothing is clawed back.
    result = _run(
        r1_decided_at="2031-03-01T12:00:00Z",
        grants_applicable=[{"amount": "2000", "state": "committed", "recorded_at": "2031-04-01T12:00:00Z"}],
    )
    assert "award_above_cost" not in _codes(result)
    assert "late_grant" in _codes(result)


# --- a posted award a later grant takes above the cost (owner ruling 2026-12-16) -------------------------------------
#
# "We never take back an award, with one exception: a family never gets more than camp costs from all sources
# together. If a grant arrives after our offer and would push the total past the cost, we lower our award by just the
# extra." The hold above stays for grants known at the offer; this is the posted award's to-do.


@pytest.mark.parametrize(
    ("posted", "grants", "cost", "extra", "lower_by"),
    [
        # The staff example: a $6,000 session, $5,000 offered, then a $1,500 grant: $500 over.
        ("5000", "1500", "6000", "0", "500"),
        ("5000", "1000", "6000", "0", "0"),  # exactly the cost: nothing over
        ("5000", "500", "6000", "0", "0"),  # under the cost
        ("5000", "1500", "6000", "500", "0"),  # a full-cost type's named extra raises the bar, as the hold's does
        ("5000", "1800", "6000", "500", "300"),
        # Never more than the posted award: a grant above the cost by itself takes the award to $0, not below.
        ("300", "6500", "6000", "0", "300"),
        ("0", "7000", "6000", "0", "0"),  # nothing posted: nothing to lower
    ],
)
def test_award_to_lower_is_only_the_part_above_the_cost(
    posted: str, grants: str, cost: str, extra: str, lower_by: str
) -> None:
    assert award_to_lower(
        posted=Decimal(posted), grants=Decimal(grants), cost=Decimal(cost), extra_amount=Decimal(extra)
    ) == Decimal(lower_by)


def test_award_to_lower_is_nothing_while_the_cost_is_unknown() -> None:
    assert award_to_lower(posted=Decimal(5000), grants=Decimal(9000), cost=None) == 0


# --- the registrar lowered it in CampMinder (owner answer to Q1, 2026-12-16: "Automatic drop recognition") -----------
#
# The to-do asked for $X off; CampMinder now holds the posted award lower by exactly that, within $1. Kindred takes
# CampMinder's lower amount as the posted award. Any other drop is not recognised and stays in Not reconciled.


@pytest.mark.parametrize(
    ("held", "drop"),
    [
        ("4500", "500"),  # the staff example: $5,000 posted, $1,500 grant on a $6,000 session, lowered by $500
        ("4501", "499"),  # within $1 either way
        ("4499", "501"),
        ("4500.40", "499.60"),
    ],
)
def test_a_drop_of_the_amount_the_to_do_named_is_recognised(held: str, drop: str) -> None:
    assert cost_lowering(locked=Decimal(5000), held=Decimal(held), grants=Decimal(1500), cost=Decimal(6000)) == Decimal(
        drop
    )


@pytest.mark.parametrize(
    ("held", "grants", "cost", "extra"),
    [
        ("4498.99", "1500", "6000", "0"),  # more than $1 past the amount named
        ("4501.01", "1500", "6000", "0"),  # more than $1 short of it
        ("4700", "1500", "6000", "0"),  # some other drop
        ("4500", "1000", "6000", "0"),  # no over-cost to-do: the grant kept the family within the cost
        ("4500", "1500", "6000", "500"),  # the type's named extra means nothing was over
        ("5000", "1500", "6000", "0"),  # nothing dropped
        ("5200", "1500", "6000", "0"),  # CampMinder holds more, never a lowering
    ],
)
def test_any_other_drop_is_not_recognised(held: str, grants: str, cost: str, extra: str) -> None:
    assert (
        cost_lowering(
            locked=Decimal(5000),
            held=Decimal(held),
            grants=Decimal(grants),
            cost=Decimal(cost),
            extra_amount=Decimal(extra),
        )
        is None
    )


def test_a_lowering_to_nothing_is_recognised_when_a_grant_covers_the_cost_by_itself() -> None:
    assert cost_lowering(locked=Decimal(300), held=Decimal(0), grants=Decimal(6500), cost=Decimal(6000)) == Decimal(300)


def test_no_drop_is_recognised_while_the_cost_is_unknown() -> None:
    assert cost_lowering(locked=Decimal(5000), held=Decimal(4500), grants=Decimal(1500), cost=None) is None


def test_the_tolerance_is_one_dollar() -> None:
    assert Decimal(1) == LOWER_TOLERANCE


@pytest.mark.parametrize(
    ("grants", "held", "drop"),
    [
        ("1000", "4999.50", None),  # at the cost: no to-do, so a small drop is not a lowering
        ("1000.50", "4999.50", None),  # 50 cents over raises no to-do either (LOWER_TOLERANCE)
        ("1001", "4999", None),  # exactly a dollar over: still no to-do
        ("1001.50", "4998.50", "1.50"),  # just past it: the to-do named $1.50 and CampMinder dropped that
        ("1001.50", "4999.40", "0.60"),  # within a dollar of the $1.50 named
    ],
)
def test_only_a_drop_with_a_to_do_behind_it_is_recognised(grants: str, held: str, drop: str | None) -> None:
    found = cost_lowering(locked=Decimal(5000), held=Decimal(held), grants=Decimal(grants), cost=Decimal(6000))
    assert found == (Decimal(drop) if drop is not None else None)


# --- CS-5: a full-cost award type with no outside grant on the camper is held ---------------------


def _typed(**request: Any) -> CalcResult:
    return calculate(app(), req(ask="2000", decision_type="full_cost_program", **request), fictional_rules())


def test_a_full_cost_type_with_no_grant_holds_with_the_types_label_in_the_words() -> None:
    issue = next(i for i in _typed().issues if i.code == "full_cost_share_missing")
    assert (issue.severity, issue.step) == ("hold", "quality")
    assert issue.message == (
        "Full-cost program is the full cost less the partner's grant on the camper, and no grant is on the camper: "
        "enter that grant (a commitment on the camper), or Release… with a note"
    )


def test_a_grant_on_the_camper_lifts_the_full_cost_hold() -> None:
    result = _typed(grants_applicable=[{"amount": "1", "state": "committed"}])
    assert "full_cost_share_missing" not in result.issue_codes()


def test_a_posted_round_one_is_never_held_for_the_missing_share() -> None:
    result = _typed(r1_locked="1500")
    assert "full_cost_share_missing" not in result.issue_codes()


def test_an_untyped_request_is_never_held_for_the_missing_share() -> None:
    result = calculate(app(), req(ask="2000"), fictional_rules())
    assert "full_cost_share_missing" not in result.issue_codes()
