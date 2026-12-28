"""A request's rounds priced now (sub-project 10a). Fictional rules and inputs throughout.

The fixture's default request: tier 2, cost 4,000, asking 4,000. Round 1 = 3,000, and Round 2's cap
is 3,600 less Round 1. Round 3 needs a Round 2 ask and a statement of need; its maximum is 1,500."""

from dataclasses import replace
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any

from bunking.financial_aid.calculator import CalcIssue, GrantInput
from bunking.financial_aid.decisions import RoundState
from bunking.financial_aid.decisions.budget import season_budget
from bunking.financial_aid.decisions.pricing import (
    RequestToPrice,
    lock_snapshot,
    posted_view,
    price_request,
    request_inputs,
)
from bunking.financial_aid.decisions.rounds import PRICED_AS_OF
from bunking.financial_aid.money import ZERO
from bunking.financial_aid.rules.schema import DecisionType
from tests.unit.bunking.financial_aid.fixtures import (
    COST_1600,
    MATCH_RULES,
    app,
    fictional_rules,
    req,
    with_lever,
    with_levers,
)
from tests.unit.bunking.financial_aid.test_decision_types import _fund_rules

RULES = fictional_rules()
T0 = datetime(2031, 3, 9, 17, 0, tzinfo=UTC)
POSTED_R1 = RoundState(
    round=1,
    posted=True,
    locked_amount=Decimal(3000),
    locked_at=T0,
    snapshot={"pool": "camp_pool", "counts_toward_budget": True},
)
APPEAL = RoundState(round=2, ask=Decimal(99999))
ROUND3 = RoundState(
    round=3, ask=Decimal(900), statement_of_need="A job was lost", award=Decimal(400), approval="pending"
)


def item(**overrides: Any) -> RequestToPrice:
    fields: dict[str, Any] = {
        "request_id": "req-emma",
        "household_cm_id": 1000001,
        "live": True,
        "application": app(),
        "request": req(),
        "blocked": "",
        "issues": (),
        "rounds": {},
        "r1_ask": Decimal(4000),
    }
    return RequestToPrice(**{**fields, **overrides})


def test_a_new_request_needs_its_round_1_offer() -> None:
    priced = price_request(item(), RULES)
    assert [v.round for v in priced.rounds] == [1]
    r1 = priced.view(1)
    assert r1 is not None
    assert (r1.status, r1.decided, r1.ask, r1.pool, r1.counts_toward_budget) == (
        "needs_offer",
        Decimal(3000),
        Decimal(4000),
        "camp_pool",
        True,
    )


def test_an_appeal_ask_prices_round_2() -> None:
    r2 = price_request(item(rounds={1: POSTED_R1, 2: APPEAL}), RULES).view(2)
    assert r2 is not None
    assert (r2.status, r2.ask, r2.decided) == ("needs_offer", Decimal(99999), Decimal(600))


def test_a_posted_round_1_stands_as_locked_with_no_would_change_figure_and_round_2_builds_on_the_lock() -> None:
    """Owner 2026-10-05: posted rounds are history; a later rules change flows into the next round, never into a
    "would change by" figure on the posted one."""
    rules = with_lever(RULES, "award_tables.camp.tiers.2.r1_pct", "80")
    priced = price_request(item(rounds={1: POSTED_R1, 2: APPEAL}), rules)
    r1, r2 = priced.view(1), priced.view(2)
    assert r1 is not None
    assert r2 is not None
    assert (r1.status, r1.locked, r1.decided) == ("posted", Decimal(3000), Decimal(3000))
    assert not hasattr(r1, "would_change_by")
    assert r2.decided == Decimal(600)  # 3,600 less the locked 3,000, not less the 3,200 it would be now


def test_round_1_s_decision_time_is_this_requests_own_lock() -> None:
    priced = price_request(item(rounds={1: POSTED_R1}), RULES)
    assert priced.inputs is not None
    assert priced.inputs.r1_decided_at == T0


def test_each_round_was_decided_when_its_lock_was_priced() -> None:
    """Both rounds: an earlier day's price where the lock names one, else the tick's own time; none until posted."""
    r1_day, r2_day = T0 - timedelta(days=9), T0 - timedelta(days=2)
    posted2 = replace(APPEAL, posted=True, locked_amount=Decimal(600), locked_at=T0, snapshot={})

    def decided(first: RoundState, second: RoundState) -> tuple[datetime | None, datetime | None]:
        inputs = request_inputs(item(rounds={1: first, 2: second}), RULES)
        return inputs.r1_decided_at, inputs.r2_decided_at

    def on(state: RoundState, day: datetime) -> RoundState:
        return replace(state, snapshot={**(state.snapshot or {}), PRICED_AS_OF: day.isoformat()})

    assert decided(on(POSTED_R1, r1_day), on(posted2, r2_day)) == (r1_day, r2_day)
    assert decided(POSTED_R1, posted2) == (T0, T0)
    assert decided(POSTED_R1, APPEAL) == (T0, None)


