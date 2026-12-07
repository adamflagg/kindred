"""D170: CampMinder's camp aid on no request, by the 2026 loader's own family x session rule. Fictional throughout."""

from __future__ import annotations

import itertools
from collections.abc import Sequence
from dataclasses import dataclass, replace
from decimal import Decimal
from typing import Any

from api.services.financial_aid_campminder_money import (
    D170Reads,
    _line_group,
    aid_on_no_request,
    aid_on_no_request_lines,
    aid_on_request,
    campminder_money,
)
from api.services.financial_aid_intake_types import AdditionRecord, AttendeeRow, RequestKey, RequestRecord
from api.services.financial_aid_reconciliation import CampLine
from bunking.financial_aid.decisions.budget import NO_POOL, TOTAL, OffRequestAid

SUMMER, WEEKEND, UNCLAIMED = 1000101, 1000201, 1000999
POOLS = {SUMMER: "camp_pool", WEEKEND: "weekend_pool"}


@dataclass(frozen=True)
class Req:
    id: str
    household_cm_id: int
    person_cm_id: int
    session_cm_id: int
    status: str = "active"

    @property
    def key(self) -> RequestKey:
        return (self.household_cm_id, self.person_cm_id, "summer", self.id)


@dataclass(frozen=True)
class Link:
    household_cm_id: int
    family_key: str
    excluded: bool = False


def line(
    txn: int,
    household: int,
    amount: str,
    *,
    session: int = 0,
    person: int = 0,
    reversed_: bool = False,
    level: str = "",
) -> CampLine:
    return CampLine(
        transaction_cm_id=txn,
        household_cm_id=household,
        person_cm_id=person,
        amount=Decimal(amount),
        post_date=None,
        is_reversed=reversed_,
        reversal_date=None,
        attributed_person_cm_id=person,
        attributed_session_cm_id=session,
        attribution_level=level,
    )


def reads(
    requests: Sequence[Any],
    links: Sequence[Any] = (),
    *,
    additions: Sequence[AdditionRecord] = (),
    attendees: Sequence[AttendeeRow] = (),
) -> D170Reads:
    return D170Reads(requests, additions, links, family_camp=lambda s: s == WEEKEND, attendees=attendees)


def on_no_request(
    lines: list[CampLine], requests: list[Req], links: list[Link] | None = None
) -> dict[str, OffRequestAid]:
    return aid_on_no_request(lines, reads(requests, links or []), POOLS.get)


def test_a_family_with_no_request_counts_in_its_sessions_pool_and_the_total() -> None:
    out = on_no_request([line(1, 1000001, "2258", session=SUMMER)], [])
    assert out["camp_pool"] == OffRequestAid(Decimal(2258), 1)
    assert out[TOTAL] == OffRequestAid(Decimal(2258), 1)


def test_money_on_a_session_the_family_asked_for_is_on_a_request() -> None:
    out = on_no_request([line(1, 1000001, "900", session=SUMMER)], [Req("r1", 1000001, 1000011, SUMMER)])
    assert out == {}


def test_a_request_of_any_status_takes_its_session() -> None:
    """A cancelled request still holds the family x session: that money is a clawback's, not the no-request line's."""
    out = on_no_request(
        [line(1, 1000001, "900", session=SUMMER)], [Req("r1", 1000001, 1000011, SUMMER, status="cancelled")]
    )
    assert out == {}


def test_a_siblings_money_on_a_session_no_request_names_counts() -> None:
    """The wrong-sibling case: the household asked for summer, CampMinder paid a weekend the household asked nothing for."""
    out = on_no_request(
        [line(1, 1000001, "1067", session=WEEKEND, person=1000012)], [Req("r1", 1000001, 1000011, SUMMER)]
    )
    assert out == {"weekend_pool": OffRequestAid(Decimal(1067), 1), TOTAL: OffRequestAid(Decimal(1067), 1)}


def test_a_linked_households_request_takes_the_money() -> None:
    """C3: CampMinder posted the family's aid under its other household id (aid_household_links)."""
    out = on_no_request(
        [line(1, 1000002, "5822", session=SUMMER)],
        [Req("r1", 1000001, 1000011, SUMMER)],
        [Link(1000001, "fam-a"), Link(1000002, "fam-a")],
    )
    assert out == {}


