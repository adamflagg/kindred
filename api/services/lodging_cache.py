"""Server-side cache for the weekend roster's year-scoped PocketBase reads.

`LodgingRosterService.build_roster` opens a TaskGroup with seven year-scoped
reads on every single-weekend load (kindred#1963, plus kindred#2075's
prior-year cabins) -- identical for every weekend in the year, and re-issued
from scratch on every load because `build_roster` has no cache of its own.
`build_summary` already hoists six of the seven out of ITS per-weekend loop,
but the plain roster does not, which is most of why an empty weekend costs
~3s.

Only FIVE of the seven are cached here. `fetch_units` (`lodging_units`)
and `count_open_unresolved_aliases` (`lodging_ingest_issues`) are written
STRAIGHT TO POCKETBASE FROM THE BROWSER by the admin panels --
`frontend/src/services/lodgingCrud.ts`'s `createLodgingUnit` /
`updateLodgingUnit` / `confirmLodgingUnits` / `deactivateLodgingUnit` and
`mapUnresolvedAlias` / `ignoreIngestIssue` write those two collections
directly and never pass through this API. Caching either one would hide an
admin's own edit -- a cabin just confirmed, a cabin name just resolved -- for
the whole TTL, to buy about 16ms. That trade is not worth making, so
LodgingRepository never calls this cache for those two reads. Four of the five
it DOES cache (`fetch_households`, `fetch_prior_household_cm_ids`,
`fetch_family_camp_adults`, `fetch_family_camp_registrations`) are all
sync-written only: the CampMinder Go ingest is their sole writer, so nothing
in the browser can produce a row a staff member is waiting to see reflected.

The fifth, `fetch_cabin_assignments_by_household_cm_id` (kindred#2075), is
DERIVED rather than read: it is a join over `fetch_family_camp_registrations`
and `fetch_households` for the same year, and it takes an entry here for the
join, not for round trips it would otherwise make. Its inputs are therefore
already covered by the paragraph above, and it inherits their safety argument
-- but note the one thing it does not inherit: an LRU eviction of either
input would let this derived entry outlive the data it was computed from,
until its own TTL or the next `invalidate_all()` (both of which it shares
with them). `max_size` is 256 against a handful of reads times a handful of
years, so that eviction does not happen in practice; if the read set ever
grows, raise `max_size` rather than reasoning about which entry went first.
(Raised from 64 by kindred#2767, which took the cached read set from 6 to 10;
to 256 by kindred#3197, whose Jotform queue reads add up to 1 + 3 x (weekends
+ 1) entries per year viewed -- about 30 for a nine-weekend season.)

kindred#2767 added four more, each a plain year-scoped read of a sync-written
table (`attendees`, `person_custom_values`) and so under the same safety
argument: `fetch_family_enrolled_household_cm_ids`,
`fetch_prior_adult_person_cm_ids`, `fetch_adult_weekend_attendees` and
`fetch_adult_cabin_values`. A roster pays at most three of them, at two years.
Their writers join the two named below and fire the same invalidation: the
`attendees` sync, and the person custom-values passes (the daily
`person_custom_values_family_camp`, which covers adult programs since
kindred#2760, and the on-demand `person_custom_values`).

kindred#2766 added one more, `fetch_adult_need_values`: the same
`person_custom_values` table and writers as `fetch_adult_cabin_values`, read at
the board's own year rather than `year - 1`, on an adult board or a family board
that has Adult Reg adults.

`fetch_prior_adult_reg_person_cm_ids` (owner ruling 2026-12-21) is
`fetch_prior_adult_person_cm_ids` for Adult Reg sessions: same table, same
writers. A family board that has Adult Reg adults reads both; an adult board
reads only the older one.

kindred#2775 added two more, both only ever read for a PRIOR season:
`fetch_live_assignments` (live `lodging_assignments`, written by the Go ingest
and by the hook that replays a staff-resolved queue row, which sends
sync_type=lodging_assignments to the invalidate endpoint once it has placed
something) and `fetch_family_enrolled_attendees` (`attendees`). Neither is
issued before the 2027 board.

kindred#3197 (fix 4) gave `fetch_prior_household_cm_ids` an inner read,
`_first_family_year_by_household`, cached under the year key 0 (`ALL_SEASONS`)
because it covers every season. It pages the same tables the outer read
declares, so the same clear drops both, and both seasons' answers come from it.

Shaped like api/services/metrics_cache.py (TTL + LRU + RLock) per that
module's own docstring pattern, but closer in spirit to
api/services/geo_service.py's module-level `_PERSON_ID_CACHE`: a
LodgingRepository is built fresh per request (api/routers/lodging.py's
`_service` / `_writes`), so an instance-level cache would never be reused, and
this must live as a singleton instead -- see api/dependencies.py.

TTL is the fallback, not the plan (kindred#2142): `api/routers/metrics.py`'s
existing `POST /api/metrics/cache/invalidate` now calls `invalidate_all()`
here too, alongside `metrics_cache.invalidate_all()` and geo_service's
`clear_person_id_cache()`. That endpoint fires on every CampMinder sync
completion: PocketBase's sync orchestrator calls it after each job it
finishes (kindred#2803), and the frontend's `invalidateSyncData` still does
too. So a hit here is stale only for the moment between a job finishing and
that call landing; the TTL is the fallback for a call that fails (six hours
for the singleton, LODGING_CACHE_BACKSTOP_SECONDS in api/dependencies.py).

SCOPED AND WARMED since kindred#2803 (api/services/lodging_cache_warm.py).
The completion names its sync, and this cache is cleared only when that sync
writes a table some cached read declares in `cached_by_year(tables=...)` --
the job-to-table half lives in api/constants/sync_job_writes.py. Before that,
the HOURLY `bunk_assignments` sync, which writes nothing here, cleared the
whole cache for every open tab. Every clear, and every backstop expiry, is now followed by
a background warm, so the re-read no longer lands on somebody's click; the
generation counter below stops a warm that straddles a clear from writing its
pre-clear answer back.

A cached `fetch_households` snapshot can still miss a household a FRESH
attendee already names, in the narrow window before that invalidation call
lands -- `LodgingRosterService._resolve_households` (kindred#2143) is the
per-request patch for exactly that gap: one small live fetch for the
missing id(s), never a second cache.
"""

