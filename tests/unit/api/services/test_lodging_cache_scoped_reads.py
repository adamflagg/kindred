"""`read_through`: one read cached per (read, scope, year) in the lodging year cache (kindred#3197).

The Jotform queue's reads are per weekend (kindred#2839 follow-up narrowed
them), so they are cached per weekend: the read name plus a scope. Dropping a
read (`invalidate_read`, what a Jotform staff write does) drops it for every
scope of that year, and a clear (`invalidate_all`, what a sync does) drops
everything, exactly as for the unscoped `@cached_by_year` reads.
"""

import asyncio

import pytest

from api.services.lodging_cache import LodgingYearCache, read_through

YEAR = 2026


class Counter:
    def __init__(self) -> None:
        self.calls = 0

    def fetch(self, value: str, delay: float = 0.0):  # type: ignore[no-untyped-def]
        async def run() -> list[str]:
            self.calls += 1
            await asyncio.sleep(delay)
            return [value]

        return run


@pytest.mark.asyncio
async def test_each_scope_is_cached_on_its_own() -> None:
    cache = LodgingYearCache()
    counter = Counter()

    assert await read_through(cache, "queue_answers", YEAR, counter.fetch("year")) == ["year"]
    assert await read_through(cache, "queue_answers", YEAR, counter.fetch("ww"), scope="1000002") == ["ww"]
    assert await read_through(cache, "queue_answers", YEAR, counter.fetch("mw"), scope="1000003") == ["mw"]
    # Hits, every one: the fetch passed now is never called.
    assert await read_through(cache, "queue_answers", YEAR, counter.fetch("x")) == ["year"]
    assert await read_through(cache, "queue_answers", YEAR, counter.fetch("x"), scope="1000002") == ["ww"]
    assert await read_through(cache, "queue_answers", YEAR, counter.fetch("x"), scope="1000003") == ["mw"]

    assert counter.calls == 3


@pytest.mark.asyncio
async def test_concurrent_misses_on_one_scope_share_one_fetch() -> None:
    cache = LodgingYearCache()
    counter = Counter()

    results = await asyncio.gather(
        *(read_through(cache, "queue_answers", YEAR, counter.fetch("ww", 0.02), scope="1000002") for _ in range(5))
    )

    assert results == [["ww"]] * 5
    assert counter.calls == 1


@pytest.mark.asyncio
async def test_dropping_a_read_drops_every_scope_of_that_year_and_nothing_else() -> None:
    cache = LodgingYearCache()
    counter = Counter()
    for scope in (None, "1000002", "1000003"):
        await read_through(cache, "queue_answers", YEAR, counter.fetch("a"), scope=scope)
    await read_through(cache, "queue_answers", YEAR - 1, counter.fetch("a"), scope="1000002")
    await read_through(cache, "queue_guests", YEAR, counter.fetch("a"), scope="1000002")
    await read_through(cache, "queue_answers_extra", YEAR, counter.fetch("a"), scope="1000002")
    assert counter.calls == 6

    cache.invalidate_read("queue_answers", YEAR)

    for scope in (None, "1000002", "1000003"):
        assert cache.get("queue_answers" if scope is None else f"queue_answers@{scope}", YEAR) is None
    assert cache.get("queue_answers@1000002", YEAR - 1) == ["a"]
    assert cache.get("queue_guests@1000002", YEAR) == ["a"]
    assert cache.get("queue_answers_extra@1000002", YEAR) == ["a"]


@pytest.mark.asyncio
async def test_a_fetch_that_straddles_a_drop_is_not_stored() -> None:
    cache = LodgingYearCache()
    started = asyncio.Event()

    async def slow() -> list[str]:
        started.set()
        await asyncio.sleep(0.02)
        return ["pre-write"]

    task = asyncio.ensure_future(read_through(cache, "queue_answers", YEAR, slow, scope="1000002"))
    await started.wait()
    cache.invalidate_read("queue_answers", YEAR)

    assert await task == ["pre-write"]
    assert cache.get("queue_answers@1000002", YEAR) is None


@pytest.mark.asyncio
async def test_a_clear_drops_scoped_reads_too() -> None:
    cache = LodgingYearCache()
    counter = Counter()
    await read_through(cache, "queue_answers", YEAR, counter.fetch("a"), scope="1000002")

    cache.invalidate_all()

    assert cache.get("queue_answers@1000002", YEAR) is None
