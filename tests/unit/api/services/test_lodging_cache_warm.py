"""kindred#2803: the weekend cache is cleared only by syncs that write what it
holds, and is warmed in the background instead of on a staff member's click.

Measured on the 2026-09-23 production snapshot: a cold weekend page is ~2.3 s
and a warm one ~0.1 s, and the page was usually cold. Every completed sync
cleared the whole cache -- including the HOURLY `bunk_assignments` sync, which
writes nothing the cache holds -- and nothing re-filled it until somebody
clicked.

The risk the issue names is an incomplete writer-to-table map: a sync that
writes a cached table but is classified as not writing it leaves the board
stale until the TTL. So the map is built from two declared halves, each pinned
here against the code it describes:

* every `@cached_by_year` read DECLARES the PocketBase tables it reads
  (`tables=`), and the declaration is pinned read by read;
* every sync job in the Go registry (`pocketbase/sync/orchestrator.go`'s
  `syncJobMeta`) is classified in `SYNC_JOB_WRITES`, and a job the registry
  gains without a classification fails here, and clears the cache in the
  meantime rather than skipping it.
"""

from __future__ import annotations

import asyncio
import re
import threading
import time
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from pocketbase.models.record import Record

import api.services.lodging_cache_warm as lodging_warm
from api.constants.sync_job_writes import SYNC_JOB_WRITES, sync_writes_any
from api.dependencies import LODGING_CACHE_BACKSTOP_SECONDS, lodging_cache
from api.services.lodging_cache import CACHED_TABLES_ATTR, LodgingYearCache, cached_by_year
from api.services.lodging_cache_warm import (
    WARM_CONCURRENCY,
    cached_read_tables,
    current_season_year,
    reads_depending_on,
    refresh_lodging_cache_forever,
    sync_invalidates_lodging_cache,
    synced_season_years,
    warm_lodging_year,
)
from api.services.lodging_repository import LodgingRepository
from api.services.lodging_roster_service import LodgingRosterService

REPO_ROOT = Path(__file__).resolve().parents[4]
ORCHESTRATOR_GO = REPO_ROOT / "pocketbase" / "sync" / "orchestrator.go"


@pytest.fixture(autouse=True)
def _reset_lodging_cache() -> Any:
    lodging_cache.invalidate_all()
    yield
    lodging_cache.invalidate_all()


# --------------------------------------------------------------- the map


# What each cached read reads, by PocketBase table -- including the tables a
# FILTER or an EXPAND reaches through a relation, because a sync rewriting
# `camp_sessions.session_type` or `persons.household_id` changes the answer as
# surely as one rewriting `attendees`.
EXPECTED_CACHED_READ_TABLES = {
    "fetch_households": {"households"},
    "fetch_prior_household_cm_ids": {"attendees", "camp_sessions", "persons"},
    "fetch_family_enrolled_household_cm_ids": {"attendees", "camp_sessions", "persons"},
    "fetch_family_enrolled_attendees": {"attendees", "camp_sessions", "persons"},
    "fetch_live_assignments": {"lodging_assignments"},
    "fetch_prior_adult_person_cm_ids": {"attendees", "camp_sessions"},
    "fetch_prior_adult_reg_person_cm_ids": {"attendees", "camp_sessions"},
    "fetch_adult_weekend_attendees": {"attendees", "camp_sessions"},
    "fetch_adult_cabin_values": {"person_custom_values", "persons", "custom_field_defs"},
    "fetch_adult_need_values": {"person_custom_values", "persons", "custom_field_defs"},
    # kindred#2759: the answers filter reaches `submission.year`, already covered.
    "fetch_jotform_bunking_rows": {"jotform_forms", "jotform_submissions", "jotform_answers"},
    "fetch_family_camp_adults": {"family_camp_adults"},
    "fetch_family_camp_registrations": {"family_camp_registrations"},
    "fetch_request_text_values": {"person_custom_values", "persons", "custom_field_defs", "original_bunk_requests"},
    "fetch_cabin_assignments_by_household_cm_id": {"family_camp_registrations", "households"},
    # kindred#3197: the Jotform queue's reads, cached per weekend in the same cache.
    "jotform_queue_forms": {"jotform_forms"},
    "jotform_queue_submissions": {"jotform_submissions"},
    "jotform_queue_answers": {"jotform_answers", "jotform_submissions"},
    "jotform_queue_guests": {"attendees", "persons", "camp_sessions"},
}

