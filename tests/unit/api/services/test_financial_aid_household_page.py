"""The household page's aggregate (clean spec §6.3; D26 scope, D32 cards and chips, D77 band totals, D59
confirmation). Fictional only: the Johnson family (1000001) applied for Emma; the Garcia household (1000002)
pays half of Emma's request and applied for Liam alone; household 1000003 is unrelated. The page's scope is households
(D26), and it shows every request a household in it applied for (Decision 4)."""

from __future__ import annotations

from collections.abc import Collection
from dataclasses import replace
from datetime import date
from decimal import Decimal
from types import SimpleNamespace
from typing import Any, ClassVar, Literal

import pytest

import api.schemas.financial_aid_decisions as decision_schemas
from api.schemas.financial_aid_decisions import (
    AwardTypeOut,
    CancellationOut,
    ConfirmationOut,
    GridRowOut,
    LateMatchOut,
    PostedIn,
    PostedRow,
    RoundOut,
    ShareConfirmationOut,
)
from api.schemas.financial_aid_grants import GrantRowOut, GrantsResponse, RequestShareOut
from api.schemas.financial_aid_intake import AnswerOut, ApplicationDetailResponse, FlagOut, RequestOut
from api.services.financial_aid_casework_service import CaseworkNotFoundError
from api.services.financial_aid_decisions_service import FinancialAidDecisionsService
from api.services.financial_aid_grants_register import RegisterRow, RequestShare
from api.services.financial_aid_household_page import (
    HouseholdLabel,
    HouseholdNotFoundError,
    HouseholdPageService,
    adults_label,
    band_grants_by_request,
    grant_rows_with_band_flag,
    household_labels,
    household_money,
    label_tiebreaks,
    page_scope,
    request_grants,
    share_lines,
    totals,
)
from api.services.financial_aid_intake_types import PayerShareRecord
from api.services.financial_aid_requesters import FaContact
from bunking.financial_aid.decisions import RoundState
from bunking.financial_aid.payer import PayerIndex
from tests.unit.api.services.decisions_fakes import (
    ACTOR,
    OWN_AID,
    T0,
    FakeDecisionsStore,
    FakeRules,
    approved,
    grant_row,
    seed_request,
    share_row,
    who_pays_index,
)
from tests.unit.api.services.financial_aid_fakes import YEAR

JOHNSON, GARCIA, OTHER = 1000001, 1000002, 1000003
LINKED = 1000004  # a household linked into the Johnsons' family, outside the page's scope
EMMA, LIAM, OLIVIA = "reqemma00000001", "reqliam00000001", "reqoliv00000001"


def _season() -> tuple[dict[str, Any], dict[str, tuple[PayerShareRecord, ...]]]:
    store = FakeDecisionsStore()
    seed_request(store, EMMA, household=JOHNSON, person=1000011)
    seed_request(store, LIAM, household=GARCIA, person=1000021)
    seed_request(store, OLIVIA, household=OTHER, person=1000031)
    shares: dict[str, tuple[PayerShareRecord, ...]] = {
        EMMA: (share_row(EMMA, JOHNSON, "50"), share_row(EMMA, GARCIA, "50")),
        LIAM: (share_row(LIAM, GARCIA, "100"),),
        OLIVIA: (share_row(OLIVIA, OTHER, "100"),),
    }
    return dict(store.requests), shares


def _round(n: int, status: str, **over: Any) -> RoundOut:
    base: dict[str, Any] = {
        "round": n,
        "status": status,
        "ask": None,
        "asked_on": None,
        "decided": None,
        "posted": None,
        "posted_on": None,
        "accepted": False,
        "pending_approval": None,
        "counts_toward_budget": True,
        "rules_version": 1,
    }
    return RoundOut(**{**base, **over})


def _row(request_id: str, household: int, **over: Any) -> GridRowOut:
    base: dict[str, Any] = {
        "request_id": request_id,
        "household_cm_id": household,
        "family_name": f"Family {household}",
        "person_cm_id": household * 10 + 1,
        "camper_name": "",
        "session_cm_id": 1000101,
        "session_name": "Session 2",
        "program_key": "summer",
        "pool": "camp",
        "request_status": "active",
        "tier": 2,
        "cost": 2000.0,
        "rounds": [_round(1, "needs_offer", decided=1500.0)],
        "total_decided": 1500.0,
        "total_posted": None,
        "holds": [],
        "released_holds": [],
        "notes": [],
    }
    return GridRowOut(**{**base, **over})


def _confirmation(status: str, locked: float, held: float, shares: list[ShareConfirmationOut]) -> ConfirmationOut:
    return ConfirmationOut(
        status=status,
        locked=locked,
        in_campminder=held,
        gap=held - locked,
        on=date(2031, 3, 10),
        reconciled=False,
        family_unplaced=0.0,
        shares=shares,
    )


# --- scope (D26) -------------------------------------------------------------------------------------


def test_the_scope_is_the_opened_household_and_every_household_with_a_share_in_its_requests() -> None:
    """D26: the scope is households; the page shows every request a household in it applied for (Decision 4)."""
    requests, shares = _season()
    scope = page_scope(JOHNSON, requests, shares)
    assert scope.households == (JOHNSON, GARCIA)
    assert scope.request_ids == (EMMA, LIAM)  # Liam's request is the paying household's own


def test_the_scope_runs_both_ways_from_the_paying_household() -> None:
    """D26: the requests it applied for and the requests it pays a share of; the opened household is chip 1."""
    requests, shares = _season()
    scope = page_scope(GARCIA, requests, shares)
    assert scope.request_ids == (LIAM, EMMA)
    assert scope.households == (GARCIA, JOHNSON)


def test_a_household_with_no_request_is_a_scope_of_one() -> None:
    """D8: grants or postings only still open a page."""
    requests, shares = _season()
    scope = page_scope(1000009, requests, shares)
    assert (scope.request_ids, scope.households) == ((), (1000009,))


# --- share lines (D32, §6.3 item 4) -----------------------------------------------------------------


def test_two_payers_split_the_decided_award_in_whole_dollars() -> None:
    requests, shares = _season()
    lines = share_lines(_row(EMMA, JOHNSON), shares[EMMA], {JOHNSON: 1, GARCIA: 2})
    assert [(s.household_cm_id, s.chip, s.share_pct, s.decided, s.posted, s.status) for s in lines] == [
        (JOHNSON, 1, 50.0, 750.0, None, None),
        (GARCIA, 2, 50.0, 750.0, None, None),
    ]


def test_each_share_carries_its_own_confirmation_once_posted() -> None:
    requests, shares = _season()
    row = _row(
        EMMA,
        JOHNSON,
        rounds=[_round(1, "posted", decided=1500.0, posted=1500.0, posted_on=date(2031, 3, 9))],
        total_posted=1500.0,
        confirmation=_confirmation(
            "short",
            1500.0,
            750.0,
            [
                ShareConfirmationOut(household_cm_id=JOHNSON, expected=750.0, in_campminder=750.0, status="confirmed"),
                ShareConfirmationOut(
                    household_cm_id=GARCIA, expected=750.0, in_campminder=0.0, status="not_in_campminder"
                ),
            ],
        ),
    )
    lines = share_lines(row, shares[EMMA], {JOHNSON: 1, GARCIA: 2})
    assert [(s.posted, s.in_campminder, s.status) for s in lines] == [
        (750.0, 750.0, "confirmed"),
        (750.0, 0.0, "not_in_campminder"),
    ]


def test_one_payer_is_one_money_line_with_the_requests_confirmation() -> None:
    requests, shares = _season()
    row = _row(
        LIAM,
        GARCIA,
        rounds=[_round(1, "posted", decided=1800.0, posted=1800.0, posted_on=date(2031, 3, 9))],
        total_decided=1800.0,
        total_posted=1800.0,
        confirmation=_confirmation("short", 1800.0, 1500.0, []),
    )
    (line,) = share_lines(row, shares[LIAM], {GARCIA: 1})
    assert (line.decided, line.posted, line.in_campminder, line.status) == (1800.0, 1800.0, 1500.0, "short")


def test_a_request_with_no_share_row_is_its_applicants_whole() -> None:
    """Plan review minor 3: no payer-share row means the applying household pays it all (request_scope's reading)."""
    (line,) = share_lines(_row(EMMA, JOHNSON), (), {JOHNSON: 1})
    assert (line.household_cm_id, line.chip, line.share_pct, line.decided) == (JOHNSON, 1, 100.0, 1500.0)


def test_shares_that_dont_add_up_show_no_dollars() -> None:
    """§6.3: shares not adding to 100% hold the request; there is no split to show."""
    lines = share_lines(_row(EMMA, JOHNSON), (share_row(EMMA, JOHNSON, "60"),), {JOHNSON: 1})
    assert [(s.share_pct, s.decided) for s in lines] == [(60.0, None)]


# --- the band (D77) and the cards (D32) ---------------------------------------------------------------


def test_the_family_share_is_cost_less_decided_less_grants_over_included_requests() -> None:
    """§5.8's worked example: two requests at $6,760, aid decided $5,220, a $1,000 grant -> $7,300."""
    rows = [
        _row(EMMA, JOHNSON, cost=6760.0, total_decided=2610.0),
        _row(LIAM, GARCIA, cost=6760.0, total_decided=2610.0),
        _row(OLIVIA, OTHER, cost=6760.0, total_decided=2610.0, request_status="withdrawn"),  # not included
    ]
    out = totals(rows, {EMMA: Decimal(1000), OLIVIA: Decimal(500)})
    assert (out.cost, out.decided, out.grants, out.family_share, out.posted) == (13520.0, 5220.0, 1000.0, 7300.0, None)


def test_a_last_dollar_grant_counts_in_the_band_and_the_share_never_goes_below_zero() -> None:
    """Decision 7 (⚠, waiting on the owner): the band subtracts a grant from a grantor that pays after the camp's
    award (D77's live lines, D143), as the budget's below-the-line money does. Before that grantor reverses its
    first full-price line the subtraction would go negative; the share stops at $0. Flipping the reading is
    band_grants_by_request plus this test."""
    last_dollar = grant_row(EMMA, "2000", pays_after_camp_aid=True)
    grants = band_grants_by_request([last_dollar])
    assert grants == {EMMA: Decimal(2000)}
    out = totals([_row(EMMA, JOHNSON)], grants)  # cost 2,000, decided 1,500, grant 2,000
    assert (out.grants, out.family_share) == (2000.0, 0.0)


def test_the_family_share_floors_each_request_at_zero_before_summing() -> None:
    """Owner ruling 2026-10-01: an over-covered request (a minimum award paid though grants cover the cost, an
    ignored late grant) is $0, not a negative that cancels a sibling's real share: -108 and +1,000 read 1,000."""
    rows = [
        _row(EMMA, JOHNSON, cost=1000.0, total_decided=1108.0),  # -108
        _row(LIAM, GARCIA, cost=2000.0, total_decided=1000.0),  # +1,000
    ]
    assert totals(rows, {}).family_share == 1000.0
    assert totals([rows[0]], {}).family_share == 0.0


def test_with_no_included_request_the_band_has_no_grants_figure() -> None:
    """Plan review minor 2: a grants-only household's band reads "—", not "$0", beside a register that lists money."""
    out = totals([], {})
    assert (out.cost, out.decided, out.grants, out.family_share, out.posted) == (None, None, None, None, None)


def test_the_family_share_waits_for_every_included_request_to_be_decided() -> None:
    rows = [_row(EMMA, JOHNSON), _row(LIAM, GARCIA, total_decided=None, rounds=[_round(1, "held")])]
    out = totals(rows, {})
    assert (out.cost, out.decided, out.grants, out.family_share) == (4000.0, 1500.0, 0.0, None)


def test_a_cancelled_request_leaves_the_band() -> None:
    from api.schemas.financial_aid_decisions import CancellationOut

    cancelled = CancellationOut(by="kindred", on=date(2031, 5, 1), reason="medical", note="")
    rows = [_row(EMMA, JOHNSON), _row(LIAM, GARCIA, cancellation=cancelled)]
    out = totals(rows, {})
    assert (out.cost, out.decided, out.family_share) == (2000.0, 1500.0, 500.0)


def test_posted_folds_its_confirmation_into_states() -> None:
    """D77: "posted · 1 short $210"."""
    posted = [_round(1, "posted", decided=1800.0, posted=1800.0, posted_on=date(2031, 3, 9))]
    rows = [
        _row(
            EMMA,
            JOHNSON,
            rounds=posted,
            total_decided=1800.0,
            total_posted=1800.0,
            confirmation=_confirmation("short", 1800.0, 1590.0, []),
        ),
        _row(
            LIAM,
            GARCIA,
            rounds=posted,
            total_decided=1800.0,
            total_posted=1800.0,
            confirmation=_confirmation("confirmed", 1800.0, 1800.0, []),
        ),
    ]
    out = totals(rows, {})
    assert out.posted == 3600.0
    assert [(s.status, s.count, s.gap) for s in out.states] == [("confirmed", 1, 0.0), ("short", 1, -210.0)]


def test_a_household_card_carries_its_own_share_of_decided_and_posted() -> None:
    requests, shares = _season()
    rows = [
        _row(EMMA, JOHNSON),
        _row(
            LIAM,
            GARCIA,
            rounds=[_round(1, "posted", decided=1800.0, posted=1800.0, posted_on=date(2031, 3, 9))],
            total_decided=1800.0,
            total_posted=1800.0,
            confirmation=_confirmation("confirmed", 1800.0, 1800.0, []),
        ),
    ]
    chips = {GARCIA: 1, JOHNSON: 2}
    garcia = household_money(GARCIA, rows, shares, chips)
    assert (garcia.decided, garcia.posted, garcia.in_campminder) == (2550.0, 1800.0, 1800.0)
    assert [(s.status, s.count) for s in garcia.states] == [("confirmed", 1)]
    johnson = household_money(JOHNSON, rows, shares, chips)
    assert (johnson.decided, johnson.posted, johnson.in_campminder, johnson.states) == (750.0, None, None, [])


def test_a_row_has_no_include_override_and_its_included_is_live_and_not_cancelled() -> None:
    """Owner ruling: no staff exclusion; a request leaves the band only by being cancelled or not live."""
    assert "include_override" not in GridRowOut.model_fields
    out = totals([_row(EMMA, JOHNSON), _row(LIAM, GARCIA)], {})
    assert (out.cost, out.decided) == (4000.0, 3000.0)


def _split_request(first_pct: str, second_pct: str, confirmation: ConfirmationOut) -> tuple[list[GridRowOut], Any]:
    posted = [_round(1, "posted", decided=1800.0, posted=1800.0, posted_on=date(2031, 3, 9))]
    rows = [_row(EMMA, JOHNSON, rounds=posted, total_decided=1800.0, total_posted=1800.0, confirmation=confirmation)]
    shares = {EMMA: (share_row(EMMA, JOHNSON, first_pct), share_row(EMMA, GARCIA, second_pct))}
    return rows, shares


def test_a_card_shows_no_gap_while_the_requests_shares_do_not_add_up() -> None:
    """Mid-rebalance (60% + 30%): the share table shows "-" for the request, so each card reads no CampMinder
    figure and no state for it, never the request's whole figure as its own."""
    rows, shares = _split_request("60", "30", _confirmation("short", 1800.0, 1590.0, []))
    chips = {JOHNSON: 1, GARCIA: 2}
    for household in (JOHNSON, GARCIA):
        card = household_money(household, rows, shares, chips)
        assert (card.in_campminder, card.states) == (None, [])
        line = next(x for x in share_lines(rows[0], shares[EMMA], chips) if x.household_cm_id == household)
        assert (line.in_campminder, line.status) == (None, None)


def test_a_card_shows_its_own_shares_gap_when_the_shares_add_up() -> None:
    held = [
        ShareConfirmationOut(household_cm_id=JOHNSON, expected=1080.0, in_campminder=1000.0, status="short"),
        ShareConfirmationOut(household_cm_id=GARCIA, expected=720.0, in_campminder=720.0, status="confirmed"),
    ]
    rows, shares = _split_request("60", "40", _confirmation("short", 1800.0, 1720.0, held))
    chips = {JOHNSON: 1, GARCIA: 2}
    johnson = household_money(JOHNSON, rows, shares, chips)
    assert (johnson.posted, johnson.in_campminder) == (1080.0, 1000.0)
    assert [(s.status, s.count, s.gap) for s in johnson.states] == [("short", 1, -80.0)]
    garcia = household_money(GARCIA, rows, shares, chips)
    assert [(s.status, s.count, s.gap) for s in garcia.states] == [("confirmed", 1, 0.0)]