def test_a_hold_stops_the_offer_until_it_is_released() -> None:
    hold = CalcIssue(code="placeholder_income", severity="hold", message="Placeholder income")
    held = price_request(item(issues=(hold,)), RULES)
    r1 = held.view(1)
    assert r1 is not None
    assert r1.status == "held"
    assert [h.code for h in held.holds] == ["placeholder_income"]
    released = price_request(item(issues=(hold,), released_holds=frozenset({"placeholder_income"})), RULES).view(1)
    assert released is not None
    assert released.status == "needs_offer"


def test_a_request_the_calculator_cannot_price_is_held_with_the_reason() -> None:
    priced = price_request(item(application=app(prior_year_gross=None, current_year_gross=None)), RULES)
    r1 = priced.view(1)
    assert r1 is not None
    assert (r1.status, r1.decided) == ("held", None)
    assert "income_missing" in {h.code for h in priced.holds}


def test_an_unsettled_income_conflict_is_one_hold_not_two() -> None:
    """The conflict leaves the household with no adjusted income, so the calculator also says income_missing. That is
    the same root cause: only the conflict hold shows, and it clears when staff enter the income to use."""
    conflict = CalcIssue(code="household_income_conflict", severity="hold", message="The applications differ")
    priced = price_request(
        item(application=app(prior_year_gross=None, current_year_gross=None), issues=(conflict,)), RULES
    )
    assert [h.code for h in priced.holds] == ["household_income_conflict"]
    r1 = priced.view(1)
    assert r1 is not None
    assert (r1.status, r1.decided) == ("held", None)  # held either way: nothing is priced from a missing income


def test_a_released_income_conflict_lets_the_missing_income_show_again() -> None:
    """Only a conflict still holding explains the missing figure: if the conflict were released, a request with no
    income is stopped by income_missing itself, and that reason must not be hidden. Staff cannot release the conflict
    today (it is UNRELEASABLE in holds.py, so with_holds never passes it); this pins that the filter follows the hold
    test, should that change."""
    conflict = CalcIssue(code="household_income_conflict", severity="hold", message="The applications differ")
    priced = price_request(
        item(
            application=app(prior_year_gross=None, current_year_gross=None),
            issues=(conflict,),
            released_holds=frozenset({"household_income_conflict"}),
        ),
        RULES,
    )
    assert [h.code for h in priced.holds] == ["income_missing"]


def test_a_warning_level_income_conflict_does_not_hide_the_missing_income() -> None:
    conflict = CalcIssue(code="household_income_conflict", severity="warn", message="The applications differ")
    priced = price_request(
        item(application=app(prior_year_gross=None, current_year_gross=None), issues=(conflict,)), RULES
    )
    assert "income_missing" in {h.code for h in priced.holds}


def test_a_season_with_no_approved_rules_holds_every_request() -> None:
    priced = price_request(item(), None)
    r1 = priced.view(1)
    assert r1 is not None
    assert r1.status == "held"
    assert [h.code for h in priced.holds] == ["no_approved_rules"]


def test_a_request_intake_could_not_convert_is_held_with_intakes_reason() -> None:
    priced = price_request(item(request=None, blocked="the session is unmatched"), RULES)
    r1 = priced.view(1)
    assert r1 is not None
    assert r1.status == "held"
    assert [(h.code, h.message) for h in priced.holds] == [("not_priceable", "the session is unmatched")]


def test_a_round_3_amount_above_the_limit_is_pending_approval_at_its_keyed_amount() -> None:
    rounds: dict[int, RoundState] = {1: POSTED_R1, 2: APPEAL, 3: ROUND3}
    r3 = price_request(item(rounds=rounds), RULES).view(3)
    assert r3 is not None
    assert (r3.status, r3.pending) == ("pending_approval", Decimal(400))
    approved = price_request(item(rounds={**rounds, 3: replace(ROUND3, approval="approved")}), RULES).view(3)
    assert approved is not None
    assert (approved.status, approved.decided) == ("needs_offer", Decimal(400))
    refused = price_request(item(rounds={**rounds, 3: replace(ROUND3, approval="refused")}), RULES).view(3)
    assert refused is not None
    assert (refused.status, refused.decided) == ("refused", None)


def test_a_round_3_ask_with_no_amount_yet_is_not_decided() -> None:
    asked = RoundState(round=3, ask=Decimal(500), statement_of_need="A job was lost")
    r3 = price_request(item(rounds={1: POSTED_R1, 2: APPEAL, 3: asked}), RULES).view(3)
    assert r3 is not None
    assert (r3.status, r3.decided) == ("not_decided", None)


def test_discretionary_money_joins_its_decision_types_round() -> None:
    state = RoundState(round=3, discretionary=Decimal(250), discretionary_type="discretionary")
    priced = price_request(item(rounds={3: state}), RULES)
    r1, r3 = priced.view(1), priced.view(3)
    assert r1 is not None
    assert r3 is not None
    assert (r1.decided, r3.decided, r3.counts_toward_budget) == (Decimal(3000), Decimal(250), True)


def test_a_decision_types_round_and_budget_flag_are_rules_settings() -> None:
    rules = with_levers(
        RULES,
        {
            "awards.decision_types.discretionary.round": 2,
            "awards.decision_types.discretionary.counts_toward_budget": False,
        },
    )
    state = RoundState(round=2, discretionary=Decimal(250), discretionary_type="discretionary")
    r2 = price_request(item(rounds={2: state}), rules).view(2)
    assert r2 is not None
    assert (r2.decided, r2.counts_toward_budget) == (Decimal(250), False)


