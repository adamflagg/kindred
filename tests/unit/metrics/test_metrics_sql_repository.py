"""Tests for MetricsSQLRepository — direct SQLite replacement for PocketBase HTTP.

Written FIRST (TDD). These tests define the expected behavior for the SQL
repository. Implementation must conform to these tests.

Test data uses fictional names per CLAUDE.md conventions:
- Emma Johnson (cm_id=1001, F, grade 5, Riverside Elementary, San Francisco)
- Liam Garcia (cm_id=1002, M, grade 6, Oak Valley Middle, Oakland)
- Olivia Chen (cm_id=1003, F, grade 7, Hillcrest High, San Francisco)
"""

from __future__ import annotations

import sqlite3
from decimal import Decimal
from typing import TYPE_CHECKING, Any

import pytest

if TYPE_CHECKING:
    from api.services.metrics_sql_repository import MetricsSQLRepository

# ============================================================================
# Helper to import the repository (deferred so tests fail cleanly if missing)
# ============================================================================


def _make_repo(conn: sqlite3.Connection) -> MetricsSQLRepository:
    """Create a MetricsSQLRepository with a test connection."""
    from api.services.metrics_sql_repository import MetricsSQLRepository

    return MetricsSQLRepository(conn=conn)


# ============================================================================
# Test: fetch_attendees
# ============================================================================


class TestFetchAttendees:
    """Test fetching attendees with session expansion."""

    @pytest.mark.asyncio
    async def test_default_enrolled_filter(self, sql_db: sqlite3.Connection) -> None:
        """Default (no status_filter) returns only active enrolled (status_id=2)."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_attendees(2025)
        # att_1 (Emma/S1), att_2 (Liam/S1), att_3 (Olivia/S2) are enrolled
        # att_4 (Emma/S2 waitlisted) and att_5 (Liam/S2 cancelled) excluded
        assert len(result) == 3
        person_ids = {a.person_id for a in result}
        assert person_ids == {1001, 1002, 1003}

    @pytest.mark.asyncio
    async def test_single_status_filter(self, sql_db: sqlite3.Connection) -> None:
        """Single status string returns only that status."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_attendees(2025, status_filter="waitlisted")
        assert len(result) == 1
        assert result[0].person_id == 1001

    @pytest.mark.asyncio
    async def test_list_status_filter(self, sql_db: sqlite3.Connection) -> None:
        """List of statuses returns attendees matching any."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_attendees(2025, status_filter=["waitlisted", "cancelled"])
        assert len(result) == 2
        statuses = {a.status for a in result}
        assert statuses == {"waitlisted", "cancelled"}

    @pytest.mark.asyncio
    async def test_expand_session_shape(self, sql_db: sqlite3.Connection) -> None:
        """Each attendee has expand dict with session object containing expected attributes."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_attendees(2025)
        for a in result:
            expand = a.expand
            assert isinstance(expand, dict)
            session = expand["session"]
            # Verify session has all expected attributes
            assert session.cm_id is not None
            assert session.name is not None
            assert session.session_type is not None
            assert hasattr(session, "parent_id")
            assert hasattr(session, "start_date")
            assert hasattr(session, "end_date")

    @pytest.mark.asyncio
    async def test_empty_year_returns_empty(self, sql_db: sqlite3.Connection) -> None:
        """Year with no data returns empty list."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_attendees(2030)
        assert result == []

    @pytest.mark.asyncio
    async def test_enrolled_string_uses_strict_filter(self, sql_db: sqlite3.Connection) -> None:
        """status_filter='enrolled' uses status_id=2, same as default."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_attendees(2025, status_filter="enrolled")
        assert len(result) == 3


# ============================================================================
# Test: fetch_persons
# ============================================================================


