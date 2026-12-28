"""A scenario's results from the priced season (sub-project 9b; spec §7.4, §5.3). Real SP10a pricing over
fictional rules: session 1000102 costs 4,000 and the camp table gives tier 2 75%, so a 60,000 family's Round 1 is
3,000, and a 250,000 family (tier 6, 2% = 80) gets the 100 minimum. The pools' Allocated is 500,000 (camp 400,000,
weekends 75,000, b'mitzvah 25,000), with no reserves held back (§8.2)."""

from __future__ import annotations

from dataclasses import replace
from decimal import Decimal
from typing import Any

import bunking.financial_aid.scenarios.results as results_module
from bunking.financial_aid.calculator import CalcIssue, CostOverride
from bunking.financial_aid.decisions import (
    PricedRequest,
    RequestToPrice,
    RoundState,
    RoundStatus,
    RoundView,
    price_request,
    season_budget,
)
from bunking.financial_aid.scenarios import (
    Round2TierRow,
    ScenarioResults,
    TableTierRow,
    TierRow,
    appeal_totals,
    committee_view,
    round1_by_request,
    round2_by_tier_totals,
    scenario_results,
    up_down,
)
from tests.unit.bunking.financial_aid.fixtures import app, fictional_rules, req, with_lever, with_levers

RULES = fictional_rules()


def _priced(request_id: str, household: int, income: int, **fields: Any) -> PricedRequest:
    item = RequestToPrice(
        request_id=request_id,
        household_cm_id=household,
        live=True,
        application=app(household_cm_id=household, prior_year_gross=str(income), current_year_gross=str(income)),
        request=req(),
        blocked="",
        issues=(),
        rounds={},
        r1_ask=Decimal(4000),
    )
    return price_request(replace(item, **fields), RULES)


def _season() -> list[PricedRequest]:
    return [
        _priced("req-a", 1000001, 60000),
        _priced("req-b", 1000002, 250000),
        _priced("req-c", 1000003, 60000, request=None, blocked="the session is unmatched"),
    ]


def _results(priced: list[PricedRequest]) -> ScenarioResults:
    return scenario_results(priced, season_budget(priced, RULES, outside_grants={}), document=RULES)


def test_round1_and_its_remaining_are_the_budgets_own_figures() -> None:
    results = _results(_season())
    assert (results.round1, results.round2, results.round3) == (Decimal(3100), Decimal(0), Decimal(0))
    assert (results.round1_allocated, results.round1_remaining) == (Decimal("500000.00"), Decimal("496900.00"))
    assert results.remaining == Decimal("496900.00")
    assert (results.requests, results.families) == (3, 3)


def test_round1_unmet_is_reported_below_the_line_and_never_subtracted() -> None:
    results = _results(_season())
    # 4,000 asked: 1,000 unmet on req-a, 3,900 on req-b, and all 4,000 of the held req-c (§5.9).
    assert results.round1_unmet == Decimal(8900)
    pools = {p.pool: p for p in results.pools}
    assert (pools["camp_pool"].round1_unmet, pools[""].round1_unmet) == (Decimal(4900), Decimal(4000))
    assert results.round1_remaining == Decimal("496900.00")  # unchanged by it


def test_the_minimum_the_tiers_and_what_is_held() -> None:
    results = _results(_season())
    assert results.at_minimum == 1
    assert results.by_tier == [
        TierRow(tier=2, requests=1, families=1, round1=Decimal(3000), asked=Decimal(4000)),
        TierRow(tier=6, requests=1, families=1, round1=Decimal(100), asked=Decimal(4000)),
    ]
    assert (results.held, results.held_asked) == (1, Decimal(4000))


def test_each_pool_has_its_round1_and_its_remaining() -> None:
    pools = {p.pool: p for p in _results(_season()).pools}
    camp = pools["camp_pool"]
    assert (camp.label, camp.round1, camp.round1_allocated) == ("Camp", Decimal(3100), Decimal("400000.00"))
    assert camp.round1_remaining == Decimal("396900.00")
    assert pools["weekend_pool"].round1 == Decimal(0)


