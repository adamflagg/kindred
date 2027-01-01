"""The Waitlist tab has no comparison while registration is live (PM-8 A).

A past waitlist can't be rebuilt for a day, so a compare year asked with ``same_point_of`` while that
season is live says the comparison is unavailable instead of offering its final. After the season it
is read as it stands ("final"), as before.
"""

from datetime import date
from typing import Any
from unittest.mock import AsyncMock, Mock

import pytest

from api.services.waitlist_service import WaitlistService
from api.utils.session_metrics import Picked
from tests.unit.api.conftest import create_mock_session

ANCHORS = {2028: "2027-11-12", 2027: "2026-11-12", 2026: "2025-11-12", 2025: "2024-11-12"}


def _repo(history_start: str | None = None) -> Mock:
    repo = Mock()
    repo.fetch_status_history_start = AsyncMock(return_value=history_start)
    repo.fetch_attendees = AsyncMock(return_value=[])
    repo.fetch_persons = AsyncMock(return_value={})
    repo.fetch_status_history = AsyncMock(return_value=[])
    repo.fetch_session_lineage_rows = AsyncMock(return_value=[])
    repo.fetch_lineage_sessions = AsyncMock(return_value=[])

    async def fetch_sessions(year: int, session_types: Any = None) -> dict[int, Any]:
        # 2026's last summer session starts 2026-07-26: the season is live until then
        return {1001: create_mock_session(1001, "Session 4", year, "main", f"{year}-07-26", f"{year}-08-08")}

    async def fetch_dates(year: int, *, strict: bool = False) -> dict[str, str]:
        return {"priority_reg_date": ANCHORS[year]} if year in ANCHORS else {}

    repo.fetch_sessions = AsyncMock(side_effect=fetch_sessions)
    repo.fetch_registration_dates = AsyncMock(side_effect=fetch_dates)
    return repo


class TestWaitlistSamePoint:
    @pytest.mark.asyncio
    async def test_live_season_has_no_comparison(self) -> None:
        result = await WaitlistService(_repo()).calculate_waitlist(2025, same_point_of=2026, today=date(2026, 3, 2))

        assert result.prior_basis == "unavailable"
        assert result.prior_unavailable_reason == "waitlist_not_rebuildable"

    @pytest.mark.asyncio
    async def test_after_the_season_compares_with_the_final(self) -> None:
        result = await WaitlistService(_repo()).calculate_waitlist(2025, same_point_of=2026, today=date(2026, 7, 26))

        assert result.prior_basis == "final"
        assert result.prior_unavailable_reason is None

    @pytest.mark.asyncio
    async def test_the_compared_years_unreadable_dates_fail_the_read(self) -> None:
        """It used to read as offers that were never recorded."""
        repo = _repo()
        dates = repo.fetch_registration_dates.side_effect

        async def fails(year: int, *, strict: bool = False) -> dict[str, str]:
            if year == 2025:
                raise RuntimeError("config unavailable")
            return dict(await dates(year))

        repo.fetch_registration_dates.side_effect = fails

        with pytest.raises(RuntimeError, match="config unavailable"):
            await WaitlistService(repo).calculate_waitlist(2025, same_point_of=2026, today=date(2026, 8, 30))

    @pytest.mark.asyncio
    async def test_unreadable_dates_say_why_there_is_no_comparison(self) -> None:
        """MG-8: not 'final': the season's dates could not be read, so nothing says it is over."""
        repo = _repo()
        dates = repo.fetch_registration_dates.side_effect

        async def fails(year: int) -> dict[str, str]:
            if year == 2026:
                raise RuntimeError("config unavailable")
            return dict(await dates(year))

        repo.fetch_registration_dates.side_effect = fails

        result = await WaitlistService(repo).calculate_waitlist(2025, same_point_of=2026, today=date(2026, 8, 30))

        assert result.prior_basis == "unavailable"
        assert result.prior_unavailable_reason == "season_dates_unreadable"

    @pytest.mark.asyncio
    async def test_a_season_with_no_dates_says_why_there_is_no_comparison(self) -> None:
        repo = _repo()

        async def fetch_dates(year: int, *, strict: bool = False) -> dict[str, str]:
            return {}

        repo.fetch_registration_dates.side_effect = fetch_dates

        result = await WaitlistService(repo).calculate_waitlist(2025, same_point_of=2026, today=date(2026, 3, 2))

        assert result.prior_basis == "unavailable"
        assert result.prior_unavailable_reason == "no_registration_anchor"

    @pytest.mark.asyncio
    async def test_a_plain_read_has_no_basis(self) -> None:
        result = await WaitlistService(_repo()).calculate_waitlist(2025)

        assert result.prior_basis is None
        assert result.prior_unavailable_reason is None


