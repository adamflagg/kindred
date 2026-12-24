"""Run a processing job on a thread, off the API's event loop.

A job is `async` only for its AI calls. The rest is blocking: PocketBase through a blocking client, one row at a time,
and Python over a whole season. On the API's one event loop that held up every other request for as long as it took.
"""

import asyncio
import contextlib
from collections.abc import Callable, Coroutine
from concurrent.futures import Future, ThreadPoolExecutor
from functools import wraps
from typing import Any

# Not asyncio's default pool: a run lasts minutes, and that pool's few threads answer everyone else's requests.
_threads = ThreadPoolExecutor(thread_name_prefix="bunk-requests")


def on_own_thread[**P, T](job: Callable[P, Coroutine[Any, Any, T]]) -> Callable[P, Coroutine[Any, Any, T]]:
    """Await `job` on a thread, in an event loop of its own.

    The job must create every asyncio object it uses (its AI client, its semaphores): one that belongs to the
    caller's loop does not work in there.

    A cancelled caller cancels the job and waits for it to stop, as if it ran in the caller's loop. The caller may
    hold the season's one-run lock, which must not open while the job still writes.
    """

    @wraps(job)
    async def run(*args: P.args, **kwargs: P.kwargs) -> T:
        started: Future[Callable[[], object]] = Future()  # holds how to cancel the job, once it can be cancelled

        async def tracked() -> T:
            loop, task = asyncio.get_running_loop(), asyncio.create_task(job(*args, **kwargs))
            started.set_result(lambda: loop.call_soon_threadsafe(task.cancel))
            return await task

        def cancel(_: Future[Callable[[], object]]) -> None:
            with contextlib.suppress(RuntimeError):  # the job has just ended, and its loop is closed
                started.result()()

        running = asyncio.get_running_loop().run_in_executor(_threads, lambda: asyncio.run(tracked()))
        try:
            return await asyncio.shield(running)
        except asyncio.CancelledError:
            started.add_done_callback(cancel)
            # Behind the API's auth middleware a cancel is repeated until the request ends, so one wait is not enough.
            while not running.done():
                with contextlib.suppress(asyncio.CancelledError):
                    await asyncio.wait({running})
            raise

    return run