def test_a_posted_round1_counts_at_its_lock_and_never_at_the_minimum() -> None:
    posted = RoundState(
        round=1,
        posted=True,
        locked_amount=Decimal(2500),
        snapshot={"pool": "camp_pool", "counts_toward_budget": True},
    )
    priced = [
        _priced("req-a", 1000001, 60000, rounds={1: posted}),
        _priced("req-b", 1000002, 250000, rounds={1: posted}),
    ]
    results = _results(priced)
    assert results.round1 == Decimal(5000)
    assert results.at_minimum == 0
    assert round1_by_request(priced) == {"req-a": Decimal(2500), "req-b": Decimal(2500)}


def test_round1_by_request_leaves_held_requests_out() -> None:
    assert round1_by_request(_season()) == {"req-a": Decimal(3000), "req-b": Decimal(100)}


def test_up_and_down_count_only_requests_priced_on_both_sides() -> None:
    reference = {"req-a": Decimal(3000), "req-b": Decimal(100)}
    other = {"req-a": Decimal(3100), "req-b": Decimal(100), "req-c": Decimal(5)}
    assert up_down(reference, other) == (1, 0)
    assert up_down(other, reference) == (0, 1)


def test_results_round_trip_through_json() -> None:
    results = _results(_season())
    assert ScenarioResults.model_validate(results.model_dump(mode="json")) == results


def test_a_tier_row_stored_before_sp9c_still_loads() -> None:
    stored = {"tier": 2, "requests": 1, "families": 1, "round1": "3000"}
    assert TierRow.model_validate(stored) == TierRow(tier=2, requests=1, families=1, round1=Decimal(3000), asked=None)


def _posted(amount: str, *, counts: bool = True) -> RoundState:
    return RoundState(
        round=1,
        posted=True,
        locked_amount=Decimal(amount),
        snapshot={"pool": "camp_pool", "counts_toward_budget": counts},
    )


def test_the_tier_rows_and_what_is_in_no_tier_add_up_to_round1() -> None:
    """Final review 2: the tiers count Round 1 money exactly as the budget does. A clawed-back round and a round of a
    type outside the budget count in no tier (nor in Round 1); a withdrawn request's posted round counts in Round 1
    but has no tier today, so it is `not_in_tiers`."""
    clawed = _priced("req-b", 1000002, 250000, rounds={1: _posted("2500")})
    clawed = replace(clawed, rounds=(replace(clawed.rounds[0], clawed_back=True),))
    priced = [
        _priced("req-a", 1000001, 60000),  # tier 2, needs an offer: 3,000
        clawed,
        _priced("req-c", 1000003, 60000, rounds={1: _posted("2000", counts=False)}),  # outside the budget
        _priced("req-d", 1000004, 60000, live=False, rounds={1: _posted("1200")}),  # withdrawn after its post
    ]
    results = _results(priced)
    assert results.round1 == Decimal(4200)
    assert results.by_tier == [TierRow(tier=2, requests=1, families=1, round1=Decimal(3000), asked=Decimal(4000))]
    assert results.not_in_tiers == Decimal(1200)
    assert sum((t.round1 for t in results.by_tier), Decimal(0)) + results.not_in_tiers == results.round1


def test_results_stored_before_not_in_tiers_still_load() -> None:
    stored = _results(_season()).model_dump(mode="json")
    del stored["not_in_tiers"]
    assert ScenarioResults.model_validate(stored).not_in_tiers == Decimal(0)


# --- SP9c: the committee's rows (RPT-17, RPT-32) ---------------------------------------------------------------


def _teen(request_id: str, household: int) -> PricedRequest:
    """A teen request: session 1000104 costs 5,000 and the teen table overrides tier 2 to 70%, so Round 1 is 3,500."""
    return _priced(request_id, household, 60000, request=req(session_cm_id=1000104, program_key="teen"))


def _appeal(ask: str) -> RoundState:
    return RoundState(round=2, ask=Decimal(ask))


def test_tier_rows_carry_the_round1_asks_of_the_requests_they_count() -> None:
    results = _results(_season())
    assert [(t.tier, t.asked) for t in results.by_tier] == [(2, Decimal(4000)), (6, Decimal(4000))]
    assert results.committee_rows is True


