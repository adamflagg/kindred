"""The registrar lowered the award in CampMinder: Kindred takes CampMinder's lower amount (owner answer to Q1,
2026-12-16: "Automatic drop recognition").

The over-cost to-do named $X; the registrar lowers the award by $X in CampMinder (a reversal and a lower line, or a
negative adjustment). When the next ledger sync finds CampMinder holding the request's posted aid lower by exactly $X,
within $1, Kindred records CampMinder's amount as the posted award: Posted follows CampMinder, the request is not left
in Not reconciled as short, and the to-do clears. Any other drop, or one with no to-do behind it, is left for a person
exactly as before. Fictional only; figures as in decisions_fakes: Session 2 costs 2,000, so a tier-2 family's Round 1
is 1,500, and a 1,000 grant recorded after it takes the family 500 past the cost."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from types import SimpleNamespace

import pytest

from api.schemas.financial_aid_decisions import GridRowOut, TodoOut
from api.schemas.financial_aid_intake import IssueOut
from api.services.financial_aid_decisions_service import (
    LOWERED_FOR_COST,
    TODO_LOWER_AWARD,
    FinancialAidDecisionsService,
    _lowered_rounds,
    as_of_instant,
    lower_award_todo,
)
from api.services.financial_aid_grants_register import RegisterRow
from api.services.financial_aid_today import build_today
from bunking.financial_aid.decisions import DecisionEvent, fold_rounds
from tests.unit.api.services.decisions_fakes import (
    T0,
    FakeDecisionsStore,
    FakeRules,
    approved,
    grant_row,
    seed_line,
    seed_request,
)
from tests.unit.api.services.financial_aid_fakes import YEAR
from tests.unit.api.services.test_financial_aid_decisions_service import EMMA, _posted
from tests.unit.api.services.test_financial_aid_today import _inputs, _known, _line, _round
from tests.unit.api.services.test_financial_aid_today import _row as _today_row

APR1 = datetime(2027, 4, 1, 18, 0, tzinfo=UTC)  # the grant became known, after Round 1 posted (T0, Mar 9)
APR3 = datetime(2027, 4, 3, 18, 0, tzinfo=UTC)  # the registrar lowered the award in CampMinder
REASON = "Lowered by $500 for the cost: CampMinder holds $1,000 on this request"


def _service(store: FakeDecisionsStore, register: list[RegisterRow]) -> FinancialAidDecisionsService:
    """The service as the night after the registrar's lowering synced sees it."""

    async def rows(year: int) -> list[RegisterRow]:
        return register

    return FinancialAidDecisionsService(store, FakeRules(approved()), rows, clock=lambda: APR3 + timedelta(days=1))


def _late_grant(amount: str = "1000") -> RegisterRow:
    return replace(grant_row(EMMA, amount), recorded_on="2027-04-01", recorded_at=APR1)


def _store(lowered_to: str | None) -> FakeDecisionsStore:
    """Round 1 posted at 1,500 and in CampMinder; with `lowered_to`, CampMinder's later adjustment brings it there."""
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    _posted(store, EMMA, 1, "1500")
    seed_line(store, 9001, "1500", posted=T0)
    if lowered_to is not None:
        seed_line(store, 9002, str(Decimal(lowered_to) - 1500), posted=APR3)
    store.synced_at = APR3 + timedelta(days=1)
    return store


async def _row(store: FakeDecisionsStore, register: list[RegisterRow]) -> GridRowOut:
    (row,) = (await _service(store, register=register).grid(YEAR)).rows
    return row


def _lower(row: GridRowOut) -> list[TodoOut]:
    return [t for t in row.todos or [] if t.code == TODO_LOWER_AWARD]


def _lowerings(store: FakeDecisionsStore) -> list[tuple[int, Decimal | None]]:
    return [(e.round, e.amount) for e in store.events if e.kind == "lower"]


@pytest.mark.asyncio
async def test_campminder_lowered_by_the_amount_named_so_posted_follows_it_and_the_to_do_clears() -> None:
    store = _store(lowered_to="1000")
    register = [_late_grant()]
    before = await _row(store, register)
    assert before.confirmation is not None
    assert (before.confirmation.status, before.confirmation.gap) == ("short", -500.0)  # Not reconciled, until the run

    out = await _service(store, register=register).ledger_ticks(YEAR)
    assert out.lowered == 1
    assert _lowerings(store) == [(1, Decimal(1000))]
    lowering = store.events[-1]
    assert (lowering.actor, lowering.effective_on, lowering.note) == ("system:ledger", date(2027, 4, 3), REASON)

    row = await _row(store, register)
    assert row.total_posted == 1000.0
    assert row.confirmation is not None
    assert (row.confirmation.status, row.confirmation.reconciled) == ("confirmed", True)
    assert "not_reconciled" not in (row.queues or [])
    assert _lower(row) == []


