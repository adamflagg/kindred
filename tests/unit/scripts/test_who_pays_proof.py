"""The who-pays proof's diff: two prod-copy snapshots (before and after PR 2's readers switch) and the speed check.

Every figure here is fictional. A snapshot holds the API's own responses per season, the ledger's postings and the
who-pays tables read from PocketBase, and the timings. The diff flattens both, keys each list by its rows' own ids, and
lets a difference through only when a named rule (``--allow``) covers its path, for the rows the rule's scope names.
"""

import copy
import json
from pathlib import Path
from typing import Any

import pytest

from scripts.financial_aid import who_pays_proof
from scripts.financial_aid.who_pays_proof import RULES, diff_snapshots, main, snapshot

ALL_RULES = tuple(RULES)
Y = "2026"


def _base() -> dict[str, Any]:
    """One season: an outside grant (9001), an old-incentive-type grant (9002) on a Family Camp household, two lines of
    an old fund whose description has no family list (9003, 9004), and a camp line (9005)."""
    posting = {
        "household_cm_id": 0,
        "person_cm_id": 0,
        "amount": 0.0,
        "source_key": "",
        "effective_source_key": "",
        "is_reversed": False,
        "attribution_level": "person",
        "attribution_method": "single_session",
        "program_family": "summer",
        "attributed_person_cm_id": 0,
        "attributed_session_cm_id": 0,
        "request_id": "",
        "candidate_program_families": [],
        "ref_funder_type": "",
    }

    def line(**kw: Any) -> dict[str, Any]:
        return {**posting, **kw}

    return {
        "meta": {"label": "fixture"},
        "sources": {
            "community_fund_a": {
                "funder_type": "outside",
                "payer": "community_fund_a",
                "grantor_key": "community_fund_a",
                "counts_as_aid": True,
                "implied_program_families": ["summer"],
            },
            "family_weekend_match": {
                "funder_type": "incentive",
                "payer": "family_weekend_match",
                "grantor_key": "family_weekend_match",
                "counts_as_aid": True,
                "implied_program_families": ["family_camp"],
            },
            "old_family_grant": {
                "funder_type": "outside",
                "payer": "old_family_fund",
                "grantor_key": "old_family_fund",
                "counts_as_aid": True,
                "implied_program_families": [],
            },
            "camp_aid": {
                "funder_type": "camp",
                "payer": "own_aid",
                "grantor_key": "",
                "counts_as_aid": True,
                "implied_program_families": [],
            },
            "application_marker": {
                "funder_type": "camp",
                "payer": "not_aid",
                "grantor_key": "",
                "counts_as_aid": False,
                "implied_program_families": [],
            },
            "lapsed_outside_grant": {
                "funder_type": "outside",
                "payer": "not_aid",
                "grantor_key": "community_fund_b",
                "counts_as_aid": False,
                "implied_program_families": [],
            },
        },
        "fund_terms": {
            "old_family_fund": [{"year": 2017, "side": "outside", "program_families": ["family_camp"]}],
            "community_fund_a": [{"year": 2017, "side": "outside", "program_families": ["summer"]}],
            "own_aid": [{"year": 2017, "side": "camp", "program_families": []}],
        },
        "seasons": {
            Y: {
                "postings": {
                    "9001": line(
                        household_cm_id=5001,
                        amount=300.0,
                        source_key="community_fund_a",
                        effective_source_key="community_fund_a",
                        attributed_person_cm_id=1000002,
                        attributed_session_cm_id=1000102,
                        request_id="req00000000001a",
                        ref_funder_type="outside",
                    ),
                    "9002": line(
                        household_cm_id=5002,
                        amount=150.0,
                        source_key="family_weekend_match",
                        effective_source_key="family_weekend_match",
                        attribution_level="session",
                        attribution_method="household_single_camper",
                        program_family="family_camp",
                        attributed_session_cm_id=1000201,
                        ref_funder_type="incentive",
                    ),
                    "9003": line(
                        household_cm_id=5003,
                        amount=90.0,
                        source_key="old_family_grant",
                        effective_source_key="old_family_grant",
                        attribution_level="ambiguous",
                        attribution_method="ambiguous",
                        program_family="",
                        ref_funder_type="outside",
                    ),
                    "9004": line(
                        household_cm_id=5004,
                        amount=60.0,
                        source_key="old_family_grant",
                        effective_source_key="old_family_grant",
                        attribution_level="ambiguous",
                        attribution_method="ambiguous",
                        program_family="",
                        ref_funder_type="outside",
                    ),
                    "9005": line(
                        household_cm_id=5001,
                        amount=1200.0,
                        source_key="camp_aid",
                        effective_source_key="camp_aid",
                        attributed_person_cm_id=1000002,
                        attributed_session_cm_id=1000102,
                        request_id="req00000000001a",
                        ref_funder_type="camp",
                    ),
                },
                "grid": {
                    "rows": [
                        {
                            "request_id": "req00000000001a",
                            "household_cm_id": 5001,
                            "pool": "summer",
                            "total_decided": 1200.0,
                            "rounds": [{"round": 1, "decided": 1200.0, "outside_budget": 0.0}],
                        },
                        {
                            "request_id": "req00000000002b",
                            "household_cm_id": 5002,
                            "pool": "family_camp",
                            "total_decided": 800.0,
                            "rounds": [{"round": 1, "decided": 800.0, "outside_budget": 0.0}],
                        },
                    ]
                },
                "budget": {
                    "pools": [
                        {
                            "pool": "summer",
                            "remaining": 5000.0,
                            "below": {"held": None, "held_asked": None, "outside_grants": 300.0, "outside_budget": 0.0},
                        },
                        {
                            "pool": "family_camp",
                            "remaining": 2000.0,
                            "below": {"held": None, "held_asked": None, "outside_grants": 0.0, "outside_budget": 0.0},
                        },
                    ],
                    "total": {
                        "remaining": 7000.0,
                        "below": {"held": None, "held_asked": None, "outside_grants": 300.0, "outside_budget": 0.0},
                    },
                    "outside_grants_off_requests": 0.0,
                },
                "register": {
                    "grants": [
                        {
                            "kind": "ledger",
                            "transaction_cm_id": 9001,
                            "commitment_id": "",
                            "household_cm_id": 5001,
                            "funder_type": "outside",
                            "session_cm_id": 1000102,
                            "amount": 300.0,
                            "requests": [{"request_id": "req00000000001a", "amount": 300.0, "offsets": "round"}],
                        },
                        {
                            "kind": "ledger",
                            "transaction_cm_id": 9002,
                            "commitment_id": "",
                            "household_cm_id": 5002,
                            "funder_type": "incentive",
                            "session_cm_id": 1000201,
                            "amount": 150.0,
                            "requests": [{"request_id": "req00000000002b", "amount": 150.0, "offsets": "incentive"}],
                        },
                        {
                            "kind": "commitment",
                            "transaction_cm_id": 0,
                            "commitment_id": "cmt000000000001",
                            "household_cm_id": 5001,
                            "funder_type": "outside",
                            "session_cm_id": 1000102,
                            "amount": 100.0,
                            "requests": [],
                        },
                    ],
                    "needs_camper": [],
                    "unmapped": [],
                    "waiting": [],
                    "expected": [{"household_cm_id": 5001, "kind": "synagogue", "person_cm_ids": [1000002]}],
                },
                "households": {
                    "5002": {
                        # The page emits grants_applied / grants_beyond_owed on every included request (⚠38 b).
                        "totals": {
                            "cost": 2000.0,
                            "decided": 800.0,
                            "grants": 0.0,
                            "family_share": 1200.0,
                            "grants_applied": 0.0,
                            "grants_beyond_owed": 0.0,
                        },
                        "requests": [
                            {
                                "row": {"request_id": "req00000000002b", "total_decided": 800.0},
                                "grants": 0.0,
                                "grants_applied": 0.0,
                                "grants_beyond_owed": 0.0,
                            }
                        ],
                    },
                    "5001": {
                        "totals": {
                            "cost": 3000.0,
                            "decided": 1200.0,
                            "grants": 300.0,
                            "family_share": 1500.0,
                            "grants_applied": 300.0,
                            "grants_beyond_owed": 0.0,
                        },
                        "requests": [
                            {
                                "row": {"request_id": "req00000000001a", "total_decided": 1200.0},
                                "grants": 300.0,
                                "grants_applied": 300.0,
                                "grants_beyond_owed": 0.0,
                            }
                        ],
                    },
                },
                "money_ledger": {
                    "rows": [
                        {"household_cm_id": 5001, "in_campminder_net": 1200.0, "outside_grants": 300.0},
                        {"household_cm_id": 5002, "in_campminder_net": 0.0, "outside_grants": 0.0},
                    ],
                    "in_campminder_net": 1200.0,
                    "outside_grants": 300.0,
                },
                "summary": {
                    "cells": [{"program": "summer", "source_family": "camp_fa", "amount": 1200.0}],
                },
                "today": {
                    "casework": [
                        {"key": "late_full_coverage", "items": 0, "request_ids": []},
                        {"key": "grants", "items": 2, "request_ids": []},
                    ],
                    "development": [{"key": "needs_group", "items": 1, "names": ["Community Fund B"]}],
                },
                "week": {
                    "development": [
                        {"key": "outside_in", "value": 300.0, "previous": 0.0},
                        {"key": "funders_edited", "value": 0.0, "previous": 0.0},
                    ]
                },
                "sources": {
                    "sources": [
                        {
                            "id": "src00000000000a",
                            "description_key": "community_fund_a",
                            "source_name": "Community Fund A grant",
                            "grantor_key": "community_fund_a",
                            "who_paid": "another funder",
                            "needs_group": False,
                        },
                        {
                            "id": "src00000000000b",
                            "description_key": "application_marker",
                            "source_name": "Application marker",
                            "grantor_key": "",
                            "who_paid": "the camp",
                            "needs_group": False,
                        },
                        {
                            "id": "src00000000000c",
                            "description_key": "lapsed_outside_grant",
                            "source_name": "Lapsed outside grant",
                            "grantor_key": "community_fund_b",
                            "who_paid": "another funder",
                            "needs_group": True,
                        },
                    ]
                },
                "funding_sources": {
                    "sources": [
                        {
                            "description_key": "camp_aid",
                            "group": "all",
                            "group_label": "All",
                            "families": ["summer", "family_camp"],
                            "needs_group": False,
                        },
                        {
                            "description_key": "community_fund_a",
                            "group": "summer",
                            "group_label": "Summer",
                            "families": ["summer"],
                            "needs_group": False,
                        },
                        {
                            "description_key": "lapsed_outside_grant",
                            "group": None,
                            "group_label": "",
                            "families": [],
                            "needs_group": True,
                        },
                    ],
                    "rows": [
                        {
                            "section": "camp",
                            "kind": "description",
                            "grantor_key": "",
                            "name": "Camp aid",
                            "group": "all",
                            "group_label": "All",
                            "needs_group": False,
                            "descriptions": [{"description_key": "camp_aid", "group": "all", "families": ["summer"]}],
                        },
                        {
                            "section": "outside",
                            "kind": "funder",
                            "grantor_key": "community_fund_b",
                            "name": "Community Fund B",
                            "group": None,
                            "group_label": "",
                            "needs_group": True,
                            "descriptions": [{"description_key": "lapsed_outside_grant", "needs_group": True}],
                        },
                        {
                            "section": "outside",
                            "kind": "funder",
                            "grantor_key": "community_fund_a",
                            "name": "Community Fund A",
                            "group": "summer",
                            "group_label": "Summer",
                            "needs_group": False,
                            "descriptions": [{"description_key": "community_fund_a", "needs_group": False}],
                        },
                    ],
                },
                "development": {"rows": [{"key": "need_based", "group": None, "values": [1200.0]}]},
                "history": {"total": 12, "kind_counts": [{"kind": "money", "operations": 5}]},
            }
        },
        "timings": {
            Y: {
                "requests": {"cold_ms": [1000.0, 1000.0, 1000.0], "warm_ms": [100.0] * 5, "bad_status": []},
                "development": {"cold_ms": [2000.0, 2000.0, 2000.0], "warm_ms": [1000.0] * 5, "bad_status": []},
                **{
                    read: {"cold_ms": [500.0] * 3, "warm_ms": [200.0] * 5, "bad_status": []}
                    for read in ("ledger", "sources", "funding_sources", "register")
                },
            }
        },
    }


