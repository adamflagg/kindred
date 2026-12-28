"""Shared fixtures for API unit tests."""

import os
from collections.abc import Iterable, Iterator
from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock

# Set auth bypass BEFORE any test module imports trigger settings loading.
# pytest loads conftest.py before test modules in the same directory,
# so this runs before any `from api.main import create_app` at module level.
os.environ["AUTH_MODE"] = "bypass"
os.environ["SKIP_PB_AUTH"] = "true"

# Imported after the environment above, like every import that may load settings.
import pytest

import api.dependencies as dependencies
from api.dependencies import (
    aid_inputs_cache,
    aid_past_seasons_cache,
    aid_season_cache,
    development_history_cache,
    form_intake_cache,
)

TEST_INTERNAL_SECRET = "t" * 40
INTERNAL_HEADERS = {"X-Kindred-Internal-Secret": TEST_INTERNAL_SECRET}


def set_internal_secret(monkeypatch: pytest.MonkeyPatch, value: str) -> None:
    """Set the shared secret on the cached settings object. The cache itself is left alone on purpose: clearing it
    makes the next create_app() re-read the environment, which other suites alter (AUTH_MODE), and that changed the
    auth mode of tests that never touch this secret."""
    from pydantic import SecretStr

    from api.settings import get_settings

    monkeypatch.setattr(get_settings(), "internal_api_secret", SecretStr(value))


@pytest.fixture(autouse=True)
def _internal_api_secret(monkeypatch: pytest.MonkeyPatch) -> None:
    """Every /api/internal/* call needs the shared secret. API tests run with a fixed one; a test of an internal
    route passes `headers=INTERNAL_HEADERS` (import it from tests.unit.api.conftest), and a test of the check itself
    sets or unsets its own value with set_internal_secret."""
    set_internal_secret(monkeypatch, TEST_INTERNAL_SECRET)


@pytest.fixture(autouse=True)
def _no_camperships_season_is_done(monkeypatch: pytest.MonkeyPatch) -> None:
    """CLOSED-SEASONS-DONE: the closed-season gate reads the dashboard's season and a gated record's year from
    PocketBase (api.dependencies' two seams). The API unit tests run with no PocketBase and with no season done: the
    dashboard's season is 2018, so only a season before 2017 (none) would be done, and no record's year is read. A test
    of the gate itself sets its own season (test_financial_aid_closed_season_gate.py)."""

    async def season() -> int:
        return 2018

    async def record_year(collection: str, record_id: str) -> int | None:
        return None

    async def synced() -> list[int]:
        return [2026, 2025]

    monkeypatch.setattr(dependencies, "synced_seasons", synced)
    monkeypatch.setattr(dependencies, "dashboard_season", season)
    monkeypatch.setattr(dependencies, "aid_record_year", record_year)


@pytest.fixture(autouse=True)
def _reset_aid_inputs_cache() -> Iterator[None]:
    """Layer 1 of the Camperships cache (aid_sync_inputs) is a process-wide singleton keyed by year alone, so a fill
    from one test's PocketBase double would answer the next test's reads, in any API test. Clearing also drops its
    per-key asyncio locks, which bind to the event loop of the test that first awaited them (see
    LodgingYearCache.invalidate_all).

    Layer 2 (aid_season_cache, the priced season) is cleared beside it for the same reason: a season one test's
    fakes built would otherwise answer the next test's staff read.

    Development's past-seasons cache (development_history_cache) likewise: keyed by report year alone, it would answer
    the next test's history read from this test's double.

    Form intake's explained season (form_intake_cache) likewise: keyed by season and day, not by store.
    So is Development's store of past seasons' figures (aid_past_seasons_cache)."""
    aid_inputs_cache.invalidate_all()
    aid_season_cache.invalidate_all()
    development_history_cache.invalidate_all()
    form_intake_cache.invalidate_all()
    aid_past_seasons_cache.invalidate_all()
    yield
    aid_inputs_cache.invalidate_all()
    aid_season_cache.invalidate_all()
    development_history_cache.invalidate_all()
    form_intake_cache.invalidate_all()
    aid_past_seasons_cache.invalidate_all()


def create_mock_session(
    cm_id: int,
    name: str,
    year: int = 2026,
    session_type: str = "main",
    start_date: str = "2026-06-15",
    end_date: str = "2026-07-05",
    parent_id: int | None = None,
    pb_id: str | None = None,
    sort_order: int = 0,
) -> MagicMock:
    """Create a mock PocketBase session record for API tests."""
    session = MagicMock()
    session.id = pb_id or f"pb_{cm_id}"
    session.cm_id = cm_id
    session.name = name
    session.year = year
    session.session_type = session_type
    session.start_date = start_date
    session.end_date = end_date
    session.parent_id = parent_id
    session.sort_order = sort_order
    # A live session: the lineage resolver reads a set `retired_at` as retired, and a MagicMock attribute is set.
    session.retired_at = ""
    return session


