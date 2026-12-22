"""Stops a server cache from keeping a result whose computation started before the cache was cleared.

For the caches a caller reads, misses, computes for and then stores into: the metrics responses
(api/services/metrics_cache.py), geo's person ids (api/services/geo_service.py) and the social graphs
(bunking/graph/graph_cache_manager.py). A clear that lands during the computation means the result may hold figures
read before the change the clear announced. Stored, it would be served until the TTL or the next clear.

It is the generation counter of LodgingYearCache and AidSeasonCache, with one difference. Those run the computation
themselves (`read_through`, `get_or_build`), so they can hold its start in a local variable. Here the route runs it,
between a `get` and a `set`, so `get` records the start in the caller's own context and `set` looks it up: a call site
passes nothing and has nothing to forget. A context is private to one request (and copied into the threads and tasks it
starts), so two requests computing the same entry each keep their own start.

What it needs: the read and the store of an entry happen in one function, in that order. A store with no read before it
has no start to check and is kept, as a plain cache would. tests/unit/api/test_cache_clear_race.py scans for one,
and for a store whose read named another entry.
"""

from collections.abc import Hashable, Mapping
from contextvars import ContextVar

# (guard, key) -> the generation at this context's last read of the entry. Replaced, never written into: a context
# copied from this one shares the mapping.
_started: ContextVar[Mapping[tuple[ClearGuard, Hashable], int] | None] = ContextVar("cache_reads_started", default=None)


class ClearGuard:
    """One cache's clears. NOT thread-safe by itself: the cache calls every method under its own lock, the same hold
    that reads, stores or drops the entries, so a clear falls wholly before or wholly after a store."""

    def __init__(self) -> None:
        self._generation = 0
        self._everything = 0  # the generation of the last full clear
        # The generation of each scope's last clear since then. Emptied by a full clear, which outdates them all.
        self._scoped: dict[Hashable, int] = {}

    def read(self, key: Hashable) -> None:
        """The caller looked `key` up: whatever it computes for it starts now. Call it on a hit too: a caller may still
        decide to recompute (the session graph route does, for a graph with no nodes)."""
        _started.set({**(_started.get() or {}), (self, key): self._generation})

    def may_store(self, key: Hashable, *scopes: Hashable) -> bool:
        """Whether nothing has cleared `key`, or one of the `scopes` it belongs to, since the caller read it."""
        started = dict(_started.get() or {})
        since = started.pop((self, key), None)
        if since is None:
            return True
        _started.set(started)
        return since >= self._everything and all(since >= self._scoped.get(scope, 0) for scope in scopes)

    def clear_all(self) -> None:
        self._generation += 1
        self._everything = self._generation
        self._scoped.clear()

    def clear_scope(self, scope: Hashable) -> None:
        self._generation += 1
        self._scoped[scope] = self._generation
