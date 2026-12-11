"""Owner ruling NG-02 = D: the Saturday all-seasons pass keeps a closed season's attendee row CampMinder stopped
returning and stamps its `retired_at` (OD-08's mark) instead of deleting it, and EVERY ENROLLMENT COUNT SKIPS A RETIRED
ROW -- so to every reader that counts or lists enrollments a retired row is exactly the deleted row it used to be, and
no staff number moves.

Each case drives one API attendee reader against a PocketBase double that, like PocketBase itself, returns the retired
row too unless the read narrows to live rows (tests/unit/retired_attendees_pb.py). Fictional: Emma Johnson is enrolled
and live; Liam Garcia's enrollment in the same closed season was retired.
"""

from __future__ import annotations

import contextlib
from collections.abc import Awaitable, Callable, Iterator
from types import SimpleNamespace
from typing import Any

import pytest

from api.dependencies import lodging_cache
from api.services import geo_service
from api.services.financial_aid_development_repository import DevelopmentRepository, _PastSeasons
from api.services.financial_aid_intake_repository import FinancialAidIntakeRepository
from api.services.geo_service import GeoService
from api.services.id_cache import IDLookupCache
from api.services.jotform_repository import JotformRepository
from api.services.lodging_repository import LodgingRepository
from api.services.metrics_repository import MetricsRepository
from tests.unit.retired_attendees_pb import (
    LIVE_HOUSEHOLD,
    LIVE_PERSON,
    RETIRED_HOUSEHOLD,
    RETIRED_PERSON,
    SESSION_CM_ID,
    YEAR,
    RetiredAttendeesPB,
    enrollment_pair,
)

Reader = Callable[[Any], Awaitable[Any]]


@pytest.fixture(autouse=True)
def _fresh_caches() -> Iterator[None]:
    """The lodging year cache and geo's person-id cache are process-wide: a fill from another test's double would
    answer this one's read without reading attendees at all."""
    lodging_cache.invalidate_all()
    geo_service._PERSON_ID_CACHE.clear()
    yield
    lodging_cache.invalidate_all()
    geo_service._PERSON_ID_CACHE.clear()


def _lodging(call: Callable[[LodgingRepository], Awaitable[Any]]) -> Reader:
    return lambda pb: call(LodgingRepository(pb))


def _metrics(call: Callable[[MetricsRepository], Awaitable[Any]]) -> Reader:
    return lambda pb: call(MetricsRepository(pb))


async def _geo_duration(pb: Any) -> Any:
    service = GeoService(pb)

    async def scope(*_: Any) -> set[int]:
        return {SESSION_CM_ID}

    setattr(service, "_resolve_scope_cm_ids", scope)  # noqa: B010 -- a stub, not the method's signature
    return await service._fetch_duration_person_pb_ids(YEAR, "2-week")


async def _id_cache(pb: Any) -> Any:
    cache = IDLookupCache(pb, YEAR)
    await cache.batch_load_persons(SESSION_CM_ID, YEAR)
    return cache._person_cm_to_pb