def test_a_single_payer_card_still_carries_the_requests_whole_figure() -> None:
    rows = [
        _row(
            LIAM,
            GARCIA,
            rounds=[_round(1, "posted", decided=1800.0, posted=1800.0, posted_on=date(2031, 3, 9))],
            total_decided=1800.0,
            total_posted=1800.0,
            confirmation=_confirmation("short", 1800.0, 1590.0, []),
        )
    ]
    card = household_money(GARCIA, rows, {LIAM: (share_row(LIAM, GARCIA, "100"),)}, {GARCIA: 1})
    assert card.in_campminder == 1590.0
    assert [(s.status, s.count, s.gap) for s in card.states] == [("short", 1, -210.0)]


def test_a_lone_payer_whose_share_is_not_100_shows_no_gap() -> None:
    """One payer at 60% doesn't add up either: `split` yields it no decided or posted part, so its card never reads
    the request's whole CampMinder figure as a gap against a posted of nothing."""
    rows = [
        _row(
            LIAM,
            GARCIA,
            rounds=[_round(1, "posted", decided=1800.0, posted=1800.0, posted_on=date(2031, 3, 9))],
            total_decided=1800.0,
            total_posted=1800.0,
            confirmation=_confirmation("short", 1800.0, 1590.0, []),
        )
    ]
    shares = {LIAM: (share_row(LIAM, GARCIA, "60"),)}
    card = household_money(GARCIA, rows, shares, {GARCIA: 1})
    assert (card.in_campminder, card.states) == (None, [])
    [line] = share_lines(rows[0], shares[LIAM], {GARCIA: 1})
    assert (line.in_campminder, line.status) == (None, None)


def _pending_round_2(held: float, expected: float, status: str, shares: list[ShareConfirmationOut]) -> GridRowOut:
    """Round 1's $1,500 is posted; Round 2's $300 is in CampMinder and waits for tonight's tick, so the server
    expects both rounds there while Posted counts Round 1 alone."""
    return _row(
        EMMA,
        JOHNSON,
        rounds=[
            _round(1, "posted", decided=1500.0, posted=1500.0, posted_on=date(2031, 3, 9)),
            _round(2, "needs_offer", decided=300.0, cm_pending=True),
        ],
        total_decided=1800.0,
        total_posted=1500.0,
        confirmation=_confirmation(status, expected, held, shares),
    )


def test_a_cards_gap_is_the_servers_while_a_later_round_waits_for_tonights_tick() -> None:
    """Split 60/40: the money is all there but not divided by the shares. The cards say what the band says, never
    CampMinder's figure less Posted (over 200 and "short" +100 here)."""
    held = [
        ShareConfirmationOut(household_cm_id=JOHNSON, expected=1080.0, in_campminder=1100.0, status="over"),
        ShareConfirmationOut(household_cm_id=GARCIA, expected=720.0, in_campminder=700.0, status="short"),
    ]
    row = _pending_round_2(1800.0, 1800.0, "confirmed", held)
    shares = {EMMA: (share_row(EMMA, JOHNSON, "60"), share_row(EMMA, GARCIA, "40"))}
    chips = {JOHNSON: 1, GARCIA: 2}
    johnson = household_money(JOHNSON, [row], shares, chips)
    garcia = household_money(GARCIA, [row], shares, chips)
    assert [(s.status, s.gap) for s in johnson.states] == [("over", 20.0)]
    assert [(s.status, s.gap) for s in garcia.states] == [("short", -20.0)]
    assert (johnson.posted, garcia.posted) == (900.0, 600.0)  # Posted stays Posted
    band = totals([row], {})
    assert [(s.status, s.gap) for s in band.states] == [("over", 20.0), ("short", -20.0)]
    assert [x.expected for x in share_lines(row, shares[EMMA], chips)] == [1080.0, 720.0]


def test_a_single_payers_gap_is_the_requests_own_while_a_later_round_waits_for_tonights_tick() -> None:
    row = _pending_round_2(1850.0, 1800.0, "over", [])
    card = household_money(JOHNSON, [row], {}, {JOHNSON: 1})
    assert [(s.status, s.gap) for s in card.states] == [("over", 50.0)]
    assert [(s.status, s.gap) for s in totals([row], {}).states] == [("over", 50.0)]
    [line] = share_lines(row, (), {JOHNSON: 1})
    assert (line.expected, line.posted) == (1800.0, 1500.0)


def test_a_share_expects_nothing_while_the_shares_do_not_add_up_or_nothing_is_posted() -> None:
    rows, shares = _split_request("60", "30", _confirmation("short", 1800.0, 1590.0, []))
    chips = {JOHNSON: 1, GARCIA: 2}
    assert [x.expected for x in share_lines(rows[0], shares[EMMA], chips)] == [None, None]
    assert [x.expected for x in share_lines(_row(EMMA, JOHNSON), (), chips)] == [None]


def test_a_reversed_split_request_reads_reversed_for_every_payer() -> None:
    """A clawed-back request's confirmation carries no per-share lines even when its shares add up: nothing is left
    in CampMinder for any payer, so each line reads $0 and reversed."""
    reversed_ = _confirmation("reversed", 0.0, 0.0, [])
    rows, shares = _split_request("60", "40", reversed_)
    lines = share_lines(rows[0], shares[EMMA], {JOHNSON: 1, GARCIA: 2})
    assert [(x.household_cm_id, x.in_campminder, x.status) for x in lines] == [
        (JOHNSON, 0.0, "reversed"),
        (GARCIA, 0.0, "reversed"),
    ]


# --- the service: one season, one grants load, the page's own reads ----------------------------------


def _grant_out(household: int, request_id: str | None, amount: float, txn: int) -> GrantRowOut:
    return GrantRowOut(
        kind="ledger",
        transaction_cm_id=txn,
        commitment_id="",
        household_cm_id=household,
        family_name=f"Family {household}",
        person_cm_id=0,
        camper_name="",
        camper_basis="ledger",
        session_cm_id=1000101,
        session_name="Session 2",
        program_family="summer",
        grantor_key="regional_fund",
        grantor_name="Regional Fund",
        description="Regional Grant",
        amount=amount,
        recorded_on="2027-02-10",
        is_reversed=False,
        reversal_date="",
        cancelled=False,
        counts=True,
        fulfils_commitment_id="",
        requests=[RequestShareOut(request_id=request_id, amount=amount)] if request_id else [],
    )


class _Grants:
    def __init__(self) -> None:
        self.loads = 0
        self.rows: list[RegisterRow] = [grant_row(EMMA, "200")]
        self.read_out = GrantsResponse(
            year=YEAR,
            grants=[_grant_out(JOHNSON, EMMA, 200.0, 9001), _grant_out(OTHER, None, 500.0, 9002)],
            needs_camper=[],
            unmapped=[],
            waiting=[],
            expected=[],
        )

    async def read_with_rows(self, year: int) -> tuple[GrantsResponse, list[RegisterRow]]:
        self.loads += 1
        return self.read_out, self.rows


def _ask(value: str) -> AnswerOut:
    return AnswerOut(
        field="ask", synced=value, effective=value, corrected=False, changed_since_correction=False, history=[]
    )


class _Casework:
    def __init__(self, store: FakeDecisionsStore) -> None:
        self.store = store

    async def application_detail(self, year: int, household_cm_id: int) -> ApplicationDetailResponse:
        own = [r for r in self.store.requests.values() if r.household_cm_id == household_cm_id]
        if not own:
            raise CaseworkNotFoundError("no application for that family and season")
        return ApplicationDetailResponse(
            year=year,
            household_cm_id=household_cm_id,
            status="active",
            member_person_cm_ids=[r.person_cm_id for r in own],
            answers=[_ask("60000").model_copy(update={"field": "total_gross_income"})],
            notes={"special_circumstances": ""},
            requests=[
                RequestOut(
                    id=r.id,
                    household_cm_id=r.household_cm_id,
                    person_cm_id=r.person_cm_id,
                    session_cm_id=r.session_cm_id,
                    program_key=r.program_key,
                    program_option_text=r.program_option_text,
                    session_resolution=r.session_resolution,
                    status=r.status,
                    duplicate_of="",
                    ask=_ask(str(r.ask)),
                    headcount_non_infant=0,
                    headcount_infant=0,
                    headcount_source="",
                    flags=[],
                    payer_share_status="complete",
                )
                for r in own
            ],
            flags=[],
        )


def _posting(txn: int, household: int, amount: float, **kw: Any) -> SimpleNamespace:
    base: dict[str, Any] = {
        "transaction_cm_id": txn,
        "household_cm_id": household,
        "amount": -amount,
        "source_key": "camp financial assistance",
        "effective_source_key": "camp financial assistance",
        "source_family": "camp_fa",
        "funder_type": "camp",
        "counts_toward_budget": True,
        "post_date": "2027-03-09 17:00:00.000Z",
        "is_reversed": False,
        "reversal_date": "",
        "transaction_note": "",
        "attribution_level": "session",
        "attribution_method": "household_single_camper",
        "program_family": "summer",
        "attributed_person_cm_id": 0,
        "attributed_session_cm_id": 0,
        "candidate_program_families": [],
        "flags": [],
    }
    return SimpleNamespace(**{**base, **kw})


class _Ledger:
    def __init__(self) -> None:
        self.postings = [
            _posting(9101, JOHNSON, 750.0, post_date="2027-03-10 17:00:00.000Z"),
            _posting(9100, JOHNSON, 750.0, is_reversed=True, reversal_date="2027-03-10 17:00:00.000Z"),
            _posting(9102, OTHER, 900.0),
        ]
        self.posting_reads: list[frozenset[int]] = []
        self.name_reads: list[frozenset[str]] = []
        self.household_reads: list[frozenset[int]] = []
        self.member_reads: list[frozenset[int]] = []
        self.adults_reads: list[bool] = []
        # Grant commitments (aid_grants) by household, whatever their status.
        self.commitments: dict[int, list[str]] = {}

    async def fetch_commitment_ids(self, year: int, household_ids: Collection[int]) -> set[str]:
        return {c for h in household_ids for c in self.commitments.get(h, ())}

    async def fetch_postings(
        self, year: int, household_ids: Collection[int] | None = None, *, include_reversed: bool = False
    ) -> list[Any]:
        wanted = frozenset(household_ids or ())
        self.posting_reads.append(wanted)
        return [p for p in self.postings if p.household_cm_id in wanted and (include_reversed or not p.is_reversed)]

    async def fetch_dispositions(self, year: int) -> list[Any]:
        return []

    async def fetch_payer_index(self) -> PayerIndex:
        """Who pays: the camp's own fund pays this file's camp aid; "refer a friend" is decided never aid."""
        return who_pays_index({"camp financial assistance": OWN_AID, "refer a friend": "not_aid"})

    async def fetch_households(self, year: int, cm_ids: Collection[int], *, adults: bool = False) -> list[Any]:
        self.household_reads.append(frozenset(cm_ids))
        self.adults_reads.append(adults)
        rows = [
            SimpleNamespace(
                cm_id=JOHNSON,
                mailing_title="The Johnson Family",
                greeting="",
                household_phone="555-0100",
                billing_city="Riverside",
                billing_state="CA",
                billing_postal_code="94612",
            ),
            SimpleNamespace(
                cm_id=GARCIA,
                mailing_title="The Garcia Family",
                greeting="",
                household_phone="",
                billing_city="",
                billing_state="",
                billing_postal_code="",
            ),
            SimpleNamespace(
                cm_id=LINKED,
                mailing_title="",
                greeting="The Chen Family",
                household_phone="555-0100",
                billing_city="Oak Valley",
                billing_state="CA",
                billing_postal_code="",
            ),
        ]
        return [h for h in rows if h.cm_id in cm_ids]

    async def fetch_household_members(self, year: int, household_ids: Collection[int]) -> list[Any]:
        self.member_reads.append(frozenset(household_ids))
        people = [
            SimpleNamespace(
                cm_id=1000041,
                first_name="Olivia",
                preferred_name="",
                last_name="Chen",
                household_id=LINKED,
                primary_email="",
                parent_names=[{"first": "Sam", "last": "Chen"}, {"first": "Riley", "last": "Sam"}],
            ),
            SimpleNamespace(
                cm_id=1000042,
                first_name="Liam",
                preferred_name="",
                last_name="Chen",
                household_id=LINKED,
                primary_email="",
                parent_names=[{"first": "Sam", "last": "Chen"}],
            ),
        ]
        return [p for p in people if p.household_id in household_ids]

    async def fetch_persons(self, year: int, cm_ids: Collection[int]) -> list[Any]:
        people = [
            SimpleNamespace(
                cm_id=1000011,
                first_name="Emma",
                preferred_name="",
                last_name="Johnson",
                household_id=JOHNSON,
                primary_email="test@example.com",
                parent_names=[{"first": "Pat", "last": "Johnson"}, {"first": "Alex", "last": "Garcia"}],
            ),
        ]
        return [p for p in people if p.cm_id in cm_ids]

    async def fetch_user_names(self, emails: Collection[str]) -> dict[str, str]:
        self.name_reads.append(frozenset(emails))
        return {e.lower(): "Test User" for e in emails if e.lower() == ACTOR}

    async def fetch_links(self, year: int) -> list[Any]:
        return [
            SimpleNamespace(
                id="lnk000000000001",
                year=YEAR,
                household_cm_id=JOHNSON,
                family_key="fam-1",
                source="auto",
                excluded=False,
                note="",
                actor="system",
            ),
            SimpleNamespace(
                id="lnk000000000002",
                year=YEAR,
                household_cm_id=LINKED,
                family_key="fam-1",
                source="auto",
                excluded=False,
                note="",
                actor="system",
            ),
            SimpleNamespace(
                id="lnk000000000003",
                year=YEAR,
                household_cm_id=OTHER,
                family_key="fam-9",
                source="auto",
                excluded=False,
                note="",
                actor="system",
            ),
        ]


class _History:
    def __init__(self) -> None:
        self.rows = [
            _log("log000000000001", "aid_requests", EMMA, "create", "system:intake", "2027-01-05 17:00:00.000Z"),
            _log(
                "log000000000002", "aid_payer_shares", f"{EMMA}:{GARCIA}", "update", ACTOR, "2027-01-06 17:00:00.000Z"
            ),
            _log("log000000000003", "aid_decisions", f"{EMMA}:1", "post", ACTOR, "2027-03-09 17:00:00.000Z"),
            _log(
                "log000000000004",
                "aid_applications",
                f"app{JOHNSON:012d}",
                "create",
                "system:intake",
                "2027-01-05 16:59:00.000Z",
            ),
            _log("log000000000005", "aid_requests", OLIVIA, "create", "system:intake", "2027-01-05 17:00:00.000Z"),
            _log(
                "log000000000006", "aid_household_links", "lnk000000000001", "create", ACTOR, "2027-01-07 17:00:00.000Z"
            ),
        ]
        self.calls: list[tuple[frozenset[str], frozenset[str]]] = []

    async def fetch_entity_log(self, year: int, *, exact: Collection[str], containing: Collection[str]) -> list[Any]:
        self.calls.append((frozenset(exact), frozenset(containing)))
        return sorted(
            (r for r in self.rows if r.entity_id in exact or any(c in r.entity_id for c in containing)),
            key=lambda r: (r.created, r.id),
        )


def _log(log_id: str, entity: str, entity_id: str, action: str, actor: str, created: str) -> SimpleNamespace:
    return SimpleNamespace(
        id=log_id,
        year=YEAR,
        entity=entity,
        entity_id=entity_id,
        action=action,
        actor=actor,
        reason="",
        operation_id="op0000000000001",
        before=None,
        after='{"round": 1}' if entity == "aid_decisions" else None,
        created=created,
    )


def _family() -> FakeDecisionsStore:
    store = FakeDecisionsStore()
    seed_request(store, EMMA, household=JOHNSON, person=1000011)
    seed_request(store, LIAM, household=GARCIA, person=1000021)
    seed_request(store, OLIVIA, household=OTHER, person=1000031)
    store.shares = [s for s in store.shares if s.request_id != EMMA]
    store.shares += [share_row(EMMA, JOHNSON, "50"), share_row(EMMA, GARCIA, "50")]
    return store


