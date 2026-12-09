"""The camp's match: the whole-branch review's fixes (spec A v2, final fix round). What CampMinder already holds of a
Round 1's match is never offered or sent again; a late match CampMinder holds short, or one a person undid, waits with
its own reason; a converted Round 1 reads the same on every surface as in the budget.

Fictional only: the match fund is "Riverbend Match". Figures: Session 2 costs 2,000 and a tier-2 family's Round 1 is
1,500 (decisions_fakes)."""

from __future__ import annotations

from datetime import UTC, date, datetime
from decimal import Decimal
from types import SimpleNamespace

import pytest

import api.schemas.financial_aid_decisions as schemas
from api.schemas.financial_aid_decisions import GridRowOut, PostedIn, PostedRow
from api.services.financial_aid_cancellations import CancelEvent
from api.services.financial_aid_decisions_repository import decision_event
from api.services.financial_aid_march_file import MarchFileService
from tests.unit.api.services.decisions_fakes import EMMA, T0, FakeDecisionsStore, seed_line, seed_request, share_row
from tests.unit.api.services.financial_aid_fakes import YEAR
from tests.unit.api.services.test_financial_aid_match_intake import (
    LIAM,
    MAR8,
    MATCH_FUND,
    SESSION_2,
    _converted,
    _event,
    _match_line,
    _ohc_grant,
    _priced_with,
    _service,
    _store,
)

NOTE = "in_campminder_not_ticked"


