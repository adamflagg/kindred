"""Layer 1 of the Camperships cache (api/services/aid_sync_inputs.py): the season's sync-written inputs, read whole
once per year and joined in Python.

These pin the read pattern (one paged read per table, never a filter through a relation), the cache's lifetime
(within the TTL nothing is re-read, concurrent callers share one fill, years never mix), what clears it (a sync that
writes one of its tables), and the classification it rests on (no staff write targets one of its tables). What the
repository methods built on it RETURN is pinned separately, unchanged, in test_aid_sync_inputs_parity.py."""

from __future__ import annotations

import ast
import asyncio
import threading
from pathlib import Path
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

import api.constants.collections as collections
from api.dependencies import AID_INPUTS_BACKSTOP_SECONDS, aid_inputs_cache
from api.services import aid_sync_inputs as layer1
from api.services.aid_build_reads import build_scoped_reads
from api.services.aid_sync_inputs import AID_SYNC_INPUT_TABLES, AidSyncInputs, aid_sync_inputs, schedule_aid_warm
from api.services.financial_aid_intake_repository import ADULT_POC_FIELD_CM_ID, CAMPER_POC_FIELD_CM_ID
from api.services.pb_read import in_background_reads
from tests.unit.api.services.aid_parity_fixture import (
    FA_ID,
    H1,
    H2,
    H4,
    H5,
    H6,
    P1,
    P2,
    P3,
    P4,
    P6_CM,
    PARITY_YEAR,
    PERSON_ID,
    PERSON_PRIOR_ID,
    PRIOR_YEAR,
    parity_pb,
)
from tests.unit.api.services.pb_recording import RecordingPb
from tests.unit.api.services.test_aid_pb_budget import _RELATION_PATH

ROOT = Path(__file__).resolve().parents[4]
YEAR = 2026
FILLED = (
    "persons",
    "households",
    "attendees",
    "person_custom_values",
    "custom_field_defs",
    "financial_aid_applications",
)


def _recording_pb() -> RecordingPb:
    household = SimpleNamespace(id="hh0000000000001", cm_id=4000101, year=YEAR)
    person = SimpleNamespace(id="pp0000000000001", cm_id=1000001, year=YEAR, household_id=4000101, expand={})
    return RecordingPb(
        {
            "households": [household],
            "persons": [person],
            "attendees": [SimpleNamespace(id="at0000000000001", person_id=1000001, year=YEAR, status_id=2, expand={})],
            "custom_field_defs": [
                SimpleNamespace(id="fd0000000000001", cm_id=CAMPER_POC_FIELD_CM_ID),
                SimpleNamespace(id="fd0000000000002", cm_id=ADULT_POC_FIELD_CM_ID),
            ],
            "person_custom_values": [
                SimpleNamespace(id="pv0000000000001", year=YEAR, value="Yes", expand={"person": person})
            ],
        }
    )


# --- the read pattern -----------------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_one_fill_reads_each_input_table_once() -> None:
    pb = _recording_pb()
    inputs = await aid_sync_inputs(pb, YEAR)
    assert isinstance(inputs, AidSyncInputs)
    assert inputs.year == YEAR
    assert {c: pb.count(c) for c in FILLED} == dict.fromkeys(FILLED, 1)
    assert len(pb.calls) == len(FILLED)  # sessions come in through the attendees' expand, never a read of their own


@pytest.mark.asyncio
async def test_no_filter_the_fill_sends_reaches_through_a_relation() -> None:
    pb = _recording_pb()
    await aid_sync_inputs(pb, YEAR)
    assert pb.calls
    assert [f for _, f in pb.calls if _RELATION_PATH.search(f)] == []


@pytest.mark.asyncio
async def test_a_second_call_within_the_ttl_reads_nothing() -> None:
    pb = _recording_pb()
    first = await aid_sync_inputs(pb, YEAR)
    pb.reset()
    second = await aid_sync_inputs(pb, YEAR)
    assert pb.calls == []
    assert second is first


@pytest.mark.asyncio
async def test_concurrent_callers_share_one_fill() -> None:
    pb = _recording_pb()
    results = await asyncio.gather(*(aid_sync_inputs(pb, YEAR) for _ in range(3)))
    assert pb.count("persons") == 1
    assert results[0] is results[1] is results[2]