def test_round1_splits_by_the_award_table_each_program_uses() -> None:
    results = _results([*_season(), _teen("req-t", 1000004)])
    assert results.by_table == [
        TableTierRow(table="camp", tier=2, requests=1, families=1, round1=Decimal(3000), asked=Decimal(4000)),
        TableTierRow(table="camp", tier=6, requests=1, families=1, round1=Decimal(100), asked=Decimal(4000)),
        TableTierRow(table="teen", tier=2, requests=1, families=1, round1=Decimal(3500), asked=Decimal(4000)),
    ]
    # All (by_tier) is every table's rows together.
    assert results.by_tier[0] == TierRow(tier=2, requests=2, families=2, round1=Decimal(6500), asked=Decimal(8000))


def test_the_table_is_read_from_the_priced_document() -> None:
    priced = [_teen("req-t", 1000004)]
    moved = RULES.model_copy(
        update={"programs": {**RULES.programs, "teen": RULES.programs["teen"].model_copy(update={"r1_table": "camp"})}}
    )
    results = scenario_results(priced, season_budget(priced, RULES, outside_grants={}), document=moved)
    assert [(row.table, row.tier) for row in results.by_table] == [("camp", 2)]


def test_round2_by_tier_counts_appeals_their_asks_and_the_round2_the_budget_counts() -> None:
    # req-a (tier 2) appeals 1,000: the camp Round 2 cap is 90% of 4,000 = 3,600 less its 3,000 Round 1, so 600.
    # req-h (tier 2) appeals 500 but is held by a check: an appeal, never priced.
    held = _priced(
        "req-h",
        1000005,
        60000,
        rounds={2: _appeal("500")},
        issues=(CalcIssue(code="placeholder_income", severity="hold", message="Check the income", step="quality"),),
    )
    priced = [_priced("req-a", 1000001, 60000, rounds={2: _appeal("1000")}), held]
    results = _results(priced)
    assert results.by_tier == [
        TierRow(
            tier=2, requests=1, families=1, round1=Decimal(3000), asked=Decimal(4000), held=1, held_asked=Decimal(4000)
        )
    ]
    assert results.round2_by_tier == [
        Round2TierRow(
            table="camp",
            tier=2,
            appeals=2,
            asked=Decimal(1500),
            priced=1,
            priced_asked=Decimal(1000),
            round2=Decimal(600),
            held_asked=Decimal(500),  # req-h's appeal: in `asked`, never in `priced_asked`
        )
    ]
    assert results.round2 == Decimal(600)
    assert results.round2_not_in_tiers == Decimal(0)
    assert (results.round2_allocated, results.round2_remaining) == (None, None)


def _held_by_a_check(request_id: str, household: int, **fields: Any) -> PricedRequest:
    check = CalcIssue(code="placeholder_income", severity="hold", message="Check the income", step="quality")
    return _priced(request_id, household, 60000, issues=(check,), **fields)


def _posted2(round1: str, round2: str, ask: str) -> dict[int, RoundState]:
    lock = {"pool": "camp_pool", "counts_toward_budget": True}
    return {
        1: RoundState(round=1, posted=True, locked_amount=Decimal(round1), snapshot=lock),
        2: RoundState(round=2, ask=Decimal(ask), posted=True, locked_amount=Decimal(round2), snapshot=lock),
    }


def test_a_request_held_by_a_check_has_a_tier_but_stays_out_of_the_round1_rows_and_their_asks() -> None:
    results = _results([_priced("req-a", 1000001, 60000), _held_by_a_check("req-h", 1000005)])
    assert results.by_tier == [
        TierRow(
            tier=2, requests=1, families=1, round1=Decimal(3000), asked=Decimal(4000), held=1, held_asked=Decimal(4000)
        )
    ]
    assert (results.by_table[0].held, results.by_table[0].held_asked) == (1, Decimal(4000))


def test_held_asks_are_counted_apart_per_tier_and_leave_every_ratio_figure_alone() -> None:
    plain = _results([_priced("req-a", 1000001, 60000)])
    with_held = _results(
        [_priced("req-a", 1000001, 60000), _held_by_a_check("req-h", 1000005), _held_by_a_check("req-i", 1000006)]
    )
    [row] = with_held.by_tier
    assert (row.held, row.held_asked) == (2, Decimal(8000))
    # what the ratios divide: unchanged by the held requests
    [before] = plain.by_tier
    assert (row.requests, row.families, row.round1, row.asked, row.no_ask) == (
        before.requests,
        before.families,
        before.round1,
        before.asked,
        before.no_ask,
    )
    assert with_held.held_asked == Decimal(8000)  # the budget's below-the-line total agrees with the tier rows
    assert sum(r.held_asked for r in with_held.by_table) == row.held_asked


