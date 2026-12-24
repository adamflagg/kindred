"""A processing run never blocks the event loop it is started from.

The API has one event loop, and most of a run is blocking work: PocketBase reads and writes through a blocking client,
and Python over a whole season. The API awaits a run for minutes, so all of it happens on a thread of its own.
"""

import asyncio
import threading
import time
from collections.abc import Callable, Iterator
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from bunking.sync.bunk_request_processor.process_requests import process_bunk_requests

WAIT = 10  # seconds before a test that would otherwise hang fails; never slept through
BLOCK_SECONDS = 0.3
TICK_SECONDS = 0.02
# About 15 ticks fit in one blocking step. A blocked loop gets none, so 3 tells the two apart on a slow runner too.
MIN_TICKS = 3

MODULE = "bunking.sync.bunk_request_processor.process_requests"
RESULT = {"success": True, "statistics": {"requests_created": 1}}


class Run:
    """A processing run with doubles for its database and its AI. `blocks` names the one step that blocks its thread."""

    def __init__(self) -> None:
        self.blocks = ""
        self.window: tuple[float, float] | None = None
        self.loader = MagicMock()
        self.loader.mark_as_processed.side_effect = self._step("mark the answers processed", 1)
        rows = [{"requester_cm_id": 1, "_original_request_ids": {"bunk_request_form": "orig1"}, "_loader": self.loader}]
        self.load = AsyncMock(side_effect=self._step("load the answers", rows))
        self.context = MagicMock()
        self.context.initialize_sync.side_effect = self._step("connect", None)
        self.orchestrator = MagicMock(ai_config={}, close=AsyncMock())
        self.orchestrator.process_requests = AsyncMock(side_effect=self._step("process", RESULT))
        self.build = MagicMock(side_effect=self._step("load the season", self.orchestrator))

    def _step(self, name: str, result: Any) -> Callable[..., Any]:
        def step(*_args: Any, **_kwargs: Any) -> Any:
            if name == self.blocks:
                start = time.monotonic()
                time.sleep(BLOCK_SECONDS)
                self.window = (start, time.monotonic())
            return result

        return step

    async def start(self) -> dict[str, Any]:
        return await process_bunk_requests(data_source="database", year=2026, session_cm_ids=[1000001])


@pytest.fixture
def run() -> Iterator[Run]:
    run = Run()
    with (
        patch(f"{MODULE}.DataAccessContext", return_value=run.context),
        patch(f"{MODULE}.RequestOrchestrator", run.build),
        patch(f"{MODULE}.load_from_database", run.load),
    ):
        yield run


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "step", ["connect", "load the season", "load the answers", "process", "mark the answers processed"]
)
async def test_a_blocking_step_leaves_the_loop_free(run: Run, step: str) -> None:
    run.blocks = step
    ticks: list[float] = []

    async def tick() -> None:
        while True:
            await asyncio.sleep(TICK_SECONDS)
            ticks.append(time.monotonic())

    ticker = asyncio.create_task(tick())
    try:
        result = await run.start()
    finally:
        ticker.cancel()

    assert result["original_requests_marked"] == 1
    assert run.window, f"the run never reached: {step}"
    start, end = run.window
    during = sum(start <= t <= end for t in ticks)
    assert during >= MIN_TICKS, f"'{step}' blocked the event loop: {during} ticks in {BLOCK_SECONDS}s"


@pytest.mark.asyncio
@pytest.mark.parametrize("cancels", [1, 2])
async def test_cancelling_the_request_stops_the_run_before_the_request_ends(run: Run, cancels: int) -> None:
    """The season's one-run lock is held by the request, so the request must not end while its run still writes.

    More than one cancel is the normal case: the auth middleware's task group repeats it until the request ends.
    """
    started, stopped = threading.Event(), threading.Event()

    async def process(**_kwargs: Any) -> dict[str, Any]:
        started.set()
        try:
            await asyncio.sleep(WAIT)
        finally:
            time.sleep(BLOCK_SECONDS)  # a write in progress
            stopped.set()
        return RESULT

    run.orchestrator.process_requests = process
    request = asyncio.create_task(run.start())
    while not started.is_set():
        await asyncio.sleep(TICK_SECONDS)
    for _ in range(cancels):
        request.cancel()
        await asyncio.sleep(0)  # the request handles this one before the next
    with pytest.raises(asyncio.CancelledError):
        await request

    assert stopped.is_set(), "the request ended while its run was still working"
    run.loader.mark_as_processed.assert_not_called()
    run.context.close.assert_called_once()