@pytest.mark.asyncio
async def test_a_cancelled_first_caller_does_not_cancel_the_shared_fill() -> None:
    """A browser disconnect cancels its request; the fill other callers (and the season build) wait on must go on."""
    release = threading.Event()

    class _Gated(RecordingPb):
        def collection(self, name: str) -> Any:
            inner = super().collection(name)
            read = inner.get_full_list

            def gated(batch: int = 500, query_params: dict[str, Any] | None = None) -> list[Any]:
                release.wait(timeout=10)
                return read(batch=batch, query_params=query_params)

            inner.get_full_list = gated  # type: ignore[method-assign]
            return inner

    gated_pb = _Gated(tables=_recording_pb().tables)
    first = asyncio.create_task(aid_sync_inputs(gated_pb, YEAR))
    await asyncio.sleep(0.05)
    second = asyncio.create_task(aid_sync_inputs(gated_pb, YEAR))
    await asyncio.sleep(0.05)
    first.cancel()
    await asyncio.sleep(0.05)
    release.set()
    inputs = await asyncio.wait_for(second, timeout=10)
    assert isinstance(inputs, AidSyncInputs)
    assert {c: gated_pb.count(c) for c in FILLED} == dict.fromkeys(FILLED, 1)


def test_the_cache_is_the_configured_singleton() -> None:
    """A six-hour backstop TTL, and room for three seasons: the two live ones staff work from Oct 15 for months (the
    primary and the one before it, both synced nightly) and the `year - 1` the older one's last-season columns read.
    One year measured 26-30 MB on the 2026-10-07 prod snapshot, on a 1.9 GiB box whose API container is capped at
    1 GiB."""
    assert AID_INPUTS_BACKSTOP_SECONDS == 21_600
    assert aid_inputs_cache.ttl_seconds == AID_INPUTS_BACKSTOP_SECONDS
    assert aid_inputs_cache._max_size == 3


@pytest.mark.asyncio
async def test_a_last_season_read_never_evicts_either_live_season() -> None:
    """After the Oct 15 flip staff work 2027's new requests and 2026's late sessions at once. A report on 2026 reads
    2025 beside it, and that third season must not push out a live one: each would re-read whole on its next click."""
    pb = _recording_pb()
    live = {year: await aid_sync_inputs(pb, year) for year in (YEAR + 1, YEAR)}
    await aid_sync_inputs(pb, YEAR - 1)  # 2026's "last season" columns
    pb.reset()
    for year, filled in live.items():
        assert await aid_sync_inputs(pb, year) is filled
    assert pb.calls == []


# --- the joins --------------------------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_an_unstored_read_is_shared_within_its_scope_and_never_kept() -> None:
    """Reports › Development builds up to five past seasons at once (owner ruling HX-2 C): storing them would evict both
    live seasons from the three slots, and each would re-read whole on its next click."""
    pb = _recording_pb()
    assert not layer1.inputs_are_unstored()
    with build_scoped_reads(), layer1.unstored_inputs():
        assert layer1.inputs_are_unstored()
        first, second = await asyncio.gather(aid_sync_inputs(pb, YEAR), aid_sync_inputs(pb, YEAR))
    assert first is second
    assert first.year == YEAR
    assert pb.count("persons") == 1
    assert aid_inputs_cache.get("load", YEAR) is None
    await aid_sync_inputs(pb, YEAR)
    assert pb.count("persons") == 2


@pytest.mark.asyncio
async def test_an_unstored_read_uses_a_season_already_kept() -> None:
    pb = _recording_pb()
    kept = await aid_sync_inputs(pb, YEAR)
    pb.reset()
    with layer1.unstored_inputs():
        assert await aid_sync_inputs(pb, YEAR) is kept
    assert pb.calls == []