def test_outside_grants_reach_the_calculator_and_incentives_never_do() -> None:
    priced = price_request(item(grants=(GrantInput(amount=Decimal(500), state="committed"),)), RULES)
    r1 = priced.view(1)
    assert r1 is not None
    assert r1.decided == Decimal(2500)
    assert priced.inputs is not None
    assert priced.inputs.incentives == []


def test_a_family_camp_grant_counts_toward_never_above_cost_on_the_family_camp_request() -> None:
    # Family camp: 2 people x 600 = 1,200; Round 1 = 75% = 900. Grants don't offset family camp in
    # this season, but a grant known at the offer still counts toward never-above-cost.
    family = req(
        person_cm_id=None, session_cm_id=1000201, program_key="family_camp", headcount={"standard": 2}, ask="1200"
    )
    alone = price_request(item(request=family), RULES).view(1)
    assert alone is not None
    assert alone.status == "needs_offer"
    granted = price_request(item(request=family, grants=(GrantInput(amount=Decimal(500), state="committed"),)), RULES)
    assert "award_above_cost" in {h.code for h in granted.holds}


def test_a_withdrawn_request_keeps_its_posted_round_in_its_locked_pool() -> None:
    posted = replace(POSTED_R1, snapshot={"pool": "bmitzvah_pool", "counts_toward_budget": True})
    priced = price_request(item(live=False, request=None, blocked="withdrawn", rounds={1: posted, 2: APPEAL}), RULES)
    assert [(v.round, v.status, v.pool, v.locked) for v in priced.rounds] == [
        (1, "posted", "bmitzvah_pool", Decimal(3000))
    ]
    assert priced.holds == ()


def test_the_lock_snapshot_carries_the_receipt_and_where_it_counts() -> None:
    snapshot = lock_snapshot(price_request(item(), RULES), 1, rules_version=3)
    assert (snapshot["decided"], snapshot["pool"], snapshot["rules_version"], snapshot["program_key"]) == (
        "3000",
        "camp_pool",
        3,
        "summer",
    )
    assert snapshot["counts_toward_budget"] is True
    assert snapshot["result"]["r1"] == "3000"


def test_posting_a_round_that_carries_discretionary_money_does_not_count_it_twice() -> None:
    rules = with_lever(RULES, "awards.decision_types.discretionary.round", 2)
    keyed = RoundState(round=2, ask=Decimal(99999), discretionary=Decimal(250), discretionary_type="discretionary")
    before = price_request(item(rounds={1: POSTED_R1, 2: keyed}), rules)
    r2 = before.view(2)
    assert r2 is not None
    assert (r2.status, r2.decided) == ("needs_offer", Decimal(850))
    assert before.result is not None
    assert before.result.total == Decimal(3850)
    snapshot = lock_snapshot(before, 2, rules_version=1)
    posted = replace(keyed, posted=True, locked_amount=Decimal(850), locked_at=T0, snapshot=snapshot)
    after = price_request(item(rounds={1: POSTED_R1, 2: posted}), rules)
    assert after.result is not None
    assert after.result.total == Decimal(3850)
    assert after.holds == ()
    r2_after = after.view(2)
    assert r2_after is not None
    assert r2_after.decided == Decimal(850)


def test_a_held_or_pending_round_reports_no_decided_amount() -> None:
    hold = CalcIssue(code="placeholder_income", severity="hold", message="Placeholder income")
    r1 = price_request(item(issues=(hold,)), RULES).view(1)
    assert r1 is not None
    assert (r1.status, r1.decided) == ("held", None)
    rounds: dict[int, RoundState] = {1: POSTED_R1, 2: APPEAL, 3: ROUND3}
    r3 = price_request(item(rounds=rounds), RULES).view(3)
    assert r3 is not None
    assert (r3.status, r3.decided, r3.pending) == ("pending_approval", None, Decimal(400))


def test_extra_is_the_decision_types_own_money_inside_an_unposted_round() -> None:
    rules = with_lever(RULES, "awards.decision_types.discretionary.round", 2)
    keyed = RoundState(round=2, ask=Decimal(99999), discretionary=Decimal(250), discretionary_type="discretionary")
    priced = price_request(item(rounds={1: POSTED_R1, 2: keyed}), rules)
    r1, r2 = priced.view(1), priced.view(2)
    assert r1 is not None
    assert r2 is not None
    assert (r1.extra, r2.extra, r2.decided) == (Decimal(0), Decimal(250), Decimal(850))


def test_extra_of_a_posted_round_is_what_its_lock_snapshot_recorded() -> None:
    rules = with_lever(RULES, "awards.decision_types.discretionary.round", 2)
    snapshot = {
        "pool": "camp_pool",
        "counts_toward_budget": True,
        "decision_type": "discretionary",
        "decision_round": 2,
        "top_up": "0",
        "discretionary": "250",
    }
    keyed = RoundState(round=2, ask=Decimal(99999), discretionary=Decimal(250), discretionary_type="discretionary")
    posted = replace(keyed, posted=True, locked_amount=Decimal(850), locked_at=T0, snapshot=snapshot)
    r2 = price_request(item(rounds={1: POSTED_R1, 2: posted}), rules).view(2)
    assert r2 is not None
    assert r2.extra == Decimal(250)
    bare = replace(posted, snapshot={"pool": "camp_pool", "counts_toward_budget": True})
    r2_bare = price_request(item(rounds={1: POSTED_R1, 2: bare}), rules).view(2)
    assert r2_bare is not None
    assert r2_bare.extra == Decimal(0)


