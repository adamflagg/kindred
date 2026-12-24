"""SQLite connections for direct-SQL metrics queries, and the threads that compute with them.

Provides read-only connections to PocketBase's SQLite database with
WAL mode for safe concurrent reads while PocketBase writes: one per thread
that reads, all closed on app shutdown.

A metrics page is blocking work from end to end: its reads are plain `sqlite3` calls and the services then walk a
season's rows in Python. `run_in_metrics_thread` runs the whole computation off the API's event loop, so other
requests are answered while it works.
"""

import asyncio
import os
import sqlite3
import threading
from collections.abc import Coroutine
from concurrent.futures import ThreadPoolExecutor
from contextvars import copy_context
from pathlib import Path
from typing import Any, Final

from bunking.logging_config import get_logger

logger = get_logger(__name__)

# Few on purpose. Prod has two cores and the Python half of a page holds the interpreter lock, so more threads finish
# nothing sooner; each one holds whole seasons in memory while it computes. A third page waits its turn, off the loop.
METRICS_THREADS: Final = 2


def _new_pool() -> ThreadPoolExecutor:
    return ThreadPoolExecutor(max_workers=METRICS_THREADS, thread_name_prefix="metrics")


_pool = _new_pool()
_lock = threading.Lock()  # guards _opened
_opened: list[sqlite3.Connection] = []
_this_thread = threading.local()  # .conn: the calling thread's own connection


def _discover_db_path() -> str:
    """Discover the PocketBase SQLite database path.

    Search order:
    1. PB_DATA_DIR env var → {PB_DATA_DIR}/data.db
    2. Docker default → /pb_data/data.db
    3. Local dev → pocketbase/pb_data/data.db (relative to project root)
    """
    # 1. Explicit env var
    pb_data_dir = os.environ.get("PB_DATA_DIR")
    if pb_data_dir:
        path = Path(pb_data_dir) / "data.db"
        if path.exists():
            return str(path)
        logger.warning(f"PB_DATA_DIR set but {path} not found")

    # 2. Docker default
    docker_path = Path("/pb_data/data.db")
    if docker_path.exists():
        return str(docker_path)

    # 3. Local dev — walk up from this file to find project root
    current = Path(__file__).resolve()
    for parent in current.parents:
        candidate = parent / "pocketbase" / "pb_data" / "data.db"
        if candidate.exists():
            return str(candidate)

    raise FileNotFoundError(
        "Could not find PocketBase database. Set PB_DATA_DIR env var or ensure pocketbase/pb_data/data.db exists."
    )


def get_connection() -> sqlite3.Connection:
    """Get or create the calling thread's read-only SQLite connection."""
    conn: sqlite3.Connection | None = getattr(_this_thread, "conn", None)
    if conn is not None:
        return conn

    db_path = _discover_db_path()
    logger.info(f"Opening read-only SQLite connection to {db_path}")
    conn = sqlite3.connect(
        f"file:{db_path}?mode=ro",
        uri=True,
        check_same_thread=False,  # only for close_connection, which closes every thread's
    )
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA query_only=ON")
    conn.row_factory = sqlite3.Row
    with _lock:
        _opened.append(conn)
    _this_thread.conn = conn
    return conn


async def run_in_metrics_thread[T](work: Coroutine[Any, Any, T]) -> T:
    """Await `work` on a metrics thread, in an event loop of its own, and return what it returns.

    `work` must do everything it awaits itself (the metrics services over `MetricsSQLRepository` do): an asyncio lock,
    event or client of the caller's loop does not work in there.
    """
    loop = asyncio.get_running_loop()
    return await loop.run_in_executor(_pool, copy_context().run, asyncio.run, work)


def close_connection() -> None:
    """Close every thread's connection, once the computations still running are done (call on app shutdown)."""
    global _pool, _this_thread
    finishing, _pool = _pool, _new_pool()
    finishing.shutdown()
    with _lock:
        closing = _opened.copy()
        _opened.clear()
        _this_thread = threading.local()  # so no thread is handed the connection it had
    for conn in closing:
        conn.close()
    if closing:
        logger.info(f"Closed {len(closing)} metrics SQLite connection(s)")
