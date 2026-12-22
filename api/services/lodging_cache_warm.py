"""Keep the weekend year cache warm, and clear it only when its data changed.

kindred#2803. A cold weekend page costs ~2 s and a warm one ~0.1 s, and the
page used to be cold most of the time (measured 2026-09-23 on a copy of the
production snapshot):

* every completed sync cleared the whole cache -- including the HOURLY
  `bunk_assignments` sync, which writes nothing the cache holds;
* nothing re-filled it until a staff member's click paid for the re-read;
* the cache expired after 15 minutes, while the browser keeps its copy for 30.

Three changes, each here:

1. `sync_invalidates_lodging_cache` -- a completion clears the cache only when
   that sync writes a table some cached read depends on. The two halves of
   that question are both declared rather than guessed: each read's tables on
   its `@cached_by_year(tables=...)`, each sync's tables in
   `api/constants/sync_job_writes.py`. An unknown sync, or no sync named at
   all, still clears -- the fail-safe is the old behaviour.
2. `warm_lodging_year` -- after every clear, re-read everything a weekend page
   would, in the background, so the next click finds it cached.
3. `refresh_lodging_cache_forever` -- on startup, and then every backstop
   interval (six hours, LODGING_CACHE_BACKSTOP_SECONDS): clear and warm. An
   expiry is a clear like any other, so it is followed by a warm too.
   A sync no longer depends on a watching browser to be picked up -- the Go
   orchestrator calls the invalidate endpoint after every job that may have
   written (an hourly-job run that wrote nothing skips it) -- so the timer is
   now only the backstop for a call that failed (logged as a PocketBase WARN); what the refresher changes
   is that the re-read no longer happens on somebody's click.

A warm racing a sync cannot re-cache pre-sync data: `LodgingYearCache.set`
drops a value whose fetch began before the latest clear.
"""

from __future__ import annotations

import asyncio
import os
from collections.abc import Awaitable, Callable
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any

from api.constants.sync_job_writes import sync_writes_any
from api.dependencies import LODGING_CACHE_BACKSTOP_SECONDS, lodging_cache
from api.dependencies import pb as default_pb
from api.services.camp_calendar import primary_season_year
from api.services.jotform_repository import JOTFORM_QUEUE_READ_TABLES
from api.services.lodging_cache import CACHED_TABLES_ATTR
from api.services.lodging_repository import LodgingRepository
from api.services.person_housing_rules import LIVE_HOUSING_FROM_YEAR
from api.services.warm_settle import SettleDeadline
from bunking.logging_config import get_logger

if TYPE_CHECKING:
    from pocketbase import PocketBase

logger = get_logger(__name__)

# The in-flight background warm, if any, held here as a strong reference: the
# event loop holds only a weak one, and a task that is garbage-collected
# mid-read simply vanishes. `_rerun_requested` is set when a warm is asked for
# while this one runs -- see `schedule_lodging_warm`.
_warm_task: asyncio.Task[None] | None = None
_rerun_requested = False
# When the next warm may start: at once, unless a finished sync asked it to
# settle (schedule_lodging_warm).
_settle = SettleDeadline()


def cached_read_tables() -> dict[str, tuple[str, ...]]:
    """Every `@cached_by_year` read on `LodgingRepository`, with the tables it
    declared, and the Jotform queue's reads the same cache holds per weekend
    (`JOTFORM_QUEUE_READ_TABLES`, kindred#3197). The warm does not fill the
    queue's reads: the first queue call after a clear does."""
    return {
        **{
            name: getattr(member, CACHED_TABLES_ATTR)
            for name, member in vars(LodgingRepository).items()
            if hasattr(member, CACHED_TABLES_ATTR)
        },
        **JOTFORM_QUEUE_READ_TABLES,
    }


def reads_depending_on(tables: frozenset[str]) -> tuple[str, ...]:
    """The cached reads whose declared tables include any of `tables`: what a
    write to those tables must drop (kindred#2839 follow-up)."""
    return tuple(name for name, declared in cached_read_tables().items() if tables & set(declared))


def _cached_tables() -> frozenset[str]:
    return frozenset(table for tables in cached_read_tables().values() for table in tables)


def sync_invalidates_lodging_cache(sync_type: str | None) -> bool:
    """Whether a completed `sync_type` must clear the weekend year cache.

    True when the sync writes any table a cached read depends on. Also True
    when no sync is named (the endpoint's non-sync callers keep today's
    behaviour) and when the sync is not in `SYNC_JOB_WRITES` at all -- a job
    nobody has classified may write anything.
    """
    return sync_writes_any(sync_type, _cached_tables())