def test_a_held_appeal_is_counted_apart_and_the_priced_figures_stay_like_for_like() -> None:
    held = _held_by_a_check("req-h", 1000005, rounds={2: _appeal("500")})
    [row] = _results([_priced("req-a", 1000001, 60000, rounds={2: _appeal("1000")}), held]).round2_by_tier
    assert (row.appeals, row.asked, row.held_asked) == (2, Decimal(1500), Decimal(500))
    assert (row.priced, row.priced_asked, row.round2) == (1, Decimal(1000), Decimal(600))
    [none_held] = _results([_priced("req-a", 1000001, 60000, rounds={2: _appeal("1000")})]).round2_by_tier
    assert none_held.held_asked == Decimal(0)


def test_rows_stored_before_held_asks_still_load_with_zero() -> None:
    assert TierRow.model_validate({"tier": 2, "requests": 1, "families": 1, "round1": "1"}).held_asked == 0
    stored = {"table": "camp", "tier": 2, "appeals": 1, "asked": "5", "priced": 1, "priced_asked": "5", "round2": "3"}
    assert Round2TierRow.model_validate(stored).held_asked == 0


def test_round2_rows_and_what_is_in_no_tier_add_up_to_round2() -> None:
    # req-a appeals live (Round 2 = 600); req-w withdrew after its Round 1 and Round 2 were posted (2,500 and 400).
    withdrawn = _priced("req-w", 1000006, 60000, live=False, rounds=_posted2("2500", "400", "700"))
    results = _results([_priced("req-a", 1000001, 60000, rounds={2: _appeal("1000")}), withdrawn])
    assert (results.round2, results.round2_not_in_tiers) == (Decimal(1000), Decimal(400))
    assert sum((row.round2 for row in results.round2_by_tier), Decimal(0)) + results.round2_not_in_tiers == (
        results.round2
    )
    assert [row.appeals for row in results.round2_by_tier] == [1]  # a withdrawn request's appeal is no appeal


def test_a_clawed_back_appeal_is_no_appeal_as_in_the_budget() -> None:
    clawed = _priced("req-c", 1000007, 60000, rounds=_posted2("3000", "600", "1000"))
    clawed = replace(clawed, rounds=tuple(replace(view, clawed_back=True) for view in clawed.rounds))
    priced = [_priced("req-a", 1000001, 60000, rounds={2: _appeal("1000")}), clawed]
    results = _results(priced)
    budget = season_budget(priced, RULES, outside_grants={})
    assert sum(row.appeals for row in results.round2_by_tier) == budget.total.demand.round2_asks.requests == 1
    assert sum((row.asked for row in results.round2_by_tier), Decimal(0)) == budget.total.demand.round2_asked


def test_by_table_sums_to_by_tier_in_every_tier() -> None:
    results = _results([*_season(), _teen("req-t", 1000004), _held_by_a_check("req-h", 1000005)])
    for tier in results.by_tier:
        rows = [row for row in results.by_table if row.tier == tier.tier]
        assert sum(row.requests for row in rows) == tier.requests
        assert sum(row.held for row in rows) == tier.held
        assert sum((row.round1 for row in rows), Decimal(0)) == tier.round1
        assert sum((row.asked for row in rows), Decimal(0)) == tier.asked


def test_a_request_with_no_round2_ask_is_not_an_appeal() -> None:
    assert _results(_season()).round2_by_tier == []


def test_results_stored_by_sp9b_still_load_and_say_they_have_no_committee_rows() -> None:
    stored = _results(_season()).model_dump(mode="json")
    for key in ("by_table", "round2_by_tier", "round2_not_in_tiers", "round2_allocated", "round2_remaining"):
        del stored[key]
    del stored["committee_rows"]
    for row in stored["by_tier"]:
        del row["asked"]
    loaded = ScenarioResults.model_validate(stored)
    assert (loaded.committee_rows, loaded.by_table, loaded.round2_by_tier) == (False, [], [])
    assert loaded.by_tier[0].asked is None


