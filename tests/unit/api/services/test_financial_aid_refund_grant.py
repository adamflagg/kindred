"""A full-cost partner grant on a camper who didn't attend: the registrar's refund to-do (owner ruling 2026-12-21,
"build the refund todo though").

A full-cost award type's partner pays the camp per camper who attends. Under its award letter, when that camper does
not attend (cancelled, withdrawn, or no longer in the session the grant paid for), the camp refunds the partner by
October 30 of the season. Staff miss it, so the request carries a to-do until the partner's line on the camper is
reversed or offset in CampMinder. Who pays: the type's key is its fund's key, as Development's reports read it.

Fictional only: the fictional rules hold `full_cost_program` (Round 1, full_cost kind, label "Full-cost program").
Figures as decisions_fakes: Session 2 costs 2,000."""

from __future__ import annotations

from dataclasses import replace
from datetime import date

import pytest

from api.schemas.financial_aid_decisions import GridRowOut, TodoOut
from api.services.financial_aid_decisions_service import TODO_REFUND_GRANT, refund_grant_todo
from api.services.financial_aid_grants_register import RegisterRow
from api.services.financial_aid_today import CASEWORK_LINES, build_today
from tests.unit.api.services.decisions_fakes import EMMA, FakeDecisionsStore, grant_row, seed_request
from tests.unit.api.services.financial_aid_fakes import SESSIONS, YEAR
from tests.unit.api.services.test_financial_aid_decisions_service import _service
from tests.unit.api.services.test_financial_aid_today import _inputs, _line, _round
from tests.unit.api.services.test_financial_aid_today import _row as _today_row

FUND = "full_cost_program"  # the full-cost award type's key, which is its fund's key (who pays)


def _partner_line(amount: str = "1500", **over: object) -> RegisterRow:
    """The partner's CampMinder line on Emma's Session 2, from the fund behind the full-cost award type."""
    return replace(grant_row(EMMA, amount), grantor_key=FUND, source_key="full-cost program", **over)  # type: ignore[arg-type]


async def _row(store: FakeDecisionsStore, register: list[RegisterRow]) -> GridRowOut:
    (row,) = (await _service(store, register=register).grid(YEAR)).rows
    return row


def _refund(row: GridRowOut) -> list[TodoOut]:
    return [t for t in row.todos or [] if t.code == TODO_REFUND_GRANT]


def _emma() -> FakeDecisionsStore:
    store = FakeDecisionsStore()
    seed_request(store, EMMA)
    return store


@pytest.mark.asyncio
async def test_a_camper_who_did_not_attend_with_the_partners_line_still_on_gets_a_refund_to_do() -> None:
    row = await _row(_emma(), [_partner_line("1500", cancelled=True)])
    (todo,) = _refund(row)
    assert todo.amount == 1500.0
    assert todo.message == (
        f"Refund Full-cost program by Oct 30, {YEAR}: {row.camper_name} didn't attend Session 2 (or left early), and "
        "Full-cost program paid $1,500 for it. Once it is refunded, reverse or offset that line in CampMinder; this "
        "clears after the next sync."
    )


@pytest.mark.asyncio
async def test_a_camper_who_attends_gets_no_refund_to_do() -> None:
    assert _refund(await _row(_emma(), [_partner_line("1500")])) == []


@pytest.mark.asyncio
async def test_it_clears_once_the_line_is_reversed_in_campminder() -> None:
    reversed_line = _partner_line("1500", cancelled=True, is_reversed=True, counts=False, requests=())
    assert _refund(await _row(_emma(), [reversed_line])) == []


def _offset(amount: str) -> RegisterRow:
    """A refund CampMinder posts as a line of the fund's own description the other way. It is given no share here:
    pricing never takes a negative grant (GrantInput), and the refund reads the camper's lines, not the shares."""
    return _partner_line(amount, cancelled=True, transaction_cm_id=9002, requests=())


@pytest.mark.asyncio
async def test_it_clears_once_a_refund_line_offsets_it_and_names_only_what_is_left_before_then() -> None:
    paid = _partner_line("1500", cancelled=True)
    full = _offset("-1500")
    assert _refund(await _row(_emma(), [paid, full])) == []
    part = _offset("-500")
    assert [t.amount for t in _refund(await _row(_emma(), [paid, part]))] == [1000.0]


@pytest.mark.asyncio
async def test_a_dollar_or_less_left_on_raises_nothing() -> None:
    paid = _partner_line("1500", cancelled=True)
    near = _offset("-1499.25")
    assert _refund(await _row(_emma(), [paid, near])) == []