@pytest.mark.asyncio
async def test_the_lowering_commits_with_its_change_log_row() -> None:
    store = _store(lowered_to="1000")
    await _service(store, register=[_late_grant()]).ledger_ticks(YEAR)
    (logged,) = [row for row in store.log if row.get("action") == "lower"]
    assert (logged["actor"], logged["entity_id"], logged["reason"]) == ("system:ledger", f"{EMMA}:1", REASON)
    assert logged["after"]["amount"] == "1000"


@pytest.mark.asyncio
async def test_a_drop_within_a_dollar_of_the_amount_named_is_taken_as_campminder_holds_it() -> None:
    store = _store(lowered_to="1000.60")
    register = [_late_grant()]
    assert (await _service(store, register=register).ledger_ticks(YEAR)).lowered == 1
    assert _lowerings(store) == [(1, Decimal("1000.60"))]
    row = await _row(store, register)
    assert (row.total_posted, row.confirmation and row.confirmation.status) == (1000.6, "confirmed")
    assert _lower(row) == []  # 60 cents over the cost is not worth a to-do


@pytest.mark.asyncio
async def test_a_different_drop_is_not_taken_and_stays_short() -> None:
    store = _store(lowered_to="1200")
    register = [_late_grant()]
    out = await _service(store, register=register).ledger_ticks(YEAR)
    assert (out.lowered, _lowerings(store)) == (0, [])
    row = await _row(store, register)
    assert row.total_posted == 1500.0
    assert row.confirmation is not None
    assert (row.confirmation.status, row.confirmation.gap) == ("short", -300.0)
    assert "not_reconciled" in (row.queues or [])


@pytest.mark.asyncio
async def test_a_drop_with_no_over_cost_to_do_behind_it_is_not_taken() -> None:
    """No late grant: nothing asked for the award to come down, so CampMinder's lower figure is a question for a
    person, exactly as before."""
    store = _store(lowered_to="1000")
    out = await _service(store, register=[]).ledger_ticks(YEAR)
    assert (out.lowered, _lowerings(store)) == (0, [])
    row = await _row(store, [])
    assert row.confirmation is not None
    assert (row.confirmation.status, row.total_posted) == ("short", 1500.0)
    assert "not_reconciled" in (row.queues or [])


@pytest.mark.asyncio
async def test_money_moved_to_the_family_level_is_never_taken_as_a_lowering() -> None:
    """CampMinder moved the award off the camper onto the household (D81: family-level money, which no request takes).
    The request then holds nothing, a drop of the whole award, and with grants covering the whole cost that equals the
    amount over. But the to-do read CampMinder's 0 and never showed, and CampMinder still holds the award: it is left
    for a person to place, never written down to 0."""
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    _posted(store, EMMA, 1, "1500")
    seed_line(store, 9001, "1500", posted=T0, reversed_at=APR3)
    seed_line(store, 9002, "1500", person=0, posted=APR3)
    store.synced_at = APR3 + timedelta(days=1)
    register = [_late_grant("2000")]
    before = await _row(store, register)
    assert before.confirmation is not None
    assert (before.confirmation.status, before.confirmation.family_unplaced) == ("not_in_campminder", 1500.0)
    assert _lower(before) == []  # the registrar was never asked

    out = await _service(store, register=register).ledger_ticks(YEAR)
    assert (out.lowered, _lowerings(store)) == (0, [])
    assert (await _row(store, register)).total_posted == 1500.0


@pytest.mark.asyncio
async def test_running_the_sync_again_changes_nothing() -> None:
    store = _store(lowered_to="1000")
    register = [_late_grant()]
    await _service(store, register=register).ledger_ticks(YEAR)
    operations = len(store.operations)
    again = await _service(store, register=register).ledger_ticks(YEAR)
    assert (again.lowered, again.operation_id) == (0, "")
    assert len(store.operations) == operations
    assert _lowerings(store) == [(1, Decimal(1000))]
    assert (await _row(store, register)).total_posted == 1000.0


@pytest.mark.asyncio
async def test_nothing_is_taken_before_campminder_is_lowered() -> None:
    store = _store(lowered_to=None)
    out = await _service(store, register=[_late_grant()]).ledger_ticks(YEAR)
    assert (out.lowered, _lowerings(store)) == (0, [])
    assert [t.amount for t in _lower(await _row(store, [_late_grant()]))] == [500.0]