READERS: list[Any] = [
    # Lodging (weekend boards, journeys, the returning-family and returning-guest badges)
    pytest.param(_lodging(lambda r: r.fetch_attendees_for_session(YEAR, "ses_closed")), id="lodging.for_session"),
    pytest.param(_lodging(lambda r: r.fetch_person_adult_attendees(LIVE_PERSON)), id="lodging.person_adult"),
    pytest.param(_lodging(lambda r: r.fetch_person_journey_attendees(LIVE_PERSON, YEAR + 1)), id="lodging.journey"),
    pytest.param(_lodging(lambda r: r.fetch_prior_household_cm_ids(YEAR + 1)), id="lodging.prior_households"),
    pytest.param(_lodging(lambda r: r.fetch_family_enrolled_household_cm_ids(YEAR)), id="lodging.family_households"),
    pytest.param(_lodging(lambda r: r.fetch_family_enrolled_attendees(YEAR)), id="lodging.family_attendees"),
    pytest.param(_lodging(lambda r: r.fetch_family_name_enrollments(YEAR)), id="lodging.family_name"),
    pytest.param(_lodging(lambda r: r.fetch_prior_adult_person_cm_ids(YEAR + 1)), id="lodging.prior_adults"),
    pytest.param(_lodging(lambda r: r.fetch_adult_weekend_attendees(YEAR)), id="lodging.adult_weekend"),
    pytest.param(_lodging(lambda r: r._fetch_weekend_touched_household_ids(YEAR)), id="lodging.weekend_touched"),
    pytest.param(
        _lodging(lambda r: r._household_touched_weekend_session(YEAR, f"hh_{RETIRED_HOUSEHOLD}")),
        id="lodging.household_touched",
    ),
    # Metrics (registration, retention, drill-downs, velocity)
    pytest.param(_metrics(lambda r: r.fetch_attendees(YEAR)), id="metrics.enrolled"),
    pytest.param(_metrics(lambda r: r.fetch_attendees(YEAR, "cancelled")), id="metrics.one_status"),
    pytest.param(_metrics(lambda r: r.fetch_attendees(YEAR, ["enrolled", "waitlisted"])), id="metrics.statuses"),
    pytest.param(
        _metrics(lambda r: r.fetch_summer_enrollment_history({LIVE_PERSON, RETIRED_PERSON}, YEAR)),
        id="metrics.history",
    ),
    pytest.param(_metrics(lambda r: r.fetch_attendees_with_persons(YEAR)), id="metrics.with_persons"),
    pytest.param(
        _metrics(lambda r: r.fetch_attendees_with_persons(YEAR, status_filter=["enrolled", "cancelled"])),
        id="metrics.with_persons_statuses",
    ),
    pytest.param(_metrics(lambda r: r.fetch_attendees_with_dates(YEAR)), id="metrics.with_dates"),
    pytest.param(_metrics(lambda r: r.has_pre_anchor_enrollments(YEAR, "2024-02-01")), id="metrics.pre_anchor"),
    # Geo map
    pytest.param(lambda pb: GeoService(pb)._fetch_active_person_pb_ids(YEAR), id="geo.active"),
    pytest.param(_geo_duration, id="geo.duration"),
    # Jotform intake matching
    pytest.param(lambda pb: JotformRepository(pb).fetch_enrolled_guests(YEAR), id="jotform.enrolled_guests"),
    # Camperships Development report and history
    pytest.param(lambda pb: _PastSeasons(pb)._enrolled_in(YEAR), id="development.past_enrolled"),
    pytest.param(lambda pb: DevelopmentRepository(pb).attendances(YEAR), id="development.attendances"),
    pytest.param(lambda pb: DevelopmentRepository(pb).registrants(YEAR), id="development.registrants"),
    # Camperships intake
    pytest.param(lambda pb: FinancialAidIntakeRepository(pb).fetch_registered_attendees(YEAR), id="intake.registered"),
    pytest.param(lambda pb: FinancialAidIntakeRepository(pb).fetch_attendee_dates(YEAR), id="intake.dates"),
    # Solver id cache
    pytest.param(_id_cache, id="id_cache.batch_load_persons"),
]


@pytest.mark.asyncio
@pytest.mark.parametrize("reader", READERS)
async def test_every_enrollment_reader_skips_a_retired_attendee_row(reader: Reader) -> None:
    pb: Any = RetiredAttendeesPB()
    await reader(pb)
    pb.assert_every_attendee_read_is_live()


@pytest.mark.asyncio
async def test_the_household_journey_reads_a_retired_row_as_no_row() -> None:
    """The family journey tells a cancelled child (a row) from a paper registration (no row at all); a retired row
    must read as the no-row it was when the sync deleted it."""
    retired = enrollment_pair(session_type="family")[1]  # the household's only row
    pb: Any = RetiredAttendeesPB([retired], others={"persons": [retired.expand["person"]]})
    assert await LodgingRepository(pb).fetch_household_family_attendees(RETIRED_HOUSEHOLD) == []
    pb.assert_every_attendee_read_is_live()