@pytest.mark.asyncio
async def test_years_are_separate_fills_and_never_mix() -> None:
    pb = parity_pb()
    current = await aid_sync_inputs(pb, PARITY_YEAR)
    prior = await aid_sync_inputs(pb, PRIOR_YEAR)
    assert sum(1 for c, _ in pb.calls if c == "persons") == 2
    # P6 (2025 only) shares P1's cm_id: each season holds its own record under that id.
    assert current.person_by_cm_id[P1].id == PERSON_ID[P1]
    assert prior.person_by_cm_id[P6_CM].id == PERSON_PRIOR_ID
    current_ids = {p.id for p in current.person_by_cm_id.values()}
    current_ids |= {p.id for people in current.members_by_household.values() for p in people}
    assert PERSON_PRIOR_ID not in current_ids
    assert {int(h.year) for h in current.household_by_cm_id.values()} == {PARITY_YEAR}
    assert {int(a.year) for rows in current.attendees_by_person_cm_id.values() for a in rows} == {PARITY_YEAR}


@pytest.mark.asyncio
async def test_membership_maps_hold_the_own_household_rule_and_the_four_way_rule() -> None:
    inputs = await aid_sync_inputs(parity_pb(), PARITY_YEAR)
    own = {h: [int(p.cm_id) for p in people] for h, people in inputs.persons_by_household_id.items()}
    assert own == {H1: [P1], H2: [P2], 4000103: [P3], H5: [P4]}
    four_way = {h: [int(p.cm_id) for p in people] for h, people in inputs.members_by_household.items()}
    # In PocketBase-id order: P2's id sorts before P1's.
    assert four_way == {H1: [P2, P1], H2: [P2], 4000103: [P3], H4: [P3], H5: [P4], H6: [P4]}


@pytest.mark.asyncio
async def test_attendees_hold_every_status_with_person_and_session_expanded() -> None:
    inputs = await aid_sync_inputs(parity_pb(), PARITY_YEAR)
    rows = inputs.attendees_by_person_cm_id[P2]
    assert sorted(int(a.status_id) for a in rows) == [32, 256]
    assert all(set(a.expand) == {"person", "session"} for a in rows)
    assert sorted(int(a.status_id) for a in inputs.attendees_by_person_cm_id[P1]) == [2, 4]


@pytest.mark.asyncio
async def test_an_empty_equity_allowlist_is_refused_before_anything_is_read(monkeypatch: pytest.MonkeyPatch) -> None:
    """With no allowlisted field, the person_custom_values filter would match every field: every camper's every custom
    answer, read and cached. Refused before the first read instead."""
    from api.services import financial_aid_intake_repository as intake

    monkeypatch.setattr(intake, "EQUITY_FIELD_CM_IDS", ())
    pb = _recording_pb()
    with pytest.raises(ValueError, match="empty person custom-value allowlist"):
        await aid_sync_inputs(pb, YEAR)
    assert pb.count("person_custom_values") == 0
    assert pb.calls == []


@pytest.mark.asyncio
async def test_equity_values_are_only_the_allowlisted_fields() -> None:
    inputs = await aid_sync_inputs(parity_pb(), PARITY_YEAR)
    held = {p: sorted(str(v.value) for v in values) for p, values in inputs.equity_values_by_person_cm_id.items()}
    assert held == {P1: ["No", "Yes"], P2: ["yes"], P4: ["maybe"]}  # P3's only value is on an unrelated field


@pytest.mark.asyncio
async def test_the_custom_values_read_expands_nothing() -> None:
    """Its two expands were half of each fill (4.6 s on prod). Whose value it is and which field come from the
    persons and custom_field_defs the same fill reads, joined in Python."""
    pb = parity_pb()
    await aid_sync_inputs(pb, PARITY_YEAR)
    ((params),) = [p for c, p in pb.calls if c == "person_custom_values"]
    assert "expand" not in params
    assert not [f for f in str(params["fields"]).split(",") if f.startswith("expand.")]
    assert not _RELATION_PATH.search(str(params["filter"]))


@pytest.mark.asyncio
async def test_the_custom_values_read_is_ordered_by_the_year_and_field_index() -> None:
    """`sort=id` made SQLite pick the (year, id) index and walk every custom value of the season (about 170k rows) to
    fill each page with the two allowlisted fields: seconds a page, and a page over 5 s failed Development (2026-10-15).
    Sorted by field_definition then id, the (year, field_definition) index serves it; id keeps the paging order total.
    The (year, id) index stays, for the orphan sweep's read (#2266)."""
    pb = parity_pb()
    await aid_sync_inputs(pb, PARITY_YEAR)
    ((params),) = [p for c, p in pb.calls if c == "person_custom_values"]
    assert params["sort"] == "field_definition,id"


