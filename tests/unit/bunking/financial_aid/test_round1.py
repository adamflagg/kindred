"""Round 1 through calculate(): table, minimum, ask cap, grants, full cost, ceiling, unknowns."""

from decimal import Decimal
from typing import Any

import pytest

from bunking.financial_aid.calculator import engine
from bunking.financial_aid.calculator.engine import calculate
from bunking.financial_aid.calculator.inputs import ApplicationInputs
from bunking.financial_aid.calculator.result import CalcResult
from bunking.financial_aid.decisions.holds import NEVER_A_HOLD
from bunking.financial_aid.rules.schema import AidRules
from tests.unit.bunking.financial_aid.fixtures import (
    COST_1600,
    MATCH_RULES,
    app,
    fictional_rules,
    req,
    with_lever,
    with_levers,
)

TIER_3 = {"prior_year_gross": "100000", "current_year_gross": "100000"}
TIER_5 = {"prior_year_gross": "170000", "current_year_gross": "170000"}
TIER_6 = {"prior_year_gross": "250000", "current_year_gross": "250000"}


def _calc(rules: AidRules | None = None, application: ApplicationInputs | None = None, **request: Any) -> CalcResult:
    return calculate(application or app(), req(**request), rules or fictional_rules())


def _grant(amount: str) -> dict[str, str]:
    return {"amount": amount, "state": "committed"}


def test_round_1_is_the_table_percentage_of_cost() -> None:
    result = _calc()  # tier 2: 75% of 4,000
    assert (result.status, result.r1_potential, result.r1, result.r1_bound) == (
        "ok",
        Decimal(3000),
        Decimal(3000),
        "table",
    )
    assert (result.income_tier, result.final_tier, result.cost, result.total) == (2, 2, Decimal(4000), Decimal(3000))


def test_the_trace_runs_in_calculation_order() -> None:
    assert [s.key for s in _calc().trace] == [
        "weighted_income",
        "income_adjustments",
        "adjusted_income",
        "income_tier",
        "equity_shift",
        "final_tier",
        "cost",
        "grants",
        "r1_pct",
        "r1_potential",
        "r1",
        "total",
    ]


def test_the_ask_caps_round_1() -> None:
    result = _calc(ask="1200")
    assert (result.r1, result.r1_bound, result.r1_potential) == (Decimal(1200), "ask", Decimal(3000))


def test_an_ask_of_zero_is_zero_not_the_minimum() -> None:
    # (Review Focus) The ask cap applies after the minimum.
    result = _calc(application=app(**TIER_6), session_cm_id=1000101, ask="0")
    assert (result.r1_potential, result.r1) == (Decimal(100), Decimal(0))


def test_the_ask_cap_is_a_lever() -> None:
    assert _calc(with_lever(fictional_rules(), "awards.ask_cap", False), ask="1200").r1 == Decimal(3000)


def test_the_minimum_binds_where_the_table_gives_less() -> None:
    # Tier 6: 2% of 2,000 is 40, below the 100 minimum.
    result = _calc(application=app(**TIER_6), session_cm_id=1000101)
    assert (result.r1_potential, result.r1, result.r1_bound) == (Decimal(100), Decimal(100), "minimum")
    rules = with_lever(fictional_rules(), "awards.minimum", "150")
    assert _calc(rules, application=app(**TIER_6), session_cm_id=1000101).r1 == Decimal(150)


def test_round_1_rounds_half_up_at_point_five() -> None:
    # Tier 5: 15% of 4,030 = 604.5 -> 605. Banker's rounding would under-award $1.
    result = _calc(application=app(**TIER_5), cost_override={"amount": "4030", "reason": "discount"})
    assert (result.r1_potential, result.r1) == (Decimal("604.5"), Decimal(605))


def test_income_rounding_decides_the_tier_and_so_the_award() -> None:
    result = _calc(application=app(prior_year_gross="79999", current_year_gross="80004"))
    assert (result.adjusted_income, result.income_tier, result.r1) == (Decimal(80001), 3, Decimal(2200))


def test_a_program_with_no_round_1_table_gets_only_the_minimum() -> None:
    rules = with_lever(fictional_rules(), "programs.summer.r1_table", None)
    result = _calc(rules)
    assert (result.r1, result.r1_bound) == (Decimal(100), "minimum")
    assert _calc(program_key="adult_weekend", session_cm_id=1000401).r1 == Decimal(100)


def test_no_table_and_no_minimum_without_one_holds_rather_than_paying_zero() -> None:
    # Owner ruling 2026-09-25 (spec section 2 item 22): an open program with no Round 1
    # table waits until finance names one. A silent $0 with status "ok" is what this replaced.
    rules = with_lever(fictional_rules(), "awards.minimum_without_table", False)
    result = _calc(rules, program_key="adult_weekend", session_cm_id=1000401)
    assert (result.status, result.r1, result.r1_bound, result.total) == ("needs_input", None, "no_table", None)
    assert ("no_round1_table", "needs_input") in {(i.code, i.severity) for i in result.issues}


def test_an_unknown_cost_pays_the_minimum_and_says_so() -> None:
    result = _calc(session_cm_id=1000999)
    assert (result.status, result.r1, result.r1_bound, result.cost) == ("ok", Decimal(100), "minimum", None)
    assert ("cost_unknown", "warn") in {(i.code, i.severity) for i in result.issues}


def test_an_unknown_cost_without_the_minimum_needs_input() -> None:
    rules = with_lever(fictional_rules(), "awards.minimum_when_cost_unknown", False)
    result = _calc(rules, session_cm_id=1000999)
    assert (result.status, result.r1, result.total) == ("needs_input", None, None)


def test_above_the_income_ceiling_there_is_no_award() -> None:
    rules = with_lever(fictional_rules(), "tiers.income_ceiling", "220000")
    above = _calc(rules, application=app(prior_year_gross="230000", current_year_gross="230000"))
    assert (above.r1, above.r1_bound, above.total) == (Decimal(0), "income_ceiling", Decimal(0))
    below = _calc(rules, application=app(prior_year_gross="210000", current_year_gross="210000"))
    assert (below.r1, below.r1_bound) == (Decimal(100), "minimum")


def test_an_unknown_program_is_an_error_not_a_zero() -> None:
    result = _calc(program_key="space_camp")
    assert (result.status, result.r1, result.total) == ("error", None, None)
    assert result.issue_codes() == {"unknown_program"}


def test_a_closed_program_is_an_error() -> None:
    assert _calc(program_key="other", session_cm_id=None).issue_codes() == {"program_closed"}
    rules = with_lever(fictional_rules(), "programs.summer.open_to_aid", False)
    assert _calc(rules).status == "error"


def test_an_income_below_the_first_band_is_an_error() -> None:
    rules = with_levers(
        fictional_rules(), {"income.per_dependent_reduction": "3000", "income.floor_applies_after": "deductions"}
    )
    result = _calc(rules, application=app(prior_year_gross="10000", current_year_gross="10000", dependents=4))
    assert (result.status, result.adjusted_income, result.income_tier) == ("error", Decimal(-2000), None)
    assert "income_below_first_band" in result.issue_codes()


