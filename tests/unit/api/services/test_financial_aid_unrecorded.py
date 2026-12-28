"""A season whose awards were never recorded request by request (owner 232, RULED 2026-12-27; every season through
2025): Statistics and Rounds & budget send nothing where a $0 would be untrue, and say so with `awards_recorded`.
What families asked, how many applied and how many cancelled was recorded in 2025, so it stays; no request of an earlier
season is in Kindred, so there it is unknown too, never 0 (owner 267, RULED 2026-12-27). Fictional only."""

from __future__ import annotations

from dataclasses import replace
from datetime import date

import pytest

from tests.unit.api.services.decisions_fakes import FakeDecisionsStore
from tests.unit.api.services.reports_fakes import report_season
from tests.unit.api.services.test_financial_aid_closed_season_reads import _done, _today
from tests.unit.api.services.test_financial_aid_development_service import _development
from tests.unit.api.services.test_financial_aid_development_service import _service as _development_service
from tests.unit.api.services.test_financial_aid_reports_service import _service

pytestmark = pytest.mark.asyncio

OLD, YEAR = 2025, 2027


def _empty(year: int) -> FakeDecisionsStore:
    """A season with no request at all in Kindred, as every one before 2025."""
    store = _store(year)
    store.applications = []
    store.requests = {}
    return store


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
        # A request with no decision recorded is not a request that waits for one (owner 267)
        assert (pool.below.held, pool.below.held_asked, pool.decision_types) == (None, None, [])
        assert pool.below.outside_grants is not None
    assert out.total.total.allocated == 500000.0
    for line in out.strip:
        assert (line.needs_offer, line.posted, line.accepted, line.pending_approval) == (None,) * 4
        assert line.held is None


async def test_remaining_is_unknown_where_what_was_given_is() -> None:
    out = await _service(_store())._decisions.remaining(OLD)
    assert out.total is None
    assert out.pools
    assert {p.remaining for p in out.pools} == {None}


@pytest.mark.parametrize("round_", [1, 2, 3, None])
async def test_a_season_with_no_request_in_kindred_sends_no_count_of_who_applied(round_: int | None) -> None:
    out = await _service(_empty(2023)).statistics(2023, round_=round_)  # type: ignore[arg-type]
    total = out.total
    assert (total.apps, total.asks, total.cancelled, out.cancelled_applicants) == (None,) * 4
    assert (total.asked, total.asked_as_typed, total.average_ask, total.live_asked, total.grants) == (None,) * 5
    assert {row.round1_apps for row in out.tier_appeals} == {None}


async def test_the_session_rows_of_a_season_with_no_request_in_kindred_are_empty() -> None:
    out = await _service(_empty(2023)).programs(2023)
    assert set(out.total.round1.model_dump().values()) == {None}


async def test_nobody_cancelled_stays_a_true_zero_where_the_requests_were_recorded() -> None:
    out = await _service(_store()).statistics(OLD)
    assert (out.total.cancelled, out.cancelled_applicants) == (0, 0)


async def test_an_award_table_no_request_uses_stays_a_true_zero_where_the_requests_were_recorded() -> None:
    """The season's requests decide, never the ones a chip leaves."""
    total = (await _service(_store()).statistics(OLD, table="teen")).total
    assert (total.apps, total.asked) == (0, 0.0)


async def test_a_past_date_before_the_first_request_never_says_the_seasons_requests_were_not_recorded() -> None:
    """2025's requests are in Kindred: a day before they were entered counts none of them, a true zero for that day."""
    service, day = _service(_store()), date(2027, 1, 1)
    stats = await service.statistics(OLD, as_of=day)
    assert (stats.total.apps, stats.total.asked, stats.cancelled_applicants) == (0, 0.0, 0)
    assert stats.tier_appeals[-1].round1_apps == 0
    assert (await service.programs(OLD, as_of=day)).total.round1.apps == 0


async def test_a_past_date_of_a_season_with_no_request_in_kindred_is_unknown_too() -> None:
    service, day = _service(_empty(2023)), date(2027, 1, 1)
    assert (await service.statistics(2023, as_of=day)).cancelled_applicants is None
    assert (await service.programs(2023, as_of=day)).total.round1.apps is None


@pytest.mark.parametrize("year", [2026, YEAR])
async def test_a_season_from_2026_on_with_no_request_yet_reads_true_zeros(year: int) -> None:
    service = _service(_empty(year))
    stats, programs = await service.statistics(year), await service.programs(year)
    assert (stats.total.apps, stats.total.asked, stats.total.cancelled) == (0, 0.0, 0)
    assert (stats.tier_appeals[-1].round1_apps, programs.total.round1.apps) == (0, 0)
    held = (await service._decisions.budget(year)).total.below.held
    assert held is not None
    assert (held.families, held.requests) == (0, 0)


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


async def test_development_sends_no_count_of_who_was_helped_where_no_award_was_recorded() -> None:
    out = await _development_service(_development(), store=_store()).development(OLD)
    assert (out.campers_helped, out.families_helped) == (None, None)


async def test_development_never_counts_who_was_helped_before_2026_even_with_a_round_posted_after_all() -> None:
    """The count is made of a season's own column, which starts in 2026."""
    out = await _development_service(_development(), store=_store(posted=True)).development(OLD)
    assert (out.campers_helped, out.families_helped) == (None, None)


@pytest.mark.parametrize("year", [2026, YEAR])
async def test_developments_count_of_who_was_helped_starts_at_a_true_zero_from_2026_on(year: int) -> None:
    out = await _development_service(_development(), store=_empty(year)).development(year)
    assert (out.campers_helped, out.families_helped) == (0, 0)


@pytest.mark.parametrize(("year", "recorded"), [(2023, False), (OLD, False), (2026, True), (YEAR, True)])
async def test_a_closed_seasons_today_says_whether_its_awards_were_recorded(year: int, recorded: bool) -> None:
    out = await _today(_empty(year), season_done=_done).read(year, casework=True, finance=True, view=True)
    assert out.awards_recorded is recorded


async def test_todays_development_page_prices_no_season_and_says_nothing_of_its_awards() -> None:
    out = await _today(_empty(OLD), season_done=_done).read(OLD, casework=False, finance=False, development=True)
    assert out.awards_recorded is True


@pytest.mark.parametrize(("year", "recorded"), [(2023, False), (2026, True), (YEAR, True)])
async def test_the_requests_list_says_whether_an_empty_season_was_never_recorded(year: int, recorded: bool) -> None:
    """Owner 286, RULED 2026-12-28: an empty list of 2018 to 2024 is unknown; a new season's is a true zero."""
    out = await _service(_empty(year))._decisions.grid(year)
    assert (out.rows, out.requests_recorded) == ([], recorded)


async def test_the_requests_list_of_2025_was_recorded_on_a_day_before_its_first_request_too() -> None:
    decisions = _service(_store())._decisions
    assert (await decisions.grid(OLD)).requests_recorded is True
    past = await decisions.grid(OLD, as_of=date(2027, 1, 1))
    assert (past.rows, past.requests_recorded) == ([], True)


async def test_the_requests_list_of_a_past_date_of_a_season_never_recorded_says_so_too() -> None:
    out = await _service(_empty(2023))._decisions.grid(2023, as_of=date(2027, 1, 1))
    assert out.requests_recorded is False