def _season(snap: dict[str, Any]) -> dict[str, Any]:
    season: dict[str, Any] = snap["seasons"][Y]
    return season


def _grant(snap: dict[str, Any], txn: int) -> dict[str, Any]:
    return next(g for g in _season(snap)["register"]["grants"] if g["transaction_cm_id"] == txn)


def _row(rows: list[dict[str, Any]], **match: Any) -> dict[str, Any]:
    return next(r for r in rows if all(r.get(k) == v for k, v in match.items()))


def _paths(diffs: list[Any]) -> set[str]:
    return {d.path for d in diffs}


def _allowed_only_by(rule: str, before: dict[str, Any], after: dict[str, Any]) -> None:
    """The rule explains every difference on its own, and no other rule explains any of them."""
    alone = diff_snapshots(before, after, allow=[rule])
    assert alone.differences, "the case must differ"
    assert alone.unexplained == [], [(d.path, d.before, d.after) for d in alone.unexplained]
    assert {d.rule for d in alone.differences} == {rule}
    others = diff_snapshots(before, after, allow=[r for r in ALL_RULES if r != rule])
    assert _paths(others.unexplained) == _paths(alone.differences)


def _never_allowed(before: dict[str, Any], after: dict[str, Any]) -> None:
    report = diff_snapshots(before, after, allow=ALL_RULES)
    assert report.unexplained, "every difference was explained: a false pass"
    assert not report.passed


# --- The brief's five ------------------------------------------------------------------------------------------------


def test_diff_passes_identical_snapshots() -> None:
    report = diff_snapshots(_base(), _base(), allow=[])
    assert report.differences == []
    assert report.timing_failures == []
    assert report.passed


def test_diff_flags_an_unexplained_award_change() -> None:
    before, after = _base(), _base()
    _row(_season(after)["grid"]["rows"], request_id="req00000000001a")["total_decided"] = 1100.0
    report = diff_snapshots(before, after, allow=ALL_RULES)
    assert not report.passed
    assert _paths(report.unexplained) == {"seasons/2026/grid/rows[req00000000001a]/total_decided"}
    (d,) = report.unexplained
    assert (d.before, d.after) == (1200.0, 1100.0)


def test_diff_allows_the_old_incentive_type_reclassification_only() -> None:
    before, after = _base(), _base()
    # The old-incentive line now reads as an outside grant that offsets its request.
    g = _grant(after, 9002)
    g["funder_type"] = "outside"
    g["requests"][0]["offsets"] = "round"
    hh = _season(after)["households"]["5002"]
    hh["totals"]["grants"] = 150.0
    hh["totals"]["family_share"] = 1050.0
    hh["requests"][0]["grants"] = 150.0
    _allowed_only_by("old-incentive-type", before, after)

    # The same change on an outside line, or the award on the old-incentive household, is not the rule's.
    other = _base()
    _grant(other, 9001)["requests"][0]["offsets"] = "after_offer"
    _never_allowed(before, other)
    award = _base()
    _season(award)["households"]["5002"]["totals"]["decided"] = 750.0
    _never_allowed(before, award)
    award_row = _base()
    _season(award_row)["households"]["5002"]["requests"][0]["row"]["total_decided"] = 750.0
    _never_allowed(before, award_row)


def test_diff_fails_a_warm_read_slower_than_the_threshold() -> None:
    before = _base()
    # requests: 100 ms warm, so the limit is 100 + max(10, 50) = 150 ms.
    ok = _base()
    ok["timings"][Y]["requests"]["warm_ms"] = [140.0] * 5
    assert diff_snapshots(before, ok, allow=[]).timing_failures == []
    slow = _base()
    slow["timings"][Y]["requests"]["warm_ms"] = [160.0, 158.0, 155.0, 170.0, 151.0]
    report = diff_snapshots(before, slow, allow=ALL_RULES)
    assert not report.passed
    assert len(report.timing_failures) == 1
    assert "requests" in report.timing_failures[0]
    assert "warm" in report.timing_failures[0]
    # development: 1000 ms warm, so 10% (100 ms) is the larger margin.
    dev_ok = _base()
    dev_ok["timings"][Y]["development"]["warm_ms"] = [1090.0] * 5
    assert diff_snapshots(before, dev_ok, allow=[]).timing_failures == []
    dev_slow = _base()
    dev_slow["timings"][Y]["development"]["warm_ms"] = [1110.0] * 5
    assert len(diff_snapshots(before, dev_slow, allow=[]).timing_failures) == 1


def test_diff_fails_a_cold_build_slower_than_20_percent() -> None:
    before = _base()
    ok = _base()
    ok["timings"][Y]["requests"]["cold_ms"] = [1190.0, 1150.0, 1300.0]  # median 1190 < 1200
    assert diff_snapshots(before, ok, allow=[]).timing_failures == []
    slow = _base()
    slow["timings"][Y]["requests"]["cold_ms"] = [1250.0, 1210.0, 1400.0]  # median 1250 > 1200
    report = diff_snapshots(before, slow, allow=ALL_RULES)
    assert not report.passed
    assert len(report.timing_failures) == 1
    assert "cold" in report.timing_failures[0]


def test_diff_fails_a_timing_measured_on_one_side_only() -> None:
    after = _base()
    del after["timings"][Y]["development"]
    report = diff_snapshots(_base(), after, allow=[])
    assert not report.passed
    assert any("development" in f for f in report.timing_failures)


# --- One test per allowed rule: exactly its paths, nothing else ------------------------------------------------------


def test_old_incentive_type_covers_its_lines_offsets_shares_and_aggregates() -> None:
    before, after = _base(), _base()
    s = _season(after)
    _grant(after, 9002)["funder_type"] = "outside"
    _row(s["budget"]["pools"], pool="family_camp")["below"]["outside_grants"] = 150.0
    s["budget"]["total"]["below"]["outside_grants"] = 450.0
    late = _row(s["today"]["casework"], key="late_full_coverage")
    late["items"] = 1
    late["request_ids"] = ["req00000000002b"]
    _row(s["week"]["development"], key="outside_in")["value"] = 450.0
    _allowed_only_by("old-incentive-type", before, after)


def test_old_incentive_type_does_not_reach_other_pools_lines_or_remaining() -> None:
    before = _base()
    summer_below = _base()
    _row(_season(summer_below)["budget"]["pools"], pool="summer")["below"]["outside_grants"] = 450.0
    _never_allowed(before, summer_below)
    remaining = _base()
    _row(_season(remaining)["budget"]["pools"], pool="family_camp")["remaining"] = 1850.0
    _never_allowed(before, remaining)
    other_household = _base()
    _row(_season(other_household)["money_ledger"]["rows"], household_cm_id=5001)["outside_grants"] = 450.0
    _never_allowed(before, other_household)
    edited = _base()
    _row(_season(edited)["week"]["development"], key="funders_edited")["value"] = 1.0
    _never_allowed(before, edited)
    attribution = _base()
    _season(attribution)["postings"]["9002"]["attributed_session_cm_id"] = 1000202
    _never_allowed(before, attribution)


def test_old_incentive_type_needs_the_line_old_type_from_the_before_snapshot() -> None:
    # A season with no old-incentive line: the aggregates it would allow stay closed.
    before = _base()
    _grant(before, 9002)["funder_type"] = "outside"
    _season(before)["postings"]["9002"]["ref_funder_type"] = "outside"
    before["sources"]["family_weekend_match"]["funder_type"] = "outside"
    after = copy.deepcopy(before)
    _row(_season(after)["today"]["casework"], key="late_full_coverage")["items"] = 1
    _never_allowed(before, after)