# --- SP9c final review ---------------------------------------------------------------------------------------------


def test_results_written_by_a_newer_build_still_load() -> None:
    """A later rollback reads rows a newer build stored: a key this build doesn't know is ignored, never refused."""
    results = _results([*_season(), _priced("req-a2", 1000008, 60000, rounds={2: _appeal("1000")})])
    stored = results.model_dump(mode="json")
    stored["a_later_figure"] = "1"
    stored["by_tier"][0]["a_later_count"] = 2
    stored["by_table"][0]["a_later_count"] = 2
    stored["round2_by_tier"][0]["a_later_count"] = 2
    stored["pools"][0]["a_later_figure"] = "1"
    assert ScenarioResults.model_validate(stored) == results


def test_a_counted_request_with_no_ask_is_counted_apart_and_out_of_the_asks() -> None:
    # req-n is tier 2 and needs an offer of 3,000, but has no Round 1 ask: its Round 1 counts, its ask can't.
    results = _results([_priced("req-a", 1000001, 60000), _priced("req-n", 1000009, 60000, r1_ask=None)])
    assert results.by_tier == [
        TierRow(
            tier=2,
            requests=2,
            families=2,
            round1=Decimal(6000),
            asked=Decimal(4000),
            no_ask=1,
            no_ask_round1=Decimal(3000),
        )
    ]
    assert (results.by_table[0].no_ask, results.by_table[0].no_ask_round1) == (1, Decimal(3000))
    every = committee_view(results, RULES).round1_by_tier[-1]
    assert (every.table, every.requests, every.round1, every.no_ask) == (None, 2, Decimal(6000), 1)
    # Like for like: the ask-based figures read only the request with an ask.
    assert (every.average_ask, every.pct_of_ask) == (Decimal("4000.00"), Decimal("75.0"))
    assert every.average_round1 == Decimal("3000.00")  # Round 1 over every request the row counts


def test_round2_rows_split_by_the_round2_table_not_the_award_table() -> None:
    # teen's award table stays teen; its appeals move to the camp Round 2 table.
    moved = with_levers(RULES, {"round2.program_tables.teen": "camp"})
    teen = _priced(
        "req-t", 1000004, 60000, request=req(session_cm_id=1000104, program_key="teen"), rounds={2: _appeal("500")}
    )
    results = scenario_results([teen], season_budget([teen], RULES, outside_grants={}), document=moved)
    assert [(row.table, row.tier) for row in results.by_table] == [("teen", 2)]
    assert [(row.table, row.tier, row.appeals) for row in results.round2_by_tier] == [("camp", 2, 1)]


def test_round1_remaining_is_the_pools_allocation_less_every_round1_dollar() -> None:
    """§8.2 (owner 10-06, open item 2 accepted): no reserves, so Round 1 may draw on the pool's whole share."""
    results = _results(_season())
    pools = {p.pool: p for p in results.pools}
    camp = pools["camp_pool"]
    assert (camp.round1_allocated, camp.round1_remaining) == (Decimal("400000.00"), Decimal("396900.00"))
    assert (results.round1_allocated, results.round1_remaining) == (Decimal("500000.00"), Decimal("496900.00"))


def test_round1_remaining_takes_off_round1_dollars_only_while_remaining_takes_off_every_round() -> None:
    """Regression guard. §8.2 (owner 10-06, open item 2 accepted): Round 1 remaining is the pool's Allocated less
    Round 1's money alone; Round 2's committed money comes off Remaining, never off Round 1 remaining."""
    # req-a's Round 1 is 3,000 and its 1,000 appeal is capped at 600 (90% of 4,000, less 3,000).
    results = _results([_priced("req-a", 1000001, 60000, rounds={2: _appeal("1000")})])
    camp = {p.pool: p for p in results.pools}["camp_pool"]
    assert (camp.round1_remaining, camp.remaining) == (Decimal("397000.00"), Decimal("396400.00"))
    assert (results.round1_remaining, results.remaining) == (Decimal("497000.00"), Decimal("496400.00"))


def test_round2_has_no_allocation_so_its_figures_are_null() -> None:
    results = _results(_season())
    assert (results.round2_allocated, results.round2_remaining) == (None, None)