# The syncs that write at least one of those tables. Pinned as a literal so a
# change to either half of the map shows up here as a reviewed diff rather
# than as a silent change of behaviour.
EXPECTED_INVALIDATING_SYNCS = {
    "sessions",  # camp_sessions
    "attendees",  # attendees
    "persons",  # persons + households
    "custom_field_defs",  # custom_field_defs
    "person_custom_values",  # person_custom_values
    "person_custom_values_family_camp",  # person_custom_values (bounded daily pass)
    "family_camp_derived",  # family_camp_adults, family_camp_registrations
    "lodging_assignments",  # lodging_assignments
    "normalize_geographic",  # persons (normalized_* columns)
    "reconcile_request_lifecycle",  # original_bunk_requests
    "bunk_requests",  # original_bunk_requests
    "process_requests",  # original_bunk_requests (`processed`, via the Python processor)
    "jotform_submissions",  # jotform_forms, jotform_submissions, jotform_answers
}


def _go_registry_job_ids() -> list[str]:
    """Job ids out of `syncJobMeta`, validated the way
    `frontend/src/test/backendSyncJobIds.ts` validates them: every `{ID:`
    token must yield exactly one id, so a row this regex cannot read fails
    loudly instead of being skipped."""
    source = ORCHESTRATOR_GO.read_text()
    start = source.index("var syncJobMeta = []JobMeta{")
    end = source.index("\n}", start)
    table = source[start:end]
    ids = re.findall(r'^\t\{ID: "([a-z0-9_]+)",', table, flags=re.MULTILINE)
    assert len(ids) == table.count("{ID:"), "a syncJobMeta row this parser could not read"
    assert ids, "parsed no job ids at all"
    return ids


class TestCachedReadsDeclareTheirTables:
    def test_every_cached_read_declares_exactly_the_tables_it_reads(self) -> None:
        assert {name: set(tables) for name, tables in cached_read_tables().items()} == EXPECTED_CACHED_READ_TABLES

    def test_a_cached_read_cannot_be_declared_without_tables(self) -> None:
        """An empty declaration would make every sync look like a non-writer."""
        with pytest.raises(ValueError, match="tables"):
            cached_by_year(LodgingYearCache(), tables=())


class TestSyncJobWritesCoverTheGoRegistry:
    def test_every_go_sync_job_is_classified(self) -> None:
        assert sorted(SYNC_JOB_WRITES) == sorted(_go_registry_job_ids())

    def test_the_invalidating_syncs_are_exactly_the_writers_of_a_cached_table(self) -> None:
        invalidating = {job for job in SYNC_JOB_WRITES if sync_invalidates_lodging_cache(job)}
        assert invalidating == EXPECTED_INVALIDATING_SYNCS


class TestWhichSyncsClearTheCache:
    def test_the_hourly_bunk_assignments_sync_does_not_clear_it(self) -> None:
        """The measured cause: `0 * * * *` cleared a cache none of whose reads
        touch `bunk_assignments`."""
        assert not sync_invalidates_lodging_cache("bunk_assignments")

    @pytest.mark.parametrize("sync_type", ["attendees", "persons", "family_camp_derived", "person_custom_values"])
    def test_a_writer_of_a_cached_table_clears_it(self, sync_type: str) -> None:
        assert sync_invalidates_lodging_cache(sync_type)

    def test_no_sync_type_clears_it(self) -> None:
        """The endpoint's other callers (the PocketBase config hook, the
        registration-dates panel) name no sync -- they keep today's behaviour."""
        assert sync_invalidates_lodging_cache(None)

    def test_an_unclassified_sync_type_clears_it(self) -> None:
        """Fail safe: a job nobody classified yet may write anything."""
        assert sync_invalidates_lodging_cache("a_job_added_next_month")


# ------------------------------------------------------- generation guard


