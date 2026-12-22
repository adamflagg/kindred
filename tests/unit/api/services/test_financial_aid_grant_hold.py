"""CS-30: a family's Round 1 offer waits while a grant it had before that offer sits on no one (owner rulings
2026-12-08 option A, amended 2026-12-17: D3, the lead's settlement of "marked as for the family", the reporting-group
narrowing). Pure functions, fictional data only."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, datetime
from decimal import Decimal

import pytest

from api.services.financial_aid_grant_hold import (
    GRANT_HOLD_FIRST_SEASON,
    GRANT_NOT_ATTACHED,
    Offer,
    PendingLine,
    family_of,
    grant_holds,
    pending_lines,
)
from api.services.financial_aid_grants_register import RegisterRow
from api.services.financial_aid_reconciliation import CampLine
from bunking.financial_aid.decisions.holds import UNRELEASABLE, releasable

HOUSEHOLD, LINKED, OTHER_FAMILY = 1000001, 1000002, 1000003
EMMA, LIAM = 1000011, 1000021
FEB = datetime(2027, 2, 10, 17, 0, tzinfo=UTC)  # the grant is on file
MAR = datetime(2027, 3, 9, 17, 0, tzinfo=UTC)  # the family's first Round 1 post
APR = datetime(2027, 4, 1, 17, 0, tzinfo=UTC)  # after it
YEAR = 2027


def _row(**over: object) -> RegisterRow:
    """An outside grant line on the household, on no one yet (it needs a camper)."""
    base = RegisterRow(
        kind="ledger",
        transaction_cm_id=9001,
        commitment_id="",
        household_cm_id=HOUSEHOLD,
        person_cm_id=0,
        camper_basis="none",
        session_cm_id=0,
        program_family="",
        grantor_key="community_fund_a",
        source_key="regional grant",
        side="outside",
        amount=Decimal(500),
        recorded_on="2027-02-10",
        recorded_at=FEB,
        is_reversed=False,
        reversal_date="",
        cancelled=False,
        counts=False,
        fulfils_commitment_id="",
        requests=(),
    )
    return replace(base, **over)  # type: ignore[arg-type]


def _match(**over: object) -> CampLine:
    """The camp's match line on the household that no request takes."""
    base = CampLine(
        transaction_cm_id=7001,
        household_cm_id=HOUSEHOLD,
        person_cm_id=0,
        amount=Decimal(250),
        post_date=FEB,
        is_reversed=False,
        reversal_date=None,
        camp_fund_key="camp_match",
    )
    return replace(base, **over)  # type: ignore[arg-type]


def _offer(request_id: str = "reqemma00000001", **over: object) -> Offer:
    base = Offer(
        request_id=request_id,
        household_cm_id=HOUSEHOLD,
        bucket="summer",
        program_family="summer",
        live=True,
        offsets_grants=True,
        round1=Decimal(1500),
        posted=False,
        posted_at=None,
    )
    return replace(base, **over)  # type: ignore[arg-type]


def _holds(
    offers: list[Offer],
    rows: list[RegisterRow] | None = None,
    matches: list[CampLine] | None = None,
    *,
    families: tuple[tuple[int, ...], ...] = (),
    groups: dict[str, tuple[str, ...]] | None = None,
    year: int = YEAR,
) -> dict[str, str]:
    lines = pending_lines(rows if rows is not None else [_row()], {HOUSEHOLD: tuple(matches or ())}, groups or {})
    out = grant_holds(year, offers, lines, families)
    for issue in out.values():
        assert (issue.code, issue.severity, issue.step) == (GRANT_NOT_ATTACHED, "hold", "grants")
    return {rid: issue.message for rid, issue in out.items()}


# --- the hold code ------------------------------------------------------------------------------


def test_the_hold_clears_only_by_attaching_the_grant_never_by_a_release() -> None:
    assert UNRELEASABLE[GRANT_NOT_ATTACHED] == (
        "place the grant on a camper, an adult, or the family (a Family Camp enrollment), and it clears"
    )
    assert GRANT_NOT_ATTACHED == "grant_not_attached"
    assert GRANT_HOLD_FIRST_SEASON == 2027


# --- which lines hold ---------------------------------------------------------------------------