def test_an_unknown_decision_type_is_an_error() -> None:
    assert _calc(decision_type="lottery").issue_codes() == {"unknown_decision_type"}


# --- grants in Round 1 ----------------------------------------------------------------


def test_a_grant_offsets_round_1_dollar_for_dollar() -> None:
    rules = with_lever(fictional_rules(), "grants.offset_mode", "dollar")
    result = _calc(rules, grants_applicable=[_grant("1000")])
    assert (result.grants_offset, result.r1_potential, result.r1) == (Decimal(1000), Decimal(2000), Decimal(2000))


def test_a_grant_can_reduce_the_cost_basis_instead() -> None:
    rules = with_lever(fictional_rules(), "grants.offset_mode", "reduce_cost_basis")
    assert _calc(rules, grants_applicable=[_grant("1000")]).r1 == Decimal(2250)  # 75% of 3,000


def test_a_grant_larger_than_the_cost_never_goes_negative() -> None:
    # (Review Focus) 75% of max(4,000 - 5,000, 0) = 0.
    rules = with_lever(fictional_rules(), "grants.offset_mode", "reduce_cost_basis")
    assert _calc(rules, grants_applicable=[_grant("5000")]).r1 == Decimal(100)
    rules = with_lever(rules, "grants.minimum_after_grants", False)
    assert _calc(rules, grants_applicable=[_grant("5000")]).r1 == Decimal(0)


@pytest.mark.parametrize(
    ("after_grants", "grant", "r1", "bound"),
    [(True, "500", 100, "minimum"), (False, "500", 0, "grants_cover"), (False, "30", 70, "minimum")],
)
def test_minimum_after_grants(after_grants: bool, grant: str, r1: int, bound: str) -> None:
    # Tier 6 at 2,000: the table gives 40. True (2026): the minimum is paid on top of the grant.
    # False: aid + grant together reach the minimum.
    rules = with_lever(fictional_rules(), "grants.minimum_after_grants", after_grants)
    result = _calc(rules, application=app(**TIER_6), session_cm_id=1000101, grants_applicable=[_grant(grant)])
    assert (result.r1, result.r1_bound) == (Decimal(r1), bound)


@pytest.mark.parametrize(
    ("when_fully_covered", "grant", "r1", "bound"),
    [(True, "2000", 100, "minimum"), (False, "2000", 0, "grants_cover"), (False, "500", 100, "minimum")],
)
def test_minimum_when_a_grant_covers_the_whole_cost(when_fully_covered: bool, grant: str, r1: int, bound: str) -> None:
    # Tier 6 at 2,000 with the minimum paid on top of grants. Owner ruling 2026-09-25: a
    # grant covering the whole cost means no minimum. A partial grant keeps it.
    rules = with_lever(fictional_rules(), "grants.minimum_when_fully_covered", when_fully_covered)
    result = _calc(rules, application=app(**TIER_6), session_cm_id=1000101, grants_applicable=[_grant(grant)])
    assert (result.r1, result.r1_bound) == (Decimal(r1), bound)


def test_grants_offset_only_the_listed_programs() -> None:
    request: dict[str, Any] = {
        "program_key": "bmitzvah",
        "session_cm_id": 1000301,
        "grants_applicable": [_grant("1000")],
    }
    assert _calc(**request).r1 == Decimal(2250)
    rules = with_lever(fictional_rules(), "grants.offset_programs", ["summer", "quest", "bmitzvah"])
    assert _calc(rules, **request).r1 == Decimal(1250)


def test_when_the_ask_binds_a_grant_changes_nothing() -> None:
    assert _calc(ask="1500", grants_applicable=[_grant("1000")]).r1 == Decimal(1500)


# --- decision types, incentives, discretionary ----------------------------------------


def test_a_full_cost_decision_prices_round_1_at_the_whole_cost_less_grants() -> None:
    result = _calc(application=app(**TIER_3), ask="5000", decision_type="full_cost_program")
    assert (result.r1_potential, result.r1, result.r1_bound) == (Decimal(4000), Decimal(4000), "full_cost")
    with_grant = _calc(
        application=app(**TIER_3), ask="5000", decision_type="full_cost_program", grants_applicable=[_grant("1000")]
    )
    assert with_grant.r1 == Decimal(3000)


def test_discretionary_money_adds_to_the_total() -> None:
    result = _calc(discretionary_amount="175")
    assert (result.r1, result.discretionary, result.total) == (Decimal(3000), Decimal(175), Decimal(3175))


def test_each_request_has_its_own_final_tier() -> None:
    household = app(**TIER_3)
    first = _calc(application=household, equity_answers={"bipoc": "Yes"})
    second = _calc(application=household, person_cm_id=1000003)
    assert (first.final_tier, first.r1, second.final_tier, second.r1) == (2, Decimal(3000), 3, Decimal(2200))


def test_family_camp_is_a_household_request_priced_by_headcount() -> None:
    result = _calc(
        person_cm_id=None,
        program_key="family_camp",
        session_cm_id=1000201,
        headcount={"standard": 3, "infants": 1},
    )
    assert (result.cost, result.r1) == (Decimal(2100), Decimal(1575))  # 75% of 2,100


# --- controller rulings: missing income, malformed rules drafts -----------------------


def test_missing_income_needs_input_and_is_never_priced_as_tier_1() -> None:
    # Ruling (Task 6): no income figure at all is not the same as an income of 0.
    result = _calc(application=app(prior_year_gross=None, current_year_gross=None))
    assert (result.status, result.income_tier, result.r1, result.total) == ("needs_input", None, None, None)
    assert ("income_missing", "needs_input") in {(i.code, i.severity) for i in result.issues}


@pytest.mark.parametrize(
    ("levers", "application"),
    [
        # C1 repro 1: an AGI basis with only gross reported priced AGI at 0 -> tier 1, status ok.
        ({"income.basis": "agi"}, {"prior_year_gross": "100000", "current_year_gross": "100000"}),
        # C1 repro 2: a blend with the current year missing blended it as 0.
        ({}, {"prior_year_gross": "100000", "current_year_gross": None}),
        # C1 repro 3: an override choosing an absent figure.
        (
            {},
            {"prior_year_gross": None, "current_year_gross": "100000", "income_override": {"mode": "prior_year_only"}},
        ),
    ],
)
def test_a_needed_income_figure_that_is_absent_needs_input(levers: dict[str, Any], application: dict[str, Any]) -> None:
    rules = with_levers(fictional_rules(), levers)
    result = _calc(rules, application=app(**application))
    assert (result.status, result.adjusted_income, result.income_tier, result.r1, result.total) == (
        "needs_input",
        None,
        None,
        None,
        None,
    )
    assert ("income_missing", "needs_input") in {(i.code, i.severity) for i in result.issues}


def test_a_reported_zero_income_is_priced_not_missing() -> None:
    result = _calc(application=app(prior_year_gross="0", current_year_gross="0"))
    assert (result.status, result.income_tier, result.r1) == ("ok", 1, Decimal(3600))  # 90% of 4,000
    assert "income_missing" not in result.issue_codes()