def test_an_excluded_link_joins_nothing() -> None:
    out = on_no_request(
        [line(1, 1000002, "5822", session=SUMMER)],
        [Req("r1", 1000001, 1000011, SUMMER)],
        [Link(1000001, "fam-a"), Link(1000002, "fam-a", excluded=True)],
    )
    assert out[TOTAL] == OffRequestAid(Decimal(5822), 1)


def test_a_request_with_no_session_takes_its_campers_money() -> None:
    """The loader gives a request intake couldn't match to a session the sheet's session; with no sheet, the camper's
    money is taken to be on it, as the loader posted it."""
    out = on_no_request(
        [line(1, 1000001, "7178", session=SUMMER, person=1000011)],
        [Req("r1", 1000001, 1000011, 0, status="unmatched_session")],
    )
    assert out == {}


def test_a_request_with_no_session_takes_household_money() -> None:
    out = on_no_request(
        [line(1, 1000001, "1160", session=SUMMER)], [Req("r1", 1000001, 1000011, 0, status="unmatched_session")]
    )
    assert out == {}


def test_a_request_with_no_session_leaves_a_siblings_money() -> None:
    out = on_no_request(
        [line(1, 1000001, "500", session=SUMMER, person=1000012)],
        [Req("r1", 1000001, 1000011, 0, status="unmatched_session")],
    )
    assert out[TOTAL] == OffRequestAid(Decimal(500), 1)


def test_reversed_money_is_not_counted() -> None:
    assert on_no_request([line(1, 1000001, "2258", session=SUMMER, reversed_=True)], []) == {}


def test_money_with_no_session_on_a_family_with_no_request_counts_in_the_total_only() -> None:
    out = on_no_request([line(1, 1000001, "350")], [])
    assert out == {TOTAL: OffRequestAid(Decimal(350), 1)}


def test_money_no_one_request_can_take_on_a_family_that_asked_is_not_counted() -> None:
    """The loader's "not placeable on one request": the family's requests carry the sheet's decision for it."""
    out = on_no_request(
        [line(1, 1000001, "323")], [Req("r1", 1000001, 1000011, SUMMER), Req("r2", 1000001, 1000012, WEEKEND)]
    )
    assert out == {}


def test_a_session_no_program_claims_sits_in_no_pool() -> None:
    out = on_no_request([line(1, 1000001, "108", session=UNCLAIMED)], [])
    assert out == {NO_POOL: OffRequestAid(Decimal(108), 1), TOTAL: OffRequestAid(Decimal(108), 1)}


def test_families_are_households_counted_once_per_scope() -> None:
    out = on_no_request(
        [
            line(1, 1000001, "100", session=SUMMER),
            line(2, 1000001, "50", session=WEEKEND),
            line(3, 1000003, "25", session=SUMMER),
        ],
        [],
    )
    assert out["camp_pool"] == OffRequestAid(Decimal(125), 2)
    assert out["weekend_pool"] == OffRequestAid(Decimal(50), 1)
    assert out[TOTAL] == OffRequestAid(Decimal(175), 2)


def test_the_loader_reads_the_same_split() -> None:
    """One computation: the 2026 loader's three-way split is this module's."""
    from scripts.financial_aid import load_2026_decisions as loader

    assert vars(loader)["campminder_money"] is campminder_money


# CS-2 loader guard: a session-less line Go placed only on a camper (level "person": one camper, several enrollments)
# waits for a pin instead of falling onto that camper's one request.
HH, CAMPER, LINKED_HH, TWR = 1000001, 1000011, 1000006, 1000301


def test_a_go_person_level_line_is_not_narrowed_to_the_campers_one_request() -> None:
    credit = line(1, HH, "250", person=CAMPER, level="person")
    requests = [Req("r1", HH, CAMPER, SUMMER)]
    assert _line_group(credit, requests) == (None, "unplaced")
    money = campminder_money([credit], reads(requests))
    assert (money.placed, money.unplaced) == ({}, {HH: Decimal(250)})


