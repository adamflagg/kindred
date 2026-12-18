"""Which Camperships seasons are done (CLOSED-SEASONS-DONE; owner ruling NG-01, CSD-7, CSD-8, 2026-10-28).

A season is DONE when it is older than the prior season N-1 of the configured season N: 2025 and before while 2027 is
the season, and 2026 too once 2028 is (the Oct 15, 2027 rollover). It is the one test for three things that must agree:

- Season > Rules' done season (`FinancialAidRulesService.season_state` delegates here);
- the sync's closed season (pocketbase/sync/year.go `isClosedSeasonFor`: older than the synced pair N, N-1);
- the closed-season gate: a done season's requests read as history (nothing pending, no working click) and the server
  refuses every write that would change them (409).

Not to be confused with Reports' `season_closed` (financial_aid_reports_service), which means "the season's money
stopped moving" (its last aided session has ended): that one would close 2026 as soon as its last session ends.

Reads and writes take the configured season differently. A WRITE reads it strictly (`configured_season_year`): a
season that can't be read is refused (503), never treated as open. A READ falls back to `default_season_year()` (the
env override, else the Oct 15 rule, never the calendar year), so a sync-status blip never fails every page.
"""

from __future__ import annotations

import os
from collections.abc import Awaitable, Callable
from datetime import date, datetime
from typing import Any, NamedTuple

from api.services.camp_calendar import (
    SEASON_ROLLOVER_DAY,
    SEASON_ROLLOVER_MONTH,
    default_season_year,
    primary_season_year,
)
from api.services.pb_read import pb_read
from bunking.financial_aid.errors import FinancialAidError
from bunking.logging_config import get_logger

logger = get_logger(__name__)

ConfiguredYear = Callable[[], Awaitable[int]]
# What a staff read is handed (`season_done` bound to the dashboard's season): None on a service means no season is
# ever done, as Rules' `configured_year=None` does (internal routes, candidate pricing, tests).
SeasonDoneRead = Callable[[int], Awaitable[bool]]


class SeasonYearUnknownError(FinancialAidError, RuntimeError):
    """The configured season couldn't be read (Review Focus 3): no `_configured_year` on the sync status and no
    CAMPMINDER_SEASON_ID. A done season is never treated as open for want of its year, so a write is refused (503)
    until it can be read; a read falls back to the Oct 15 rule instead (`season_done`)."""


class SeasonClosedError(FinancialAidError, ValueError):
    """A write to a done season (CSD-8): refused (409). There is no Unlock: a closed season's requests are history."""

    def __init__(self, year: int, configured: int) -> None:
        self.year, self.configured = year, configured
        super().__init__(
            f"{year} is closed (the dashboard's season is {configured}): its requests show as history, and nothing "
            "in it can change"
        )


async def configured_season_year(pb: Any) -> int:
    """The dashboard's configured season, strictly (spec §11.1; review minor 9). The same sync status
    `current_season_year` reads, but that one swallows every failure and guesses the calendar year, which would read a
    done season as open after the switch. Here the env var is the only fallback, and anything else raises."""
    try:
        status = await pb_read(pb.send, "/api/custom/sync/status", {"method": "GET"})
        year = int((status or {}).get("_configured_year") or 0)
    except Exception as exc:  # re-raised below as the one error the router maps
        logger.warning(f"Camperships: sync status unreadable ({exc})")
        year = 0
    if year:
        return year
    season = os.environ.get("CAMPMINDER_SEASON_ID", "")
    if season.isdigit():
        return int(season)
    raise SeasonYearUnknownError("The dashboard's season couldn't be read, so no change is accepted; try again shortly")


async def strict_synced_years(pb: Any) -> list[int]:
    """The seasons the sync keeps current (`_synced_years` on the sync status), read strictly: unlike
    lodging_cache_warm.synced_season_years, an unreadable or empty answer raises SeasonYearUnknownError and never
    falls back to a guess, because a caller uses it to refuse a request."""
    try:
        status = await pb_read(pb.send, "/api/custom/sync/status", {"method": "GET"})
        years = [int(y) for y in (status or {}).get("_synced_years") or [] if int(y)]
    except Exception as exc:  # re-raised below as the one error the router maps
        logger.warning(f"Sync status unreadable ({exc})")
        years = []
    if not years:
        raise SeasonYearUnknownError("The synced seasons couldn't be read; try again shortly")
    return years