def test_a_program_naming_a_missing_table_is_a_rules_error_not_a_crash() -> None:
    # Ruling P2: scenarios feed rules drafts, which may be half-edited.
    rules = with_lever(fictional_rules(), "programs.summer.r1_table", "no_such_table")
    result = _calc(rules)
    assert (result.status, result.r1, result.total) == ("error", None, None)
    assert result.issue_codes() == {"rules_error"}
    assert "no_such_table" in next(i.message for i in result.issues if i.code == "rules_error")


def test_a_program_naming_an_unknown_equity_class_is_a_rules_error() -> None:
    # I2 (final review): a draft whose program names an equity class with no weights
    # used to shift by a silent 0 and price the request as if nothing were wrong.
    rules = with_lever(fictional_rules(), "programs.summer.equity_class", "nosuch")
    result = _calc(rules, equity_answers={"bipoc": "Yes"})
    assert (result.status, result.final_tier, result.r1, result.total) == ("error", None, None, None)
    assert result.issue_codes() == {"rules_error"}
    issue = next(i for i in result.issues if i.code == "rules_error")
    assert "nosuch" in issue.message
    assert issue.step == "equity_shift"


def test_a_table_missing_the_final_tier_is_a_rules_error() -> None:
    rules = with_lever(fictional_rules(), "award_tables.camp.tiers", {"1": {"r1_pct": "90"}})
    result = _calc(rules)  # tier 2, which the table no longer has
    assert (result.status, result.r1, result.total) == ("error", None, None)
    message = next(i.message for i in result.issues if i.code == "rules_error")
    assert "camp" in message
    assert "tier 2" in message


@pytest.mark.parametrize(
    ("capped", "grant", "r1", "bound"),
    [
        (True, "1950", 50, "minimum"),  # only 50 is left to pay, so the minimum shrinks to it
        (True, "2500", 0, "grants_cover"),  # a grant past the cost leaves nothing too, never a negative minimum
        (True, "2000", 0, "grants_cover"),  # nothing left to pay: no minimum, no award above cost
        (True, "500", 100, "minimum"),  # plenty left: the full minimum, as before
        (False, "1950", 100, "minimum"),  # 2026 as operated: the minimum is paid on top regardless
    ],
)
def test_the_minimum_can_be_capped_at_what_the_family_still_owes(capped: bool, grant: str, r1: int, bound: str) -> None:
    # Owner ruling D140 (2026-09-30): the minimum award is the lesser of the minimum and what is
    # left of the cost after counted grants, so a grant plus the minimum never passes the cost.
    # Tier 6 at 2,000 (the table gives 40), minimum 100 paid on top of grants.
    rules = with_lever(fictional_rules(), "grants.minimum_capped_at_share", capped)
    result = _calc(rules, application=app(**TIER_6), session_cm_id=1000101, grants_applicable=[_grant(grant)])
    assert (result.r1, result.r1_bound) == (Decimal(r1), bound)


def test_the_minimum_is_not_capped_unless_the_season_says_so() -> None:
    # 2026's document has no such setting; it must keep pricing as the sheet did (494/494 parity).
    assert fictional_rules().grants.minimum_capped_at_share is False


def test_an_appeal_total_cap_ignores_grants_unless_told_otherwise() -> None:
    # Owner ruling D139 (2026-09-30): an appeal never subtracts outside grants.
    from bunking.financial_aid.rules.schema import TotalCap

    assert TotalCap(pct_of_cost=Decimal(50)).include_grants is False


def test_the_trace_records_the_minimum_that_was_actually_applied() -> None:
    rules = with_lever(fictional_rules(), "grants.minimum_capped_at_share", True)
    result = _calc(rules, application=app(**TIER_6), session_cm_id=1000101, grants_applicable=[_grant("1950")])
    step = result.step("r1_potential")
    assert (step.inputs["minimum"], step.inputs["minimum_uncapped"]) == (Decimal(50), Decimal(100))


ADULT: dict[str, Any] = {"session_cm_id": 1000401, "program_key": "adult_weekend", "ask": "900"}


def test_a_legacy_program_with_no_table_still_gets_the_minimum() -> None:
    """Regression guard. §8.5: 2026 routed adult programs to no Round 1 table; it replays as stored."""
    result = _calc(**ADULT)
    assert (result.r1, result.r1_bound) == (Decimal(100), "minimum")


def test_a_program_by_class_prices_from_its_classs_table() -> None:
    """§8.5 (owner 10-06): an adult program by class reads the family table: tier 2's 75% of 900."""
    rules = with_lever(fictional_rules(), "programs.adult_weekend.table_from_equity_class", True)
    result = _calc(rules, **ADULT)
    assert (result.r1, result.r1_bound) == (Decimal(675), "table")
    assert next(s for s in result.trace if s.key == "r1_pct").inputs["table"] == "family"


def test_a_program_by_class_with_no_equity_class_holds() -> None:
    """§8.5: "Pay the minimum when the program has no award table" goes with the per-program tables."""
    rules = with_levers(
        fictional_rules(), {"programs.quest.table_from_equity_class": True, "programs.quest.equity_class": None}
    )
    result = _calc(rules, session_cm_id=1000103, program_key="quest", ask="6000")
    assert (result.r1, result.r1_bound) == (None, "no_table")
    (issue,) = [i for i in result.issues if i.code == "no_equity_class"]
    assert issue.severity == "needs_input"
    assert issue.message == (
        f"Open to aid but no equity class, so no award table: its requests hold ({rules.programs['quest'].label})"
    )


def test_a_held_program_by_class_raises_nothing_a_release_could_lift() -> None:
    """§8.5: no_equity_class is needs_input, so a hold release must refuse it, as it does no_round1_table."""
    rules = with_levers(
        fictional_rules(), {"programs.quest.table_from_equity_class": True, "programs.quest.equity_class": None}
    )
    result = _calc(rules, session_cm_id=1000103, program_key="quest", ask="6000")
    blocking = {i.code for i in result.issues if i.severity in ("needs_input", "error")}
    assert "no_equity_class" in blocking
    assert blocking <= NEVER_A_HOLD


# --- the camp's match: Round 1 = regular aid + the match (N1/N2), priced like an outside grant --------------------
# 2027-shaped dollar rules: a $108 minimum paid on top of outside grants but capped at the family's share, no minimum
# when outside grants cover the cost. Tier 2 reads 50% here so the owner's examples come out exactly: 50% of a
# $1,600 session is $800, 50% of the $4,000 default is $2,000; tier 6 at $2,000 is 2% = $40, so the $108 minimum.

AT_MINIMUM: dict[str, Any] = {"application": app(**TIER_6), "session_cm_id": 1000101}
R1_DECIDED = "2031-03-01T12:00:00Z"
BETWEEN = "2031-04-01T12:00:00Z"
R2_DECIDED = "2031-05-01T12:00:00Z"
AFTER = "2031-06-01T12:00:00Z"
_LATE_MATCH = with_lever(MATCH_RULES, "round2.late_grants_lower_appeal", True)


def _match(rules: AidRules = MATCH_RULES, **request: Any) -> CalcResult:
    return _calc(rules, **request)