async def current_season_year(pb: PocketBase) -> int:
    """The season the board defaults to, so the one worth having warm.

    `_configured_year` on PocketBase's sync-status payload is exactly what the
    frontend's `CurrentYearContext` defaults to. The API container is not
    given `CAMPMINDER_SEASON_ID` in production, so that env var is only the
    fallback, and the Oct 15 season rule the last resort.
    """
    try:
        status = await asyncio.to_thread(pb.send, "/api/custom/sync/status", {"method": "GET"})
        year = int((status or {}).get("_configured_year") or 0)
        if year:
            return year
    except Exception as exc:  # a fallback, logged, never fatal
        logger.debug(f"Lodging cache warm: sync status unavailable, falling back ({exc})")
    season = os.environ.get("CAMPMINDER_SEASON_ID", "")
    return int(season) if season.isdigit() else primary_season_year(_utcnow())


def _utcnow() -> datetime:
    """The clock the last-resort season reads; a seam for tests."""
    return datetime.now(tz=UTC)


async def synced_season_years(pb: PocketBase) -> list[int]:
    """Every season the sync keeps current, primary first.

    The October adult weekends run in the prior season, so the board is read
    for both. `_synced_years` on the sync-status payload is the authority; a
    PocketBase that does not send it yet gets `[primary, primary - 1]`.
    """
    try:
        status = await asyncio.to_thread(pb.send, "/api/custom/sync/status", {"method": "GET"})
        years = [int(y) for y in (status or {}).get("_synced_years") or [] if int(y)]
        if years:
            return years
    except Exception as exc:  # a fallback, logged, never fatal
        logger.debug(f"Lodging cache warm: synced years unavailable, falling back ({exc})")
    primary = await current_season_year(pb)
    return [primary, primary - 1]


def _year_reads(repo: LodgingRepository, year: int) -> list[Awaitable[Any]]:
    """Every cached read the landing and a weekend board of `year` issue.

    MIRRORS `LodgingRosterService.build_roster` (both grains) and
    `build_summary`. Not derived from them -- the test
    `TestTheWarmCoversEveryCachedReadAPageIssues` is what holds the two
    together, by running both pages after a warm and requiring zero misses.
    """
    last_year = year - 1
    reads: list[Awaitable[Any]] = [
        repo.fetch_households(year),
        repo.fetch_prior_household_cm_ids(year),
        repo.fetch_family_camp_adults(year),
        repo.fetch_family_camp_registrations(year),
        repo.fetch_request_text_values(year),
        repo.fetch_cabin_assignments_by_household_cm_id(last_year),
        # The adult board's cohort reads. A family board with Adult Reg adults
        # shares the first and the need values, and adds the second.
        repo.fetch_prior_adult_person_cm_ids(year),
        repo.fetch_prior_adult_reg_person_cm_ids(year),
        repo.fetch_adult_need_values(year),
        repo.fetch_adult_cabin_values(last_year),
        repo.fetch_adult_weekend_attendees(last_year),
        # kindred#2759: a bunking.manage caller's adult board. The Jotform
        # admin's staff writes clear the cache, and this is the read they
        # change -- skipping it left the one read those writes touched cold.
        repo.fetch_jotform_bunking_rows(year),
    ]
    if last_year >= LIVE_HOUSING_FROM_YEAR:
        reads += [repo.fetch_family_enrolled_attendees(last_year), repo.fetch_live_assignments(last_year)]
    else:
        reads.append(repo.fetch_family_enrolled_household_cm_ids(last_year))
    return reads


# At most this many warm reads at a time (kindred#3197 fix 5). Gathering them
# all at once measured 6-9 concurrent PocketBase requests on the 12-08 bench,
# against a target of 5 on the 2-vCPU production box, and a staff click that
# landed mid-warm queued behind the whole batch. Three costs the warm about a
# second of wall time and no CPU. Local to the warm on purpose: putting every
# lodging read behind the shared `pb_read` gate is kindred#3175's decision.
WARM_CONCURRENCY = 3