def _legacy_round_2(snapshot: dict[str, Any] | None) -> tuple[Any, ...]:
    """Round 1 posted at 3000, then Round 2 (appeal plus 250 discretionary) posted at 850 with a
    snapshot from before `decision_round` existed, or none at all."""
    rules = with_lever(RULES, "awards.decision_types.discretionary.round", 2)
    keyed = RoundState(round=2, ask=Decimal(99999), discretionary=Decimal(250), discretionary_type="discretionary")
    posted = replace(keyed, posted=True, locked_amount=Decimal(850), locked_at=T0, snapshot=snapshot)
    priced = price_request(item(rounds={1: POSTED_R1, 2: posted}), rules)
    r2 = priced.view(2)
    assert priced.result is not None
    assert r2 is not None
    return priced.result.total, tuple(h.code for h in priced.holds), r2.locked


def test_a_lock_snapshot_from_before_decision_round_still_folds_the_money_into_its_locked_amount() -> None:
    old_shape = {"pool": "camp_pool", "counts_toward_budget": True}
    assert _legacy_round_2(old_shape) == (Decimal(3850), (), Decimal(850))


def test_a_posted_round_with_no_snapshot_folds_the_money_into_its_locked_amount() -> None:
    assert _legacy_round_2(None) == (Decimal(3850), (), Decimal(850))


def _post(priced_before: Any, state: RoundState, n: int) -> RoundState:
    """Round n ticked Posted at its decided amount, with the snapshot the tick stores."""
    view = priced_before.view(n)
    assert view is not None
    assert view.decided is not None
    snapshot = lock_snapshot(priced_before, n, rules_version=1)
    return replace(state, posted=True, locked_amount=view.decided, locked_at=T0, snapshot=snapshot)


def test_posting_round_1_with_its_discretionary_money_leaves_round_2_s_cap_as_it_was() -> None:
    # The 2026 definition: top-ups and discretionary money sit outside the caps, posted or not.
    rules = with_lever(RULES, "awards.decision_types.discretionary.round", 1)
    keyed = RoundState(round=1, discretionary=Decimal(250), discretionary_type="discretionary")
    before = price_request(item(rounds={1: keyed, 2: APPEAL}), rules)
    r1, r2 = before.view(1), before.view(2)
    assert r1 is not None
    assert r2 is not None
    assert before.result is not None
    assert (r1.decided, r2.decided, before.result.total) == (Decimal(3250), Decimal(600), Decimal(3850))
    after = price_request(item(rounds={1: _post(before, keyed, 1), 2: APPEAL}), rules)
    r1_after, r2_after = after.view(1), after.view(2)
    assert r1_after is not None
    assert r2_after is not None
    assert after.result is not None
    assert (r1_after.locked, r1_after.extra) == (Decimal(3250), Decimal(250))
    assert (r2_after.decided, after.result.total) == (Decimal(600), Decimal(3850))
    assert after.holds == ()


def test_the_lock_snapshot_records_the_decision_money_it_locked() -> None:
    rules = with_lever(RULES, "awards.decision_types.discretionary.round", 2)
    keyed = RoundState(round=2, ask=Decimal(99999), discretionary=Decimal(250), discretionary_type="discretionary")
    priced = price_request(item(rounds={1: POSTED_R1, 2: keyed}), rules)
    snapshot = lock_snapshot(priced, 2, rules_version=1)
    assert (snapshot["decision_type"], snapshot["decision_round"], snapshot["top_up"], snapshot["discretionary"]) == (
        "discretionary",
        2,
        "0",
        "250",
    )
    plain = lock_snapshot(price_request(item(), RULES), 1, rules_version=1)
    assert (plain["decision_type"], plain["decision_round"], plain["top_up"], plain["discretionary"]) == (
        None,
        None,
        "0",
        "0",
    )


def test_moving_a_decision_type_to_another_round_after_posting_moves_no_posted_money() -> None:
    rules = with_levers(
        RULES,
        {
            "awards.decision_types.discretionary.round": 1,
            "awards.decision_types.discretionary.counts_toward_budget": False,
        },
    )
    keyed = RoundState(round=1, discretionary=Decimal(250), discretionary_type="discretionary")
    posted = {1: _post(price_request(item(rounds={1: keyed, 2: APPEAL}), rules), keyed, 1), 2: APPEAL}

    def figures(season_rules: Any) -> tuple[Any, ...]:
        priced = price_request(item(rounds=posted), season_rules)
        total = season_budget([priced], season_rules, outside_grants={}).total
        r1, r2 = priced.view(1), priced.view(2)
        assert r1 is not None
        assert r2 is not None
        return (total.total.posted, total.below.outside_budget, r1.extra, r2.decided)

    assert figures(rules) == (Decimal(0), Decimal(3250), Decimal(250), Decimal(600))
    moved = with_lever(rules, "awards.decision_types.discretionary.round", 2)
    assert figures(moved) == figures(rules)