def test_a_go_person_level_line_does_not_reach_a_linked_households_request() -> None:
    credit = line(1, HH, "250", person=CAMPER, level="person")
    requests = [Req("r1", LINKED_HH, CAMPER, SUMMER)]
    assert _line_group(credit, requests, [LINKED_HH]) == (None, "unplaced")


def test_a_pinned_person_level_line_takes_its_pinned_session() -> None:
    pinned = line(1, HH, "250", person=CAMPER, session=TWR, level="override")
    requests = [Req("r1", HH, CAMPER, SUMMER), Req("r2", HH, CAMPER, TWR)]
    assert _line_group(pinned, requests) == ((HH, TWR), "")


def test_a_pinned_line_on_a_session_with_no_request_is_no_request() -> None:
    pinned = line(1, HH, "250", person=CAMPER, session=TWR, level="override")
    assert _line_group(pinned, [Req("r1", HH, CAMPER, SUMMER)]) == ((HH, TWR), "no_request")


def test_a_staff_person_only_placement_still_takes_the_persons_one_request() -> None:
    staff = line(1, HH, "250", person=CAMPER, level="override")
    assert _line_group(staff, [Req("r1", HH, CAMPER, SUMMER)]) == ((HH, SUMMER), "")


def test_a_household_line_with_one_requested_session_is_still_that_sessions() -> None:
    household = line(1, HH, "250", level="none")
    assert _line_group(household, [Req("r1", HH, CAMPER, SUMMER)]) == ((HH, SUMMER), "")


def test_a_person_level_line_left_unplaced_on_a_family_that_asked_is_not_on_no_request() -> None:
    """D170 is unchanged: money no request can take on a family that asked is the sheet's to carry, not no-request."""
    credit = line(1, HH, "250", person=CAMPER, level="person")
    assert on_no_request([credit], [Req("r1", HH, CAMPER, SUMMER)]) == {}


def test_a_pinned_twr_line_with_no_twr_request_counts_on_no_request_in_its_pool() -> None:
    pools = {**POOLS, TWR: "twr_pool"}
    pinned = line(1, HH, "250", person=CAMPER, session=TWR, level="override")
    out = aid_on_no_request([pinned], reads([Req("r1", HH, CAMPER, SUMMER)]), pools.get)
    assert out["twr_pool"] == OffRequestAid(Decimal(250), 1)
    assert out[TOTAL] == OffRequestAid(Decimal(250), 1)


# -- PR 3 (Q4-A): the same D170 money, one entry per live line, so Season's drill-in and Form intake agree -----------


def test_the_lines_on_no_request_name_their_family_x_session_and_sum_to_the_line() -> None:
    lines = [
        line(1, 1000001, "2258", session=SUMMER, person=1000011),
        line(2, 1000001, "100", session=SUMMER, person=1000012),  # a sibling's money joins the family x session
        line(3, 1000002, "350", session=WEEKEND),
        line(4, 1000003, "75"),  # no session can be told, on a family with no request: TOTAL only
        line(5, 1000004, "900", session=SUMMER),  # on the family's own request: not on the line
        line(6, 1000005, "40", session=SUMMER, reversed_=True),
    ]
    requests = [Req("r1", 1000004, 1000041, SUMMER)]
    found = aid_on_no_request_lines(lines, reads(requests))
    assert [(a.line.transaction_cm_id, a.group) for a in found] == [
        (1, (1000001, SUMMER)),
        (2, (1000001, SUMMER)),
        (3, (1000002, WEEKEND)),
        (4, None),
    ]
    total = on_no_request(lines, requests)[TOTAL]
    assert total == OffRequestAid(sum((a.line.amount for a in found), Decimal(0)), 3)  # three households


# -- Follow-up A to PR 3: an added request staff removed (Remove…) no longer holds CampMinder's money -----------------
# Owner's standing rule: aid CampMinder posted always shows. After Add a Request… → Undo Posted → Remove…, the request's
# addition is retired and its request withdrawn; the money is on no request again, so it comes back to D170.


