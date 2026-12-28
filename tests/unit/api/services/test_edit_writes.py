"""A staff edit clears the caches built from the table it writes, and no others."""

from __future__ import annotations

from collections.abc import Iterator
from unittest.mock import patch

import pytest

from api.constants.collections import SESSION_LINEAGES
from api.constants.sync_job_writes import EDIT_WRITES, SYNC_JOB_WRITES, sync_writes_any
from api.routers.metrics import invalidate_server_caches


@pytest.fixture(autouse=True)
def _no_warms() -> Iterator[None]:
    with patch("api.routers.metrics.schedule_lodging_warm"), patch("api.routers.metrics.schedule_aid_warm"):
        yield


def test_an_edit_clears_the_metrics_cache_and_nothing_else() -> None:
    assert set(EDIT_WRITES) & set(SYNC_JOB_WRITES) == set()
    report = invalidate_server_caches("session_lineages")
    assert set(report) == {"cleared", "metrics"}


def test_a_saved_bunk_request_clears_the_friend_graphs_and_nothing_else() -> None:
    assert set(invalidate_server_caches("bunk_request_edit")) == {"cleared", "graph"}


def test_an_edit_writes_only_its_own_table() -> None:
    assert sync_writes_any("session_lineages", {SESSION_LINEAGES})
    assert not sync_writes_any("session_lineages", {"camp_sessions", "attendees"})


def test_a_name_in_neither_list_still_clears_everything() -> None:
    assert sync_writes_any("something_new", {"camp_sessions"})
