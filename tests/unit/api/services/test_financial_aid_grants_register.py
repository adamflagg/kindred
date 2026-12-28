"""The grants register core (sub-project 6-core): pure functions, fictional data only."""

from __future__ import annotations

from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

import pytest

from api.services.financial_aid_grants_register import (
    Commitment,
    Enrollment,
    ExpectedGrant,
    FormAnswer,
    GrantLine,
    Placement,
    RegisterInputs,
    RequestRef,
    RequestShare,
    attached,
    build_register,
    expected_display_names,
    expected_grants,
    grant_inputs_by_request,
    needs_attention,
    outside_grants_by_request,
    program_family_for_session_type,
    split_equally,
)
from bunking.financial_aid.payer import Fund, FundTerms, LineMeaning, PayerIndex

GRANT = "regional grant - north"
OTHER = "city grant"  # a description nobody has decided yet: its payer is undecided
CITY = "city fund award"  # a description paid by another fund
NOT_AID_LINE = "registration refund"  # a description decided as never aid
LAST_DOLLAR = "last dollar award"  # a description paid by a fund that pays after the camp's award
LAST_DOLLAR_FUND = "last_dollar_fund"
EMMA, LIAM = 1001, 1002  # siblings in household 100
S1, S2, S3 = 1000101, 1000102, 1000103  # summer sessions
HOUSEHOLD = 100
YEAR = 2031
PAYERS = {GRANT: "regional_fund", OTHER: "", CITY: "city_fund", NOT_AID_LINE: "not_aid", LAST_DOLLAR: LAST_DOLLAR_FUND}


def _terms(
    key: str,
    *,
    side: Any = "outside",
    families: frozenset[str] = frozenset(),
    incentive: bool = False,
    pays_last: bool = False,
    question: str = "",
) -> FundTerms:
    return FundTerms(key, 2017, side, False, families, incentive, pays_last, question, "")


# The season's fund terms the commitments read (each fund's row for the season).
FUND_TERMS = {
    "regional_fund": _terms("regional_fund"),
    "city_fund": _terms("city_fund"),
    LAST_DOLLAR_FUND: _terms(LAST_DOLLAR_FUND, pays_last=True),
}


def _meaning(
    source_key: str, payers: dict[str, str] | None = None, terms: dict[str, FundTerms] | None = None
) -> LineMeaning:
    """What the who-pays rule says `source_key` means this season, from the test's payers and fund terms."""
    terms = FUND_TERMS if terms is None else terms
    index = PayerIndex(
        PAYERS if payers is None else payers,
        {key: Fund(key, key.replace("_", " ").title(), False, "") for key in terms},
        {(t.fund_key, t.year): t for t in terms.values()},
    )
    return index.meaning(source_key, YEAR)


def _line(txn: int = 9001, amount: str = "500", **kw: Any) -> GrantLine:
    base: dict[str, Any] = {
        "transaction_cm_id": txn,
        "household_cm_id": HOUSEHOLD,
        "person_cm_id": 0,
        "amount": Decimal(amount),
        "source_key": GRANT,
        "post_date": "2031-02-10 17:00:00.000Z",
        "is_reversed": False,
        "reversal_date": "",
        "attribution_method": "household_single_camper",
        "attributed_person_cm_id": EMMA,
        "attributed_session_cm_id": S1,
        "program_family": "summer",
    }
    base.update(kw)
    if "meaning" not in kw:
        base["meaning"] = _meaning(base["source_key"])
    return GrantLine(**base)


def _commitment(cid: str = "com000000000001", amount: str = "500", **kw: Any) -> Commitment:
    base: dict[str, Any] = {
        "id": cid,
        "grantor_key": "regional_fund",
        "household_cm_id": HOUSEHOLD,
        "person_cm_id": EMMA,
        "session_cm_id": 0,
        "program_family": "",
        "amount": Decimal(amount),
        "committed_on": date(2031, 1, 20),
        "created": datetime(2031, 1, 21, 18, 0, tzinfo=UTC),
        "status": "open",
    }
    base.update(kw)
    return Commitment(**base)


ENROLLED = (
    Enrollment(EMMA, S1, "summer", 2),
    Enrollment(EMMA, S2, "summer", 2),
    Enrollment(LIAM, S1, "summer", 2),
)
REQUESTS = (
    RequestRef("req-emma-1", HOUSEHOLD, EMMA, S1, "active"),
    RequestRef("req-emma-2", HOUSEHOLD, EMMA, S2, "active"),
    RequestRef("req-liam-1", HOUSEHOLD, LIAM, S1, "active"),
)


def _inputs(**kw: Any) -> RegisterInputs:
    base: dict[str, Any] = {
        "lines": (),
        "placements": {},
        "commitments": (),
        "fund_terms": FUND_TERMS,
        "enrollments": ENROLLED,
        "requests": REQUESTS,
        "year": 2031,
    }
    base.update(kw)
    return RegisterInputs(**base)


def _one(rows: list[Any], **match: Any) -> Any:
    found = [r for r in rows if all(getattr(r, k) == v for k, v in match.items())]
    assert len(found) == 1, (match, rows)
    return found[0]


# --- campers --------------------------------------------------------------------------


def test_an_inferred_camper_is_a_suggestion_and_counts_toward_nothing() -> None:
    """Review Focus 2 / Decision 3: Go's household_single_camper is an inference, not a camper."""
    rows = build_register(_inputs(lines=(_line(),)))
    row = _one(rows, transaction_cm_id=9001)
    assert (row.person_cm_id, row.camper_basis, row.counts, row.requests) == (0, "none", False, ())
    assert grant_inputs_by_request(rows) == {}


def test_a_line_posted_to_an_enrolled_person_names_its_camper() -> None:
    line = _line(person_cm_id=EMMA, attribution_method="posted_person_single_enrollment")
    row = _one(build_register(_inputs(lines=(line,))), transaction_cm_id=9001)
    assert (row.person_cm_id, row.camper_basis, row.session_cm_id, row.counts) == (EMMA, "ledger", S1, True)


def test_a_line_posted_to_a_parent_is_still_household_level() -> None:
    parent = 1090  # no enrollment this season
    row = _one(build_register(_inputs(lines=(_line(person_cm_id=parent),))), transaction_cm_id=9001)
    assert (row.person_cm_id, row.camper_basis) == (0, "none")


def test_a_placement_confirms_the_camper_and_outranks_the_ledger() -> None:
    line = _line(person_cm_id=EMMA)
    rows = build_register(_inputs(lines=(line,), placements={9001: Placement(9001, LIAM, S1, "summer")}))
    row = _one(rows, transaction_cm_id=9001)
    assert (row.person_cm_id, row.camper_basis, row.session_cm_id) == (LIAM, "placed", S1)
    assert row.requests == (RequestShare("req-liam-1", Decimal(500)),)


def test_a_reversed_line_stays_one_row_and_counts_toward_nothing() -> None:
    line = _line(person_cm_id=EMMA, is_reversed=True, reversal_date="2031-03-01 17:00:00.000Z")
    row = _one(build_register(_inputs(lines=(line,))), transaction_cm_id=9001)
    assert (row.is_reversed, row.counts, row.requests) == (True, False, ())


def test_the_grantor_is_the_fund_that_pays_the_description() -> None:
    rows = build_register(_inputs(lines=(_line(), _line(9002, source_key=CITY))))
    assert _one(rows, transaction_cm_id=9001).grantor_key == "regional_fund"
    assert _one(rows, transaction_cm_id=9002).grantor_key == "city_fund"


# --- who pays (who-pays spec §5, §8) ------------------------------------------------------------


def test_a_row_carries_its_lines_side_and_incentive_label() -> None:
    labelled = {**FUND_TERMS, "regional_fund": _terms("regional_fund", incentive=True)}
    line = _line(person_cm_id=EMMA, meaning=_meaning(GRANT, terms=labelled))
    (row,) = build_register(_inputs(lines=(line,)))
    assert (row.side, row.incentive, row.grantor_key) == ("outside", True, "regional_fund")


def test_an_outside_incentive_grant_now_offsets() -> None:
    """Spec §8: the old "incentive" funder type is gone. An outside fund carrying the incentive label (a
    Development label, not a funder type) lowers the award like every outside grant that does not pay last."""
    labelled = {**FUND_TERMS, "regional_fund": _terms("regional_fund", incentive=True)}
    line = _line(person_cm_id=EMMA, attributed_session_cm_id=S1, meaning=_meaning(GRANT, terms=labelled))
    rows = build_register(_inputs(lines=(line,)))
    (grant,) = grant_inputs_by_request(rows)["req-emma-1"]
    assert grant.amount == Decimal(500)
    assert outside_grants_by_request(rows) == {"req-emma-1": Decimal(500)}


def test_pays_last_still_never_offsets() -> None:
    """D143 is unchanged: a fund that pays last is outside money below the line, never an award offset."""
    line = _line(person_cm_id=EMMA, attributed_session_cm_id=S1, source_key=LAST_DOLLAR)
    rows = build_register(_inputs(lines=(line,)))
    assert (rows[0].side, rows[0].pays_after_camp_aid) == ("outside", True)
    assert grant_inputs_by_request(rows) == {}
    assert outside_grants_by_request(rows) == {"req-emma-1": Decimal(500)}


def test_undecided_line_reaches_nothing() -> None:
    """A line nobody has decided counts nowhere (spec §5): no register row, no offset, no outside money. It waits
    in Needs attention as a description to decide."""
    inputs = _inputs(lines=(_line(person_cm_id=EMMA, attributed_session_cm_id=S1, source_key=OTHER),))
    rows = build_register(inputs)
    assert rows == []
    assert grant_inputs_by_request(rows) == {}
    assert outside_grants_by_request(rows) == {}
    (unmapped,) = needs_attention(rows, inputs, candidates={}, today=TODAY).unmapped
    assert (unmapped.source_key, unmapped.lines, unmapped.amount) == (OTHER, 1, Decimal(500))


def test_not_aid_line_reaches_nothing() -> None:
    """A line decided as never aid is in nothing at all, not even Needs attention."""
    inputs = _inputs(lines=(_line(person_cm_id=EMMA, attributed_session_cm_id=S1, source_key=NOT_AID_LINE),))
    rows = build_register(inputs)
    assert rows == []
    attention = needs_attention(rows, inputs, candidates={HOUSEHOLD: (EMMA, LIAM)}, today=TODAY)
    assert (attention.unmapped, attention.needs_camper) == ((), ())


def test_a_camp_side_line_is_not_a_grant() -> None:
    """The camp's own aid is not outside money: a line it pays is never a register row."""
    camp = {**FUND_TERMS, "own_aid": FundTerms("own_aid", 2017, "camp", True, frozenset(), False, False, "", "")}
    line = _line(person_cm_id=EMMA, meaning=_meaning("camp aid", {"camp aid": "own_aid"}, camp))
    assert build_register(_inputs(lines=(line,))) == []