def _record(household: int, person: int, session: int, *, status: str, option_key: str) -> RequestRecord:
    return RequestRecord(
        id=f"req{household}{person}{session}",
        year=2027,
        application_id="app000000000001",
        household_cm_id=household,
        person_cm_id=person,
        session_cm_id=session,
        program_key="summer",
        program_option_text="",
        program_option_key=option_key,
        session_resolution="staff",
        ask=2258.0,
        headcount_non_infant=0,
        headcount_infant=0,
        headcount_source="",
        status=status,
        duplicate_of="",
    )


def _addition(household: int, person: int, session: int, *, retired: bool) -> AdditionRecord:
    return AdditionRecord(
        id=f"add{household}{person}{session}",
        year=2027,
        household_cm_id=household,
        person_cm_id=person,
        program_key="summer",
        session_cm_id=session,
        ask=2258.0,
        source="staff",
        reason="Assessed by phone",
        actor="registrar@example.com",
        retired_at="2027-03-01 18:00:00.000Z" if retired else "",
    )


def test_a_removed_added_request_holds_no_campminder_money() -> None:
    from api.services.financial_aid_campminder_money import holding_requests

    addition = _addition(1000001, 1000011, SUMMER, retired=True)
    removed = _record(1000001, 1000011, SUMMER, status="withdrawn", option_key=addition.option_key)
    money = [line(1, 1000001, "2258", session=SUMMER, person=1000011)]
    assert aid_on_no_request_lines(money, reads([removed])) == []  # D170 reads every status: the request holds it
    assert holding_requests([removed], [addition]) == []
    # The D170 functions apply that filter themselves, from the raw requests and the additions.
    found = aid_on_no_request_lines(money, reads([removed], additions=[addition]))
    assert [a.line.transaction_cm_id for a in found] == [1]
    assert campminder_money(money, reads([removed], additions=[addition])).no_request == {
        (1000001, SUMMER): Decimal(2258)
    }


def test_only_a_removed_addition_lets_go_of_the_money() -> None:
    from api.services.financial_aid_campminder_money import holding_requests

    live = _addition(1000001, 1000011, SUMMER, retired=False)
    added = _record(1000001, 1000011, SUMMER, status="active", option_key=live.option_key)
    # A form-made request the form no longer produces, and a form-made request cancelled: both keep holding it, as
    # D170 has always read them (a cancellation's money is a clawback's, not the no-request line's).
    edited = _record(1000002, 1000021, SUMMER, status="withdrawn", option_key="session 2")
    cancelled = _record(1000003, 1000031, SUMMER, status="active", option_key="session 2")
    # A removed addition that was added again: the live addition's request holds the money once more.
    again = _addition(1000004, 1000041, SUMMER, retired=False)
    retired_before = _addition(1000004, 1000041, SUMMER, retired=True)
    revived = _record(1000004, 1000041, SUMMER, status="active", option_key=again.option_key)
    # A removed addition whose request is somehow still live (not yet withdrawn) still holds it: only a withdrawn one
    # lets go.
    unwithdrawn_addition = _addition(1000005, 1000051, SUMMER, retired=True)
    unwithdrawn = _record(1000005, 1000051, SUMMER, status="active", option_key=unwithdrawn_addition.option_key)
    requests = [added, edited, cancelled, revived, unwithdrawn]
    assert holding_requests(requests, [live, retired_before, again, unwithdrawn_addition]) == requests


# -- #49 (owner ruling: PER CAMPER): a request holds only its own camper's money (d170_person) -----------------------
HOME, KID_A, KID_B = 1000001, 1000011, 1000012


def _kids_enrolled(*kids: int, session: int = SUMMER) -> list[AttendeeRow]:
    return [AttendeeRow(kid, HOME, session, 2) for kid in kids]


def test_a_request_holds_only_its_own_campers_credited_money() -> None:
    lines = [line(1, HOME, "1000", session=SUMMER, person=KID_A), line(2, HOME, "500", session=SUMMER, person=KID_B)]
    d170 = reads([Req("r1", HOME, KID_A, SUMMER)], attendees=_kids_enrolled(KID_A, KID_B))
    found = aid_on_no_request_lines(lines, d170)
    assert [(a.line.transaction_cm_id, a.group) for a in found] == [(2, (HOME, SUMMER))]
    assert aid_on_no_request(lines, d170, POOLS.get)[TOTAL] == OffRequestAid(Decimal(500), 1)
    assert aid_on_request(lines, d170) == {(HOME, KID_A, SUMMER): Decimal(1000)}


