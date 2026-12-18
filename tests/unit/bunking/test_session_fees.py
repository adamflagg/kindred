"""An AG session's fee is its parent's (owner, 2026-12-18): the one rule every pricing read goes through."""

from __future__ import annotations

from decimal import Decimal

from bunking.session_fees import ag_fee_parents, inherit_ag_fees

D = Decimal


def test_an_ag_session_takes_its_parents_fee_and_its_own_is_ignored() -> None:
    parents = ag_fee_parents([(1001, "main", None), (1002, "ag", 1001)])
    assert inherit_ag_fees({1001: D("4200"), 1002: D("999")}, parents) == {1001: D("4200"), 1002: D("4200")}


def test_an_ag_session_with_no_fee_of_its_own_still_takes_its_parents() -> None:
    parents = ag_fee_parents([(1001, "main", None), (1002, "ag", 1001)])
    assert inherit_ag_fees({1001: D("4200")}, parents) == {1001: D("4200"), 1002: D("4200")}


def test_an_ag_session_with_no_parent_has_no_fee() -> None:
    parents = ag_fee_parents([(1002, "ag", None), (1003, "ag", 0)])
    assert inherit_ag_fees({1002: D("999"), 1003: D("999")}, parents) == {}


def test_an_ag_session_whose_parent_has_no_fee_has_none() -> None:
    parents = ag_fee_parents([(1001, "main", None), (1002, "ag", 1001)])
    assert inherit_ag_fees({1002: D("999")}, parents) == {}


def test_every_other_session_keeps_its_own_fee() -> None:
    parents = ag_fee_parents([(1001, "main", None), (1004, "embedded", 1001), (1005, "family", None)])
    fees = {1001: D("4200"), 1004: D("2100"), 1005: D("900")}
    assert inherit_ag_fees(fees, parents) == fees
    assert parents == {}


def test_ag_fee_parents_names_each_ag_session_and_its_parent() -> None:
    assert ag_fee_parents([(1001, "main", None), (1002, "ag", 1001), (1003, "ag", None)]) == {1002: 1001, 1003: None}