class TestFetchPersons:
    """Test fetching persons as dict keyed by cm_id."""

    @pytest.mark.asyncio
    async def test_returns_dict_by_cm_id(self, sql_db: sqlite3.Connection) -> None:
        """Returns dict[int, Any] keyed by cm_id."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_persons(2025)
        assert isinstance(result, dict)
        assert 1001 in result
        assert 1002 in result
        assert 1003 in result
        assert len(result) == 3

    @pytest.mark.asyncio
    async def test_int_keys(self, sql_db: sqlite3.Connection) -> None:
        """Keys are int, not str or float."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_persons(2025)
        for key in result:
            assert isinstance(key, int)

    @pytest.mark.asyncio
    async def test_person_fields(self, sql_db: sqlite3.Connection) -> None:
        """Person objects have all expected attributes."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_persons(2025)
        emma = result[1001]
        assert emma.first_name == "Emma"
        assert emma.last_name == "Johnson"
        assert emma.gender == "F"
        assert emma.grade == 5
        assert emma.school == "Riverside Elementary"
        assert emma.normalized_school == "Riverside Elementary"
        assert emma.address_city == "San Francisco"
        assert emma.normalized_city == "San Francisco"
        assert emma.normalized_congregation == "Temple Beth El"
        assert emma.years_at_camp == 3
        assert emma.household_id == 2001

    @pytest.mark.asyncio
    async def test_drilldown_display_fields(self, sql_db: sqlite3.Connection) -> None:
        """fetch_persons carries preferred_name, age and address_state.

        The drill-down list and its CSV read all three off these person objects.
        Without the columns every drill-down showed legal first names, a blank
        Age and a mostly blank State. A mocked repository can't catch this, so
        it is pinned here against the real query.
        """
        sql_db.execute("UPDATE persons SET age = 11.5 WHERE id = 'per_emma'")
        repo = _make_repo(sql_db)
        result = await repo.fetch_persons(2025)
        emma = result[1001]
        assert emma.preferred_name == "Emmy"
        assert emma.age == 11.5
        assert emma.address_state == "CA"

    @pytest.mark.asyncio
    async def test_blank_display_fields_read_as_none(self, sql_db: sqlite3.Connection) -> None:
        """A stored blank string reads as None, so the drill-down's `??` fallbacks
        (preferred name → first name) take effect instead of showing nothing."""
        sql_db.execute("UPDATE persons SET address_state = '' WHERE id = 'per_liam'")
        repo = _make_repo(sql_db)
        result = await repo.fetch_persons(2025)
        liam = result[1002]
        assert liam.preferred_name is None
        assert liam.address_state is None
        assert liam.age is None

    @pytest.mark.asyncio
    async def test_gender_identity_fields(self, sql_db: sqlite3.Connection) -> None:
        """fetch_persons carries Gender Identity and its write-in, which every Analytics gender split reads (#2898).
        A mocked repository can't catch a dropped column, so it is pinned against the real query."""
        from api.services.extractors import extract_gender_identity

        sql_db.execute("UPDATE persons SET gender_identity_name = 'Non-binary' WHERE id = 'per_emma'")
        sql_db.execute("UPDATE persons SET gender_identity_write_in = 'their own words' WHERE id = 'per_liam'")
        repo = _make_repo(sql_db)
        result = await repo.fetch_persons(2025)
        assert result[1001].gender_identity_name == "Non-binary"
        assert result[1002].gender_identity_write_in == "their own words"
        assert extract_gender_identity(result[1001]) == "Non-binary"
        assert extract_gender_identity(result[1002]) == "self-described"
        # No identity answer: ruling 58 counts the binary field (F) as Girl/woman.
        assert extract_gender_identity(result[1003]) == "Girl/woman"


# ============================================================================
# Test: fetch_sessions
# ============================================================================


class TestFetchSessions:
    """Test fetching sessions as dict keyed by cm_id."""

    @pytest.mark.asyncio
    async def test_returns_dict_by_cm_id(self, sql_db: sqlite3.Connection) -> None:
        """Returns dict[int, Any] keyed by cm_id."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_sessions(2025)
        assert isinstance(result, dict)
        assert 1000001 in result
        assert 1000002 in result
        assert 1000003 in result
        assert 1000004 in result

    @pytest.mark.asyncio
    async def test_type_filtering(self, sql_db: sqlite3.Connection) -> None:
        """Session type filtering returns only matching types."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_sessions(2025, session_types=["main"])
        assert len(result) == 2
        for s in result.values():
            assert s.session_type == "main"

    @pytest.mark.asyncio
    async def test_includes_pb_id(self, sql_db: sqlite3.Connection) -> None:
        """Session objects include PocketBase 'id' field for capacity calculation."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_sessions(2025)
        s1 = result[1000001]
        assert s1.id == "ses_s1"

    @pytest.mark.asyncio
    async def test_int_keys(self, sql_db: sqlite3.Connection) -> None:
        """Keys are int."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_sessions(2025)
        for key in result:
            assert isinstance(key, int)


# ============================================================================
# Test: fetch_bunk_assignments
# ============================================================================


class TestFetchBunkAssignments:
    """Test fetching bunk assignments with triple expand."""

    @pytest.mark.asyncio
    async def test_triple_expand_shape(self, sql_db: sqlite3.Connection) -> None:
        """Each record has expand dict with person, session, bunk objects."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_bunk_assignments(2025)
        assert len(result) == 2
        for ba in result:
            expand = ba.expand
            assert isinstance(expand, dict)
            assert "person" in expand
            assert "session" in expand
            assert "bunk" in expand

    @pytest.mark.asyncio
    async def test_person_expand_attributes(self, sql_db: sqlite3.Connection) -> None:
        """Person in expand has cm_id."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_bunk_assignments(2025)
        person_cm_ids = {ba.expand["person"].cm_id for ba in result}
        assert person_cm_ids == {1001, 1002}

    @pytest.mark.asyncio
    async def test_session_expand_attributes(self, sql_db: sqlite3.Connection) -> None:
        """Session in expand has cm_id, name, session_type, parent_id."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_bunk_assignments(2025)
        for ba in result:
            session = ba.expand["session"]
            assert session.cm_id == 1000001  # Both in S1
            assert session.name == "Session 1"
            assert session.session_type == "main"

    @pytest.mark.asyncio
    async def test_bunk_expand_attributes(self, sql_db: sqlite3.Connection) -> None:
        """Bunk in expand has name and gender."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_bunk_assignments(2025)
        bunk_names = {ba.expand["bunk"].name for ba in result}
        assert bunk_names == {"B-1", "G-1"}


# ============================================================================
# Test: fetch_summer_enrollment_history
# ============================================================================


class TestFetchSummerEnrollmentHistory:
    """Test fetching enrollment history across years."""

    @pytest.mark.asyncio
    async def test_returns_cross_year_history(self, sql_db: sqlite3.Connection) -> None:
        """Returns attendee records from multiple years with session expand."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_summer_enrollment_history({1001, 1002}, max_year=2025)
        # Emma: 2024 S1 + 2025 S1 = 2 records (enrolled only)
        # Liam: 2024 S2 + 2025 S1 = 2 records (enrolled only, cancelled excluded)
        person_ids = {r.person_id for r in result}
        assert person_ids == {1001, 1002}
        assert len(result) == 4  # 2 per person

    @pytest.mark.asyncio
    async def test_max_year_filter(self, sql_db: sqlite3.Connection) -> None:
        """max_year excludes future years."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_summer_enrollment_history({1001}, max_year=2024)
        assert len(result) == 1  # Only 2024 record

    @pytest.mark.asyncio
    async def test_empty_person_ids(self, sql_db: sqlite3.Connection) -> None:
        """Empty person_ids returns empty list."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_summer_enrollment_history(set(), max_year=2025)
        assert result == []

    @pytest.mark.asyncio
    async def test_expand_session_present(self, sql_db: sqlite3.Connection) -> None:
        """Each record has session expand with session_type for summer filtering."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_summer_enrollment_history({1001}, max_year=2025)
        for r in result:
            expand = r.expand
            session = expand["session"]
            assert session.session_type is not None
            assert session.start_date is not None


# ============================================================================
# Test: fetch_bunk_plans
# ============================================================================


class TestFetchBunkPlans:
    """Test fetching bunk plans with bunk expansion."""

    @pytest.mark.asyncio
    async def test_returns_plans_with_bunk_expand(self, sql_db: sqlite3.Connection) -> None:
        """Returns bunk_plan records with bunk in expand."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_bunk_plans(2025)
        assert len(result) == 3  # B-1/S1, G-1/S1, AG-1/AG-S1
        for bp in result:
            expand = bp.expand
            assert "bunk" in expand
            bunk = expand["bunk"]
            assert hasattr(bunk, "name")
            assert hasattr(bunk, "gender")

    @pytest.mark.asyncio
    async def test_preserves_session_pb_id(self, sql_db: sqlite3.Connection) -> None:
        """The session field is the PocketBase ID string."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_bunk_plans(2025)
        session_ids = {bp.session for bp in result}
        assert "ses_s1" in session_ids
        assert "ses_ag1" in session_ids

    @pytest.mark.asyncio
    async def test_session_filter(self, sql_db: sqlite3.Connection) -> None:
        """Filter by session PB IDs."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_bunk_plans(2025, session_pb_ids=["ses_s1"])
        assert len(result) == 2  # B-1 and G-1 for Session 1


# ============================================================================
# Test: fetch_capacity_config
# ============================================================================


class TestFetchCapacityConfig:
    """Test fetching default cabin capacity."""

    @pytest.mark.asyncio
    async def test_returns_configured_value(self, sql_db: sqlite3.Connection) -> None:
        """Returns the integer capacity from config table."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_capacity_config()
        assert result == 12
        assert isinstance(result, int)

    @pytest.mark.asyncio
    async def test_default_when_missing(self, sql_db: sqlite3.Connection) -> None:
        """Returns 12 when config row is missing."""
        sql_db.execute("DELETE FROM config WHERE config_key = 'default'")
        sql_db.commit()
        repo = _make_repo(sql_db)
        result = await repo.fetch_capacity_config()
        assert result == 12


# ============================================================================
# Test: fetch_attendees_with_persons
# ============================================================================


class TestFetchAttendeesWithPersons:
    """Test fetching attendees with both person and session expansion."""

    @pytest.mark.asyncio
    async def test_double_expand(self, sql_db: sqlite3.Connection) -> None:
        """Each record has both person and session in expand."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_attendees_with_persons(2025)
        assert len(result) == 3  # Default: enrolled
        for a in result:
            expand = a.expand
            assert "person" in expand
            assert "session" in expand

    @pytest.mark.asyncio
    async def test_person_fields_in_expand(self, sql_db: sqlite3.Connection) -> None:
        """Person in expand has demographic fields."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_attendees_with_persons(2025)
        emma_records = [a for a in result if a.person_id == 1001]
        assert len(emma_records) == 1
        person = emma_records[0].expand["person"]
        assert person.first_name == "Emma"
        assert person.gender == "F"
        assert person.school == "Riverside Elementary"

    @pytest.mark.asyncio
    async def test_status_filter(self, sql_db: sqlite3.Connection) -> None:
        """Status filter works with double expand."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_attendees_with_persons(2025, status_filter="waitlisted")
        assert len(result) == 1
        assert result[0].person_id == 1001

    @pytest.mark.asyncio
    async def test_preferred_name_present_in_expand(self, sql_db: sqlite3.Connection) -> None:
        """Person expand carries preferred_name (cache-gap audit row 2).

        The SQL repository previously omitted this column entirely, so it
        silently read as None for every camper (0 of 55 set, versus 55 of 55
        over the PocketBase HTTP path). Session availability's waitlist
        tooltip reads this field directly off the expanded person.
        """
        repo = _make_repo(sql_db)
        result = await repo.fetch_attendees_with_persons(2025, status_filter=["enrolled", "waitlisted"])
        by_person = {a.person_id: a.expand["person"] for a in result}
        assert by_person[1001].preferred_name == "Emmy"
        assert by_person[1003].preferred_name == "Liv"

    @pytest.mark.asyncio
    async def test_preferred_name_blank_when_unset(self, sql_db: sqlite3.Connection) -> None:
        """A camper with no preferred_name set reads as the stored blank string, not a crash."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_attendees_with_persons(2025, status_filter=["enrolled", "waitlisted"])
        by_person = {a.person_id: a.expand["person"] for a in result}
        assert by_person[1002].preferred_name == ""

    @pytest.mark.asyncio
    async def test_age_present_in_expand(self, sql_db: sqlite3.Connection) -> None:
        """Person expand carries age, matching the PocketBase HTTP path.

        The waitlist drilldown (/api/metrics/drilldown) builds
        DrilldownAttendee.age from this expand; without the column it read
        None on every row over SQL while HTTP returned the stored value.
        """
        sql_db.execute("UPDATE persons SET age = 11.5 WHERE id = 'per_emma'")
        repo = _make_repo(sql_db)
        result = await repo.fetch_attendees_with_persons(2025, status_filter=["enrolled", "waitlisted"])
        by_person = {a.person_id: a.expand["person"] for a in result}
        assert by_person[1001].age == 11.5

    @pytest.mark.asyncio
    async def test_effective_date_present(self, sql_db: sqlite3.Connection) -> None:
        """effective_date must round-trip — found live on the dev DB while proving
        session-availability's SQL/HTTP outputs identical: this method silently
        dropped the column, so every waitlist tie-break sorted on enrollment_date
        alone and reordered relative to the HTTP path (and to /api/metrics/drilldown,
        which already reads this repository and sorts waitlist position on this
        same field).
        """
        repo = _make_repo(sql_db)
        result = await repo.fetch_attendees_with_persons(2025, status_filter=["enrolled", "waitlisted"])
        by_person_id = {a.person_id: a for a in result}
        # Emma's waitlisted record (att_4) has effective_date 2025-02-15, distinct
        # from her enrolled record (att_1)'s 2025-01-15 — proves the real column
        # value round-trips per row, not just a non-empty default.
        waitlisted = next(a for a in result if a.person_id == 1001 and a.status == "waitlisted")
        assert waitlisted.effective_date == "2025-02-15"
        assert by_person_id[1003].effective_date == "2025-02-01"


# ============================================================================
# Test: fetch_availability_config
# ============================================================================


class TestFetchAvailabilityConfig:
    """Test fetching session_availability config records (moved off the router's

    direct ``repository.pb.collection(...)`` reach-through per the cache-gap
    audit — the SQL repository has no ``.pb`` attribute at all).
    """

    @pytest.mark.asyncio
    async def test_returns_records_for_year(self, sql_db: sqlite3.Connection) -> None:
        """Returns config rows scoped to category=session_availability, subcategory=year."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_availability_config(2025)
        keys = {r.config_key for r in result}
        assert keys == {"1000001", "limited_threshold"}

    @pytest.mark.asyncio
    async def test_per_session_value_parsed_as_dict(self, sql_db: sqlite3.Connection) -> None:
        """Per-session config values parse from JSON into a dict."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_availability_config(2025)
        session_cfg = next(r for r in result if r.config_key == "1000001")
        assert session_cfg.value == {"min_grade": 3, "max_grade": 6, "capacity_override": None}

    @pytest.mark.asyncio
    async def test_threshold_value_parsed_as_int(self, sql_db: sqlite3.Connection) -> None:
        """limited_threshold comes back as a plain int, not a string.

        The fixture's config.value is JSON-typed like PocketBase's, so the bare
        number is stored as a native SQLite integer — this exercises the
        non-string passthrough branch production actually takes.
        """
        repo = _make_repo(sql_db)
        result = await repo.fetch_availability_config(2025)
        threshold_cfg = next(r for r in result if r.config_key == "limited_threshold")
        assert threshold_cfg.value == 90
        assert isinstance(threshold_cfg.value, int)

    @pytest.mark.asyncio
    async def test_empty_year_returns_empty(self, sql_db: sqlite3.Connection) -> None:
        """A year with no session_availability config returns an empty list."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_availability_config(2030)
        assert result == []


# ============================================================================
# Test: fetch_status_history
# ============================================================================


class TestFetchStatusHistory:
    """Test fetching status history with session/person expansion."""

    @pytest.mark.asyncio
    async def test_all_history_for_year(self, sql_db: sqlite3.Connection) -> None:
        """Without filters, returns all status history for the year."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_status_history(2025)
        assert len(result) == 2

    @pytest.mark.asyncio
    async def test_filter_by_old_status(self, sql_db: sqlite3.Connection) -> None:
        """old_status filter narrows results."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_status_history(2025, old_status="waitlisted")
        assert len(result) == 1
        assert result[0].new_status == "enrolled"

    @pytest.mark.asyncio
    async def test_filter_by_new_statuses(self, sql_db: sqlite3.Connection) -> None:
        """new_statuses list filter narrows results."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_status_history(2025, new_statuses=["cancelled"])
        assert len(result) == 1
        assert result[0].person_id == 1002

    @pytest.mark.asyncio
    async def test_expand_shape(self, sql_db: sqlite3.Connection) -> None:
        """Records have session and person in expand."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_status_history(2025)
        for r in result:
            expand = r.expand
            assert "session" in expand
            assert "person" in expand
            person = expand["person"]
            assert hasattr(person, "first_name")
            assert hasattr(person, "last_name")


class TestFetchStatusHistoryStart:
    """The earliest status-history row of any year (the cancellation coverage start)."""

    @pytest.mark.asyncio
    async def test_returns_earliest_detected_at_across_years(self, sql_db: sqlite3.Connection) -> None:
        sql_db.execute(
            "INSERT INTO attendee_status_history VALUES (?,?,?,?,?,?,?,?)",
            ("ash_old", 1003, 2024, "enrolled", "cancelled", "2024-11-09", "ses_s1", "per_emma"),
        )
        repo = _make_repo(sql_db)
        assert await repo.fetch_status_history_start() == "2024-11-09"

    @pytest.mark.asyncio
    async def test_none_when_no_history(self, sql_db: sqlite3.Connection) -> None:
        sql_db.execute("DELETE FROM attendee_status_history")
        repo = _make_repo(sql_db)
        assert await repo.fetch_status_history_start() is None

    @pytest.mark.asyncio
    async def test_year_scopes_the_start_to_that_season(self, sql_db: sqlite3.Connection) -> None:
        sql_db.execute("DELETE FROM attendee_status_history")
        for row_id, year, day in (
            ("ash_a", 2024, "2024-11-09"),
            ("ash_b", 2026, "2026-02-11"),
            ("ash_c", 2026, "2026-03-01"),
        ):
            sql_db.execute(
                "INSERT INTO attendee_status_history VALUES (?,?,?,?,?,?,?,?)",
                (row_id, 1003, year, "enrolled", "cancelled", day, "ses_s1", "per_emma"),
            )
        repo = _make_repo(sql_db)
        assert await repo.fetch_status_history_start() == "2024-11-09"
        assert await repo.fetch_status_history_start(2026) == "2026-02-11"
        assert await repo.fetch_status_history_start(2030) is None


# ============================================================================
# Test: fetch_attendees_with_dates
# ============================================================================


class TestFetchAttendeesWithDates:
    """Test fetching attendees with enrollment dates for velocity."""

    @pytest.mark.asyncio
    async def test_only_returns_dated_records(self, sql_db: sqlite3.Connection) -> None:
        """Only returns attendees with non-empty enrollment_date or effective_date."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_attendees_with_dates(2025)
        for a in result:
            assert a.enrollment_date or a.effective_date  # At least one date set

    @pytest.mark.asyncio
    async def test_session_expand(self, sql_db: sqlite3.Connection) -> None:
        """Has session in expand."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_attendees_with_dates(2025)
        for a in result:
            expand = a.expand
            assert "session" in expand

    @pytest.mark.asyncio
    async def test_person_expand_optional(self, sql_db: sqlite3.Connection) -> None:
        """expand_person=True adds person to expand."""
        repo = _make_repo(sql_db)
        result_without = await repo.fetch_attendees_with_dates(2025, expand_person=False)
        result_with = await repo.fetch_attendees_with_dates(2025, expand_person=True)
        for a in result_without:
            assert "person" not in a.expand
        for a in result_with:
            assert "person" in a.expand

    @pytest.mark.asyncio
    async def test_carries_when_the_sync_first_saw_the_camper(self, sql_db: sqlite3.Connection) -> None:
        """Day 1 counts a season synced live by it. A mocked repository can't catch a dropped column."""
        sql_db.execute("UPDATE attendees SET created = '2025-01-15 18:00:03.000Z'")
        result = await _make_repo(sql_db).fetch_attendees_with_dates(2025)
        assert result
        assert {a.created for a in result} == {"2025-01-15 18:00:03.000Z"}

    @pytest.mark.asyncio
    async def test_person_expand_carries_gender_identity(self, sql_db: sqlite3.Connection) -> None:
        """Velocity's gender identity split reads identity off the expanded person (#2898 answer #78). A mocked
        repository can't catch a dropped column, so it is pinned against the real query."""
        sql_db.execute("UPDATE persons SET gender_identity_name = 'Non-binary', gender_identity_write_in = 'x'")
        repo = _make_repo(sql_db)
        result = await repo.fetch_attendees_with_dates(2025, expand_person=True)
        assert result
        for a in result:
            assert a.expand["person"].gender_identity_name == "Non-binary"
            assert a.expand["person"].gender_identity_write_in == "x"


class TestFetchApplicationTimes:
    """When each camper's family filled in the registration form (Day 1's clock for an older season)."""

    @pytest.mark.asyncio
    async def test_the_two_registration_form_fields_by_camper_and_season(self, sql_db: sqlite3.Connection) -> None:
        sql_db.executemany(
            "INSERT INTO custom_field_defs VALUES (?,?)",
            [
                ("fd_aid", "CA-FinancialAssistanceInterest"),
                ("fd_gift", "CA-Donation amount"),
                ("fd_other", "Allergies"),
            ],
        )
        sql_db.executemany(
            "INSERT INTO person_custom_values (id, field_definition, person, year, value, last_updated)"
            " VALUES (?,?,?,?,?,?)",
            [
                ("v1", "fd_aid", "per_emma", 2025, "No", "2024-11-12T18:05:00.1+00:00"),
                ("v2", "fd_gift", "per_emma", 2025, "0", "2024-11-12T18:06:00.1+00:00"),
                ("v3", "fd_other", "per_emma", 2025, "none", "2024-10-01T18:00:00.1+00:00"),
                ("v4", "fd_aid", "per_liam", 2025, "Yes", ""),
                ("v5", "fd_aid", "per_emma_24", 2024, "No", "2023-11-07T18:05:00.1+00:00"),
            ],
        )

        times = await _make_repo(sql_db).fetch_application_times(2025)

        assert {pid: sorted(stamps) for pid, stamps in times.items()} == {
            1001: ["2024-11-12T18:05:00.1+00:00", "2024-11-12T18:06:00.1+00:00"]
        }

    @pytest.mark.asyncio
    async def test_the_answers_themselves_are_never_read(self, sql_db: sqlite3.Connection) -> None:
        """One of the two fields is about financial aid: only the time leaves the table."""
        statements: list[str] = []
        sql_db.set_trace_callback(statements.append)
        await _make_repo(sql_db).fetch_application_times(2025)
        read = [sql for sql in statements if "person_custom_values" in sql]
        assert read
        assert all("value" not in sql.replace("person_custom_values", "") for sql in read)


class TestFetchSentInTimes:
    """When the sync first saw an application it had seen unfinished sent in (a live season's clock)."""

    @pytest.mark.asyncio
    async def test_the_first_time_each_application_left_unfinished(self, sql_db: sqlite3.Connection) -> None:
        sql_db.executemany(
            "INSERT INTO attendee_status_history VALUES (?,?,?,?,?,?,?,?)",
            [
                ("h1", 1001, 2025, "incomplete", "enrolled", "2025-01-20 18:00:03.000Z", "ses_s1", "per_emma"),
                ("h2", 1001, 2025, "incomplete", "applied", "2025-01-12 18:00:03.000Z", "ses_s1", "per_emma"),
                ("h3", 1001, 2025, "incomplete", "applied", "2025-02-01 18:00:03.000Z", "ses_s2", "per_emma"),
                # No persons row linked yet
                ("h4", 1002, 2025, "incomplete", "applied", "2025-01-13 18:00:03.000Z", "ses_s1", ""),
                ("h5", 1001, 2025, "applied", "enrolled", "2025-01-10 18:00:03.000Z", "ses_s1", "per_emma"),
                ("h6", 1001, 2024, "incomplete", "applied", "2024-01-10 18:00:03.000Z", "ses_s1", "per_emma"),
                ("h7", 1003, 2025, "incomplete", "applied", "", "ses_s1", ""),
            ],
        )
        assert await _make_repo(sql_db).fetch_sent_in_times(2025) == {
            (1001, 1000001): "2025-01-12 18:00:03.000Z",
            (1001, 1000002): "2025-02-01 18:00:03.000Z",
            (1002, 1000001): "2025-01-13 18:00:03.000Z",
        }

    @pytest.mark.asyncio
    async def test_one_cleared_and_sent_in_after_all_was_sent_in_then(self, sql_db: sqlite3.Connection) -> None:
        """Clearing a form does not send it in. One the sync never saw sent in still reads when it was cleared: it can
        have gone in between two syncs (``applications.py``)."""
        sql_db.executemany(
            "INSERT INTO attendee_status_history VALUES (?,?,?,?,?,?,?,?)",
            [
                ("r1", 1001, 2025, "incomplete", "none", "2025-01-12 18:00:03.000Z", "ses_s1", ""),
                ("r2", 1001, 2025, "none", "applied", "2025-01-20 18:00:03.000Z", "ses_s1", ""),
                ("r3", 1002, 2025, "incomplete", "none", "2025-01-12 18:00:03.000Z", "ses_s1", ""),
                ("r4", 1002, 2025, "none", "incomplete", "2025-01-15 18:00:03.000Z", "ses_s1", ""),
                ("r5", 1002, 2025, "incomplete", "applied", "2025-01-21 18:00:03.000Z", "ses_s1", ""),
                ("r6", 1003, 2025, "incomplete", "none", "2025-01-13 18:00:03.000Z", "ses_s1", ""),
                # Never seen unfinished
                ("r7", 1004, 2025, "none", "applied", "2025-01-14 18:00:03.000Z", "ses_s1", ""),
            ],
        )
        assert await _make_repo(sql_db).fetch_sent_in_times(2025) == {
            (1001, 1000001): "2025-01-20 18:00:03.000Z",
            (1002, 1000001): "2025-01-21 18:00:03.000Z",
            (1003, 1000001): "2025-01-13 18:00:03.000Z",
        }


class TestFetchClearedForms:
    """The forms the sync saw go from unfinished straight to none, and never saw sent in."""

    @pytest.mark.asyncio
    async def test_a_form_with_any_other_status_on_record_was_sent_in(self, sql_db: sqlite3.Connection) -> None:
        steps = [
            (1001, 2025, "incomplete", "none", "ses_s1"),
            (1001, 2025, "incomplete", "applied", "ses_s2"),
            (1001, 2025, "applied", "none", "ses_s2"),
            (1002, 2025, "incomplete", "none", "ses_s1"),
            (1002, 2025, "none", "applied", "ses_s1"),  # cleared, then sent in after all
            (1002, 2025, "applied", "none", "ses_s1"),
            (1003, 2025, "applied", "incomplete", "ses_s1"),  # sent in, then opened again
            (1003, 2025, "incomplete", "none", "ses_s1"),
            (1004, 2025, "applied", "none", "ses_s1"),
            (1005, 2024, "incomplete", "none", "ses_s1"),
        ]
        sql_db.executemany(
            "INSERT INTO attendee_status_history VALUES (?,?,?,?,?,?,?,?)",
            [
                (f"c{n}", pid, year, old, new, f"2025-01-{n + 1:02d} 18:00:03.000Z", session, "")
                for n, (pid, year, old, new, session) in enumerate(steps)
            ],
        )
        assert await _make_repo(sql_db).fetch_cleared_forms(2025) == {(1001, 1000001)}


class TestFetchFirstCharges:
    """The first positive charge of each camper's session: the day they were given a spot (Forecast's past days)."""

    @pytest.mark.asyncio
    async def test_the_first_charge_of_each_camper_and_session(self, sql_db: sqlite3.Connection) -> None:
        sql_db.executemany(
            "INSERT INTO financial_transactions (id, year, person_cm_id, session_cm_id, amount, post_date)"
            " VALUES (?,?,?,?,?,?)",
            [
                ("t1", 2025, 1001, 101, 500, "2025-01-20 18:00:00.000Z"),
                ("t2", 2025, 1001, 101, 100, "2025-01-12 18:00:00.000Z"),
                ("t3", 2025, 1001, 101, -50, "2025-01-02 18:00:00.000Z"),  # a payment or a credit
                ("t4", 2025, 1001, 102, 500, "2025-02-01 18:00:00.000Z"),
                ("t5", 2025, 1002, 0, 500, "2025-01-05 18:00:00.000Z"),  # no session
                ("t6", 2025, 0, 101, 500, "2025-01-05 18:00:00.000Z"),  # a household's, not a camper's
                ("t7", 2024, 1001, 101, 500, "2024-01-05 18:00:00.000Z"),  # session ids repeat across seasons
                ("t8", 2025, 1003, 101, 500, ""),
            ],
        )

        assert await _make_repo(sql_db).fetch_first_charges(2025) == {
            (1001, 101): "2025-01-12 18:00:00.000Z",
            (1001, 102): "2025-02-01 18:00:00.000Z",
        }


class TestExpandedPersonKeepsRowsWithNoPersonsRecord:
    """An attendee with no persons row stays in the expanded fetch, with person None, as the
    PocketBase repository returns it (#3273 scan). An inner join used to drop it, so Velocity's gender identity split
    could not count it under No answer and summed to less than the total."""

    @staticmethod
    def _add_orphans(conn: sqlite3.Connection) -> None:
        conn.execute(
            "INSERT INTO attendees (id, person_id, year, status, status_id, enrollment_date, effective_date, session, person)"
            " VALUES (?,?,?,?,?,?,?,?,?)",
            ("att_orphan", 1099, 2025, "enrolled", 2, "2025-01-22", "2025-01-22", "ses_s1", "per_missing"),
        )

    @pytest.mark.asyncio
    async def test_attendees_with_dates(self, sql_db: sqlite3.Connection) -> None:
        self._add_orphans(sql_db)
        repo = _make_repo(sql_db)
        plain = await repo.fetch_attendees_with_dates(2025)
        expanded = await repo.fetch_attendees_with_dates(2025, expand_person=True)
        assert len(expanded) == len(plain)
        orphan = next(a for a in expanded if a.person_id == 1099)
        assert orphan.expand["person"] is None
        assert orphan.expand["session"].cm_id == 1000001


# ============================================================================
# Test: fetch_budget_config
# ============================================================================


class TestFetchBudgetConfig:
    """Test fetching budget configuration."""

    @pytest.mark.asyncio
    async def test_returns_dict_by_session_cm_id(self, sql_db: sqlite3.Connection) -> None:
        """Returns dict[int, dict] keyed by session cm_id."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_budget_config(2025)
        assert isinstance(result, dict)
        assert 1000001 in result
        assert 1000002 in result

    @pytest.mark.asyncio
    async def test_config_values_parsed(self, sql_db: sqlite3.Connection) -> None:
        """Config values are parsed from JSON."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_budget_config(2025)
        s1_config = result[1000001]
        assert isinstance(s1_config, dict)
        assert s1_config["participant_goal"] == 150
        assert "session_fee" not in s1_config  # the stale fee is never handed on (#3048)

    @pytest.mark.asyncio
    async def test_empty_year(self, sql_db: sqlite3.Connection) -> None:
        """Year with no budget config returns empty dict."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_budget_config(2030)
        assert result == {}


# ============================================================================
# Test: fetch_registration_dates
# ============================================================================


def _add_price_columns(conn: sqlite3.Connection) -> None:
    """camp_sessions' price columns came from a PocketBase migration (#3048); the fixture's positional inserts predate
    them. PocketBase stores a blank number as 0, so they default to 0."""
    for column in ("price REAL", "family_rate_standard REAL"):
        conn.execute(f"ALTER TABLE camp_sessions ADD COLUMN {column} NOT NULL DEFAULT 0")


class TestFetchSessionPrices:
    @pytest.mark.asyncio
    async def test_only_priced_sessions_of_the_year(self, sql_db: sqlite3.Connection) -> None:
        """A 0 is PocketBase's blank number: 'no price', so that session is absent. Years do not mix."""
        _add_price_columns(sql_db)
        sql_db.execute("UPDATE camp_sessions SET price = 5900 WHERE id = 'ses_s1'")
        repo = _make_repo(sql_db)
        # The AG session under Session 1 takes its price (owner, 2026-12-18); Session 2 and the quest stay unpriced.
        assert await repo.fetch_session_prices(2025) == {1000001: Decimal(5900), 1000003: Decimal(5900)}
        assert await repo.fetch_session_prices(2024) == {}

    @pytest.mark.asyncio
    async def test_an_ag_session_takes_its_parents_price(self, sql_db: sqlite3.Connection) -> None:
        """An AG session's fee is its parent's (owner, 2026-12-18): its own stored price is ignored."""
        _add_price_columns(sql_db)
        sql_db.execute("UPDATE camp_sessions SET price = 5900 WHERE id = 'ses_s1'")
        sql_db.execute("UPDATE camp_sessions SET price = 1234 WHERE id = 'ses_ag1'")  # AG under Session 1
        repo = _make_repo(sql_db)
        assert await repo.fetch_session_prices(2025) == {1000001: Decimal(5900), 1000003: Decimal(5900)}

    @pytest.mark.asyncio
    async def test_an_ag_session_under_an_unpriced_parent_has_no_price(self, sql_db: sqlite3.Connection) -> None:
        _add_price_columns(sql_db)
        sql_db.execute("UPDATE camp_sessions SET price = 1234 WHERE id = 'ses_ag1'")
        repo = _make_repo(sql_db)
        assert await repo.fetch_session_prices(2025) == {}

    @pytest.mark.asyncio
    async def test_an_adult_reg_takes_its_weekends_fee(self, sql_db: sqlite3.Connection) -> None:
        """Owner, 2026-12-23: its own stored price is ignored. One with no live weekend keeps its own."""
        _add_price_columns(sql_db)
        sql_db.executemany(
            "INSERT INTO camp_sessions (id, cm_id, session_type, parent_id, year, price, family_rate_standard, "
            "retired_at) VALUES (?,?,?,?,?,?,?,?)",
            [
                ("w1", 4001, "family", 0, 2031, 0, 320, ""),
                ("w2", 4002, "family", 0, 2031, 0, 340, "2031-01-05 00:00:00.000Z"),
                ("a1", 4101, "family_adult", 4001, 2031, 300, 0, ""),
                ("a2", 4102, "family_adult", 4002, 2031, 300, 0, ""),
            ],
        )
        repo = _make_repo(sql_db)
        assert await repo.fetch_session_prices(2031) == {4101: Decimal(320), 4102: Decimal(300)}


class TestFetchRegistrationDates:
    """Test fetching registration phase dates."""

    @pytest.mark.asyncio
    async def test_returns_dict_by_key(self, sql_db: sqlite3.Connection) -> None:
        """Returns dict[str, str] keyed by config_key."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_registration_dates(2025)
        assert result["priority_reg_date"] == "2025-01-01"
        assert result["early_reg_date"] == "2025-01-15"
        assert result["open_reg_date"] == "2025-02-01"

    @pytest.mark.asyncio
    async def test_registration_dates_ignore_other_keys(self, sql_db: sqlite3.Connection) -> None:
        """A stored aid_application_deadline row is not a phase date."""
        sql_db.execute(
            "INSERT INTO config (id, category, subcategory, config_key, value) VALUES (?, ?, ?, ?, ?)",
            ("cfg_aid_deadline", "registration", "2025", "aid_application_deadline", '"2025-03-01"'),
        )
        sql_db.commit()
        repo = _make_repo(sql_db)
        result = await repo.fetch_registration_dates(2025)
        assert set(result) == {"priority_reg_date", "early_reg_date", "open_reg_date"}

    @pytest.mark.asyncio
    async def test_empty_year(self, sql_db: sqlite3.Connection) -> None:
        """Year with no registration dates returns empty dict."""
        repo = _make_repo(sql_db)
        result = await repo.fetch_registration_dates(2030)
        assert result == {}


# ============================================================================
# Test: Object Compatibility with Service Extractors
# ============================================================================


class TestObjectCompatibility:
    """Critical: verify SQL-produced objects work with actual service extractors.

    These tests import the real extractor functions and run them against objects
    produced by the SQL repository, proving end-to-end compatibility.
    """

    @pytest.mark.asyncio
    async def test_extract_gender(self, sql_db: sqlite3.Connection) -> None:
        """extract_gender works on SQL-produced person objects."""
        from api.services.extractors import extract_gender

        repo = _make_repo(sql_db)
        persons = await repo.fetch_persons(2025)
        assert extract_gender(persons[1001]) == "F"
        assert extract_gender(persons[1002]) == "M"

    @pytest.mark.asyncio
    async def test_extract_grade(self, sql_db: sqlite3.Connection) -> None:
        """extract_grade works on SQL-produced person objects."""
        from api.services.extractors import extract_grade

        repo = _make_repo(sql_db)
        persons = await repo.fetch_persons(2025)
        assert extract_grade(persons[1001]) == 5
        assert extract_grade(persons[1002]) == 6

    @pytest.mark.asyncio
    async def test_extract_school(self, sql_db: sqlite3.Connection) -> None:
        """extract_school works on SQL-produced person objects."""
        from api.services.extractors import extract_school

        repo = _make_repo(sql_db)
        persons = await repo.fetch_persons(2025)
        assert extract_school(persons[1001]) == "Riverside Elementary"

    @pytest.mark.asyncio
    async def test_extract_city(self, sql_db: sqlite3.Connection) -> None:
        """extract_city works on SQL-produced person objects."""
        from api.services.extractors import extract_city

        repo = _make_repo(sql_db)
        persons = await repo.fetch_persons(2025)
        assert extract_city(persons[1001]) == "San Francisco"

    @pytest.mark.asyncio
    async def test_extract_synagogue(self, sql_db: sqlite3.Connection) -> None:
        """extract_synagogue works on SQL-produced person objects."""
        from api.services.extractors import extract_synagogue

        repo = _make_repo(sql_db)
        persons = await repo.fetch_persons(2025)
        assert extract_synagogue(persons[1001]) == "Temple Beth El"

    @pytest.mark.asyncio
    async def test_extract_years_at_camp(self, sql_db: sqlite3.Connection) -> None:
        """extract_years_at_camp works on SQL-produced person objects."""
        from api.services.extractors import extract_years_at_camp

        repo = _make_repo(sql_db)
        persons = await repo.fetch_persons(2025)
        assert extract_years_at_camp(persons[1001]) == 3

    @pytest.mark.asyncio
    async def test_get_session_from_expand(self, sql_db: sqlite3.Connection) -> None:
        """get_session_from_expand works on SQL-produced attendee objects."""
        from api.utils.session_metrics import get_session_from_expand

        repo = _make_repo(sql_db)
        attendees = await repo.fetch_attendees(2025)
        for a in attendees:
            session = get_session_from_expand(a)
            assert session is not None
            assert session.cm_id is not None

    @pytest.mark.asyncio
    async def test_compute_first_summer_years(self, sql_db: sqlite3.Connection) -> None:
        """compute_first_summer_years works on SQL-produced enrollment history."""
        from api.utils.session_metrics import compute_first_summer_years

        repo = _make_repo(sql_db)
        history = await repo.fetch_summer_enrollment_history({1001}, max_year=2025)
        assert compute_first_summer_years(history, {1001}) == {1001: 2024}


# ============================================================================
# Test: the drill-down list on this repository (epic #3207 PR 6 hotfix)
# ============================================================================


class TestDropInParity:
    """The router serves metrics from this repository by default (METRICS_SQL_ENABLED), so every
    method the services call on MetricsRepository must exist here too. #3249 added
    fetch_household_postal_codes to MetricsRepository only, and every drill-down list 500ed."""

    def test_every_public_method_of_metrics_repository_exists_here(self) -> None:
        import inspect

        from api.services.metrics_repository import MetricsRepository
        from api.services.metrics_sql_repository import MetricsSQLRepository

        def public(cls: type) -> set[str]:
            return {n for n, _ in inspect.getmembers(cls, inspect.isfunction) if not n.startswith("_")}

        assert public(MetricsRepository) - public(MetricsSQLRepository) == set()


class TestDrilldownPersonFields:
    """fetch_persons carries what the drill-down reads for Age, Zip and Caregivers.

    A mocked PocketBase repository can't catch a column this query never selects.
    """

    @pytest.mark.asyncio
    async def test_birthdate_household_and_caregivers(self, sql_db: sqlite3.Connection) -> None:
        sql_db.execute(
            "UPDATE persons SET birthdate = '2014-03-02', primary_childhood_household = 'hh_2001',"
            " parent_names = ? WHERE id = 'per_emma'",
            ('[{"first": "Sarah", "last": "Johnson", "relationship": "Mother"}]',),
        )
        repo = _make_repo(sql_db)
        emma = (await repo.fetch_persons(2025))[1001]
        assert emma.birthdate == "2014-03-02"
        assert emma.primary_childhood_household == "hh_2001"
        assert emma.parent_names == [{"first": "Sarah", "last": "Johnson", "relationship": "Mother"}]

    @pytest.mark.asyncio
    async def test_blank_fields_read_as_none(self, sql_db: sqlite3.Connection) -> None:
        sql_db.execute("UPDATE persons SET parent_names = 'null' WHERE id = 'per_liam'")
        repo = _make_repo(sql_db)
        persons = await repo.fetch_persons(2025)
        for person in (persons[1002], persons[1003]):
            assert person.birthdate is None
            assert person.primary_childhood_household is None
            assert person.parent_names is None


class TestFetchDrilldownHouseholds:
    """PR 6b: each household's CampMinder id (the list's group key and Household ID) and postal code."""

    @pytest.mark.asyncio
    async def test_this_seasons_households_keyed_by_pocketbase_id(self, sql_db: sqlite3.Connection) -> None:
        from api.services.metrics_repository import DrilldownHousehold

        sql_db.execute("UPDATE households SET billing_postal_code = '94110' WHERE id = 'hh_2001'")
        sql_db.execute(
            "INSERT INTO households (id, cm_id, year, billing_postal_code) VALUES ('hh_old', 2002, 2024, '94612')"
        )
        repo = _make_repo(sql_db)
        assert await repo.fetch_drilldown_households(2025) == {
            "hh_2001": DrilldownHousehold(cm_id=2001, postal_code="94110"),
            "hh_2002": DrilldownHousehold(cm_id=2002, postal_code=None),
            "hh_2003": DrilldownHousehold(cm_id=2003, postal_code=None),
        }


class TestDrilldownServiceOnSQL:
    """The drill-down list runs end to end on this repository, as the router builds it."""

    @pytest.mark.asyncio
    async def test_enrolled_list_carries_age_zip_and_caregivers(self, sql_db: sqlite3.Connection) -> None:
        from api.services.drilldown_service import DrilldownService

        sql_db.execute("UPDATE households SET billing_postal_code = '94110' WHERE id = 'hh_2001'")
        sql_db.execute(
            "UPDATE persons SET birthdate = '2014-03-02', primary_childhood_household = 'hh_2001',"
            " parent_names = ? WHERE id = 'per_emma'",
            ('[{"first": "Sarah", "last": "Johnson"}]',),
        )
        repo: Any = _make_repo(sql_db)  # as the router passes it (_create_repository)
        service = DrilldownService(repo)
        rows = await service.get_attendees_for_breakdown(2025, "status", "enrolled", status_filter=["enrolled"])
        emma = next(r for r in rows if r.person_id == 1001)
        assert (emma.age, emma.zip, emma.caregivers) == (11, "94110", ["Sarah Johnson"])
        assert emma.household_cm_id == 2001  # PR 6b: the group key and the CSV's Household ID


class TestRegistrationAgeOnSQL:
    """Registration › Overview's age chart (#3251) and its prior-year comparison, on this repository.

    The age band is the season year minus the birth year. fetch_persons never selected
    birthdate, so on this repository every camper read "none".
    """

    @pytest.mark.asyncio
    async def test_age_bands_read_birthdates_in_the_season_and_the_prior_season(
        self, sql_db: sqlite3.Connection
    ) -> None:
        from api.services.registration_service import RegistrationService

        for pid in ("per_emma", "per_emma_24"):
            sql_db.execute("UPDATE persons SET birthdate = '2014-03-02' WHERE id = ?", (pid,))
        for pid in ("per_liam", "per_liam_24"):
            sql_db.execute("UPDATE persons SET birthdate = '2016-05-05' WHERE id = ?", (pid,))
        repo: Any = _make_repo(sql_db)
        service = RegistrationService(repo)

        season = await service.calculate_registration(2025)
        prior = await service.calculate_registration(2024)

        # 2025: Emma 11, Liam 9, Olivia no birthdate. 2024: Emma 10, Liam 8.
        assert {b.band: b.count for b in season.by_age if b.count} == {"11-13": 1, "8-10": 1, "none": 1}
        assert {b.band: b.count for b in prior.by_age if b.count} == {"8-10": 2}


class TestFetchPersonsContract:
    """Both repositories read persons through one field list, so a field one path reads can't be
    missing on the other. #3249 (drill-down Age, Zip, Caregivers) and #3251 (the age chart) both
    shipped reading fields only the PocketBase repository returned."""

    @pytest.mark.asyncio
    async def test_sql_repository_returns_exactly_the_shared_fields(self, sql_db: sqlite3.Connection) -> None:
        from api.services.metrics_repository import PERSON_FIELDS

        repo = _make_repo(sql_db)
        for person in (await repo.fetch_persons(2025)).values():
            assert set(vars(person)) == set(PERSON_FIELDS)

    @pytest.mark.asyncio
    async def test_pocketbase_repository_asks_for_exactly_the_shared_fields(self) -> None:
        from unittest.mock import MagicMock

        from api.services.metrics_repository import PERSON_FIELDS, MetricsRepository

        pb = MagicMock()
        pb.collection.return_value.get_full_list.return_value = []
        await MetricsRepository(pb).fetch_persons(2025)

        params = pb.collection.return_value.get_full_list.call_args.kwargs["query_params"]
        assert params["fields"].split(",") == list(PERSON_FIELDS)

    def test_the_fields_the_drilldown_and_age_chart_read_are_shared(self) -> None:
        from api.services.metrics_repository import PERSON_FIELDS

        assert {"birthdate", "primary_childhood_household", "parent_names"} <= set(PERSON_FIELDS)


class TestVelocityIdentityOnTheSqlRepository:
    """End to end on the real queries (#3273 scan): an enrolled camper with no persons row is in Velocity's total and
    in the gender identity split's No answer line, so the lines add up to the total."""

    @pytest.mark.asyncio
    async def test_no_persons_row_counts_under_no_answer(self, sql_db: sqlite3.Connection) -> None:
        from datetime import date

        from api.services.velocity_service import VelocityService

        TestExpandedPersonKeepsRowsWithNoPersonsRecord._add_orphans(sql_db)
        repo: Any = _make_repo(sql_db)  # the router passes either repository (_create_repository -> Any)
        service = VelocityService(repo)

        result = await service.get_velocity(
            year=2025, split_by_gender=True, gender_basis="identity", today=date(2025, 9, 1)
        )

        by = {c.gender: c for c in result.by_gender}
        assert by["No answer"].daily[-1].enrolled == 1
        assert sum(c.daily[-1].enrolled for c in result.by_gender) == result.combined.daily[-1].enrolled


# ============================================================================
# Test: the session lineage reads (session lineages PR1)
# ============================================================================


@pytest.fixture
def lineage_db(sql_db: sqlite3.Connection) -> sqlite3.Connection:
    """`sql_db` plus the `session_lineages` table and fictional scope, fold and retired sessions (ids 9100001+).

    The lineage columns allow NULL on purpose: PocketBase stores an unset number as 0 and an unset text as '', and the
    direct read may meet either (or a NULL), so the rows below blank them each way."""
    sql_db.executescript(
        """
        DROP TABLE session_lineages;
        CREATE TABLE session_lineages (
            id TEXT PRIMARY KEY,
            year INTEGER NOT NULL,
            session_cm_id INTEGER NOT NULL,
            lineage_key TEXT NOT NULL,
            role TEXT NOT NULL,
            lineage_season INTEGER,
            note TEXT,
            reviewed_name TEXT,
            updated TEXT
        );
        """
    )
    sql_db.executemany(
        "INSERT INTO session_lineages VALUES (?,?,?,?,?,?,?,?,?)",
        [
            ("lin_a", 2025, 9100001, "SUM:ALPHA", "member", None, None, None, None),
            ("lin_b", 2026, 9100002, "SUM:ALPHA", "member", 0, "", "Session B", "2026-12-20 10:00:00.123Z"),
            ("lin_fc", 2026, 9100010, "FC:2", "part", 2025, "why", "Weekend 2", "2026-12-20 10:00:00.124Z"),
        ],
    )
    sql_db.executemany(
        "INSERT INTO camp_sessions VALUES (?,?,?,?,?,?,?,?,?)",
        [
            ("ses_a25", 9100001, "Session A", "main", None, "2025-06-20", "2025-07-17", 2025, ""),
            ("ses_b26", 9100002, "Session B", "main", None, "2026-06-21", "2026-07-18", 2026, ""),
            ("ses_fc26", 9100010, "Weekend 2", "family", None, "2026-10-02", "2026-10-04", 2026, ""),
            ("ses_ag26", 9100003, "Session A Extended", "ag", 9100002, "2026-07-18", "2026-07-25", 2026, ""),
            ("ses_he26", 9100004, "Hebrew 1", "hebrew", None, "2026-09-06", "2026-09-06", 2026, ""),
            (
                "ses_ret24",
                9100005,
                "Session R",
                "main",
                None,
                "2024-06-20",
                "2024-07-17",
                2024,
                "2026-09-01 04:00:00.000Z",
            ),
            ("ses_ad25", 9100011, "Adult Reg 1", "family_adult", None, "2025-05-23", "2025-05-26", 2025, ""),
        ],
    )
    sql_db.commit()
    return sql_db


class TestFetchSessionLineageRows:
    """The table's rows, read straight from SQLite."""

    @pytest.mark.asyncio
    async def test_returns_every_row(self, lineage_db: sqlite3.Connection) -> None:
        rows = await _make_repo(lineage_db).fetch_session_lineage_rows()
        assert sorted((r.year, r.session_cm_id, r.lineage_key, r.role) for r in rows) == [
            (2025, 9100001, "SUM:ALPHA", "member"),
            (2026, 9100002, "SUM:ALPHA", "member"),
            (2026, 9100010, "FC:2", "part"),
        ]

    @pytest.mark.asyncio
    async def test_blank_season_reads_as_none_whether_stored_as_zero_empty_or_null(
        self, lineage_db: sqlite3.Connection
    ) -> None:
        from bunking.session_lineage import rows_from_records

        rows = rows_from_records(await _make_repo(lineage_db).fetch_session_lineage_rows())
        by_id = {r.session_cm_id: r for r in rows}
        assert by_id[9100001].lineage_season is None  # NULL
        assert by_id[9100002].lineage_season is None  # 0
        assert (by_id[9100010].lineage_season, by_id[9100010].note) == (2025, "why")

    @pytest.mark.asyncio
    async def test_carries_the_reviewed_name_the_audit_compares(self, lineage_db: sqlite3.Connection) -> None:
        rows = await _make_repo(lineage_db).fetch_session_lineage_rows()
        assert {r.session_cm_id: r.reviewed_name for r in rows}[9100010] == "Weekend 2"

    @pytest.mark.asyncio
    async def test_carries_each_rows_version_as_stored(self, lineage_db: sqlite3.Connection) -> None:
        rows = await _make_repo(lineage_db).fetch_session_lineage_rows()
        assert {r.session_cm_id: r.updated for r in rows}[9100002] == "2026-12-20 10:00:00.123Z"

    @pytest.mark.asyncio
    async def test_an_empty_table_is_an_empty_list(self, lineage_db: sqlite3.Connection) -> None:
        lineage_db.execute("DELETE FROM session_lineages")
        assert await _make_repo(lineage_db).fetch_session_lineage_rows() == []


class TestFetchExplorerSessions:
    """Every session whatever its type or season, for the explorer and the edit planner."""

    @pytest.mark.asyncio
    async def test_returns_every_type_with_its_parent_and_retired_ones(self, lineage_db: sqlite3.Connection) -> None:
        sessions = await _make_repo(lineage_db).fetch_explorer_sessions()
        stored = {tuple(row) for row in lineage_db.execute("SELECT year, cm_id FROM camp_sessions")}
        assert {(s.year, s.cm_id) for s in sessions} == stored
        by_cm_id = {s.cm_id: s for s in sessions}
        assert (by_cm_id[9100003].parent_id, by_cm_id[9100001].parent_id) == (9100002, None)
        assert by_cm_id[9100005].retired_at == "2026-09-01 04:00:00.000Z"
        assert set(vars(sessions[0])) == {
            "year",
            "cm_id",
            "name",
            "session_type",
            "start_date",
            "end_date",
            "parent_id",
            "retired_at",
        }


class TestFetchLineageSessions:
    """Every scope session of every season, with what the resolver reads."""

    @pytest.mark.asyncio
    async def test_returns_scope_types_across_years(self, lineage_db: sqlite3.Connection) -> None:
        from bunking.session_lineage import SCOPE_TYPES

        sessions = await _make_repo(lineage_db).fetch_lineage_sessions()
        assert {s.session_type for s in sessions} <= SCOPE_TYPES
        assert {s.year for s in sessions} == {2024, 2025, 2026}
        assert {9100001, 9100002, 9100010} <= {s.cm_id for s in sessions}

    @pytest.mark.asyncio
    async def test_excludes_fold_and_out_of_scope_types(self, lineage_db: sqlite3.Connection) -> None:
        sessions = await _make_repo(lineage_db).fetch_lineage_sessions()
        types = {s.session_type for s in sessions}
        assert not types & {"ag", "family_adult", "hebrew", "school", "other"}
        assert not {9100003, 9100004, 9100011} & {s.cm_id for s in sessions}

    @pytest.mark.asyncio
    async def test_carries_the_fields_the_resolver_reads(self, lineage_db: sqlite3.Connection) -> None:
        sessions = await _make_repo(lineage_db).fetch_lineage_sessions()
        b = next(s for s in sessions if s.cm_id == 9100002)
        assert (b.year, b.cm_id, b.name, b.session_type) == (2026, 9100002, "Session B", "main")
        assert (b.start_date, b.end_date, b.retired_at) == ("2026-06-21", "2026-07-18", "")

    @pytest.mark.asyncio
    async def test_returns_exactly_the_fields_the_pocketbase_repository_asks_for(
        self, lineage_db: sqlite3.Connection
    ) -> None:
        """A field one path reads can't be missing on the other: the router serves the SQL repository by default."""
        from api.services.metrics_repository import LINEAGE_SESSION_FIELDS

        (first, *_) = await _make_repo(lineage_db).fetch_lineage_sessions()
        assert set(vars(first)) == set(LINEAGE_SESSION_FIELDS.split(","))

    @pytest.mark.asyncio
    async def test_a_retired_session_comes_back_marked_so_the_resolver_can_drop_it(
        self, lineage_db: sqlite3.Connection
    ) -> None:
        sessions = await _make_repo(lineage_db).fetch_lineage_sessions()
        retired = next(s for s in sessions if s.cm_id == 9100005)
        assert retired.retired_at == "2026-09-01 04:00:00.000Z"

    @pytest.mark.asyncio
    async def test_the_rows_and_sessions_build_a_resolver_that_pairs_a_rename(
        self, lineage_db: sqlite3.Connection
    ) -> None:
        from bunking.session_lineage import SessionLineages, rows_from_records

        repo = _make_repo(lineage_db)
        lineages = SessionLineages(
            rows_from_records(await repo.fetch_session_lineage_rows()), await repo.fetch_lineage_sessions()
        )
        assert [s.cm_id for s in lineages.prior(2026, 9100002)] == [9100001]