class TestAFetchThatStraddlesAClearIsNotCached:
    @pytest.mark.asyncio
    async def test_a_result_read_before_the_clear_is_not_written_back_after_it(self) -> None:
        """The race a background warm makes likely: the warm starts reading,
        a sync lands and clears the cache, then the warm's PRE-sync answer
        arrives. Written back, it would sit there until the TTL."""
        cache = LodgingYearCache()
        release = asyncio.Event()
        calls: list[int] = []

        class Repo:
            @cached_by_year(cache, tables=("households",))
            async def fetch_thing(self, year: int) -> dict[str, int]:
                calls.append(year)
                await release.wait()
                return {"answer": len(calls)}

        in_flight = asyncio.create_task(Repo().fetch_thing(2026))
        await asyncio.sleep(0)
        cache.invalidate_all()
        release.set()

        # The caller still gets its answer...
        assert await in_flight == {"answer": 1}
        # ...but the cache does not keep it.
        assert cache.get("fetch_thing", 2026) is None

    @pytest.mark.asyncio
    async def test_a_fetch_with_no_clear_in_between_is_cached_as_before(self) -> None:
        cache = LodgingYearCache()

        class Repo:
            @cached_by_year(cache, tables=("households",))
            async def fetch_thing(self, year: int) -> dict[str, int]:
                return {"answer": year}

        await Repo().fetch_thing(2026)

        assert cache.get("fetch_thing", 2026) == {"answer": 2026}


# ------------------------------------------------------------------ warm


def _session_row(cm_id: int, session_type: str, year: int) -> dict[str, Any]:
    return {
        "id": f"s_{cm_id}",
        "cm_id": cm_id,
        "year": year,
        "session_type": session_type,
        "name": f"Weekend {cm_id}",
        "start_date": f"{year}-06-05 00:00:00.000Z",
        "end_date": f"{year}-06-07 00:00:00.000Z",
        "sort_order": 1,
    }


def _fake_pb(year: int) -> MagicMock:
    """Every collection empty except `camp_sessions`, which holds one family
    and one adult weekend -- enough for build_roster and build_summary to run
    every branch that issues a cached read."""
    sessions = [_session_row(1000001, "family", year), _session_row(1000002, "adult", year)]
    pb = MagicMock()
    collections: dict[str, MagicMock] = {}

    def collection(name: str) -> MagicMock:
        if name not in collections:
            coll = MagicMock()
            if name == "camp_sessions":

                def sessions_for(batch: int = 100, query_params: dict[str, Any] | None = None) -> list[Record]:
                    flt = (query_params or {}).get("filter", "")
                    match = re.search(r"cm_id = (\d+)", flt)
                    rows = [s for s in sessions if not match or s["cm_id"] == int(match.group(1))]
                    return [Record(dict(r)) for r in rows]

                coll.get_full_list.side_effect = sessions_for
            else:
                coll.get_full_list.return_value = []
            listing = MagicMock()
            listing.items = []
            listing.total_items = 0
            coll.get_list.return_value = listing
            collections[name] = coll
        return collections[name]

    pb.collection.side_effect = collection
    return pb


async def _misses_during(action: Any) -> int:
    with patch.object(lodging_cache, "set", wraps=lodging_cache.set) as spy:
        await action()
    return spy.call_count


