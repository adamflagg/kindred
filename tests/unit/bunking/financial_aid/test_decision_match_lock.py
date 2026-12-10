"""A converted Round 1's match lock (N10) in the pure readers: the budget and a past read keep it Posted whatever the
round's state; a request no longer live keeps it as a posted lock is kept (D54). Fictional figures only."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, datetime
from decimal import Decimal

from bunking.financial_aid.decisions import RoundState
from bunking.financial_aid.decisions.as_of import price_as_of
from bunking.financial_aid.decisions.budget import season_budget
from bunking.financial_aid.decisions.pricing import price_request
from tests.unit.bunking.financial_aid.test_decision_budget import RULES, pool_of, priced, view
from tests.unit.bunking.financial_aid.test_decision_pricing import item

CONVERTED = RoundState(round=1, match=Decimal(400), match_fund="riverbend_match", match_in_lock=Decimal(400))


def test_a_held_round_1_keeps_its_converted_match_lock_posted() -> None:
    held = replace(view(1, "held", ask="2000"), match_posted=Decimal(400))
    camp = pool_of(season_budget([priced("req-a", 1, held)], RULES, outside_grants={}), "camp_pool")
    assert (camp.rounds[1].posted, camp.rounds[1].needs_offer) == (Decimal(400), Decimal(0))


def test_a_converted_match_lock_on_a_request_no_longer_live_counts_until_clawed_back() -> None:
    """A cancelled or withdrawn converted request, through the pricer: its match lock stays Posted (D54) until
    CampMinder reverses it, and its Round 1 is no demand: nothing Held, no held ask, no unmet Round 1."""
    gone = price_request(item(live=False, rounds={1: CONVERTED}), RULES)
    (r1,) = gone.rounds
    assert (r1.status, r1.decided, r1.match_posted) == ("not_decided", None, Decimal(400))
    camp = pool_of(season_budget([gone], RULES, outside_grants={}), "camp_pool")
    assert (camp.rounds[1].posted, camp.rounds[1].needs_offer) == (Decimal(400), Decimal(0))
    assert (camp.below.held.requests, camp.below.held_asked) == (0, Decimal(0))
    assert (camp.demand.round1_held.requests, camp.demand.round1_unmet) == (0, Decimal(0))
    back = replace(gone, rounds=(replace(r1, clawed_back=True),))
    camp = pool_of(season_budget([back], RULES, outside_grants={}), "camp_pool")
    assert camp.rounds[1].posted == Decimal(0)


def test_a_past_read_of_a_converted_request_no_longer_live_rebuilds_its_round_1_as_no_demand() -> None:
    """The same request on a past read: its Round 1 holds only the match lock, so it is not an unknown round."""
    gone = price_as_of("req-a", 1, {1: CONVERTED}, RULES, live=False, r1_ask=Decimal(4000), pool="camp_pool")
    (r1,) = gone.rounds
    assert (r1.status, r1.decided, r1.match_posted) == ("not_decided", None, Decimal(400))
    camp = pool_of(season_budget([gone], RULES, outside_grants={}), "camp_pool")
    assert (camp.rounds[1].posted, camp.below.held.requests, camp.below.held_asked) == (Decimal(400), 0, Decimal(0))


def test_a_past_read_keeps_a_converted_match_lock() -> None:
    past = price_as_of("req-a", 1, {1: CONVERTED}, None, live=True, r1_ask=Decimal(4000))
    (r1,) = past.rounds
    assert (r1.status, r1.match_posted) == ("not_rebuilt", Decimal(400))
    gone = price_as_of("req-a", 1, {1: CONVERTED}, None, live=False, r1_ask=Decimal(4000))
    assert [v.match_posted for v in gone.rounds] == [Decimal(400)]


def test_a_past_read_of_a_request_no_longer_live_owes_no_late_match() -> None:
    posted = RoundState(
        round=1,
        posted=True,
        locked_amount=Decimal(1500),
        locked_at=datetime(2031, 3, 1, 17, tzinfo=UTC),
        match=Decimal(500),
        match_fund="riverbend_match",
    )
    live = price_as_of("req-a", 1, {1: posted}, None, live=True, r1_ask=None)
    gone = price_as_of("req-a", 1, {1: posted}, None, live=False, r1_ask=None)
    assert ([v.late_match_due for v in live.rounds], [v.late_match_due for v in gone.rounds]) == (
        [Decimal(500)],
        [Decimal(0)],
    )