def test_undecided_in_needs_attention_covers_the_unmapped_list_only() -> None:
    before, after = _base(), _base()
    _season(after)["register"]["unmapped"] = [
        {"source_id": "src000000000001", "description_key": "new_line", "lines": 2, "amount": 80.0}
    ]
    _allowed_only_by("undecided-in-needs-attention", before, after)
    total = _base()
    _row(_season(total)["today"]["casework"], key="grants")["items"] = 3
    _never_allowed(before, total)


def test_not_aid_description_words_covers_who_paid_cleared_and_needs_group_off() -> None:
    before, after = _base(), _base()
    s = _season(after)
    _row(s["sources"]["sources"], description_key="application_marker")["who_paid"] = None
    _row(s["sources"]["sources"], description_key="lapsed_outside_grant")["who_paid"] = None
    _row(s["sources"]["sources"], description_key="lapsed_outside_grant")["needs_group"] = False
    _row(s["funding_sources"]["sources"], description_key="lapsed_outside_grant")["needs_group"] = False
    row = _row(s["funding_sources"]["rows"], grantor_key="community_fund_b")
    row["needs_group"] = False
    row["descriptions"][0]["needs_group"] = False
    dev = _row(s["today"]["development"], key="needs_group")
    dev["items"] = 0
    dev["names"] = []
    _allowed_only_by("not-aid-description-words", before, after)


def test_not_aid_description_words_refuses_other_values_and_descriptions() -> None:
    before = _base()
    named = _base()
    _row(_season(named)["sources"]["sources"], description_key="application_marker")["who_paid"] = "another funder"
    _never_allowed(before, named)
    switched_on = _base()
    _row(_season(switched_on)["sources"]["sources"], description_key="community_fund_a")["needs_group"] = True
    _never_allowed(before, switched_on)
    counted = _base()
    _row(_season(counted)["sources"]["sources"], description_key="community_fund_a")["who_paid"] = None
    _never_allowed(before, counted)


def test_camp_description_no_group_covers_the_camp_description_on_funding_sources() -> None:
    before, after = _base(), _base()
    s = _season(after)
    camp = _row(s["funding_sources"]["sources"], description_key="camp_aid")
    camp.update(group=None, group_label="", families=[])
    row = _row(s["funding_sources"]["rows"], section="camp")
    row.update(group=None, group_label="")
    row["descriptions"][0].update(group=None, families=[])
    _allowed_only_by("camp-description-no-group", before, after)
    outside = _base()
    _row(_season(outside)["funding_sources"]["sources"], description_key="community_fund_a")["families"] = []
    _never_allowed(before, outside)


def test_one_household_line_joins_fund_allows_one_posting_and_no_second() -> None:
    before, after = _base(), _base()
    p = _season(after)["postings"]["9003"]
    p.update(attributed_session_cm_id=1000201, program_family="family_camp", attribution_method="fund_families")
    _allowed_only_by("one-household-line-joins-fund", before, after)

    two = copy.deepcopy(after)
    _season(two)["postings"]["9004"]["attributed_session_cm_id"] = 1000201
    report = diff_snapshots(before, two, allow=ALL_RULES)
    assert not report.passed
    assert "seasons/2026/postings/9004/attributed_session_cm_id" in _paths(report.unexplained)
    assert "seasons/2026/postings/9003/attributed_session_cm_id" in _paths(report.unexplained)

    out_of_scope = _base()
    _season(out_of_scope)["postings"]["9001"]["attributed_session_cm_id"] = 1000103
    _never_allowed(before, out_of_scope)


def test_fund_fields_added_allows_new_fund_fields_but_never_a_changed_one() -> None:
    before, after = _base(), _base()
    s = _season(after)
    s["summary"]["funds"] = [{"key": "community_fund_a", "name": "Community Fund A", "side": "outside"}]
    s["summary"]["fund_cells"] = [{"program": "summer", "fund_key": "own_aid", "amount": 1200.0}]
    _allowed_only_by("fund-fields-added", before, after)

    changed_before = _base()
    _season(changed_before)["summary"]["funds"] = [{"key": "own_aid", "name": "Camp's own aid", "side": "camp"}]
    changed_after = copy.deepcopy(changed_before)
    _season(changed_after)["summary"]["funds"][0]["side"] = "outside"
    _never_allowed(changed_before, changed_after)
    dropped = copy.deepcopy(changed_before)
    _season(dropped)["summary"]["funds"] = []
    _never_allowed(changed_before, dropped)

    keyed_before = _base()
    _row(_season(keyed_before)["money_ledger"]["rows"], household_cm_id=5001)["fund_key"] = "own_aid"
    keyed_after = copy.deepcopy(keyed_before)
    _row(_season(keyed_after)["money_ledger"]["rows"], household_cm_id=5001)["fund_key"] = "community_fund_a"
    _never_allowed(keyed_before, keyed_after)


def test_not_aid_lines_synced_allows_new_postings_of_not_aid_descriptions_only() -> None:
    before, after = _base(), _base()
    template = dict(_season(after)["postings"]["9001"])
    _season(after)["postings"]["9006"] = {
        **template,
        "source_key": "lapsed_outside_grant",
        "effective_source_key": "lapsed_outside_grant",
        "request_id": "",
    }
    _allowed_only_by("not-aid-lines-synced", before, after)
    counted = _base()
    _season(counted)["postings"]["9007"] = {**template, "request_id": ""}
    _never_allowed(before, counted)


def test_history_chip_counts_never_move() -> None:
    before, after = _base(), _base()
    _row(_season(after)["history"]["kind_counts"], kind="money")["operations"] = 6
    _never_allowed(before, after)


def test_a_rule_left_out_of_allow_explains_nothing() -> None:
    before, after = _base(), _base()
    _grant(after, 9002)["funder_type"] = "outside"
    report = diff_snapshots(before, after, allow=[])
    assert _paths(report.unexplained) == {"seasons/2026/register/grants[ledger|9002|]/funder_type"}


def test_an_added_or_removed_row_is_a_difference() -> None:
    before, after = _base(), _base()
    _season(after)["register"]["expected"] = []
    report = diff_snapshots(before, after, allow=ALL_RULES)
    assert _paths(report.unexplained) == {"seasons/2026/register/expected[5001|synagogue]"}


def test_every_rule_names_its_paths_and_why() -> None:
    for name, rule in RULES.items():
        assert rule.name == name
        assert rule.why.strip()
        assert rule.paths


# --- The command line ------------------------------------------------------------------------------------------------