def test_money_credited_to_no_camper_with_two_enrolled_is_held_by_either_siblings_request() -> None:
    money = [line(1, HOME, "700", session=SUMMER)]
    for kid in (KID_A, KID_B):
        d170 = reads([Req("r1", HOME, kid, SUMMER)], attendees=_kids_enrolled(KID_A, KID_B))
        assert aid_on_no_request_lines(money, d170) == []
        assert aid_on_request(money, d170) == {(HOME, 0, SUMMER): Decimal(700)}  # the household's, no one camper's


def test_money_credited_to_no_camper_with_one_enrolled_is_held_only_by_that_campers_request() -> None:
    money = [line(1, HOME, "700", session=SUMMER)]
    sibling = reads([Req("r1", HOME, KID_B, SUMMER)], attendees=_kids_enrolled(KID_A))
    assert [a.group for a in aid_on_no_request_lines(money, sibling)] == [(HOME, SUMMER)]
    own = reads([Req("r1", HOME, KID_A, SUMMER)], attendees=_kids_enrolled(KID_A))
    assert aid_on_no_request_lines(money, own) == []
    assert aid_on_request(money, own) == {(HOME, KID_A, SUMMER): Decimal(700)}


def test_a_family_camp_household_request_holds_every_line_on_its_weekend() -> None:
    money = [line(1, HOME, "300", session=WEEKEND, person=KID_A), line(2, HOME, "158", session=WEEKEND)]
    d170 = reads([Req("r1", HOME, 0, WEEKEND)], attendees=_kids_enrolled(KID_A, KID_B, session=WEEKEND))
    assert aid_on_no_request_lines(money, d170) == []
    assert aid_on_request(money, d170) == {(HOME, 0, WEEKEND): Decimal(458)}


def test_a_siblings_unmatched_request_still_takes_a_credited_campers_money_only_if_it_is_theirs() -> None:
    """The loader's sheet-session rule, per camper: an unmatched request may be the camper's own at that session."""
    money = [line(1, HOME, "500", session=SUMMER, person=KID_B)]
    others = [Req("r1", HOME, KID_A, SUMMER)]
    assert aid_on_no_request_lines(money, reads([*others, Req("r2", HOME, KID_B, 0, "unmatched_session")])) == []
    found = aid_on_no_request_lines(money, reads([*others, Req("r2", HOME, KID_A, 0, "unmatched_session")]))
    assert [a.line.transaction_cm_id for a in found] == [1]


# -- Money conservation, every shape at once (scan of #3255) -----------------------------------------------------------
# Every live line D170 can place on a family x session is on D170 or held by a request: never both, never neither. A
# line no session can be told for is on D170 only on a family that asked nothing (else the sheet's decision stands for
# it). Over two siblings, a linked household, credited and uncredited money, Family Camp, unmatched requests, and every
# request removed (Remove…), withdrawn by the form, re-added after a removal, or absent.
LINKED = 1000002
_FAMILY = [Link(HOME, "fam1"), Link(LINKED, "fam1")]
_SLOTS = (
    (HOME, KID_A, SUMMER),
    (HOME, KID_B, SUMMER),
    (LINKED, KID_A, SUMMER),  # the camper's own request, filed under the family's other household
    (HOME, 0, WEEKEND),  # Family Camp: the household's request
    (HOME, KID_A, 0),  # intake matched to no session
    (HOME, KID_B, 0),
)
ZERO_D = Decimal(0)
_STATES = ("absent", "active", "removed", "form_withdrawn", "readded")
_CONSERVED_LINES = [
    line(1, HOME, "1000", session=SUMMER, person=KID_A),
    line(2, HOME, "500", session=SUMMER, person=KID_B),
    line(3, HOME, "700", session=SUMMER),  # credited to no camper
    line(4, LINKED, "300", session=SUMMER, person=KID_A),  # posted under the linked household
    line(5, HOME, "200", session=WEEKEND, person=KID_A),
    line(6, HOME, "150", session=WEEKEND),
    line(7, HOME, "90", person=KID_A),  # no session: the camper's one request tells it
    line(8, HOME, "60"),  # no session, no camper
    line(9, HOME, "40", session=SUMMER, person=KID_A, reversed_=True),
]