import asyncio
import functools
import threading
import time
from collections.abc import Awaitable, Callable, Coroutine
from typing import Any, TypeVar

from bunking.logging_config import get_logger

logger = get_logger(__name__)

T = TypeVar("T")


class LodgingYearCache:
    """Thread-safe in-memory cache for the roster's year-scoped reads.

    Keyed by (read name, year). None of the roster's cached reads varies by
    session or scenario, which is exactly why hoisting them into a cache is
    safe: the same answer is correct for every weekend and every scenario in a
    year. The one exception is explicit: the Jotform queue's reads are per
    weekend, and `read_through` folds the weekend into the read name as a
    scope (`<read>@<scope>`), which `invalidate_read` drops along with the read.

    The year is the read's OWN argument, not "the year on screen":
    `fetch_cabin_assignments_by_household_cm_id` is called at `year - 1`, and
    lands under that key like any other.
    """

    def __init__(self, ttl_seconds: int = 900, max_size: int = 128) -> None:
        self._cache: dict[str, Any] = {}
        self._cache_times: dict[str, float] = {}
        self._access_times: dict[str, float] = {}
        self._ttl = ttl_seconds
        self._max_size = max_size
        self._lock = threading.RLock()
        # Per-key single-flight coalescing (kindred#2144): one asyncio.Lock
        # per (read_name, year) so concurrent misses on the same key await
        # the first in-flight fetch instead of each issuing their own. This
        # dict is itself only ever touched synchronously under `self._lock`
        # -- never awaited on while holding it -- the same rule that governs
        # `_cache`/`_cache_times`/`_access_times`. The locks it hands out are
        # a different story: `cached_by_year`'s wrapper awaits one of THOSE
        # across the fetch, but that await happens after `_lock_for` has
        # already released `self._lock`.
        self._inflight_locks: dict[str, asyncio.Lock] = {}
        # Bumped by every `invalidate_all()` (kindred#2803). A fetch records
        # the generation it STARTED in and hands it to `set`, which drops the
        # value if a clear landed while the fetch was in flight. Without it a
        # read that began before a sync -- a background warm, most likely --
        # would write its pre-sync answer back AFTER the sync's clear, and
        # that answer would stand until the TTL.
        self._generation = 0

    @property
    def ttl_seconds(self) -> int:
        return self._ttl

    @property
    def generation(self) -> int:
        """How many times this cache has been cleared -- see `set`."""
        with self._lock:
            return self._generation

    @staticmethod
    def _make_key(read_name: str, year: int) -> str:
        return f"{read_name}:{year}"

    def get(self, read_name: str, year: int) -> Any | None:
        """Cached value for one read at one year, or None on miss/expiry."""
        key = self._make_key(read_name, year)
        with self._lock:
            if key in self._cache:
                if time.time() - self._cache_times[key] > self._ttl:
                    self._evict(key)
                    return None
                self._access_times[key] = time.time()
                return self._cache[key]
            return None

    def set(self, read_name: str, year: int, value: Any, *, generation: int | None = None) -> bool:
        """Store one read's value. Returns whether it was stored.

        `generation`, when given, is `self.generation` as it stood when the
        value's fetch STARTED; a clear since then means the value may predate
        the data that clear announced, so it is dropped rather than stored.
        """
        key = self._make_key(read_name, year)
        with self._lock:
            if generation is not None and generation != self._generation:
                return False
            if len(self._cache) >= self._max_size and key not in self._cache:
                self._evict_lru()
            now = time.time()
            self._cache[key] = value
            self._cache_times[key] = now
            self._access_times[key] = now
            return True

    def invalidate_all(self) -> int:
        """Clear every cached entry. Returns the number cleared.

        Called by `api/routers/metrics.py`'s `POST /api/metrics/cache/invalidate`
        (kindred#2142), which the frontend fires on CampMinder sync completion --
        see the module docstring for which syncs write the cached reads and
        for the residual gap the TTL still covers.

        Also drops the in-flight lock map (kindred#2144). `asyncio.Lock` binds
        to the event loop it is first awaited on, and this cache is a
        process-wide singleton (`api/dependencies.py`) shared across every
        pytest-asyncio test, each of which gets its own loop. Leaving a lock
        from a prior test's loop in the map raises `RuntimeError` the next
        time a test awaits it -- `_reset_lodging_cache`
        (`tests/unit/api/services/test_lodging_repository.py`) already calls
        `invalidate_all()` around every test, which is what keeps that from
        happening.
        """
        with self._lock:
            count = len(self._cache)
            self._cache.clear()
            self._cache_times.clear()
            self._access_times.clear()
            self._inflight_locks.clear()
            self._generation += 1
            if count:
                logger.info(f"Lodging year cache invalidated: cleared {count} entries")
            return count

    def invalidate_read(self, read_name: str, year: int) -> None:
        """Drop one read of one year (kindred#2839 follow-up): a write that
        changes only what that read returns -- a Jotform staff link -- need
        not make the board rebuild every other read of the year.

        Bumps the generation like `invalidate_all`, so a fetch of this read
        already in flight is not written back with its pre-write answer. That
        also drops any OTHER read's in-flight result, which costs a re-read
        and never a stale answer. The per-key lock is kept: it is bound to the
        loop serving this request, the loop any waiter on it is using.

        A read cached per scope (`read_through(scope=...)`, the Jotform queue's
        per-weekend reads) is dropped for every scope of `year`.
        """
        with self._lock:
            self._evict(self._make_key(read_name, year))
            # ...and the read's every scope (`read_through(scope=...)`) that year.
            scoped_prefix, year_suffix = f"{read_name}@", f":{year}"
            for key in [k for k in self._cache if k.startswith(scoped_prefix) and k.endswith(year_suffix)]:
                self._evict(key)
            self._generation += 1

    def _lock_for(self, read_name: str, year: int) -> asyncio.Lock:
        """The per-(read_name, year) asyncio.Lock, created on first ask.

        Looking the lock up (or creating it) is a plain dict operation, so it
        stays under `self._lock` like every other access to this instance's
        state. The lock this returns is then awaited OUTSIDE that
        `threading.RLock` -- by `cached_by_year`'s wrapper -- never inside it.
        """
        key = self._make_key(read_name, year)
        with self._lock:
            lock = self._inflight_locks.get(key)
            if lock is None:
                lock = asyncio.Lock()
                self._inflight_locks[key] = lock
            return lock

    def _evict(self, key: str) -> None:
        self._cache.pop(key, None)
        self._cache_times.pop(key, None)
        self._access_times.pop(key, None)

    def _evict_lru(self) -> None:
        if not self._access_times:
            return
        lru_key = min(self._access_times.items(), key=lambda x: x[1])[0]
        self._evict(lru_key)