def test_a_result_stored_with_round2_figures_still_loads_and_keeps_them() -> None:
    """Regression guard. Kept options keep their figures as recorded (ScenarioResults is extra="ignore")."""
    stored = _results(_season()).model_dump(mode="json") | {
        "round2_allocated": "40000.00",
        "round2_remaining": "39400.00",
    }
    loaded = ScenarioResults.model_validate(stored)
    assert loaded.round2_allocated == Decimal("40000.00")


def test_by_table_rows_follow_the_resolver_for_a_program_by_class() -> None:
    """§9.9: Scenarios' per-table rows name the table the program prices from."""
    rules = with_lever(RULES, "programs.adult_weekend.table_from_equity_class", True)
    assert results_module.round1_table(rules, "adult_weekend") == "family"
    assert results_module.round1_table(RULES, "adult_weekend") == ""  # legacy: no Round 1 table
    assert results_module.round2_table(rules, "nonexistent") == ""


def _fund_round(status: RoundStatus, amount: str) -> RoundView:
    """A $3,600 full-cost-after-aid round: a $2,000 camp award plus the type's $1,600 remainder."""
    return RoundView(
        round=1,
        status=status,
        ask=None,
        decided=Decimal(amount) if status == "needs_offer" else None,
        locked=None,
        accepted=False,
        pending=Decimal(amount) if status == "pending_approval" else None,
        counts_toward_budget=False,
        pool="camp_pool",
        extra=Decimal(1600),
        decision_type="named_full_cost_fund",
        extra_outside=True,
    )


def test_a_fund_round_needing_an_offer_counts_only_its_camp_award() -> None:
    """Regression guard (T17 review Minor 3): Scenarios split an unposted fund round as the budget does."""
    assert results_module.counted(_fund_round("needs_offer", "3600")) == Decimal(2000)


def test_a_fund_round_pending_approval_counts_only_its_camp_award() -> None:
    """Regression guard (T17 review Minor 3): the pending-approval branch splits through counted_part too."""
    assert results_module.counted(_fund_round("pending_approval", "3600")) == Decimal(2000)


def _with_appeals() -> ScenarioResults:
    rows = [
        Round2TierRow(
            table="camp",
            tier=2,
            appeals=1,
            asked=Decimal(400),
            priced=1,
            priced_asked=Decimal(400),
            round2=Decimal(300),
        ),
        Round2TierRow(
            table="teen",
            tier=2,
            appeals=2,
            asked=Decimal(900),
            priced=1,
            priced_asked=Decimal(500),
            round2=Decimal(250),
        ),
        Round2TierRow(
            table="camp",
            tier=3,
            appeals=1,
            asked=Decimal(200),
            priced=0,
            priced_asked=Decimal(0),
            round2=Decimal(0),
        ),
    ]
    return _results(_season()).model_copy(update={"round2_by_tier": rows})


def test_round2_per_tier_sums_the_round2_tables() -> None:
    """§S11.4: the By tier popover's Round 2 after the lock, one figure per tier across the tables."""
    assert round2_by_tier_totals(_with_appeals()) == {2: Decimal(550), 3: Decimal(0)}


def test_the_appeals_keyed_so_far_and_their_asks_sum_the_rows() -> None:
    """§S11.4: Below the line after the lock: four appeals asking 400 + 900 + 200."""
    assert appeal_totals(_with_appeals()) == (4, Decimal(1500))


def test_results_stored_before_the_round2_rows_read_as_none() -> None:
    bare = _results(_season()).model_copy(update={"round2_by_tier": []})
    assert round2_by_tier_totals(bare) == {}
    assert appeal_totals(bare) == (0, Decimal(0))


# --- the asks count at most the session's cost (owner ruling 233), as Statistics' and Year over year's do ----------


def test_a_round1_ask_above_the_sessions_cost_counts_at_the_cost() -> None:
    # Session 1000102 costs 4,000: the typed 9,000 counts 4,000, in the tier's row and its award table's alike.
    results = _results([_priced("req-a", 1000001, 60000, r1_ask=Decimal(9000)), _priced("req-b", 1000002, 60000)])
    assert [(t.tier, t.round1, t.asked) for t in results.by_tier] == [(2, Decimal(6000), Decimal(8000))]
    assert [(t.table, t.asked) for t in results.by_table] == [("camp", Decimal(8000))]
    every = committee_view(results, RULES).round1_by_tier[-1]
    assert (every.average_ask, every.pct_of_ask) == (Decimal("4000.00"), Decimal("75.0"))