def test_a_commitment_whose_fund_is_not_outside_this_season_counts_nowhere() -> None:
    """A commitment is an outside grant not yet posted (D55). One whose fund reads as the camp's own aid this season,
    or has no terms by the season (undecided, as the rule reads a line it pays), stays listed but counts nowhere."""
    camp = {**FUND_TERMS, "regional_fund": _terms("regional_fund", side="camp")}
    for terms in (camp, {}):
        rows = build_register(_inputs(commitments=(_commitment(session_cm_id=S1),), fund_terms=terms))
        row = _one(rows, kind="commitment")
        assert (row.side, row.counts, row.requests) == ("camp" if terms else "undecided", False, ())
        assert grant_inputs_by_request(rows) == outside_grants_by_request(rows) == {}


def test_a_commitment_reads_its_funds_season_terms() -> None:
    """A commitment names a fund: its side, label and pays-last are that fund's terms this season."""
    terms = {**FUND_TERMS, "regional_fund": _terms("regional_fund", incentive=True, pays_last=True)}
    rows = build_register(_inputs(commitments=(_commitment(session_cm_id=S1),), fund_terms=terms))
    row = _one(rows, kind="commitment")
    assert (row.side, row.incentive, row.pays_after_camp_aid, row.counts) == ("outside", True, True, True)
    assert grant_inputs_by_request(rows) == {}


# --- commitments ----------------------------------------------------------------------


def test_an_open_commitment_counts_until_its_line_arrives() -> None:
    rows = build_register(_inputs(commitments=(_commitment(session_cm_id=S1),)))
    row = _one(rows, kind="commitment")
    assert (row.person_cm_id, row.camper_basis, row.counts, row.recorded_on) == (EMMA, "commitment", True, "2031-01-20")
    assert row.requests == (RequestShare("req-emma-1", Decimal(500)),)


def test_a_line_naming_the_camper_fulfils_the_commitment_and_only_the_line_counts() -> None:
    """Review Focus 1: never both. CampMinder's amount wins (Decision 4)."""
    line = _line(amount="450", person_cm_id=EMMA)
    rows = build_register(_inputs(lines=(line,), commitments=(_commitment(),)))
    assert [r.kind for r in rows] == ["ledger"]
    row = rows[0]
    assert (row.counts, row.amount, row.fulfils_commitment_id) == (True, Decimal(450), "com000000000001")


def test_a_fulfilled_commitment_keeps_its_earlier_recorded_at() -> None:
    """Decision 5: a grant known (hand-entered) before the offer isn't made late by its posting."""
    line = _line(person_cm_id=EMMA, post_date="2031-03-15 17:00:00.000Z")
    row = build_register(_inputs(lines=(line,), commitments=(_commitment(),)))[0]
    assert row.recorded_at == datetime(2031, 1, 21, 18, 0, tzinfo=UTC)


def test_a_household_level_line_does_not_fulfil_a_commitment_until_placed() -> None:
    rows = build_register(_inputs(lines=(_line(),), commitments=(_commitment(),)))
    assert _one(rows, kind="commitment").counts is True
    assert _one(rows, kind="ledger").counts is False
    placed = build_register(
        _inputs(lines=(_line(),), commitments=(_commitment(),), placements={9001: Placement(9001, EMMA, 0, "")})
    )
    assert [r.kind for r in placed] == ["ledger"]
    assert placed[0].fulfils_commitment_id == "com000000000001"


def test_a_line_from_another_grantor_does_not_fulfil_a_commitment() -> None:
    line = _line(person_cm_id=EMMA, source_key=CITY)
    rows = build_register(_inputs(lines=(line,), commitments=(_commitment(),)))
    assert {r.kind for r in rows} == {"ledger", "commitment"}


def test_an_undecided_line_never_fulfils_and_the_commitment_waits_as_a_possible_match() -> None:
    """Owner ruling 2026-09-29 (item B): pairing a line whose description nobody has decided with a
    commitment is an inference (D16), so it is never decided silently. The commitment counts; the undecided
    line counts nowhere (who-pays spec §5) and shows twice: in Unmapped, and in Waiting as evidence."""
    line = _line(person_cm_id=EMMA, source_key=OTHER)
    inputs = _inputs(lines=(line,), commitments=(_commitment(),))
    rows = build_register(inputs)
    assert {r.kind: r.counts for r in rows} == {"commitment": True}
    attention = needs_attention(rows, inputs, candidates={}, today=TODAY)
    (waiting,) = attention.waiting
    assert (waiting.reason, waiting.transaction_cm_id) == ("possible_match", 9001)
    assert [u.source_key for u in attention.unmapped] == [OTHER]


def test_only_the_same_grantor_line_fulfils() -> None:
    lines = (_line(9001, person_cm_id=EMMA, source_key=CITY), _line(9002, person_cm_id=EMMA))
    rows = build_register(_inputs(lines=lines, commitments=(_commitment(),)))
    assert {r.transaction_cm_id: r.fulfils_commitment_id for r in rows} == {9001: "", 9002: "com000000000001"}


def test_an_undecided_line_does_not_swallow_another_funds_commitment() -> None:
    """A camper's $1,000 line whose description nobody has decided must not "fulfil" a $500 commitment from a
    fund, which would silently drop the $500. The undecided line counts nowhere until someone decides it."""
    undecided = {GRANT: "", OTHER: "", CITY: ""}
    line = _line(amount="1000", person_cm_id=EMMA, source_key=CITY, meaning=_meaning(CITY, undecided))
    commitment = _commitment(grantor_key="city_fund")
    rows = build_register(_inputs(lines=(line,), commitments=(commitment,)))
    total = sum((g.amount for gs in grant_inputs_by_request(rows).values() for g in gs), Decimal(0))
    assert total == Decimal(500)


def test_an_undecided_line_never_fulfils_an_outside_commitment() -> None:
    """FIX: only an outside-funded line is a fulfilment candidate. An undecided line posted to the same camper
    must not swallow the outside commitment -- that would stop the commitment counting and drop the grant from
    grant_inputs_by_request entirely."""
    undecided = _line(9002, "400", person_cm_id=EMMA, source_key=OTHER)
    rows = build_register(_inputs(lines=(undecided,), commitments=(_commitment(session_cm_id=S1),)))
    assert {r.kind for r in rows} == {"commitment"}
    commitment_row = _one(rows, kind="commitment")
    assert commitment_row.counts is True
    assert commitment_row.requests == (RequestShare("req-emma-1", Decimal(500)),)
    inputs = grant_inputs_by_request(rows)
    (grant,) = inputs["req-emma-1"]
    assert (grant.amount, grant.state) == (Decimal(500), "committed")


def test_a_reversed_line_never_closes_a_commitment() -> None:
    """Controller ruling (fix round 2, item 3 -- supersedes the earlier "a reversed line can still
    close it" rule): CampMinder corrects a posting by reversing it and reposting a fresh line, so a
    reversed line is never a fulfilment candidate -- only a live line is. The reversed line still
    counts toward nothing itself, and the commitment it would have closed stays open and keeps
    counting."""
    line = _line(person_cm_id=EMMA, is_reversed=True, reversal_date="2031-04-01 17:00:00.000Z")
    rows = build_register(_inputs(lines=(line,), commitments=(_commitment(),)))
    assert {r.kind for r in rows} == {"ledger", "commitment"}
    ledger_row = _one(rows, kind="ledger")
    assert (ledger_row.counts, ledger_row.fulfils_commitment_id) == (False, "")
    assert _one(rows, kind="commitment").counts is True


def test_a_commitment_whose_line_was_reversed_waits_as_posted_then_reversed() -> None:
    """Owner ruling 2026-09-29 (item A): Ruling 2 stands, and the revived commitment says why it is
    back -- a grant posted, then pulled, is not "still not in CampMinder" -- so staff know to
    withdraw it."""
    line = _line(person_cm_id=EMMA, is_reversed=True, reversal_date="2031-02-20 17:00:00.000Z")
    (waiting,) = _attention(lines=(line,), commitments=(_commitment(),)).waiting
    assert (waiting.reason, waiting.transaction_cm_id) == ("posted_then_reversed", 9001)


def test_a_commitment_with_no_created_time_waits_as_not_posted() -> None:
    """A reversal can only be placed after a commitment whose own time is known."""
    line = _line(person_cm_id=EMMA, is_reversed=True, reversal_date="2031-02-20 17:00:00.000Z")
    (waiting,) = _attention(lines=(line,), commitments=(_commitment(created=None),)).waiting
    assert (waiting.reason, waiting.transaction_cm_id) == ("not_posted", 0)


def test_a_reversal_before_the_commitment_was_entered_does_not_swallow_it() -> None:
    """A reversal that predates the commitment is unrelated to it: the commitment is for a new grant
    not yet posted. It keeps counting and waits as not posted."""
    line = _line(person_cm_id=EMMA, is_reversed=True, reversal_date="2031-02-12 17:00:00.000Z")
    commitment = _commitment(
        session_cm_id=S1, committed_on=date(2031, 3, 1), created=datetime(2031, 3, 2, 12, 0, tzinfo=UTC)
    )
    rows = build_register(_inputs(lines=(line,), commitments=(commitment,)))
    assert {r.kind for r in rows} == {"ledger", "commitment"}
    assert _one(rows, kind="ledger").fulfils_commitment_id == ""
    commitment_row = _one(rows, kind="commitment")
    assert commitment_row.counts is True
    assert commitment_row.requests == (RequestShare("req-emma-1", Decimal(500)),)
    inputs = grant_inputs_by_request(rows)
    (grant,) = inputs["req-emma-1"]
    assert (grant.amount, grant.state, grant.recorded_at) == (Decimal(500), "committed", commitment.created)
    (waiting,) = _attention(lines=(line,), commitments=(commitment,)).waiting
    assert waiting.reason == "not_posted"


def test_a_same_grantor_line_on_a_sibling_is_a_possible_match() -> None:
    """A commitment on Liam and a same-grantor line named on Emma: both count (it may be two
    grants), and Waiting names the sibling's line so staff can tell."""
    line = _line(person_cm_id=EMMA)
    (waiting,) = _attention(lines=(line,), commitments=(_commitment(person_cm_id=LIAM),)).waiting
    assert (waiting.reason, waiting.transaction_cm_id) == ("possible_match", 9001)


def test_a_line_posted_before_the_commitment_was_committed_never_fulfils_it() -> None:
    """Owner ruling 2026-09-29 (item D6): a commitment is for a grant not yet posted (D55), so a line
    posted before its committed_on is a different grant. Emma's earlier $500 line must not absorb a
    second $300 grant from the same grantor; both count, and Waiting names the earlier line."""
    line = _line(amount="500", person_cm_id=EMMA, post_date="2031-02-10 17:00:00.000Z")
    commitment = _commitment(amount="300", committed_on=date(2031, 3, 1))
    rows = build_register(_inputs(lines=(line,), commitments=(commitment,)))
    assert _one(rows, kind="ledger").fulfils_commitment_id == ""
    total = sum((g.amount for gs in grant_inputs_by_request(rows).values() for g in gs), Decimal(0))
    assert total == Decimal(800)
    (waiting,) = _attention(lines=(line,), commitments=(commitment,)).waiting
    assert (waiting.reason, waiting.transaction_cm_id) == ("possible_match", 9001)