def _season(states: tuple[str, ...]) -> tuple[list[RequestRecord], list[AdditionRecord]]:
    requests: list[RequestRecord] = []
    additions: list[AdditionRecord] = []
    for (household, person, session), state in zip(_SLOTS, states, strict=True):
        if state == "absent":
            continue
        added = _addition(household, person, session, retired=state in ("removed", "readded"))
        if state == "readded":
            additions.append(replace(added, id=f"{added.id}again", retired_at=""))
        if state in ("removed", "readded"):
            additions.append(added)
        status = (
            "withdrawn" if state in ("removed", "form_withdrawn") else "unmatched_session" if not session else "active"
        )
        requests.append(_record(household, person, session, status=status, option_key=added.option_key))
    return requests, additions


def _outcome(d170: D170Reads) -> tuple[frozenset[int], dict[tuple[int, int, int], Decimal]]:
    return frozenset(a.line.transaction_cm_id for a in aid_on_no_request_lines(_CONSERVED_LINES, d170)), aid_on_request(
        _CONSERVED_LINES, d170
    )


def test_every_d170_dollar_is_on_d170_or_held_by_a_request_never_both_never_neither() -> None:
    from api.services.financial_aid_campminder_money import holding_requests

    live = [ln for ln in _CONSERVED_LINES if ln.live()]
    total = sum((ln.amount for ln in live), Decimal(0))
    for enrolled in ((KID_A,), (KID_A, KID_B)):
        seen: dict[tuple[str, ...], tuple[frozenset[int], dict[tuple[int, int, int], Decimal]]] = {}
        for states in itertools.product(_STATES, repeat=len(_SLOTS)):
            requests, additions = _season(states)
            d170 = reads(requests, _FAMILY, additions=additions, attendees=_kids_enrolled(*enrolled))
            on_d170, held = seen[states] = _outcome(d170)
            holding = holding_requests(requests, additions)
            asked = {r.household_cm_id for r in holding}
            dropped = ZERO_D
            for ln in live:
                group, _ = _line_group(ln, holding, [HOME, LINKED])
                if group is None and ln.transaction_cm_id not in on_d170:
                    assert asked, (states, ln.transaction_cm_id)  # on a decision already: the family did ask
                    dropped += ln.amount
            on_d170_amount = sum((ln.amount for ln in live if ln.transaction_cm_id in on_d170), Decimal(0))
            # Never both and never neither: the three parts add back to CampMinder's live total exactly.
            assert on_d170_amount + sum(held.values(), Decimal(0)) + dropped == total, (enrolled, states)
            for household, whose, session in held:
                # A camper's money is held only by that camper's own request (or an unmatched one that may be theirs).
                assert household in (HOME, LINKED)
                if whose:
                    assert any(r.person_cm_id in (whose, 0) and r.session_cm_id in (session, 0) for r in holding), (
                        states,
                        whose,
                        session,
                    )
        for states, outcome in seen.items():
            # A removed added request holds exactly what no request at all would.
            assert outcome == seen[tuple("absent" if s == "removed" else s for s in states)], states
            # #49: a sibling's requests never move a camper's own money on or off D170: what is credited to them, and
            # with them the household's one camper enrolled, what is credited to no one (d170_person).
            kids_own = {1, 4} if len(enrolled) > 1 else {1, 3, 4}
            no_b = tuple("absent" if slot[1] == KID_B else s for slot, s in zip(_SLOTS, states, strict=True))
            assert outcome[0] & kids_own == seen[no_b][0] & kids_own, (enrolled, states)