def test_the_round_carrying_a_named_decision_names_its_type() -> None:
    keyed = RoundState(round=3, discretionary=Decimal(250), discretionary_type="discretionary")
    priced = price_request(item(rounds={3: keyed}), RULES)
    assert [(v.round, v.decision_type) for v in priced.rounds] == [(1, None), (3, "discretionary")]
    assert all(v.decision_type is None for v in price_request(item(), RULES).rounds)


RETIRED = RoundState(
    round=2,
    posted=True,
    locked_amount=Decimal(650),
    locked_at=T0,
    snapshot={
        "pool": "camp_pool",
        "counts_toward_budget": True,
        "decision_type": "retired_program",
        "decision_round": 2,
        "top_up": "250",
        "discretionary": "0",
    },
)


def test_a_posted_round_keeps_the_type_its_lock_recorded_after_the_rules_drop_it() -> None:
    """Decision 12, D43: the lock's snapshot names the type, so a later rules version can't move posted money."""
    view = posted_view(RETIRED, None, None, "camp_pool")
    assert (view.decision_type, view.extra) == ("retired_program", Decimal(250))
    other = replace(RETIRED, snapshot={**(RETIRED.snapshot or {}), "decision_round": 3})
    assert posted_view(other, None, None, "camp_pool").decision_type is None  # the type's money sits in Round 3


def test_a_lock_without_decision_round_takes_the_rules_type_only_for_its_own_round() -> None:
    """The fallback for an older lock: the rules' type when it sits in this round, else no type."""
    decision = RULES.awards.decision_types["discretionary"]
    old = RoundState(
        round=decision.round,
        posted=True,
        locked_amount=Decimal(650),
        locked_at=T0,
        snapshot={"pool": "camp_pool", "counts_toward_budget": True},
    )
    here = posted_view(old, decision, None, "camp_pool", decision_key="discretionary")
    assert here.decision_type == "discretionary"
    elsewhere = posted_view(
        replace(old, round=decision.round + 1), decision, None, "camp_pool", decision_key="discretionary"
    )
    assert elsewhere.decision_type is None
    assert posted_view(old, None, None, "camp_pool", decision_key="discretionary").decision_type is None


def test_a_posted_fund_round_reads_extra_outside_from_its_kind_when_the_lock_predates_it() -> None:
    fund = DecisionType(
        label="Named full-cost fund",
        kind="full_cost_after_aid",
        round=1,
        allows_appeal=False,
        counts_toward_budget=False,
    )
    state = RoundState(round=1, posted=True, locked_amount=Decimal(3600), locked_at=T0, snapshot={"pool": "camp_pool"})
    assert posted_view(state, fund, None, "camp_pool").extra_outside is True


def test_a_live_request_decided_on_the_fund_prices_its_round_as_extra_outside() -> None:
    """Regression guard. A $2,000 camp award on a $3,600 session leaves $1,600 for the named full-cost fund: the live
    round carries that remainder as `extra`, flagged `extra_outside`, and the lock snapshot records the flag."""
    keyed = RoundState(round=1, discretionary_type="named_full_cost_fund")
    fund_request = item(
        r1_ask=Decimal(2000), request=req(ask="2000", decision_type="named_full_cost_fund"), rounds={1: keyed}
    )
    priced = price_request(fund_request, _fund_rules())
    r1 = priced.view(1)
    assert r1 is not None
    assert (r1.extra_outside, r1.extra, r1.decided) == (True, Decimal(1600), Decimal(3600))
    assert lock_snapshot(priced, 1, 1)["extra_outside"] is True


# --- OD-30 A (owner 2026-12-08): the forms-disagree check skips a request with no open round -------------------

ANSWER_CONFLICT = CalcIssue(code="household_answer_conflict", severity="hold", message="Forms disagree", step="quality")


def _hold_codes(**overrides: Any) -> set[str]:
    return {h.code for h in price_request(item(issues=(ANSWER_CONFLICT,), **overrides), RULES).holds}


def test_forms_disagree_does_not_hold_a_request_whose_every_round_is_posted() -> None:
    assert "household_answer_conflict" not in _hold_codes(rounds={1: POSTED_R1})
    posted_r2 = replace(APPEAL, posted=True, locked_amount=Decimal(600), locked_at=T0, snapshot={"pool": "camp_pool"})
    assert "household_answer_conflict" not in _hold_codes(rounds={1: POSTED_R1, 2: posted_r2})


def test_forms_disagree_still_holds_a_request_with_an_unposted_round() -> None:
    assert "household_answer_conflict" in _hold_codes(rounds={1: POSTED_R1, 2: APPEAL})  # an appeal added now
    assert "household_answer_conflict" in _hold_codes()  # nothing posted yet (a 2027 request)


def test_other_holds_still_hold_a_fully_posted_request() -> None:
    other = CalcIssue(code="placeholder_income", severity="hold", message="x", step="quality")
    held = price_request(item(issues=(ANSWER_CONFLICT, other), rounds={1: POSTED_R1}), RULES).holds
    assert {h.code for h in held} == {"placeholder_income"}