@pytest.mark.asyncio
async def test_the_card_says_the_award_was_lowered_instead_of_the_offer_standing() -> None:
    """After the lowering the calculator's late_grant note ("not taken off Round 1") would contradict the card: the
    request says it was lowered for the cost instead."""
    store = _store(lowered_to="1000")
    register = [_late_grant()]
    await _service(store, register=register).ledger_ticks(YEAR)
    row = await _row(store, register)
    notes = {n.code: n.message for n in row.notes or []}
    assert "late_grant" not in notes
    assert notes[LOWERED_FOR_COST] == ("Lowered by $500 in CampMinder for the cost; Posted follows CampMinder.")


def test_an_excess_of_a_dollar_or_less_raises_no_to_do() -> None:
    priced = type(
        "Priced",
        (),
        {
            "live": True,
            "result": type("R", (), {"cost": Decimal(2000)})(),
            "inputs": type("I", (), {"grants_applicable": [type("G", (), {"amount": Decimal(1000)})()]})(),
        },
    )()

    def todo(posted: str) -> TodoOut | None:
        return lower_award_todo(
            priced,
            Decimal(posted),
            year=YEAR,
            confirmation=None,
            cancelled=False,
            match_only=False,
            extra_amount=Decimal(0),
        )

    assert todo("1001") is None
    assert todo("1000.99") is None
    named = todo("1001.01")
    assert named is not None
    assert named.amount == 1.01


def test_a_lowered_request_leaves_the_late_grant_line() -> None:
    """The late-grant line says the award is never lowered; one that was lowered for the cost is settled."""
    lowered = IssueOut(code=LOWERED_FOR_COST, severity="warn", message="Lowered by $500")
    rows = [
        _today_row(
            "reqemma00000001",
            1000001,
            _round(1, "posted", posted=1000.0, posted_on=date(2031, 3, 9)),
            notes=[lowered],
        ),
        _today_row("reqliam00000001", 1000002, _round(1, "posted", posted=900.0, posted_on=date(2031, 3, 9))),
    ]
    register = [
        _known("fund_a", date(2031, 4, 2)),
        _known("fund_a", date(2031, 4, 2), txn=9003, request="reqliam00000001"),
    ]
    out = build_today(_inputs(rows, register=register), casework=True, finance=False)
    assert _line(out.casework, "late_outside_grant").request_ids == ["reqliam00000001"]


@pytest.mark.asyncio
async def test_the_lowering_comes_off_the_latest_posted_round_first() -> None:
    """Round 1 at 1,500 and an appeal's Round 2 at 200 are posted; a 800 grant takes the family 500 past the cost.
    The 500 comes off Round 2 first (all 200 of it), then 300 off Round 1."""
    store = _store(lowered_to=None)
    _posted(store, EMMA, 2, "200")
    seed_line(store, 9003, "200", posted=T0)
    seed_line(store, 9004, "-500", posted=APR3)
    register = [_late_grant("800")]
    assert (await _service(store, register).ledger_ticks(YEAR)).lowered == 1
    assert _lowerings(store) == [(2, Decimal(0)), (1, Decimal(1200))]
    row = await _row(store, register)
    assert (row.total_posted, row.confirmation and row.confirmation.status) == (1200.0, "confirmed")
    assert {n.code: n.message for n in row.notes or []}[LOWERED_FOR_COST].startswith("Lowered by $500 ")


def test_a_lowering_the_regular_part_cannot_hold_is_left_for_a_person() -> None:
    """A lowering never takes a lock's decision money or match: past the regular part, nothing is planned."""
    posted = SimpleNamespace(round=1, status="posted", clawed_back=False, locked=Decimal(1500), extra=Decimal(0))
    with_match = SimpleNamespace(rounds=[SimpleNamespace(**vars(posted), match=Decimal(1400))])
    assert _lowered_rounds(with_match, Decimal(500)) is None  # type: ignore[arg-type]
    assert _lowered_rounds(with_match, Decimal(100)) == [(1, Decimal(1400))]  # type: ignore[arg-type]
    with_extra = SimpleNamespace(rounds=[SimpleNamespace(**{**vars(posted), "extra": Decimal(1200)}, match=Decimal(0))])
    assert _lowered_rounds(with_extra, Decimal(500)) is None  # type: ignore[arg-type]
    unposted = SimpleNamespace(rounds=[SimpleNamespace(**{**vars(posted), "status": "needs_offer"}, match=Decimal(0))])
    assert _lowered_rounds(unposted, Decimal(500)) is None  # type: ignore[arg-type]


# --- CampMinder must once have held what is locked --------------------------------------------------------------