@pytest.mark.asyncio
async def test_a_retired_enrollment_does_not_name_the_household_journey() -> None:
    """kindred#3007: the journey's family name reads each year's enrolled children; a retired row is no child."""
    retired = enrollment_pair()[1]
    pb: Any = RetiredAttendeesPB([retired], others={"persons": [retired.expand["person"]]})
    assert await LodgingRepository(pb).fetch_household_family_name_enrollments(RETIRED_HOUSEHOLD) == []
    pb.assert_every_attendee_read_is_live()


@pytest.mark.asyncio
async def test_a_retired_enrollment_does_not_badge_a_family_returning() -> None:
    pb: Any = RetiredAttendeesPB(enrollment_pair(session_type="family"))
    assert await LodgingRepository(pb).fetch_prior_household_cm_ids(YEAR + 1) == {LIVE_HOUSEHOLD}


@pytest.mark.asyncio
async def test_a_retired_enrollment_is_not_counted_in_the_metrics_enrolled_read() -> None:
    pb: Any = RetiredAttendeesPB()
    rows = await MetricsRepository(pb).fetch_attendees(YEAR)
    assert [row.person_id for row in rows] == [LIVE_PERSON]


@pytest.mark.asyncio
async def test_a_retired_enrollment_is_not_on_the_geo_map() -> None:
    pb: Any = RetiredAttendeesPB()
    assert await GeoService(pb)._fetch_active_person_pb_ids(YEAR) == {f"per_{LIVE_PERSON}"}


@pytest.mark.asyncio
async def test_a_retired_enrollment_is_not_in_the_development_history() -> None:
    pb: Any = RetiredAttendeesPB()
    rows = await DevelopmentRepository(pb).attendances(YEAR)
    assert [row.person_cm_id for row in rows] == [LIVE_PERSON]


# --- Readers whose double is too sparse to finish: the attendee read is what is under test, and it happens first. --


async def _drive_past_the_attendee_read(call: Awaitable[Any]) -> None:
    """Runs a reader whose later steps need PocketBase rows this double does not hold. The attendee read under test
    comes before them; anything raised after it is not what this test is about."""
    with contextlib.suppress(Exception):
        await call


def _session_context(**extra: Any) -> SimpleNamespace:
    return SimpleNamespace(
        session_cm_id=SESSION_CM_ID,
        session_pb_id="ses_closed",
        session_name="Session 2",
        session_type="main",
        year=YEAR,
        related_session_ids=[SESSION_CM_ID],
        session_relation_filter=f"session.cm_id = {SESSION_CM_ID}",
        session_pb_id_filter='session = "ses_closed"',
        session_id_filter=f"session_id = {SESSION_CM_ID}",
        **extra,
    )


async def _context(*_: Any, **__: Any) -> SimpleNamespace:
    return _session_context()


@pytest.mark.asyncio
async def test_the_solver_input_skips_a_retired_attendee_row(monkeypatch: pytest.MonkeyPatch) -> None:
    from api.services import data_fetcher

    monkeypatch.setattr(data_fetcher, "build_session_context", _context)
    pb: Any = RetiredAttendeesPB()
    await _drive_past_the_attendee_read(data_fetcher.fetch_session_data_v2(SESSION_CM_ID, YEAR, pb_client=pb))
    pb.assert_every_attendee_read_is_live()


@pytest.mark.asyncio
async def test_validate_bunking_skips_a_retired_attendee_row(monkeypatch: pytest.MonkeyPatch) -> None:
    from api.routers import validation

    pb: Any = RetiredAttendeesPB()
    monkeypatch.setattr(validation, "pb", pb)
    monkeypatch.setattr(validation, "build_session_context", _context)
    from api.schemas import ValidateBunkingRequest

    request = ValidateBunkingRequest(session_cm_id=SESSION_CM_ID, year=YEAR)
    await _drive_past_the_attendee_read(validation.validate_bunking(request, user=None))  # type: ignore[arg-type]
    pb.assert_every_attendee_read_is_live()


