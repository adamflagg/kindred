"""The Jotform queue's reads are cached per weekend, and dropped by every writer (kindred#3197).

The adult weekend board asks for the queue three times on one load: the
weekend's queue for the live board, again for the restored scenario, and the
year's queue for the "From Jotform" picker. Each call re-read forms,
submissions, every answer and the enrolled guests: about 1 of the board's 1.4
CPU-s on the #3197 bench. With a cache the service reads each (read, weekend)
once and keeps it until a write changes it.

Who writes what the cached reads return, and how each one drops them:

* the Go `jotform_submissions` sync (forms, submissions, answers) and the
  CampMinder `attendees` / `persons` / `sessions` syncs (the guests): their
  completion clears the lodging year cache, which holds these reads, because the
  reads declare those tables (`JOTFORM_QUEUE_READ_TABLES`);
* the Jotform admin's staff writes (link, ignore, unlink, a write-in link, a
  form save): `_roster_changed` drops every read depending on a Jotform table,
  for every weekend of the year. They write no attendee, so the guests stay.

The write-ins and the weekend's scenarios are read every time: the board writes
them on every placement.
"""

from collections.abc import Iterator
from typing import Any
from unittest.mock import call, patch

import pytest

from api.constants.collections import (
    ATTENDEES,
    CAMP_SESSIONS,
    JOTFORM_ANSWERS,
    JOTFORM_FORMS,
    JOTFORM_SUBMISSIONS,
    PERSONS,
)
from api.dependencies import lodging_cache
from api.services.jotform_admin_service import JotformAdminService, _roster_changed
from api.services.lodging_cache import LodgingYearCache
from api.services.lodging_cache_warm import reads_depending_on, sync_invalidates_lodging_cache
from tests.unit.api.services.test_jotform_weekend_queue import WW_CM, YEAR, _scoping_repo, _two_weekends

CACHED = ("fetch_forms", "fetch_submissions", "fetch_answers", "fetch_enrolled_guests")
UNCACHED = ("fetch_live_write_ins", "fetch_draft_write_ins", "fetch_weekend_scenarios", "fetch_jotform_sessions")


async def _board_load(service: JotformAdminService) -> list[dict[str, Any]]:
    """What the adult board asks for on one load, in a saved scenario."""
    return [
        (await service.build_queue(YEAR, session_cm_id=WW_CM)).model_dump(),
        (await service.build_queue(YEAR, session_cm_id=WW_CM, scenario="scn_a")).model_dump(),
        (await service.build_queue(YEAR)).model_dump(),
    ]


def _reset(repo: Any) -> None:
    for name in (*CACHED, *UNCACHED):
        getattr(repo, name).reset_mock()


@pytest.fixture
def shared_cache() -> Iterator[LodgingYearCache]:
    """The process-wide cache `_roster_changed` drops reads from, emptied around the test."""
    lodging_cache.invalidate_all()
    with patch("api.services.jotform_admin_service.schedule_lodging_warm"):
        yield lodging_cache
    lodging_cache.invalidate_all()


class TestOneReadPerWeekend:
    @pytest.mark.asyncio
    async def test_a_board_load_reads_each_weekend_once(self) -> None:
        repo = _scoping_repo(_two_weekends())

        await _board_load(JotformAdminService(repo, queue_cache=LodgingYearCache()))

        repo.fetch_forms.assert_awaited_once_with(YEAR)
        for name in ("fetch_submissions", "fetch_answers", "fetch_enrolled_guests"):
            assert getattr(repo, name).await_args_list == [
                call(YEAR, session_cm_id=WW_CM),
                call(YEAR, session_cm_id=None),
            ], name

    @pytest.mark.asyncio
    async def test_the_next_load_reads_only_the_uncached_rows(self) -> None:
        repo = _scoping_repo(_two_weekends())
        service = JotformAdminService(repo, queue_cache=LodgingYearCache())
        await _board_load(service)
        _reset(repo)

        await _board_load(service)

        for name in CACHED:
            getattr(repo, name).assert_not_awaited()
        assert repo.fetch_live_write_ins.await_count == 3
        assert repo.fetch_draft_write_ins.await_count == 3

    @pytest.mark.asyncio
    async def test_the_cached_queue_is_the_uncached_queue(self) -> None:
        data = _two_weekends()
        uncached = await _board_load(JotformAdminService(_scoping_repo(data)))
        cached_service = JotformAdminService(_scoping_repo(data), queue_cache=LodgingYearCache())

        cold = await _board_load(cached_service)
        warm = await _board_load(cached_service)

        assert cold == uncached
        assert warm == uncached
        # The fixture fills every list the cached reads feed.
        assert all(load["unmatched"] or load["resolved"] for load in uncached)


class TestEveryWriterDropsIt:
    @pytest.mark.asyncio
    async def test_a_staff_write_drops_the_filings_of_every_weekend_but_not_the_guests(
        self, shared_cache: LodgingYearCache
    ) -> None:
        repo = _scoping_repo(_two_weekends())
        service = JotformAdminService(repo, queue_cache=shared_cache)
        await _board_load(service)
        _reset(repo)

        _roster_changed(YEAR)
        await _board_load(service)

        repo.fetch_forms.assert_awaited_once_with(YEAR)
        for name in ("fetch_submissions", "fetch_answers"):
            assert getattr(repo, name).await_count == 2, name
        repo.fetch_enrolled_guests.assert_not_awaited()

    @pytest.mark.asyncio
    async def test_a_sync_clear_drops_every_read(self, shared_cache: LodgingYearCache) -> None:
        repo = _scoping_repo(_two_weekends())
        service = JotformAdminService(repo, queue_cache=shared_cache)
        await _board_load(service)
        _reset(repo)

        shared_cache.invalidate_all()
        await _board_load(service)

        for name in CACHED:
            getattr(repo, name).assert_awaited()

    def test_the_reads_declare_the_tables_they_depend_on(self) -> None:
        assert {"jotform_queue_forms", "jotform_queue_submissions", "jotform_queue_answers"} <= set(
            reads_depending_on(frozenset({JOTFORM_FORMS, JOTFORM_SUBMISSIONS, JOTFORM_ANSWERS}))
        )
        assert "jotform_queue_answers" in reads_depending_on(frozenset({JOTFORM_SUBMISSIONS}))
        for table in (ATTENDEES, PERSONS, CAMP_SESSIONS):
            assert "jotform_queue_guests" in reads_depending_on(frozenset({table})), table

    @pytest.mark.parametrize("sync_type", ["jotform_submissions", "attendees", "persons", "sessions"])
    def test_the_syncs_that_write_them_clear_them(self, sync_type: str) -> None:
        assert sync_invalidates_lodging_cache(sync_type)


def test_the_queue_endpoint_caches_in_the_lodging_year_cache() -> None:
    from api.routers.jotform import _service

    assert _service().queue_cache is lodging_cache


def test_without_a_cache_nothing_is_cached() -> None:
    assert JotformAdminService(_scoping_repo(_two_weekends())).queue_cache is None