def test_eligible_800_asked_1000_with_a_500_match_is_300_plus_500() -> None:
    result = _match(cost_override=COST_1600, ask="1000", match_amount="500")
    assert _match(cost_override=COST_1600, ask="1000").r1 == Decimal(800)  # eligibility, the minimum applied
    assert (result.status, result.r1, result.r1_match, result.r1_bound, result.total) == (
        "ok",
        Decimal(300),
        Decimal(500),
        "match",
        Decimal(800),
    )


@pytest.mark.parametrize("match", ["500", "700"])
def test_eligible_at_the_108_minimum_with_a_500_match_is_108_plus_500(match: str) -> None:
    assert _match(**AT_MINIMUM, ask="1000").r1 == Decimal(108)  # eligibility is only the minimum
    result = _match(**AT_MINIMUM, ask="1000", match_amount=match)
    assert (result.status, result.r1, result.r1_match, result.r1_bound, result.total) == (
        "ok",
        Decimal(108),
        Decimal(match),
        "minimum",
        Decimal(108) + Decimal(match),
    )


def test_a_108_minimum_with_a_500_match_pays_the_minimum_on_top__608() -> None:
    # Owner ruling 2026-12-16: the match gets the minimum on top exactly like an outside grant.
    assert not hasattr(engine, "MINIMUM_COUNTS_THE_MATCH")  # one code path, no switch
    result = _match(**AT_MINIMUM, ask="1000", match_amount="500")
    assert (result.r1, result.r1_match, result.total) == (Decimal(108), Decimal(500), Decimal(608))
    outside = _match(**AT_MINIMUM, ask="1000", grants_applicable=[_grant("500")])
    assert (outside.r1, outside.total) == (Decimal(108), Decimal(108))  # the grant's own $500 is paid elsewhere


@pytest.mark.parametrize(
    "request_fields",
    [
        {**AT_MINIMUM, "ask": "1000"},
        {"cost_override": COST_1600, "ask": "1000"},
        {"cost_override": COST_1600, "ask": "300"},
        {"cost_override": {"amount": "3000", "reason": "discount"}},
        {"cost_override": {"amount": "400", "reason": "discount"}, "ask": "1000"},
        {"ask": "1000"},
    ],
)
@pytest.mark.parametrize("amount", ["0", "50", "107", "108", "500", "799", "1600", "5000"])
def test_a_match_of_x_gives_the_same_regular_award_as_an_outside_grant_of_x(
    request_fields: dict[str, Any], amount: str
) -> None:
    matched = _match(**request_fields, match_amount=amount)
    granted = _match(**request_fields, grants_applicable=[_grant(amount)] if amount != "0" else [])
    assert matched.r1 == granted.r1
    assert matched.r1_match == Decimal(amount)


@pytest.mark.parametrize("rule", ["minimum_after_grants", "minimum_capped_at_share", "minimum_when_fully_covered"])
def test_the_match_follows_each_grant_setting_exactly_like_an_outside_grant(rule: str) -> None:
    for value in (True, False):
        rules = with_lever(MATCH_RULES, f"grants.{rule}", value)
        for fields in (AT_MINIMUM, {"cost_override": COST_1600}, {"cost_override": {"amount": "400", "reason": "x"}}):
            for amount in ("50", "500", "1600"):
                m = _match(rules, **fields, ask="1000", match_amount=amount)
                g = _match(rules, **fields, ask="1000", grants_applicable=[_grant(amount)])
                assert m.r1 == g.r1, (rule, value, fields, amount)


@pytest.mark.parametrize(
    ("cost", "match", "capped", "covered_pays_minimum", "r1"),
    [
        ("1600", "1600", False, False, 0),  # the match equals the cost: fully covered, no minimum
        ("1600", "1599", False, False, 108),  # one dollar short of covering: the minimum is paid
        ("1600", "1601", False, False, 0),  # more than covers
        ("1600", "1600", False, True, 108),  # a season that pays the minimum even when fully covered
        ("1", "1", False, False, 0),
        ("0", "0", False, False, 108),  # no match: nothing is "covered", even a $0 cost
        ("100", "40", True, False, 60),  # capped at the family's share: min(108, 100 - 40)
        ("100", "40", False, False, 108),  # not capped
    ],
)
def test_the_match_covering_the_cost_and_capping_the_minimum_read_it_like_a_grant(
    cost: str, match: str, capped: bool, covered_pays_minimum: bool, r1: int
) -> None:
    rules = with_levers(
        MATCH_RULES,
        {"grants.minimum_capped_at_share": capped, "grants.minimum_when_fully_covered": covered_pays_minimum},
    )
    result = _match(rules, application=app(**TIER_6), cost_override={"amount": cost, "reason": "x"}, match_amount=match)
    assert result.r1 == Decimal(r1)


def test_with_the_minimum_not_after_grants_the_match_lowers_it_dollar_for_dollar() -> None:
    rules = with_lever(MATCH_RULES, "grants.minimum_after_grants", False)
    result = _match(rules, **AT_MINIMUM, ask="1000", match_amount="50")
    assert result.r1 == Decimal(58)  # 108 less the 50 counted, as a grant of 50 does
    assert _match(rules, **AT_MINIMUM, ask="1000", grants_applicable=[_grant("50")]).r1 == Decimal(58)


def test_cost_unknown_pays_the_full_minimum_on_top_of_the_match() -> None:
    result = _match(session_cm_id=1000999, ask="1000", match_amount="500")
    assert (result.r1, result.r1_match, result.total) == (Decimal(108), Decimal(500), Decimal(608))


def test_eligible_2000_asked_1000_with_a_500_match_is_1000_plus_500() -> None:
    result = _match(ask="1000", match_amount="500")
    assert (result.r1_potential, result.r1, result.r1_match, result.r1_bound, result.total) == (
        Decimal(1500),
        Decimal(1000),
        Decimal(500),
        "ask",
        Decimal(1500),
    )


@pytest.mark.parametrize(
    ("request_fields", "match", "r1", "bound"),
    [
        ({"cost_override": COST_1600, "ask": "1000"}, "0", 800, "table"),
        ({"cost_override": COST_1600, "ask": "800"}, "0", 800, "table"),  # an ask equal to eligibility binds nothing
        ({"cost_override": COST_1600, "ask": "1000"}, "500", 300, "match"),
        ({"cost_override": COST_1600, "ask": "1000"}, "692", 108, "match"),  # 800 - 692 = 108: the minimum is the same
        ({"cost_override": COST_1600, "ask": "1000"}, "799", 108, "match"),  # the minimum is paid on top of it
        ({"cost_override": COST_1600, "ask": "1000"}, "801", 108, "match"),
        ({"cost_override": COST_1600, "ask": "299"}, "500", 299, "ask"),
        ({"cost_override": COST_1600, "ask": "300"}, "500", 300, "ask"),  # the ask binds with or without the match
        ({"cost_override": COST_1600, "ask": "301"}, "500", 300, "match"),
        ({"ask": "1000"}, "1000", 1000, "ask"),
        ({"ask": "1000"}, "1001", 999, "match"),
        ({**AT_MINIMUM, "ask": "1000"}, "0", 108, "minimum"),
        ({**AT_MINIMUM, "ask": "1000"}, "107", 108, "minimum"),
        ({**AT_MINIMUM, "ask": "1000"}, "108", 108, "minimum"),
    ],
)
def test_under_dollar_the_regular_part_is_eligibility_less_the_match_floored_at_the_minimum_capped_by_the_ask(
    request_fields: dict[str, Any], match: str, r1: int, bound: str
) -> None:
    eligible = _match(**request_fields).r1_potential
    ask = Decimal(request_fields["ask"])
    assert eligible is not None
    result = _match(**request_fields, match_amount=match)
    assert (result.r1, result.r1_bound, result.r1_match) == (Decimal(r1), bound, Decimal(match))
    assert result.r1 == min(max(eligible - Decimal(match), Decimal(108)), ask)