def test_an_outside_grant_on_no_one_before_the_offer_holds_round_1() -> None:
    (message,) = _holds([_offer()]).values()
    assert message == (
        "An outside grant the family had before this Round 1 offer is not placed on a camper, an adult or the family"
    )


def test_a_grant_placed_on_a_camper_clears_the_hold() -> None:
    assert _holds([_offer()], [_row(person_cm_id=EMMA, camper_basis="placed")]) == {}


def test_a_grant_tied_to_the_sole_camper_by_rule_clears_the_hold() -> None:
    assert _holds([_offer()], [_row(person_cm_id=EMMA, camper_basis="sole_camper")]) == {}


def test_a_grant_placed_on_an_adult_clears_the_hold() -> None:
    assert _holds([_offer()], [_row(person_cm_id=2000011, camper_basis="placed", program_family="adult_weekend")]) == {}


def test_a_grant_sitting_on_the_family_through_a_family_camp_enrolment_clears_the_hold() -> None:
    assert _holds([_offer()], [_row(camper_basis="household", program_family="family_camp")]) == {}


def test_a_reversed_line_holds_nothing() -> None:
    assert _holds([_offer()], [_row(is_reversed=True)]) == {}


def test_a_pays_last_line_holds_nothing() -> None:
    assert _holds([_offer()], [_row(pays_after_camp_aid=True)]) == {}


def test_a_line_nobody_has_decided_who_pays_holds_nothing() -> None:
    assert _holds([_offer()], [_row(side="undecided")]) == {}


def test_a_camp_side_register_row_holds_nothing() -> None:
    assert _holds([_offer()], [_row(side="camp")]) == {}


def test_a_commitment_holds_nothing() -> None:
    """A commitment is a promise, not a line on file: it names its camper when it is made."""
    assert _holds([_offer()], [_row(kind="commitment", camper_basis="commitment")]) == {}


def test_a_line_on_another_family_holds_nothing() -> None:
    assert _holds([_offer()], [_row(household_cm_id=OTHER_FAMILY)]) == {}


def test_a_line_on_a_linked_household_holds_the_family() -> None:
    families = ((HOUSEHOLD, LINKED),)
    assert set(_holds([_offer()], [_row(household_cm_id=LINKED)], families=families)) == {"reqemma00000001"}


def test_the_family_is_the_households_linked_set_or_the_household_alone() -> None:
    families = ((HOUSEHOLD, LINKED),)
    assert family_of(LINKED, families) == frozenset({HOUSEHOLD, LINKED})
    assert family_of(OTHER_FAMILY, families) == frozenset({OTHER_FAMILY})


# --- when ---------------------------------------------------------------------------------------


def test_a_line_recorded_after_the_familys_first_round_1_post_in_the_bucket_holds_nothing() -> None:
    """D5: a late grant never holds an offer; the tie and the lower-the-award to-do take it."""
    posted = _offer("reqliam00000001", posted=True, posted_at=MAR)
    assert _holds([_offer(), posted], [_row(recorded_at=APR)]) == {}


def test_a_line_recorded_before_the_familys_first_post_holds_the_unposted_request() -> None:
    posted = _offer("reqliam00000001", posted=True, posted_at=MAR)
    assert set(_holds([_offer(), posted], [_row(recorded_at=FEB)])) == {"reqemma00000001"}


def test_a_post_in_another_bucket_does_not_date_the_line() -> None:
    other = _offer("reqliam00000001", bucket="bmitzvah", program_family="bmitzvah", posted=True, posted_at=MAR)
    assert set(_holds([_offer(), other], [_row(recorded_at=APR)])) == {"reqemma00000001"}


def test_a_posted_round_1_is_never_held() -> None:
    assert _holds([_offer(posted=True, posted_at=MAR)]) == {}


def test_a_line_with_no_date_holds_only_before_any_post() -> None:
    assert set(_holds([_offer()], [_row(recorded_at=None)])) == {"reqemma00000001"}
    posted = _offer("reqliam00000001", posted=True, posted_at=MAR)
    assert _holds([_offer(), posted], [_row(recorded_at=None)]) == {}


# --- which requests -----------------------------------------------------------------------------


def test_a_2026_request_is_never_held() -> None:
    assert _holds([_offer()], year=2026) == {}


def test_a_request_whose_round_1_is_zero_without_the_hold_is_not_held() -> None:
    """A $0 family: nothing to lower (the 12-07 deep dive's P7)."""
    assert _holds([_offer(round1=Decimal(0))]) == {}