@pytest.mark.asyncio
async def test_each_persons_equity_values_stay_in_id_order_whatever_order_the_read_returns() -> None:
    """The intake reader keeps a field's LAST answer in PocketBase-id order (fetch_equity_answers), so the field-ordered
    read is put back in id order before it is grouped by person."""
    person = SimpleNamespace(id="pp0000000000001", cm_id=1000001, year=YEAR, household_id=4000101, expand={})
    camper_field, adult_field = "fd0000000000001", "fd0000000000002"
    pb = RecordingPb(
        {
            "persons": [person],
            "custom_field_defs": [
                SimpleNamespace(id=camper_field, cm_id=CAMPER_POC_FIELD_CM_ID),
                SimpleNamespace(id=adult_field, cm_id=ADULT_POC_FIELD_CM_ID),
            ],
            # As the field-ordered read returns them: the camper field's value first, though its id is the later one.
            "person_custom_values": [
                SimpleNamespace(id="pv0000000000002", person=person.id, field_definition=camper_field, value="Yes"),
                SimpleNamespace(id="pv0000000000001", person=person.id, field_definition=adult_field, value="No"),
            ],
        }
    )
    inputs = await aid_sync_inputs(pb, YEAR)
    assert [v.id for v in inputs.equity_values_by_person_cm_id[1000001]] == ["pv0000000000001", "pv0000000000002"]


@pytest.mark.asyncio
async def test_the_fa_mirror_is_held_whole_for_the_season_in_id_order() -> None:
    """Every row of the season, applicant or not, asking or not: the four readers filter in Python."""
    inputs = await aid_sync_inputs(parity_pb(), PARITY_YEAR)
    assert [r.id for r in inputs.fa_applications] == [
        FA_ID[k] for k in ("f1", "f2", "f3", "f4", "f5", "f6", "f7", "f8")
    ]
    assert isinstance(inputs.fa_applications, tuple)


@pytest.mark.asyncio
async def test_the_fa_mirror_rows_leave_the_contact_details_on_the_server() -> None:
    """The mirror also holds addresses, phone numbers and emails no reader needs; the fill never asks for them, and
    holds of the household only its cm_id."""
    inputs = await aid_sync_inputs(parity_pb(), PARITY_YEAR)
    for row in inputs.fa_applications:
        assert not {"contact_email", "contact_phone", "contact_address"} & set(vars(row)), row.id
        for related in row.expand.values():
            assert set(vars(related)) == {"cm_id"}


def test_the_fa_projection_is_exactly_what_its_four_readers_read() -> None:
    """A superset of each reader's columns (a column left out reads blank, silently) and nothing wider."""
    from api.services.financial_aid_grants_repository import GRANT_ANSWER_FIELDS
    from api.services.financial_aid_intake_repository import FA_CONTACT_FIELDS, FA_READ_FIELDS
    from api.services.financial_aid_repository import FA_REQUEST_FIELDS

    readers = {
        "fetch_fa_rows": {*FA_READ_FIELDS.split(","), "is_applicant"},  # is_applicant: its filter, now in Python
        "read_fa_contacts": set(FA_CONTACT_FIELDS.split(",")),
        "fetch_fa_requests": set(FA_REQUEST_FIELDS.split(",")),
        "fetch_grant_answers": set(GRANT_ANSWER_FIELDS.split(",")),
    }
    columns = set(layer1.fa_application_fields().split(","))
    for reader, needed in readers.items():
        assert needed <= columns, (reader, sorted(needed - columns))
    assert columns == set().union(*readers.values())
    assert not [c for c in columns if c.startswith("contact_") and c not in ("contact_first_name", "contact_last_name")]
    assert not [c for c in columns if c.startswith("expand.") and c != "expand.household.cm_id"]