def test_forms_disagree_as_a_note_stays_on_a_fully_posted_request() -> None:
    # OD-30 A lifts the HOLD only. When finance has made the check a note, the note still shows.
    note = CalcIssue(code="household_answer_conflict", severity="warn", message="Forms disagree", step="quality")
    priced = price_request(item(issues=(note,), rounds={1: POSTED_R1}), RULES)
    assert [n.code for n in priced.notes] == ["household_answer_conflict"]


# --- the camp's match is part of Round 1 (Round 1 = regular aid + match) ------------------------------------------

MATCH_REQ = {"cost_override": COST_1600, "ask": "1000"}
T_MATCH = datetime(2031, 3, 20, 9, 0, tzinfo=UTC)


def test_round_1_decided_is_the_regular_part_plus_the_match() -> None:
    """Eligible 800, asked 1,000, a 500 match: the regular part is 300 and Round 1 reads 800 (match counted ONCE)."""
    rounds = {1: RoundState(round=1, match=Decimal(500), match_fund="fund_a", match_recorded_at=T0)}
    priced = price_request(
        item(request=req(**MATCH_REQ, match_amount="500"), r1_ask=Decimal(1000), rounds=rounds), MATCH_RULES
    )
    r1 = priced.view(1)
    assert r1 is not None
    assert (r1.decided, r1.match, r1.match_fund, r1.late_match_due) == (Decimal(800), Decimal(500), "fund_a", ZERO)
    assert priced.result is not None
    assert priced.result.r1 == Decimal(300)
    assert sum(v.decided or ZERO for v in priced.rounds) == priced.result.total  # per-round figures agree with total


def test_the_lock_records_the_match_and_its_fund() -> None:
    rounds = {1: RoundState(round=1, match=Decimal(500), match_fund="fund_a", match_recorded_at=T0)}
    priced = price_request(
        item(request=req(**MATCH_REQ, match_amount="500"), r1_ask=Decimal(1000), rounds=rounds), MATCH_RULES
    )
    snapshot = lock_snapshot(priced, 1, 1)
    assert (snapshot["decided"], snapshot["match"], snapshot["match_fund"]) == ("800", "500", "fund_a")


def test_a_posted_round_1_feeds_back_its_regular_part_only() -> None:
    posted = RoundState(
        round=1,
        posted=True,
        locked_amount=Decimal(800),
        locked_at=T0,
        match=Decimal(500),
        match_fund="fund_a",
        match_recorded_at=T0,
        match_in_lock=Decimal(500),
        snapshot={"pool": "camp_pool", "counts_toward_budget": True, "match": "500", "match_fund": "fund_a"},
    )
    it = item(request=req(**MATCH_REQ), r1_ask=Decimal(1000), rounds={1: posted})
    inputs = request_inputs(it, MATCH_RULES)
    assert (inputs.r1_locked, inputs.match_amount, inputs.late_match) == (Decimal(300), Decimal(500), ZERO)
    r1 = price_request(it, MATCH_RULES).view(1)
    assert r1 is not None
    assert (r1.decided, r1.locked, r1.match, r1.late_match_due) == (Decimal(800), Decimal(800), Decimal(500), ZERO)


def test_a_late_match_is_due_beside_a_posted_round_1() -> None:
    posted = RoundState(
        round=1,
        posted=True,
        locked_amount=Decimal(300),
        locked_at=T0,
        match=Decimal(500),
        match_recorded_at=T_MATCH,
        snapshot={"pool": "camp_pool", "counts_toward_budget": True},
    )
    it = item(request=req(**MATCH_REQ), r1_ask=Decimal(1000), rounds={1: posted})
    inputs = request_inputs(it, MATCH_RULES)
    assert (inputs.match_amount, inputs.late_match, inputs.late_match_recorded_at) == (ZERO, Decimal(500), T_MATCH)
    assert inputs.r1_locked == Decimal(300)
    r1 = price_request(it, MATCH_RULES).view(1)
    assert r1 is not None
    assert (r1.decided, r1.match, r1.late_match_due) == (Decimal(300), ZERO, Decimal(500))


def test_after_match_post_round_1_reads_regular_plus_match() -> None:
    posted = RoundState(
        round=1,
        posted=True,
        locked_amount=Decimal(800),
        locked_at=T0,
        match=Decimal(500),
        match_recorded_at=T_MATCH,
        late_match_posted=True,
        late_match_locked=Decimal(500),
        snapshot={"pool": "camp_pool", "counts_toward_budget": True},
    )
    it = item(request=req(**MATCH_REQ), r1_ask=Decimal(1000), rounds={1: posted})
    inputs = request_inputs(it, MATCH_RULES)
    assert (inputs.r1_locked, inputs.match_amount, inputs.late_match) == (Decimal(300), ZERO, Decimal(500))
    r1 = price_request(it, MATCH_RULES).view(1)
    assert r1 is not None
    assert (r1.locked, r1.decided, r1.match, r1.late_match_due) == (Decimal(800), Decimal(800), Decimal(500), ZERO)