def test_a_later_line_never_takes_a_commitment_from_an_earlier_one() -> None:
    """Owner ruling 2026-09-29 (item D1): the earliest post ranks before an equal amount, so a line
    arriving later can't re-pair the commitment and flip which grant was known before the offer."""
    commitment = _commitment(amount="500")
    early = _line(9001, "450", person_cm_id=EMMA, post_date="2031-03-15 17:00:00.000Z")
    late = _line(9002, "500", person_cm_id=EMMA, post_date="2031-03-20 17:00:00.000Z")
    rows = build_register(_inputs(lines=(early, late), commitments=(commitment,)))
    assert {r.transaction_cm_id: r.fulfils_commitment_id for r in rows} == {9001: "com000000000001", 9002: ""}
    assert _one(rows, transaction_cm_id=9001).recorded_at == commitment.created
    assert _one(rows, transaction_cm_id=9002).recorded_at == datetime(2031, 3, 20, 17, 0, tzinfo=UTC)


def test_a_line_in_another_session_never_fulfils_a_session_commitment() -> None:
    line = _line(person_cm_id=0)
    commitment = _commitment(session_cm_id=S1)
    rows = build_register(
        _inputs(lines=(line,), commitments=(commitment,), placements={9001: Placement(9001, EMMA, S2, "summer")})
    )
    assert _one(rows, kind="ledger").fulfils_commitment_id == ""


def test_the_same_session_line_fulfils_first() -> None:
    """Owner ruling 2026-09-29 (item D2): an S2 line pairs with the S2 commitment even when the S1
    commitment is older, so each request carries its own grant and Waiting names the right one."""
    older_s1 = _commitment("com-s1", session_cm_id=S1)
    newer_s2 = _commitment("com-s2", session_cm_id=S2, created=datetime(2031, 1, 22, 18, 0, tzinfo=UTC))
    line = _line(person_cm_id=0)
    rows = build_register(
        _inputs(
            lines=(line,),
            commitments=(older_s1, newer_s2),
            placements={9001: Placement(9001, EMMA, S2, "summer")},
        )
    )
    assert _one(rows, kind="ledger").fulfils_commitment_id == "com-s2"
    assert _one(rows, kind="commitment").commitment_id == "com-s1"
    shares = {k: sum((g.amount for g in v), Decimal(0)) for k, v in grant_inputs_by_request(rows).items()}
    assert shares == {"req-emma-1": Decimal(500), "req-emma-2": Decimal(500)}


def test_a_fulfilling_line_without_a_session_takes_the_commitments_session() -> None:
    line = _line(person_cm_id=EMMA, attributed_session_cm_id=0)
    rows = build_register(_inputs(lines=(line,), commitments=(_commitment(session_cm_id=S1),)))
    row = _one(rows, kind="ledger")
    assert (row.session_cm_id, row.requests) == (S1, (RequestShare("req-emma-1", Decimal(500)),))


def test_two_commitments_pair_one_to_one_preferring_the_equal_amount() -> None:
    lines = (_line(9001, "300", person_cm_id=EMMA), _line(9002, "500", person_cm_id=EMMA))
    commitments = (_commitment("com-a", "500"), _commitment("com-b", "300"))
    rows = build_register(_inputs(lines=lines, commitments=commitments))
    assert {r.transaction_cm_id: r.fulfils_commitment_id for r in rows} == {9001: "com-b", 9002: "com-a"}


def test_a_commitment_on_a_cancelled_camper_stops_counting_and_waits_as_camper_cancelled() -> None:
    """Owner ruling 2026-09-29 (item D5): cancelled is derived from enrollment, a rule rather than an
    inference, so the commitment stops counting while every enrollment it covers is cancelled --
    as CampMinder reverses a posted grant -- and waits for staff to withdraw it."""
    cancelled = (Enrollment(EMMA, S1, "summer", 32), Enrollment(EMMA, S2, "summer", 32))
    rows = build_register(_inputs(commitments=(_commitment(),), enrollments=cancelled))
    row = _one(rows, kind="commitment")
    assert (row.cancelled, row.counts, row.requests) == (True, False, ())
    assert grant_inputs_by_request(rows) == {}
    (waiting,) = _attention(commitments=(_commitment(),), enrollments=cancelled).waiting
    assert waiting.reason == "camper_cancelled"


def test_a_commitment_counts_while_the_camper_still_has_an_active_session() -> None:
    partly = (Enrollment(EMMA, S1, "summer", 32), Enrollment(EMMA, S2, "summer", 2))
    row = _one(build_register(_inputs(commitments=(_commitment(),), enrollments=partly)), kind="commitment")
    assert (row.cancelled, row.counts) == (False, True)


def test_a_withdrawn_commitment_is_not_in_the_register() -> None:
    assert build_register(_inputs(commitments=(_commitment(status="withdrawn"),))) == []


def test_a_reverse_and_repost_leaves_the_second_commitment_counting() -> None:
    """The real bug (item 3): CampMinder corrects a posting by reversing it and reposting a fresh
    line. With two same-grantor $500 commitments on one camper, the old rule let the live repost
    fulfil one commitment while the reversed original ALSO closed the other, so only $500 counted
    where $1,000 should. Only a live line is a fulfilment candidate now: line A is posted then
    reversed, line B is the live repost -- exactly one commitment is fulfilled (by B), the other
    keeps counting, and the two requests together see the full $1,000."""
    line_a = _line(9001, "500", person_cm_id=EMMA, is_reversed=True, reversal_date="2031-02-15 17:00:00.000Z")
    line_b = _line(9002, "500", person_cm_id=EMMA, post_date="2031-02-15 18:00:00.000Z")
    commitments = (_commitment("com-a", "500", session_cm_id=S1), _commitment("com-b", "500", session_cm_id=S2))
    rows = build_register(_inputs(lines=(line_a, line_b), commitments=commitments))
    fulfilled = {r.transaction_cm_id: r.fulfils_commitment_id for r in rows if r.kind == "ledger"}
    assert fulfilled == {9001: "", 9002: "com-a"}
    remaining = _one(rows, kind="commitment")
    assert (remaining.commitment_id, remaining.counts) == ("com-b", True)
    inputs = grant_inputs_by_request(rows)
    total = sum((g.amount for r in ("req-emma-1", "req-emma-2") for g in inputs.get(r, ())), Decimal(0))
    assert total == Decimal(1000)


# --- requests and the split -------------------------------------------------------------


def test_split_equally_gives_the_remainder_cent_to_the_first() -> None:
    assert split_equally(Decimal(1000), ["a", "b"]) == (
        RequestShare("a", Decimal("500.00")),
        RequestShare("b", Decimal("500.00")),
    )
    assert [s.amount for s in split_equally(Decimal(1000), ["a", "b", "c"])] == [
        Decimal("333.34"),
        Decimal("333.33"),
        Decimal("333.33"),
    ]
    assert split_equally(Decimal(1000), []) == ()


def test_a_grant_with_no_session_splits_equally_across_the_campers_requests_in_its_family() -> None:
    """Review Focus 5; main spec §2 item 18."""
    rows = build_register(_inputs(lines=(_line(amount="1000"),), placements={9001: Placement(9001, EMMA, 0, "summer")}))
    assert _one(rows, transaction_cm_id=9001).requests == (
        RequestShare("req-emma-1", Decimal("500.00")),
        RequestShare("req-emma-2", Decimal("500.00")),
    )


def test_a_grant_with_a_session_sits_on_that_request_only() -> None:
    rows = build_register(
        _inputs(lines=(_line(amount="1000"),), placements={9001: Placement(9001, EMMA, S2, "summer")})
    )
    assert _one(rows, transaction_cm_id=9001).requests == (RequestShare("req-emma-2", Decimal(1000)),)


def test_a_camper_who_never_applied_has_no_requests_behind_the_grant() -> None:
    """D55: 63% of grant households never applied; the register says "didn't apply" (an empty list)."""
    nonapplicant = 1003
    enrolled = (*ENROLLED, Enrollment(nonapplicant, S3, "summer", 2))
    line = _line(person_cm_id=nonapplicant, attributed_person_cm_id=nonapplicant, attributed_session_cm_id=S3)
    row = _one(build_register(_inputs(lines=(line,), enrollments=enrolled)), transaction_cm_id=9001)
    assert (row.counts, row.requests) == (True, ())


def test_a_withdrawn_request_takes_no_share() -> None:
    requests = (RequestRef("req-emma-1", HOUSEHOLD, EMMA, S1, "withdrawn"), REQUESTS[1])
    rows = build_register(
        _inputs(lines=(_line(amount="1000"),), placements={9001: Placement(9001, EMMA, 0, "summer")}, requests=requests)
    )
    assert _one(rows, transaction_cm_id=9001).requests == (RequestShare("req-emma-2", Decimal("1000.00")),)


def test_an_unmatched_request_with_no_session_takes_no_share() -> None:
    """Ruling (item 4): split only across requests with a resolved session (session_cm_id > 0); a
    request name resolution never matched to a session (session_cm_id 0) takes no share, even when
    the grant itself has no session and no family to narrow by."""
    requests = (
        RequestRef("req-emma-1", HOUSEHOLD, EMMA, S1, "active"),
        RequestRef("req-emma-unmatched", HOUSEHOLD, EMMA, 0, "active"),
    )
    rows = build_register(
        _inputs(lines=(_line(amount="1000"),), placements={9001: Placement(9001, EMMA, 0, "")}, requests=requests)
    )
    assert _one(rows, transaction_cm_id=9001).requests == (RequestShare("req-emma-1", Decimal("1000.00")),)


# --- cancelled (derived from enrollment) ---------------------------------------------------


def test_a_grant_is_cancelled_when_its_campers_enrollment_is_cancelled() -> None:
    enrolled = (Enrollment(EMMA, S1, "summer", 32), Enrollment(EMMA, S2, "summer", 2))
    rows = build_register(
        _inputs(lines=(_line(),), placements={9001: Placement(9001, EMMA, S1, "summer")}, enrollments=enrolled)
    )
    assert _one(rows, transaction_cm_id=9001).cancelled is True
    rows = build_register(
        _inputs(lines=(_line(),), placements={9001: Placement(9001, EMMA, 0, "summer")}, enrollments=enrolled)
    )
    assert _one(rows, transaction_cm_id=9001).cancelled is False  # still enrolled in the family


# --- the target follows the program: Family Camp is household-level ------------------------

FC1, FC2 = 1000301, 1000302  # Family Camp weekends
FC_ENROLLED = (*ENROLLED, Enrollment(1050, FC1, "family_camp", 2), Enrollment(1050, FC2, "family_camp", 2))
FC_REQUESTS = (
    *REQUESTS,
    RequestRef("req-fc-1", HOUSEHOLD, 0, FC1, "active"),
    RequestRef("req-fc-2", HOUSEHOLD, 0, FC2, "active"),
)


def _fc_line(txn: int = 9101, amount: str = "300", **kw: Any) -> GrantLine:
    base: dict[str, Any] = {
        "attribution_method": "program_family",
        "attributed_person_cm_id": 0,
        "attributed_session_cm_id": 0,
        "program_family": "family_camp",
    }
    base.update(kw)
    return _line(txn, amount, **base)


