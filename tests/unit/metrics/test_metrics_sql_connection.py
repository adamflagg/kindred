"""The metrics threads' read-only SQLite connections: one per thread, few of them, all closed on shutdown."""

import asyncio
import sqlite3
import threading
from collections.abc import Iterator
from pathlib import Path

import pytest

from api.services import metrics_sql_connection
from api.services.metrics_sql_connection import (
    METRICS_THREADS,
    close_connection,
    get_connection,
    run_in_metrics_thread,
)

WAIT = 10  # seconds before a test that would otherwise hang fails; never slept through


@pytest.fixture(autouse=True)
def database(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    with sqlite3.connect(tmp_path / "data.db") as conn:
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("CREATE TABLE persons (cm_id INTEGER)")
        conn.execute("INSERT INTO persons VALUES (9100001)")
    conn.close()
    close_connection()  # one another test left open reads another file
    monkeypatch.setenv("PB_DATA_DIR", str(tmp_path))
    yield
    close_connection()


async def _connection() -> sqlite3.Connection:
    return get_connection()


def _rows(conn: sqlite3.Connection) -> int:
    count: int = conn.execute("SELECT COUNT(*) FROM persons").fetchone()[0]
    return count


@pytest.mark.asyncio
async def test_each_thread_reads_through_its_own_connection() -> None:
    here = get_connection()
    assert get_connection() is here
    there = await run_in_metrics_thread(_connection())
    assert there is not here
    assert (_rows(here), _rows(there)) == (1, 1)


@pytest.mark.asyncio
async def test_a_metrics_thread_keeps_its_connection_between_computations() -> None:
    """Opened once per thread, not once per page."""
    seen = {id(await run_in_metrics_thread(_connection())) for _ in range(METRICS_THREADS * 4)}
    assert 1 <= len(seen) <= METRICS_THREADS


@pytest.mark.asyncio
async def test_no_connection_can_write() -> None:
    conn = await run_in_metrics_thread(_connection())
    with pytest.raises(sqlite3.OperationalError, match="readonly"):
        conn.execute("DELETE FROM persons")


@pytest.mark.asyncio
async def test_only_so_many_computations_run_at_once() -> None:
    lock = threading.Lock()
    release = threading.Event()
    full = threading.Event()
    now = peak = 0

    async def compute() -> None:
        nonlocal now, peak
        with lock:
            now += 1
            peak = max(peak, now)
            if now == METRICS_THREADS:
                full.set()
        assert release.wait(WAIT)
        with lock:
            now -= 1

    running = asyncio.gather(*(run_in_metrics_thread(compute()) for _ in range(METRICS_THREADS * 3)))
    assert await asyncio.to_thread(full.wait, WAIT)
    release.set()
    await running
    assert peak == METRICS_THREADS


@pytest.mark.asyncio
async def test_shutdown_closes_every_threads_connection() -> None:
    conns = [get_connection(), await run_in_metrics_thread(_connection())]
    close_connection()
    for conn in conns:
        with pytest.raises(sqlite3.ProgrammingError, match="closed"):
            _rows(conn)


@pytest.mark.asyncio
async def test_a_read_after_shutdown_opens_a_new_connection() -> None:
    """An app started again in the same process (every test client does) is not handed a closed connection."""
    before = get_connection(), await run_in_metrics_thread(_connection())
    close_connection()
    after = get_connection(), await run_in_metrics_thread(_connection())
    assert not {id(c) for c in before} & {id(c) for c in after}
    assert [_rows(c) for c in after] == [1, 1]


@pytest.mark.asyncio
async def test_shutdown_waits_for_a_computation_still_reading() -> None:
    """Closing a connection a thread is reading would fail that read."""
    reading, release = threading.Event(), threading.Event()

    async def compute() -> int:
        conn = get_connection()
        reading.set()
        assert release.wait(WAIT)
        return _rows(conn)

    computing = asyncio.create_task(run_in_metrics_thread(compute()))
    assert await asyncio.to_thread(reading.wait, WAIT)
    closing = asyncio.create_task(asyncio.to_thread(metrics_sql_connection.close_connection))
    done, _ = await asyncio.wait({closing}, timeout=0.2)
    assert not done
    release.set()
    await closing
    assert await computing == 1


@pytest.mark.asyncio
async def test_an_error_in_the_computation_reaches_the_caller() -> None:
    async def compute() -> None:
        raise LookupError("no such season")

    with pytest.raises(LookupError, match="no such season"):
        await run_in_metrics_thread(compute())