def test_a_match_only_request_is_never_held_and_decides_its_match() -> None:
    rounds = {1: RoundState(round=1, match=Decimal(500), match_fund="fund_a", match_recorded_at=T0)}
    blank = item(application=app(), request=None, blocked="no application for this request", rounds=rounds)
    blank = replace(blank, match_only=True, r1_ask=None)
    priced = price_request(blank, MATCH_RULES)
    r1 = priced.view(1)
    assert r1 is not None
    assert (priced.holds, priced.notes, priced.result) == ((), (), None)
    assert (r1.status, r1.decided, r1.match, r1.match_fund) == ("needs_offer", Decimal(500), Decimal(500), "fund_a")
    assert lock_snapshot(priced, 1, 1)["match"] == "500"
    assert r1.decided == Decimal(500)  # no calculator, so no $108 minimum on top: a match-only family gets the match


def test_a_posted_match_only_request_decides_its_lock() -> None:
    posted = RoundState(
        round=1, posted=True, locked_amount=Decimal(500), locked_at=T0, match=Decimal(500), match_in_lock=Decimal(500)
    )
    blank = replace(item(application=app(), request=None, rounds={1: posted}), match_only=True, r1_ask=None)
    r1 = price_request(blank, MATCH_RULES).view(1)
    assert r1 is not None
    assert (r1.status, r1.decided, r1.locked, r1.match) == ("posted", Decimal(500), Decimal(500), Decimal(500))


def test_a_match_only_request_with_no_recorded_match_is_not_decided() -> None:
    blank = replace(item(application=app(), request=None, rounds={}), match_only=True, r1_ask=None)
    priced = price_request(blank, MATCH_RULES)
    r1 = priced.view(1)
    assert r1 is not None
    assert (priced.holds, r1.status, r1.decided) == ((), "not_decided", None)


def test_request_origin_reads_a_match_key() -> None:
    from api.services.financial_aid_intake_types import ADDITION_SOURCE_MATCH, ORIGIN_MATCH, addition_option_key
    from api.services.financial_aid_intake_types import request_origin as origin

    assert addition_option_key(ADDITION_SOURCE_MATCH, 1000102) == "match:1000102"
    assert origin("match:1000102") == ORIGIN_MATCH == "match"
    assert origin("match:summer") == "form"  # a form answer's text is never "match:" and digits alone


def _r1_posted_with_match() -> RoundState:
    return RoundState(
        round=1,
        posted=True,
        locked_amount=Decimal(800),
        locked_at=T0,
        match=Decimal(500),
        match_fund="fund_a",
        match_recorded_at=T0,
        match_in_lock=Decimal(500),
        snapshot={"pool": "camp_pool", "counts_toward_budget": True, "match": "500"},
    )


def test_only_round_1_carries_the_match_in_its_view_and_lock() -> None:
    appeal = RoundState(round=2, ask=Decimal(400))
    it = item(request=req(**MATCH_REQ), r1_ask=Decimal(1000), rounds={1: _r1_posted_with_match(), 2: appeal})
    priced = price_request(it, MATCH_RULES)
    r2 = priced.view(2)
    assert r2 is not None
    assert r2.decided is not None
    assert (r2.match, r2.match_fund) == (ZERO, "")
    snapshot = lock_snapshot(priced, 2, 1)
    assert (snapshot["match"], snapshot["match_fund"]) == ("0", "")
    posted2 = replace(
        appeal, posted=True, locked_amount=r2.decided, locked_at=T0, snapshot=snapshot, match_in_lock=ZERO
    )
    inputs = request_inputs(replace(it, rounds={1: _r1_posted_with_match(), 2: posted2}), MATCH_RULES)
    assert inputs.r2_locked == r2.decided


def test_a_held_round_1_with_a_recorded_match_reads_held_with_no_match_or_fund() -> None:
    rounds = {1: RoundState(round=1, match=Decimal(500), match_fund="fund_a", match_recorded_at=T0)}
    held = item(
        request=req(**MATCH_REQ, match_amount="500"),
        r1_ask=Decimal(1000),
        rounds=rounds,
        issues=(CalcIssue(code="income_missing", severity="hold", message="no income", step="inputs"),),
    )
    r1 = price_request(held, MATCH_RULES).view(1)
    assert r1 is not None
    assert (r1.status, r1.decided, r1.match, r1.match_fund) == ("held", None, ZERO, "")