_YearRead = Callable[[Any, int], Coroutine[Any, Any, T]]

# The attribute `cached_by_year` sets on each wrapper: the PocketBase tables
# that read depends on. `api/services/lodging_cache_warm.py` collects them.
CACHED_TABLES_ATTR = "lodging_cache_tables"


def cached_by_year(cache: LodgingYearCache, *, tables: tuple[str, ...]) -> Callable[[_YearRead[T]], _YearRead[T]]:
    """Wrap a `(self, year: int) -> T` repository method with `cache`.

    `tables` (kindred#2803) is every PocketBase table the read's answer depends
    on -- the collection it pages, AND any table a filter or an expand reaches
    through a relation (`session.session_type` is `camp_sessions`,
    `expand.person.household_id` is `persons`). It is what decides which sync
    completions clear this cache (`lodging_cache_warm.sync_invalidates_lodging_cache`),
    so an omission here is a sync that leaves the board stale until the TTL.
    Required, and refused when empty, because a read that declared nothing
    would make every sync look like a non-writer.

    Keyed on the wrapped function's own `__name__`, not a hand-typed string --
    the four call sites in lodging_repository.py used to each repeat their own
    get-check / fetch / set block with the read name passed as a free string
    literal, which a rename or a copy-paste could silently desync from the
    method it was supposed to key. Tying the key to `__name__` makes that
    class of bug impossible instead of just avoided.

    Single-flight coalesced (kindred#2144): a miss acquires the per-key
    `asyncio.Lock` from `cache._lock_for` and re-checks the cache once inside
    it, so a caller that lost the race to another concurrent miss on the same
    key finds the winner's result already written and never calls `fn` at
    all. The fast-path check above stays lock-free -- only a miss pays for
    the lock.

    Generation-guarded (kindred#2803): the fetch's result is written back only
    if no `invalidate_all()` landed while it was in flight -- see
    `LodgingYearCache.set`. The caller gets the result either way.
    """
    if not tables:
        raise ValueError("cached_by_year needs the tables the read depends on (tables=...)")

    def decorator(fn: _YearRead[T]) -> _YearRead[T]:
        @functools.wraps(fn)
        async def wrapper(self: Any, year: int) -> T:
            return await read_through(cache, fn.__name__, year, lambda: fn(self, year))

        setattr(wrapper, CACHED_TABLES_ATTR, tuple(tables))
        return wrapper

    return decorator