class SeasonSetting(NamedTuple):
    """The dashboard's season and whether it is pinned (CAMPMINDER_SEASON_ID): a pinned season never rolls over on
    Oct 15, so it never closes the prior season on schedule (Decide walk #50, coordinator 12-08)."""

    year: int
    pinned: bool


async def read_season_setting(pb: Any, now: datetime) -> SeasonSetting:
    """For a READ: the sync status's season and its source (pocketbase/sync/year.go `SeasonSource`). A status that
    does not say "rule" is treated as pinned, so nothing is promised to close. An unreadable status falls back as
    `season_done` does: the env override (a pin), else the Oct 15 rule for `now`."""
    try:
        status = await pb_read(pb.send, "/api/custom/sync/status", {"method": "GET"}) or {}
        year = int(status.get("_configured_year") or 0)
    except Exception as exc:  # a read never fails for want of the status
        logger.warning(f"Camperships: sync status unreadable ({exc})")
        status, year = {}, 0
    if year:
        return SeasonSetting(year, pinned=status.get("_season_source") != "rule")
    season = os.environ.get("CAMPMINDER_SEASON_ID", "")
    if season.isdigit():
        return SeasonSetting(int(season), pinned=True)
    return SeasonSetting(primary_season_year(now), pinned=False)


# Today warns from this day until the season closes (Decide walk #50, PA-3319-4; owner ruling 2026-12-08, "B, and each
# year thereafter"): a month's notice before the Oct 15 rollover makes last season done.
CLOSE_WARNING_MONTH = 9
CLOSE_WARNING_DAY = 15


def closes_on(year: int) -> date:
    """The day `year` closes: the Oct 15 rollover after its successor's season starts (2026 closes Oct 15, 2027)."""
    return date(year + 1, SEASON_ROLLOVER_MONTH, SEASON_ROLLOVER_DAY)


def closing_season(today: date, setting: SeasonSetting) -> int | None:
    """The season this Oct 15 closes while Today warns about it (Sept 15 through Oct 14), else None. Every year alike,
    and by the season-state rule, not the calendar: the prior season N-1 of the dashboard's season N, which
    `is_season_done` turns done when N rolls over. Only a season that follows the Oct 15 rule and is today's own (N is
    `today`'s year in the window) rolls then; a pinned season, or one behind or ahead of the rule, closes nothing."""
    if not in_close_window(today) or setting.pinned or setting.year != today.year:
        return None
    return setting.year - 1


def in_close_window(today: date) -> bool:
    """Sept 15 through Oct 14: the only days a close warning can show, so the status is read on no other."""
    return (
        (CLOSE_WARNING_MONTH, CLOSE_WARNING_DAY)
        <= (today.month, today.day)
        < (
            SEASON_ROLLOVER_MONTH,
            SEASON_ROLLOVER_DAY,
        )
    )


def is_season_done(year: int, configured: int) -> bool:
    """Done: older than the prior season (N-1). The prior season stays workable for programs still running after the
    Oct 15 rollover (owner ruling 2026-10-14). The one place this test lives."""
    return year < configured - 1


async def season_done(year: int, configured_year: ConfiguredYear) -> bool:
    """For a READ: whether `year` is done. An unreadable configured season falls back to the Oct 15 rule."""
    try:
        configured = await configured_year()
    except SeasonYearUnknownError:
        configured = default_season_year()
    return is_season_done(year, configured)


async def refuse_done_season(year: int, configured_year: ConfiguredYear) -> None:
    """For a WRITE: raises SeasonClosedError for a done season, and SeasonYearUnknownError (503) when the configured
    season can't be read."""
    configured = await configured_year()
    if is_season_done(year, configured):
        raise SeasonClosedError(year, configured)