def test_main_diff_exits_0_on_a_clean_pair_and_1_on_an_unexplained_change(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    before = tmp_path / "before.json"
    after = tmp_path / "after.json"
    before.write_text(json.dumps(_base()))
    after.write_text(json.dumps(_base()))
    assert main(["diff", str(before), str(after), "--allow", "old-incentive-type"]) == 0

    changed = _base()
    _row(_season(changed)["grid"]["rows"], request_id="req00000000001a")["total_decided"] = 1100.0
    after.write_text(json.dumps(changed))
    assert main(["diff", str(before), str(after), "--allow", ",".join(ALL_RULES)]) == 1
    out = capsys.readouterr().out
    assert "seasons/2026/grid/rows[req00000000001a]/total_decided" in out
    assert "1200.0 -> 1100.0" in out


def test_main_diff_refuses_an_unknown_rule(tmp_path: Path) -> None:
    snap = tmp_path / "s.json"
    snap.write_text(json.dumps(_base()))
    assert main(["diff", str(snap), str(snap), "--allow", "no-such-rule"]) == 2


# --- Fix round 1: every false pass the review found must now read UNEXPLAINED ----------------------------------------


def test_review_c1_the_same_failed_read_on_both_sides_is_unexplained() -> None:
    before, after = _base(), _base()
    for snap in (before, after):
        _season(snap)["register"] = {"_status": 500, "_detail": {"detail": "Internal server error"}}
        _season(snap)["households"] = {}
    report = diff_snapshots(before, after, allow=ALL_RULES)
    assert not report.passed
    assert "seasons/2026/register" in _paths(report.unexplained)


def test_review_c1_a_failed_timed_read_fails_the_timing() -> None:
    after = _base()
    after["timings"][Y]["requests"]["bad_status"] = [500]
    report = diff_snapshots(_base(), after, allow=ALL_RULES)
    assert not report.passed
    assert any("requests" in f and "500" in f for f in report.timing_failures)


class FakeHttp:
    """The snapshot's client, answering from a table: path -> (status, body). Every unlisted read answers 200 with an
    empty season's body."""

    def __init__(self, routes: dict[str, tuple[int, Any]], pb: dict[str, list[dict[str, Any]]]) -> None:
        self.routes = routes
        self.pb = pb

    def request(
        self, method: str, path: str, *, params: Any = None, body: Any = None, pb: bool = False
    ) -> tuple[int, Any, float]:
        if method != "GET":
            return 200, {}, 1.0
        # Unlisted reads answer as the real API's empty season does (History always carries its chip counts).
        empty: Any = {"total": 0, "kind_counts": []} if "/history/" in path else {}
        status, data = self.routes.get(path, (200, empty))
        return status, data, 1.0

    def ok(self, method: str, path: str, **kw: Any) -> Any:
        status, data, _ = self.request(method, path, **kw)
        if status >= 300:
            raise SystemExit(f"{path} {status}")
        return data

    def pb_records(self, collection: str, fields: Any, filter_: str = "") -> list[dict[str, Any]]:
        return self.pb.get(collection, [])


_PB: dict[str, list[dict[str, Any]]] = {
    "aid_postings": [],
    "aid_sources": [{"description_key": "community_fund_a", "payer": "community_fund_a"}],
    "aid_fund_terms": [],
}


def test_review_c1_a_snapshot_read_that_fails_stops_the_snapshot() -> None:
    http = FakeHttp({"/api/financial-aid/grants/2026": (500, {"detail": "Internal server error"})}, _PB)
    with pytest.raises(SystemExit, match="register"):
        snapshot(http, [2026], [], warm_runs=1, cold_runs=1)


def test_review_c1_allow_missing_lets_a_named_section_through_but_diff_still_fails_it() -> None:
    http = FakeHttp({"/api/financial-aid/grants/2026": (500, {"detail": "Internal server error"})}, _PB)
    snap = snapshot(http, [2026], [], warm_runs=1, cold_runs=1, allow_missing=frozenset({"register"}))
    assert snap["seasons"]["2026"]["register"]["_status"] == 500
    assert not diff_snapshots(snap, copy.deepcopy(snap), allow=ALL_RULES).passed


def test_review_c1_a_timed_read_that_fails_is_recorded_and_fails_the_timing() -> None:
    http = FakeHttp({"/api/financial-aid/decisions/2026/grid": (503, {})}, _PB)
    snap = snapshot(
        http, [2025], [2026], warm_runs=2, cold_runs=1, allow_missing=frozenset({"grid"})
    )  # 2025 is read; 2026 only timed
    assert snap["timings"]["2026"]["requests"]["bad_status"]
    ok = copy.deepcopy(snap)
    ok["timings"]["2026"]["requests"]["bad_status"] = []
    assert diff_snapshots(ok, snap, allow=ALL_RULES).timing_failures


def test_review_c1_duplicate_description_keys_stop_the_snapshot() -> None:
    pb = {**_PB, "aid_sources": _PB["aid_sources"] * 2}
    with pytest.raises(SystemExit, match="community_fund_a"):
        snapshot(FakeHttp({}, pb), [2026], [], warm_runs=1, cold_runs=1)


def test_review_c2a_the_camp_award_below_the_line_on_the_grid_never_moves() -> None:
    after = _base()
    _row(_season(after)["grid"]["rows"], request_id="req00000000002b")["rounds"][0]["outside_budget"] = 150.0
    _never_allowed(_base(), after)


def test_review_c2b_only_the_outside_grants_below_the_line_may_move() -> None:
    for field_name in ("held_asked", "outside_budget"):
        after = _base()
        _row(_season(after)["budget"]["pools"], pool="family_camp")["below"][field_name] = 99.0
        _never_allowed(_base(), after)
        total = _base()
        _season(total)["budget"]["total"]["below"][field_name] = 99.0
        _never_allowed(_base(), total)


def test_review_c2c_a_request_of_the_household_not_on_the_line_is_out_of_scope() -> None:
    before = _base()
    _season(before)["grid"]["rows"].append(
        {"request_id": "req00000000003c", "household_cm_id": 5002, "pool": "summer", "total_decided": 400.0}
    )
    after = copy.deepcopy(before)
    _row(_season(after)["budget"]["pools"], pool="summer")["below"]["outside_grants"] = 450.0
    _never_allowed(before, after)


def test_review_i3_late_full_coverage_takes_only_the_old_incentive_requests() -> None:
    after = _base()
    late = _row(_season(after)["today"]["casework"], key="late_full_coverage")
    late["items"] = 1
    late["request_ids"] = ["req00000000001a"]
    _never_allowed(_base(), after)


def test_review_i3_the_season_award_count_never_moves() -> None:
    after = _base()
    _season(after)["week"]["development"].append({"key": "awards", "value": 3.0, "previous": 0.0})
    before = _base()
    _season(before)["week"]["development"].append({"key": "awards", "value": 2.0, "previous": 0.0})
    _never_allowed(before, after)


def test_review_i3_needs_group_on_today_may_only_fall_by_not_aid_funders() -> None:
    before = _base()
    rises = _base()
    _row(_season(rises)["today"]["development"], key="needs_group")["items"] = 2
    _never_allowed(before, rises)
    other_name = _base()
    _row(_season(other_name)["today"]["development"], key="needs_group")["names"] = ["Community Fund A"]
    _never_allowed(before, other_name)


def test_review_i4_the_camp_description_may_only_lose_its_families_and_group() -> None:
    before = _base()
    gained = _base()
    _row(_season(gained)["funding_sources"]["sources"], description_key="camp_aid")["families"] = [
        "summer",
        "family_camp",
        "teen",
    ]
    _never_allowed(before, gained)
    regrouped = _base()
    _row(_season(regrouped)["funding_sources"]["sources"], description_key="camp_aid")["group"] = "summer"
    _never_allowed(before, regrouped)


def test_review_i4_a_camp_section_row_of_another_description_is_out_of_scope() -> None:
    before = _base()
    _season(before)["funding_sources"]["rows"].append(
        {
            "section": "camp",
            "kind": "description",
            "grantor_key": "",
            "name": "Application marker",
            "group": "all",
            "group_label": "All",
            "needs_group": False,
            "descriptions": [{"description_key": "application_marker", "group": "all"}],
        }
    )
    after = copy.deepcopy(before)
    _row(_season(after)["funding_sources"]["rows"], name="Application marker")["group"] = None
    _never_allowed(before, after)


def test_review_i5_rows_whose_joined_keys_collide_are_still_compared() -> None:
    before = _base()
    rows = _season(before)["funding_sources"]["rows"]
    rows.append({**rows[1], "grantor_key": "fund|x", "name": "y"})
    rows.append({**rows[1], "grantor_key": "fund", "name": "x|y"})
    after = copy.deepcopy(before)
    _season(after)["funding_sources"]["rows"][-2]["needs_group"] = False
    report = diff_snapshots(before, after, allow=[])
    assert report.unexplained, "a change on a row whose key collides must still be seen"


def test_review_i6_a_snapshot_refuses_a_host_that_is_not_local(tmp_path: Path) -> None:
    is_local_base = who_pays_proof.is_local_base
    assert is_local_base("http://localhost:8356")
    assert is_local_base("http://127.0.0.1:8456")
    assert not is_local_base("https://dashboard.example.org")
    assert main(["snapshot", "--base", "https://dashboard.example.org", "--out", str(tmp_path / "s.json")]) == 2
    assert not (tmp_path / "s.json").exists()


def test_review_minor_a_funder_with_a_counting_description_is_not_a_not_aid_funder() -> None:
    before = _base()
    before["sources"]["fund_b_counting"] = {
        "funder_type": "outside",
        "payer": "community_fund_b",
        "grantor_key": "community_fund_b",
        "counts_as_aid": True,
        "implied_program_families": [],
    }
    after = copy.deepcopy(before)
    _row(_season(after)["funding_sources"]["rows"], grantor_key="community_fund_b")["needs_group"] = False
    _never_allowed(before, after)


def test_review_minor_a_fund_row_added_to_an_existing_fund_list_is_unexplained() -> None:
    before = _base()
    _season(before)["summary"]["funds"] = [{"key": "own_aid", "name": "Camp's own aid", "side": "camp"}]
    after = copy.deepcopy(before)
    _season(after)["summary"]["funds"].append(
        {"key": "community_fund_a", "name": "Community Fund A", "side": "outside"}
    )
    _never_allowed(before, after)


def test_review_c1_no_rule_may_explain_a_failed_read_even_on_its_own_path() -> None:
    after = _base()
    _season(after)["register"]["unmapped"] = {"_status": 500, "_detail": {}}  # where undecided-in-needs-attention reads
    report = diff_snapshots(_base(), after, allow=ALL_RULES)
    assert _paths(report.unexplained) == {"seasons/2026/register/unmapped"}


# --- Fix round 2 --------------------------------------------------------------------------------------------------


def test_review2_the_after_register_cannot_widen_the_old_incentive_scope() -> None:
    # The reviewer's probe: the code under test attaches line 9002 to a summer request, then summer's outside grants
    # move. Neither may be explained: every scope comes from the before snapshot.
    before, after = _base(), _base()
    _grant(after, 9002)["requests"].append({"request_id": "req00000000001a", "amount": 50.0, "offsets": "round"})
    _row(_season(after)["budget"]["pools"], pool="summer")["below"]["outside_grants"] = 450.0
    report = diff_snapshots(before, after, allow=ALL_RULES)
    unexplained = _paths(report.unexplained)
    assert "seasons/2026/budget/pools[summer]/below/outside_grants" in unexplained
    assert "seasons/2026/register/grants[ledger|9002|]/requests[req00000000001a]" in unexplained


def test_review2_a_share_leaving_an_old_incentive_line_is_unexplained() -> None:
    after = _base()
    _grant(after, 9002)["requests"] = []
    report = diff_snapshots(_base(), after, allow=ALL_RULES)
    assert _paths(report.unexplained) == {"seasons/2026/register/grants[ledger|9002|]/requests[req00000000002b]"}


def test_review2_without_its_register_row_the_line_scope_falls_back_to_the_posting_request() -> None:
    before = _base()
    _season(before)["register"]["grants"] = [
        g for g in _season(before)["register"]["grants"] if g["transaction_cm_id"] != 9002
    ]
    _season(before)["postings"]["9002"]["request_id"] = "req00000000002b"
    after = copy.deepcopy(before)
    _row(_season(after)["budget"]["pools"], pool="family_camp")["below"]["outside_grants"] = 150.0
    _allowed_only_by("old-incentive-type", before, after)


def test_review2_a_failed_history_read_kept_by_allow_missing_never_diffs_clean() -> None:
    http = FakeHttp({"/api/financial-aid/history/2026": (500, {"detail": "Internal server error"})}, _PB)
    snap = snapshot(http, [2026], [], warm_runs=1, cold_runs=1, allow_missing=frozenset({"history"}))
    assert snap["seasons"]["2026"]["history"]["_status"] == 500
    report = diff_snapshots(snap, copy.deepcopy(snap), allow=ALL_RULES)
    assert not report.passed
    assert "seasons/2026/history" in _paths(report.unexplained)  # the History read itself, UNEXPLAINED


def test_review2_a_timing_with_no_status_record_fails() -> None:
    after = _base()
    del after["timings"][Y]["requests"]["bad_status"]
    report = diff_snapshots(_base(), after, allow=ALL_RULES)
    assert any("requests" in f for f in report.timing_failures)


def test_review2_a_2xx_body_that_is_not_json_is_a_failed_read() -> None:
    http = FakeHttp({"/api/financial-aid/decisions/2026/grid": (200, "<html>proxy error page</html>")}, _PB)
    with pytest.raises(SystemExit, match="grid"):
        snapshot(http, [2026], [], warm_runs=1, cold_runs=1)


def test_review2_a_timed_read_that_is_not_json_fails_the_timing() -> None:
    http = FakeHttp({"/api/financial-aid/decisions/2026/grid": (200, "<html>proxy error page</html>")}, _PB)
    snap = snapshot(http, [], [2026], warm_runs=1, cold_runs=1)
    assert snap["timings"]["2026"]["requests"]["bad_status"]


def test_review2_a_counting_description_named_like_a_not_aid_funder_is_not_explained() -> None:
    before = _base()
    _row(_season(before)["sources"]["sources"], description_key="community_fund_a")["source_name"] = "Community Fund B"
    after = copy.deepcopy(before)
    line = _row(_season(after)["today"]["development"], key="needs_group")
    line["items"] = 0
    line["names"] = []
    _never_allowed(before, after)


def test_review2_a_not_aid_description_with_a_funder_is_named_by_its_own_text() -> None:
    before = _base()
    _row(_season(before)["today"]["development"], key="needs_group")["names"] = ["Lapsed outside grant"]
    after = copy.deepcopy(before)
    # Scan fix 4a: the line falls only by a not-aid description whose own needs_group turns off.
    _row(_season(after)["sources"]["sources"], description_key="lapsed_outside_grant")["needs_group"] = False
    line = _row(_season(after)["today"]["development"], key="needs_group")
    line["items"] = 0
    line["names"] = []
    _allowed_only_by("not-aid-description-words", before, after)


# --- Fix round 3 --------------------------------------------------------------------------------------------------


def test_review3_a_share_renaming_its_request_field_is_unexplained() -> None:
    # Probe (a): the after share drops request_id for another field, so the shares fall back to position.
    before, after = _base(), _base()
    _grant(after, 9002)["requests"] = [{"request": "req00000000001a", "amount": 150.0, "offsets": "round"}]
    report = diff_snapshots(before, after, allow=ALL_RULES)
    assert not report.passed
    assert any("/requests" in d.path for d in report.unexplained)


def test_review3_shares_with_a_repeated_request_are_unexplained() -> None:
    # Probe (b): duplicate request ids force positional keys; a share moving to another request must not pass.
    before, after = _base(), _base()
    _grant(before, 9002)["requests"] = [
        {"request_id": "req00000000002b", "amount": 75.0, "offsets": "incentive"},
        {"request_id": "req00000000002b", "amount": 75.0, "offsets": "incentive"},
    ]
    _grant(after, 9002)["requests"] = [
        {"request_id": "req00000000001a", "amount": 75.0, "offsets": "round"},
        {"request_id": "req00000000001a", "amount": 75.0, "offsets": "round"},
    ]
    report = diff_snapshots(before, after, allow=ALL_RULES)
    assert not report.passed
    assert any("/requests" in d.path for d in report.unexplained)


def test_review3_a_share_keyed_by_something_else_than_its_request_is_unexplained() -> None:
    # Shares keyed by round (request_id absent on both sides) may not move a request field either.
    before, after = _base(), _base()
    _grant(before, 9002)["requests"] = [{"round": 1, "request": "req00000000002b", "amount": 150.0}]
    _grant(after, 9002)["requests"] = [{"round": 1, "request": "req00000000001a", "amount": 150.0}]
    assert not diff_snapshots(before, after, allow=ALL_RULES).passed


def test_review3_a_household_page_share_moving_request_is_unexplained() -> None:
    before, after = _base(), _base()
    for snap, rid in ((before, "req00000000002b"), (after, "req00000000001a")):
        _season(snap)["households"]["5002"]["grants"] = [
            {
                "kind": "ledger",
                "transaction_cm_id": 9002,
                "commitment_id": "",
                "requests": [{"position": 0, "request_id": rid, "amount": 150.0}],
            }
        ]
    report = diff_snapshots(before, after, allow=ALL_RULES)
    assert not report.passed


def test_review3_an_offset_change_on_a_share_keyed_by_its_request_is_still_explained() -> None:
    before, after = _base(), _base()
    share = _grant(after, 9002)["requests"][0]
    share.update(offsets="round", round=1, round_amount=800.0)
    _allowed_only_by("old-incentive-type", before, after)


def test_review3_no_timings_on_either_side_fails() -> None:
    before, after = _base(), _base()
    before["timings"] = {}
    after["timings"] = {}
    report = diff_snapshots(before, after, allow=ALL_RULES)
    assert not report.passed
    assert report.timing_failures


def test_review3_every_required_read_must_be_timed_on_both_sides() -> None:
    for read in ("requests", "ledger", "sources", "funding_sources", "register", "development"):
        before, after = _base(), _base()
        del before["timings"][Y][read]
        del after["timings"][Y][read]
        report = diff_snapshots(before, after, allow=ALL_RULES)
        assert any(read in f for f in report.timing_failures), read


def test_review3_a_history_read_missing_its_counts_is_a_failed_read() -> None:
    http = FakeHttp({"/api/financial-aid/history/2026": (200, {"total": 3})}, _PB)
    with pytest.raises(SystemExit, match="history"):
        snapshot(http, [2026], [], warm_runs=1, cold_runs=1)
    snap = snapshot(http, [2026], [], warm_runs=1, cold_runs=1, allow_missing=frozenset({"history"}))
    report = diff_snapshots(snap, copy.deepcopy(snap), allow=ALL_RULES)
    assert not report.passed
    assert "seasons/2026/history" in _paths(report.unexplained)  # the History read itself, UNEXPLAINED


def test_review3_money_on_a_share_not_named_by_a_before_request_is_unexplained() -> None:
    # Shares keyed by round (no request_id on either side): even an offsets change alone is not the rule's, as the
    # share's key is not a request the line's before register row sat on.
    before, after = _base(), _base()
    _grant(before, 9002)["requests"] = [{"round": 1, "amount": 150.0, "offsets": "incentive"}]
    _grant(after, 9002)["requests"] = [{"round": 1, "amount": 150.0, "offsets": "round"}]
    report = diff_snapshots(before, after, allow=ALL_RULES)
    assert _paths(report.unexplained) == {"seasons/2026/register/grants[ledger|9002|]/requests[1]/offsets"}


def test_review3_money_on_a_positional_share_is_unexplained() -> None:
    before, after = _base(), _base()
    for snap in (before, after):  # two distinct share dicts, the same request twice: positional keys
        _grant(snap, 9002)["requests"] = [
            {"request_id": "req00000000002b", "amount": 75.0, "offsets": "incentive"} for _ in range(2)
        ]
    _grant(after, 9002)["requests"][0]["offsets"] = "round"
    report = diff_snapshots(before, after, allow=ALL_RULES)
    assert _paths(report.unexplained) == {"seasons/2026/register/grants[ledger|9002|]/requests[#0]/offsets"}


# --- Fix round 4 --------------------------------------------------------------------------------------------------

_HH_GRANT_9002: dict[str, Any] = {
    "kind": "ledger",
    "transaction_cm_id": 9002,
    "commitment_id": "",
    "household_cm_id": 5002,
    "person_cm_id": 0,
    "session_cm_id": 1000201,
    "funder_type": "incentive",
    "amount": 150.0,
    "in_band": False,
    "requests": [{"request_id": "req00000000002b", "amount": 150.0}],
}


def _with_household_grant(snap: dict[str, Any]) -> dict[str, Any]:
    _season(snap)["households"]["5002"]["grants"] = [copy.deepcopy(_HH_GRANT_9002)]
    return snap


def test_review4_s1_an_old_incentive_line_resplit_between_its_requests_is_unexplained() -> None:
    # The reviewer's probe: the line's money moves between two requests it sat on before. §8 changes what the grant
    # does to the family's price, never how it is split, so a share's amount may not move.
    before, after = _base(), _base()
    _grant(before, 9002)["requests"] = [
        {"request_id": "req00000000002b", "amount": 100.0, "offsets": "incentive"},
        {"request_id": "req00000000003c", "amount": 50.0, "offsets": "incentive"},
    ]
    _grant(after, 9002)["requests"] = [
        {"request_id": "req00000000002b", "amount": 50.0, "offsets": "round"},
        {"request_id": "req00000000003c", "amount": 100.0, "offsets": "round"},
    ]
    report = diff_snapshots(before, after, allow=ALL_RULES)
    assert _paths(report.unexplained) == {
        "seasons/2026/register/grants[ledger|9002|]/requests[req00000000002b]/amount",
        "seasons/2026/register/grants[ledger|9002|]/requests[req00000000003c]/amount",
    }


def test_review4_row_fields_of_an_old_incentive_line_other_than_its_type_are_unexplained() -> None:
    # The register row's money and ids are not what §8 moves: only its type and its shares' offsets are.
    cases: dict[str, Any] = {
        "amount": 999.0,
        "person_cm_id": 1000003,  # absent before: an added field
        "household_cm_id": 5003,
        "session_cm_id": 1000202,
        "counts": False,
        "grantor_key": "community_fund_a",
        "description": "outside",  # even the one value the type field may take, on another field
    }
    for name, value in cases.items():
        after = _base()
        _grant(after, 9002)[name] = value
        report = diff_snapshots(_base(), after, allow=ALL_RULES)
        assert _paths(report.unexplained) == {f"seasons/2026/register/grants[ledger|9002|]/{name}"}, name


def test_review4_an_old_incentive_line_type_may_only_become_outside() -> None:
    after = _base()
    _grant(after, 9002)["funder_type"] = "camp"
    assert _paths(diff_snapshots(_base(), after, allow=ALL_RULES).unexplained) == {
        "seasons/2026/register/grants[ledger|9002|]/funder_type"
    }


def test_review4_an_old_incentive_register_row_appearing_or_going_is_unexplained() -> None:
    gone = _base()
    _season(gone)["register"]["grants"] = [
        g for g in _season(gone)["register"]["grants"] if g["transaction_cm_id"] != 9002
    ]
    report = diff_snapshots(_base(), gone, allow=ALL_RULES)
    assert "seasons/2026/register/grants[ledger|9002|]" in _paths(report.unexplained)
    camper = _base()
    _season(camper)["register"]["needs_camper"] = [{"grant": copy.deepcopy(_grant(camper, 9002)), "candidates": []}]
    report = diff_snapshots(_base(), camper, allow=ALL_RULES)
    assert "seasons/2026/register/needs_camper[ledger|9002|]" in _paths(report.unexplained)


def test_review4_needs_camper_grant_money_of_an_old_incentive_line_is_unexplained() -> None:
    before = _base()
    _season(before)["register"]["needs_camper"] = [{"grant": copy.deepcopy(_grant(before, 9002)), "candidates": []}]
    after = copy.deepcopy(before)
    _season(after)["register"]["needs_camper"][0]["grant"]["amount"] = 999.0
    assert _paths(diff_snapshots(before, after, allow=ALL_RULES).unexplained) == {
        "seasons/2026/register/needs_camper[ledger|9002|]/grant/amount"
    }


def test_review4_household_page_grant_row_fields_other_than_in_band_and_type_are_unexplained() -> None:
    for name, value in (("amount", 999.0), ("person_cm_id", 1000003), ("session_cm_id", 1000202), ("counts", True)):
        before, after = _with_household_grant(_base()), _with_household_grant(_base())
        _season(after)["households"]["5002"]["grants"][0][name] = value
        report = diff_snapshots(before, after, allow=ALL_RULES)
        assert _paths(report.unexplained) == {f"seasons/2026/households/5002/grants[ledger|9002|]/{name}"}, name
    # A household-page share's amount is the same split as the register's: it may not move either.
    before, after = _with_household_grant(_base()), _with_household_grant(_base())
    _season(after)["households"]["5002"]["grants"][0]["requests"][0]["amount"] = 999.0
    assert _paths(diff_snapshots(before, after, allow=ALL_RULES).unexplained) == {
        "seasons/2026/households/5002/grants[ledger|9002|]/requests[req00000000002b]/amount"
    }
    # in_band may only turn on: the band now counts the grant, never stops counting it.
    before, after = _with_household_grant(_base()), _with_household_grant(_base())
    _season(before)["households"]["5002"]["grants"][0]["in_band"] = True
    _season(after)["households"]["5002"]["grants"][0]["in_band"] = False
    assert _paths(diff_snapshots(before, after, allow=ALL_RULES).unexplained) == {
        "seasons/2026/households/5002/grants[ledger|9002|]/in_band"
    }


def test_review4_a_request_card_without_an_old_incentive_share_is_unexplained() -> None:
    # The reviewer's probe: on an old-incentive household, a request the line never sat on gains grants. The card is
    # keyed by its request, and only the line's own before requests may move.
    before, after = _base(), _base()
    for snap in (before, after):
        _season(snap)["households"]["5002"]["requests"].append(
            {"row": {"request_id": "req00000000004d", "total_decided": 0.0}, "grants": 0.0}
        )
    _row_card = next(
        c for c in _season(after)["households"]["5002"]["requests"] if c["row"]["request_id"] == "req00000000004d"
    )
    _row_card["grants"] = 80.0
    assert _paths(diff_snapshots(before, after, allow=ALL_RULES).unexplained) == {
        "seasons/2026/households/5002/requests[req00000000004d]/grants"
    }


def test_review4_a_net_totals_row_of_another_description_in_the_household_is_unexplained() -> None:
    # Net totals rows are keyed household|description|…: only the old-incentive description's row may change type,
    # and only to an outside grant that does not count toward the budget.
    def rows(incentive: tuple[str, bool], other: str) -> list[dict[str, Any]]:
        return [
            {
                "posting_household_cm_id": 5002,
                "effective_source_key": key,
                "program": "family_camp",
                "attributed_person_cm_id": 0,
                "attributed_session_cm_id": 1000201,
                "funder_type": ft,
                "counts_toward_budget": budget,
            }
            for key, ft, budget in (
                ("family_weekend_match", *incentive),
                ("community_fund_a", other, False),
            )
        ]

    def unexplained(after_rows: list[dict[str, Any]]) -> set[str]:
        before, after = _base(), _base()
        _season(before)["net_totals"] = {"rows": rows(("incentive", False), "unknown")}
        _season(after)["net_totals"] = {"rows": after_rows}
        return _paths(diff_snapshots(before, after, allow=ALL_RULES).unexplained)

    row = "seasons/2026/net_totals/rows[5002|{}|family_camp|0|1000201]/{}"
    # Another description of the same household reading as outside: not the old-incentive description's row.
    assert unexplained(rows(("incentive", False), "outside")) == {row.format("community_fund_a", "funder_type")}
    # The old-incentive description's row may not become the camp's, nor count toward the budget.
    assert unexplained(rows(("camp", False), "unknown")) == {row.format("family_weekend_match", "funder_type")}
    assert unexplained(rows(("incentive", True), "unknown")) == {
        row.format("family_weekend_match", "counts_toward_budget")
    }
    # Its row reading as an outside grant is §8.
    assert unexplained(rows(("outside", False), "unknown")) == set()


def test_review4_an_old_incentive_line_in_outside_grants_lines_may_only_be_added_whole() -> None:
    # Superseded by round 5's ruling: main's Ledger already counts incentive lines as Outside grants, so neither a line
    # joining the column's lines nor a field of one may move (test_review5_the_ledgers_outside_grants_never_move).
    before, after = _base(), _base()
    _season(before)["money_ledger_lines"] = {"outside_grants": {"amount": 300.0, "lines": []}}
    _season(after)["money_ledger_lines"] = {
        "outside_grants": {"amount": 450.0, "lines": [{"transaction_cm_id": 9002, "amount": 150.0}]}
    }
    assert _paths(diff_snapshots(before, after, allow=ALL_RULES).unexplained) == {
        "seasons/2026/money_ledger_lines/outside_grants/amount",
        "seasons/2026/money_ledger_lines/outside_grants/lines[9002]",
    }


def test_review4_the_genuine_section_8_move_still_passes() -> None:
    # The old-incentive line now offsets its request: its type and its share's offset words move on the register,
    # the household page counts it in the band, and the family share on the household and on its request card falls.
    before, after = _with_household_grant(_base()), _with_household_grant(_base())
    g = _grant(after, 9002)
    g["funder_type"] = "outside"
    g["requests"][0].update(offsets="round", round=1, round_amount=800.0)
    hh = _season(after)["households"]["5002"]
    hh["grants"][0]["in_band"] = True
    hh["grants"][0]["funder_type"] = "outside"
    hh["totals"].update(grants=150.0, family_share=1050.0, grants_applied=150.0, grants_beyond_owed=0.0)
    hh["requests"][0].update(grants=150.0, grants_applied=150.0, grants_beyond_owed=0.0)
    _allowed_only_by("old-incentive-type", before, after)


# --- Fix round 5 --------------------------------------------------------------------------------------------------


def _only_unexplained(after: dict[str, Any], path: str, before: dict[str, Any] | None = None) -> None:
    report = diff_snapshots(before if before is not None else _base(), after, allow=ALL_RULES)
    assert _paths(report.unexplained) == {f"seasons/2026/{path}"}, path


def _card(snap: dict[str, Any], hh: str, rid: str) -> dict[str, Any]:
    card: dict[str, Any] = next(c for c in _season(snap)["households"][hh]["requests"] if c["row"]["request_id"] == rid)
    return card


def test_review5_d1_old_incentive_money_moves_one_way_only() -> None:
    # The reviewer's wrong-direction probes: §8 adds a grant to the family's price, so grants only rise, the family
    # share only falls, and the below-the-line outside grants and This week's Outside grants in only rise.
    hh = "households/5002"
    for field, value in (
        ("family_share", 1500.0),
        ("grants", -150.0),
        ("grants_applied", -150.0),
        ("grants_beyond_owed", -10.0),
    ):
        after = _base()
        _season(after)["households"]["5002"]["totals"][field] = value
        _only_unexplained(after, f"{hh}/totals/{field}")
    for field in ("grants", "grants_applied", "grants_beyond_owed"):
        after = _base()
        _card(after, "5002", "req00000000002b")[field] = -150.0
        _only_unexplained(after, f"{hh}/requests[req00000000002b]/{field}")
    after = _base()
    _row(_season(after)["budget"]["pools"], pool="family_camp")["below"]["outside_grants"] = -150.0
    _only_unexplained(after, "budget/pools[family_camp]/below/outside_grants")
    after = _base()
    _season(after)["budget"]["total"]["below"]["outside_grants"] = 150.0
    _only_unexplained(after, "budget/total/below/outside_grants")
    for field in ("value", "previous"):
        after = _base()
        _row(_season(after)["week"]["development"], key="outside_in")[field] = -100.0
        _only_unexplained(after, f"week/development[outside_in]/{field}")


def test_review5_d1_no_old_incentive_figure_moves_by_more_than_its_lines() -> None:
    # Line 9002 is $150 on req…2b (pool family_camp, household 5002): a move of $151 cannot be §8's.
    hh = "households/5002"
    for field, value in (("grants", 151.0), ("grants_applied", 151.0), ("grants_beyond_owed", 151.0)):
        after = _base()
        _season(after)["households"]["5002"]["totals"][field] = value
        _only_unexplained(after, f"{hh}/totals/{field}")
        after = _base()
        _card(after, "5002", "req00000000002b")[field] = value
        _only_unexplained(after, f"{hh}/requests[req00000000002b]/{field}")
    after = _base()
    _season(after)["households"]["5002"]["totals"]["family_share"] = 1049.0
    _only_unexplained(after, f"{hh}/totals/family_share")
    after = _base()
    _row(_season(after)["budget"]["pools"], pool="family_camp")["below"]["outside_grants"] = 151.0
    _only_unexplained(after, "budget/pools[family_camp]/below/outside_grants")
    after = _base()
    _season(after)["budget"]["total"]["below"]["outside_grants"] = 451.0
    _only_unexplained(after, "budget/total/below/outside_grants")
    after = _base()
    _row(_season(after)["week"]["development"], key="outside_in")["value"] = 451.0
    _only_unexplained(after, "week/development[outside_in]/value")
    # The household page's cap is its own cards' old-incentive money: a card of another request adds nothing to it.
    before, after = _base(), _base()
    for snap in (before, after):
        _season(snap)["households"]["5002"]["requests"].append(
            {"row": {"request_id": "req00000000004d"}, "grants": 0.0, "grants_applied": 0.0, "grants_beyond_owed": 0.0}
        )
    _season(after)["households"]["5002"]["totals"]["grants"] = 151.0
    _only_unexplained(after, f"{hh}/totals/grants", before)
    # A line that sits on a request is not money off requests.
    after = _base()
    _season(after)["budget"]["outside_grants_off_requests"] = 150.0
    _only_unexplained(after, "budget/outside_grants_off_requests")


def test_review5_d1_counts_rise_by_no_more_than_the_old_incentive_requests() -> None:
    def with_counts(families: int, requests: int) -> dict[str, Any]:
        snap = _base()
        below = _row(_season(snap)["budget"]["pools"], pool="family_camp")["below"]
        below["outside_grants_requests"] = {"families": families, "requests": requests}
        return snap

    before = with_counts(0, 0)
    after = with_counts(1, 1)
    _row(_season(after)["budget"]["pools"], pool="family_camp")["below"]["outside_grants"] = 150.0
    _allowed_only_by("old-incentive-type", before, after)
    _only_unexplained(with_counts(0, 2), "budget/pools[family_camp]/below/outside_grants_requests/requests", before)
    _only_unexplained(with_counts(2, 0), "budget/pools[family_camp]/below/outside_grants_requests/families", before)
    fell = with_counts(1, 0)  # from the explained after side, only the request count falls
    _row(_season(fell)["budget"]["pools"], pool="family_camp")["below"]["outside_grants"] = 150.0
    _only_unexplained(fell, "budget/pools[family_camp]/below/outside_grants_requests/requests", after)
    # Late full coverage: one old-incentive request, so at most one more item, and its request may only join.
    after = _base()
    _row(_season(after)["today"]["casework"], key="late_full_coverage")["items"] = 2
    _only_unexplained(after, "today/casework[late_full_coverage]/items")
    before = _base()
    _row(_season(before)["today"]["casework"], key="late_full_coverage")["request_ids"] = ["req00000000002b"]
    _only_unexplained(_base(), "today/casework[late_full_coverage]/request_ids[req00000000002b]", before)


def test_review5_d1_money_off_requests_moves_by_a_request_less_old_incentive_line_only() -> None:
    before = _base()
    _season(before)["postings"]["9006"] = {
        **_season(before)["postings"]["9002"],
        "amount": 40.0,
        "request_id": "",
    }
    after = copy.deepcopy(before)
    _season(after)["budget"]["outside_grants_off_requests"] = 40.0
    _allowed_only_by("old-incentive-type", before, after)
    _season(after)["budget"]["outside_grants_off_requests"] = 41.0
    _only_unexplained(after, "budget/outside_grants_off_requests", before)


def test_review5_the_ledgers_outside_grants_never_move() -> None:
    # Main's Ledger already counted incentive lines as Outside grants (financial_aid_money_ledger.py's header): a move
    # there is not §8's and shows for the controller to judge.
    after = _base()
    _row(_season(after)["money_ledger"]["rows"], household_cm_id=5002)["outside_grants"] = 150.0
    _only_unexplained(after, "money_ledger/rows[5002]/outside_grants")
    after = _base()
    _season(after)["money_ledger"]["outside_grants"] = 100.0
    _only_unexplained(after, "money_ledger/outside_grants")


def test_review5_an_offset_word_moves_only_off_incentive() -> None:
    share = "register/grants[ledger|9002|]/requests[req00000000002b]"
    # from another word
    before, after = _base(), _base()
    _grant(before, 9002)["requests"][0]["offsets"] = "pays_after_camp_aid"
    _grant(after, 9002)["requests"][0]["offsets"] = "round"
    _only_unexplained(after, f"{share}/offsets", before)
    # to a word the schema does not have
    after = _base()
    _grant(after, 9002)["requests"][0]["offsets"] = "anything"
    _only_unexplained(after, f"{share}/offsets")
    # a round that does not exist
    after = _base()
    _grant(after, 9002)["requests"][0].update(offsets="round", round=3)
    _only_unexplained(after, f"{share}/round")
    # the round's amount must be what the grid shows for that request's rounds (req…2b's Round 1 is $800)
    after = _base()
    _grant(after, 9002)["requests"][0].update(offsets="round", round=1, round_amount=99999.0)
    _only_unexplained(after, f"{share}/round_amount")
    # Leaving "incentive" for any other schema word is §8's: an unpriced request reads not_priced, a pays-last fund
    # pays_after_camp_aid (the old code answered "incentive" before either test).
    for word in ("not_priced", "pays_after_camp_aid", "after_offer"):
        after = _base()
        _grant(after, 9002)["requests"][0]["offsets"] = word
        _allowed_only_by("old-incentive-type", _base(), after)


def _split_line(pool_3c: str, household_3c: int) -> dict[str, Any]:
    """Line 9002 split $100 on req…2b (family_camp, household 5002) and $50 on req…3c."""
    snap = _base()
    _grant(snap, 9002)["requests"] = [
        {"request_id": "req00000000002b", "amount": 100.0, "offsets": "incentive"},
        {"request_id": "req00000000003c", "amount": 50.0, "offsets": "incentive"},
    ]
    _season(snap)["grid"]["rows"].append(
        {"request_id": "req00000000003c", "household_cm_id": household_3c, "pool": pool_3c, "rounds": []}
    )
    return snap


def test_review5_d1_each_cap_is_its_own_scopes_money() -> None:
    # req…3c is another household's request in another pool: household 5002's page and pool family_camp may move by
    # req…2b's $100 only, not by the line's whole $150.
    before = _split_line("summer", 5009)
    after = copy.deepcopy(before)
    _season(after)["households"]["5002"]["totals"]["grants"] = 100.0
    _row(_season(after)["budget"]["pools"], pool="family_camp")["below"]["outside_grants"] = 100.0
    _allowed_only_by("old-incentive-type", before, after)
    for figure in (
        lambda s: _season(s)["households"]["5002"]["totals"].update(grants=150.0),
        lambda s: _row(_season(s)["budget"]["pools"], pool="family_camp")["below"].update(outside_grants=150.0),
    ):
        probe = copy.deepcopy(before)
        figure(probe)
        assert not diff_snapshots(before, probe, allow=ALL_RULES).passed
    # Both requests in family_camp, of one household: two requests may join the count, one family only.
    before = _split_line("family_camp", 5002)
    _row(_season(before)["budget"]["pools"], pool="family_camp")["below"]["outside_grants_requests"] = {
        "families": 0,
        "requests": 0,
    }
    after = copy.deepcopy(before)
    _row(_season(after)["budget"]["pools"], pool="family_camp")["below"]["outside_grants_requests"] = {
        "families": 1,
        "requests": 2,
    }
    _allowed_only_by("old-incentive-type", before, after)
    _row(_season(after)["budget"]["pools"], pool="family_camp")["below"]["outside_grants_requests"]["families"] = 2
    _only_unexplained(after, "budget/pools[family_camp]/below/outside_grants_requests/families", before)


def test_review5_d1_the_family_share_never_rises_even_within_the_cap() -> None:
    after = _base()
    _season(after)["households"]["5002"]["totals"]["family_share"] = 1300.0
    _only_unexplained(after, "households/5002/totals/family_share")


# --- Scan fix 4 (#3436): tightenings ----------------------------------------------------------------------------------


def test_scan4a_needs_group_on_today_falls_by_no_more_than_the_flipped_descriptions() -> None:
    # The Funders 'Needs a group' count may fall only by the not-aid descriptions whose own needs_group flips
    # true -> false between the snapshots (Money › Sources), never by any amount.
    before = _base()
    _row(_season(before)["today"]["development"], key="needs_group")["items"] = 2
    one = copy.deepcopy(before)
    _row(_season(one)["sources"]["sources"], description_key="lapsed_outside_grant")["needs_group"] = False
    _row(_season(one)["today"]["development"], key="needs_group")["items"] = 1
    _allowed_only_by("not-aid-description-words", before, one)
    two = copy.deepcopy(one)
    _row(_season(two)["today"]["development"], key="needs_group")["items"] = 0
    _only_unexplained(two, "today/development[needs_group]/items", before)
    none_flipped = copy.deepcopy(before)
    _row(_season(none_flipped)["today"]["development"], key="needs_group")["items"] = 1
    _only_unexplained(none_flipped, "today/development[needs_group]/items", before)


def _net_row(**extra: Any) -> dict[str, Any]:
    return {
        "posting_household_cm_id": 5001,
        "effective_source_key": "camp_aid",
        "program": "summer",
        "attributed_person_cm_id": 1000002,
        "attributed_session_cm_id": 1000102,
        "amount": 1200.0,
        **extra,
    }


def test_scan4b_fund_fields_are_added_only_in_the_sections_that_gain_them() -> None:
    before = _base()
    _season(before)["net_totals"] = {"rows": [_net_row()]}
    _season(before)["money_ledger_lines"] = {"camp_aid": {"amount": 1200.0, "lines": [{"transaction_cm_id": 9005}]}}
    after = copy.deepcopy(before)
    s = _season(after)
    s["summary"]["funds"] = [{"key": "own_aid", "name": "Camp's own aid", "side": "camp"}]
    s["summary"]["fund_cells"] = [{"program": "summer", "fund_key": "own_aid", "amount": 1200.0}]
    s["net_totals"]["rows"][0]["fund_key"] = "own_aid"
    s["money_ledger_lines"]["camp_aid"]["lines"][0]["fund_key"] = "own_aid"
    _allowed_only_by("fund-fields-added", before, after)

    ledger_row = copy.deepcopy(before)
    _row(_season(ledger_row)["money_ledger"]["rows"], household_cm_id=5001)["fund_key"] = "own_aid"
    _only_unexplained(ledger_row, "money_ledger/rows[5001]/fund_key", before)
    funding = copy.deepcopy(before)
    _season(funding)["funding_sources"]["funds"] = [{"key": "own_aid"}]
    _only_unexplained(funding, "funding_sources/funds", before)
    register = copy.deepcopy(before)
    _season(register)["register"]["fund_cells"] = []
    _only_unexplained(register, "register/fund_cells", before)


def test_scan4c_development_values_are_compared_by_column() -> None:
    columns = [{"season": 2025, "basis": "r", "label": "2025"}, {"season": 2026, "basis": "P", "label": "2026"}]
    before = _base()
    _season(before)["development"] = {
        "columns": columns,
        "rows": [{"key": "need_based", "group": None, "values": [1200.0, 800.0]}],
    }
    swapped = copy.deepcopy(before)
    _season(swapped)["development"]["rows"][0]["values"] = [800.0, 1200.0]
    report = diff_snapshots(before, swapped, allow=ALL_RULES)
    assert not report.passed
    assert report.unexplained
    assert all("/development/rows[need_based|]/values" in d.path for d in report.unexplained)
    # The same figures under the same columns, the columns merely listed in another order: nothing moved.
    reordered = copy.deepcopy(before)
    _season(reordered)["development"] = {
        "columns": columns[::-1],
        "rows": [{"key": "need_based", "group": None, "values": [800.0, 1200.0]}],
    }
    assert diff_snapshots(before, reordered, allow=ALL_RULES).passed


def test_scan4d_a_camp_side_row_of_a_later_season_does_not_make_a_fund_camp_this_season() -> None:
    def cleared(snap: dict[str, Any]) -> dict[str, Any]:
        after = copy.deepcopy(snap)
        _row(_season(after)["funding_sources"]["sources"], description_key="community_fund_a").update(
            group=None, group_label="", families=[]
        )
        return after

    later = _base()
    later["fund_terms"]["community_fund_a"].append({"year": 2027, "side": "camp", "program_families": []})
    _never_allowed(later, cleared(later))
    this_season = _base()
    this_season["fund_terms"]["community_fund_a"].append({"year": 2026, "side": "camp", "program_families": []})
    _allowed_only_by("camp-description-no-group", this_season, cleared(this_season))


def test_scan4d_a_later_seasons_families_do_not_make_a_line_an_orphan_this_season() -> None:
    def joined(snap: dict[str, Any]) -> dict[str, Any]:
        after = copy.deepcopy(snap)
        _season(after)["postings"]["9003"].update(
            attributed_session_cm_id=1000201, program_family="family_camp", attribution_method="fund_families"
        )
        return after

    later = _base()
    later["fund_terms"]["old_family_fund"] = [
        {"year": 2017, "side": "outside", "program_families": []},
        {"year": 2027, "side": "outside", "program_families": ["family_camp"]},
    ]
    _never_allowed(later, joined(later))
    this_season = _base()
    this_season["fund_terms"]["old_family_fund"] = [
        {"year": 2017, "side": "outside", "program_families": []},
        {"year": 2026, "side": "outside", "program_families": ["family_camp"]},
    ]
    _allowed_only_by("one-household-line-joins-fund", this_season, joined(this_season))


def _joins_by_its_funds_families(snap: dict[str, Any]) -> dict[str, Any]:
    """§8's genuine move on 9003: placed on one session before, it is placed by its fund's families after (rule 6's
    program_family / source_implied, as pocketbase/sync/aid_attribution.go writes it)."""
    after = copy.deepcopy(snap)
    _season(after)["postings"]["9003"].update(
        attribution_level="program_family",
        attribution_method="source_implied",
        attributed_session_cm_id=0,
        program_family="family_camp",
    )
    return after


def _placed_on_a_session(snap: dict[str, Any]) -> dict[str, Any]:
    _season(snap)["postings"]["9003"].update(
        attribution_level="session",
        attribution_method="household_single_session",
        attributed_session_cm_id=1000301,
        program_family="summer",
    )
    return snap


def test_c1_a_line_with_no_person_of_its_own_may_join_its_funds_families() -> None:
    # A household-level line is one CampMinder posted with no person (person_cm_id 0); its attribution level is
    # whatever the sync then decided (here "session"), never a "household" level, which the schema does not have.
    before = _placed_on_a_session(_base())
    _allowed_only_by("one-household-line-joins-fund", before, _joins_by_its_funds_families(before))


def test_scan4e_a_line_posted_on_a_person_may_not_join_its_funds_families() -> None:
    # The same move on a line CampMinder posted on a person is not §8's: that line was never household-level.
    before = _placed_on_a_session(_base())
    _season(before)["postings"]["9003"]["person_cm_id"] = 1000003
    _never_allowed(before, _joins_by_its_funds_families(before))


def _without_person_cm_id(snap: dict[str, Any]) -> dict[str, Any]:
    """A snapshot taken before the script read person_cm_id: its postings do not carry the field."""
    old = copy.deepcopy(snap)
    for posting in _season(old)["postings"].values():
        del posting["person_cm_id"]
    return old


def test_c1_person_cm_id_read_on_one_side_only_is_not_a_move() -> None:
    report = diff_snapshots(_without_person_cm_id(_base()), _base(), allow=ALL_RULES)
    assert report.differences, "the case must differ"
    assert report.passed, [(d.path, d.before, d.after) for d in report.unexplained]
    assert {d.path.rsplit("/", 1)[1] for d in report.differences} == {"person_cm_id"}
    assert all(d.rule == "person-cm-id-read" for d in report.differences)
    # A posting field other than person_cm_id is never excused for being on one side only.
    dropped = _base()
    del _season(dropped)["postings"]["9001"]["request_id"]
    assert "seasons/2026/postings/9001/request_id" in _paths(diff_snapshots(_base(), dropped, ALL_RULES).unexplained)


def test_c1_an_old_before_snapshot_takes_the_lines_person_from_the_after_side() -> None:
    before = _placed_on_a_session(_base())
    genuine = _joins_by_its_funds_families(before)
    assert diff_snapshots(_without_person_cm_id(before), genuine, allow=ALL_RULES).passed
    on_a_person = copy.deepcopy(genuine)
    _season(on_a_person)["postings"]["9003"]["person_cm_id"] = 1000003
    report = diff_snapshots(_without_person_cm_id(before), on_a_person, allow=ALL_RULES)
    assert "seasons/2026/postings/9003/attribution_level" in _paths(report.unexplained)


class _SyncStatus:
    """The stack's sync routes for run_aid_sync: the POST starts the run; each status read answers the next entry of
    `slots` (the last one again once they run out)."""

    def __init__(self, slots: list[dict[str, Any]]) -> None:
        self.slots = slots
        self.posts = 0

    def request(self, method: str, path: str, **kw: Any) -> tuple[int, Any, float]:
        assert (method, path) == ("POST", "/api/custom/sync/aid-postings")
        self.posts += 1
        return 200, {"status": "started"}, 1.0

    def ok(self, method: str, path: str, **kw: Any) -> Any:
        assert (method, path) == ("GET", "/api/custom/sync/status")
        slot = self.slots.pop(0) if len(self.slots) > 1 else self.slots[0]
        return {"aid_postings": slot}


def _wait(monkeypatch: pytest.MonkeyPatch, slots: list[dict[str, Any]]) -> None:
    monkeypatch.setattr("scripts.financial_aid.who_pays_proof.time.sleep", lambda _s: None)
    who_pays_proof.run_aid_sync(_SyncStatus(slots), 2026, timeout_s=0.2)  # type: ignore[arg-type]


def test_scan4f_the_sync_wait_accepts_the_run_it_started(monkeypatch: pytest.MonkeyPatch) -> None:
    _wait(
        monkeypatch,
        [
            {"run_token": "old", "status": "success", "year": 2026},
            {"run_token": "ours", "status": "running", "year": 2026},
            {"run_token": "ours", "status": "running", "year": 2026},
            {"run_token": "ours", "status": "success", "year": 2026},
        ],
    )


class _SeasonStatus(_SyncStatus):
    """_SyncStatus that answers a status read only when it names the season (`year`), as the route's own selector
    (pocketbase/sync/api.go statusYearParam) shows that season's slot."""

    def __init__(self, slots: list[dict[str, Any]]) -> None:
        super().__init__(slots)
        self.status_params: list[Any] = []

    def ok(self, method: str, path: str, **kw: Any) -> Any:
        self.status_params.append(kw.get("params"))
        return super().ok(method, path, **kw)


def test_m6_the_sync_wait_reads_the_status_of_the_season_it_runs(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("scripts.financial_aid.who_pays_proof.time.sleep", lambda _s: None)
    http = _SeasonStatus(
        [
            {"run_token": "old", "status": "success", "year": 2025},
            {"run_token": "ours", "status": "success", "year": 2025},
        ]
    )
    who_pays_proof.run_aid_sync(http, 2025, timeout_s=0.2)  # type: ignore[arg-type]
    assert http.status_params == [{"year": 2025}] * 2  # the slot before the POST, and the run it started


def test_scan4f_the_sync_wait_never_accepts_another_runs_result(monkeypatch: pytest.MonkeyPatch) -> None:
    # Another season's run in the slot after the POST is not this one.
    with pytest.raises(SystemExit):
        _wait(
            monkeypatch,
            [
                {"run_token": "old", "status": "success", "year": 2026},
                {"run_token": "other", "status": "success", "year": 2025},
            ],
        )
    # This run replaced in the slot by another before it was seen to finish: its own ending is unknown.
    with pytest.raises(SystemExit):
        _wait(
            monkeypatch,
            [
                {"run_token": "old", "status": "success", "year": 2026},
                {"run_token": "ours", "status": "running", "year": 2026},
                {"run_token": "next", "status": "success", "year": 2026},
            ],
        )