# --- what clears it ---------------------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_a_sync_writing_persons_clears_it_and_schedules_a_warm() -> None:
    from api.routers.metrics import invalidate_server_caches

    await aid_sync_inputs(_recording_pb(), YEAR)
    with (
        patch("api.routers.metrics.schedule_lodging_warm"),
        patch("api.routers.metrics.schedule_aid_warm") as warm,
    ):
        invalidate_server_caches("persons")
    assert aid_inputs_cache.get("load", YEAR) is None
    warm.assert_called_once()


@pytest.mark.asyncio
async def test_a_sync_writing_persons_and_attendees_clears_the_prior_season_too() -> None:
    """The prior season (N-1) stays workable after the Oct 15 rollover and the daily sync writes it too, so the sync's
    clear must drop every cached year, not just the primary (`LodgingYearCache.invalidate_all`)."""
    from api.routers.metrics import invalidate_server_caches

    pb = _recording_pb()
    await aid_sync_inputs(pb, YEAR)
    await aid_sync_inputs(pb, YEAR - 1)
    assert aid_inputs_cache.get("load", YEAR) is not None
    assert aid_inputs_cache.get("load", YEAR - 1) is not None
    with (
        patch("api.routers.metrics.schedule_lodging_warm"),
        patch("api.routers.metrics.schedule_aid_warm"),
    ):
        invalidate_server_caches("persons")
        invalidate_server_caches("attendees")
    assert aid_inputs_cache.get("load", YEAR) is None
    assert aid_inputs_cache.get("load", YEAR - 1) is None


@pytest.mark.asyncio
async def test_the_fa_mirror_sync_clears_it() -> None:
    from api.routers.metrics import invalidate_server_caches

    await aid_sync_inputs(_recording_pb(), YEAR)
    with (
        patch("api.routers.metrics.schedule_lodging_warm"),
        patch("api.routers.metrics.schedule_aid_warm"),
    ):
        invalidate_server_caches("financial_aid_applications")
    assert aid_inputs_cache.get("load", YEAR) is None


@pytest.mark.asyncio
async def test_the_hourly_bunk_assignments_sync_leaves_it_alone() -> None:
    from api.routers.metrics import invalidate_server_caches

    filled = await aid_sync_inputs(_recording_pb(), YEAR)
    with (
        patch("api.routers.metrics.schedule_lodging_warm"),
        patch("api.routers.metrics.schedule_aid_warm") as warm,
    ):
        invalidate_server_caches("bunk_assignments")
    assert aid_inputs_cache.get("load", YEAR) is filled
    # It writes nothing the priced season (layer 2) reads either, so that stays too and there is nothing to re-warm.
    warm.assert_not_called()


# --- the warm -----------------------------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_a_burst_of_warms_runs_one_at_a_time_and_one_rerun(monkeypatch: pytest.MonkeyPatch) -> None:
    running = peak = runs = 0
    release = asyncio.Event()

    async def fake_warm() -> None:
        nonlocal running, peak, runs
        running += 1
        runs += 1
        peak = max(peak, running)
        await release.wait()
        running -= 1

    monkeypatch.setattr(layer1, "_warm_live_seasons", fake_warm)
    schedule_aid_warm()
    await asyncio.sleep(0)
    for _ in range(5):
        schedule_aid_warm()
    release.set()
    for _ in range(50):
        await asyncio.sleep(0)
    assert peak == 1
    assert runs == 2