def _hand_ticked_late_match(store: FakeDecisionsStore, amount: str) -> None:
    """A match recorded after Round 1 posted, and its own Posted tick by hand on Apr 1, before the next sync."""
    for kind, hour, lock_source in (("match", 1, ""), ("match_post", 2, "tick")):
        store.events.append(
            DecisionEvent(
                id=f"ev{len(store.events):013d}",
                request_id=EMMA,
                round=1,
                kind=kind,  # type: ignore[arg-type]
                created=APR1 + timedelta(hours=hour),
                amount=Decimal(amount),
                effective_on=date(2027, 4, 1) if kind == "match_post" else None,
                lock_source=lock_source,
                snapshot={"fund": "camp_match"},
            )
        )


@pytest.mark.asyncio
async def test_a_hand_ticked_late_match_campminder_does_not_hold_yet_is_no_lowering() -> None:
    """Round 1's 1,500 and a 500 grant reach the cost, so a 300 match takes the family 300 past it. A sync has run
    since the match was ticked and found no match line: CampMinder is 300 below the locks by exactly the amount over,
    but it never held them, so nobody lowered anything."""
    store = _store(lowered_to=None)
    _hand_ticked_late_match(store, "300")
    register = [_late_grant("500")]
    out = await _service(store, register).ledger_ticks(YEAR)
    assert (out.lowered, _lowerings(store)) == (0, [])
    row = await _row(store, register)
    assert row.total_posted == 1800.0
    assert row.confirmation is not None
    assert (row.confirmation.status, row.confirmation.gap) == ("short", -300.0)
    assert "not_reconciled" in (row.queues or [])


@pytest.mark.asyncio
async def test_an_unrelated_reverse_and_repost_does_not_make_the_missing_match_a_lowering() -> None:
    store = _store(lowered_to=None)
    store.camp_lines.clear()
    seed_line(store, 9001, "1500", posted=T0, reversed_at=APR1)
    seed_line(store, 9002, "1500", posted=APR1)
    _hand_ticked_late_match(store, "300")
    out = await _service(store, [_late_grant("500")]).ledger_ticks(YEAR)
    assert (out.lowered, _lowerings(store)) == (0, [])


@pytest.mark.asyncio
async def test_a_reversal_and_a_lower_repost_is_taken_on_the_reposts_day() -> None:
    store = _store(lowered_to=None)
    store.camp_lines.clear()
    seed_line(store, 9001, "1500", posted=T0, reversed_at=APR1)
    seed_line(store, 9002, "1000", posted=APR3)
    assert (await _service(store, [_late_grant()]).ledger_ticks(YEAR)).lowered == 1
    assert [(e.amount, e.effective_on) for e in store.events if e.kind == "lower"] == [
        (Decimal(1000), date(2027, 4, 3))
    ]


@pytest.mark.asyncio
async def test_a_lowering_by_reversal_alone_is_dated_to_the_reversal() -> None:
    """The award sat on two lines and the registrar reversed one with no new line: CampMinder held all of it until
    Apr 3, so a past date before then still reads 1,500."""
    store = _store(lowered_to=None)
    store.camp_lines.clear()
    seed_line(store, 9001, "1000", posted=T0)
    seed_line(store, 9002, "500", posted=T0, reversed_at=APR3)
    assert (await _service(store, [_late_grant()]).ledger_ticks(YEAR)).lowered == 1
    lowering = store.events[-1]
    assert (lowering.kind, lowering.amount, lowering.effective_on) == ("lower", Decimal(1000), date(2027, 4, 3))
    store.events[-1] = replace(lowering, created=APR3 + timedelta(days=1))  # recorded by that night's sync

    def posted_as_of(day: date) -> Decimal | None:
        return fold_rounds(store.events, as_of=as_of_instant(day), posted_by=day)[EMMA][1].locked_amount

    assert posted_as_of(date(2027, 3, 20)) == Decimal(1500)
    assert posted_as_of(date(2027, 4, 2)) == Decimal(1500)
    assert posted_as_of(date(2027, 4, 3)) == Decimal(1000)


@pytest.mark.asyncio
async def test_a_reversed_line_with_no_reversal_day_dates_nothing() -> None:
    """CampMinder data is not expected to carry one: its day is unknown, so the lines that have one decide."""
    store = _store(lowered_to="1000")
    line = seed_line(store, 9005, "200", posted=T0, reversed_at=APR3 + timedelta(days=1))
    store.camp_lines[-1] = replace(line, reversal_date=None)
    assert (await _service(store, [_late_grant()]).ledger_ticks(YEAR)).lowered == 1
    assert store.events[-1].effective_on == date(2027, 4, 3)