class TestTheWarmCapsItsPocketBaseConcurrency:
    """kindred#3197 fix 5: the warm used to `gather` every year read at once,
    which the 12-08 bench measured at 6-9 concurrent PocketBase requests
    against a target of 5 -- both production cores pinned, and a staff click
    landing mid-warm queued behind the whole batch. The warm now runs at most
    WARM_CONCURRENCY reads at a time. Staff-click reads are not gated here;
    routing them through the shared `pb_read` gate is kindred#3175's call.
    """

    def test_the_cap_is_three(self) -> None:
        assert WARM_CONCURRENCY == 3

    @staticmethod
    def _counting_pb(fail_first: bool = False) -> tuple[MagicMock, dict[str, int]]:
        """A PocketBase whose every `get_full_list` takes a moment, counting
        how many run at once. Counted at the SDK call, below `_page`, because
        that is where a PocketBase request actually starts: some warm reads
        page more than one collection at a time inside themselves."""
        stats = {"in_flight": 0, "peak": 0, "calls": 0}
        lock = threading.Lock()

        def get_full_list(batch: int = 100, query_params: dict[str, Any] | None = None) -> list[Any]:
            with lock:
                stats["calls"] += 1
                first = stats["calls"] == 1
                stats["in_flight"] += 1
                stats["peak"] = max(stats["peak"], stats["in_flight"])
            try:
                time.sleep(0.01)
                if fail_first and first:
                    raise RuntimeError("PocketBase hiccup")
                return []
            finally:
                with lock:
                    stats["in_flight"] -= 1

        pb = MagicMock()
        pb.collection.return_value.get_full_list.side_effect = get_full_list
        return pb, stats

    @pytest.mark.asyncio
    async def test_no_more_than_the_cap_page_at_once(self) -> None:
        pb, stats = self._counting_pb()

        await warm_lodging_year(2027, pb=pb)

        # Sanity: without a cap, this many reads would overlap far past it.
        assert stats["calls"] > WARM_CONCURRENCY
        assert stats["peak"] <= WARM_CONCURRENCY

    @pytest.mark.asyncio
    async def test_a_failed_read_does_not_stop_the_others(self) -> None:
        """The cap must keep the warm's never-raises contract: one read that
        fails frees its slot, and every other read still runs."""
        pb, stats = self._counting_pb(fail_first=True)

        await warm_lodging_year(2027, pb=pb)

        assert stats["calls"] > WARM_CONCURRENCY

    @pytest.mark.asyncio
    async def test_a_staff_read_is_not_gated(self) -> None:
        """Only the warm's own repository is capped. A board request builds a
        fresh LodgingRepository whose own reads never wait on the warm's gate
        (one that coalesces onto a read the warm has in flight waits for that
        read, as it always did -- single-flight per key)."""
        assert LodgingRepository(MagicMock())._read_gate is None

    @pytest.mark.asyncio
    async def test_a_staff_read_the_warm_has_not_started_does_not_wait_for_it(self) -> None:
        """Scan finding on #3495: gating only inside `_page` let every warm
        read take its single-flight key lock at once and then queue on the
        gate holding it, so a board click mid-warm coalesced onto all of them
        and waited for the whole capped warm to drain. A read the warm has
        not reached yet must hold no key lock: the click reads it itself."""
        warm_pb, _ = self._counting_pb()
        warm = asyncio.create_task(warm_lodging_year(2027, pb=warm_pb))
        await asyncio.sleep(0.005)  # every warm read has started and is waiting
        staff_pb = MagicMock()
        staff_pb.collection.return_value.get_full_list.return_value = []

        # Last in `_year_reads`: the warm reaches it after the other reads.
        await LodgingRepository(staff_pb).fetch_jotform_bunking_rows(2027)

        assert staff_pb.collection.return_value.get_full_list.called
        assert not warm.done()
        await warm