def test_a_family_camp_line_needs_no_camper_and_lands_on_the_households_request() -> None:
    """Owner ruling 2026-09-29: the target follows the program. Family Camp aid requests are the
    household's (person 0), so a Family Camp grant counts once live and sits on that request; it
    never waits for a camper."""
    inputs = _inputs(lines=(_fc_line(attributed_session_cm_id=FC1),), enrollments=FC_ENROLLED, requests=FC_REQUESTS)
    rows = build_register(inputs)
    row = _one(rows, transaction_cm_id=9101)
    assert (row.person_cm_id, row.camper_basis, row.counts) == (0, "household", True)
    assert (row.session_cm_id, row.requests) == (FC1, (RequestShare("req-fc-1", Decimal(300)),))
    assert needs_attention(rows, inputs, candidates={}, today=TODAY).needs_camper == ()


def test_a_family_camp_line_with_no_session_splits_across_the_households_family_camp_requests() -> None:
    rows = build_register(_inputs(lines=(_fc_line(),), enrollments=FC_ENROLLED, requests=FC_REQUESTS))
    assert _one(rows, transaction_cm_id=9101).requests == (
        RequestShare("req-fc-1", Decimal("150.00")),
        RequestShare("req-fc-2", Decimal("150.00")),
    )


def test_a_family_camp_line_placed_on_a_person_still_lands_on_the_households_request() -> None:
    placements = {9101: Placement(9101, 1050, FC2, "family_camp")}
    rows = build_register(
        _inputs(lines=(_fc_line(),), placements=placements, enrollments=FC_ENROLLED, requests=FC_REQUESTS)
    )
    row = _one(rows, transaction_cm_id=9101)
    assert (row.person_cm_id, row.counts, row.requests) == (1050, True, (RequestShare("req-fc-2", Decimal(300)),))


def _fc_commitment(**kw: Any) -> Commitment:
    return _commitment("com-fc", person_cm_id=1050, program_family="family_camp", **kw)


def test_a_family_camp_commitment_sits_on_the_households_request() -> None:
    """The target follows the program for a commitment too: its camper names the family, but the
    Family Camp request it offsets is the household's."""
    rows = build_register(_inputs(commitments=(_fc_commitment(),), enrollments=FC_ENROLLED, requests=FC_REQUESTS))
    assert _one(rows, kind="commitment").requests == (
        RequestShare("req-fc-1", Decimal("250.00")),
        RequestShare("req-fc-2", Decimal("250.00")),
    )


def test_a_household_level_family_camp_line_fulfils_the_households_family_camp_commitment() -> None:
    """A Family Camp line needs no camper, so it pairs with a Family Camp commitment in the same
    household by every other rule (grantor, session, date), never both counting."""
    rows = build_register(
        _inputs(lines=(_fc_line(),), commitments=(_fc_commitment(),), enrollments=FC_ENROLLED, requests=FC_REQUESTS)
    )
    assert [r.kind for r in rows] == ["ledger"]
    assert rows[0].fulfils_commitment_id == "com-fc"


def test_a_family_camp_line_in_another_session_never_fulfils_the_households_commitment() -> None:
    """Item D2 for a household program: the line's session is Go's attribution (the session it sits
    on), so a line for the second weekend never closes a commitment for the first."""
    rows = build_register(
        _inputs(
            lines=(_fc_line(attributed_session_cm_id=FC2),),
            commitments=(_fc_commitment(session_cm_id=FC1),),
            enrollments=FC_ENROLLED,
            requests=FC_REQUESTS,
        )
    )
    assert _one(rows, kind="ledger").requests == (RequestShare("req-fc-2", Decimal(300)),)
    assert _one(rows, kind="ledger").fulfils_commitment_id == ""
    assert _one(rows, kind="commitment").requests == (RequestShare("req-fc-1", Decimal(500)),)


def test_an_undecided_line_placed_on_family_camp_is_waiting_evidence_for_the_households_commitment() -> None:
    """Item B's evidence reads the line's program as the register reads a placed line's: the placement's session,
    never the stale family CampMinder stamped. A summer-stamped undecided line staff placed on a Family Camp weekend
    is a possible match for the household's Family Camp commitment."""
    line = _line(9101, "300", source_key=OTHER)  # stamped summer, nobody has decided who pays it
    (waiting,) = _attention(
        lines=(line,),
        commitments=(_fc_commitment(),),
        placements={9101: Placement(9101, 1050, FC2, "summer")},
        enrollments=FC_ENROLLED,
        requests=FC_REQUESTS,
    ).waiting
    assert (waiting.reason, waiting.transaction_cm_id) == ("possible_match", 9101)


def test_a_family_camp_line_never_fulfils_a_summer_commitment_in_the_household() -> None:
    rows = build_register(
        _inputs(lines=(_fc_line(),), commitments=(_commitment(),), enrollments=FC_ENROLLED, requests=FC_REQUESTS)
    )
    assert {r.kind for r in rows} == {"ledger", "commitment"}


def test_a_family_camp_grant_from_an_incentive_labelled_outside_fund_reaches_the_bridge() -> None:
    """Spec §8: the old "incentive" funder type (a Family Camp outside fund) is an outside fund with the
    incentive label now, so its household grant reaches the calculator. Whether the season's rules offset a
    Family Camp award is the rules' call (grants.offset_programs), not the register's."""
    labelled = {**FUND_TERMS, "regional_fund": _terms("regional_fund", incentive=True)}
    line = _fc_line(attributed_session_cm_id=FC1, meaning=_meaning(GRANT, terms=labelled))
    rows = build_register(_inputs(lines=(line,), enrollments=FC_ENROLLED, requests=FC_REQUESTS))
    row = _one(rows, transaction_cm_id=9101)
    assert (row.counts, row.incentive) == (True, True)
    assert list(grant_inputs_by_request(rows)) == [r.id for r in FC_REQUESTS if r.session_cm_id == FC1]


# --- the calculator bridge ---------------------------------------------------------------


def test_grant_inputs_by_request_carries_only_counting_outside_grants() -> None:
    undecided = _line(9002, "200", source_key=OTHER)
    lines = (_line(9001, "1000", person_cm_id=EMMA, attributed_session_cm_id=0, program_family="summer"), undecided)
    rows = build_register(_inputs(lines=lines, placements={9002: Placement(9002, EMMA, S1, "summer")}))
    inputs = grant_inputs_by_request(rows)
    assert sorted(inputs) == ["req-emma-1", "req-emma-2"]
    (grant,) = inputs["req-emma-1"]
    assert (grant.amount, grant.state) == (Decimal("500.00"), "committed")
    assert grant.recorded_at == datetime(2031, 2, 10, 17, 0, tzinfo=UTC)


def _last_dollar_register() -> list[Any]:
    """Emma: an ordinary outside grant and a pays-after line posted at the full session price;
    Liam: an open commitment from the pays-after grantor."""
    lines = (
        _line(9001, "500", person_cm_id=EMMA),
        _line(9002, "2000", person_cm_id=EMMA, source_key=LAST_DOLLAR),
    )
    commitment = _commitment(grantor_key=LAST_DOLLAR_FUND, person_cm_id=LIAM, session_cm_id=S1, amount="1800")
    return build_register(_inputs(lines=lines, commitments=(commitment,)))


def test_a_pays_after_camp_aid_grant_never_reaches_the_bridge() -> None:
    """D143: a last-dollar funder pays whatever the camp's award leaves, so neither its ledger line (posted
    at the full price first) nor its commitment may lower the award. The ordinary grant still does."""
    inputs = grant_inputs_by_request(_last_dollar_register())
    assert sorted(inputs) == ["req-emma-1"]
    (grant,) = inputs["req-emma-1"]
    assert grant.amount == Decimal(500)


def test_the_register_still_lists_and_counts_a_pays_after_camp_aid_grant() -> None:
    """Only the calculator bridge leaves it out: the register, its money totals and development's
    all-money figures keep it, on the camper's request."""
    rows = _last_dollar_register()
    line = _one(rows, transaction_cm_id=9002)
    assert (line.grantor_key, line.pays_after_camp_aid, line.counts) == (LAST_DOLLAR_FUND, True, True)
    assert line.requests == (RequestShare("req-emma-1", Decimal(2000)),)
    commitment = _one(rows, kind="commitment")
    assert (commitment.pays_after_camp_aid, commitment.counts) == (True, True)
    assert commitment.requests == (RequestShare("req-liam-1", Decimal(1800)),)
    assert _one(rows, transaction_cm_id=9001).pays_after_camp_aid is False


def test_outside_grants_by_request_keeps_pays_after_camp_aid_grants() -> None:
    """The budget's below-the-line outside grants are money totals, not calculator inputs (D125:
    a last-dollar funder is outside money, outside the budget), so the pays-after grants stay in them."""
    assert outside_grants_by_request(_last_dollar_register()) == {
        "req-emma-1": Decimal(2500),
        "req-liam-1": Decimal(1800),
    }


def test_program_family_for_session_type_mirrors_the_go_map() -> None:
    assert program_family_for_session_type("main") == "summer"
    assert program_family_for_session_type(" Quest ") == "quest"
    assert program_family_for_session_type("tli") == "teen"
    assert program_family_for_session_type("family") == "family_camp"
    assert program_family_for_session_type("adult") == "adult_weekend"
    assert program_family_for_session_type("something new") == "other"


def test_the_python_twin_matches_every_entry_in_the_go_map() -> None:
    """Drift guard: every key in Go's sessionTypeProgramFamily literal maps the same way here."""
    import re
    from pathlib import Path

    from api.services.financial_aid_grants_register import PROGRAM_FAMILY_BY_SESSION_TYPE

    go = (Path(__file__).parents[4] / "pocketbase/sync/aid_program_family.go").read_text()
    constants = dict(
        re.findall(
            r'(sessionType\w+)\s*=\s*"([a-z_]+)"',
            (Path(__file__).parents[4] / "pocketbase/sync/sessions.go").read_text(),
        )
    )
    families = dict(re.findall(r'(programFamily\w+)\s*=\s*"([a-z_]+)"', go))
    body = go.split("var sessionTypeProgramFamily = map[string]string{", 1)[1].split("}", 1)[0]
    pairs = re.findall(r'^\s*("?[\w]+"?):\s*(programFamily\w+),', body, re.MULTILINE)
    entries = [ln for ln in body.splitlines() if ln.strip() and not ln.strip().startswith("//")]
    assert len(pairs) == len(entries), "an entry the pattern can't parse would be skipped silently"
    go_map = {constants.get(k, k.strip('"')): families[v] for k, v in pairs}
    assert go_map == dict(PROGRAM_FAMILY_BY_SESSION_TYPE)


# --- needs attention -------------------------------------------------------------------------

TODAY = date(2031, 3, 1)


def _attention(**kw: Any) -> Any:
    inputs = _inputs(**kw)
    return needs_attention(build_register(inputs), inputs, candidates={HOUSEHOLD: (EMMA, LIAM)}, today=TODAY)


def test_a_household_level_line_needs_a_camper_with_gos_suggestion_as_evidence() -> None:
    (need,) = _attention(lines=(_line(),)).needs_camper
    assert need.row.transaction_cm_id == 9001
    assert need.household_applied is True
    assert need.candidates == (EMMA, LIAM)
    s = need.suggestion
    assert s is not None
    assert (s.person_cm_id, s.session_cm_id, s.basis, s.method) == (EMMA, S1, "attribution", "household_single_camper")