def test_the_minimum_is_paid_on_top_of_a_small_match_like_a_grant() -> None:
    # A $50 match leaves the full $108 of regular aid, exactly as an outside grant of $50 does (owner, 2026-12-16).
    result = _match(**AT_MINIMUM, ask="1000", match_amount="50")
    assert (result.r1, result.r1_match) == (Decimal(108), Decimal(50))
    assert (result.r1 or 0) + (result.r1_match or 0) == Decimal(158)
    assert _match(**AT_MINIMUM, ask="1000", grants_applicable=[_grant("50")]).r1 == Decimal(108)


def test_a_synagogue_grant_and_a_match_both_offset_round_1() -> None:
    # 50% of 4,000 = 2,000, less the 300 outside grant, less the 500 match.
    result = _match(grants_applicable=[_grant("300")], match_amount="500")
    assert (result.grants_offset, result.r1_potential, result.r1, result.r1_match, result.total) == (
        Decimal(300),
        Decimal(1200),
        Decimal(1200),
        Decimal(500),
        Decimal(1700),
    )
    step = result.step("r1_potential")
    assert (step.inputs["grants"], step.inputs["match"], step.bound) == (Decimal(300), Decimal(500), "match")


@pytest.mark.parametrize(
    ("request_fields", "match", "r1"),
    [
        ({"grants_applicable": [_grant("1000")]}, "500", 1250),  # 50% of (4,000 - 1,000 - 500)
        ({**AT_MINIMUM, "ask": "1000"}, "50", 108),  # 2% of 1,950 = 39, below the full minimum, paid on top
        ({**AT_MINIMUM, "ask": "1000"}, "500", 108),  # 2% of 1,500 = 30, below the full minimum
    ],
)
def test_under_reduce_cost_basis_the_match_follows_the_season_rule(
    request_fields: dict[str, Any], match: str, r1: int
) -> None:
    rules = with_lever(MATCH_RULES, "grants.offset_mode", "reduce_cost_basis")
    result = _match(rules, **request_fields, match_amount=match)
    expected_bound = "match" if r1 == 1250 else "minimum"
    assert (result.r1, result.r1_match, result.r1_bound) == (Decimal(r1), Decimal(match), expected_bound)


@pytest.mark.parametrize(
    ("program_key", "session_cm_id", "r1", "bound"),
    [
        (
            "bmitzvah",
            1000301,
            1500,
            "table",
        ),  # not an offset program: 50% of 3,000, neither the grant nor the match nets
        ("summer", 1000101, 750, "match"),  # an offset program: 50% of (3,000 - 1,000 grant - 500 match)
    ],
)
def test_under_reduce_cost_basis_the_match_nets_the_cost_only_in_a_program_grants_offset(
    program_key: str, session_cm_id: int, r1: int, bound: str
) -> None:
    rules = with_lever(MATCH_RULES, "grants.offset_mode", "reduce_cost_basis")
    result = _match(
        rules,
        program_key=program_key,
        session_cm_id=session_cm_id,
        cost_override={"amount": "3000", "reason": "discount"},
        ask="5000",
        grants_applicable=[_grant("1000")],
        match_amount="500",
    )
    assert (result.cost, result.r1, result.r1_match, result.r1_bound) == (
        Decimal(3000),
        Decimal(r1),
        Decimal(500),
        bound,
    )


@pytest.mark.parametrize(
    ("grant", "match", "r1"), [("30", "20", 58), ("30", "78", 0), ("30", "77", 1), ("0", "50", 58)]
)
def test_when_aid_and_grants_reach_the_minimum_together_the_match_counts_toward_it_too(
    grant: str, match: str, r1: int
) -> None:
    # grants.minimum_after_grants false: aid + outside grants together reach the $108 minimum, and the match joins
    # them. Tier 6 at 2,000: 2% = 40, less the grant and the match, against 108 less both.
    rules = with_lever(MATCH_RULES, "grants.minimum_after_grants", False)
    result = _match(rules, **AT_MINIMUM, ask="1000", grants_applicable=[_grant(grant)], match_amount=match)
    assert (result.r1, result.r1_match, result.r1_bound) == (Decimal(r1), Decimal(match), "match")


@pytest.mark.parametrize(("match", "r1"), [("500", 108), ("108", 108), ("50", 108)])
def test_cost_unknown_with_a_match_is_the_minimum_plus_the_match(match: str, r1: int) -> None:
    result = _match(session_cm_id=1000999, match_amount=match)
    assert (result.status, result.cost, result.r1, result.r1_match, result.r1_bound) == (
        "ok",
        None,
        Decimal(r1),
        Decimal(match),
        "minimum",
    )
    assert result.r1_potential == Decimal(r1)
    assert ("cost_unknown", "warn") in {(i.code, i.severity) for i in result.issues}


@pytest.mark.parametrize(
    "request_fields",
    [
        {},
        {"ask": "1200"},
        {"grants_applicable": [_grant("300")]},
        {**AT_MINIMUM, "ask": "1000"},
        {"session_cm_id": 1000999},
        {"appeal_amount": "5000"},
    ],
)
def test_no_match_prices_round_1_as_before(request_fields: dict[str, Any]) -> None:
    for rules in (fictional_rules(), MATCH_RULES):
        result = _calc(rules, **request_fields, match_amount="0")
        assert result.r1_match == Decimal(0)
        keys = [s.key for s in result.trace]
        assert "r1_match" not in keys
        assert set(result.step("r1_potential").inputs) == {"pct", "cost", "grants", "minimum", "minimum_uncapped"}
        assert set(result.step("r1").inputs) == {"ask", "potential"}
        assert set(result.step("total").inputs) == {"r1", "r2", "r3", "top_up", "discretionary"}
        assert result.r1_bound != "match"
        assert result.step("r1_potential").bound != "match"
        assert result.model_dump() == _calc(rules, **request_fields).model_dump()


def test_the_match_step_follows_round_1_in_the_trace() -> None:
    result = _match(match_amount="500")
    keys = [s.key for s in result.trace]
    assert keys[keys.index("r1") + 1] == "r1_match"
    step = result.step("r1_match")
    assert (step.label, step.value, step.bound) == ("Match", Decimal(500), None)
    assert result.step("r1").value == Decimal(1500)