def test_an_ask_is_capped_at_a_staff_cost_override_and_one_below_the_cost_stays_as_typed() -> None:
    override = _priced(
        "req-o",
        1000001,
        60000,
        request=req(cost_override=CostOverride(amount=Decimal(2000), reason="half session")),
        r1_ask=Decimal(2500),
    )
    below = _priced("req-b", 1000002, 60000, r1_ask=Decimal(1500))
    assert [t.asked for t in _results([override]).by_tier] == [Decimal(2000)]
    assert [t.asked for t in _results([below]).by_tier] == [Decimal(1500)]


def test_the_cap_moves_no_award_and_no_total() -> None:
    def at(ask: int) -> ScenarioResults:
        priced = [_priced("req-a", 1000001, 60000, r1_ask=Decimal(ask))]
        budget = season_budget(priced, RULES, outside_grants={}, costs={"req-a": Decimal(4000)})
        return scenario_results(priced, budget, document=RULES)

    assert at(9000) == at(4000)


def test_an_appeal_counts_at_most_the_cost_left_after_the_posted_round1_as_in_the_budget() -> None:
    # 4,000 less the 3,000 posted leaves 1,000 to ask for; the held appeal has nothing posted before it: 4,000.
    posted = _priced("req-a", 1000001, 60000, rounds=_posted2("3000", "600", "5000"))
    held = _held_by_a_check("req-h", 1000005, rounds={2: _appeal("7000")})
    results = _results([posted, held])
    [row] = results.round2_by_tier
    assert (row.asked, row.priced_asked, row.held_asked) == (Decimal(5000), Decimal(1000), Decimal(4000))
    assert committee_view(results, RULES).round2_by_tier[-1].pct_of_ask == Decimal("60.0")
    costs = {"req-a": Decimal(4000), "req-h": Decimal(4000)}
    budget = season_budget([posted, held], RULES, outside_grants={}, costs=costs)
    assert appeal_totals(results) == (2, budget.total.demand.round2_asked)


def test_results_say_their_asks_count_at_the_cost_and_older_ones_say_they_do_not() -> None:
    results = _results(_season())
    assert results.asks_at_cost is True
    stored = results.model_dump(mode="json")
    del stored["asks_at_cost"]
    assert ScenarioResults.model_validate(stored).asks_at_cost is False


# --- the tier rows hold Round 1's match money too (bug 21) ----------------------------------------------------------


def _adds_up(results: ScenarioResults) -> bool:
    for rows in (results.by_tier, results.by_table):
        if sum((row.round1 for row in rows), Decimal(0)) + results.not_in_tiers != results.round1:
            return False
    return True


def _with_round1(priced: PricedRequest, **fields: Any) -> PricedRequest:
    return replace(priced, rounds=(replace(priced.rounds[0], **fields), *priced.rounds[1:]))


def test_a_match_recorded_after_round1_posted_is_in_its_tier() -> None:
    late = _with_round1(_priced("req-a", 1000001, 60000, rounds={1: _posted("2000")}), late_match_due=Decimal(500))
    results = _results([late])
    assert results.round1 == Decimal(2500)
    assert [(t.tier, t.requests, t.round1, t.asked) for t in results.by_tier] == [(2, 1, Decimal(2500), Decimal(4000))]
    assert _adds_up(results)


def test_a_held_requests_posted_match_is_in_its_tier_and_out_of_the_ask_figures() -> None:
    held = _with_round1(_held_by_a_check("req-h", 1000005), match_posted=Decimal(500))
    results = _results([_priced("req-a", 1000001, 60000), held])
    assert results.round1 == Decimal(3500)
    # The match is Round 1 money; the request itself is still held, counted apart with its ask.
    assert results.by_tier == [
        TierRow(
            tier=2,
            requests=1,
            families=1,
            round1=Decimal(3500),
            asked=Decimal(4000),
            held=1,
            held_asked=Decimal(4000),
            no_ask_round1=Decimal(500),
            uncounted_match=Decimal(500),
        )
    ]
    assert _adds_up(results)
    # Like for like: the held request's ask is not in `asked`, so its match is not in the share either.
    assert committee_view(results, RULES).round1_by_tier[-1].pct_of_ask == Decimal("75.0")