def test_a_commitment_on_the_household_is_the_stronger_suggestion() -> None:
    commitment = _commitment(person_cm_id=LIAM, session_cm_id=S1)
    (need,) = _attention(lines=(_line(),), commitments=(commitment,)).needs_camper
    s = need.suggestion
    assert s is not None
    assert (s.person_cm_id, s.basis, s.commitment_id, s.amount_matches) == (LIAM, "commitment", "com000000000001", True)


def test_a_commitment_is_suggested_for_one_line_only() -> None:
    """Owner ruling 2026-09-29 (item D3): offering one commitment as the suggestion for two lines
    lets a single grant be confirmed twice. The second line falls back to Go's attribution."""
    lines = (_line(9001), _line(9002))
    needs = _attention(lines=lines, commitments=(_commitment(person_cm_id=LIAM),)).needs_camper
    by_txn = {n.row.transaction_cm_id: n.suggestion for n in needs}
    first, second = by_txn[9001], by_txn[9002]
    assert first is not None
    assert (first.basis, first.person_cm_id) == ("commitment", LIAM)
    assert second is not None
    assert (second.basis, second.person_cm_id) == ("attribution", EMMA)


def test_a_family_camp_commitment_is_never_suggested_for_a_line_needing_a_camper() -> None:
    """A Family Camp commitment pairs only with a household-level Family Camp line, and those never
    need a camper; offering it to a summer line would place that line as Family Camp."""
    needs = _attention(
        lines=(_line(),), commitments=(_fc_commitment(),), enrollments=FC_ENROLLED, requests=FC_REQUESTS
    ).needs_camper
    (need,) = needs
    assert need.suggestion is not None
    assert need.suggestion.basis == "attribution"


def test_a_line_posted_before_the_commitment_is_never_its_suggestion() -> None:
    """Item D6: a line posted before committed_on is a different grant, so confirming it would never
    close the commitment. The line falls back to Go's attribution."""
    commitment = _commitment(person_cm_id=LIAM, committed_on=date(2031, 2, 15))
    (need,) = _attention(lines=(_line(),), commitments=(commitment,)).needs_camper
    assert need.suggestion is not None
    assert (need.suggestion.basis, need.suggestion.person_cm_id) == ("attribution", EMMA)


def test_a_family_camp_commitment_whose_household_line_was_reversed_waits_as_posted_then_reversed() -> None:
    """Item A for a household program: the Family Camp line sits on the household (person 0), so the
    evidence is matched by household, not by the commitment's camper."""
    line = _fc_line(is_reversed=True, reversal_date="2031-02-20 17:00:00.000Z")
    (waiting,) = _attention(
        lines=(line,), commitments=(_fc_commitment(),), enrollments=FC_ENROLLED, requests=FC_REQUESTS
    ).waiting
    assert (waiting.reason, waiting.transaction_cm_id) == ("posted_then_reversed", 9101)


def test_an_undecided_family_camp_line_is_a_possible_match_for_the_households_commitment() -> None:
    """Item B for a household program: an undecided household-level Family Camp line never fulfils the
    commitment but is shown beside it, as it would be on the camper for a summer commitment."""
    line = _fc_line(source_key=OTHER)
    (waiting,) = _attention(
        lines=(line,), commitments=(_fc_commitment(),), enrollments=FC_ENROLLED, requests=FC_REQUESTS
    ).waiting
    assert (waiting.reason, waiting.transaction_cm_id) == ("possible_match", 9101)


def test_a_line_with_no_inference_has_candidates_but_no_suggestion() -> None:
    line = _line(attributed_person_cm_id=0, attributed_session_cm_id=0, attribution_method="ambiguous")
    (need,) = _attention(lines=(line,)).needs_camper
    assert need.suggestion is None
    assert need.candidates == (EMMA, LIAM)


def test_needs_a_camper_lists_applicant_households_only_the_largest_amount_first() -> None:
    """D126: a household that never applied is not worked in the aid part, so its household-level
    line leaves "needs a camper" (the registrar does no extra tracking for it). It stays in the
    register, at household level."""
    other_household = 150
    lines = (
        _line(9001, "100"),
        _line(9002, "900", household_cm_id=other_household),
        _line(9003, "300"),
    )
    inputs = _inputs(lines=lines)
    rows = build_register(inputs)
    needs = needs_attention(rows, inputs, candidates={HOUSEHOLD: (EMMA, LIAM)}, today=TODAY).needs_camper
    assert [n.row.transaction_cm_id for n in needs] == [9003, 9001]
    assert [n.household_applied for n in needs] == [True, True]
    kept = _one(rows, transaction_cm_id=9002)
    assert (kept.person_cm_id, kept.camper_basis, kept.amount) == (0, "none", Decimal(900))


# --- never-applied households (D126, D142) ------------------------------------------------------

NEVER_APPLIED = 200
OLIVIA, RILEY, PARENT = 2001, 2002, 2003  # a camper, a sibling camper, an adult in household 200
Q1, T1, AW1 = 1000201, 1000301, 1000401  # a Quest, a teen and an adult weekend session


def _never_applied(
    *enrolled: Enrollment, people: frozenset[int] = frozenset({OLIVIA, RILEY, PARENT}), **kw: Any
) -> tuple[Any, Any]:
    """A household-level line in a household with no aid request, whose family of households
    holds `people`."""
    line_kw: dict[str, Any] = {"household_cm_id": NEVER_APPLIED, "attributed_person_cm_id": 0}
    line_kw.update(kw.pop("line", {}))
    inputs = _inputs(
        lines=(_line(9201, **line_kw),),
        enrollments=ENROLLED + enrolled,
        household_people={HOUSEHOLD: frozenset({EMMA, LIAM}), NEVER_APPLIED: people},
        **kw,
    )
    rows = build_register(inputs)
    return _one(rows, transaction_cm_id=9201), needs_attention(rows, inputs, candidates={}, today=TODAY)


def test_a_never_applied_households_grant_ties_itself_to_its_sole_camper() -> None:
    """D142: exactly one camper the grant can pay for this season, so Kindred ties it there -- a
    machine placement ("sole_camper"), not a staff one. The adult's weekend is not a program an
    outside grant pays for (D95), so the adult is not a second candidate."""
    row, attention = _never_applied(Enrollment(OLIVIA, S1, "summer", 2), Enrollment(PARENT, AW1, "adult_weekend", 2))
    assert (row.person_cm_id, row.camper_basis, row.session_cm_id, row.program_family) == (
        OLIVIA,
        "sole_camper",
        S1,
        "summer",
    )
    assert (row.counts, row.requests, row.cancelled) == (True, (), False)
    assert attention.needs_camper == ()


def test_a_sole_camper_in_two_sessions_is_tied_without_a_session() -> None:
    # Two sessions leave no single session; the default line is a summer line, so the program is its own
    # (owner ruling 2026-09-29, as for a staff placement).
    row, _ = _never_applied(Enrollment(OLIVIA, S1, "summer", 2), Enrollment(OLIVIA, Q1, "quest", 2))
    assert (row.person_cm_id, row.camper_basis, row.session_cm_id, row.program_family) == (
        OLIVIA,
        "sole_camper",
        0,
        "summer",
    )


def test_a_sole_camper_in_two_programs_takes_the_lines_own_program_when_active_in_it() -> None:
    """Owner ruling 2026-09-29, applied to D142's automatic tie as it already applies to a staff
    placement: a camper active in two programs names no single family, so the line's own program
    wins when the camper is actively enrolled in it."""
    row, _ = _never_applied(
        Enrollment(OLIVIA, S1, "summer", 2), Enrollment(OLIVIA, Q1, "quest", 2), line={"program_family": "summer"}
    )
    assert (row.person_cm_id, row.camper_basis, row.session_cm_id, row.program_family) == (
        OLIVIA,
        "sole_camper",
        0,
        "summer",
    )


def test_a_sole_camper_in_two_programs_keeps_no_program_when_the_lines_program_is_not_one_of_them() -> None:
    row, _ = _never_applied(
        Enrollment(OLIVIA, S1, "summer", 2), Enrollment(OLIVIA, Q1, "quest", 2), line={"program_family": "teen"}
    )
    assert (row.person_cm_id, row.camper_basis, row.program_family) == (OLIVIA, "sole_camper", "")


def test_a_never_applied_household_with_two_eligible_campers_stays_household_level() -> None:
    """D142: nobody places these by hand, and Kindred never guesses between two campers."""
    row, attention = _never_applied(Enrollment(OLIVIA, S1, "summer", 2), Enrollment(RILEY, Q1, "quest", 2))
    assert (row.person_cm_id, row.camper_basis, row.counts) == (0, "none", False)
    assert attention.needs_camper == ()


def test_a_never_applied_household_with_only_an_adult_weekend_stays_household_level() -> None:
    row, attention = _never_applied(Enrollment(PARENT, AW1, "adult_weekend", 2))
    assert (row.person_cm_id, row.camper_basis) == (0, "none")
    assert attention.needs_camper == ()


def test_a_cancelled_camper_is_not_a_second_candidate() -> None:
    row, _ = _never_applied(Enrollment(OLIVIA, S1, "summer", 2), Enrollment(RILEY, S1, "summer", 32))
    assert (row.person_cm_id, row.camper_basis) == (OLIVIA, "sole_camper")


def test_a_camper_outside_the_household_is_never_tied() -> None:
    """Only people in the grant's family of households are candidates: another household's
    enrolled camper is not this grant's."""
    row, _ = _never_applied(Enrollment(OLIVIA, S1, "summer", 2), people=frozenset({RILEY, PARENT}))
    assert (row.person_cm_id, row.camper_basis) == (0, "none")


def _funds_families(families: frozenset[str]) -> LineMeaning:
    """The default line's fund, paying for `families` this season (its reporting group, D100)."""
    return _meaning(GRANT, terms={**FUND_TERMS, "regional_fund": _terms("regional_fund", families=families)})


def test_the_funds_reporting_group_decides_which_campers_it_can_pay_for() -> None:
    """D100: a fund says which programs it pays for (its season terms). A Camp & Quest fund can't pay for the teen
    sibling, so the summer camper is the only one it can pay for."""
    row, _ = _never_applied(
        Enrollment(OLIVIA, S1, "summer", 2),
        Enrollment(RILEY, T1, "teen", 2),
        line={"meaning": _funds_families(frozenset({"summer", "quest"}))},
    )
    assert (row.person_cm_id, row.camper_basis) == (OLIVIA, "sole_camper")


def test_a_fund_that_pays_for_no_camper_program_is_never_tied_to_a_camper() -> None:
    row, _ = _never_applied(
        Enrollment(OLIVIA, S1, "summer", 2),
        line={"program_family": "", "meaning": _funds_families(frozenset({"adult_weekend"}))},
    )
    assert (row.person_cm_id, row.camper_basis) == (0, "none")