def test_a_siblings_unmatched_request_does_not_take_the_one_enrolled_campers_uncredited_money() -> None:
    """#49 in the no-request branch too: money credited to no camper is the sole enrolled camper's (d170_person), so
    only their own unmatched request may be holding it, never a sibling's."""
    money = [line(1, HOME, "700", session=SUMMER)]
    siblings = reads([Req("r2", HOME, KID_B, 0, "unmatched_session")], attendees=_kids_enrolled(KID_A))
    assert [a.group for a in aid_on_no_request_lines(money, siblings)] == [(HOME, SUMMER)]
    assert aid_on_request(money, siblings) == {}
    own = reads([Req("r2", HOME, KID_A, 0, "unmatched_session")], attendees=_kids_enrolled(KID_A))
    assert aid_on_no_request_lines(money, own) == []
    assert aid_on_request(money, own) == {(HOME, KID_A, SUMMER): Decimal(700)}  # held: on the unmatched request


# -- CSTATE-AEI-G5: the 2026 loader places every line exactly where D170 does ----------------------------------------
# campminder_money is the loader's read of the same split: what a request holds, keyed by whose it is (d170_person), and
# what is on no request, by family x session. Over every request shape the conservation test walks, they agree.


def test_the_loader_places_every_line_where_d170_does() -> None:
    from api.services.financial_aid_campminder_money import holding_requests

    for enrolled in ((KID_A,), (KID_A, KID_B)):
        for states in itertools.product(("absent", "active", "removed"), repeat=len(_SLOTS)):
            requests, additions = _season(states)
            d170 = reads(requests, _FAMILY, additions=additions, attendees=_kids_enrolled(*enrolled))
            money = campminder_money(_CONSERVED_LINES, d170)
            held = {(h, whose, s): amount for (h, s, whose), amount in money.placed.items()}
            assert held == aid_on_request(_CONSERVED_LINES, d170), (enrolled, states)
            on_d170: dict[tuple[int, int], Decimal] = {}
            for found in aid_on_no_request_lines(_CONSERVED_LINES, d170):
                if found.group is not None:
                    on_d170[found.group] = on_d170.get(found.group, ZERO_D) + found.line.amount
            assert money.no_request == on_d170, (enrolled, states)
            # Every live line with no family x session is the loader's "not placeable on one request".
            holding = holding_requests(requests, additions)
            unplaced = sum(
                (
                    ln.amount
                    for ln in _CONSERVED_LINES
                    if ln.live() and _line_group(ln, holding, [HOME, LINKED])[0] is None
                ),
                ZERO_D,
            )
            assert sum(money.unplaced.values(), ZERO_D) == unplaced, (enrolled, states)


def test_a_siblings_credited_money_is_on_no_request_for_the_loader_as_for_d170() -> None:
    lines = [line(1, HOME, "1000", session=SUMMER, person=KID_A), line(2, HOME, "500", session=SUMMER, person=KID_B)]
    money = campminder_money(lines, reads([Req("r1", HOME, KID_A, SUMMER)], attendees=_kids_enrolled(KID_A, KID_B)))
    assert money.placed == {(HOME, SUMMER, KID_A): Decimal(1000)}
    assert money.no_request == {(HOME, SUMMER): Decimal(500)}


# -- G19-10: every line a household link placed, for the loader's dry run to list ---------------------------------------


def test_a_line_a_link_placed_is_named_with_the_household_it_went_to_and_the_link() -> None:
    lines = [line(1, LINKED, "300", session=SUMMER, person=KID_A), line(2, HOME, "1000", session=SUMMER, person=KID_A)]
    money = campminder_money(lines, reads([Req("r1", HOME, KID_A, SUMMER)], _FAMILY, attendees=_kids_enrolled(KID_A)))
    assert [(v.line.transaction_cm_id, v.group, v.whose, v.held, v.family_keys) for v in money.via_link] == [
        (1, (HOME, SUMMER), KID_A, True, ("fam1",))
    ]


def test_a_link_placed_line_no_request_holds_is_still_listed() -> None:
    """A sibling's money posted under the linked household lands on the family x session but no request of the
    camper's: it is on no request, and the dry run still lists it, since the link is what put it on this family."""
    lines = [line(1, LINKED, "300", session=SUMMER, person=KID_B)]
    money = campminder_money(lines, reads([Req("r1", HOME, KID_A, SUMMER)], _FAMILY, attendees=_kids_enrolled(KID_A)))
    assert [(v.group, v.held) for v in money.via_link] == [((HOME, SUMMER), False)]
    assert money.no_request == {(HOME, SUMMER): Decimal(300)}