def test_staff_first_and_late_match_totals_compare() -> None:
    """The same family (eligible 800, asked 1,000, a 500 match). Staff-first: Round 1 prices regular(E - match) + match
    = 300 + 500 = 800. Late (the match recorded after Round 1 posted at its regular part, 800): regular(E) + match =
    800 + 500 = 1,300. The late total is a windfall of 500 over the staff-first one, and it is stated, not clawed
    back: Round 1's lock stays 800 and the match is owed its own offer beside it."""
    request = req(**MATCH_REQ)
    unposted = {1: RoundState(round=1, match=Decimal(500), match_fund="fund_a", match_recorded_at=T0)}
    first = price_request(
        item(request=req(**MATCH_REQ, match_amount="500"), r1_ask=Decimal(1000), rounds=unposted), MATCH_RULES
    ).view(1)
    no_match = price_request(item(request=request, r1_ask=Decimal(1000), rounds={}), MATCH_RULES).view(1)
    assert first is not None
    assert no_match is not None
    assert no_match.decided is not None
    assert (first.decided, no_match.decided) == (Decimal(800), Decimal(800))  # E = 800 either way
    assert first.decided == (no_match.decided - first.match) + first.match  # regular(E - match) + match

    posted = RoundState(
        round=1,
        posted=True,
        locked_amount=no_match.decided,
        locked_at=T0,
        match=Decimal(500),
        match_fund="fund_a",
        match_recorded_at=T_MATCH,
        snapshot={"pool": "camp_pool", "counts_toward_budget": True},
    )
    late = price_request(item(request=request, r1_ask=Decimal(1000), rounds={1: posted}), MATCH_RULES).view(1)
    assert late is not None
    assert late.locked is not None
    assert (late.locked, late.late_match_due) == (Decimal(800), Decimal(500))  # never clawed back or re-priced
    assert late.locked + late.late_match_due == Decimal(1300)
    assert late.locked + late.late_match_due - first.decided == Decimal(500)  # the windfall


def test_a_match_only_request_is_pooled_in_the_pool_of_its_session() -> None:
    """A match-only request has no program of its own: its money counts in the pool of the session it is on, as a camp
    fund's line on a camper with no request counts in the session's pool (D170)."""
    posted = RoundState(
        round=1, posted=True, locked_amount=Decimal(500), locked_at=T0, match=Decimal(500), match_in_lock=Decimal(500)
    )
    blank = replace(
        item(application=app(), request=None, rounds={1: posted}),
        match_only=True,
        r1_ask=None,
        session_pool="camp_pool",
    )
    priced = price_request(blank, MATCH_RULES)
    r1 = priced.view(1)
    assert r1 is not None
    assert (priced.pool, r1.pool) == ("camp_pool", "camp_pool")
    # A request that is not match-only keeps its program's pool whatever the session says.
    other = replace(item(request=req(), rounds={}), session_pool="bmitzvah_pool")
    assert price_request(other, MATCH_RULES).pool == "camp_pool"


def test_a_cancelled_request_owes_no_late_match_offer() -> None:
    posted = RoundState(
        round=1,
        posted=True,
        locked_amount=Decimal(800),
        locked_at=T0,
        match=Decimal(500),
        match_fund="fund_a",
        match_recorded_at=T_MATCH,
        snapshot={"pool": "camp_pool", "counts_toward_budget": True},
    )
    live = price_request(item(request=req(**MATCH_REQ), r1_ask=Decimal(1000), rounds={1: posted}), MATCH_RULES)
    gone = price_request(
        item(request=req(**MATCH_REQ), r1_ask=Decimal(1000), rounds={1: posted}, live=False), MATCH_RULES
    )
    r1_live, r1_gone = live.view(1), gone.view(1)
    assert r1_live is not None
    assert r1_gone is not None
    assert (r1_live.late_match_due, r1_gone.late_match_due) == (Decimal(500), ZERO)


# --- mutation gate: the match fields a posted round and an unposted one carry ----------------------------------------


def test_a_posted_round_carries_the_match_recorded_on_it() -> None:
    state = RoundState(
        round=1,
        posted=True,
        locked_amount=Decimal(800),
        locked_at=T0,
        match=Decimal(500),
        match_fund="fund_a",
        match_in_lock=Decimal(500),
    )
    assert posted_view(state, None, None, "camp_pool").match_recorded == Decimal(500)


def test_a_posted_round_names_the_fund_only_for_a_match_it_holds_or_is_owed() -> None:
    owed = RoundState(round=1, posted=True, locked_amount=Decimal(300), match=Decimal("0.50"), match_fund="fund_a")
    assert posted_view(owed, None, None, "camp_pool").match_fund == "fund_a"  # even a late match under a dollar
    # A match_post with no amount stands: nothing is owed and nothing is locked, so there is no fund to name.
    settled = RoundState(
        round=1,
        posted=True,
        locked_amount=Decimal(300),
        match=Decimal(500),
        match_fund="fund_a",
        late_match_posted=True,
    )
    view = posted_view(settled, None, None, "camp_pool")
    assert (view.match, view.late_match_due, view.match_fund) == (ZERO, ZERO, "")


def test_a_match_lock_of_under_a_dollar_is_still_a_held_match_lock() -> None:
    from bunking.financial_aid.decisions.pricing import held_match_lock

    assert held_match_lock(RoundState(round=1, match_in_lock=Decimal("0.50"))) is True
    assert held_match_lock(RoundState(round=1)) is False


def test_an_unposted_round_1_feeds_no_late_match_time_to_the_calculator() -> None:
    rounds = {1: RoundState(round=1, match=Decimal(500), match_recorded_at=T0)}
    inputs = request_inputs(item(rounds=rounds), RULES)
    assert (inputs.match_amount, inputs.late_match, inputs.late_match_recorded_at) == (Decimal(500), ZERO, None)


def test_a_request_that_cannot_be_priced_has_no_pool_even_when_its_session_has_one() -> None:
    """Only a match-only request takes its session's pool; a form request the rules do not know has none."""
    priced = price_request(item(request=None, blocked="the session is unmatched", session_pool="camp_pool"), RULES)
    assert priced.pool is None