def _page_service(
    store: FakeDecisionsStore,
    grants: _Grants | None = None,
    ledger: _Ledger | None = None,
    history: _History | None = None,
) -> HouseholdPageService:
    return HouseholdPageService(
        store=store,
        pricing=FakeRules(approved()),
        grants=grants or _Grants(),
        casework=_Casework(store),
        ledger=ledger or _Ledger(),
        history=history or _History(),
        clock=lambda: T0,
    )


@pytest.fixture(autouse=True)
def _today_is_after_the_fictional_dates(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(decision_schemas, "today", lambda: date(2027, 12, 31))


@pytest.mark.asyncio
async def test_the_page_shows_the_grids_own_rows_for_its_requests() -> None:
    store = _family()
    grants = _Grants()
    page = await _page_service(store, grants).read(YEAR, JOHNSON)

    async def register(year: int) -> list[RegisterRow]:
        return grants.rows

    grid = await FinancialAidDecisionsService(store, FakeRules(approved()), register, clock=lambda: T0).grid(YEAR)
    by_id = {row.request_id: row for row in grid.rows}
    assert [card.row for card in page.requests] == [by_id[EMMA], by_id[LIAM]]
    assert grants.loads == 1


@pytest.mark.asyncio
async def test_the_page_scopes_households_cards_and_band_to_its_requests() -> None:
    page = await _page_service(_family()).read(YEAR, JOHNSON)
    assert (page.year, page.household_cm_id, page.rules_version) == (YEAR, JOHNSON, 1)
    assert [(h.household_cm_id, h.chip, h.family_name) for h in page.households] == [
        (JOHNSON, 1, "The Johnson Family"),
        (GARCIA, 2, "The Garcia Family"),
    ]
    johnson = page.households[0]
    assert (johnson.phone, johnson.emails, johnson.city, johnson.adults) == (
        "555-0100",
        ["test@example.com"],
        "Riverside, CA",
        ["Alex Garcia", "Pat Johnson"],
    )
    # Emma's Round 1 is 1,500 less the 200 grant the calculator subtracts: 1,300, half each.
    assert [h.money.decided for h in page.households] == [650.0, 2150.0]  # Garcia: half of Emma's, all of Liam's
    # The band, over both households' requests: cost 4,000 − decided 2,800 − grants 200 = family's share 1,000 (D77).
    assert (page.totals.cost, page.totals.decided, page.totals.grants, page.totals.family_share) == (
        4000.0,
        2800.0,
        200.0,
        1000.0,
    )
    card = page.requests[0]
    assert [(s.household_cm_id, s.chip) for s in card.shares] == [(JOHNSON, 1), (GARCIA, 2)]
    assert card.ask is not None
    assert card.ask.effective == "4000.0"


# O3 (owner 2026-10-04, late): a household chip's short name -- the shared family_label
# (bunking/households/family_name.py, whose case table pins the label itself) without the "The … Family" wrapper.
# Its children are the ones on the household's aid requests this season (owner 2026-12-17, "a, yes because its tied
# to what's shown"), whether or not each is enrolled yet.


class _EnrolledSibling(_Ledger):
    """Liam Garcia (13) is the Johnson household's child, enrolled in a session this season, and did not apply. Offered
    as the removed season-wide read returned him, to show the page never reads it."""

    def __init__(self) -> None:
        super().__init__()
        self.season_child_reads = 0

    async def fetch_family_name_enrollments(self, year: int, household_ids: Collection[int]) -> list[Any]:
        self.season_child_reads += 1
        return [
            SimpleNamespace(
                household_cm_id=JOHNSON,
                person_cm_id=1000013,
                last_name="Garcia",
                age=13.1,
                session_type="main",
                status_id=2,
                year=YEAR,
                household_pb_id="",
            )
        ]


@pytest.mark.asyncio
async def test_a_chip_names_the_applicants_not_an_enrolled_sibling_who_did_not_apply() -> None:
    """kindred#3007, owner ruling 2026-12-17: Emma Johnson applies and is not enrolled yet; her older half-sibling Liam
    Garcia is enrolled this season and did not apply. The chip names the children on the aid requests: "Johnson"."""
    ledger = _EnrolledSibling()
    page = await _page_service(_family(), ledger=ledger).read(YEAR, JOHNSON)
    assert page.households[0].short_name == "Johnson"
    assert ledger.season_child_reads == 0


@pytest.mark.asyncio
async def test_each_household_card_carries_its_short_name() -> None:
    """Emma Johnson is the Johnson household's camper: its chip reads "Johnson". The Garcia household has no camper
    on the page, so its short name is its full name."""
    page = await _page_service(_family()).read(YEAR, JOHNSON)
    assert [(h.household_cm_id, h.short_name) for h in page.households] == [
        (JOHNSON, "Johnson"),
        (GARCIA, "The Garcia Family"),
    ]


@pytest.mark.asyncio
async def test_a_short_name_takes_its_campers_oldest_first_as_the_weekend_roster_does() -> None:
    """A blended household: Emma Johnson and her older half-sibling Ava Garcia both apply from the Johnson household.
    The weekend roster lists children oldest first, so the chip reads "Garcia & Johnson"."""
    ava = SimpleNamespace(
        cm_id=1000013,
        first_name="Ava",
        preferred_name="",
        last_name="Garcia",
        household_id=JOHNSON,
        primary_email="",
        age=14.2,
        parent_names=[],
    )

    class _Blended(_Ledger):
        async def fetch_persons(self, year: int, cm_ids: Collection[int]) -> list[Any]:
            emma = [replace_ns(p, age=11.5) for p in await super().fetch_persons(year, cm_ids)]
            return [*emma, *([ava] if ava.cm_id in cm_ids else [])]

    store = _family()
    seed_request(store, "reqava000000001", household=JOHNSON, person=1000013)
    page = await _page_service(store, ledger=_Blended()).read(YEAR, JOHNSON)
    assert page.households[0].short_name == "Garcia & Johnson"


def replace_ns(ns: SimpleNamespace, **kw: Any) -> SimpleNamespace:
    return SimpleNamespace(**{**vars(ns), **kw})


@pytest.mark.asyncio
async def test_the_page_lists_no_posting_decided_never_aid() -> None:
    """The sync syncs a line decided never aid now, stamped as camp aid; it was never in the ledger, so the page lists
    it nowhere (who-pays spec §5). Every posting it lists reads who pays it, never the stamp."""
    ledger = _Ledger()
    ledger.postings.append(
        _posting(9103, JOHNSON, 40.0, source_key="refer a friend", effective_source_key="refer a friend")
    )
    page = await _page_service(_family(), ledger=ledger).read(YEAR, JOHNSON)
    assert [p.transaction_cm_id for p in page.postings] == [9100, 9101]
    assert {p.counts_toward_budget for p in page.postings} == {True}


@pytest.mark.asyncio
async def test_the_page_lists_the_scopes_postings_grants_incomes_and_links_only() -> None:
    ledger = _Ledger()
    page = await _page_service(_family(), ledger=ledger).read(YEAR, JOHNSON)
    assert [p.transaction_cm_id for p in page.postings] == [9100, 9101]  # by post date; the reversed line stays
    assert ledger.posting_reads == [frozenset({JOHNSON, GARCIA})]
    assert [g.transaction_cm_id for g in page.grants] == [9001]
    assert [i.household_cm_id for i in page.incomes] == [JOHNSON, GARCIA]
    assert [ln.household_cm_id for ln in page.links] == [JOHNSON, LINKED]  # the whole linked family, D26 aside


class _ConflictCasework(_Casework):
    """Johnson's application: a second payer's adult (no request) and a sibling (no request) hold their own income
    forms, and a third id the persons table does not know."""

    async def application_detail(self, year: int, household_cm_id: int) -> ApplicationDetailResponse:
        detail = await super().application_detail(year, household_cm_id)
        if household_cm_id != JOHNSON:
            return detail
        variants = [
            {"value": 50000.0, "person_cm_ids": [1000011]},
            {"value": 70000.0, "person_cm_ids": [1000019, 1000099]},
        ]
        flag = FlagOut(code="income_conflict", detail={"fields": {"total_gross_income": variants}})
        other = FlagOut(code="ask_conflict", detail={"fields": ["not", "a", "conflict"], "person_cm_ids": [1000077]})
        return detail.model_copy(update={"flags": [other, flag], "member_person_cm_ids": [1000011, 1000012]})


class _FormPeopleLedger(_Ledger):
    async def fetch_persons(self, year: int, cm_ids: Collection[int]) -> list[Any]:
        extra = [
            SimpleNamespace(cm_id=1000012, first_name="Mia", last_name="Johnson", household_id=JOHNSON),
            SimpleNamespace(cm_id=1000019, first_name="Jordan", last_name="Garcia", household_id=GARCIA),
        ]
        return [*await super().fetch_persons(year, cm_ids), *(p for p in extra if p.cm_id in cm_ids)]


@pytest.mark.asyncio
async def test_an_income_names_every_person_who_owns_a_form_on_it() -> None:
    """A "Use X's Form" button needs a name for each form's owner, including a sibling or a second payer's adult with
    no request on the page. One with no persons row is left out (the client falls back)."""
    store = _family()
    service = HouseholdPageService(
        store=store,
        pricing=FakeRules(approved()),
        grants=_Grants(),
        casework=_ConflictCasework(store),
        ledger=_FormPeopleLedger(),
        history=_History(),
        clock=lambda: T0,
    )
    page = await service.read(YEAR, JOHNSON)
    by_household = {i.household_cm_id: i for i in page.incomes}
    assert [(p.person_cm_id, p.first_name, p.last_name) for p in by_household[JOHNSON].form_people] == [
        (1000011, "Emma", "Johnson"),
        (1000012, "Mia", "Johnson"),
        (1000019, "Jordan", "Garcia"),
    ]
    assert by_household[GARCIA].form_people == []  # its one member has no persons row


@pytest.mark.asyncio
async def test_each_linked_household_carries_its_name_adults_and_city_as_a_card_shows_them() -> None:
    """Owner ruling 2026-10-04 (late): a linked household reads as a family, not "household 1000004 · auto". Its
    name, adults and city are read the way a household card's are, so a linked household in the page's scope says
    exactly what its card says."""
    page = await _page_service(_family()).read(YEAR, JOHNSON)
    assert [(ln.household_cm_id, ln.family_name, ln.adults, ln.city) for ln in page.links] == [
        (JOHNSON, "The Johnson Family", ["Alex Garcia", "Pat Johnson"], "Riverside, CA"),
        (LINKED, "The Chen Family", ["Riley Sam", "Sam Chen"], "Oak Valley, CA"),
    ]
    card = page.households[0]
    assert (page.links[0].family_name, page.links[0].adults, page.links[0].city) == (
        card.family_name,
        card.adults,
        card.city,
    )
    # The existing fields stay.
    assert (page.links[1].id, page.links[1].family_key, page.links[1].source) == ("lnk000000000002", "fam-1", "auto")


@pytest.mark.asyncio
async def test_a_linked_household_in_the_scope_names_only_its_own_campers_parents() -> None:
    """The page's campers span its scope households; a link row takes the adults of its own household only, as its
    card does."""

    class _TwoFamilies(_Ledger):
        async def fetch_persons(self, year: int, cm_ids: Collection[int]) -> list[Any]:
            liam = SimpleNamespace(
                cm_id=1000021,
                first_name="Liam",
                preferred_name="",
                last_name="Garcia",
                household_id=GARCIA,
                primary_email="",
                parent_names=[{"first": "Riley", "last": "Garcia"}],
            )
            return [*await super().fetch_persons(year, cm_ids), *([liam] if liam.cm_id in cm_ids else [])]

        async def fetch_links(self, year: int) -> list[Any]:
            garcia = SimpleNamespace(
                id="lnk000000000004",
                year=YEAR,
                household_cm_id=GARCIA,
                family_key="fam-1",
                source="manual",
                excluded=False,
                note="",
                actor=ACTOR,
            )
            return [*await super().fetch_links(year), garcia]

    page = await _page_service(_family(), ledger=_TwoFamilies()).read(YEAR, JOHNSON)
    adults = {ln.household_cm_id: ln.adults for ln in page.links}
    assert (adults[JOHNSON], adults[GARCIA]) == (["Alex Garcia", "Pat Johnson"], ["Riley Garcia"])
    assert adults[JOHNSON] == page.households[0].adults
    assert adults[GARCIA] == page.households[1].adults


@pytest.mark.asyncio
async def test_only_linked_households_outside_the_scope_are_read_for_their_details() -> None:
    ledger = _Ledger()
    await _page_service(_family(), ledger=ledger).read(YEAR, JOHNSON)
    assert ledger.household_reads == [frozenset({JOHNSON, GARCIA}), frozenset({LINKED})]
    # One members read: the linked household outside the scope, and the Garcia card with no camper on the page (N11).
    assert ledger.member_reads == [frozenset({LINKED, GARCIA})]


@pytest.mark.asyncio
async def test_a_linked_household_with_no_record_reads_as_its_number_with_no_adults_or_city() -> None:
    class _Unknown(_Ledger):
        async def fetch_households(self, year: int, cm_ids: Collection[int], *, adults: bool = False) -> list[Any]:
            return [h for h in await super().fetch_households(year, cm_ids, adults=adults) if h.cm_id != LINKED]

        async def fetch_household_members(self, year: int, household_ids: Collection[int]) -> list[Any]:
            return []

    page = await _page_service(_family(), ledger=_Unknown()).read(YEAR, JOHNSON)
    linked = page.links[1]
    assert (linked.family_name, linked.adults, linked.city) == ("Household 1000004", [], "")


class _InScope(_Ledger):
    async def fetch_links(self, year: int) -> list[Any]:
        return [ln for ln in await super().fetch_links(year) if ln.household_cm_id != LINKED]


@pytest.mark.asyncio
async def test_no_extra_read_when_every_link_is_in_the_scope_and_every_card_has_a_camper() -> None:
    class _EveryCardHasACamper(_InScope):
        async def fetch_persons(self, year: int, cm_ids: Collection[int]) -> list[Any]:
            liam = SimpleNamespace(
                cm_id=1000021,
                first_name="Liam",
                preferred_name="",
                last_name="Garcia",
                household_id=GARCIA,
                primary_email="",
                parent_names=[{"first": "Riley", "last": "Garcia"}],
            )
            return [*await super().fetch_persons(year, cm_ids), *([liam] if liam.cm_id in cm_ids else [])]

    ledger = _EveryCardHasACamper()
    page = await _page_service(_family(), ledger=ledger).read(YEAR, JOHNSON)
    assert [ln.household_cm_id for ln in page.links] == [JOHNSON]
    assert (ledger.household_reads, ledger.member_reads) == ([frozenset({JOHNSON, GARCIA})], [])


# N11 (owner 2026-10-04, late): "two-household cards list parents and contacts". A card takes its adults and emails
# from the page's campers in its household; a household with no camper on the page (a second payer) has none, so
# its own members name it instead, read exactly as a linked household outside the scope is (#3004).
class _SecondPayer(_Ledger):
    """The Garcia household pays half of Emma's request and has no camper on the page (Liam's record isn't read)."""

    async def fetch_household_members(self, year: int, household_ids: Collection[int]) -> list[Any]:
        garcia = [
            SimpleNamespace(
                cm_id=1000022,
                first_name="Riley",
                preferred_name="",
                last_name="Chen",
                household_id=GARCIA,
                primary_email="garcia@example.com",
                parent_names=[{"first": "Samuel", "last": "Garcia"}, {"first": "Olivia", "last": "Garcia"}],
            ),
            SimpleNamespace(
                cm_id=1000023,
                first_name="Samuel",
                preferred_name="",
                last_name="Sam",
                household_id=GARCIA,
                primary_email=" test@example.com ",
                parent_names=[{"first": "Samuel", "last": "Garcia"}],
            ),
            SimpleNamespace(
                cm_id=1000012,
                first_name="Liam",
                preferred_name="",
                last_name="Johnson",
                household_id=JOHNSON,
                primary_email="johnson@example.com",
                parent_names=[{"first": "Riley", "last": "Johnson"}],
            ),
        ]
        members = await super().fetch_household_members(year, household_ids)
        return [*members, *(p for p in garcia if p.household_id in household_ids)]


@pytest.mark.asyncio
async def test_a_card_with_no_camper_on_the_page_lists_its_own_members_adults_and_emails() -> None:
    page = await _page_service(_family(), ledger=_SecondPayer()).read(YEAR, JOHNSON)
    johnson, garcia = page.households
    assert (garcia.household_cm_id, garcia.adults, garcia.emails) == (
        GARCIA,
        ["Olivia Garcia", "Samuel Garcia"],
        ["garcia@example.com", "test@example.com"],
    )
    # A card with a camper on the page still reads only its campers, never its members.
    assert (johnson.adults, johnson.emails) == (["Alex Garcia", "Pat Johnson"], ["test@example.com"])
    # Additive only: the money and the band don't move.
    plain = await _page_service(_family()).read(YEAR, JOHNSON)
    assert [h.money for h in page.households] == [h.money for h in plain.households]
    assert page.totals == plain.totals


@pytest.mark.asyncio
async def test_a_camper_less_households_members_are_read_without_another_household_read() -> None:
    """The card already has its household row; only its members are read, and only for the card with no camper."""

    class _SecondPayerInScope(_InScope, _SecondPayer):
        pass

    ledger = _SecondPayerInScope()
    await _page_service(_family(), ledger=ledger).read(YEAR, JOHNSON)
    assert (ledger.household_reads, ledger.member_reads) == ([frozenset({JOHNSON, GARCIA})], [frozenset({GARCIA})])


@pytest.mark.asyncio
async def test_a_camper_less_households_card_and_its_link_name_the_same_adults() -> None:
    class _LinkedSecondPayer(_SecondPayer):
        async def fetch_links(self, year: int) -> list[Any]:
            garcia = SimpleNamespace(
                id="lnk000000000004",
                year=YEAR,
                household_cm_id=GARCIA,
                family_key="fam-1",
                source="manual",
                excluded=False,
                note="",
                actor=ACTOR,
            )
            return [*await super().fetch_links(year), garcia]

    page = await _page_service(_family(), ledger=_LinkedSecondPayer()).read(YEAR, JOHNSON)
    card = page.households[1]
    link = next(ln for ln in page.links if ln.household_cm_id == GARCIA)
    assert (link.family_name, link.adults, link.city) == (card.family_name, card.adults, card.city)
    assert link.adults == ["Olivia Garcia", "Samuel Garcia"]


@pytest.mark.asyncio
async def test_a_camper_less_household_with_no_adult_member_keeps_its_full_name_as_its_short_name() -> None:
    """P3 (owner 2026-10-05): a household with no campers takes its short name from its ADULT members' surnames; with
    none (these members carry no age), it keeps its full family name."""
    page = await _page_service(_family(), ledger=_SecondPayer()).read(YEAR, JOHNSON)
    assert page.households[1].short_name == "The Garcia Family"


# N11 follow-up (coordinator, 2026-10-05): a second payer's members are often the parents themselves, whose records
# name no parents. A member aged ADULT_AGE (21, owner ruling 2026-09-22) or over is an adult in their own right: their
# own display name comes first, then any further parent names, deduplicated case-insensitively against both the name
# shown and the legal "first last". Not is_camper: the sync sets it for anyone with an attendee row in ANY program
# (Family Camp parents included), so false means staff-only (coordinator ruling (A)).
def _member(cm_id: int, household: int, first: str, last: str, **kw: Any) -> SimpleNamespace:
    base: dict[str, Any] = {
        "cm_id": cm_id,
        "first_name": first,
        "preferred_name": "",
        "last_name": last,
        "household_id": household,
        "primary_email": "",
        "is_camper": False,
        "age": 0.0,
        "parent_names": [],
    }
    return SimpleNamespace(**{**base, **kw})


class _ParentsPay(_Ledger):
    """The Garcia household pays half of Emma's request. Its members: a Family Camp parent (a camper in the sync's
    sense), a parent exactly 21 who goes by her preferred name, a 20-year-old on staff, a member with no age, and a
    camper sibling who isn't on the page."""

    async def fetch_household_members(self, year: int, household_ids: Collection[int]) -> list[Any]:
        garcia = [
            _member(1000024, GARCIA, "Samuel", "Garcia", age=45.02, is_camper=True, primary_email="samuel@example.com"),
            _member(1000025, GARCIA, "Olivia", "Chen", preferred_name="Riley", age=21.0),
            _member(1000027, GARCIA, "Liam", "Johnson", age=20.11),
            _member(1000028, GARCIA, "Riley", "Sam"),
            _member(
                1000026,
                GARCIA,
                "Emma",
                "Garcia",
                age=12.03,
                is_camper=True,
                parent_names=[
                    {"first": "samuel", "last": "garcia"},
                    {"first": "Olivia", "last": "Chen"},
                    {"first": "Liam", "last": "Sam"},
                ],
            ),
        ]
        members = await super().fetch_household_members(year, household_ids)
        return [*members, *(p for p in garcia if p.household_id in household_ids)]


@pytest.mark.asyncio
async def test_a_second_payers_adult_members_lead_its_adults_before_further_parent_names() -> None:
    page = await _page_service(_family(), ledger=_ParentsPay()).read(YEAR, JOHNSON)
    garcia = page.households[1]
    # The adults' own names lead (preferred name shown). "samuel garcia" and "Olivia Chen" (Riley's legal name) from
    # the sibling's record are the same two people; Liam Sam is a further parent name. Not adults: the 20-year-old,
    # the member with no age, the 12-year-old.
    assert garcia.adults == ["Riley Chen", "Samuel Garcia", "Liam Sam"]
    assert garcia.emails == ["samuel@example.com"]


@pytest.mark.asyncio
async def test_a_household_with_no_campers_takes_its_short_name_from_its_adult_members_surnames() -> None:
    """P3 (owner 2026-10-05): the family_label rule over the adults (aged ADULT_AGE or over), oldest first as
    the children are: Samuel Garcia (45) then Riley Chen (21) read "Garcia & Chen". The 20-year-old, the member with
    no age and the 12-year-old sibling don't count."""
    page = await _page_service(_family(), ledger=_ParentsPay()).read(YEAR, JOHNSON)
    assert [h.short_name for h in page.households] == ["Johnson", "Garcia & Chen"]


@pytest.mark.asyncio
async def test_a_payer_households_adults_sharing_a_surname_read_it_once() -> None:
    class _Couple(_Ledger):
        async def fetch_household_members(self, year: int, household_ids: Collection[int]) -> list[Any]:
            members = await super().fetch_household_members(year, household_ids)
            couple = [
                _member(1000024, GARCIA, "Samuel", "Garcia", age=45.02),
                _member(1000025, GARCIA, "Olivia", "garcia ", age=44.1),
            ]
            return [*members, *(p for p in couple if p.household_id in household_ids)]

    page = await _page_service(_family(), ledger=_Couple()).read(YEAR, JOHNSON)
    assert page.households[1].short_name == "Garcia"


@pytest.mark.asyncio
async def test_a_second_payers_card_and_its_link_name_the_same_member_adults() -> None:
    class _LinkedParentsPay(_ParentsPay):
        async def fetch_links(self, year: int) -> list[Any]:
            garcia = SimpleNamespace(
                id="lnk000000000004",
                year=YEAR,
                household_cm_id=GARCIA,
                family_key="fam-1",
                source="manual",
                excluded=False,
                note="",
                actor=ACTOR,
            )
            return [*await super().fetch_links(year), garcia]

    page = await _page_service(_family(), ledger=_LinkedParentsPay()).read(YEAR, JOHNSON)
    link = next(ln for ln in page.links if ln.household_cm_id == GARCIA)
    assert link.adults == page.households[1].adults == ["Riley Chen", "Samuel Garcia", "Liam Sam"]


@pytest.mark.asyncio
async def test_a_linked_household_outside_the_scope_names_its_adult_members_too() -> None:
    class _LinkedParent(_Ledger):
        async def fetch_household_members(self, year: int, household_ids: Collection[int]) -> list[Any]:
            members = await super().fetch_household_members(year, household_ids)
            sam = _member(1000043, LINKED, "Sam", "Chen", age=44.06)  # also named by the children's records
            return [*members, *([sam] if LINKED in household_ids else [])]

    page = await _page_service(_family(), ledger=_LinkedParent()).read(YEAR, JOHNSON)
    assert page.links[1].adults == ["Sam Chen", "Riley Sam"]


@pytest.mark.asyncio
async def test_a_camper_on_the_page_never_names_themselves_as_an_adult() -> None:
    """A household with campers on the page keeps reading only their parent names, whatever their age."""

    class _Grown(_Ledger):
        async def fetch_persons(self, year: int, cm_ids: Collection[int]) -> list[Any]:
            return [replace_ns(p, age=25.0, is_camper=False) for p in await super().fetch_persons(year, cm_ids)]

    page = await _page_service(_family(), ledger=_Grown()).read(YEAR, JOHNSON)
    assert page.households[0].adults == ["Alex Garcia", "Pat Johnson"]
    assert page.links[0].adults == ["Alex Garcia", "Pat Johnson"]


@pytest.mark.asyncio
async def test_a_household_excluded_from_a_family_shows_its_own_row_but_not_that_familys_members() -> None:
    """The canonical family set takes its members from non-excluded rows only: excluding a household from
    family K must not surface K's other members as its links."""

    class _Excluded(_Ledger):
        async def fetch_links(self, year: int) -> list[Any]:
            rows = await super().fetch_links(year)
            rows[0].excluded = True  # Johnson is excluded from fam-1
            return rows

    page = await _page_service(_family(), ledger=_Excluded()).read(YEAR, JOHNSON)
    assert [(ln.household_cm_id, ln.excluded) for ln in page.links] == [(JOHNSON, True)]


@pytest.mark.asyncio
async def test_each_round_has_its_receipt_live_until_posted_then_the_lock_s_snapshot() -> None:
    """§4.7, D43, D52: a posted round's receipt is the snapshot stored at its lock, labelled with its rules version,
    lock day and who ticked it; an unposted round's is live."""
    store = _family()

    async def register(year: int) -> list[RegisterRow]:
        return []

    decisions = FinancialAidDecisionsService(store, FakeRules(approved()), register, clock=lambda: T0)
    await decisions.tick_posted(YEAR, PostedIn(rows=[PostedRow(request_id=LIAM, round=1, amount=Decimal(1500))]), ACTOR)
    ledger = _Ledger()
    page = await _page_service(store, ledger=ledger).read(YEAR, GARCIA)
    liam = next(card for card in page.requests if card.row.request_id == LIAM)
    (locked,) = liam.receipts
    assert (locked.round, locked.label.kind, locked.label.season, locked.label.rules_version) == (1, "locked", YEAR, 1)
    assert (locked.label.locked_on, locked.label.lock_source, locked.label.ticked_by_name) == (
        date(2027, 3, 9),
        "tick",
        "Test User",
    )
    assert locked.trace
    assert ledger.name_reads == [frozenset({ACTOR})]
    emma = next(card for card in page.requests if card.row.request_id == EMMA)
    (live,) = emma.receipts
    assert (live.round, live.label.kind, live.label.locked_on, live.label.ticked_by_name) == (1, "live", None, None)
    assert {"r1"} <= {step.key for step in live.trace}


@pytest.mark.asyncio
async def test_a_posted_round_on_the_page_names_what_undoing_it_returns_it_to() -> None:
    """UB-3020-0: the household page asks for `undo_to` (the grid does not); an unposted round has none."""
    store = _family()

    async def register(year: int) -> list[RegisterRow]:
        return []

    decisions = FinancialAidDecisionsService(store, FakeRules(approved()), register, clock=lambda: T0)
    await decisions.tick_posted(YEAR, PostedIn(rows=[PostedRow(request_id=LIAM, round=1, amount=Decimal(1500))]), ACTOR)
    page = await _page_service(store).read(YEAR, GARCIA)
    liam = next(card for card in page.requests if card.row.request_id == LIAM)
    emma = next(card for card in page.requests if card.row.request_id == EMMA)
    assert [r.undo_to for r in liam.row.rounds] == [1500.0]
    assert [r.undo_to for r in emma.row.rounds] == [None]


@pytest.mark.asyncio
async def test_a_done_seasons_page_names_no_undo_to() -> None:
    """A done season's cards are history (CLOSED-SEASONS-DONE): Undo Posted is refused, so no round names what it
    would return to, and the page prices nothing again for it."""
    store = _family()

    async def register(year: int) -> list[RegisterRow]:
        return []

    async def done(year: int) -> bool:
        return True

    decisions = FinancialAidDecisionsService(store, FakeRules(approved()), register, clock=lambda: T0)
    await decisions.tick_posted(YEAR, PostedIn(rows=[PostedRow(request_id=LIAM, round=1, amount=Decimal(1500))]), ACTOR)
    page = await HouseholdPageService(
        store=store,
        pricing=FakeRules(approved()),
        grants=_Grants(),
        casework=_Casework(store),
        ledger=_Ledger(),
        history=_History(),
        clock=lambda: T0,
        season_done=done,
    ).read(YEAR, GARCIA)
    liam = next(card for card in page.requests if card.row.request_id == LIAM)
    assert [r.undo_to for r in liam.row.rounds] == [None]


@pytest.mark.asyncio
async def test_a_household_with_no_aid_activity_is_not_found() -> None:
    with pytest.raises(HouseholdNotFoundError):
        await _page_service(_family()).read(YEAR, 1000009)


@pytest.mark.asyncio
async def test_a_household_with_only_a_grant_line_opens_a_page() -> None:
    """D8: an application, grants, or postings only."""
    grants = _Grants()
    grants.read_out = grants.read_out.model_copy(update={"grants": [_grant_out(1000009, None, 300.0, 9003)]})
    page = await _page_service(_family(), grants).read(YEAR, 1000009)
    assert (page.requests, [g.transaction_cm_id for g in page.grants]) == ([], [9003])
    assert (page.totals.grants, page.totals.family_share) == (None, None)


@pytest.mark.asyncio
async def test_the_timeline_is_the_familys_own_log_in_recorded_order() -> None:
    """§6.3 item 7: the requests' own log, intake's rows included; another family's rows never."""
    history = _History()
    page = await _page_service(_family(), history=history).read(YEAR, JOHNSON)
    assert [(h.entity, h.entity_id, h.request_id, h.actor) for h in page.history] == [
        ("aid_applications", f"app{JOHNSON:012d}", None, "system:intake"),
        ("aid_requests", EMMA, EMMA, "system:intake"),
        ("aid_payer_shares", f"{EMMA}:{GARCIA}", EMMA, ACTOR),
        ("aid_household_links", "lnk000000000001", None, ACTOR),
        ("aid_decisions", f"{EMMA}:1", EMMA, ACTOR),
    ]
    assert page.history[-1].after == {"round": 1}
    ((exact, containing),) = history.calls
    assert containing == {EMMA, LIAM}
    assert {f"app{JOHNSON:012d}", f"app{GARCIA:012d}", "lnk000000000001"} <= exact


# --- openable from the jump index, a malformed log row, actor case ----------------------------------------


@pytest.mark.asyncio
async def test_a_household_whose_only_request_is_withdrawn_still_opens_a_page() -> None:
    """The jump index lists a household with any aid activity, a withdrawn request included; its page must open."""
    store = FakeDecisionsStore()
    seed_request(store, EMMA, household=JOHNSON, person=1000011, status="withdrawn")
    page = await _page_service(store).read(YEAR, JOHNSON)
    assert [card.row.request_status for card in page.requests] == ["withdrawn"]
    assert page.totals.cost is None  # nothing included in the band


@pytest.mark.asyncio
@pytest.mark.parametrize("before", ["{not json", '["ab"]', "[[1, 2]]", "5", '"x"'])
async def test_a_malformed_or_non_object_log_detail_does_not_fail_the_page(before: str) -> None:
    history = _History()
    bad = _log("log000000000009", "aid_decisions", f"{EMMA}:2", "post", ACTOR, "2027-03-11 17:00:00.000Z")
    bad.before = before
    bad.after = "[1, 2]"
    history.rows.append(bad)
    page = await _page_service(_family(), history=history).read(YEAR, JOHNSON)
    entry = next(h for h in page.history if h.entity_id == f"{EMMA}:2")
    assert (entry.before, entry.after) == (None, None)
    assert len(page.history) == 6  # the rest of the timeline is intact


@pytest.mark.asyncio
async def test_a_log_row_with_no_created_time_is_left_out_of_the_timeline() -> None:
    history = _History()
    history.rows.append(_log("log000000000009", "aid_decisions", f"{EMMA}:2", "post", ACTOR, ""))
    page = await _page_service(_family(), history=history).read(YEAR, JOHNSON)
    assert len(page.history) == 5


@pytest.mark.asyncio
async def test_a_ticking_actors_name_is_found_whatever_the_case_of_their_email() -> None:
    store = _family()

    async def register(year: int) -> list[RegisterRow]:
        return []

    decisions = FinancialAidDecisionsService(store, FakeRules(approved()), register, clock=lambda: T0)
    shouting = ACTOR.upper()
    await decisions.tick_posted(
        YEAR, PostedIn(rows=[PostedRow(request_id=LIAM, round=1, amount=Decimal(1500))]), shouting
    )
    ledger = _Ledger()
    page = await _page_service(store, ledger=ledger).read(YEAR, GARCIA)
    liam = next(card for card in page.requests if card.row.request_id == LIAM)
    assert ledger.name_reads == [frozenset({ACTOR.upper()})]  # asked as recorded; the repository adds the lowercase
    assert liam.receipts[0].label.ticked_by_name == "Test User"


def test_a_refused_round_three_names_no_decider() -> None:
    from api.services.financial_aid_household_page import receipts

    state = RoundState(
        round=3,
        award=Decimal(500),
        approval="refused",
        decided_by=ACTOR,
        posted=True,
        posted_on=date(2027, 3, 9),
        posted_by=ACTOR,
        lock_source="tick",
        rules_version=1,
        snapshot={"result": {"trace": []}},
    )
    priced = SimpleNamespace(rounds=[SimpleNamespace(round=3)], result=None)
    (out,) = receipts(priced, {3: state}, year=YEAR, rules_version=1, names={ACTOR: "Test User"})  # type: ignore[arg-type]
    assert out.label.decided_by_name is None
    approved_state = replace(state, approval="approved")
    (named,) = receipts(priced, {3: approved_state}, year=YEAR, rules_version=1, names={ACTOR: "Test User"})  # type: ignore[arg-type]
    assert named.label.decided_by_name == "Test User"


def test_a_round_locked_by_the_ledger_names_no_one() -> None:
    from api.services.financial_aid_household_page import receipts
    from bunking.financial_aid.decisions import PricedRequest, RoundState  # noqa: F401

    state = RoundState(
        round=1,
        posted=True,
        posted_on=date(2027, 3, 9),
        posted_by="registrar@example.com",
        lock_source="ledger",
        rules_version=1,
        snapshot={"result": {"trace": []}},
    )
    priced = SimpleNamespace(rounds=[SimpleNamespace(round=1)], result=None)
    (out,) = receipts(priced, {1: state}, year=YEAR, rules_version=1, names={ACTOR: "Test User"})  # type: ignore[arg-type]
    assert (out.label.kind, out.label.lock_source, out.label.ticked_by_name) == ("locked", "ledger", None)


def test_the_band_counts_a_confirmed_split_request_under_its_short_share() -> None:
    """D59: confirmed overall, but one payer's share is short: the band agrees with Today and the cards."""
    row = _row(
        EMMA,
        JOHNSON,
        rounds=[_round(1, "posted", decided=1500.0, posted=1500.0, posted_on=date(2031, 3, 9))],
        total_posted=1500.0,
        confirmation=_confirmation(
            "confirmed",
            1500.0,
            1500.0,
            [
                ShareConfirmationOut(household_cm_id=JOHNSON, expected=900.0, in_campminder=1100.0, status="confirmed"),
                ShareConfirmationOut(household_cm_id=GARCIA, expected=600.0, in_campminder=400.0, status="short"),
            ],
        ),
    )
    out = totals([row], {})
    assert [(s.status, s.count, s.gap) for s in out.states] == [("confirmed", 1, 200.0), ("short", 1, -200.0)]


def test_a_round_ticked_by_a_placement_keeps_its_source_and_names_the_registrar() -> None:
    from api.services.financial_aid_household_page import receipts

    state = RoundState(
        round=1,
        posted=True,
        posted_on=date(2027, 3, 9),
        posted_by=ACTOR,
        lock_source="placement",
        rules_version=1,
        snapshot={"result": {"trace": []}},
    )
    priced = SimpleNamespace(rounds=[SimpleNamespace(round=1)], result=None)
    (out,) = receipts(priced, {1: state}, year=YEAR, rules_version=1, names={ACTOR: "Test User"})  # type: ignore[arg-type]
    assert (out.label.kind, out.label.lock_source, out.label.ticked_by_name) == ("locked", "placement", "Test User")


# --- grants applied (⚠38 (b), owner ruling 2026-10-01) ------------------------------------------------------


def test_the_band_shows_grants_applied_so_its_sum_adds_up_and_the_rest_is_beyond_what_was_owed() -> None:
    """Cost 2,000 − aid 1,500 − grants applied 500 = share 0; the grant's other 1,500 is beyond what Emma owed.
    The counted grants stay 2,000: the Grants table's money."""
    out = totals([_row(EMMA, JOHNSON)], {EMMA: Decimal(2000)})
    assert (out.cost, out.decided, out.grants, out.grants_applied, out.family_share, out.grants_beyond_owed) == (
        2000.0,
        1500.0,
        2000.0,
        500.0,
        0.0,
        1500.0,
    )
    assert out.cost is not None
    assert out.decided is not None
    assert out.grants_applied is not None
    assert out.cost - out.decided - out.grants_applied == out.family_share


def test_a_grant_within_what_was_owed_applies_whole() -> None:
    out = totals([_row(EMMA, JOHNSON), _row(LIAM, GARCIA)], {EMMA: Decimal(300)})
    assert (out.grants, out.grants_applied, out.grants_beyond_owed, out.family_share) == (300.0, 300.0, 0.0, 700.0)


def test_a_request_whose_aid_alone_passes_its_cost_applies_no_grant() -> None:
    """The per-request floor (owner ruling, #2924): aid 1,108 on a 1,000 cost owes nothing, so none of its 200 grant
    applies; never a negative 'applied' that would cancel a sibling's real grant."""
    parts = request_grants(_row(EMMA, JOHNSON, cost=1000.0, total_decided=1108.0), {EMMA: Decimal(200)})
    assert parts == (Decimal(200), Decimal(0), Decimal(200))


def test_grants_applied_wait_with_the_share_for_every_included_request_to_be_priced() -> None:
    """Decision 1 (⚠): while an included request has no decided total, the share reads "—", and so do grants
    applied and beyond; the counted grants still show."""
    rows = [_row(EMMA, JOHNSON), _row(LIAM, GARCIA, total_decided=None, rounds=[_round(1, "held")])]
    out = totals(rows, {EMMA: Decimal(300)})
    assert (out.grants, out.grants_applied, out.grants_beyond_owed, out.family_share) == (300.0, None, None, None)


def test_a_request_outside_the_band_carries_no_grants_applied() -> None:
    cancelled = CancellationOut(by="kindred", on=date(2031, 5, 1), reason="medical", note="")
    assert request_grants(_row(LIAM, GARCIA, cancellation=cancelled), {LIAM: Decimal(100)}) == (
        Decimal(100),
        None,
        None,
    )


def test_with_no_included_request_there_is_no_grants_applied() -> None:
    out = totals([], {})
    assert (out.grants_applied, out.grants_beyond_owed) == (None, None)


@pytest.mark.asyncio
async def test_each_request_card_carries_its_grants_and_what_of_them_applied() -> None:
    """_Grants holds a 200 grant on Emma; her cost is 2,000 and her decided award is at most 1,500."""
    page = await _page_service(_family()).read(YEAR, JOHNSON)
    emma = next(r for r in page.requests if r.row.request_id == EMMA)
    liam = next(r for r in page.requests if r.row.request_id == LIAM)
    assert (emma.grants, emma.grants_applied, emma.grants_beyond_owed) == (200.0, 200.0, 0.0)
    assert (liam.grants, liam.grants_applied, liam.grants_beyond_owed) == (0.0, 0.0, 0.0)
    assert (page.totals.grants, page.totals.grants_applied, page.totals.grants_beyond_owed) == (200.0, 200.0, 0.0)


# --- aid, decided so far (read 12; Decision 2) ------------------------------------------------------------------


@pytest.mark.parametrize("status", ["held", "not_decided", "pending_approval"])
def test_aid_decided_is_partial_while_an_included_round_is_undecided(status: str) -> None:
    """Decision 2 (⚠): a held round counts too: its amount is unknown, so the sum is partial."""
    posted = _round(1, "posted", decided=1500.0, posted=1500.0)
    rows = [_row(EMMA, JOHNSON), _row(LIAM, GARCIA, rounds=[posted, _round(3, status, ask=500.0)])]
    assert totals(rows, {}).decided_partial is True


def test_aid_decided_is_whole_once_every_included_round_is_decided_or_refused() -> None:
    rows = [
        _row(EMMA, JOHNSON),
        _row(LIAM, GARCIA, rounds=[_round(1, "needs_offer", decided=1500.0), _round(3, "refused")]),
    ]
    assert totals(rows, {}).decided_partial is False


def test_an_undecided_round_outside_the_band_leaves_it_whole() -> None:
    rows = [_row(EMMA, JOHNSON), _row(OLIVIA, OTHER, request_status="withdrawn", rounds=[_round(1, "held")])]
    assert totals(rows, {}).decided_partial is False


# --- an owed late match is decided money the band counts ----------------------------------------------------------


def _late_row(late: LateMatchOut | None, *, decided: float = 800.0, **over: Any) -> GridRowOut:
    """Round 1 posted at the regular $800, with a match recorded after its lock."""
    rnd = _round(1, "posted", decided=decided, posted=800.0, late_match=late)
    return _row(EMMA, JOHNSON, rounds=[rnd], total_decided=decided, total_posted=800.0, **over)


_OWED = LateMatchOut(amount=500.0, status="needs_offer", fund_name="Riverbend Match")


def test_an_owed_late_match_counts_in_the_decided_band() -> None:
    """Round 1 posted 800 plus a $500 late match still needing its offer: the camp has committed $1,300."""
    t = totals([_late_row(_OWED)], {})
    assert t.decided == 1300.0
    assert t.posted == 800.0


def test_an_owed_late_match_waiting_on_campminder_counts_too() -> None:
    pending = _OWED.model_copy(update={"cm_pending": True})
    assert totals([_late_row(pending)], {}).decided == 1300.0


def test_a_posted_late_match_is_not_counted_twice() -> None:
    """Once ticked the match is inside the lock: the row's own decided is already 1,300."""
    posted = LateMatchOut(amount=500.0, status="posted", posted_on=date(2031, 3, 12), fund_name="Riverbend Match")
    row = _row(
        EMMA,
        JOHNSON,
        rounds=[_round(1, "posted", decided=1300.0, posted=1300.0, late_match=posted)],
        total_decided=1300.0,
        total_posted=1300.0,
    )
    assert totals([row], {}).decided == 1300.0


@pytest.mark.parametrize("status", ["withdrawn", "duplicate"])
def test_an_owed_late_match_on_a_request_no_longer_live_is_not_counted(status: str) -> None:
    rows = [_row(LIAM, GARCIA), _late_row(_OWED, request_status=status)]
    assert totals(rows, {}).decided == 1500.0


def test_an_owed_late_match_on_a_cancelled_request_is_not_counted() -> None:
    cancelled = _late_row(_OWED, cancellation=CancellationOut(by="kindred", reason=None, on=date(2031, 3, 1), note=""))
    assert totals([cancelled, _row(LIAM, GARCIA)], {}).decided == 1500.0


def test_an_owed_late_match_comes_out_of_the_family_share_like_any_decided_aid() -> None:
    t = totals([_late_row(_OWED)], {})
    assert t.cost == 2000.0
    assert t.family_share == 700.0  # 2000 - 800 - 500


def test_an_owed_late_match_is_in_the_cards_decided_as_it_is_in_the_bands() -> None:
    """The cards' Decided figures add up to the band's, split shares included; Posted does not move."""
    rows = [_late_row(_OWED), _row(LIAM, GARCIA)]
    shares = {EMMA: (share_row(EMMA, JOHNSON, "50"), share_row(EMMA, GARCIA, "50"))}
    chips = {JOHNSON: 1, GARCIA: 2}
    johnson, garcia = (household_money(h, rows, shares, chips) for h in (JOHNSON, GARCIA))
    assert (johnson.decided, garcia.decided) == (650.0, 2150.0)
    assert totals(rows, {}).decided == 650.0 + 2150.0
    assert (johnson.posted, garcia.posted) == (400.0, 400.0)
    assert [x.decided for x in share_lines(rows[0], shares[EMMA], chips)] == [650.0, 650.0]


@pytest.mark.parametrize(
    "over",
    [
        {"request_status": "withdrawn"},
        {"cancellation": CancellationOut(by="kindred", reason=None, on=date(2031, 3, 1), note="")},
    ],
)
def test_a_share_of_a_request_out_of_the_band_leaves_an_owed_late_match_out(over: dict[str, Any]) -> None:
    """As the request card's own Decided does (cardDecided): a request no longer live owes no match."""
    [line] = share_lines(_late_row(_OWED, **over), (), {JOHNSON: 1})
    assert line.decided == 800.0


def test_a_round_that_carries_its_match_inside_is_counted_once() -> None:
    """A converted Round 1 or a match-only request holds its match in `decided`; no late match is owed."""
    inside = _round(1, "posted", decided=1550.0, posted=1550.0, match=350.0, match_posted=350.0)
    row = _row(EMMA, JOHNSON, rounds=[inside], total_decided=1550.0, total_posted=1550.0)
    assert totals([row], {}).decided == 1550.0


def test_a_mixed_household_adds_up_per_request_not_across_the_household() -> None:
    """Emma's 2,000 grant owes 500 of it, Liam's 300 applies whole: applied 800, beyond 1,500, and cost − aid − applied
    is the share (200) request by request. A household-level floor would read 0 (4,000 − 3,000 − 2,300)."""
    out = totals([_row(EMMA, JOHNSON), _row(LIAM, GARCIA)], {EMMA: Decimal(2000), LIAM: Decimal(300)})
    assert (out.grants, out.grants_applied, out.grants_beyond_owed, out.family_share) == (2300.0, 800.0, 1500.0, 200.0)
    assert out.cost is not None
    assert out.decided is not None
    assert out.grants_applied is not None
    assert out.cost - out.decided - out.grants_applied == out.family_share


def test_when_a_requests_aid_alone_passes_its_cost_the_band_falls_short_by_the_excess() -> None:
    """OD-36 = B (owner, 2026-12-08): aid 1,108 on a 1,000 cost owes nothing (share 0, floored) and no grant applies,
    so cost − aid − applied reads −108, not the share. The band names the excess (aid_over_cost) instead of hiding it."""
    out = totals([_row(EMMA, JOHNSON, cost=1000.0, total_decided=1108.0)], {EMMA: Decimal(200)})
    assert (out.family_share, out.grants_applied, out.grants_beyond_owed) == (0.0, 0.0, 200.0)
    assert out.cost is not None
    assert out.decided is not None
    assert out.cost - out.decided - (out.grants_applied or 0) == -108.0
    assert out.aid_over_cost == 108.0


def test_aid_over_cost_sums_only_the_requests_whose_aid_alone_passes_their_cost() -> None:
    """Emma's aid passes her cost by 100; Liam's is under his cost, so his slack never offsets her excess."""
    rows = [_row(EMMA, JOHNSON, cost=800.0, total_decided=900.0), _row(LIAM, JOHNSON, cost=1000.0, total_decided=400.0)]
    out = totals(rows, {})
    assert (out.family_share, out.aid_over_cost) == (600.0, 100.0)


def test_aid_over_cost_is_zero_when_no_request_is_over_and_none_while_the_share_is_unknown() -> None:
    assert totals([_row(EMMA, JOHNSON, cost=1000.0, total_decided=400.0)], {}).aid_over_cost == 0.0
    assert totals([_row(EMMA, JOHNSON, cost=1000.0, total_decided=None)], {}).aid_over_cost is None
    assert totals([], {}).aid_over_cost is None


@pytest.mark.asyncio
async def test_the_page_carries_the_seasons_reason_codes() -> None:
    """Decision 6: the cost-override and headcount forms offer the approved rules' cost.override_reasons."""
    page = await _page_service(_family()).read(YEAR, JOHNSON)
    assert page.override_reasons == [
        "headcount",
        "partial_session",
        "discount",
        "missing_catalog",
        "typed_household_total",
    ]


@pytest.mark.asyncio
async def test_the_page_names_the_seasons_match_funds_from_data() -> None:
    """The match form offers the funds that are match funds this season: camp side, not by request. Name from data."""
    from bunking.financial_aid.payer import Fund, FundTerms

    def terms(key: str, side: Literal["camp", "outside"]) -> FundTerms:
        return FundTerms(
            fund_key=key,
            year=2017,
            side=side,
            by_request=False,
            program_families=frozenset(),
            incentive=False,
            pays_last=False,
            aid_form_question="",
            changed_at="2026-12-07 00:00:00.000Z",
        )

    class _MatchLedger(_Ledger):
        async def fetch_payer_index(self) -> PayerIndex:
            funds = {
                "riverbend_match": Fund("riverbend_match", "Riverbend Match", False, ""),
                "community_fund_a": Fund("community_fund_a", "Community Fund A", False, ""),
            }
            return PayerIndex(
                {},
                funds,
                {
                    ("riverbend_match", 2017): terms("riverbend_match", "camp"),
                    ("community_fund_a", 2017): terms("community_fund_a", "outside"),
                },
            )

    page = await _page_service(_family(), ledger=_MatchLedger()).read(YEAR, JOHNSON)
    assert [(f.key, f.name) for f in page.match_funds] == [("riverbend_match", "Riverbend Match")]
    plain = await _page_service(_family()).read(YEAR, JOHNSON)
    assert plain.match_funds == []


@pytest.mark.asyncio
async def test_a_household_card_names_its_county_from_the_billing_zip(monkeypatch: pytest.MonkeyPatch) -> None:
    import bunking.geo_normalizer.zip_counties as zip_counties

    monkeypatch.setattr(zip_counties, "_table", lambda: {"94612": "Alameda County"})
    page = await _page_service(_family()).read(YEAR, JOHNSON)
    assert [(c.household_cm_id, c.county) for c in page.households] == [(JOHNSON, "Alameda County"), (GARCIA, None)]


# --- each grant row says whether the band counted it ---------------------------------------------


def _flags(grants: list[GrantRowOut], rows: list[GridRowOut], register: list[RegisterRow]) -> list[bool]:
    return [g.in_band for g in grant_rows_with_band_flag(grants, rows, register)]


def test_a_grant_row_says_whether_it_holds_the_familys_offer() -> None:
    """CS-30: the hold banner reads the hold's own line filter (pending_lines), never its own guess: an outside ledger
    line that sits on no one, not reversed and not pays-last."""
    rows = [_row(EMMA, JOHNSON)]
    grants = [_grant_out(JOHNSON, EMMA, 200.0, 9001)]

    def on_no_one(**over: Any) -> RegisterRow:
        return replace(grant_row(EMMA, "200", on_request=False, **over), person_cm_id=0, camper_basis="none")

    def holds(row: RegisterRow) -> list[bool]:
        return [g.holds_offer for g in grant_rows_with_band_flag(grants, rows, [row])]

    assert holds(on_no_one()) == [True]
    assert holds(replace(on_no_one(), is_reversed=True)) == [False]
    assert holds(on_no_one(pays_after_camp_aid=True)) == [False]
    assert holds(on_no_one(side="camp")) == [False]
    assert holds(grant_row(EMMA, "200")) == [False]  # on the camper


def test_a_counted_outside_grant_on_a_live_request_is_in_the_band() -> None:
    rows = [_row(EMMA, JOHNSON)]
    grants = [_grant_out(JOHNSON, EMMA, 200.0, 9001)]
    assert _flags(grants, rows, [grant_row(EMMA, "200")]) == [True]
    assert totals(rows, band_grants_by_request([grant_row(EMMA, "200")])).grants == 200.0


@pytest.mark.parametrize("status", ["withdrawn", "duplicate"])
def test_the_same_grant_on_a_withdrawn_or_duplicate_request_is_not_in_the_band(status: str) -> None:
    rows = [_row(EMMA, JOHNSON, request_status=status), _row(LIAM, JOHNSON)]
    grants = [_grant_out(JOHNSON, EMMA, 200.0, 9001)]
    assert _flags(grants, rows, [grant_row(EMMA, "200")]) == [False]
    assert totals(rows, band_grants_by_request([grant_row(EMMA, "200")])).grants == 0.0


def test_a_grant_that_does_not_count_or_is_not_outside_is_not_in_the_band() -> None:
    """Who pays is the register row's side (the who-pays rule), never the stamped funder_type the grant row shows."""
    rows = [_row(EMMA, JOHNSON)]
    uncounted = _grant_out(JOHNSON, EMMA, 200.0, 9001).model_copy(update={"counts": False})
    camp = _grant_out(JOHNSON, EMMA, 200.0, 9002)  # its stamped copy still says outside
    register = [
        replace(grant_row(EMMA, "200"), counts=False),
        grant_row(EMMA, "200", side="camp", transaction_cm_id=9002),
    ]
    assert _flags([uncounted, camp], rows, register) == [False, False]
    assert _flags([_grant_out(JOHNSON, EMMA, 200.0, 9003)], rows, register) == [False]  # in no register row


def test_an_old_incentive_type_grant_is_in_the_band() -> None:
    """Spec §8: a grant of the old incentive type is outside money when an outside fund pays it."""
    rows = [_row(EMMA, JOHNSON)]
    grant = _grant_out(JOHNSON, EMMA, 200.0, 9001)
    register = [grant_row(EMMA, "200", incentive=True)]
    assert _flags([grant], rows, register) == [True]
    assert band_grants_by_request(register) == {EMMA: Decimal(200)}


def test_the_bands_grant_figure_is_the_sum_over_the_rows_flagged_in_band() -> None:
    rows = [_row(EMMA, JOHNSON), _row(LIAM, JOHNSON, request_status="withdrawn")]
    grants = [
        _grant_out(JOHNSON, EMMA, 200.0, 9001),
        _grant_out(JOHNSON, LIAM, 300.0, 9002),
        _grant_out(JOHNSON, EMMA, 50.0, 9003).model_copy(update={"counts": False}),
    ]
    register = [grant_row(EMMA, "200"), grant_row(LIAM, "300")]
    live = {r.request_id for r in rows if r.request_status == "active"}
    flagged = grant_rows_with_band_flag(grants, rows, register)
    from_rows = sum(s.amount for g in flagged if g.in_band for s in g.requests if s.request_id in live)
    assert totals(rows, band_grants_by_request(register)).grants == from_rows == 200.0


def test_a_grant_split_over_a_live_and_a_withdrawn_request_is_in_the_band_for_its_live_share_only() -> None:
    """in_band is per grant and the band per request share: a grant with any share on an included request reads
    True, and the band takes that share alone, never the row's full amount."""
    rows = [_row(EMMA, JOHNSON), _row(LIAM, JOHNSON, request_status="withdrawn")]
    split = _grant_out(JOHNSON, EMMA, 300.0, 9001).model_copy(
        update={
            "requests": [RequestShareOut(request_id=EMMA, amount=100.0), RequestShareOut(request_id=LIAM, amount=200.0)]
        }
    )
    register = [
        replace(grant_row(EMMA, "300"), requests=(RequestShare(EMMA, Decimal(100)), RequestShare(LIAM, Decimal(200))))
    ]
    assert _flags([split], rows, register) == [True]
    assert totals(rows, band_grants_by_request(register)).grants == 100.0


def test_a_last_dollar_grant_is_in_the_band_as_the_band_counts_it() -> None:
    """Decision 7 (⚠): in_band follows band_grants_by_request's reading. The grant row carries no
    pays-after-camp-aid mark, so flipping Decision 7 is also grant_rows_with_band_flag and this test."""
    rows = [_row(EMMA, JOHNSON)]
    assert band_grants_by_request([grant_row(EMMA, "2000", pays_after_camp_aid=True)]) == {EMMA: Decimal(2000)}
    last_dollar = [grant_row(EMMA, "2000", pays_after_camp_aid=True)]
    assert _flags([_grant_out(JOHNSON, EMMA, 2000.0, 9001)], rows, last_dollar) == [True]


@pytest.mark.asyncio
async def test_the_page_rows_carry_requested_by_like_the_grids() -> None:
    store = _family()
    store.fa_contacts = [FaContact(1000011, JOHNSON, "Morgan", "Garcia")]
    page = await _page_service(store).read(YEAR, JOHNSON)
    by_id = {card.row.request_id: card.row.requested_by for card in page.requests}
    assert by_id == {EMMA: "Morgan Garcia", LIAM: None}


# aid_adults (owner-approved build, 2026-10-05): the persons sync names each aid household's adults from CampMinder's
# relatives (households.aid_adults: {cm_id, first, last, preferred, role, is_guardian}, role 1/2 = First/Second
# Principal). A card names them first; its older sources are the fallback. The label rule (owner, 2026-10-05): a
# household reads as its adults' names alone, then its mailing title, with the billing city and then the CampMinder
# household id added only to tell apart two households on the page that would still read the same.
def _adult(
    cm_id: int, first: str, last: str, role: int, *, preferred: str = "", guardian: bool = False
) -> dict[str, Any]:
    return {"cm_id": cm_id, "first": first, "last": last, "preferred": preferred, "role": role, "is_guardian": guardian}


class _AidAdults(_Ledger):
    """CampMinder names the Johnsons' two principals and the Garcia second payer's two; the linked Chen household has
    none, so its card falls back to its members."""

    adults_by_household: ClassVar[dict[int, list[dict[str, Any]]]] = {
        JOHNSON: [
            _adult(1000052, "Alex", "Garcia", 2),
            _adult(1000051, "Patricia", "Johnson", 1, preferred="Pat", guardian=True),
        ],
        GARCIA: [_adult(1000061, "Samuel", "Garcia", 1), _adult(1000062, "Olivia", "Chen", 2)],
    }

    async def fetch_households(self, year: int, cm_ids: Collection[int], *, adults: bool = False) -> list[Any]:
        rows = await super().fetch_households(year, cm_ids, adults=adults)
        if not adults:
            return rows
        return [SimpleNamespace(**vars(h), aid_adults=self.adults_by_household.get(h.cm_id)) for h in rows]


@pytest.mark.asyncio
async def test_the_page_reads_households_with_their_aid_adults() -> None:
    ledger = _Ledger()
    await _page_service(_family(), ledger=ledger).read(YEAR, JOHNSON)
    assert ledger.adults_reads == [True, True]  # the scope's households, then the linked one outside it


@pytest.mark.asyncio
async def test_a_card_names_campminders_adults_first_then_second_principal() -> None:
    page = await _page_service(_family(), ledger=_AidAdults()).read(YEAR, JOHNSON)
    johnson, garcia = page.households
    assert johnson.adults == ["Pat Johnson", "Alex Garcia"]
    assert garcia.adults == ["Samuel Garcia", "Olivia Chen"]
    assert [(a.cm_id, a.name, a.role, a.role_label, a.is_guardian) for a in johnson.adults_by_role] == [
        (1000051, "Pat Johnson", 1, "Adult 1", True),
        (1000052, "Alex Garcia", 2, "Adult 2", False),
    ]


@pytest.mark.asyncio
async def test_a_household_campminder_names_no_adults_for_keeps_its_older_sources() -> None:
    page = await _page_service(_family(), ledger=_AidAdults()).read(YEAR, JOHNSON)
    linked = next(ln for ln in page.links if ln.household_cm_id == LINKED)
    assert (linked.adults, linked.adults_by_role) == (["Riley Sam", "Sam Chen"], [])
    plain = await _page_service(_family()).read(YEAR, JOHNSON)
    assert [(h.adults, h.adults_by_role) for h in plain.households] == [
        (["Alex Garcia", "Pat Johnson"], []),
        ([], []),
    ]


@pytest.mark.asyncio
async def test_a_camper_less_household_takes_its_short_name_from_campminders_adults() -> None:
    """P3 over the new source: the second payer's adults' surnames, First Principal first. The camper household's
    chip stays its campers' surnames (owner)."""
    page = await _page_service(_family(), ledger=_AidAdults()).read(YEAR, JOHNSON)
    assert [h.short_name for h in page.households] == ["Johnson", "Garcia & Chen"]


@pytest.mark.parametrize(
    ("adults", "expected"),
    [
        ([("Liam", "Becker"), ("Olivia", "Becker")], "Liam & Olivia Becker"),
        ([("Liam", "Becker"), ("Olivia", "becker ")], "Liam & Olivia Becker"),
        ([("Pat", "Johnson"), ("Alex", "Garcia")], "Pat Johnson & Alex Garcia"),
        ([("Samuel", "Chen")], "Samuel Chen"),
        ([("Emma", "Chen"), ("Liam", "Chen"), ("Riley", "Chen")], "Emma, Liam & Riley Chen"),
        ([("Emma", "Chen"), ("Liam", "Sam"), ("Riley", "Chen")], "Emma Chen, Liam Sam & Riley Chen"),
        ([("", "Chen"), ("Liam", "")], "Chen & Liam"),
        ([], ""),
    ],
)
def test_a_label_is_the_adults_names_with_one_shared_surname_said_once(
    adults: list[tuple[str, str]], expected: str
) -> None:
    assert adults_label(adults) == expected


@pytest.mark.asyncio
async def test_a_household_reads_as_its_adults_names_alone() -> None:
    page = await _page_service(_family(), ledger=_AidAdults()).read(YEAR, JOHNSON)
    assert [(h.label, h.label_tiebreak) for h in page.households] == [
        ("Pat Johnson & Alex Garcia", ""),
        ("Samuel Garcia & Olivia Chen", ""),
    ]
    # The camper household's label is its adults, never its camper.
    assert "Emma" not in page.households[0].label


@pytest.mark.asyncio
async def test_with_no_campminder_adults_a_label_reads_the_adults_the_card_names_then_its_mailing_title() -> None:
    page = await _page_service(_family()).read(YEAR, JOHNSON)
    # Johnson: the card's adults (its camper's parent names); Garcia: none known, so its mailing title.
    assert [h.label for h in page.households] == ["Alex Garcia & Pat Johnson", "The Garcia Family"]
    linked = next(ln for ln in page.links if ln.household_cm_id == LINKED)
    assert linked.label == "Riley Sam & Sam Chen"


@pytest.mark.asyncio
async def test_a_link_reads_exactly_as_its_card() -> None:
    page = await _page_service(_family(), ledger=_AidAdults()).read(YEAR, JOHNSON)
    card = page.households[0]
    link = next(ln for ln in page.links if ln.household_cm_id == JOHNSON)
    assert (link.label, link.label_tiebreak, link.adults_by_role) == (
        card.label,
        card.label_tiebreak,
        card.adults_by_role,
    )


def test_a_tiebreak_is_added_only_where_two_households_would_read_the_same() -> None:
    labels = {
        1: ("Liam & Olivia Becker", "Riverside, CA"),
        2: ("liam & olivia becker", "Oak Valley, CA"),
        3: ("Emma Chen", "Riverside, CA"),
    }
    assert label_tiebreaks(labels) == {1: "Riverside, CA", 2: "Oak Valley, CA", 3: ""}


def test_a_tiebreak_falls_back_to_the_campminder_household_id_when_the_city_cannot_tell_them_apart() -> None:
    labels = {
        1000001: ("The Becker Family", "Riverside, CA"),
        1000002: ("The Becker Family", "riverside, ca"),
        1000003: ("The Becker Family", ""),
        1000004: ("The Becker Family", "Oak Valley, CA"),
    }
    assert label_tiebreaks(labels) == {
        1000001: "#1000001",
        1000002: "#1000002",
        1000003: "#1000003",
        1000004: "Oak Valley, CA",
    }


@pytest.mark.asyncio
async def test_two_households_on_a_page_that_read_the_same_carry_a_tiebreak_cards_and_links_alike() -> None:
    class _Twins(_AidAdults):
        adults_by_household: ClassVar[dict[int, list[dict[str, Any]]]] = {
            JOHNSON: [_adult(1000051, "Liam", "Becker", 1), _adult(1000052, "Olivia", "Becker", 2)],
            GARCIA: [_adult(1000061, "Liam", "Becker", 1), _adult(1000062, "Olivia", "Becker", 2)],
        }

        async def fetch_links(self, year: int) -> list[Any]:
            garcia = SimpleNamespace(
                id="lnk000000000004",
                year=YEAR,
                household_cm_id=GARCIA,
                family_key="fam-1",
                source="manual",
                excluded=False,
                note="",
                actor=ACTOR,
            )
            return [*await super().fetch_links(year), garcia]

    page = await _page_service(_family(), ledger=_Twins()).read(YEAR, JOHNSON)
    # Johnson's billing city is Riverside; Garcia's is blank, so the city cannot tell Garcia apart: its id does.
    assert [(h.label, h.label_tiebreak) for h in page.households] == [
        ("Liam & Olivia Becker", "Riverside, CA"),
        ("Liam & Olivia Becker", f"#{GARCIA}"),
    ]
    links = {ln.household_cm_id: (ln.label, ln.label_tiebreak) for ln in page.links}
    assert links[GARCIA] == ("Liam & Olivia Becker", f"#{GARCIA}")
    assert links[LINKED] == ("Riley Sam & Sam Chen", "")


@pytest.mark.asyncio
async def test_campminders_adults_move_no_number() -> None:
    page = await _page_service(_family(), ledger=_AidAdults()).read(YEAR, JOHNSON)
    plain = await _page_service(_family()).read(YEAR, JOHNSON)
    assert [h.money for h in page.households] == [h.money for h in plain.households]
    assert (page.totals, page.requests) == (plain.totals, plain.requests)


@pytest.mark.asyncio
async def test_staff_read_adult_1_and_adult_2_never_a_parent_role() -> None:
    page = await _page_service(_family(), ledger=_AidAdults()).read(YEAR, JOHNSON)
    labels = {a.role_label for h in page.households for a in h.adults_by_role}
    assert labels == {"Adult 1", "Adult 2"}


# --- the label as other reads take it (ruling D, owner 10-06) -------------------------------------------------------
# To place, the Ledger and the Grants Register name a family by the household card's label, from this module's own
# helper (household_labels), never a second implementation: each household is named as the page names one with no
# camper on it (a linked household, a duplicate waiting, a second payer), its tie-break scoped to the households asked
# for together.


class _Beckers(_AidAdults):
    """CampMinder names the same two adults for the Johnsons and the Garcias."""

    adults_by_household: ClassVar[dict[int, list[dict[str, Any]]]] = {
        JOHNSON: [_adult(1000051, "Liam", "Becker", 1), _adult(1000052, "Olivia", "Becker", 2)],
        GARCIA: [_adult(1000061, "Liam", "Becker", 1), _adult(1000062, "Olivia", "Becker", 2)],
    }


def _read(labels: dict[int, HouseholdLabel]) -> dict[int, tuple[str, str]]:
    return {h: (found.label, found.tiebreak) for h, found in labels.items()}


@pytest.mark.asyncio
async def test_household_labels_name_each_household_exactly_as_the_page_does() -> None:
    page = await _page_service(_family(), ledger=_AidAdults()).read(YEAR, JOHNSON)
    on_page = {h.household_cm_id: (h.label, h.label_tiebreak) for h in page.households} | {
        ln.household_cm_id: (ln.label, ln.label_tiebreak) for ln in page.links
    }
    assert set(on_page) == {JOHNSON, GARCIA, LINKED}  # not vacuous: a card each, and a household only a link names
    assert _read(await household_labels(_AidAdults(), YEAR, list(on_page))) == on_page


@pytest.mark.asyncio
async def test_household_labels_fall_back_to_the_members_adults_then_the_mailing_title() -> None:
    labels = await household_labels(_Ledger(), YEAR, [JOHNSON, GARCIA, LINKED])
    assert _read(labels) == {
        JOHNSON: ("The Johnson Family", ""),  # no adult CampMinder names, and no member read: its mailing title
        GARCIA: ("The Garcia Family", ""),
        LINKED: ("Riley Sam & Sam Chen", ""),  # its members' adults, as the page's link row reads it
    }


@pytest.mark.asyncio
async def test_household_labels_carry_the_adults_surnames_for_a_short_name() -> None:
    """Ruling 19 (1a, 2026-10-11): Today's feed names a Family Camp household by its adults' surnames, joined as the
    household chip's short name joins them (family_label): a shared surname once, else "A & B"; none named: ""."""
    labels = await household_labels(_Ledger(), YEAR, [JOHNSON, LINKED])
    assert {h: found.surnames for h, found in labels.items()} == {JOHNSON: "", LINKED: "Sam & Chen"}
    beckers = await household_labels(_Beckers(), YEAR, [JOHNSON])
    assert beckers[JOHNSON].surnames == "Becker"


@pytest.mark.asyncio
async def test_household_labels_read_members_only_where_campminder_names_no_adults() -> None:
    ledger = _AidAdults()
    await household_labels(ledger, YEAR, [JOHNSON, GARCIA, LINKED])
    assert (ledger.household_reads, ledger.adults_reads) == ([frozenset({JOHNSON, GARCIA, LINKED})], [True])
    assert ledger.member_reads == [frozenset({LINKED})]


@pytest.mark.asyncio
async def test_household_labels_break_ties_only_among_the_households_asked_for_together() -> None:
    becker = "Liam & Olivia Becker"
    assert _read(await household_labels(_Beckers(), YEAR, [JOHNSON])) == {JOHNSON: (becker, "")}
    # Johnson's billing city is Riverside; Garcia's is blank, so its CampMinder id tells it apart.
    assert _read(await household_labels(_Beckers(), YEAR, [JOHNSON, GARCIA, LINKED])) == {
        JOHNSON: (becker, "Riverside, CA"),
        GARCIA: (becker, f"#{GARCIA}"),
        LINKED: ("Riley Sam & Sam Chen", ""),
    }


@pytest.mark.asyncio
async def test_household_labels_name_nothing_for_no_household_and_read_nothing() -> None:
    ledger = _Ledger()
    assert await household_labels(ledger, YEAR, [0]) == {}
    assert await household_labels(ledger, YEAR, []) == {}
    assert (ledger.household_reads, ledger.member_reads) == ([], [])


# --- duplicates waiting on a request (owner 2026-10-05: keep either request of a pair, from either card) ---------


class _WithOther(_AidAdults):
    """The Johnsons' page, plus the OTHER household's row (outside the page's scope) with the adults CampMinder names."""

    adults_by_household: ClassVar[dict[int, list[dict[str, Any]]]] = {
        **_AidAdults.adults_by_household,
        OTHER: [_adult(1000071, "Samuel", "Chen", 1)],
    }

    async def fetch_households(self, year: int, cm_ids: Collection[int], *, adults: bool = False) -> list[Any]:
        rows = await super().fetch_households(year, cm_ids, adults=adults)
        if OTHER in cm_ids:
            other = SimpleNamespace(
                cm_id=OTHER,
                mailing_title="The Chen Family",
                greeting="",
                household_phone="",
                billing_city="Hillcrest",
                billing_state="CA",
                billing_postal_code="",
                aid_adults=self.adults_by_household[OTHER] if adults else None,
            )
            rows = [*rows, other]
        return rows


def _waiting_on(store: FakeDecisionsStore, request_id: str, holder: str, status: str = "duplicate_pending") -> None:
    store.requests[request_id] = replace(store.requests[request_id], status=status, duplicate_of=holder)


def _waiting(page: Any, request_id: str) -> list[tuple[str, int, str, str, str, str]]:
    (request,) = (r for r in page.requests if r.row.request_id == request_id)
    return [
        (d.request_id, d.household_cm_id, d.camper_name, d.session_name, d.label, d.label_tiebreak)
        for d in request.duplicates_waiting
    ]


@pytest.mark.asyncio
async def test_an_active_request_lists_a_duplicate_waiting_on_it_from_another_households_page() -> None:
    store = _family()
    _waiting_on(store, OLIVIA, EMMA)  # Olivia's request sits on the OTHER household's page, outside this one
    page = await _page_service(store, ledger=_WithOther()).read(YEAR, JOHNSON)
    assert _waiting(page, EMMA) == [(OLIVIA, OTHER, "Camper 1000031", "Session 2", "Samuel Chen", "")]
    assert _waiting(page, LIAM) == []
    assert OLIVIA not in {r.row.request_id for r in page.requests}  # named, never added to the page


@pytest.mark.asyncio
async def test_only_a_duplicate_pending_request_pointing_at_this_one_is_listed() -> None:
    store = _family()
    _waiting_on(store, OLIVIA, EMMA, status="duplicate")  # already decided: nothing to keep
    _waiting_on(store, LIAM, OLIVIA)  # waiting on another request
    page = await _page_service(store, ledger=_WithOther()).read(YEAR, JOHNSON)
    assert [_waiting(page, rid) for rid in (EMMA, LIAM)] == [[], []]
    # A duplicate waiting on a request off this page is none of its business: its household is not even read.
    store = _family()
    seed_request(store, "reqaaaa00000001", household=OTHER, person=1000032)
    _waiting_on(store, OLIVIA, "reqaaaa00000001")
    ledger = _WithOther()
    page = await _page_service(store, ledger=ledger).read(YEAR, JOHNSON)
    assert all(OTHER not in read for read in ledger.household_reads)


@pytest.mark.asyncio
async def test_every_duplicate_waiting_is_listed_by_household_then_request() -> None:
    store = _family()
    seed_request(store, "reqaaaa00000001", household=OTHER, person=1000032, session=1000102)
    _waiting_on(store, "reqaaaa00000001", EMMA)
    _waiting_on(store, OLIVIA, EMMA)
    _waiting_on(store, LIAM, EMMA)  # on this page: named as its card names it
    page = await _page_service(store, ledger=_WithOther()).read(YEAR, JOHNSON)
    assert _waiting(page, EMMA) == [
        (LIAM, GARCIA, "Camper 1000021", "Session 2", "Samuel Garcia & Olivia Chen", ""),
        ("reqaaaa00000001", OTHER, "Camper 1000032", "Session 2a", "Samuel Chen", ""),
        (OLIVIA, OTHER, "Camper 1000031", "Session 2", "Samuel Chen", ""),
    ]


@pytest.mark.asyncio
async def test_a_waiting_households_label_takes_a_tiebreak_when_it_reads_as_a_household_on_the_page() -> None:
    class _SameNames(_WithOther):
        adults_by_household: ClassVar[dict[int, list[dict[str, Any]]]] = {
            **_WithOther.adults_by_household,
            OTHER: [_adult(1000071, "Patricia", "Johnson", 1, preferred="Pat"), _adult(1000072, "Alex", "Garcia", 2)],
        }

    store = _family()
    _waiting_on(store, OLIVIA, EMMA)
    page = await _page_service(store, ledger=_SameNames()).read(YEAR, JOHNSON)
    assert _waiting(page, EMMA) == [
        (OLIVIA, OTHER, "Camper 1000031", "Session 2", "Pat Johnson & Alex Garcia", "Hillcrest, CA")
    ]
    assert (page.households[0].label, page.households[0].label_tiebreak) == (
        "Pat Johnson & Alex Garcia",
        "Riverside, CA",
    )


@pytest.mark.asyncio
async def test_a_duplicate_waiting_moves_no_number() -> None:
    store = _family()
    _waiting_on(store, OLIVIA, EMMA)
    page = await _page_service(store, ledger=_WithOther()).read(YEAR, JOHNSON)
    plain = await _page_service(_family(), ledger=_WithOther()).read(YEAR, JOHNSON)
    assert [h.money for h in page.households] == [h.money for h in plain.households]
    assert page.totals == plain.totals
    assert [r.model_copy(update={"duplicates_waiting": []}) for r in page.requests] == plain.requests


# -- PR 3: an added request's card says who added it, and which rounds are posted (Remove… pre-checks them) ----------


@pytest.mark.asyncio
async def test_an_added_request_card_carries_its_addition_and_a_form_request_none() -> None:
    from dataclasses import replace as _replace

    from api.services.financial_aid_intake_types import AdditionRecord
    from bunking.financial_aid.decisions.rounds import DecisionEvent

    store = _family()
    added = store.requests[EMMA] = _replace(store.requests[EMMA], program_option_key="added:1000101")
    store.events.append(
        DecisionEvent(id="ev0000000000099", request_id=EMMA, round=1, kind="post", created=T0, amount=Decimal(800))
    )
    addition = AdditionRecord(
        id="addemma00000001",
        year=YEAR,
        household_cm_id=added.household_cm_id,
        person_cm_id=added.person_cm_id,
        program_key=added.program_key,
        session_cm_id=1000101,
        ask=800.0,
        source="staff",
        reason="Called in before the form opened",
        actor="registrar@example.com",
        created="2027-01-22 18:00:00.000Z",
    )

    async def additions(year: int) -> list[AdditionRecord]:
        return [addition]

    service = HouseholdPageService(
        store=store,
        pricing=FakeRules(approved()),
        grants=_Grants(),
        casework=_Casework(store),
        ledger=_Ledger(),
        history=_History(),
        additions=additions,  # the router passes the repository's read
        clock=lambda: T0,
    )
    page = await service.read(YEAR, JOHNSON)
    cards = {card.row.request_id: card for card in page.requests}
    found = cards[EMMA].addition
    assert found is not None
    assert (found.addition_id, found.origin, found.added_by, found.added_reason, found.added_at) == (
        "addemma00000001",
        "added",
        "registrar@example.com",
        "Called in before the form opened",
        "2027-01-22 18:00:00.000Z",
    )
    assert (found.reviewed, found.posted_rounds) == (None, [1])
    assert cards[LIAM].addition is None


@pytest.mark.asyncio
async def test_a_rule_made_request_whose_familys_ask_changed_says_so_on_its_card() -> None:
    """OD-19 ruling 3: "Family's ask is now $X (changed <date>); this request was made at $Y". The card reads the
    season's dated asks through its own read; the request itself is never changed."""
    from dataclasses import replace as _replace

    from api.services.financial_aid_intake_types import AdditionRecord
    from api.services.financial_aid_registration_ask import AskHistoryRow, AttendeeDates

    store = _family()
    added = store.requests[EMMA] = _replace(store.requests[EMMA], program_option_key="registration_ask:1000101")
    person = added.person_cm_id
    addition = AdditionRecord(
        id="addemma00000003",
        year=YEAR,
        household_cm_id=added.household_cm_id,
        person_cm_id=person,
        program_key=added.program_key,
        session_cm_id=1000101,
        ask=290.0,
        source="registration_ask",
        reason="CampMinder registration ask $290, typed 2027-09-30 at this session's registration",
        actor="system:registration_ask",
    )

    async def additions(year: int) -> list[AdditionRecord]:
        return [addition]

    async def asks(year: int) -> tuple[list[AskHistoryRow], list[AttendeeDates]]:
        return (
            [
                AskHistoryRow(person, 290.0, "2027-09-30T21:00:00.000+00:00", "2027-10-01 04:00:00.000Z"),
                AskHistoryRow(person, 600.0, "2027-10-05T21:00:00.000+00:00", "2027-10-06 04:00:00.000Z"),
            ],
            [],
        )

    service = HouseholdPageService(
        store=store,
        pricing=FakeRules(approved()),
        grants=_Grants(),
        casework=_Casework(store),
        ledger=_Ledger(),
        history=_History(),
        additions=additions,
        registration_asks=asks,  # the router passes the repository's two reads
        clock=lambda: T0,
    )
    cards = {card.row.request_id: card for card in (await service.read(YEAR, JOHNSON)).requests}
    found = cards[EMMA].addition
    assert found is not None
    assert found.ask_changed is not None
    assert (found.ask_changed.amount, found.ask_changed.changed_on, found.ask_changed.made_at) == (
        600.0,
        "2027-10-05",
        290.0,
    )
    assert found.ask_changed.reviewed is False


@pytest.mark.asyncio
async def test_a_card_made_from_registration_says_the_amount_typed_the_day_and_that_the_form_names_another_session() -> (
    None
):
    """The card's one-line reason reads the same facts as the Requests row's (financial_aid_addition_view)."""
    from dataclasses import replace as _replace

    from api.services.financial_aid_intake_types import AdditionRecord

    store = _family()
    added = store.requests[EMMA] = _replace(store.requests[EMMA], program_option_key="registration_ask:1000101")
    form_id = "reqemmaform0001"
    store.requests[form_id] = _replace(added, id=form_id, program_option_key="session 3", session_cm_id=1000102)
    addition = AdditionRecord(
        id="addemma00000007",
        year=YEAR,
        household_cm_id=added.household_cm_id,
        person_cm_id=added.person_cm_id,
        program_key=added.program_key,
        session_cm_id=1000101,
        ask=290.0,
        source="registration_ask",
        reason="CampMinder registration ask $290, typed 2027-09-30 at this session's registration",
        actor="system:registration_ask",
    )

    async def additions(year: int) -> list[AdditionRecord]:
        return [addition]

    service = HouseholdPageService(
        store=store,
        pricing=FakeRules(approved()),
        grants=_Grants(),
        casework=_Casework(store),
        ledger=_Ledger(),
        history=_History(),
        additions=additions,
        clock=lambda: T0,
    )
    cards = {card.row.request_id: card for card in (await service.read(YEAR, JOHNSON)).requests}
    found, listed = cards[EMMA].addition, cards[EMMA].row.came_from
    assert found is not None
    assert listed is not None
    assert (found.asked, found.asked_on, found.form_elsewhere) == (290.0, "2027-09-30", True)
    assert (listed.asked, listed.asked_on, listed.form_elsewhere) == (290.0, "2027-09-30", True)


@pytest.mark.asyncio
async def test_a_done_seasons_card_carries_no_changed_ask_note() -> None:
    """CLOSED-SEASONS-DONE: a done season's cards are history, so a family's changed ask is no to-do there (Form
    intake's What to do says nothing on a closed season either), and the page skips the season-wide ask reads."""
    from dataclasses import replace as _replace

    from api.services.financial_aid_intake_types import AdditionRecord
    from api.services.financial_aid_registration_ask import AskHistoryRow, AttendeeDates

    store = _family()
    added = store.requests[EMMA] = _replace(store.requests[EMMA], program_option_key="registration_ask:1000101")
    person = added.person_cm_id
    addition = AdditionRecord(
        id="addemma00000004",
        year=YEAR,
        household_cm_id=added.household_cm_id,
        person_cm_id=person,
        program_key=added.program_key,
        session_cm_id=1000101,
        ask=290.0,
        source="registration_ask",
        reason="CampMinder registration ask $290, typed 2027-09-30 at this session's registration",
        actor="system:registration_ask",
    )
    reads: list[int] = []

    async def additions(year: int) -> list[AdditionRecord]:
        return [addition]

    async def asks(year: int) -> tuple[list[AskHistoryRow], list[AttendeeDates]]:
        reads.append(year)
        return (
            [
                AskHistoryRow(person, 290.0, "2027-09-30T21:00:00.000+00:00", "2027-10-01 04:00:00.000Z"),
                AskHistoryRow(person, 600.0, "2027-10-05T21:00:00.000+00:00", "2027-10-06 04:00:00.000Z"),
            ],
            [],
        )

    async def done(year: int) -> bool:
        return True

    service = HouseholdPageService(
        store=store,
        pricing=FakeRules(approved()),
        grants=_Grants(),
        casework=_Casework(store),
        ledger=_Ledger(),
        history=_History(),
        additions=additions,
        registration_asks=asks,
        clock=lambda: T0,
        season_done=done,
    )
    cards = {card.row.request_id: card for card in (await service.read(YEAR, JOHNSON)).requests}
    found = cards[EMMA].addition
    assert found is not None
    assert found.ask_changed is None
    assert reads == []


@pytest.mark.asyncio
async def test_a_page_with_no_rule_made_request_reads_no_registration_asks() -> None:
    """The season-wide ask and registration reads cost a page view; only a rule-made request in scope needs them."""

    async def asks(year: int) -> tuple[list[Any], list[Any]]:
        raise AssertionError("read the registration asks for a page with no rule-made request")

    service = HouseholdPageService(
        store=_family(),
        pricing=FakeRules(approved()),
        grants=_Grants(),
        casework=_Casework(_family()),
        ledger=_Ledger(),
        history=_History(),
        registration_asks=asks,
        clock=lambda: T0,
    )
    assert (await service.read(YEAR, JOHNSON)).requests


@pytest.mark.asyncio
async def test_an_added_request_cancelled_in_kindred_says_so_on_its_addition() -> None:
    """Scan row 3 (coordinator ruling): Remove… is refused on a request cancelled in Kindred, so the card's addition
    says so, and the page disables Remove… with the reason up front (as it does for a posted round)."""
    from dataclasses import replace as _replace

    from api.services.financial_aid_cancellations import CancelEvent
    from api.services.financial_aid_intake_types import AdditionRecord

    store = _family()
    added = store.requests[EMMA] = _replace(store.requests[EMMA], program_option_key="added:1000101")
    store.cancel_events.append(
        CancelEvent(id="can000000000021", request_id=EMMA, kind="cancel", created=T0, reason="medical", in_kindred=True)
    )
    addition = AdditionRecord(
        id="addemma00000002",
        year=YEAR,
        household_cm_id=added.household_cm_id,
        person_cm_id=added.person_cm_id,
        program_key=added.program_key,
        session_cm_id=1000101,
        ask=800.0,
        source="staff",
        reason="Called in before the form opened",
        actor="registrar@example.com",
    )

    async def additions(year: int) -> list[AdditionRecord]:
        return [addition]

    service = HouseholdPageService(
        store=store,
        pricing=FakeRules(approved()),
        grants=_Grants(),
        casework=_Casework(store),
        ledger=_Ledger(),
        history=_History(),
        additions=additions,
        clock=lambda: T0,
    )
    cards = {card.row.request_id: card for card in (await service.read(YEAR, JOHNSON)).requests}
    found = cards[EMMA].addition
    assert found is not None
    assert found.cancelled is True


class _AdultFormCasework(_Casework):
    """Emma's request is priced from her own adult aid form response (GF-2 = B), not the Johnsons' CampMinder form."""

    async def application_detail(self, year: int, household_cm_id: int) -> ApplicationDetailResponse:
        detail = await super().application_detail(year, household_cm_id)
        own = _ask("104000").model_copy(update={"field": "total_gross_income"})
        return detail.model_copy(
            update={
                "requests": [
                    r.model_copy(
                        update={
                            "form_source": "google_form",
                            "answers_source": "google_form",
                            "answers": [own],
                            "form_response_id": "resp-emma-1",
                            "form_submitted_at": "2026-11-05T17:00:00Z",
                        }
                    )
                    if r.id == EMMA
                    else r
                    for r in detail.requests
                ]
            }
        )


@pytest.mark.asyncio
async def test_a_request_priced_by_its_own_adult_aid_form_carries_that_answer_set() -> None:
    """PR 3 (GF-2 = B): the household page's Income shows one answer set per form, so a request priced by an adult aid
    form response carries that set, its source and when it was filed. Every other request carries none."""
    store = _family()
    service = HouseholdPageService(
        store=store,
        pricing=FakeRules(approved()),
        grants=_Grants(),
        casework=_AdultFormCasework(store),
        ledger=_Ledger(),
        history=_History(),
        clock=lambda: T0,
    )
    page = await service.read(YEAR, JOHNSON)
    by_id = {r.row.request_id: r for r in page.requests}
    emma = by_id[EMMA]
    assert (emma.answers_source, emma.form_submitted_at) == ("google_form", "2026-11-05T17:00:00Z")
    assert [(a.field, a.effective) for a in emma.own_answers or []] == [("total_gross_income", "104000")]
    liam = by_id[LIAM]
    assert (liam.answers_source, liam.own_answers, liam.form_submitted_at) == ("", None, "")


async def _changed_card(request_ask: float) -> Any:
    """OD-19 ruling 7: Emma's rule-made $290 request, the family's ask now $600, the request's own ask `request_ask`."""
    from dataclasses import replace as _replace

    from api.services.financial_aid_intake_types import AdditionRecord
    from api.services.financial_aid_registration_ask import AskHistoryRow, AttendeeDates

    store = _family()
    added = store.requests[EMMA] = _replace(
        store.requests[EMMA], program_option_key="registration_ask:1000101", ask=request_ask
    )
    person = added.person_cm_id
    addition = AdditionRecord(
        id="addemma00000005",
        year=YEAR,
        household_cm_id=added.household_cm_id,
        person_cm_id=person,
        program_key=added.program_key,
        session_cm_id=1000101,
        ask=290.0,
        source="registration_ask",
        reason="CampMinder registration ask $290, typed 2027-09-30 at this session's registration",
        actor="system:registration_ask",
    )

    async def additions(year: int) -> list[AdditionRecord]:
        return [addition]

    async def asks(year: int) -> tuple[list[AskHistoryRow], list[AttendeeDates]]:
        return (
            [
                AskHistoryRow(person, 290.0, "2027-09-30T21:00:00.000+00:00", "2027-10-01 04:00:00.000Z"),
                AskHistoryRow(person, 600.0, "2027-10-05T21:00:00.000+00:00", "2027-10-06 04:00:00.000Z"),
            ],
            [],
        )

    service = HouseholdPageService(
        store=store,
        pricing=FakeRules(approved()),
        grants=_Grants(),
        casework=_Casework(store),
        ledger=_Ledger(),
        history=_History(),
        additions=additions,
        registration_asks=asks,
        clock=lambda: T0,
    )
    cards = {card.row.request_id: card for card in (await service.read(YEAR, JOHNSON)).requests}
    return cards[EMMA].addition


@pytest.mark.asyncio
async def test_a_changed_ask_on_the_card_names_the_requests_current_amount() -> None:
    """OD-19 ruling 7: "This request is $X" reads the request's effective ask (a correction included), as the card's
    own Ask does."""
    found = await _changed_card(450.0)
    assert found is not None
    assert found.ask_changed is not None
    assert (found.ask_changed.amount, found.ask_changed.made_at, found.ask_changed.request_ask) == (600.0, 290.0, 450.0)


@pytest.mark.asyncio
async def test_a_card_already_at_the_familys_new_amount_carries_no_changed_ask() -> None:
    """Nothing left to decide once the request holds the family's new amount (to the cent)."""
    found = await _changed_card(600.0)
    assert found is not None
    assert found.ask_changed is None


@pytest.mark.asyncio
async def test_the_timeline_holds_no_raised_hold_row_but_keeps_a_manual_hold() -> None:
    """A raised hold's log row (keyed "<request id>:<code>") is a derived clock for Today, never staff's act, so the
    household timeline leaves it out (as Season > History does); a manual hold's row stays."""
    history = _History()
    history.rows.append(
        _log(
            "log000000000020",
            "aid_raised_holds",
            f"{EMMA}:over_cost",
            "raise",
            "system:holds",
            "2027-03-12 17:00:00.000Z",
        )
    )
    history.rows.append(
        _log("log000000000021", "aid_hold_events", f"{EMMA}:manual_hold", "place", ACTOR, "2027-03-12 18:00:00.000Z")
    )
    page = await _page_service(_family(), history=history).read(YEAR, JOHNSON)
    kept = [h.entity for h in page.history if h.entity in ("aid_raised_holds", "aid_hold_events")]
    assert kept == ["aid_hold_events"]


# --- a full-cost award type's extra is part of the award, never a grant beyond what was owed (CS-5) ---------------------


def _typed_row(**over: Any) -> GridRowOut:
    """A 6,800 session, the partner's 5,300 on the camper, a full-cost type with a 75 extra: Round 1 is 1,575."""
    typed = AwardTypeOut(key="full_cost_type", label="Full-cost type", kind="full_cost", extra_amount=75.0)
    base: dict[str, Any] = {
        "cost": 6800.0,
        "total_decided": 1575.0,
        "rounds": [_round(1, "needs_offer", decided=1575.0)],
        "award_type": typed,
    }
    return _row(EMMA, JOHNSON, **{**base, **over})


def test_a_typed_request_applies_the_whole_grant_and_the_extra_is_part_of_the_award() -> None:
    row = _typed_row()
    assert request_grants(row, {EMMA: Decimal(5300)}) == (Decimal(5300), Decimal(5300), Decimal(0))
    out = totals([row], {EMMA: Decimal(5300)})
    assert (out.grants, out.grants_applied, out.grants_beyond_owed, out.family_share) == (5300.0, 5300.0, 0.0, 0.0)
    assert (out.award_extra, out.award_extra_label) == (75.0, "Full-cost type")


def test_a_grant_above_the_cost_of_a_typed_request_is_still_beyond_what_was_owed() -> None:
    """The extra never hides a real surplus: a grant 300 above the cost still reads 300 beyond what was owed."""
    row = _typed_row(cost=5000.0, total_decided=75.0, rounds=[_round(1, "needs_offer", decided=75.0)])
    assert request_grants(row, {EMMA: Decimal(5300)}) == (Decimal(5300), Decimal(5000), Decimal(300))
    assert totals([row], {EMMA: Decimal(5300)}).award_extra == 75.0


def test_an_ordinary_requests_band_is_unchanged_and_has_no_award_extra() -> None:
    out = totals([_row(EMMA, JOHNSON)], {EMMA: Decimal(2000)})
    assert (out.grants_applied, out.grants_beyond_owed) == (500.0, 1500.0)
    assert (out.award_extra, out.award_extra_label) == (None, None)


@pytest.mark.asyncio
async def test_the_page_names_the_seasons_markable_award_types_from_the_rules() -> None:
    """The Award Type… picker offers the approved rules' Round 1 full-cost types, label and extra from data."""
    page = await _page_service(_family()).read(YEAR, JOHNSON)
    assert [(t.key, t.label, t.extra_amount) for t in page.award_types] == [
        ("full_cost_program", "Full-cost program", 50.0)
    ]


def test_a_typed_award_past_the_cost_counts_its_extra_once_as_aid_over_cost() -> None:
    """The hold released with no partner grant: Round 1 is the cost plus the extra, so the extra is the aid over cost.
    The band names it once (aid over cost), never also as the award's extra, so the band's equation still adds up."""
    row = _typed_row(total_decided=6875.0, rounds=[_round(1, "needs_offer", decided=6875.0)])
    out = totals([row], {})
    assert (out.aid_over_cost, out.award_extra, out.family_share) == (75.0, 0.0, 0.0)
    parts = (out.cost, out.decided, out.grants_applied, out.aid_over_cost, out.award_extra)
    cost, decided, applied, over, extra = (
        p if p is not None else pytest.fail("a band figure is missing") for p in parts
    )
    assert cost - decided - applied + over + extra == out.family_share


# --- a grant commitment's trail outlives the commitment ------------------------------------------------------------

COMMITMENT = "grt000000000001"


def _commitment_history() -> _History:
    history = _History()
    history.rows += [
        _log("log000000000020", "aid_grants", COMMITMENT, "create", ACTOR, "2027-02-01 17:00:00.000Z"),
        _log("log000000000021", "aid_grants", COMMITMENT, "withdraw", ACTOR, "2027-02-02 17:00:00.000Z"),
        _log("log000000000022", "aid_grants", "grt000000000009", "create", ACTOR, "2027-02-01 17:00:00.000Z"),
    ]
    return history


@pytest.mark.asyncio
async def test_a_withdrawn_commitment_keeps_its_history_lines() -> None:
    """The grants register drops a withdrawn commitment, so its id is on no grant row: the page reads the scope
    households' commitments whatever their status. Another household's stay off the page."""
    ledger = _Ledger()
    ledger.commitments = {JOHNSON: [COMMITMENT], OTHER: ["grt000000000009"]}
    page = await _page_service(_family(), ledger=ledger, history=_commitment_history()).read(YEAR, JOHNSON)
    assert [(h.entity_id, h.action) for h in page.history if h.entity == "aid_grants"] == [
        (COMMITMENT, "create"),
        (COMMITMENT, "withdraw"),
    ]


@pytest.mark.asyncio
async def test_a_commitment_campminder_posted_keeps_its_history_lines() -> None:
    """Once CampMinder posts it the grant row is the ledger line, naming the commitment only as the one it fulfils:
    here one recorded for a household off the page, on a request in scope."""
    grants = _Grants()
    row = _grant_out(OTHER, EMMA, 200.0, 9003).model_copy(update={"fulfils_commitment_id": COMMITMENT})
    grants.read_out = grants.read_out.model_copy(update={"grants": [*grants.read_out.grants, row]})
    page = await _page_service(_family(), grants, history=_commitment_history()).read(YEAR, JOHNSON)
    assert "create" in [h.action for h in page.history if h.entity_id == COMMITMENT]