def create_mock_person(
    cm_id: int,
    first_name: str,
    last_name: str,
    gender: str = "M",
    grade: int = 6,
    years_at_camp: int = 2,
    year: int = 2026,
    school: str = "Riverside Elementary",
    address_city: str = "Springfield",
    address_state: str = "IL",
    preferred_name: str | None = None,
    age: int = 12,
    last_year_attended: int | None = None,
    normalized_school: str | None = None,
    normalized_city: str | None = None,
    normalized_congregation: str | None = None,
) -> MagicMock:
    """Create a mock PocketBase person record for API tests."""
    person = MagicMock()
    person.cm_id = cm_id
    person.first_name = first_name
    person.last_name = last_name
    person.gender = gender
    person.grade = grade
    person.years_at_camp = years_at_camp
    person.year = year
    person.school = school
    person.address_city = address_city
    person.address_state = address_state
    person.preferred_name = preferred_name
    person.age = age
    person.last_year_attended = last_year_attended
    person.normalized_school = normalized_school
    person.normalized_city = normalized_city
    person.normalized_congregation = normalized_congregation
    return person


def create_mock_attendee(
    person_id: int,
    session_cm_id: int,
    year: int = 2026,
    status: str = "enrolled",
    status_id: int = 2,
    gender: str | None = None,
    enrollment_date: str | None = None,
    effective_date: str | None = None,
    session: MagicMock | None = None,
    first_name: str | None = None,
    last_name: str | None = None,
    preferred_name: str | None = None,
    grade: int | None = None,
    years_at_camp: int | None = None,
) -> MagicMock:
    """Create a mock PocketBase attendee record for API tests.

    Args:
        session_cm_id: The session's CampMinder ID (always set on the attendee).
        session: Optional pre-built session mock for the expand dict.
            If not provided, a minimal session mock with cm_id is created.
    """
    attendee = MagicMock()
    attendee.person_id = person_id
    attendee.session_cm_id = session_cm_id
    attendee.year = year
    attendee.status = status
    attendee.status_id = status_id
    attendee.enrollment_date = enrollment_date
    attendee.effective_date = effective_date

    # Build expand dict
    if session is None:
        session = MagicMock()
        session.cm_id = session_cm_id
    expand = {"session": session}

    if gender is not None:
        person = MagicMock()
        person.cm_id = person_id
        person.gender = gender
        _names = [
            ("Emma", "Johnson"),
            ("Liam", "Garcia"),
            ("Olivia", "Chen"),
            ("Noah", "Williams"),
            ("Sophia", "Davis"),
            ("Ethan", "Martinez"),
        ]
        _fn, _ln = _names[person_id % len(_names)]
        person.first_name = first_name or _fn
        person.last_name = last_name or _ln
        person.preferred_name = preferred_name
        person.grade = grade
        person.years_at_camp = years_at_camp or 0
        expand["person"] = person

    attendee.expand = expand
    return attendee


def create_mock_status_history(
    person_id: int,
    session: MagicMock,
    person: MagicMock | None,
    old_status: str,
    new_status: str,
    detected_at: str = "2026-01-15 10:00:00.000Z",
    year: int = 2026,
) -> MagicMock:
    """Create a mock attendee_status_history record."""
    record = MagicMock()
    record.person_id = person_id
    record.old_status = old_status
    record.new_status = new_status
    record.detected_at = detected_at
    record.year = year
    record.expand = {"session": session}
    if person:
        record.expand["person"] = person
    return record


def wire_day_applied(repo: Any) -> None:
    """What the day applied is read from (``applications.py``), with nothing on file: each record's own date stands."""
    repo.fetch_registration_dates = AsyncMock(return_value={})
    repo.fetch_attendees_with_dates = AsyncMock(return_value=[])
    repo.fetch_first_charges = AsyncMock(return_value={})
    repo.fetch_application_times = AsyncMock(return_value={})


def wire_session_lineages(
    repo: Any,
    sessions_by_year: dict[int, dict[int, Any]],
    rows: Iterable[Any] = (),
) -> None:
    """Serve the session lineage reads (`fetch_session_lineage_rows`, `fetch_lineage_sessions`) from in-test data.

    `sessions_by_year` is every season's sessions keyed by cm_id; each is re-read as a plain record stamped with the
    season it is filed under, so a mock session needs no `year` or `retired_at`. `rows` are
    `bunking.session_lineage.LineageRow`s built in the test, never the private file.
    """
    lineage_sessions = [
        SimpleNamespace(
            year=year,
            cm_id=int(cm_id),
            name=getattr(session, "name", ""),
            session_type=getattr(session, "session_type", None),
            start_date=getattr(session, "start_date", None),
            end_date=getattr(session, "end_date", None),
            retired_at="",
        )
        for year, sessions in sessions_by_year.items()
        for cm_id, session in sessions.items()
    ]
    records = [
        SimpleNamespace(
            year=row.year,
            session_cm_id=row.session_cm_id,
            lineage_key=row.lineage_key,
            role=row.role,
            lineage_season=row.lineage_season or 0,
            note=row.note,
        )
        for row in rows
    ]
    repo.fetch_session_lineage_rows = AsyncMock(return_value=records)
    repo.fetch_lineage_sessions = AsyncMock(return_value=lineage_sessions)