def test_a_family_that_applied_through_a_linked_household_is_worked_as_an_applicant() -> None:
    """D126 is about FAMILIES that never applied. An aid family spans its linked households
    (aid_household_links, the set the ledger's "requested aid" reads), so a line posted to a
    household whose linked household applied is an applicant's line: CS-30 D4's guard applies to it (a waitlisted
    sibling keeps it from tying), where a family that never applied would have tied it (D142, no guard)."""
    row, attention = _never_applied(
        Enrollment(OLIVIA, S1, "summer", 2),
        Enrollment(RILEY, Q1, "quest", 8),
        family_households={NEVER_APPLIED: frozenset({NEVER_APPLIED, HOUSEHOLD})},
    )
    assert (row.person_cm_id, row.camper_basis, row.counts) == (0, "none", False)
    assert [(n.row.transaction_cm_id, n.household_applied) for n in attention.needs_camper] == [(9201, True)]


def test_a_staff_placement_still_wins_in_a_never_applied_household() -> None:
    row, _ = _never_applied(
        Enrollment(OLIVIA, S1, "summer", 2),
        Enrollment(RILEY, S1, "summer", 2),
        placements={9201: Placement(9201, RILEY, S1, "summer")},
    )
    assert (row.person_cm_id, row.camper_basis) == (RILEY, "placed")


# --- applied households (CS-30 D4, owner 2026-12-17: "go with rule a with the guard") -------------------------------
# D142's tie widened to families who applied: one person in the family enrolled in a program the grant can pay for,
# and no other child in the family registered this season in a camper program in any status (enrolled, waitlisted,
# pending, cancelled). The never-applied tie is unchanged (no guard), so no figure it already gives moves.

OLIVIA_REQUEST = RequestRef("req-olivia-1", NEVER_APPLIED, OLIVIA, S1, "active")


def _applied(*enrolled: Enrollment, **kw: Any) -> tuple[Any, Any]:
    """`_never_applied`'s household-level line, in a household that applied (Olivia's Session 1 request)."""
    return _never_applied(*enrolled, requests=(*REQUESTS, OLIVIA_REQUEST), **kw)


def test_an_applied_familys_line_ties_itself_to_its_one_camper_when_no_other_child_is_registered() -> None:
    """The adult's weekend is not a camper program, so it neither counts as a candidate nor trips the guard. The tie is
    D142's own machine placement ("sole_camper"), so the line now sits on Olivia's request and lowers it."""
    row, attention = _applied(Enrollment(OLIVIA, S1, "summer", 2), Enrollment(PARENT, AW1, "adult_weekend", 2))
    assert (row.person_cm_id, row.camper_basis, row.session_cm_id, row.counts) == (OLIVIA, "sole_camper", S1, True)
    assert row.requests == (RequestShare("req-olivia-1", Decimal(500)),)
    assert attention.needs_camper == ()


@pytest.mark.parametrize(
    "status_id", [2, 4, 8, 32, 256], ids=["enrolled", "pending", "waitlisted", "cancelled", "withdrawn"]
)
def test_an_applied_familys_line_waits_for_staff_when_another_child_has_any_camper_registration(status_id: int) -> None:
    """The guard: a sibling registered for a camper program this season, in any status, might be the grant's camper,
    so Kindred does not guess. (An enrolled sibling was already a second candidate; the guard adds the rest.)"""
    row, attention = _applied(Enrollment(OLIVIA, S1, "summer", 2), Enrollment(RILEY, Q1, "quest", status_id))
    assert (row.person_cm_id, row.camper_basis, row.counts) == (0, "none", False)
    assert [n.row.transaction_cm_id for n in attention.needs_camper] == [9201]


def test_a_line_that_arrives_after_the_offer_ties_itself_by_the_same_rule() -> None:
    """D5 (owner 2026-12-17, "D5 should use the same rule"): the register ties at read time, so a grant posted after
    the family's Round 1 offer ties itself exactly as an earlier one does. What it does to a posted offer is the
    decisions service's (a posted round never moves; the lower-the-award to-do names any excess)."""
    row, attention = _applied(Enrollment(OLIVIA, S1, "summer", 2), line={"post_date": "2031-04-01 17:00:00.000Z"})
    assert (row.person_cm_id, row.camper_basis, row.counts) == (OLIVIA, "sole_camper", True)
    assert row.recorded_on == "2031-04-01"
    assert attention.needs_camper == ()


def test_a_sibling_registered_only_outside_the_camper_programs_does_not_stop_the_tie() -> None:
    row, _ = _applied(Enrollment(OLIVIA, S1, "summer", 2), Enrollment(RILEY, AW1, "adult_weekend", 8))
    assert (row.person_cm_id, row.camper_basis) == (OLIVIA, "sole_camper")


def test_an_applied_family_with_two_enrolled_campers_waits_for_staff() -> None:
    row, attention = _applied(Enrollment(OLIVIA, S1, "summer", 2), Enrollment(RILEY, S1, "summer", 2))
    assert (row.person_cm_id, row.camper_basis) == (0, "none")
    assert [n.row.transaction_cm_id for n in attention.needs_camper] == [9201]


# --- the camper a household-level line was for, once they cancel (owner ruling 2026-12-21: the refund to-do) ----------
# The tie reads enrolled campers only, so it lets go of the line the day its camper cancels. The row then names the
# camper who left beside it; nothing else about it moves.


@pytest.mark.parametrize("status_id", [32, 256], ids=["cancelled", "withdrawn"])
def test_an_untied_line_names_the_familys_one_camper_who_cancelled(status_id: int) -> None:
    row, attention = _applied(Enrollment(OLIVIA, S1, "summer", status_id), Enrollment(PARENT, AW1, "adult_weekend", 2))
    assert (row.left_person_cm_id, row.left_session_cm_id) == (OLIVIA, S1)
    # The line itself is where it was: on no camper, counted nowhere, waiting for staff.
    assert (row.person_cm_id, row.camper_basis, row.counts, row.requests) == (0, "none", False, ())
    assert (row.session_cm_id, row.cancelled) == (0, False)
    assert [n.row.transaction_cm_id for n in attention.needs_camper] == [9201]


def test_a_camper_who_cancelled_two_sessions_is_named_without_one() -> None:
    row, _ = _applied(Enrollment(OLIVIA, S1, "summer", 32), Enrollment(OLIVIA, S2, "summer", 32))
    assert (row.left_person_cm_id, row.left_session_cm_id) == (OLIVIA, 0)


def test_no_one_is_named_when_another_child_might_be_the_grants_camper() -> None:
    row, _ = _applied(Enrollment(OLIVIA, S1, "summer", 32), Enrollment(RILEY, Q1, "quest", 32))
    assert (row.left_person_cm_id, row.left_session_cm_id) == (0, 0)


@pytest.mark.parametrize("status_id", [4, 8], ids=["pending", "waitlisted"])
def test_a_camper_who_never_cancelled_has_not_left(status_id: int) -> None:
    row, _ = _applied(Enrollment(OLIVIA, S1, "summer", status_id))
    assert row.left_person_cm_id == 0


def test_a_line_on_a_camper_names_no_one_who_left() -> None:
    tied, _ = _applied(Enrollment(OLIVIA, S1, "summer", 2), Enrollment(OLIVIA, S2, "summer", 32))
    placed, _ = _applied(Enrollment(OLIVIA, S1, "summer", 32), placements={9201: Placement(9201, OLIVIA, S1, "summer")})
    assert (tied.person_cm_id, tied.left_person_cm_id) == (OLIVIA, 0)
    assert (placed.person_cm_id, placed.cancelled, placed.left_person_cm_id) == (OLIVIA, True, 0)


def test_a_line_for_a_program_that_is_not_a_campers_names_no_one() -> None:
    row, _ = _applied(Enrollment(OLIVIA, S1, "summer", 32), line={"program_family": "adult_weekend"})
    assert row.left_person_cm_id == 0


def test_the_sole_campers_own_other_registrations_do_not_stop_the_tie() -> None:
    """The guard is about OTHER children: Olivia's own waitlisted second session is no second camper."""
    row, _ = _applied(Enrollment(OLIVIA, S1, "summer", 2), Enrollment(OLIVIA, Q1, "quest", 8))
    assert (row.person_cm_id, row.camper_basis) == (OLIVIA, "sole_camper")


def test_an_applied_familys_one_camper_tie_starts_in_2027() -> None:
    """Lead ruling (CS-30 is "2027 on"): the widened tie moves no closed season. In 2026 an applied family's line with
    one camper still needs a camper; from 2027 it ties."""
    enrolled = (Enrollment(OLIVIA, S1, "summer", 2),)
    for year, tied in ((2026, False), (2027, True), (2028, True)):
        row, attention = _applied(*enrolled, year=year)
        assert (row.person_cm_id, row.camper_basis) == ((OLIVIA, "sole_camper") if tied else (0, "none")), year
        assert bool(attention.needs_camper) is (not tied), year


def test_a_never_applied_familys_tie_is_the_same_in_every_year() -> None:
    for year in (2026, 2027):
        row, _ = _never_applied(Enrollment(OLIVIA, S1, "summer", 2), year=year)
        assert (row.person_cm_id, row.camper_basis) == (OLIVIA, "sole_camper"), year


@pytest.mark.parametrize("status_id", [4, 8, 32])
def test_a_never_applied_familys_tie_keeps_no_guard(status_id: int) -> None:
    """Scope (D4): the guard is for families who applied. A family that never applied ties exactly as D142 always
    did, so no figure it already gives moves."""
    row, _ = _never_applied(Enrollment(OLIVIA, S1, "summer", 2), Enrollment(RILEY, Q1, "quest", status_id))
    assert (row.person_cm_id, row.camper_basis) == (OLIVIA, "sole_camper")


def test_an_unplaced_ledger_row_carries_the_lines_own_program_for_the_hold() -> None:
    row, _ = _applied(Enrollment(OLIVIA, S1, "summer", 2), line={"program_family": "adult_weekend"})
    assert (row.program_family, row.line_program_family) == ("", "adult_weekend")


@pytest.mark.parametrize("family", ["adult_weekend", "family_school"])
def test_an_applied_familys_line_for_a_non_camper_program_is_never_tied_to_the_camper(family: str) -> None:
    """CS-30 B3 (owner 2026-12-17, "skip it"): a line whose own program is not a camper program (an adult weekend,
    Family Camp) is left unplaced for staff, not tied to the family's one summer camper, so it never lowers the
    camper's Round 1. It stays under Grants needing attention."""
    row, attention = _applied(
        Enrollment(OLIVIA, S1, "summer", 2), line={"program_family": family, "attributed_session_cm_id": AW1}
    )
    assert (row.person_cm_id, row.camper_basis, row.counts) == (0, "none", False)
    assert [n.row.transaction_cm_id for n in attention.needs_camper] == [9201]


@pytest.mark.parametrize("family", ["", "other"])
def test_an_applied_familys_line_with_an_unknown_program_keeps_the_tie(family: str) -> None:
    """A line whose program cannot be told keeps the PR's behaviour: it ties to the one camper."""
    row, _ = _applied(Enrollment(OLIVIA, S1, "summer", 2), line={"program_family": family})
    assert (row.person_cm_id, row.camper_basis) == (OLIVIA, "sole_camper")