def test_a_request_whose_round_1_did_not_compute_is_still_held() -> None:
    assert set(_holds([_offer(round1=None)])) == {"reqemma00000001"}


def test_a_closed_or_cancelled_request_is_not_held() -> None:
    assert _holds([_offer(live=False)]) == {}


def test_a_program_the_rules_do_not_offset_grants_for_is_not_held() -> None:
    assert _holds([_offer(offsets_grants=False)]) == {}


def test_a_family_camp_or_adult_request_is_not_held() -> None:
    family_camp = _offer("reqfam000000001", bucket="family_camp", program_family="family_camp")
    adult = _offer("reqadl000000001", bucket="adult_weekend", program_family="adult_weekend")
    assert _holds([family_camp, adult]) == {}


def test_with_no_reporting_group_every_camper_request_in_the_family_is_held() -> None:
    summer = _offer("reqemma00000001")
    bmitzvah = _offer("reqliam00000001", bucket="bmitzvah", program_family="bmitzvah")
    assert set(_holds([summer, bmitzvah])) == {"reqemma00000001", "reqliam00000001"}


def test_a_reporting_group_holds_only_the_requests_in_its_camper_programs() -> None:
    summer = _offer("reqemma00000001")
    quest = _offer("reqemma00000002", program_family="quest")
    bmitzvah = _offer("reqliam00000001", bucket="bmitzvah", program_family="bmitzvah")
    held = _holds([summer, quest, bmitzvah], groups={"community_fund_a": ("bmitzvah",)})
    assert set(held) == {"reqliam00000001"}


def test_a_request_whose_program_is_unknown_is_held_by_a_grouped_line() -> None:
    """Over-holding is the safe direction: a request on no known session may be in the group."""
    unknown = _offer(program_family="")
    assert set(_holds([unknown], groups={"community_fund_a": ("quest",)})) == {"reqemma00000001"}


# --- the camp's match -----------------------------------------------------------------------------


def test_an_unplaced_match_line_holds_the_family() -> None:
    (message,) = _holds([_offer()], [], [_match()]).values()
    assert message == "A camp match line the family had before this Round 1 offer is not placed on a request"


def test_a_reversed_match_line_holds_nothing() -> None:
    assert _holds([_offer()], [], [_match(is_reversed=True)]) == {}


def test_an_unplaced_camp_line_that_is_not_a_match_holds_nothing() -> None:
    """Only the match: other unplaced camp aid is the camp's own money, which To place handles."""
    assert _holds([_offer()], [], [_match(camp_fund_key="")]) == {}


def test_a_match_line_posted_after_the_first_post_holds_nothing() -> None:
    posted = _offer("reqliam00000001", posted=True, posted_at=MAR)
    assert _holds([_offer(), posted], [], [_match(post_date=APR)]) == {}


def test_an_outside_line_names_the_hold_when_both_kinds_wait() -> None:
    (message,) = _holds([_offer()], [_row()], [_match()]).values()
    assert message.startswith("An outside grant")


@pytest.mark.parametrize("family", ["family_camp", "adult_weekend", "family_school"])
def test_an_unplaced_line_for_a_non_camper_program_holds_no_camper_request(family: str) -> None:
    """CS-30 B3 (owner 2026-12-17): buckets never cross. A line whose own program is Family Camp or an adult program,
    with no fund group, must not hold the family's summer request."""
    assert _holds([_offer()], [_row(line_program_family=family)]) == {}


@pytest.mark.parametrize("family", ["", "other", "summer"])
def test_an_unplaced_line_whose_program_is_a_camper_one_or_unknown_still_holds(family: str) -> None:
    assert len(_holds([_offer()], [_row(line_program_family=family)])) == 1


def test_the_pending_lines_read_the_reporting_group_by_the_lines_fund() -> None:
    (line,) = pending_lines([_row()], {}, {"community_fund_a": ("summer", "quest")})
    assert line == PendingLine(
        match=False, household_cm_id=HOUSEHOLD, recorded_at=FEB, group=frozenset({"summer", "quest"})
    )


def test_a_release_cannot_lift_it() -> None:
    issue = next(iter(grant_holds(YEAR, [_offer()], pending_lines([_row()], {}, {}), ()).values()))
    assert not releasable(issue)