class TestTheWarmCoversEveryCachedReadAPageIssues:
    """Pinned against the pages themselves rather than against a list: after a
    warm, the landing and BOTH grains of weekend board must not miss the
    cache once. A read added to `build_roster` without a matching warm fails
    here."""

    @pytest.mark.asyncio
    @pytest.mark.parametrize(
        "year",
        [
            pytest.param(2026, id="2026-board"),
            # From the 2027 board, last season is a live-housing season and the
            # family card reads two different cached reads (kindred#2775).
            pytest.param(2027, id="2027-board-live-housing-last-year"),
        ],
    )
    async def test_no_page_misses_the_cache_after_a_warm(self, year: int) -> None:
        pb = _fake_pb(year)
        service = LodgingRosterService(LodgingRepository(pb))

        # Sanity: without a warm, the board does miss -- so zero below means
        # something.
        assert await _misses_during(lambda: service.build_roster(year, 1000001)) > 0
        lodging_cache.invalidate_all()

        await warm_lodging_year(year, pb=pb)

        assert await _misses_during(lambda: service.build_summary(year)) == 0
        assert await _misses_during(lambda: service.build_roster(year, 1000001)) == 0
        assert await _misses_during(lambda: service.build_roster(year, 1000002)) == 0
        # kindred#2759: a bunking.manage caller's adult board also reads the
        # Jotform bunking rows -- the read a staff link/ignore/unlink clears.
        # The router passes include_bunking_request for exactly those callers.
        assert await _misses_during(lambda: service.build_roster(year, 1000002, include_bunking_request=True)) == 0

    @pytest.mark.asyncio
    async def test_a_family_board_with_adult_reg_adults_misses_nothing_either(self) -> None:
        """The board reads need answers and adult history only when the paired
        Adult Reg session has someone in it, which the fake above never does."""
        pb = _fake_pb(2027)
        repo = LodgingRepository(pb)
        person = Record({"cm_id": 1000060, "first_name": "Olivia", "last_name": "Chen", "household_id": 2000009})
        attendee = Record({"person_id": 1000060})
        attendee.expand = {"person": person}
        service = LodgingRosterService(repo)

        with patch.object(repo, "fetch_adult_reg_attendees", AsyncMock(return_value=[attendee])):
            # Sanity: unwarmed, the board itself fills the adult-history read.
            await service.build_roster(2027, 1000001)
            assert lodging_cache.get("fetch_prior_adult_reg_person_cm_ids", 2027) is not None
            lodging_cache.invalidate_all()

            await warm_lodging_year(2027, pb=pb)
            assert await _misses_during(lambda: service.build_roster(2027, 1000001)) == 0

    @pytest.mark.asyncio
    async def test_a_failed_warm_is_logged_not_raised(self) -> None:
        """A warm runs with nobody waiting on it; a PocketBase outage must not
        become an unhandled task exception."""
        pb = MagicMock()
        pb.collection.side_effect = RuntimeError("pocketbase is down")

        await warm_lodging_year(2026, pb=pb)  # does not raise


class TestCurrentSeasonYear:
    @pytest.mark.asyncio
    async def test_is_the_year_the_frontend_defaults_to(self) -> None:
        """`_configured_year` on the sync-status payload is what
        CurrentYearContext defaults the board to, so it is the year worth
        having warm."""
        pb = MagicMock()
        pb.send.return_value = {"_configured_year": 2027}

        assert await current_season_year(pb) == 2027
        assert pb.send.call_args[0][0] == "/api/custom/sync/status"

    @pytest.mark.asyncio
    async def test_falls_back_to_the_season_env_then_the_calendar(self, monkeypatch: pytest.MonkeyPatch) -> None:
        pb = MagicMock()
        pb.send.side_effect = RuntimeError("unreachable")
        monkeypatch.setenv("CAMPMINDER_SEASON_ID", "2025")

        assert await current_season_year(pb) == 2025

    @pytest.mark.asyncio
    async def test_the_last_resort_follows_the_october_15_rollover(self, monkeypatch: pytest.MonkeyPatch) -> None:
        """No status and no override: the season rule, not the calendar year.
        On Oct 20 2026 the primary is 2027, so the warm covers [2027, 2026]
        (CodeRabbit on #3211)."""
        pb = MagicMock()
        pb.send.side_effect = RuntimeError("unreachable")
        monkeypatch.delenv("CAMPMINDER_SEASON_ID", raising=False)
        monkeypatch.setattr(lodging_warm, "_utcnow", lambda: datetime(2026, 10, 20, 10, 0, tzinfo=UTC))

        assert await current_season_year(pb) == 2027
        assert await synced_season_years(pb) == [2027, 2026]


class TestSyncedSeasonYears:
    @pytest.mark.asyncio
    async def test_reads_the_status(self) -> None:
        pb = MagicMock()
        pb.send.return_value = {"_configured_year": 2027, "_synced_years": [2027, 2026]}

        assert await synced_season_years(pb) == [2027, 2026]

    @pytest.mark.asyncio
    async def test_falls_back_to_primary_and_prior(self) -> None:
        pb = MagicMock()
        pb.send.return_value = {"_configured_year": 2027}

        assert await synced_season_years(pb) == [2027, 2026]

    @pytest.mark.asyncio
    async def test_the_warm_covers_the_prior_season_board(self, monkeypatch: pytest.MonkeyPatch) -> None:
        pb = MagicMock()
        pb.send.return_value = {"_configured_year": 2027, "_synced_years": [2027, 2026]}
        monkeypatch.setattr(lodging_warm, "default_pb", pb)
        warmed: list[int] = []

        async def fake_warm(year: int, **_: Any) -> None:
            warmed.append(year)

        monkeypatch.setattr(lodging_warm, "warm_lodging_year", fake_warm)
        await lodging_warm._warm_current_season()

        assert warmed == [2027, 2026]

    @pytest.mark.asyncio
    async def test_the_refresher_default_covers_both_seasons(self, monkeypatch: pytest.MonkeyPatch) -> None:
        pb = MagicMock()
        pb.send.return_value = {"_configured_year": 2027, "_synced_years": [2027, 2026]}
        monkeypatch.setattr(lodging_warm, "default_pb", pb)
        warmed: list[int] = []

        async def fake_warm(year: int) -> None:
            warmed.append(year)

        async def stop(_: float) -> None:
            raise asyncio.CancelledError

        with pytest.raises(asyncio.CancelledError):
            await refresh_lodging_cache_forever(interval=1.0, warm=fake_warm, sleep=stop)
        assert warmed == [2027, 2026]


