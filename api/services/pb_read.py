"""One process-wide limit on concurrent PocketBase reads (kindred#3175 rolls it out app-wide).

The prod VPS has 2 vCPUs; a Camperships smoke test (2026-10-12) reached 8 concurrent PocketBase requests,
swapped, and timed out an API read. Four keeps both cores busy without thrashing -- hardcoded on purpose.

An asyncio.Semaphore, never a lock inside SuperuserPocketBase.send: a waiter here holds no thread from the
default to_thread pool, which everything else in the process shares. WRITES do not come through here
(commit_aid_writes, send_batch), so a staff save never queues behind a season rebuild.

One semaphore per event loop: pytest-asyncio gives each test its own loop, and a semaphore that has
parked a waiter is bound to the loop it parked on (the same trap lodging_cache.invalidate_all documents).
Production has one loop."""

from __future__ import annotations

import asyncio
from collections.abc import Callable, Iterator
from contextlib import contextmanager, nullcontext
from contextvars import ContextVar
from typing import Final

PB_READ_CONCURRENCY: Final = 4
# Of those, how many a background rebuild of whole seasons may hold at once (background_reads), so the rest stay free
# for staff requests.
PB_BACKGROUND_READS: Final = 2

_gate: asyncio.Semaphore | None = None
_background_gate: asyncio.Semaphore | None = None
_gate_loop: asyncio.AbstractEventLoop | None = None
_BACKGROUND: ContextVar[bool] = ContextVar("pb_read_background", default=False)


def _semaphores() -> tuple[asyncio.Semaphore, asyncio.Semaphore]:
    """(every read's, the background lane's)."""
    global _gate, _background_gate, _gate_loop
    loop = asyncio.get_running_loop()
    if _gate is None or _background_gate is None or _gate_loop is not loop:
        _gate, _background_gate = asyncio.Semaphore(PB_READ_CONCURRENCY), asyncio.Semaphore(PB_BACKGROUND_READS)
        _gate_loop = loop
    return _gate, _background_gate


@contextmanager
def background_reads() -> Iterator[None]:
    """Reads inside, and in any task started inside, take the background lane: for long work nobody is waiting on."""
    token = _BACKGROUND.set(True)
    try:
        yield
    finally:
        _BACKGROUND.reset(token)


def in_background_reads() -> bool:
    return _BACKGROUND.get()


async def pb_read[**P, T](fn: Callable[P, T], /, *args: P.args, **kwargs: P.kwargs) -> T:
    """`asyncio.to_thread(fn, ...)`, at most PB_READ_CONCURRENCY at a time across the process.

    A cancelled awaiter frees its slot while its thread runs to completion, so the number of
    threads actually running can briefly exceed PB_READ_CONCURRENCY."""
    gate, background = _semaphores()
    # The lane is taken first, so a background read waiting its turn is not yet queued for the shared slots.
    async with background if _BACKGROUND.get() else nullcontext(), gate:
        return await asyncio.to_thread(fn, *args, **kwargs)