@pytest.mark.asyncio
async def test_the_warm_fills_every_synced_season_and_never_raises(monkeypatch: pytest.MonkeyPatch) -> None:
    """From Oct 15 the sync keeps two seasons current (the new season's requests, the old one's late fall and winter
    sessions) and staff work both, so the warm fills both, layer 1 and then the priced season, primary first. The
    seasons are the sync status's `_synced_years`: the source the weekend warm reads too."""
    pb = _recording_pb()
    pb.send = MagicMock(return_value={"_configured_year": YEAR + 1, "_synced_years": [YEAR + 1, YEAR]})  # type: ignore[attr-defined]
    monkeypatch.setattr(layer1, "default_pb", pb)
    seasons: list[int] = []

    async def warm_season(year: int) -> None:
        seasons.append(year)

    past: list[tuple[int, list[int]]] = []

    async def warm_past(year: int) -> None:
        past.append((year, list(seasons)))

    monkeypatch.setattr(layer1, "_season_warmer", warm_season)
    monkeypatch.setattr(layer1, "_past_seasons_warmer", warm_past)
    await layer1._warm_live_seasons()
    # Development's past seasons last, once both live seasons are filled, and for the primary season's report only.
    assert past == [(YEAR + 1, [YEAR + 1, YEAR])]
    assert aid_inputs_cache.get("load", YEAR + 1) is not None
    assert aid_inputs_cache.get("load", YEAR) is not None
    assert seasons == [YEAR + 1, YEAR]

    pb.send = MagicMock(side_effect=RuntimeError("PocketBase down"))  # type: ignore[attr-defined]
    monkeypatch.setattr(layer1, "aid_sync_inputs", AsyncMock(side_effect=RuntimeError("PocketBase down")))
    await layer1._warm_live_seasons()  # logged, not raised


