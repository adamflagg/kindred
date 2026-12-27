"""The PocketBase repository's read of when each application it had seen unfinished was sent in."""

from types import SimpleNamespace
from typing import Any
from unittest.mock import MagicMock

import pytest

from api.services.metrics_repository import MetricsRepository


def _row(pid: int, session: int | None, detected: str) -> Any:
    expand = {"session": SimpleNamespace(cm_id=session)} if session else {}
    return SimpleNamespace(person_id=pid, detected_at=detected, expand=expand)


def _repo(rows: list[Any]) -> tuple[MetricsRepository, MagicMock]:
    pb = MagicMock()
    pb.collection.return_value.get_full_list.return_value = rows
    return MetricsRepository(pb), pb


@pytest.mark.asyncio
async def test_the_first_time_each_application_left_unfinished() -> None:
    repo, pb = _repo(
        [
            _row(1001, 101, "2025-11-20 18:00:03.000Z"),
            _row(1001, 101, "2025-11-12 18:00:03.000Z"),
            _row(1001, 102, "2025-12-01 18:00:03.000Z"),
            _row(1002, None, "2025-11-12 18:00:03.000Z"),
        ]
    )

    assert await repo.fetch_sent_in_times(2026) == {
        (1001, 101): "2025-11-12 18:00:03.000Z",
        (1001, 102): "2025-12-01 18:00:03.000Z",
    }
    pb.collection.assert_called_once_with("attendee_status_history")
    query = pb.collection.return_value.get_full_list.call_args.kwargs["query_params"]
    assert "year = 2026" in query["filter"]
    assert 'old_status = "incomplete"' in query["filter"]


@pytest.mark.asyncio
async def test_one_cleared_and_sent_in_after_all_was_sent_in_then() -> None:
    """Clearing a form does not send it in. One the sync never saw sent in still reads when it was cleared: it can have
    gone in between two syncs (``applications.py``)."""

    def step(pid: int, old: str, new: str, detected: str) -> Any:
        row = _row(pid, 101, detected)
        row.old_status, row.new_status = old, new
        return row

    repo, _ = _repo(
        [
            step(1001, "none", "applied", "2025-12-01 18:00:03.000Z"),
            step(1001, "incomplete", "none", "2025-11-17 18:00:03.000Z"),
            step(1002, "incomplete", "none", "2025-11-17 18:00:03.000Z"),
            step(1002, "none", "incomplete", "2025-11-20 18:00:03.000Z"),
            step(1002, "incomplete", "applied", "2025-12-02 18:00:03.000Z"),
            step(1003, "incomplete", "none", "2025-11-18 18:00:03.000Z"),
            step(1004, "none", "applied", "2025-11-19 18:00:03.000Z"),  # never seen unfinished
        ]
    )

    assert await repo.fetch_sent_in_times(2026) == {
        (1001, 101): "2025-12-01 18:00:03.000Z",
        (1002, 101): "2025-12-02 18:00:03.000Z",
        (1003, 101): "2025-11-18 18:00:03.000Z",
    }


@pytest.mark.asyncio
async def test_a_read_that_fails_is_not_read_as_nobody() -> None:
    """Without these times a form counts from the day it was started: a wrong figure that looks right."""
    repo, pb = _repo([])
    pb.collection.return_value.get_full_list.side_effect = RuntimeError("PocketBase is down")
    with pytest.raises(RuntimeError):
        await repo.fetch_sent_in_times(2026)