@pytest.mark.asyncio
async def test_applying_a_solver_run_skips_a_retired_attendee_row(monkeypatch: pytest.MonkeyPatch) -> None:
    from api.routers import solver

    bunk = SimpleNamespace(id="bunk_b1", cm_id=1000201, name="B-1")
    pb: Any = RetiredAttendeesPB(others={"bunks": [bunk], "persons": [enrollment_pair()[1].expand["person"]]})
    monkeypatch.setattr(solver, "pb", pb)
    monkeypatch.setattr(solver, "build_session_context", _context)
    run_id = "run_retired_attendee"
    from api.dependencies import solver_runs

    monkeypatch.setitem(
        solver_runs,
        run_id,
        {
            "status": "completed",
            "results": {"assignments": {str(RETIRED_PERSON): "B-1"}},
            "session_cm_id": SESSION_CM_ID,
            "scenario": "scn_draft",
            "config": {"year": YEAR},
        },
    )
    await _drive_past_the_attendee_read(solver.apply_solver_results(run_id, user=None))  # type: ignore[arg-type]
    pb.assert_every_attendee_read_is_live()


@pytest.mark.asyncio
async def test_the_debug_camper_lookup_skips_a_retired_attendee_row(monkeypatch: pytest.MonkeyPatch) -> None:
    from api.routers import debug

    pb: Any = RetiredAttendeesPB()
    monkeypatch.setattr(debug, "pb", pb)
    await _drive_past_the_attendee_read(
        debug.list_original_requests_by_camper(RETIRED_PERSON, year=YEAR, user=None)  # type: ignore[arg-type]
    )
    pb.assert_every_attendee_read_is_live()


@pytest.mark.asyncio
async def test_the_debug_person_search_skips_a_retired_attendee_row(monkeypatch: pytest.MonkeyPatch) -> None:
    from api.routers import debug

    pb: Any = RetiredAttendeesPB()
    monkeypatch.setattr(debug, "pb", pb)
    result = await debug.search_persons(q="a", year=YEAR, user=None)  # type: ignore[arg-type]
    assert [p.cm_id for p in result.items] == [LIVE_PERSON]
    pb.assert_every_attendee_read_is_live()


@pytest.mark.asyncio
async def test_the_camperships_season_inputs_skip_a_retired_attendee_row() -> None:
    from api.services.aid_sync_inputs import _Loader

    pb: Any = RetiredAttendeesPB(others={"custom_field_defs": [SimpleNamespace(id="cfd_equity", cm_id=1)]})
    await _drive_past_the_attendee_read(_Loader(pb).load(YEAR))
    pb.assert_every_attendee_read_is_live()


# --- The one deliberate exception: a change detector sees a retirement as the change it is. ---------------------------


@pytest.mark.asyncio
async def test_a_retired_registration_still_reads_as_an_enrollment_change_since_posting() -> None:
    """To place's D16 check withholds a tick when a request's registration changed after its posting day. Retiring a
    registration stamps it (its `updated` moves), and the sync no longer deletes it, so this read must keep it: hiding
    it would hide a removal the old delete used to report."""
    from datetime import UTC, datetime

    from api.services.financial_aid_decisions_repository import FinancialAidDecisionsRepository

    pb: Any = RetiredAttendeesPB()
    since = await FinancialAidDecisionsRepository(pb).fetch_changed_since(
        YEAR, datetime(2026, 11, 1, tzinfo=UTC), persons=False
    )
    changed = {s.person_cm_id for s in since.synced if s.collection == "attendees"}
    assert RETIRED_PERSON in changed


@pytest.mark.asyncio
async def test_id_cache_batch_load_persons_filters_on_a_field_attendees_has() -> None:
    """attendees has no `session_cm_id` column (1500000016_attendees.js): PocketBase rejects a filter on it, the
    broad except logs it, and the cache never fills. The session's CampMinder id is reached through the relation."""
    pb: Any = RetiredAttendeesPB()
    await IDLookupCache(pb, YEAR).batch_load_persons(SESSION_CM_ID, YEAR)
    filters = pb.attendee_filters
    assert filters, "batch_load_persons read no attendees"
    assert all("session_cm_id" not in f and f"session.cm_id = {SESSION_CM_ID}" in f for f in filters), filters