@pytest.mark.asyncio
async def test_a_failed_past_seasons_warm_is_logged_never_raised(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    monkeypatch.setattr(layer1, "_synced_years", AsyncMock(return_value=[YEAR]))
    monkeypatch.setattr(layer1, "warm_aid_year", AsyncMock())
    monkeypatch.setattr(layer1, "_past_seasons_warmer", AsyncMock(side_effect=RuntimeError("PocketBase down")))
    await layer1._warm_live_seasons()
    assert "past-seasons warm" in caplog.text


@pytest.mark.asyncio
async def test_only_the_past_seasons_warm_reads_in_the_background_lane(monkeypatch: pytest.MonkeyPatch) -> None:
    """It reads whole seasons nobody is waiting on, so it must not fill the read slots staff requests use. The live
    warm is what staff are about to read, and keeps all of them."""
    lanes: list[tuple[str, bool]] = []

    async def live(year: int) -> None:
        lanes.append(("live", in_background_reads()))

    async def past(year: int) -> None:
        lanes.append(("past", in_background_reads()))

    monkeypatch.setattr(layer1, "_synced_years", AsyncMock(return_value=[YEAR]))
    monkeypatch.setattr(layer1, "warm_aid_year", live)
    monkeypatch.setattr(layer1, "_past_seasons_warmer", past)
    await layer1._warm_live_seasons()
    assert lanes == [("live", False), ("past", True)]
    assert not in_background_reads()


@pytest.mark.asyncio
async def test_the_refresher_warms_every_synced_season_by_default(monkeypatch: pytest.MonkeyPatch) -> None:
    """The six-hour backstop re-warms both live seasons, not only the primary."""
    warmed: list[int] = []

    async def fake_warm(year: int) -> None:
        warmed.append(year)

    past = AsyncMock()
    monkeypatch.setattr(layer1, "_past_seasons_warmer", past)
    monkeypatch.setattr(layer1, "_synced_years", AsyncMock(return_value=[YEAR + 1, YEAR]))
    task = asyncio.create_task(layer1.refresh_aid_inputs_forever(interval=0.01, warm=fake_warm))
    for _ in range(200):
        await asyncio.sleep(0.005)
        if len(warmed) >= 4:
            break
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    assert warmed[:4] == [YEAR + 1, YEAR, YEAR + 1, YEAR]
    assert {call.args for call in past.await_args_list} == {(YEAR + 1,)}  # Development's past seasons, primary only


@pytest.mark.asyncio
async def test_the_refresher_warms_at_once_then_clears_and_rewarms_every_ttl() -> None:
    """A TTL expiry is a clear like any other, so the configured season rebuilds in the background after it too."""
    warmed: list[int] = []
    cleared_before_rewarm: list[bool] = []

    async def fake_warm(year: int) -> None:
        cleared_before_rewarm.append(aid_inputs_cache.get("load", year) is None)
        warmed.append(year)
        aid_inputs_cache.set("load", year, object())

    async def fake_year() -> int:
        return YEAR

    task = asyncio.create_task(layer1.refresh_aid_inputs_forever(interval=0.01, warm=fake_warm, year=fake_year))
    for _ in range(200):
        await asyncio.sleep(0.005)
        if len(warmed) >= 3:
            break
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    assert warmed[:3] == [YEAR, YEAR, YEAR]
    assert all(cleared_before_rewarm[:3])  # each re-warm starts from a cleared cache


@pytest.mark.asyncio
async def test_the_refresher_outlives_a_failed_pass() -> None:
    passes = 0

    async def failing_year() -> int:
        nonlocal passes
        passes += 1
        raise RuntimeError("no season")

    task = asyncio.create_task(layer1.refresh_aid_inputs_forever(interval=0.01, year=failing_year))
    for _ in range(200):
        await asyncio.sleep(0.005)
        if passes >= 2:
            break
    task.cancel()
    with pytest.raises(asyncio.CancelledError):
        await task
    assert passes >= 2


@pytest.mark.asyncio
async def test_a_pending_warm_is_cancelled_on_request(monkeypatch: pytest.MonkeyPatch) -> None:
    async def never_done() -> None:
        await asyncio.Event().wait()

    monkeypatch.setattr(layer1, "_warm_live_seasons", never_done)
    schedule_aid_warm()
    task = layer1._warm_task
    assert task is not None
    await asyncio.sleep(0)
    layer1.cancel_aid_warm()
    with pytest.raises(asyncio.CancelledError):
        await task
    layer1.cancel_aid_warm()  # nothing pending: a no-op


@pytest.mark.asyncio
async def test_startup_starts_the_refresher_and_shutdown_stops_it_and_any_warm() -> None:
    from api import main

    started: list[asyncio.Task[None]] = []

    def fake_start() -> asyncio.Task[None]:
        task = asyncio.create_task(asyncio.sleep(3600))
        started.append(task)
        return task

    settings = SimpleNamespace(skip_pb_auth=False, pocketbase_url="http://pb.invalid")
    with (
        patch.object(main, "get_settings", return_value=settings),
        patch.object(main, "authenticate_pb", AsyncMock()),
        patch.object(main, "start_pb_token_refresh", AsyncMock(return_value=None)),
        patch.object(main, "ConfigLoader", MagicMock()),
        patch.object(main, "close_connection", MagicMock()),
        patch.object(main, "start_lodging_cache_refresher", MagicMock(return_value=None)),
        patch.object(main, "start_aid_inputs_refresher", side_effect=fake_start),
        patch.object(main, "cancel_aid_warm") as cancel_warm,
    ):
        async with main.lifespan(MagicMock()):
            assert len(started) == 1
            assert not started[0].done(), "the warm must run in the background, not block startup"
        await asyncio.sleep(0)
    assert started[0].cancelled()
    cancel_warm.assert_called_once()


# --- shared state ---------------------------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_the_shared_lookups_are_read_only() -> None:
    inputs = await aid_sync_inputs(parity_pb(), PARITY_YEAR)
    for lookup in (
        inputs.person_by_cm_id,
        inputs.household_by_cm_id,
        inputs.persons_by_household_id,
        inputs.members_by_household,
        inputs.attendees_by_person_cm_id,
        inputs.equity_values_by_person_cm_id,
    ):
        with pytest.raises(TypeError):
            lookup[0] = ()  # type: ignore[index]
    assert all(isinstance(v, tuple) for v in inputs.members_by_household.values())


@pytest.mark.asyncio
async def test_the_cache_is_keyed_on_the_year_as_an_int() -> None:
    pb = _recording_pb()
    await aid_sync_inputs(pb, 2026.0)  # type: ignore[arg-type]  # a year that arrives as a float is the same season
    pb.reset()
    await aid_sync_inputs(pb, YEAR)
    assert pb.calls == []


@pytest.mark.asyncio
async def test_every_expand_the_fill_asks_for_is_projected_to_named_columns() -> None:
    """No whole related record sits in layer 1: each expanded relation names the columns its readers use."""
    pb = parity_pb()
    await aid_sync_inputs(pb, PARITY_YEAR)
    for collection, params in pb.calls:
        fields = str(params.get("fields", "")).split(",")
        for relation in (r for r in str(params.get("expand", "")).split(",") if r):
            assert any(f.startswith(f"expand.{relation}.") for f in fields), (collection, relation, fields)


def test_the_fixture_reads_a_star_as_every_column_with_expands_projected() -> None:
    pb = parity_pb()
    rows = pb.collection("persons").get_full_list(
        query_params={"filter": f"year = {PARITY_YEAR}", "expand": "household", "fields": "*,expand.household.cm_id"}
    )
    p1 = next(r for r in rows if r.cm_id == P1)
    assert (p1.first_name, p1.birthdate) == ("Emma", "2012-04-09")
    assert vars(p1.expand["household"]) == {"cm_id": H1}


# --- the classification it rests on ------------------------------------------------------------------------------


def _aid_write_targets() -> set[str]:
    """Every collection an AidWrite names as a Name or a constant, in the Camperships services."""
    services = ROOT / "api" / "services"
    targets: set[str] = set()
    for path in sorted(services.glob("financial_aid_*.py")):
        for node in ast.walk(ast.parse(path.read_text())):
            if not isinstance(node, ast.Call):
                continue
            name = getattr(node.func, "id", None) or getattr(node.func, "attr", None)
            if name != "AidWrite":
                continue
            for keyword in node.keywords:
                if keyword.arg != "collection":
                    continue
                if isinstance(keyword.value, ast.Constant) and isinstance(keyword.value.value, str):
                    targets.add(keyword.value.value)
                elif isinstance(keyword.value, ast.Name) and hasattr(collections, keyword.value.id):
                    targets.add(str(getattr(collections, keyword.value.id)))
    return targets


def test_no_layer_one_table_is_a_staff_write_target() -> None:
    """Layer 1 is cleared by syncs only, which is safe only while no Camperships write lands in one of its tables."""
    targets = _aid_write_targets()
    assert len(targets) > 10, "the scan found too few AidWrite targets to mean anything"
    assert targets.isdisjoint(AID_SYNC_INPUT_TABLES), sorted(targets & set(AID_SYNC_INPUT_TABLES))
    # commit_aid_writes refuses any collection not named aid_*, which covers a target passed through a variable.
    assert not [t for t in AID_SYNC_INPUT_TABLES if t.startswith("aid_")]


def test_the_layer_one_tables_are_the_sync_written_inputs() -> None:
    assert AID_SYNC_INPUT_TABLES == (
        "persons",
        "households",
        "attendees",
        "person_custom_values",
        "custom_field_defs",
        "camp_sessions",
        "financial_aid_applications",
    )
    # The one table the API also writes (#3048: a session's price). Safe because that write clears the aid caches
    # itself (test_a_price_write_clears_the_aid_caches); no other API write touches a layer-one table.
    assert layer1.API_WRITTEN_INPUT_TABLES == ("camp_sessions",)
    assert set(layer1.API_WRITTEN_INPUT_TABLES) <= set(AID_SYNC_INPUT_TABLES)


@pytest.mark.asyncio
async def test_the_refresher_waits_the_interval_it_was_given_between_passes() -> None:
    """The wait is an injected sleep, so the interval is observable without waiting on a clock."""
    sleeps: list[float] = []

    async def fake_sleep(seconds: float) -> None:
        sleeps.append(seconds)
        if len(sleeps) >= 2:
            raise asyncio.CancelledError

    async def fake_warm(year: int) -> None:
        return None

    async def fake_year() -> int:
        return YEAR

    with pytest.raises(asyncio.CancelledError):
        await layer1.refresh_aid_inputs_forever(interval=123.0, warm=fake_warm, year=fake_year, sleep=fake_sleep)
    assert sleeps == [123.0, 123.0]


@pytest.mark.asyncio
async def test_the_started_refresher_runs_on_the_six_hour_backstop(monkeypatch: pytest.MonkeyPatch) -> None:
    """A missed sync-completion clear is the only thing the timer repairs, so it waits 21,600 s between passes."""
    seen: dict[str, Any] = {}

    async def fake_loop(**kwargs: Any) -> None:
        seen.update(kwargs)

    monkeypatch.setattr(layer1, "refresh_aid_inputs_forever", fake_loop)
    await layer1.start_aid_inputs_refresher()
    assert seen["interval"] == 21_600