def test_above_the_income_ceiling_the_family_still_gets_the_match() -> None:
    rules = with_lever(MATCH_RULES, "tiers.income_ceiling", "220000")
    above = app(prior_year_gross="230000", current_year_gross="230000")
    result = _match(rules, application=above, match_amount="500")
    assert (result.r1, result.r1_bound, result.r1_match, result.total) == (
        Decimal(0),
        "income_ceiling",
        Decimal(500),
        Decimal(500),
    )
    keys = [s.key for s in result.trace]
    assert keys[keys.index("r1") + 1] == "r1_match"
    assert _match(rules, application=above).r1_match == Decimal(0)


@pytest.mark.parametrize(
    ("rules", "request_fields"),
    [
        (MATCH_RULES, {"ask": None}),
        (with_lever(MATCH_RULES, "awards.minimum_when_cost_unknown", False), {"session_cm_id": 1000999}),
        (
            with_lever(MATCH_RULES, "awards.minimum_without_table", False),
            {"program_key": "adult_weekend", "session_cm_id": 1000401},
        ),
        (MATCH_RULES, {"program_key": "space_camp"}),
        (MATCH_RULES, {"application": app(prior_year_gross=None, current_year_gross=None)}),
    ],
    ids=["ask_missing", "cost_unknown", "no_table", "unknown_program", "income_missing"],
)
def test_a_round_1_that_needs_input_has_no_match_figure(rules: AidRules, request_fields: dict[str, Any]) -> None:
    result = _match(rules, **request_fields, match_amount="500")
    assert result.status in ("needs_input", "error")
    assert (result.r1, result.r1_match, result.total) == (None, None, None)
    assert "r1_match" not in [s.key for s in result.trace]


def test_the_total_includes_the_match() -> None:
    result = _match(match_amount="500")
    assert (result.r1, result.r1_match, result.total) == (Decimal(1500), Decimal(500), Decimal(2000))
    assert result.step("total").inputs["r1_match"] == Decimal(500)


def test_a_match_known_at_round_1_does_not_shrink_appeal_room() -> None:
    # cap_subtracts_grants false (2027): the cap is 90% of 4,000 less the regular Round 1 only, as for a grant.
    result = _match(appeal_amount="5000", match_amount="500")
    grant = _match(appeal_amount="5000", grants_applicable=[_grant("500")])
    assert (result.r1, result.r2_cap, result.r2, result.total) == (
        Decimal(1500),
        Decimal(2100),
        Decimal(2100),
        Decimal(4100),
    )
    assert (grant.r1, grant.r2_cap) == (result.r1, result.r2_cap)


def test_with_cap_subtracts_grants_the_match_shrinks_the_cap_like_a_grant() -> None:
    rules = with_lever(MATCH_RULES, "round2.cap_subtracts_grants", True)
    result = _match(rules, appeal_amount="5000", match_amount="500")
    grant = _match(rules, appeal_amount="5000", grants_applicable=[_grant("500")])
    assert (result.r1, result.r2_cap, result.r2) == (Decimal(1500), Decimal(1600), Decimal(1600))
    assert grant.r2_cap == result.r2_cap
    both = _match(rules, appeal_amount="5000", match_amount="500", grants_applicable=[_grant("300")])
    assert (both.r1, both.r2_cap) == (Decimal(1200), Decimal(3600 - 1200 - 300 - 500))


def _late_match(rules: AidRules, recorded_at: str | None = BETWEEN, amount: str = "300", **request: Any) -> CalcResult:
    # Tier 2 at 4,000: Round 1 is 2,000 (no match known at Round 1) and the Round 2 cap 90% x 4,000 - 2,000 = 1,600.
    fields = {
        "appeal_amount": "5000",
        "r1_decided_at": R1_DECIDED,
        "late_match": amount,
        "late_match_recorded_at": recorded_at,
        **request,
    }
    return _match(rules, **fields)


def test_a_late_match_comes_off_a_pending_appeal_when_the_season_says_so() -> None:
    on = _late_match(_LATE_MATCH)
    assert (on.r1, on.r1_match, on.r2_cap, on.r2, on.r2_bound, on.total) == (
        Decimal(2000),
        Decimal(0),
        Decimal(1600),
        Decimal(1300),
        "late_grants",
        Decimal(3300),  # the late match itself is not in the calculator's total: pricing carries it
    )
    step = on.step("r2")
    assert (step.inputs["late_grants"], step.inputs["late_match"], step.inputs["before_late_grants"]) == (
        Decimal(300),
        Decimal(300),
        Decimal(1600),
    )
    assert on.step("r2_cap").inputs["late_match"] == Decimal(300)
    off = _late_match(MATCH_RULES)
    assert (off.r2, off.r2_bound) == (Decimal(1600), "cap")
    assert "late_match" not in off.step("r2").inputs
    assert _late_match(_LATE_MATCH, AFTER, r2_decided_at=R2_DECIDED).r2 == Decimal(1600)  # after the appeal decided


@pytest.mark.parametrize(
    ("recorded_at", "r2_decided_at", "r2"),
    [
        (R1_DECIDED, None, 1600),  # recorded with Round 1's decision: not late
        ("2031-03-01T12:00:01Z", None, 1300),
        (R2_DECIDED, R2_DECIDED, 1300),  # recorded with the appeal's decision: counts in it
        ("2031-05-01T12:00:01Z", R2_DECIDED, 1600),
        (None, None, 1600),
    ],
)
def test_a_late_match_counts_only_between_the_two_decisions(
    recorded_at: str | None, r2_decided_at: str | None, r2: int
) -> None:
    assert _late_match(_LATE_MATCH, recorded_at, r2_decided_at=r2_decided_at).r2 == Decimal(r2)


@pytest.mark.parametrize(("amount", "r2"), [("1599", 1), ("1600", 0), ("1601", 0)])
def test_a_late_match_never_takes_round_2_below_zero(amount: str, r2: int) -> None:
    assert _late_match(_LATE_MATCH, amount=amount).r2 == Decimal(r2)


def test_a_late_match_and_a_late_grant_come_off_together() -> None:
    grant = [{"amount": "200", "state": "committed", "recorded_at": BETWEEN}]
    result = _late_match(_LATE_MATCH, grants_applicable=grant)
    assert result.r2 == Decimal(1100)
    step = result.step("r2")
    assert (step.inputs["late_grants"], step.inputs["late_match"]) == (Decimal(500), Decimal(300))


def test_a_late_match_with_a_zero_appeal_stays_bound_by_the_appeal() -> None:
    result = _late_match(_LATE_MATCH, appeal_amount="0")
    assert (result.r2, result.r2_bound) == (Decimal(0), "appeal")
    assert "late_grants" not in result.step("r2").inputs


@pytest.mark.parametrize(
    ("late_setting", "r2_cap", "r2", "bound"), [(False, 1300, 1300, "cap"), (True, 1600, 1300, "late_grants")]
)
def test_with_cap_subtracts_grants_a_late_match_counts_once(
    late_setting: bool, r2_cap: int, r2: int, bound: str
) -> None:
    rules = with_levers(
        MATCH_RULES, {"round2.cap_subtracts_grants": True, "round2.late_grants_lower_appeal": late_setting}
    )
    result = _late_match(rules)
    assert (result.r2_cap, result.r2, result.r2_bound) == (Decimal(r2_cap), Decimal(r2), bound)