class TestOffersRecorded:
    """Accepted and Declined are read from status history, which no season before the first recorded one has.

    A season with none reads 0 accepted, which is "not recorded", not "nobody": the response says so and the
    page shows no comparison on those cards.
    """

    AFTER = date(2026, 8, 30)

    @pytest.mark.asyncio
    async def test_a_season_with_no_history_recorded_no_offers(self) -> None:
        result = await WaitlistService(_repo()).calculate_waitlist(2025, same_point_of=2026, today=self.AFTER)

        assert result.offers_recorded is False

    @pytest.mark.asyncio
    async def test_a_change_first_seen_after_the_season_ended_is_not_that_seasons_history(self) -> None:
        """One late correction to a past season's record leaves a history row dated long after its waitlist closed."""
        repo = _repo("2026-01-15 10:00:00.000Z")

        result = await WaitlistService(repo).calculate_waitlist(2025, same_point_of=2026, today=self.AFTER)

        assert result.offers_recorded is False

    @pytest.mark.asyncio
    async def test_a_season_whose_history_starts_part_way_through_its_registration_year_is_half_recorded(self) -> None:
        """History from March, registration from November: the first months of offers were never kept."""
        repo = _repo("2025-03-01 10:00:00.000Z")

        result = await WaitlistService(repo).calculate_waitlist(2025, same_point_of=2026, today=self.AFTER)

        assert result.offers_recorded is False

    @pytest.mark.asyncio
    async def test_a_season_whose_history_starts_by_its_anchor_recorded_its_offers(self) -> None:
        repo = _repo("2024-10-01 10:00:00.000Z")

        result = await WaitlistService(repo).calculate_waitlist(2025, same_point_of=2026, today=self.AFTER)

        assert result.offers_recorded is True

    @pytest.mark.asyncio
    async def test_the_next_season_after_recording_began_compares_normally(self) -> None:
        """2027 registered after history began in early 2026, so 2028 against it is a fair comparison."""
        repo = _repo("2026-02-10 10:00:00.000Z")

        result = await WaitlistService(repo).calculate_waitlist(2027, same_point_of=2028, today=date(2028, 8, 30))

        assert result.offers_recorded is True

    @pytest.mark.asyncio
    async def test_a_season_with_no_anchor_cannot_say_its_offers_were_recorded(self) -> None:
        repo = _repo("2020-01-01 10:00:00.000Z")

        async def fetch_dates(year: int, *, strict: bool = False) -> dict[str, str]:
            return {"priority_reg_date": ANCHORS[2026]} if year == 2026 else {}

        repo.fetch_registration_dates.side_effect = fetch_dates

        result = await WaitlistService(repo).calculate_waitlist(2025, same_point_of=2026, today=self.AFTER)

        assert result.offers_recorded is False

    @pytest.mark.asyncio
    async def test_a_plain_read_does_not_ask(self) -> None:
        repo = _repo()

        result = await WaitlistService(repo).calculate_waitlist(2025)

        assert result.offers_recorded is None
        repo.fetch_status_history_start.assert_not_awaited()


class TestWaitlistLengthNotRun:
    """A length a season ran no camp session of is no program there: its empty waitlist is no comparison."""

    @pytest.mark.asyncio
    async def test_a_length_the_season_did_not_run_says_so(self) -> None:
        # The one session is 13 days: a 2-week session
        result = await WaitlistService(_repo()).calculate_waitlist(2025, picked=Picked(lengths="1-week"))

        assert result.length_not_run is True

    @pytest.mark.asyncio
    async def test_a_length_it_ran_does_not(self) -> None:
        assert (
            await WaitlistService(_repo()).calculate_waitlist(2025, picked=Picked(lengths="2-week"))
        ).length_not_run is False

    @pytest.mark.asyncio
    async def test_no_length_asked_for_is_never_not_run(self) -> None:
        assert (await WaitlistService(_repo()).calculate_waitlist(2025)).length_not_run is False

    @pytest.mark.asyncio
    async def test_a_length_only_a_teen_program_ran_says_so(self) -> None:
        repo = _repo()

        async def with_teen(year: int, session_types: Any = None) -> dict[int, Any]:
            camp = create_mock_session(1001, "Session 4", year, "main", f"{year}-07-26", f"{year}-08-08")
            teen = create_mock_session(1002, "Teen program", year, "tli", f"{year}-07-26", f"{year}-08-01")
            both = {1001: camp, 1002: teen}
            return {k: v for k, v in both.items() if session_types is None or v.session_type in session_types}

        repo.fetch_sessions = AsyncMock(side_effect=with_teen)
        result = await WaitlistService(repo).calculate_waitlist(2025, picked=Picked(lengths="1-week"))
        assert (result.length_not_run, result.length_teens_only) == (True, True)
        plain = await WaitlistService(_repo()).calculate_waitlist(2025, picked=Picked(lengths="1-week"))
        assert (plain.length_not_run, plain.length_teens_only) == (True, False)