@pytest.fixture(autouse=True)
def _today_is_after_the_fictional_dates(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(schemas, "today", lambda: date(2027, 12, 31))


async def _row(store: FakeDecisionsStore, request_id: str = EMMA) -> GridRowOut:
    return next(r for r in (await _service(store).grid(YEAR)).rows if r.request_id == request_id)


async def _march(store: FakeDecisionsStore, request_id: str) -> list[float]:
    out = await MarchFileService(_service(store), store).read(YEAR)
    return [row.total_award for row in out.rows if row.request_id == request_id]


def _late_match(store: FakeDecisionsStore) -> None:
    """Emma's Round 1 posted at its regular 1,500 (synced), then a match of 500 recorded: a late match."""
    seed_request(store, EMMA)
    _event(
        store,
        EMMA,
        "post",
        amount=Decimal(1500),
        effective_on=date(2027, 3, 8),
        lock_source="tick",
        snapshot={"pool": "camp_pool", "counts_toward_budget": True},
    )
    _event(store, EMMA, "match", amount=Decimal(500), snapshot={"fund": MATCH_FUND, "source": "staff"})
    seed_line(store, 9000, "1500", posted=MAR8)


# --- C1, C2: what CampMinder already holds of a match is never sent again ------------------------------------------------


@pytest.mark.asyncio
async def test_the_march_file_sends_a_converted_round_1s_regular_part_only() -> None:
    """C1: Liam's 400 match is posted in CampMinder (the lock his form's request took over). The file sends his regular
    1,100 and no match row."""
    store = _store()
    await _converted(store)
    assert await _march(store, LIAM) == [1100.0]


@pytest.mark.asyncio
async def test_the_march_file_leaves_out_a_match_campminder_posted_before_round_1() -> None:
    """C2: Emma's match (500) is recorded and CampMinder posted its line before Round 1's offer. Round 1 still needs
    its regular 1,000 offered; the file sends that and no match row, and Round 1 says the match is in CampMinder."""
    store = _store()
    seed_request(store, EMMA)
    _event(store, EMMA, "match", amount=Decimal(500), snapshot={"fund": MATCH_FUND, "source": "staff"})
    _match_line(store, 9001, "500", session=SESSION_2)
    assert await _march(store, EMMA) == [1000.0]
    r1 = (await _row(store)).rounds[0]
    assert (r1.status, r1.decided, r1.match_in_campminder) == ("needs_offer", 1500.0, 500.0)


@pytest.mark.asyncio
async def test_a_match_campminder_posted_before_round_1_raises_no_not_yet_marked_note() -> None:
    """The card already says the match is posted in CampMinder; D81's note must not also call it unmarked money."""
    store = _store()
    seed_request(store, EMMA)
    _event(store, EMMA, "match", amount=Decimal(500), snapshot={"fund": MATCH_FUND, "source": "staff"})
    _match_line(store, 9001, "500", session=SESSION_2)
    row = await _row(store)
    assert row.rounds[0].match_in_campminder == 500.0
    assert NOTE not in [n.code for n in row.notes or []]


# --- I1: a late match a person undid, or one CampMinder holds short, waits with its own reason ----------------------------


@pytest.mark.asyncio
async def test_an_undone_late_match_waits_for_a_person_with_its_own_reason() -> None:
    """Someone unmarked the late match: the overnight tick leaves it (undone), and it is Not reconciled with a reason
    of its own, Mark Posted on the match. Not Needs an offer, and not in the March file."""
    store = _store()
    _late_match(store)
    _match_line(store, 9001, "500", session=SESSION_2)
    _event(store, EMMA, "match_post", amount=Decimal(500), effective_on=date(2027, 3, 9), lock_source="tick")
    _event(store, EMMA, "match_unpost")
    row = await _row(store)
    assert [(u.round, u.code, u.match, u.mark_posted) for u in row.unticked or []] == [(1, "undone", True, True)]
    assert "needs_offer" not in (row.queues or [])
    assert "not_reconciled" in (row.queues or [])
    assert await _march(store, EMMA) == []


@pytest.mark.asyncio
async def test_a_late_match_short_in_campminder_says_so() -> None:
    store = _store()
    _late_match(store)
    _match_line(store, 9001, "300", session=SESSION_2)
    row = await _row(store)
    (money,) = row.unticked or []
    assert (money.round, money.code, money.match, money.mark_posted) == (1, "short_posting", True, True)
    assert money.message == (
        "CampMinder shows $300 posted for the match, but the match is $500. "
        "Check the posting in CampMinder, then click Mark Posted."
    )
    assert "needs_offer" not in (row.queues or [])
    assert await _march(store, EMMA) == []


@pytest.mark.asyncio
async def test_a_late_match_the_match_funds_line_covers_ticks_though_round_1s_regular_part_is_short() -> None:
    """Round 1 posted 1,500; a 500 match recorded late. CampMinder holds 1,200 regular and the match fund's 500 line:
    the match fund covers the match, so it ticks (never offered or sent again), and Round 1's own 300 shortfall reads
    short in reconciliation, as it would with no match."""
    store = _store()
    seed_request(store, EMMA)
    _event(
        store,
        EMMA,
        "post",
        amount=Decimal(1500),
        effective_on=date(2027, 3, 8),
        lock_source="tick",
        snapshot={"pool": "camp_pool", "counts_toward_budget": True},
    )
    _event(store, EMMA, "match", amount=Decimal(500), snapshot={"fund": MATCH_FUND, "source": "staff"})
    seed_line(store, 9000, "1200", posted=MAR8)
    _match_line(store, 9001, "500", session=SESSION_2)
    row = await _row(store)
    assert "needs_offer" not in (row.queues or [])
    assert await _march(store, EMMA) == []
    assert row.confirmation is not None
    assert (row.confirmation.status, row.confirmation.in_campminder) == ("short", 1700.0)


@pytest.mark.asyncio
async def test_mark_posted_on_a_late_match_reason_ticks_the_match() -> None:
    store = _store()
    _late_match(store)
    _match_line(store, 9001, "300", session=SESSION_2)
    body = PostedIn(
        rows=[PostedRow(request_id=EMMA, round=1, amount=Decimal(500), match=True)], posted_on=date(2027, 3, 9)
    )
    await _service(store).tick_posted(YEAR, body, "registrar@example.com")
    assert store.events[-1].kind == "match_post"
    assert (await _row(store)).unticked == []


# --- I2: a converted Round 1 reads as the budget does -----------------------------------------------------------------


@pytest.mark.asyncio
async def test_a_converted_round_1_shows_its_match_posted_and_raises_no_note() -> None:
    """Budget: Posted 400, Needs an offer 1,100. The grid's Round 1 carries the posted match and the request's Posted
    total counts it; CampMinder's 400 line is what that lock holds, so no "not yet marked posted" note and no Not
    reconciled."""
    store = _store()
    await _converted(store)
    row = await _row(store, LIAM)
    r1 = row.rounds[0]
    assert (r1.status, r1.decided, r1.match_posted, r1.match_in_campminder) == ("needs_offer", 1500.0, 400.0, 0.0)
    assert row.total_posted == 400.0
    assert NOTE not in [n.code for n in row.notes or []]
    assert "not_reconciled" not in (row.queues or [])
    assert "needs_offer" in (row.queues or [])


@pytest.mark.asyncio
async def test_a_converted_request_cancelled_keeps_its_match_lock_posted_until_campminder_reverses_it() -> None:
    """As a posted lock on a cancelled request (D54): Posted stands and the request is To reverse while CampMinder's
    line is live; once CampMinder reverses it, the money is back in Remaining."""
    store = _store()
    await _converted(store)
    store.cancel_events.append(
        CancelEvent("can000000000001", LIAM, "cancel", T0, reason="not_known", in_kindred=True, actor="registrar")
    )
    before = (await _service(store).remaining(YEAR)).total
    row = await _row(store, LIAM)
    assert row.to_reverse is True
    assert row.total_posted == 400.0
    store.camp_lines = [
        line.__class__(**{**vars(line), "is_reversed": True, "reversal_date": datetime(2027, 6, 1, 18, tzinfo=UTC)})
        if line.camp_fund_key
        else line
        for line in store.camp_lines
    ]
    after = (await _service(store).remaining(YEAR)).total
    assert before is not None
    assert after is not None
    assert after - before == 400.0


# --- split payers: what CampMinder already holds of the match is no payer's offer -----------------------------------


@pytest.mark.asyncio
async def test_split_payers_needs_an_offer_leaves_out_a_converted_round_1s_match_lock() -> None:
    """Liam's Round 1 is 1,500 with its 400 match lock Posted: the budget and the March file offer 1,100, so two
    50/50 payers each need an offer of 550."""
    store = _store()
    await _converted(store)
    others = [s for s in store.shares if s.request_id != LIAM]
    store.shares = [*others, share_row(LIAM, 1000001, "50"), share_row(LIAM, 1000002, "50")]
    row = await _row(store, LIAM)
    assert [(s.household_cm_id, s.needs_offer) for s in row.payer_shares] == [(1000001, 550.0), (1000002, 550.0)]


@pytest.mark.asyncio
async def test_split_payers_needs_an_offer_leaves_out_a_match_campminder_posted_before_round_1() -> None:
    """Emma's Round 1 is 1,500 with the 500 match already in CampMinder: the file sends 1,000, so 500 each."""
    store = _store()
    seed_request(store, EMMA)
    _event(store, EMMA, "match", amount=Decimal(500), snapshot={"fund": MATCH_FUND, "source": "staff"})
    _match_line(store, 9001, "500", session=SESSION_2)
    store.shares = [share_row(EMMA, 1000001, "50"), share_row(EMMA, 1000002, "50")]
    row = await _row(store)
    assert [(s.household_cm_id, s.needs_offer) for s in row.payer_shares] == [(1000001, 500.0), (1000002, 500.0)]


# --- the household page's N12 sentence ------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_a_late_match_beside_an_ohc_grant_says_round_1_already_took_the_grant_off() -> None:
    """N12: Round 1 posted with the outside OHC grant known (so taken off), then the match recorded late. The row says
    the grant is in Round 1's lock, so the flag's words can say so."""
    store = _store()
    _late_match(store)
    grant = _ohc_grant()
    late = _priced_with([grant], store)
    row = next(r for r in (await late.grid(YEAR)).rows if r.request_id == EMMA)
    assert (row.ohc_both, row.ohc_grant_in_lock) == (True, True)
    staff_first = _store()
    seed_request(staff_first, EMMA)
    _event(staff_first, EMMA, "match", amount=Decimal(500), snapshot={"fund": MATCH_FUND, "source": "staff"})
    plain = next(r for r in (await _priced_with([grant], staff_first).grid(YEAR)).rows if r.request_id == EMMA)
    assert (plain.ohc_both, plain.ohc_grant_in_lock) == (True, False)


# --- minors -------------------------------------------------------------------------------------------------------------


def test_a_match_unpost_carries_no_amount() -> None:
    record = SimpleNamespace(
        id="dec000000000001", request=EMMA, round=1, event="match_unpost", created="2027-03-09 17:00:00.000Z", amount=0
    )
    assert decision_event(record).amount is None


# --- owner 12-09: the match reaches CampMinder as regular camp aid, so camp aid lines that cover it are its posting ---------
# CampMinder's import has no fund column: the March file sends the match as the camp's regular aid. A late match ticks
# when the camp aid lines on the request are beyond what Round 1's lock accounts for by at least the match; a match fund
# line still works. CampMinder-first match creation still keys on match fund lines only.


@pytest.mark.asyncio
async def test_round_1_with_its_match_ticks_on_one_regular_line_and_keeps_the_match_in_its_lock() -> None:
    """Emma's Round 1 is 1,500 with a 500 match inside. CampMinder holds ONE regular line of 1,500 and no match fund
    line: the nightly tick posts Round 1 whole, and its lock records the match and the fund from Kindred's own record."""
    store = _store()
    seed_request(store, EMMA)
    _event(store, EMMA, "match", amount=Decimal(500), snapshot={"fund": MATCH_FUND, "source": "staff"})
    seed_line(store, 9000, "1500", posted=MAR8)
    before = len(store.events)
    out = await _service(store).ledger_ticks(YEAR)
    assert (out.ticked, out.matches_recorded) == (1, 0)
    (post,) = [e for e in store.events[before:] if e.kind == "post"]
    assert (post.round, post.amount) == (1, Decimal(1500))
    assert ((post.snapshot or {}).get("match"), (post.snapshot or {}).get("match_fund")) == ("500", MATCH_FUND)
    row = await _row(store)
    assert row.confirmation is not None
    assert row.confirmation.status == "confirmed"
    assert row.unticked == []


@pytest.mark.asyncio
async def test_a_late_match_on_a_regular_line_waits_on_the_family_with_no_over_row_and_no_resend() -> None:
    """Round 1 posted 1,500, then a 500 match recorded (a late match). CampMinder now holds a regular 500 beside Round
    1's 1,500, no match fund line: that is the match posted. Before tonight's tick it is pending (no Needs an offer, no
    Not reconciled "over", no March row); the tick then marks it Posted, at 500, naming the fund Kindred recorded."""
    store = _store()
    _late_match(store)
    seed_line(store, 9001, "500", posted=datetime(2027, 3, 9, 18, 0, tzinfo=UTC))
    row = await _row(store)
    r1 = row.rounds[0]
    assert r1.late_match is not None
    assert (r1.late_match.status, r1.late_match.amount, r1.late_match.cm_pending) == ("needs_offer", 500.0, True)
    assert "needs_offer" not in (row.queues or [])
    assert "not_reconciled" not in (row.queues or [])
    assert row.unticked == []
    assert row.confirmation is not None
    assert row.confirmation.status != "over"
    assert await _march(store, EMMA) == []
    before = len(store.events)
    out = await _service(store).ledger_ticks(YEAR)
    assert (out.ticked, out.matches_recorded, out.match_requests_created) == (1, 0, 0)
    (tick,) = store.events[before:]
    assert (tick.kind, tick.amount, tick.lock_source, tick.effective_on) == (
        "match_post",
        Decimal(500),
        "ledger",
        date(2027, 3, 9),
    )
    assert dict(tick.snapshot or {}) == {"fund": MATCH_FUND}  # Kindred's record names the fund, never the line
    after = await _row(store)
    assert after.rounds[0].late_match is not None
    assert after.rounds[0].late_match.status == "posted"
    assert after.confirmation is not None
    assert after.confirmation.status == "confirmed"
    assert "not_reconciled" not in (after.queues or [])
    assert await _march(store, EMMA) == []


@pytest.mark.asyncio
async def test_regular_aid_short_of_a_late_match_never_ticks_it_and_the_match_is_still_offered() -> None:
    """A regular 300 beyond Round 1's lock is short of the 500 match: it is not the match's posting, so the match still
    needs its offer (and goes in the March file), and the nightly tick writes nothing."""
    store = _store()
    _late_match(store)
    seed_line(store, 9001, "300", posted=datetime(2027, 3, 9, 18, 0, tzinfo=UTC))
    row = await _row(store)
    assert row.rounds[0].late_match is not None
    assert (row.rounds[0].late_match.status, row.rounds[0].late_match.cm_pending) == ("needs_offer", False)
    assert await _march(store, EMMA) == [500.0]
    before = len(store.events)
    assert (await _service(store).ledger_ticks(YEAR)).ticked == 0
    assert store.events[before:] == []


@pytest.mark.asyncio
async def test_a_regular_line_never_makes_a_campminder_first_match() -> None:
    """CampMinder-first match creation keys on the match fund's lines only: regular camp aid beyond Emma's posted
    Round 1, and regular aid on Liam who has no request, record no match and make no match-only request."""
    store = _store()
    seed_request(store, EMMA)
    _event(store, EMMA, "post", amount=Decimal(1500), effective_on=date(2027, 3, 8), lock_source="ledger")
    seed_line(store, 9000, "1500", posted=MAR8)
    seed_line(store, 9001, "500", posted=MAR8, session=SESSION_2)
    seed_line(store, 9002, "400", person=1000012, posted=MAR8, session=SESSION_2)
    before = len(store.events)
    out = await _service(store).ledger_ticks(YEAR)
    assert (out.matches_recorded, out.match_requests_created) == (0, 0)
    assert [e.kind for e in store.events[before:] if e.kind in ("match", "match_post")] == []
    assert set(store.requests) == {EMMA}