async def read_through[R](
    cache: LodgingYearCache,
    read_name: str,
    year: int,
    fetch: Callable[[], Awaitable[R]],
    *,
    scope: str | None = None,
) -> R:
    """`fetch()`'s answer for (read, scope, year), from `cache` or fetched once and stored.

    The body of every `@cached_by_year` read, and the Jotform queue's per-weekend
    reads (kindred#3197), which pass the weekend as `scope`: a scoped read is
    keyed `<read_name>@<scope>`, and `invalidate_read(read_name, year)` drops
    every scope of it.

    Single-flight coalesced (kindred#2144): a miss acquires the per-key
    `asyncio.Lock` and re-checks the cache once inside it, so a caller that lost
    the race to another concurrent miss on the same key finds the winner's
    result already written and never calls `fetch` at all. The fast-path check
    stays lock-free -- only a miss pays for the lock.

    Generation-guarded (kindred#2803): the result is written back only if no
    clear or drop landed while it was in flight -- see `LodgingYearCache.set`.
    The caller gets the result either way.
    """
    key_name = read_name if scope is None else f"{read_name}@{scope}"
    cached = cache.get(key_name, year)
    if cached is not None:
        return cached  # type: ignore[no-any-return]
    async with cache._lock_for(key_name, year):
        # Re-check: another coroutine may have already populated this
        # key while we were waiting for the lock.
        cached = cache.get(key_name, year)
        if cached is not None:
            return cached  # type: ignore[no-any-return]
        generation = cache.generation
        result = await fetch()
        cache.set(key_name, year, result, generation=generation)
        return result