def test_a_late_match_in_a_program_grants_do_not_offset_is_untouched() -> None:
    rules = with_lever(_LATE_MATCH, "grants.offset_programs", [])
    assert _late_match(rules).r2 == Decimal(1600)


_FUND = {
    "label": "Named full-cost fund",
    "kind": "full_cost_after_aid",
    "round": 1,
    "allows_appeal": False,
    "counts_toward_budget": False,
}


def test_a_full_cost_type_with_a_match_never_passes_cost() -> None:
    # full_cost: Round 1 is 100% of 4,000 less the 500 match; the top-up brings it to cost plus the 50 extra.
    full = _match(ask="5000", decision_type="full_cost_program", match_amount="500")
    assert (full.r1, full.r1_match, full.top_up, full.total) == (
        Decimal(3500),
        Decimal(500),
        Decimal(50),
        Decimal(4050),
    )
    # full_cost_after_aid on a 3,600 session: Round 1 is 50% = 1,800 less the match; the fund pays what is left.
    rules = with_levers(
        MATCH_RULES, {"awards.decision_types.named_full_cost_fund": _FUND, "cost.tuition.1000102": "3600"}
    )
    fund = _match(rules, ask="2000", decision_type="named_full_cost_fund", match_amount="500")
    assert (fund.r1, fund.r1_match, fund.top_up, fund.total) == (
        Decimal(1300),
        Decimal(500),
        Decimal(1800),
        Decimal(3600),
    )
    # A late match arrives only after Round 1 posted, and a posted Round 1 locks its base and freezes the decision
    # type's top-up (pricing passes r1_locked and locked_top_up with r1_decided_at). The worked-out top-up nets the
    # late match out (3,600 - 1,800 - 300); the posted one stays as it was locked.
    late = _match(
        rules,
        ask="2000",
        decision_type="named_full_cost_fund",
        r1_decided_at=R1_DECIDED,
        r1_locked="1800",
        locked_top_up="1800",
        late_match="300",
        late_match_recorded_at=BETWEEN,
    )
    assert (late.r1, late.top_up) == (Decimal(1800), Decimal(1800))
    assert late.step("top_up").value == Decimal(1500)
    assert late.step("top_up_locked").inputs["worked_out"] == Decimal(1500)
    late_full = _match(
        ask="5000",
        decision_type="full_cost_program",
        r1_decided_at=R1_DECIDED,
        r1_locked="4000",
        locked_top_up="50",
        late_match="20",
        late_match_recorded_at=BETWEEN,
    )
    assert (late_full.r1, late_full.top_up) == (Decimal(4000), Decimal(50))
    assert late_full.step("top_up_locked").inputs["worked_out"] == Decimal(30)  # 4,000 - 20 + 50 - 4,000


def test_the_full_cost_top_up_nets_out_the_match_in_a_program_grants_do_not_offset() -> None:
    # Ungated on purpose: whatever the program, a full-cost type plus the match never passes the cost. B'mitzvah at
    # 3,000 at 100%: Round 1 is the cost less the match (2,500, capped; see below), so the top-up is the 50 extra
    # (3,000 - 500 + 50 - 2,500) and the total is the cost plus the extra.
    result = _match(
        session_cm_id=1000301, program_key="bmitzvah", ask="5000", decision_type="full_cost_program", match_amount="500"
    )
    assert (result.r1, result.r1_match, result.top_up, result.total) == (
        Decimal(2500),
        Decimal(500),
        Decimal(50),
        Decimal(3050),
    )


_BMITZVAH_FULL: dict[str, Any] = {
    "session_cm_id": 1000301,
    "program_key": "bmitzvah",  # 3,000, outside grants.offset_programs
    "ask": "5000",
    "decision_type": "full_cost_program",
}


def test_a_full_cost_round_1_outside_the_offset_is_capped_at_the_cost_with_the_match() -> None:
    # Owner 2026-12-09 ("cap it"): 3,000 cost + 500 match is regular 2,500 + match 500 = 3,000, not 3,500.
    result = _match(**_BMITZVAH_FULL, match_amount="500")
    assert (result.r1_potential, result.r1, result.r1_match) == (Decimal(2500), Decimal(2500), Decimal(500))
    assert result.r1 is not None
    assert result.r1 + (result.r1_match or 0) == result.cost
    assert result.r1_bound == "match"


@pytest.mark.parametrize(("match", "regular"), [("1", 2999), ("3000", 0), ("3500", 0)])
def test_the_full_cost_cap_at_the_cost_floors_at_zero_and_binds_at_the_edge(match: str, regular: int) -> None:
    result = _match(**_BMITZVAH_FULL, match_amount=match)
    assert (result.r1_potential, result.r1) == (Decimal(regular), Decimal(regular))


def test_a_full_cost_round_1_with_no_match_outside_the_offset_pays_the_cost() -> None:
    result = _match(**_BMITZVAH_FULL, match_amount="0")
    assert (result.r1_potential, result.r1, result.r1_bound) == (Decimal(3000), Decimal(3000), "full_cost")


def test_a_table_round_1_with_a_match_outside_the_offset_is_not_capped() -> None:
    # Control: no full_cost, so the table's 50% of 3,000 stands beside the match.
    result = _match(session_cm_id=1000301, program_key="bmitzvah", ask="5000", match_amount="500")
    assert (result.r1_potential, result.r1, result.r1_match) == (Decimal(1500), Decimal(1500), Decimal(500))


@pytest.mark.parametrize(("match", "regular"), [("2000", 1000), ("2600", 400), ("3500", 0)])
def test_a_table_round_1_outside_the_offset_is_capped_at_the_cost_with_the_match(match: str, regular: int) -> None:
    # Owner 2026-12-09 ("apply the full cost cap fix"): every Round 1 outside the grants offset, not only full cost.
    # The table's 50% of 3,000 is 1,500; with a 2,000 match regular + match would be 3,500, so the match comes off the
    # regular part: 1,000 + 2,000 = the cost. The floor is 0.
    result = _match(session_cm_id=1000301, program_key="bmitzvah", ask="5000", match_amount=match)
    assert (result.r1_potential, result.r1, result.r1_match) == (Decimal(regular), Decimal(regular), Decimal(match))
    assert result.r1_bound == "match"


def test_a_table_round_1_with_a_match_that_exactly_fills_the_cost_is_not_cut() -> None:
    # The edge: 1,500 table + 1,500 match = 3,000, the cost. The cap binds nothing.
    result = _match(session_cm_id=1000301, program_key="bmitzvah", ask="5000", match_amount="1500")
    assert (result.r1_potential, result.r1, result.r1_match, result.r1_bound) == (
        Decimal(1500),
        Decimal(1500),
        Decimal(1500),
        "table",
    )


