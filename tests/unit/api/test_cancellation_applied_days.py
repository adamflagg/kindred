"""Cancellations counts days from the day a family APPLIED, by the rule Day 1 and Velocity read (``applications.py``).

CampMinder's bulk cancellations of 2020 and 2021 wrote their own day over the day applied, so the page said 0 days to
cancellation and put everyone in the month camp cancelled them (owner, 2026-12-26: repair both).
"""

from typing import Any

import pytest

from api.schemas.metrics import CancellationMetricsResponse
from api.services.cancellation_service import CancellationService
from tests.unit.api.test_velocity_enrolled import CAMP, S1, S2, _app, _on, _repo

CANCELLED = 32
YEAR = 2026  # opened 2025-11-12


async def _page(
    records: list[Any],
    *,
    charges: dict[tuple[int, int], int] | None = None,
    forms: dict[int, list[str]] | None = None,
    sent_in: dict[tuple[int, int], str] | None = None,
) -> CancellationMetricsResponse:
    repo = _repo({YEAR: records}, {YEAR: charges or {}})
    repo.fetch_status_history.return_value = []
    repo.fetch_application_times.return_value = forms or {}
    repo.fetch_sent_in_times.return_value = sent_in or {}
    return await CancellationService(repo).calculate_cancellations(YEAR, CAMP)


def _months(page: CancellationMetricsResponse) -> dict[str, int]:
    return {row.month: row.count for row in page.by_registration_month}


@pytest.mark.asyncio
class TestTheDayApplied:
    async def test_a_bulk_cancellation_that_overwrote_it_counts_from_the_first_charge(self) -> None:
        page = await _page([_app(1, 190, 190, year=YEAR, status_id=CANCELLED)], charges={(1, S1): 10})
        assert (page.avg_days_to_cancellation, page.median_days_to_cancellation) == (180, 180)
        assert {b.label: b.count for b in page.time_to_cancellation_buckets if b.count} == {"180+ days": 1}
        assert _months(page) == {"Nov 2025": 1}

    async def test_only_that_sessions_own_charge_counts(self) -> None:
        page = await _page([_app(1, 190, 190, year=YEAR, status_id=CANCELLED)], charges={(1, S2): 10})
        assert page.median_days_to_cancellation == 0

    async def test_a_charge_after_the_day_applied_changes_nothing(self) -> None:
        """Every other season: approved, and charged, a few days after applying."""
        page = await _page([_app(1, 20, 60, year=YEAR, status_id=CANCELLED)], charges={(1, S1): 25})
        assert page.median_days_to_cancellation == 40
        assert _months(page) == {"Dec 2025": 1}

    async def test_a_bulk_approval_that_overwrote_it_counts_from_the_registration_form(self) -> None:
        form = f"{_on(18, YEAR)} 20:00:00.000Z"  # 2025-11-30; CampMinder says two days later
        page = await _page([_app(1, 20, 60, year=YEAR, status_id=CANCELLED)], forms={1: [form]})
        assert page.median_days_to_cancellation == 42
        assert _months(page) == {"Nov 2025": 1}

    async def test_a_failed_read_of_the_charges_is_an_error_and_not_0_days(self) -> None:
        repo = _repo({YEAR: [_app(1, 190, 190, year=YEAR, status_id=CANCELLED)]})
        repo.fetch_status_history.return_value = []
        repo.fetch_first_charges.side_effect = RuntimeError("charges unavailable")
        with pytest.raises(RuntimeError, match="charges unavailable"):
            await CancellationService(repo).calculate_cancellations(YEAR, CAMP)


@pytest.mark.asyncio
class TestASeasonSyncedLive:
    """The sync's first sight of a record is the clock, and whether it ran in time is asked of the whole season."""

    async def test_an_enrolled_camper_alone_says_the_sync_was_running(self) -> None:
        left, stayed = _app(1, 20, 60, year=YEAR, status_id=CANCELLED), _app(2, 0, year=YEAR)
        left.created = f"{_on(18, YEAR)} 20:00:00.000Z"
        stayed.created = f"{_on(-5, YEAR)} 20:00:00.000Z"
        page = await _page([left, stayed])
        assert page.median_days_to_cancellation == 42

    async def test_a_form_seen_unfinished_counts_from_when_it_was_sent_in(self) -> None:
        left, stayed = _app(1, 2, 60, year=YEAR, status_id=CANCELLED), _app(2, 0, year=YEAR)
        left.created = f"{_on(2, YEAR)} 20:00:00.000Z"
        stayed.created = f"{_on(-5, YEAR)} 20:00:00.000Z"
        page = await _page([left, stayed], sent_in={(1, S1): f"{_on(20, YEAR)} 20:00:00.000Z"})
        assert page.median_days_to_cancellation == 40
        assert _months(page) == {"Dec 2025": 1}