def test_a_held_requests_posted_match_is_out_of_the_average_round1() -> None:
    """The average divides by the requests the row counts, and a held one is not among them."""
    held = _with_round1(_held_by_a_check("req-h", 1000005), match_posted=Decimal(500))
    rows = committee_view(_results([_priced("req-a", 1000001, 60000), held]), RULES).round1_by_tier
    assert [(r.table, r.requests, r.round1, r.average_round1) for r in rows] == [
        ("camp", 1, Decimal(3500), Decimal("3000.00")),
        (None, 1, Decimal(3500), Decimal("3000.00")),
    ]


def test_a_withdrawn_requests_posted_match_is_in_no_tier() -> None:
    gone = _with_round1(
        _priced("req-w", 1000004, 60000, live=False, rounds={1: _posted("0")}),
        **{"status": "not_decided", "locked": None, "match_posted": Decimal(500)},
    )
    results = _results([gone])
    assert (results.round1, results.by_tier, results.not_in_tiers) == (Decimal(500), [], Decimal(500))
    assert _adds_up(results)


def test_a_match_on_a_round_that_needs_an_offer_is_counted_once() -> None:
    converted = _with_round1(_priced("req-a", 1000001, 60000), match=Decimal(500), match_posted=Decimal(500))
    results = _results([converted])
    assert results.round1 == Decimal(3000)
    assert [t.round1 for t in results.by_tier] == [Decimal(3000)]
    assert _adds_up(results)


def test_a_match_below_the_line_is_in_no_tier_and_not_in_round1() -> None:
    late = _with_round1(
        _priced("req-c", 1000003, 60000, rounds={1: _posted("2000", counts=False)}), late_match_due=Decimal(500)
    )
    held = _with_round1(_held_by_a_check("req-h", 1000005), match_posted=Decimal(500), counts_toward_budget=False)
    results = _results([late, held])
    assert (results.round1, results.not_in_tiers) == (Decimal(0), Decimal(0))
    assert [(t.requests, t.round1, t.held) for t in results.by_tier] == [(0, Decimal(0), 1)]


def test_every_match_outside_a_counted_round_adds_up_to_the_cent() -> None:
    def match(priced: PricedRequest, amount: str, **fields: Any) -> PricedRequest:
        return _with_round1(priced, match_posted=Decimal(amount), **fields)

    def withdrawn(request_id: str, household: int, amount: str) -> PricedRequest:
        priced = _priced(request_id, household, 60000, live=False, rounds={1: _posted("0")})
        return match(priced, amount, status="not_decided", locked=None)

    held = [match(_held_by_a_check("req-h", 1000005), "0.50"), match(_held_by_a_check("req-i", 1000006), "300")]
    # Neither held nor counted, but its tier is known: its match still sits in that tier.
    undecided = match(_priced("req-u", 1000007, 60000), "0.25", status="not_decided", decided=None)
    results = _results([*held, undecided, withdrawn("req-w", 1000008, "40"), withdrawn("req-x", 1000009, "60")])
    assert results.round1 == Decimal("400.75")
    assert [(t.requests, t.round1, t.no_ask_round1, t.uncounted_match, t.held) for t in results.by_tier] == [
        (0, Decimal("300.75"), Decimal("300.75"), Decimal("300.75"), 2)
    ]
    assert results.not_in_tiers == Decimal(100)
    assert _adds_up(results)


def test_a_round1_posted_at_nothing_is_still_a_request_in_its_tier() -> None:
    """Regression guard: a request counted at $0 stays in its row, with its ask."""
    results = _results([_priced("req-a", 1000001, 60000, rounds={1: _posted("0")})])
    assert [(t.requests, t.round1, t.asked) for t in results.by_tier] == [(1, Decimal(0), Decimal(4000))]


def test_a_clawed_back_round_counts_no_match() -> None:
    gone = _with_round1(
        _priced("req-a", 1000001, 60000, rounds={1: _posted("2000")}), late_match_due=Decimal(500), clawed_back=True
    )
    results = _results([gone])
    assert (results.round1, results.by_tier, results.not_in_tiers) == (Decimal(0), [], Decimal(0))