class TestTheRefresher:
    @pytest.mark.asyncio
    async def test_warms_at_once_then_clears_and_rewarms_every_interval(self) -> None:
        """TTL expiry is a clear like any other, so it is followed by a warm
        too: the staleness bound stays the TTL, and the page stays warm."""
        warmed: list[int] = []
        cleared_before_rewarm: list[bool] = []

        async def fake_warm(year: int) -> None:
            cleared_before_rewarm.append(lodging_cache.get("fetch_households", year) is None)
            warmed.append(year)
            lodging_cache.set("fetch_households", year, {"hh": object()})

        async def fake_year() -> int:
            return 2026

        task = asyncio.create_task(refresh_lodging_cache_forever(interval=0.01, warm=fake_warm, year=fake_year))
        for _ in range(200):
            await asyncio.sleep(0.005)
            if len(warmed) >= 3:
                break
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task

        assert warmed[:3] == [2026, 2026, 2026]
        # Each re-warm starts from a cleared cache, never from its own last answer.
        assert all(cleared_before_rewarm[:3])


class TestBackgroundWarmsCoalesce:
    """`POST /api/metrics/cache/invalidate` skips auth, and every open tab
    fires it on every sync completion. Each call that clears the cache asks
    for a warm, and `invalidate_all()` drops the per-key lock map, so warms of
    different generations never share a fetch. A burst therefore ran N full
    warms side by side -- every one but the last thrown away by the generation
    guard, all of them holding `asyncio.to_thread` workers a staff member's
    own request needs. One warm runs at a time; a request that lands mid-warm
    becomes ONE rerun after it, which is all a burst ever needs."""

    @pytest.mark.asyncio
    async def test_a_burst_runs_one_warm_at_a_time_and_one_rerun(self, monkeypatch: pytest.MonkeyPatch) -> None:
        from api.services import lodging_cache_warm as warm_module

        running = 0
        peak = 0
        runs = 0
        release = asyncio.Event()

        async def fake_warm_current_season() -> None:
            nonlocal running, peak, runs
            running += 1
            runs += 1
            peak = max(peak, running)
            await release.wait()
            running -= 1

        monkeypatch.setattr(warm_module, "_warm_current_season", fake_warm_current_season)

        warm_module.schedule_lodging_warm()
        await asyncio.sleep(0)  # the first warm is now reading
        for _ in range(9):
            warm_module.schedule_lodging_warm()
        await asyncio.sleep(0)
        release.set()
        for _ in range(50):
            await asyncio.sleep(0)

        assert peak == 1
        # The first warm, plus ONE rerun for the nine that arrived while it ran.
        assert runs == 2

    @pytest.mark.asyncio
    async def test_a_request_after_the_warm_finished_starts_a_new_one(self, monkeypatch: pytest.MonkeyPatch) -> None:
        from api.services import lodging_cache_warm as warm_module

        runs = 0

        async def fake_warm_current_season() -> None:
            nonlocal runs
            runs += 1

        monkeypatch.setattr(warm_module, "_warm_current_season", fake_warm_current_season)

        warm_module.schedule_lodging_warm()
        for _ in range(10):
            await asyncio.sleep(0)
        warm_module.schedule_lodging_warm()
        for _ in range(10):
            await asyncio.sleep(0)

        assert runs == 2


