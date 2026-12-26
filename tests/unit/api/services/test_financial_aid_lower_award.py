"""A posted award a later grant takes above the cost: the registrar's to-do (owner ruling 2026-12-16).

"We never take back an award, with one exception: a family never gets more than camp costs from all sources together.
If a grant arrives after our offer and would push the total past the cost, we lower our award by just the extra." The
registrar lowers it by hand in CampMinder; Kindred only names the amount, and the to-do clears once the lowered award
syncs. The always-on hold (award_above_cost) stays for grants known at the offer. Fictional only; figures as in
decisions_fakes: Session 2 costs 2,000, so a tier-2 family's Round 1 is 1,500."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from types import SimpleNamespace

import pytest

from api.schemas.financial_aid_decisions import GridRowOut, TodoOut
from api.services.financial_aid_cancellations import CancelEvent
from api.services.financial_aid_decisions_service import TODO_LOWER_AWARD, lower_award_todo
from api.services.financial_aid_grants_register import RegisterRow
from api.services.financial_aid_today import CASEWORK_LINES, build_today
from tests.unit.api.services.decisions_fakes import ACTOR, T0, FakeDecisionsStore, grant_row, seed_line, seed_request
from tests.unit.api.services.financial_aid_fakes import YEAR
from tests.unit.api.services.test_financial_aid_decisions_service import EMMA, _posted, _service
from tests.unit.api.services.test_financial_aid_match_final import _late_match
from tests.unit.api.services.test_financial_aid_match_intake import _priced_with, _store
from tests.unit.api.services.test_financial_aid_today import _inputs, _known, _line, _round
from tests.unit.api.services.test_financial_aid_today import _row as _today_row

APR1 = datetime(2027, 4, 1, 18, 0, tzinfo=UTC)  # after Round 1 was posted (T0, Mar 9)


def _late_grant(amount: str, **over: object) -> RegisterRow:
    """A counted outside grant that became known after Round 1 posted."""
    return replace(grant_row(EMMA, amount), recorded_on="2027-04-01", recorded_at=APR1, **over)  # type: ignore[arg-type]


async def _row(store: FakeDecisionsStore, register: list[RegisterRow]) -> GridRowOut:
    (row,) = (await _service(store, register=register).grid(YEAR)).rows
    return row


def _lower(row: GridRowOut) -> list[TodoOut]:
    return [t for t in row.todos or [] if t.code == TODO_LOWER_AWARD]


@pytest.mark.asyncio
async def test_a_late_grant_that_takes_the_posted_award_above_the_cost_names_the_amount_to_lower() -> None:
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    _posted(store, EMMA, 1, "1500")
    row = await _row(store, [_late_grant("1000")])
    (todo,) = _lower(row)
    assert todo.amount == 500.0
    assert todo.message == (
        "The posted award and outside grants are $500 over the cost. Lower the award by $500 in CampMinder; "
        "this clears after the next sync."
    )
    # Nothing is taken back here: the posted figure stands, and no hold is raised on a posted award.
    assert row.total_posted == 1500.0
    assert "award_above_cost" not in {h.code for h in row.holds}


@pytest.mark.asyncio
async def test_a_late_grant_that_keeps_the_family_within_the_cost_raises_nothing() -> None:
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    _posted(store, EMMA, 1, "1500")
    assert _lower(await _row(store, [_late_grant("500")])) == []  # exactly the cost


@pytest.mark.asyncio
async def test_an_unposted_award_gets_no_to_do_since_the_hold_and_the_pricing_cover_it() -> None:
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    assert _lower(await _row(store, [_late_grant("1000")])) == []


@pytest.mark.asyncio
async def test_a_grant_from_a_fund_that_pays_last_never_asks_to_lower_the_award() -> None:
    """D143: a fund that pays last pays what the award leaves, and its first line is posted at the full price; it is
    the one that comes down, never the camp's award."""
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    _posted(store, EMMA, 1, "1500")
    assert _lower(await _row(store, [_late_grant("2000", pays_after_camp_aid=True)])) == []


@pytest.mark.asyncio
async def test_a_cancelled_request_gets_no_to_do() -> None:
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    _posted(store, EMMA, 1, "1500")
    store.cancel_events.append(
        CancelEvent("can000000000001", EMMA, "cancel", T0, reason="not_known", in_kindred=True, actor=ACTOR)
    )
    assert _lower(await _row(store, [_late_grant("1000")])) == []


@pytest.mark.asyncio
async def test_it_clears_once_campminder_holds_the_lowered_award() -> None:
    """The registrar lowers the award in CampMinder; after the next sync CampMinder holds $1,000, so the family's aid
    and grants come to the cost and the to-do is gone. Before then, with CampMinder holding the full award, it stays."""
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    _posted(store, EMMA, 1, "1500")
    store.synced_at = T0 + timedelta(hours=16)
    seed_line(store, 9001, "1500", posted=T0)
    assert [t.amount for t in _lower(await _row(store, [_late_grant("1000")]))] == [500.0]

    lowered = FakeDecisionsStore()
    seed_request(lowered, EMMA)
    _posted(lowered, EMMA, 1, "1500")
    lowered.synced_at = APR1 + timedelta(days=1)
    seed_line(lowered, 9001, "1500", posted=T0)
    seed_line(lowered, 9002, "-500", posted=APR1 + timedelta(hours=2))
    assert _lower(await _row(lowered, [_late_grant("1000")])) == []


