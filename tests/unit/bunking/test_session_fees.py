"""An AG session's fee is its parent's (owner, 2026-12-18) and an Adult Reg's its weekend's (2026-12-23): the one rule
every pricing read goes through."""

from __future__ import annotations

from decimal import Decimal

from bunking.session_fees import FeeSession, adult_reg_weekends, ag_fee_parents, inherit_ag_fees, inherit_weekend_fees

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


# --- An Adult Reg's fee is its Family Camp weekend's fee per adult (owner, 2026-12-23) ---

WEEKEND = FeeSession(4001, "family", None)


def test_an_adult_reg_names_its_live_family_camp_weekend() -> None:
    assert adult_reg_weekends([WEEKEND, FeeSession(4101, "family_adult", 4001)]) == {4101: 4001}


def test_an_adult_reg_with_no_weekend_names_none() -> None:
    """No parent, a parent of another type or another season, a retired weekend, or a holder: it keeps its own fee."""
    sessions = [
        WEEKEND,
        FeeSession(4002, "family", None, retired=True),
        FeeSession(4003, "family", None),  # a holder
        FeeSession(5001, "adult", None),
        FeeSession(4101, "family_adult", None),
        FeeSession(4102, "family_adult", 0),
        FeeSession(4103, "family_adult", 9999),
        FeeSession(4104, "family_adult", 5001),
        FeeSession(4105, "family_adult", 4002),
        FeeSession(4106, "family_adult", 4003),
        FeeSession(1101, "ag", 4001),  # not an Adult Reg
    ]
    assert adult_reg_weekends(sessions, holders={4003}) == {}


def test_an_adult_reg_takes_its_weekends_fee_and_its_own_is_ignored() -> None:
    fees = {4101: D("300"), 5001: D("700")}
    assert inherit_weekend_fees(fees, {4101: 4001, 4102: 4001}, {4001: D("320")}) == {
        4101: D("320"),
        4102: D("320"),
        5001: D("700"),
    }


def test_an_adult_reg_whose_weekend_has_no_fee_has_none() -> None:
    assert inherit_weekend_fees({4101: D("300")}, {4101: 4001}, {}) == {}