def test_with_no_match_the_full_cost_cap_leaves_the_seasons_minimum_alone() -> None:
    # The cap is only for a match (owner 2026-12-09). A season that does not cap the minimum at the family's share pays
    # its 108 minimum on a 50 full-cost Round 1; with no match there is nothing to cap, so it stays 108, not 50.
    rules = with_lever(MATCH_RULES, "grants.minimum_capped_at_share", False)
    result = _match(rules, **_BMITZVAH_FULL, cost_override={"amount": "50", "reason": "discount"}, match_amount="0")
    assert (result.cost, result.r1_potential) == (Decimal(50), Decimal(108))


# --- the match offsets only where grants offset; the minimum counts it everywhere ---------------------------------

BMITZVAH: dict[str, Any] = {"session_cm_id": 1000301, "program_key": "bmitzvah"}  # 3,000; not an offset program
ADULT_MINIMUM: dict[str, Any] = {"session_cm_id": 1000401, "program_key": "adult_weekend"}  # no table: the minimum


@pytest.mark.parametrize(
    ("request_fields", "match", "r1", "bound"),
    [
        (BMITZVAH, "500", 1500, "table"),  # 50% of 3,000, not lowered: the match does not offset here
        ({"cost_override": {"amount": "3000", "reason": "discount"}}, "500", 1000, "match"),  # summer: it does
        (ADULT_MINIMUM, "500", 108, "minimum"),  # eligible only for the minimum, paid on top of the match
        (ADULT_MINIMUM, "108", 108, "minimum"),
        (ADULT_MINIMUM, "107", 108, "minimum"),
        ({**BMITZVAH, "application": app(**TIER_6)}, "50", 108, "minimum"),  # the full minimum beats 2% = 60
        ({**BMITZVAH, "application": app(**TIER_6)}, "10", 108, "minimum"),
        ({**BMITZVAH, "session_cm_id": 1000999}, "50", 108, "minimum"),  # cost unknown: the minimum, plus the match
    ],
)
def test_the_match_offsets_only_where_grants_offset_and_the_minimum_is_paid_on_top_of_it(
    request_fields: dict[str, Any], match: str, r1: int, bound: str
) -> None:
    result = _match(**request_fields, match_amount=match)
    assert (result.r1, result.r1_bound, result.r1_match) == (Decimal(r1), bound, Decimal(match))
    assert result.total == Decimal(r1) + Decimal(match)


def test_where_grants_do_not_offset_the_match_does_not_shrink_the_appeal_cap() -> None:
    # cap_subtracts_grants on. B'mitzvah: 90% of 3,000 less Round 1's 1,500, and no match subtracted.
    rules = with_lever(MATCH_RULES, "round2.cap_subtracts_grants", True)
    result = _match(rules, **BMITZVAH, appeal_amount="5000", match_amount="500")
    assert (result.r1, result.r2_cap, result.r2) == (Decimal(1500), Decimal(1200), Decimal(1200))
    summer = _match(
        rules, cost_override={"amount": "3000", "reason": "discount"}, appeal_amount="5000", match_amount="500"
    )
    assert (summer.r1, summer.r2_cap) == (Decimal(1000), Decimal(2700 - 1000 - 500))


@pytest.mark.parametrize(("program", "r2"), [("bmitzvah", 900), ("summer", 900)])
def test_the_total_cap_counts_the_match_only_where_grants_offset(program: str, r2: int) -> None:
    # 80% of 3,000 = 2,400. B'mitzvah: Round 1 1,500 and no match in the limit: 900 (were the match counted, 400).
    # Summer at 3,000: Round 1 1,000 (the match offset it) and the match in the limit: 2,400 - 500 - 1,000 = 900.
    rules = with_lever(MATCH_RULES, "round2.total_cap", {"pct_of_cost": "80", "include_grants": True})
    fields: dict[str, Any] = (
        BMITZVAH if program == "bmitzvah" else {"cost_override": {"amount": "3000", "reason": "discount"}}
    )
    assert _match(rules, **fields, appeal_amount="5000", match_amount="500").r2 == Decimal(r2)


@pytest.mark.parametrize(("include_grants", "r2"), [(True, 1200), (False, 1700)])
def test_the_total_cap_treats_the_match_as_a_grant(include_grants: bool, r2: int) -> None:
    # 80% of 4,000 = 3,200; Round 1 is 1,500 regular. Counting the match as a grant leaves 3,200 - 500 - 1,500.
    rules = with_lever(MATCH_RULES, "round2.total_cap", {"pct_of_cost": "80", "include_grants": include_grants})
    result = _match(rules, appeal_amount="5000", match_amount="500")
    grant = _match(rules, appeal_amount="5000", grants_applicable=[_grant("500")])
    assert (result.r1, result.r2) == (Decimal(1500), Decimal(r2))
    assert grant.r2 == result.r2


@pytest.mark.parametrize(("include_grants", "r2"), [(True, 900), (False, 1200)])
def test_the_total_cap_counts_a_late_match_like_a_late_grant(include_grants: bool, r2: int) -> None:
    # Round 1 is 2,000; 3,200 - 2,000 = 1,200 of room, less the 300 late match when grants count.
    rules = with_lever(MATCH_RULES, "round2.total_cap", {"pct_of_cost": "80", "include_grants": include_grants})
    assert _late_match(rules).r2 == Decimal(r2)


# ---- mutation gate: the trace steps the match work touched, and the potential's own branches ----

ZERO_DEC = Decimal(0)


def test_the_trace_steps_carry_the_values_the_result_reports() -> None:
    result = _match(cost_override=COST_1600, ask="1000", match_amount="500")
    assert result.step("r1_potential").value == result.r1_potential == Decimal(300)
    assert result.step("total").value == result.total == Decimal(800)


def test_the_round_2_cap_step_carries_its_value_and_what_bound_it() -> None:
    result = _match(appeal_amount="5000")
    assert (result.step("r2_cap").value, result.step("r2_cap").bound) == (result.r2_cap, "cap")
    by_ask = _match(with_lever(MATCH_RULES, "round2.cap_by_original_ask", True), appeal_amount="5000", ask="2500")
    assert (by_ask.step("r2_cap").value, by_ask.step("r2_cap").bound) == (Decimal(500), "original_ask")


def test_a_fully_covered_cost_of_zero_needs_a_grant_to_be_covered() -> None:
    """No grants is never 'fully covered', even against a $0 cost: the minimum still applies."""
    rules = with_lever(MATCH_RULES, "grants.minimum_capped_at_share", False)
    assert engine._potential(rules, Decimal(50), ZERO_DEC, ZERO_DEC, ZERO_DEC, ZERO_DEC)[1] == Decimal(108)


def test_a_grant_of_a_dollar_that_covers_the_cost_is_fully_covered() -> None:
    rules = with_lever(MATCH_RULES, "grants.minimum_capped_at_share", False)
    one = Decimal(1)
    assert engine._potential(rules, Decimal(50), one, one, ZERO_DEC, ZERO_DEC)[1] == ZERO_DEC


def test_without_minimum_after_grants_the_percentage_of_cost_can_beat_the_minimum_less_grants() -> None:
    rules = with_lever(MATCH_RULES, "grants.minimum_after_grants", False)
    before, potential, _ = engine._potential(rules, Decimal(50), Decimal(1600), ZERO_DEC, ZERO_DEC, ZERO_DEC)
    assert (before, potential) == (Decimal(800), Decimal(800))
