"""A season whose awards were never recorded request by request (owner 232, RULED 2026-12-27; every season through
2025): Statistics and Rounds & budget send nothing where a $0 would be untrue, and say so with `awards_recorded`.
What families asked, how many applied and how many cancelled was recorded, so it stays. Fictional only."""

from __future__ import annotations

from dataclasses import replace

import pytest

from tests.unit.api.services.decisions_fakes import FakeDecisionsStore
from tests.unit.api.services.reports_fakes import report_season
from tests.unit.api.services.test_financial_aid_reports_service import _service

pytestmark = pytest.mark.asyncio

OLD, YEAR = 2025, 2027


def _store(year: int = OLD, *, posted: bool = False) -> FakeDecisionsStore:
    """Emma and Liam applied in `year`; `posted` keeps Emma's posted Round 1, as a season from 2026 on has."""
    store = report_season()
    store.applications = [replace(a, year=year) for a in store.applications]
    store.requests = {rid: replace(r, year=year) for rid, r in store.requests.items()}
    if not posted:
        store.events.clear()
    return store


@pytest.mark.parametrize("round_", [1, None])
async def test_statistics_sends_no_award_figure_for_a_season_with_none_recorded(round_: int | None) -> None:
    out = await _service(_store()).statistics(OLD, round_=round_)  # type: ignore[arg-type]
    assert out.awards_recorded is False
    for row in [*out.rows, out.total]:
        assert (row.amount, row.awarded, row.awarded_count, row.decided, row.decided_count) == (None,) * 5
        assert (row.average_award, row.pct_of_ask, row.pct_of_ask_with_grants) == (None, None, None)
    assert (out.total.apps, out.total.asks, out.total.asked) == (2, 2, 4000.0)
    for tier in out.tier_appeals:
        assert (tier.appeals, tier.round3_awarded, tier.appeal_rate) == (None, None, None)
    assert out.tier_appeals[-1].round1_apps == 2
    for pool in out.outcomes:
        assert (pool.accepted, pool.accepted_amount, pool.appealed, pool.appealed_asked, pool.waiting) == (None,) * 5


@pytest.mark.parametrize("round_", [2, 3])
async def test_who_asked_in_a_later_round_was_not_recorded_either(round_: int) -> None:
    total = (await _service(_store()).statistics(OLD, round_=round_)).total  # type: ignore[arg-type]
    assert (total.asks, total.asked, total.asked_as_typed, total.average_ask, total.live_asked) == (None,) * 5
    assert total.apps is None  # a later round's population is who asked in it


async def test_the_session_rows_keep_round_1s_asks_and_send_no_award() -> None:
    out = await _service(_store()).programs(OLD)
    assert out.awards_recorded is False
    for row in [out.total, *(g.subtotal for g in out.pools), *(s for g in out.pools for s in g.sessions)]:
        assert (row.round1.awarded, row.round1.awarded_count, row.round1.average_award) == (None, None, None)
        assert (row.round1.pct_awarded, row.total_awarded) == (None, None)
        for later in (row.round2, row.round3):
            assert set(later.model_dump().values()) == {None}
    assert (out.total.round1.apps, out.total.round1.asks, out.total.round1.requested) == (2, 2, 4000.0)


async def test_rounds_and_budget_sends_no_committed_money_and_nothing_still_to_come() -> None:
    out = await _service(_store())._decisions.budget(OLD)
    assert out.awards_recorded is False
    money = ("posted", "accepted", "needs_offer", "pending_approval", "committed", "unconfirmed")
    for pool in [*out.pools, out.total]:
        for cell in [pool.total, *pool.rounds]:
            assert {getattr(cell, name) for name in money} == {None}
            assert (cell.needs_offer_count, cell.pending_approval_count) == (None, None)
        assert pool.total.remaining is None
        assert set(pool.demand.model_dump().values()) == {None}
        assert (pool.below.held_asked, pool.decision_types) == (None, [])
        assert pool.below.held is not None
        assert pool.below.outside_grants is not None
    assert out.total.total.allocated == 500000.0
    for line in out.strip:
        assert (line.needs_offer, line.posted, line.accepted, line.pending_approval) == (None,) * 4
        assert line.held is not None


async def test_remaining_is_unknown_where_what_was_given_is() -> None:
    out = await _service(_store())._decisions.remaining(OLD)
    assert out.total is None
    assert out.pools
    assert {p.remaining for p in out.pools} == {None}


@pytest.mark.parametrize("year", [2026, YEAR])
async def test_a_season_from_2026_on_is_never_touched_even_before_its_first_award(year: int) -> None:
    """A new season starts at a true $0: nothing has been given yet."""
    service = _service(_store(year))
    stats, programs = await service.statistics(year), await service.programs(year)
    budget = await service._decisions.budget(year)
    assert (stats.awards_recorded, programs.awards_recorded, budget.awards_recorded) == (True, True, True)
    assert (stats.total.awarded, programs.total.total_awarded, budget.total.total.posted) == (0.0, 0.0, 0.0)


async def test_an_older_season_with_a_posted_round_shows_its_figures() -> None:
    service = _service(_store(posted=True))
    stats = await service.statistics(OLD)
    assert (stats.awards_recorded, stats.total.awarded) == (True, 1500.0)
    assert (await service._decisions.budget(OLD)).awards_recorded is True