@pytest.mark.asyncio
async def test_the_old_late_grant_note_gives_way_to_the_to_do_so_the_card_says_one_thing() -> None:
    """Coordinator ruling on Q2: "not taken off Round 1" (the calculator's late_grant note) contradicts "lower the
    award", so a row carrying the to-do leaves that note out. A late grant that keeps the family within the cost still
    gets it: there the offer does stand."""
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    _posted(store, EMMA, 1, "1500")
    within = await _row(store, [_late_grant("500")])
    assert "late_grant" in {n.code for n in within.notes or []}
    over = await _row(store, [_late_grant("1000")])
    assert _lower(over)
    assert "late_grant" not in {n.code for n in over.notes or []}


def test_a_match_only_request_has_no_regular_award_to_lower() -> None:
    """Review Focus 3: a match-only request's only money is the match, so there is no regular award to lower. The same
    figures on a regular request would ask for 500."""
    priced = SimpleNamespace(
        live=True,
        result=SimpleNamespace(cost=Decimal(2000)),
        inputs=SimpleNamespace(grants_applicable=[SimpleNamespace(amount=Decimal(1000))]),
    )

    def lower(*, match_only: bool) -> TodoOut | None:
        return lower_award_todo(
            priced,  # type: ignore[arg-type]
            Decimal(1500),
            year=YEAR,
            confirmation=None,
            cancelled=False,
            match_only=match_only,
            extra_amount=Decimal(0),
        )

    regular = lower(match_only=False)
    assert regular is not None
    assert regular.amount == 500.0
    assert lower(match_only=True) is None


def test_a_season_before_the_ledger_ticks_gets_no_to_do() -> None:
    """Before FIRST_TICKED_SEASON the ledger never confirms Posted or reads a lowering (SP10b Decision 9), so a to-do
    saying it "clears after the next sync" could never clear: a closed season's reproduced locks raise none."""
    priced = SimpleNamespace(
        live=True,
        result=SimpleNamespace(cost=Decimal(2000)),
        inputs=SimpleNamespace(grants_applicable=[SimpleNamespace(amount=Decimal(1000))]),
    )

    def lower(year: int) -> TodoOut | None:
        return lower_award_todo(
            priced,  # type: ignore[arg-type]
            Decimal(1500),
            year=year,
            confirmation=None,
            cancelled=False,
            match_only=False,
            extra_amount=Decimal(0),
        )

    assert lower(YEAR - 1) is None
    ticked = lower(YEAR)
    assert ticked is not None
    assert ticked.amount == 500.0


@pytest.mark.asyncio
async def test_an_outside_ohc_grant_beside_the_match_never_asks_to_lower_the_award() -> None:
    """N12: an outside One Happy Camper grant beside the match is left out of the counted grants (that combination
    should not exist; it has its own to-do), so it cannot push the award past the cost. The same grant from any other
    outside fund would."""

    def first(rows: list[GridRowOut]) -> GridRowOut:
        return next(r for r in rows if r.request_id == EMMA)

    store = _store()
    _late_match(store)
    ohc = first(
        (
            await _priced_with(
                [_late_grant("1000", aid_form_question="one_happy_camper", grantor_key="ohc_outside")], store
            ).grid(YEAR)
        ).rows
    )
    assert ohc.ohc_both is True
    assert _lower(ohc) == []
    other = first((await _priced_with([_late_grant("1000")], store).grid(YEAR)).rows)
    assert [t.amount for t in _lower(other)] == [500.0]


# --- Today ----------------------------------------------------------------------------------------------------------


def test_today_lists_the_requests_whose_award_to_lower_and_names_their_households() -> None:
    todo = TodoOut(code=TODO_LOWER_AWARD, message="Lower the award by $500", amount=500.0)
    over = _today_row(
        "reqemma00000001",
        1000001,
        _round(1, "posted", decided=5000.0, posted=5000.0, posted_on=date(2031, 3, 1)),
        family_name="Johnson",
        camper_name="Emma Johnson",
        todos=[todo],
    )
    plain = _today_row("reqliam00000001", 1000002, _round(1, "posted", decided=1500.0, posted=1500.0))
    out = build_today(_inputs([over, plain]), casework=True, finance=False)
    line = _line(out.casework, "lower_award")
    assert (line.families, line.items, line.request_ids, line.amount) == (1, 1, ["reqemma00000001"], 500.0)
    assert [n.label for n in line.next_up] == ["Emma Johnson"]


def test_the_lower_award_line_sits_with_the_other_grant_lines() -> None:
    assert CASEWORK_LINES.index("lower_award") == CASEWORK_LINES.index("late_outside_grant") + 1


def test_a_request_to_lower_leaves_the_late_grant_line_so_it_sits_on_one_line() -> None:
    """Coordinator ruling on Q3: the late-grant line assumes the award is never lowered, so a request whose late grant
    took it past the cost is on Over the cost only. A late grant that keeps the family within the cost stays there."""
    todo = TodoOut(code=TODO_LOWER_AWARD, message="Lower the award by $500", amount=500.0)
    rows = [
        _today_row(
            "reqemma00000001",
            1000001,
            _round(1, "posted", posted=1500.0, posted_on=date(2031, 3, 9)),
            todos=[todo],
        ),
        _today_row("reqliam00000001", 1000002, _round(1, "posted", posted=900.0, posted_on=date(2031, 3, 9))),
    ]
    register = [
        _known("fund_a", date(2031, 4, 2)),
        _known("fund_a", date(2031, 4, 2), txn=9003, request="reqliam00000001"),
    ]
    out = build_today(_inputs(rows, register=register), casework=True, finance=False)
    assert _line(out.casework, "late_outside_grant").request_ids == ["reqliam00000001"]
    assert _line(out.casework, "lower_award").request_ids == ["reqemma00000001"]