@pytest.mark.parametrize("family", ["adult_weekend", "family_school"])
def test_a_never_applied_familys_line_for_a_non_camper_program_is_never_tied_to_the_camper(family: str) -> None:
    """Owner 2026-12-18, "b3 should skip yes": B3's skip holds for a family that never applied too (buckets never
    cross). An outside line on an adult weekend or a school session, with no reporting group on its fund, stays at
    household level for staff instead of counting as paying the family's one summer camper."""
    row, attention = _never_applied(
        Enrollment(OLIVIA, S1, "summer", 2), line={"program_family": family, "attributed_session_cm_id": AW1}
    )
    assert (row.person_cm_id, row.camper_basis, row.counts) == (0, "none", False)
    assert attention.needs_camper == ()  # D126: a never-applied household is not listed for hand work


@pytest.mark.parametrize("family", ["", "other"])
def test_a_never_applied_familys_line_with_an_unknown_program_keeps_the_tie(family: str) -> None:
    row, _ = _never_applied(Enrollment(OLIVIA, S1, "summer", 2), line={"program_family": family})
    assert (row.person_cm_id, row.camper_basis) == (OLIVIA, "sole_camper")


def test_a_never_applied_familys_non_camper_line_does_not_close_a_summer_commitment() -> None:
    """The tie was also how such a line fulfilled a commitment on the camper (_fulfilments); with the skip it cannot,
    so the commitment keeps counting and the line stays at household level."""
    inputs = _inputs(
        lines=(_line(9201, household_cm_id=NEVER_APPLIED, attributed_person_cm_id=0, program_family="adult_weekend"),),
        commitments=(_commitment(household_cm_id=NEVER_APPLIED, person_cm_id=OLIVIA),),
        enrollments=ENROLLED + (Enrollment(OLIVIA, S1, "summer", 2),),
        household_people={HOUSEHOLD: frozenset({EMMA, LIAM}), NEVER_APPLIED: frozenset({OLIVIA})},
    )
    rows = build_register(inputs)
    assert (_one(rows, kind="commitment").counts, _one(rows, kind="ledger").counts) == (True, False)
    assert _one(rows, kind="ledger").fulfils_commitment_id == ""


def test_a_never_applied_familys_non_camper_line_stays_unplaced_in_a_closed_season() -> None:
    """The skip holds in every year, unlike the applied family's widened tie (which starts in 2027)."""
    row, _ = _never_applied(Enrollment(OLIVIA, S1, "summer", 2), line={"program_family": "adult_weekend"}, year=2025)
    assert (row.person_cm_id, row.camper_basis, row.counts) == (0, "none", False)


def test_a_staff_placement_still_wins_in_an_applied_family() -> None:
    row, _ = _applied(
        Enrollment(OLIVIA, S1, "summer", 2),
        Enrollment(RILEY, S1, "summer", 8),
        placements={9201: Placement(9201, RILEY, S1, "summer")},
    )
    assert (row.person_cm_id, row.camper_basis) == (RILEY, "placed")


def test_attached_is_the_complement_of_needs_a_camper() -> None:
    """CS-30 D3: a line is attached when it sits on a person (camper or adult) or on the family (a household program's
    line, or one placed on a Family Camp enrolment). Exactly the ledger lines Grants' "needs a camper" leaves out."""
    lines = (_line(9001), _line(9002, person_cm_id=EMMA), _line(9003, program_family="family_camp"))
    inputs = _inputs(lines=lines)
    rows = build_register(inputs)
    assert {r.transaction_cm_id: attached(r) for r in rows} == {9001: False, 9002: True, 9003: True}
    needs = needs_attention(rows, inputs, candidates={}, today=TODAY).needs_camper
    assert {n.row.transaction_cm_id for n in needs} == {r.transaction_cm_id for r in rows if not attached(r)}


def test_placed_named_and_reversed_lines_never_need_a_camper() -> None:
    lines = (
        _line(9001, person_cm_id=EMMA),
        _line(9002),
        _line(9003, is_reversed=True, reversal_date="2031-02-20 17:00:00.000Z"),
    )
    needs = _attention(lines=lines, placements={9002: Placement(9002, LIAM, S1, "summer")}).needs_camper
    assert needs == ()


def test_undecided_descriptions_group_their_live_lines() -> None:
    reversed_line = _line(9004, "70", source_key=OTHER, is_reversed=True, reversal_date="2031-02-20 17:00:00.000Z")
    lines = (
        _line(9001, "200", source_key=OTHER),
        _line(9002, "300", source_key=OTHER),
        _line(9003, "50"),
        _line(9005, "90", source_key=NOT_AID_LINE),
        reversed_line,
    )
    (unmapped,) = _attention(lines=lines).unmapped
    assert (unmapped.source_key, unmapped.lines, unmapped.amount) == (OTHER, 2, Decimal(500))


def test_an_unfulfilled_commitment_waits_with_its_age() -> None:
    (waiting,) = _attention(commitments=(_commitment(),)).waiting
    assert (waiting.row.commitment_id, waiting.days_waiting) == ("com000000000001", 40)
    assert (waiting.reason, waiting.transaction_cm_id) == ("not_posted", 0)


def test_days_waiting_never_goes_negative_for_a_future_committed_on() -> None:
    """Ruling (item 5): days_waiting is max(0, ...) so a commitment entered with a committed_on
    after today (e.g. a pre-dated pledge) never reports a negative age."""
    (waiting,) = _attention(commitments=(_commitment(committed_on=date(2031, 4, 1)),)).waiting
    assert waiting.days_waiting == 0


def test_a_fulfilled_commitment_no_longer_waits() -> None:
    assert _attention(lines=(_line(person_cm_id=EMMA),), commitments=(_commitment(),)).waiting == ()


# --- Expected (D56) ------------------------------------------------------------------------------

# The season's aid form question each fund answers ('' = none).
QUESTIONS = {"regional_fund": "", "happy_fund": "one_happy_camper"}
HAPPY = "happy camper award"  # a description paid by the fund that answers the One Happy Camper question


def test_a_yes_answer_with_no_grant_of_that_kind_is_expected() -> None:
    answers = [FormAnswer(EMMA, HOUSEHOLD, True, False), FormAnswer(LIAM, HOUSEHOLD, True, True)]
    assert expected_grants(answers, [], QUESTIONS) == [
        ExpectedGrant(HOUSEHOLD, "one_happy_camper", (EMMA, LIAM)),
        ExpectedGrant(HOUSEHOLD, "synagogue", (LIAM,)),
    ]


def _happy_line(**kw: Any) -> GrantLine:
    terms = {**FUND_TERMS, "happy_fund": _terms("happy_fund", question="one_happy_camper")}
    return _line(source_key=HAPPY, meaning=_meaning(HAPPY, {**PAYERS, HAPPY: "happy_fund"}, terms), **kw)


def test_expected_grant_clears_when_a_fund_answering_that_question_posts() -> None:
    """Who-pays spec §5: Expected keys on the aid form question the fund answers, never on a line's family."""
    answers = [FormAnswer(EMMA, HOUSEHOLD, True, True)]
    rows = build_register(_inputs(lines=(_happy_line(),)))
    assert expected_grants(answers, rows, QUESTIONS) == [ExpectedGrant(HOUSEHOLD, "synagogue", (EMMA,))]


def test_expected_stays_when_a_line_comes_from_a_fund_answering_no_question() -> None:
    rows = build_register(_inputs(lines=(_line(),)))
    assert expected_grants([FormAnswer(EMMA, HOUSEHOLD, True, False)], rows, QUESTIONS) == [
        ExpectedGrant(HOUSEHOLD, "one_happy_camper", (EMMA,))
    ]


def test_expected_clears_itself_when_a_line_of_that_kind_arrives_even_reversed() -> None:
    line = _happy_line(is_reversed=True, reversal_date="2031-04-01 17:00:00.000Z")
    rows = build_register(_inputs(lines=(line,)))
    assert expected_grants([FormAnswer(EMMA, HOUSEHOLD, True, False)], rows, QUESTIONS) == []


def test_expected_clears_itself_when_a_commitment_from_a_grantor_of_that_kind_is_entered() -> None:
    terms = {**FUND_TERMS, "happy_fund": _terms("happy_fund", question="one_happy_camper")}
    rows = build_register(_inputs(commitments=(_commitment(grantor_key="happy_fund"),), fund_terms=terms))
    assert expected_grants([FormAnswer(EMMA, HOUSEHOLD, True, False)], rows, QUESTIONS) == []


def test_expected_is_never_a_grant() -> None:
    """D56: nothing Expected reaches the calculator."""
    rows = build_register(_inputs())
    assert expected_grants([FormAnswer(EMMA, HOUSEHOLD, True, True)], rows, QUESTIONS)
    assert grant_inputs_by_request(rows) == {}


def test_an_answer_with_no_household_is_skipped() -> None:
    assert expected_grants([FormAnswer(EMMA, 0, True, True)], [], QUESTIONS) == []


def test_a_fulfilled_commitments_line_still_carries_its_own_post_instant() -> None:
    """D16b: To place tests a ledger grant's own CampMinder post date, which recorded_at (the earlier
    commitment's) hides; a line posted after the posting day must still read as posted then."""
    line = _line(person_cm_id=EMMA, post_date="2031-03-15 17:00:00.000Z")
    row = build_register(_inputs(lines=(line,), commitments=(_commitment(),)))[0]
    assert row.posted_at == datetime(2031, 3, 15, 17, 0, tzinfo=UTC)
    assert row.recorded_at == datetime(2031, 1, 21, 18, 0, tzinfo=UTC)  # unchanged (Decision 5)


def test_an_expected_kind_is_named_after_its_one_grantor() -> None:
    """Read 10: the grantor directory's own name (data, never code), when exactly one active fund answers the
    kind's aid form question."""
    questions = {"regional_fund": "one_happy_camper", "city_fund": ""}
    assert expected_display_names(questions, {"regional_fund": "Regional Camp Fund", "city_fund": "City"}) == {
        "one_happy_camper": "Regional Camp Fund"
    }


def test_a_kind_two_grantors_share_has_no_name() -> None:
    questions = {"riverside": "synagogue", "hillside": "synagogue"}
    names = {"riverside": "Riverside Congregation", "hillside": "Hillside Congregation"}
    assert expected_display_names(questions, names) == {}


def test_a_retired_grantor_names_nothing() -> None:
    """The caller passes only active grantors' names; a family carried only by a retired one has no name."""
    assert expected_display_names({"old_fund": "one_happy_camper"}, {}) == {}


# --- a posting's day is its camp-time (Pacific) day, never its UTC date (main spec §6.2) ----------------------------

NEW_YEARS_EVE_EVENING = "2032-01-01 03:30:00.000Z"  # 7:30 pm on December 31, 2031, Pacific


def test_an_evening_pacific_posting_is_recorded_on_its_camp_day() -> None:
    """post_date is true UTC: an evening posting on December 31 is already January 1 in UTC, and the first ten
    characters read it a day (and here a year) late."""
    line = _line(person_cm_id=EMMA, post_date=NEW_YEARS_EVE_EVENING)
    (row,) = build_register(_inputs(lines=(line,)))
    assert row.recorded_on == "2031-12-31"


def test_a_line_posted_the_camp_day_before_a_commitment_never_fulfils_it() -> None:
    """Owner ruling 2026-09-29 (item D6), on the camp's calendar: committed January 1, posted the evening of
    December 31 Pacific (January 1 in UTC), so the line is an earlier grant and the commitment still counts."""
    line = _line(person_cm_id=EMMA, post_date=NEW_YEARS_EVE_EVENING)
    commitment = _commitment(committed_on=date(2032, 1, 1))
    rows = build_register(_inputs(lines=(line,), commitments=(commitment,)))
    assert _one(rows, kind="ledger").fulfils_commitment_id == ""
    assert _one(rows, kind="commitment").counts is True