def test_the_jotform_pull_writes_exactly_its_three_tables() -> None:
    from api.constants.collections import JOTFORM_ANSWERS, JOTFORM_FORMS, JOTFORM_SUBMISSIONS
    from api.constants.sync_job_writes import SYNC_JOB_WRITES

    assert SYNC_JOB_WRITES["jotform_submissions"] == frozenset({JOTFORM_FORMS, JOTFORM_SUBMISSIONS, JOTFORM_ANSWERS})


# ----------------------------------------------------- one read's eviction


class TestInvalidatingOneRead:
    """kindred#2839 follow-up: a Jotform staff write drops only the reads that
    depend on Jotform tables, not the whole year."""

    def test_it_drops_that_read_of_that_year_alone(self) -> None:
        cache = LodgingYearCache()
        cache.set("fetch_a", 2026, 1)
        cache.set("fetch_a", 2025, 2)
        cache.set("fetch_b", 2026, 3)

        cache.invalidate_read("fetch_a", 2026)

        assert (cache.get("fetch_a", 2026), cache.get("fetch_a", 2025), cache.get("fetch_b", 2026)) == (None, 2, 3)

    @pytest.mark.asyncio
    async def test_a_fetch_that_straddles_it_is_not_written_back(self) -> None:
        cache = LodgingYearCache()
        release = asyncio.Event()

        class Repo:
            @cached_by_year(cache, tables=("jotform_submissions",))
            async def fetch_thing(self, year: int) -> dict[str, int]:
                await release.wait()
                return {"answer": year}

        in_flight = asyncio.create_task(Repo().fetch_thing(2026))
        await asyncio.sleep(0)
        cache.invalidate_read("fetch_thing", 2026)
        release.set()

        assert await in_flight == {"answer": 2026}
        assert cache.get("fetch_thing", 2026) is None

    def test_the_reads_a_table_reaches_are_the_ones_that_declared_it(self) -> None:
        assert reads_depending_on(frozenset({"jotform_submissions"})) == (
            "fetch_jotform_bunking_rows",
            "jotform_queue_submissions",
            "jotform_queue_answers",
        )
        assert reads_depending_on(frozenset({"lodging_write_ins"})) == ()


class TestSixHourBackstop:
    """The timed refresh only repairs a MISSED sync-completion invalidate, so it is a six-hour backstop."""

    def test_the_constant_and_the_cache_ttl_agree(self) -> None:
        assert LODGING_CACHE_BACKSTOP_SECONDS == 21_600
        assert lodging_cache.ttl_seconds == LODGING_CACHE_BACKSTOP_SECONDS

    @pytest.mark.asyncio
    async def test_the_refresher_waits_the_interval_it_was_given(self) -> None:
        sleeps: list[float] = []

        async def fake_sleep(seconds: float) -> None:
            sleeps.append(seconds)
            if len(sleeps) >= 2:
                raise asyncio.CancelledError

        async def fake_warm(year: int) -> None:
            return None

        async def fake_year() -> int:
            return 2026

        with pytest.raises(asyncio.CancelledError):
            await refresh_lodging_cache_forever(interval=77.0, warm=fake_warm, year=fake_year, sleep=fake_sleep)
        assert sleeps == [77.0, 77.0]

    @pytest.mark.asyncio
    async def test_the_started_refresher_runs_on_the_backstop(self, monkeypatch: pytest.MonkeyPatch) -> None:
        seen: dict[str, Any] = {}

        async def fake_loop(**kwargs: Any) -> None:
            seen.update(kwargs)

        monkeypatch.setattr(lodging_warm, "refresh_lodging_cache_forever", fake_loop)
        await lodging_warm.start_lodging_cache_refresher()
        assert seen["interval"] == 21_600

    def test_a_lodging_assignments_completion_clears_the_live_assignments_read(self) -> None:
        """The Go hook that replays a staff-resolved queue row reports sync_type=lodging_assignments; that call
        must reach fetch_live_assignments' cache entry, the one cached read a non-sync writer can change."""
        tables = getattr(LodgingRepository.fetch_live_assignments, CACHED_TABLES_ATTR)
        assert sync_writes_any("lodging_assignments", tables)