@pytest.mark.asyncio
async def test_a_grant_from_any_other_fund_raises_no_refund_to_do() -> None:
    """Only the fund behind a full-cost award type pays per camper who attends; another outside grant on a camper who
    cancelled is To reverse's or the funder's own business, not this letter's refund."""
    other = replace(grant_row(EMMA, "1500"), cancelled=True)  # regional_fund: no award type of that key
    assert _refund(await _row(_emma(), [other])) == []


@pytest.mark.asyncio
async def test_a_commitment_alone_raises_nothing_since_no_money_sits_on_the_camper() -> None:
    commitment = _partner_line("1500", cancelled=True, kind="commitment", transaction_cm_id=0, commitment_id="c1")
    assert _refund(await _row(_emma(), [commitment])) == []


@pytest.mark.asyncio
async def test_the_partners_line_on_another_session_of_the_camper_raises_nothing_here() -> None:
    elsewhere = _partner_line("1500", cancelled=True, session_cm_id=1000104, requests=())
    assert _refund(await _row(_emma(), [elsewhere])) == []


@pytest.mark.asyncio
async def test_a_line_on_the_camper_with_no_session_counts_for_their_summer_request() -> None:
    """CampMinder may post the line on the person with no session: it is for their summer, and the register calls it
    cancelled only when every summer enrollment is cancelled or withdrawn."""
    no_session = _partner_line("1500", cancelled=True, session_cm_id=0)
    assert [t.amount for t in _refund(await _row(_emma(), [no_session]))] == [1500.0]


@pytest.mark.asyncio
async def test_a_request_the_family_withdrew_still_carries_it_since_the_money_is_still_on_the_camper() -> None:
    """The register shares a grant only with live requests; the refund reads the camper's lines, so a withdrawn aid
    request (the camper cancelled and the family withdrew the ask) still says to refund."""
    store = FakeDecisionsStore()
    seed_request(store, EMMA, status="withdrawn")
    unshared = _partner_line("1500", cancelled=True, requests=())
    assert [t.amount for t in _refund(await _row(store, [unshared]))] == [1500.0]


def test_a_season_before_award_types_are_marked_raises_nothing() -> None:
    """2026's full-cost money came with its decision-year load and its season is closed: the to-do starts in 2027."""
    request = seed_request(FakeDecisionsStore(), EMMA)
    funds = {FUND: "Full-cost program"}

    def todo(year: int) -> TodoOut | None:
        return refund_grant_todo(
            replace(request, year=year), SESSIONS[0], [_partner_line("1500", cancelled=True)], funds, "Emma Johnson"
        )

    assert todo(YEAR - 1) is None
    found = todo(YEAR)
    assert found is not None
    assert found.amount == 1500.0


# --- Today ----------------------------------------------------------------------------------------------------------


def _refund_row(request_id: str, household: int, amount: float, camper: str) -> GridRowOut:
    todo = TodoOut(code=TODO_REFUND_GRANT, message="Refund Full-cost program by Oct 30", amount=amount)
    return _today_row(
        request_id,
        household,
        _round(1, "posted", decided=500.0, posted=500.0, posted_on=date(2031, 3, 1)),
        camper_name=camper,
        todos=[todo],
    )


def test_today_lists_the_requests_to_refund_with_the_total_and_names_their_households() -> None:
    rows = [
        _refund_row("reqemma00000001", 1000001, 1500.0, "Emma Johnson"),
        _refund_row("reqliam00000001", 1000002, 1000.0, "Liam Garcia"),
        _today_row("reqnoah00000001", 1000003, _round(1, "posted", decided=900.0, posted=900.0)),
    ]
    line = _line(build_today(_inputs(rows), casework=True, finance=False).casework, "refund_grant")
    assert (line.families, line.items, line.amount) == (2, 2, 2500.0)
    assert line.request_ids == ["reqemma00000001", "reqliam00000001"]
    assert [n.label for n in line.next_up] == ["Emma Johnson", "Liam Garcia"]
    assert line.overdue is False


def test_the_refund_line_is_overdue_once_the_seasons_october_30_has_passed() -> None:
    rows = [_refund_row("reqemma00000001", 1000001, 1500.0, "Emma Johnson")]
    on_time = _inputs(rows, today=date(2031, 10, 30))
    late = _inputs(rows, today=date(2031, 10, 31))
    assert _line(build_today(on_time, casework=True, finance=False).casework, "refund_grant").overdue is False
    assert _line(build_today(late, casework=True, finance=False).casework, "refund_grant").overdue is True


def test_the_refund_line_sits_after_to_reverse_the_other_money_owed_back_on_a_cancellation() -> None:
    assert CASEWORK_LINES.index("refund_grant") == CASEWORK_LINES.index("to_reverse") + 1