async def warm_lodging_year(year: int, *, pb: PocketBase | None = None) -> None:
    """Fill the year cache for `year`'s landing and weekend boards.

    Never raises: it runs with nobody waiting on it, and a PocketBase that is
    down or slow must cost a log line, not an unhandled task exception. A read
    that fails simply stays uncached and is re-read on the next click, exactly
    as it would have been without a warm.
    """
    if pb is None:
        pb = default_pb
    try:
        # Gated twice. Per PocketBase page, because several warm reads page
        # more than one collection at once inside themselves -- that gate is
        # the cap. And per read, so a read takes its single-flight key lock
        # only once it may run: gated only per page, every read took its key
        # lock at once and then queued on the page gate holding it, and a
        # board click mid-warm coalesced onto all of them and waited for the
        # whole capped warm. Now a read the warm has not reached holds no
        # lock, and the click reads it itself. Two semaphores, never one: a
        # read holding a read slot awaits page slots.
        repo = LodgingRepository(pb, read_gate=asyncio.Semaphore(WARM_CONCURRENCY))
        read_slots = asyncio.Semaphore(WARM_CONCURRENCY)

        async def _one_read(read: Awaitable[Any]) -> Any:
            async with read_slots:
                return await read

        results = await asyncio.gather(*(_one_read(r) for r in _year_reads(repo, year)), return_exceptions=True)
    except Exception as exc:  # see docstring
        logger.warning(f"Lodging cache warm for {year} failed: {exc}")
        return
    failed = [r for r in results if isinstance(r, BaseException)]
    if failed:
        logger.warning(f"Lodging cache warm for {year}: {len(failed)} of {len(results)} reads failed: {failed[0]}")


async def _warm_current_season() -> None:
    for year in await synced_season_years(default_pb):
        await warm_lodging_year(year)


async def _warm_until_settled() -> None:
    """Warm, then warm once more if another request landed meanwhile."""
    global _rerun_requested
    while True:
        await _settle.wait()  # a sync-triggered warm waits for the run's clears to stop (warm_settle.py)
        _rerun_requested = False
        await _warm_current_season()
        if not _rerun_requested:
            return


def schedule_lodging_warm(*, settle: float = 0.0) -> None:
    """Start a background warm of the current season, and return at once.

    Coalesced: one warm at a time. The endpoint that calls this skips auth and
    fires once per open tab per sync completion, and `invalidate_all()` drops
    the per-key locks, so uncoalesced warms of different generations never
    share a fetch -- a burst ran them side by side, each but the last thrown
    away by the generation guard. A request that lands mid-warm instead
    becomes a single rerun after it, which re-reads everything the clear made
    stale.

    `settle`: a finished sync's warm (invalidate_server_caches) waits until no
    further sync has asked for one for this long, so one sync run's clears are
    warmed once, after its last (warm_settle.py). Without it the warm starts at
    once and cuts short any settle in progress.
    """
    global _rerun_requested, _warm_task
    _settle.ask(settle)
    loop = asyncio.get_running_loop()
    # A task from another event loop (a finished pytest loop) can never
    # complete here, so it must not block this loop's warms.
    if _warm_task is not None and not _warm_task.done() and _warm_task.get_loop() is loop:
        # Still settling, it has read nothing yet: the ask above only moved its start.
        if not _settle.settling:
            _rerun_requested = True
        return
    _warm_task = loop.create_task(_warm_until_settled())


async def refresh_lodging_cache_forever(
    *,
    interval: float,
    warm: Callable[[int], Awaitable[None]] = warm_lodging_year,
    year: Callable[[], Awaitable[int]] | None = None,
    sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
) -> None:
    """Warm now, then every `interval` seconds clear and warm again.

    Clearing BEFORE the re-warm, rather than letting entries expire on their
    own, is what keeps the staleness bound where the TTL put it: a re-warm
    over live entries would just hit them. A request that arrives mid-warm
    waits on the warm's in-flight read (the cache is single-flight per key)
    rather than issuing its own.
    """

    async def _default_years() -> list[int]:
        return await synced_season_years(default_pb)

    def _single_year(of: Callable[[], Awaitable[int]]) -> Callable[[], Awaitable[list[int]]]:
        async def _years() -> list[int]:
            return [await of()]

        return _years

    years_of = _default_years if year is None else _single_year(year)
    while True:
        try:
            for season in await years_of():
                await warm(season)
        except Exception as exc:  # the loop must outlive one bad pass
            logger.warning(f"Lodging cache refresh failed: {exc}")
        await sleep(interval)
        lodging_cache.invalidate_all()


def start_lodging_cache_refresher() -> asyncio.Task[None]:
    """The startup hook: warm at once in the background, then on the six-hour backstop."""
    return asyncio.get_running_loop().create_task(
        refresh_lodging_cache_forever(interval=LODGING_CACHE_BACKSTOP_SECONDS)
    )