def test_a_line_posted_on_the_commitments_camp_day_fulfils_it() -> None:
    line = _line(person_cm_id=EMMA, post_date=NEW_YEARS_EVE_EVENING)
    rows = build_register(_inputs(lines=(line,), commitments=(_commitment(committed_on=date(2031, 12, 31)),)))
    assert [r.kind for r in rows] == ["ledger"]
    assert rows[0].fulfils_commitment_id == "com000000000001"


def test_a_recorded_match_answers_the_expected_item() -> None:
    """N6: a camper whose request holds a recorded match no longer reads as One Happy Camper expected; the rest of the
    household and the synagogue item stay."""
    answers = [FormAnswer(EMMA, HOUSEHOLD, True, True), FormAnswer(LIAM, HOUSEHOLD, True, False)]
    got = expected_grants(answers, [], QUESTIONS, matched={(HOUSEHOLD, EMMA)})
    assert got == [
        ExpectedGrant(HOUSEHOLD, "one_happy_camper", (LIAM,)),
        ExpectedGrant(HOUSEHOLD, "synagogue", (EMMA,)),
    ]
    only = expected_grants([FormAnswer(EMMA, HOUSEHOLD, True, False)], [], QUESTIONS, matched=[(HOUSEHOLD, EMMA)])
    assert only == []


# --- an Adult Reg guest's grant follows the Family Camp weekend ---------------------------------------------------
# From 2027 an adult-only Family Camp guest registers in "Adult Reg: Family Camp N", and their aid request (their own,
# or the household's) is on Family Camp N (counted_session). A grant posted there lowers that request.

GUEST, PARTNER = 1003, 1004  # adults of household 100
FC6, ADULT_REG_6, FC3 = 1000206, 1000296, 1000203
OWN_REQUEST = RequestRef("req-grace-fc6", HOUSEHOLD, GUEST, FC6, "active")
HOUSE_REQUEST = RequestRef("req-household-fc6", HOUSEHOLD, 0, FC6, "active")


def _guest_line(txn: int = 9001, amount: str = "500", **kw: Any) -> GrantLine:
    base: dict[str, Any] = {
        "person_cm_id": GUEST,
        "attributed_person_cm_id": GUEST,
        "attributed_session_cm_id": ADULT_REG_6,
        "program_family": "family_camp",
    }
    return _line(txn, amount, **{**base, **kw})


def _guest_inputs(**kw: Any) -> RegisterInputs:
    base: dict[str, Any] = {
        "lines": (_guest_line(),),
        "enrollments": (Enrollment(GUEST, ADULT_REG_6, "family_camp", 2),),
        "requests": (OWN_REQUEST,),
        "weekends": {ADULT_REG_6: FC6},
    }
    return _inputs(**{**base, **kw})


def _on(inputs: RegisterInputs) -> dict[str, Decimal]:
    return {
        rid: sum((g.amount for g in gs), Decimal(0))
        for rid, gs in grant_inputs_by_request(build_register(inputs)).items()
    }


@pytest.mark.parametrize("request_ref", [OWN_REQUEST, HOUSE_REQUEST])
def test_an_adult_reg_guests_grant_lowers_the_request_on_its_weekend(request_ref: RequestRef) -> None:
    assert _on(_guest_inputs(requests=(request_ref,))) == {request_ref.id: Decimal(500)}


@pytest.mark.parametrize("request_ref", [OWN_REQUEST, HOUSE_REQUEST])
def test_a_guests_grant_placed_with_no_session_finds_the_weekends_request(request_ref: RequestRef) -> None:
    """No one in the family is enrolled in the weekend itself, so only the pairing says it is Family Camp."""
    placed = {9001: Placement(9001, GUEST, 0, "family_camp")}
    line = _guest_line(person_cm_id=0, attributed_session_cm_id=0)
    assert _on(_guest_inputs(lines=(line,), placements=placed, requests=(request_ref,))) == {
        request_ref.id: Decimal(500)
    }


def test_a_guests_commitment_lowers_the_request_on_its_weekend() -> None:
    promised = _commitment(person_cm_id=GUEST, session_cm_id=ADULT_REG_6, program_family="family_camp")
    assert _on(_guest_inputs(lines=(), commitments=(promised,))) == {OWN_REQUEST.id: Decimal(500)}


def test_a_guests_grant_is_on_their_own_request_before_the_households_and_never_on_another_adults() -> None:
    olivias = RequestRef("req-olivia-fc6", HOUSEHOLD, PARTNER, FC6, "active")
    assert _on(_guest_inputs(requests=(HOUSE_REQUEST, olivias, OWN_REQUEST))) == {OWN_REQUEST.id: Decimal(500)}
    withdrawn = RequestRef(OWN_REQUEST.id, HOUSEHOLD, GUEST, FC6, "withdrawn")
    assert _on(_guest_inputs(requests=(HOUSE_REQUEST, olivias, withdrawn))) == {HOUSE_REQUEST.id: Decimal(500)}
    assert _on(_guest_inputs(requests=(olivias,))) == {}
    # Their own request on another weekend is not this grant's.
    elsewhere = RequestRef("req-grace-fc3", HOUSEHOLD, GUEST, FC3, "active")
    assert _on(_guest_inputs(requests=(elsewhere, HOUSE_REQUEST))) == {HOUSE_REQUEST.id: Decimal(500)}


def test_a_grant_on_the_guests_own_request_for_the_weekend_itself_lowers_it_too() -> None:
    """An adult enrolled in Family Camp itself can file their own form as well."""
    line = _guest_line(attributed_session_cm_id=FC6)
    enrolled = (Enrollment(GUEST, FC6, "family_camp", 2),)
    assert _on(_guest_inputs(lines=(line,), enrollments=enrolled, weekends={})) == {OWN_REQUEST.id: Decimal(500)}


def test_a_guests_pays_last_grant_still_lowers_nothing() -> None:
    line = _guest_line(source_key=LAST_DOLLAR)
    (row,) = build_register(_guest_inputs(lines=(line,)))
    assert [s.request_id for s in row.requests] == [OWN_REQUEST.id]
    assert _on(_guest_inputs(lines=(line,))) == {}


def test_a_line_on_adult_reg_fulfils_the_commitment_made_on_its_weekend() -> None:
    """The adult moved from the weekend to its Adult Reg session after the grant was promised: one grant, not two."""
    promised = _commitment(person_cm_id=GUEST, session_cm_id=FC6, program_family="family_camp")
    moved = (Enrollment(GUEST, FC6, "family_camp", 32), Enrollment(GUEST, ADULT_REG_6, "family_camp", 2))
    inputs = _guest_inputs(commitments=(promised,), enrollments=moved)
    (row,) = build_register(inputs)
    assert row.fulfils_commitment_id == promised.id
    assert _on(inputs) == {OWN_REQUEST.id: Decimal(500)}


def test_a_grant_on_the_weekend_is_not_cancelled_while_the_adult_is_on_its_adult_reg_session() -> None:
    promised = _commitment(person_cm_id=GUEST, session_cm_id=FC6, program_family="family_camp")
    moved = (Enrollment(GUEST, FC6, "family_camp", 32), Enrollment(GUEST, ADULT_REG_6, "family_camp", 2))
    (row,) = build_register(_guest_inputs(lines=(), commitments=(promised,), enrollments=moved))
    assert (row.cancelled, row.counts) == (False, True)
    left = (Enrollment(GUEST, FC6, "family_camp", 32), Enrollment(GUEST, ADULT_REG_6, "family_camp", 32))
    (row,) = build_register(_guest_inputs(lines=(), commitments=(promised,), enrollments=left))
    assert (row.cancelled, row.counts) == (True, False)


def test_a_row_keeps_the_session_it_names() -> None:
    """Edit Commitment sends the row's session back and the server checks it against the registrations, so the row
    says the Adult Reg session itself; only the request it sits on is read on the weekend."""
    (row,) = build_register(_guest_inputs())
    assert (row.session_cm_id, row.person_cm_id, row.program_family) == (ADULT_REG_6, GUEST, "family_camp")


def test_an_adult_reg_session_paired_with_no_weekend_is_on_no_weekends_request() -> None:
    assert _on(_guest_inputs(weekends={})) == {}


def _guest_commitment(**kw: Any) -> Commitment:
    return _commitment(**{"person_cm_id": GUEST, "session_cm_id": ADULT_REG_6, "program_family": "family_camp", **kw})


@pytest.mark.parametrize("request_ref", [OWN_REQUEST, HOUSE_REQUEST])
def test_a_promised_grant_stays_on_its_request_once_posted_to_the_household(request_ref: RequestRef) -> None:
    """The posting names no one, but the promise it fulfils does: the grant doesn't leave the request it lowered."""
    promised = _guest_inputs(lines=(), commitments=(_guest_commitment(),), requests=(request_ref,))
    line = _guest_line(person_cm_id=0, attributed_person_cm_id=0)
    posted = _guest_inputs(lines=(line,), commitments=(_guest_commitment(),), requests=(request_ref,))
    assert _on(promised) == {request_ref.id: Decimal(500)}
    assert _on(posted) == {request_ref.id: Decimal(500)}
    (row,) = build_register(posted)
    assert row.fulfils_commitment_id == _guest_commitment().id


def test_another_adults_grant_never_closes_an_adults_promise_when_either_has_their_own_request() -> None:
    """Two adults of one household, promised and posted by the same fund: two grants, each on its own request. The
    promise still waits, and Needs attention names the other line as a possible match for a person to judge."""
    olivias = RequestRef("req-olivia-fc6", HOUSEHOLD, PARTNER, FC6, "active")
    line = _guest_line(person_cm_id=PARTNER, attributed_person_cm_id=PARTNER)
    both = (Enrollment(GUEST, ADULT_REG_6, "family_camp", 2), Enrollment(PARTNER, ADULT_REG_6, "family_camp", 2))
    kw: dict[str, Any] = {"lines": (line,), "commitments": (_guest_commitment(),), "enrollments": both}
    weekend = {"weekends": {ADULT_REG_6: FC6}}
    assert _on(_guest_inputs(requests=(OWN_REQUEST, olivias), **kw)) == {
        OWN_REQUEST.id: Decimal(500),
        olivias.id: Decimal(500),
    }
    (waiting,) = _attention(requests=(OWN_REQUEST, olivias), **kw, **weekend).waiting
    assert (waiting.reason, waiting.transaction_cm_id) == ("possible_match", 9001)
    # Only one of them filed their own: the other's grant is on the household's request.
    for mine in (OWN_REQUEST, olivias):
        assert _on(_guest_inputs(requests=(HOUSE_REQUEST, mine), **kw)) == {
            HOUSE_REQUEST.id: Decimal(500),
            mine.id: Decimal(500),
        }
    # Neither did: the household's request is the target, so the household's line still closes it (one grant).
    assert _on(_guest_inputs(requests=(HOUSE_REQUEST,), **kw)) == {HOUSE_REQUEST.id: Decimal(500)}
