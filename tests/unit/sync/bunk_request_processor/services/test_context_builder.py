"""Tests for ContextBuilder

Tests cover:
1. Parse context (Phase 1)
2. Disambiguation context (Phase 3)
3. Historical context
4. Helper methods"""

from datetime import datetime
from typing import Any
from unittest.mock import Mock

from bunking.sync.bunk_request_processor.core.models import Person
from bunking.sync.bunk_request_processor.integration.ai_service import AIRequestContext
from bunking.sync.bunk_request_processor.services.context_builder import ContextBuilder


def _create_person(
    cm_id: int = 12345,
    first_name: str = "Sarah",
    last_name: str = "Smith",
    grade: int | None = 5,
    school: str = "Lincoln Elementary",
    preferred_name: str | None = None,
    birth_date: datetime | None = None,
    parent_names: str | None = None,
    city: str | None = None,
    state: str | None = None,
) -> Person:
    """Helper to create Person objects"""
    # Default birth date if not provided
    if birth_date is None:
        birth_date = datetime(2015, 6, 15)
    return Person(
        cm_id=cm_id,
        first_name=first_name,
        last_name=last_name,
        grade=grade,
        school=school,
        preferred_name=preferred_name,
        birth_date=birth_date,
        parent_names=parent_names,
        city=city,
        state=state,
    )


class TestContextBuilderParseOnlyContext:
    """Tests for build_parse_only_context method (Phase 1)"""

    def test_build_parse_only_context_sets_parse_only_flag(self):
        """Context should have parse_only=True for Phase 1"""
        builder = ContextBuilder()
        context = builder.build_parse_only_context(
            requester_name="John Doe",
            requester_cm_id=11111,
            requester_grade="5",
            session_cm_id=1000002,
            session_name="Session 2",
            year=2025,
            field_name="share_bunk_with",
        )

        assert context.parse_only is True
        assert context.additional_context.get("parse_only") is True

    def test_build_parse_only_context_includes_requester_info(self):
        """Context should include requester information"""
        builder = ContextBuilder()
        context = builder.build_parse_only_context(
            requester_name="John Doe",
            requester_cm_id=11111,
            requester_grade="5",
            session_cm_id=1000002,
            session_name="Session 2",
            year=2025,
            field_name="share_bunk_with",
        )

        assert context.requester_name == "John Doe"
        assert context.requester_cm_id == 11111
        assert context.additional_context.get("requester_grade") == "5"

    def test_build_parse_only_context_includes_session(self):
        """Context should include session information"""
        builder = ContextBuilder()
        context = builder.build_parse_only_context(
            requester_name="John Doe",
            requester_cm_id=11111,
            requester_grade="5",
            session_cm_id=1000002,
            session_name="Session 2",
            year=2025,
            field_name="share_bunk_with",
        )

        assert context.session_cm_id == 1000002
        assert context.additional_context.get("session_name") == "Session 2"
        assert context.year == 2025

    def test_build_parse_only_context_includes_field_name(self):
        """Context should include the field being processed"""
        builder = ContextBuilder()
        context = builder.build_parse_only_context(
            requester_name="John Doe",
            requester_cm_id=11111,
            requester_grade="5",
            session_cm_id=1000002,
            session_name="Session 2",
            year=2025,
            field_name="share_bunk_with",
        )

        assert context.additional_context.get("field_type") == "share_bunk_with"
        assert context.additional_context.get("csv_source_field") == "share_bunk_with"

    def test_build_parse_only_context_prevents_self_reference(self):
        """Context should include requester ID to prevent self-reference"""
        builder = ContextBuilder()
        context = builder.build_parse_only_context(
            requester_name="John Doe",
            requester_cm_id=11111,
            requester_grade="5",
            session_cm_id=1000002,
            session_name="Session 2",
            year=2025,
            field_name="share_bunk_with",
        )

        # V1: NEVER_USE_AS_TARGET prevents matching requester to themselves
        assert context.additional_context.get("NEVER_USE_AS_TARGET") == 11111

    def test_build_parse_only_context_with_additional_data(self):
        """Additional data should be merged into context"""
        builder = ContextBuilder()
        context = builder.build_parse_only_context(
            requester_name="John Doe",
            requester_cm_id=11111,
            requester_grade="5",
            session_cm_id=1000002,
            session_name="Session 2",
            year=2025,
            field_name="share_bunk_with",
            additional_data={"custom_flag": True, "extra_info": "test"},
        )

        assert context.additional_context.get("custom_flag") is True
        assert context.additional_context.get("extra_info") == "test"

    def test_build_parse_only_context_returns_ai_request_context(self):
        """Should return AIRequestContext instance"""
        builder = ContextBuilder()
        context = builder.build_parse_only_context(
            requester_name="John Doe",
            requester_cm_id=11111,
            requester_grade="5",
            session_cm_id=1000002,
            session_name="Session 2",
            year=2025,
            field_name="share_bunk_with",
        )

        assert isinstance(context, AIRequestContext)


class TestContextBuilderDisambiguationContext:
    """Tests for build_disambiguation_context method (Phase 3)"""

    def test_build_disambiguation_context_sets_disambiguation_mode(self):
        """Context should have disambiguation_mode=True for Phase 3"""
        builder = ContextBuilder()
        candidates = [_create_person(cm_id=111), _create_person(cm_id=222)]

        context = builder.build_disambiguation_context(
            target_name="Sarah Smith",
            candidates=candidates,
            requester_name="John Doe",
            requester_cm_id=11111,
            requester_school="Lincoln Elementary",
            session_cm_id=1000002,
            session_name="Session 2",
            year=2025,
            ambiguity_reason="Multiple matches",
            local_confidence=0.5,
        )

        assert context.additional_context.get("disambiguation_mode") is True
        assert context.additional_context.get("parse_only") is False

    def test_build_disambiguation_context_limits_candidates(self):
        """Context should limit to top 10 candidates"""
        builder = ContextBuilder()
        # Create 12 candidates to verify truncation at 10
        candidates = [_create_person(cm_id=100 + i) for i in range(12)]

        context = builder.build_disambiguation_context(
            target_name="Sarah Smith",
            candidates=candidates,
            requester_name="John Doe",
            requester_cm_id=11111,
            requester_school="Lincoln Elementary",
            session_cm_id=1000002,
            session_name="Session 2",
            year=2025,
            ambiguity_reason="Multiple matches",
            local_confidence=0.5,
        )

        candidates_data = context.additional_context.get("candidates")
        assert candidates_data is not None
        assert len(candidates_data) == 10

    def test_build_disambiguation_context_includes_candidate_details(self):
        """Candidate data should include relevant details"""
        builder = ContextBuilder()
        candidate = _create_person(
            cm_id=111,
            first_name="Sarah",
            last_name="Smith",
            grade=5,
            school="Lincoln Elementary",
        )

        context = builder.build_disambiguation_context(
            target_name="Sarah Smith",
            candidates=[candidate],
            requester_name="John Doe",
            requester_cm_id=11111,
            requester_school="Lincoln Elementary",
            session_cm_id=1000002,
            session_name="Session 2",
            year=2025,
            ambiguity_reason="Multiple matches",
            local_confidence=0.5,
        )

        candidates_data = context.additional_context.get("candidates")
        assert candidates_data is not None
        assert len(candidates_data) == 1
        assert candidates_data[0]["person_id"] == 111
        assert candidates_data[0]["name"] == "Sarah Smith"
        assert candidates_data[0]["grade"] == 5
        assert candidates_data[0]["school"] == "Lincoln Elementary"

    def test_build_disambiguation_context_includes_ambiguity_reason(self):
        """Context should include reason for ambiguity"""
        builder = ContextBuilder()
        candidates = [_create_person()]

        context = builder.build_disambiguation_context(
            target_name="Sarah Smith",
            candidates=candidates,
            requester_name="John Doe",
            requester_cm_id=11111,
            requester_school="Lincoln Elementary",
            session_cm_id=1000002,
            session_name="Session 2",
            year=2025,
            ambiguity_reason="Same name, different schools",
            local_confidence=0.5,
        )

        assert context.additional_context.get("ambiguity_reason") == "Same name, different schools"
        assert context.additional_context.get("local_confidence") == 0.5

    def test_build_disambiguation_context_includes_social_hints(self):
        """Context includes social signals if present in candidate metadata"""
        builder = ContextBuilder()
        candidate = _create_person(cm_id=111)
        # Add social metadata
        candidate.metadata = {
            "social_distance": 2,
            "mutual_connections": 3,
            "found_by": "exact_match",
        }

        context = builder.build_disambiguation_context(
            target_name="Sarah Smith",
            candidates=[candidate],
            requester_name="John Doe",
            requester_cm_id=11111,
            requester_school=None,
            session_cm_id=1000002,
            session_name="Session 2",
            year=2025,
            ambiguity_reason="Multiple matches",
            local_confidence=0.5,
        )

        candidates_data = context.additional_context.get("candidates")
        assert candidates_data is not None
        assert candidates_data[0].get("social_distance") == 2
        assert candidates_data[0].get("mutual_connections") == 3
        assert candidates_data[0].get("found_by") == "exact_match"

    def test_build_disambiguation_context_excludes_session_info_from_candidates(self):
        """in_same_session must NOT be sent to LLM to avoid biasing toward same-session candidates"""
        builder = ContextBuilder()
        candidate = _create_person(cm_id=111)
        # Metadata includes in_same_session but it should be stripped from output
        candidate.metadata = {
            "social_distance": 2,
            "mutual_connections": 3,
            "found_by": "exact_match",
            "in_same_session": True,
        }

        context = builder.build_disambiguation_context(
            target_name="Sarah Smith",
            candidates=[candidate],
            requester_name="John Doe",
            requester_cm_id=11111,
            requester_school=None,
            session_cm_id=1000002,
            session_name="Session 2",
            year=2025,
            ambiguity_reason="Multiple matches",
            local_confidence=0.5,
        )

        candidates_data = context.additional_context.get("candidates")
        assert candidates_data is not None
        # in_same_session should NOT appear in candidate data sent to AI
        assert "in_same_session" not in candidates_data[0]
        # Other metadata should still be present
        assert candidates_data[0].get("social_distance") == 2
        assert candidates_data[0].get("mutual_connections") == 3
        assert candidates_data[0].get("found_by") == "exact_match"

    def test_build_disambiguation_context_handles_needs_historical(self):
        """Context includes historical flag when needed"""
        builder = ContextBuilder()
        candidates = [_create_person()]

        context = builder.build_disambiguation_context(
            target_name="Sarah Smith",
            candidates=candidates,
            requester_name="John Doe",
            requester_cm_id=11111,
            requester_school=None,
            session_cm_id=1000002,
            session_name="Session 2",
            year=2025,
            ambiguity_reason="Historical reference",
            local_confidence=0.5,
            needs_historical=True,
        )

        assert context.additional_context.get("needs_historical_context") is True


class TestContextBuilderHistoricalContext:
    """Tests for build_historical_context method"""

    def test_build_historical_context_includes_previous_year(self):
        """Historical context includes previous year"""
        builder = ContextBuilder()
        previous_attendees: list[dict[str, Any]] = []

        context = builder.build_historical_context(
            requester_cm_id=11111,
            target_name="Sarah Smith",
            session_name="Session 2",
            previous_year=2024,
            previous_attendees=previous_attendees,
        )

        assert context["previous_year"] == 2024
        assert context["session_name"] == "Session 2"

    def test_build_historical_context_filters_attendees(self):
        """Historical context filters to relevant attendees only"""
        builder = ContextBuilder()
        attendees = [
            {"person_id": 100, "first_name": "Sarah", "last_name": "Smith"},
            {"person_id": 101, "first_name": "Jane", "last_name": "Doe"},
            {"person_id": 102, "first_name": "John", "last_name": "Adams"},
        ]

        context = builder.build_historical_context(
            requester_cm_id=11111,
            target_name="Sarah Smith",
            session_name="Session 2",
            previous_year=2024,
            previous_attendees=attendees,
        )

        # Should only include Sarah (name match)
        relevant = context["previous_year_attendees"]
        assert len(relevant) == 1
        assert relevant[0]["first_name"] == "Sarah"

    def test_build_historical_context_excludes_requester(self):
        """Historical context excludes the requester themselves"""
        builder = ContextBuilder()
        attendees = [
            {"person_id": 11111, "first_name": "Self", "last_name": "Reference"},
            {"person_id": 100, "first_name": "Sarah", "last_name": "Smith"},
        ]

        context = builder.build_historical_context(
            requester_cm_id=11111,
            target_name="Sarah Smith",
            session_name="Session 2",
            previous_year=2024,
            previous_attendees=attendees,
        )

        # Should exclude self (person_id 11111)
        relevant = context["previous_year_attendees"]
        for attendee in relevant:
            assert attendee["person_id"] != 11111

    def test_build_historical_context_handles_empty_target_name(self):
        """Group references have empty target_name; should return bunkmates only."""
        builder = ContextBuilder()
        attendees = [
            {"person_id": 100, "first_name": "Sarah", "last_name": "Smith", "was_bunkmate": True},
            {"person_id": 101, "first_name": "Jane", "last_name": "Doe", "was_bunkmate": False},
            {"person_id": 102, "first_name": "Alice", "last_name": "Brown", "was_bunkmate": True},
        ]

        context = builder.build_historical_context(
            requester_cm_id=11111,
            target_name="",
            session_name="Session 2",
            previous_year=2024,
            previous_attendees=attendees,
        )

        # Should only include bunkmates when target_name is empty
        relevant = context["previous_year_attendees"]
        assert len(relevant) == 2
        for attendee in relevant:
            assert attendee["was_bunkmate"] is True

    def test_build_historical_context_limits_results(self):
        """Historical context limits to 20 attendees"""
        builder = ContextBuilder()
        # Create 25 attendees with matching names
        attendees = [{"person_id": 100 + i, "first_name": "Sarah", "last_name": f"Smith{i}"} for i in range(25)]

        context = builder.build_historical_context(
            requester_cm_id=11111,
            target_name="Sarah Smith",
            session_name="Session 2",
            previous_year=2024,
            previous_attendees=attendees,
        )

        relevant = context["previous_year_attendees"]
        assert len(relevant) <= 20


class TestContextBuilderHelperMethods:
    """Tests for helper methods"""

    def test_format_candidates_includes_person_id(self):
        """Candidate formatting includes person_id"""
        builder = ContextBuilder()
        candidate = _create_person(cm_id=12345)

        formatted = builder._format_candidates([candidate])

        assert len(formatted) == 1
        assert formatted[0]["person_id"] == 12345

    def test_format_candidates_combines_name(self):
        """Candidate formatting combines first and last name"""
        builder = ContextBuilder()
        candidate = _create_person(first_name="Sarah", last_name="Smith")

        formatted = builder._format_candidates([candidate])

        assert formatted[0]["name"] == "Sarah Smith"

    def test_format_candidates_includes_school(self):
        """Candidate formatting includes school"""
        builder = ContextBuilder()
        candidate = _create_person(school="Lincoln Elementary")

        formatted = builder._format_candidates([candidate])

        assert formatted[0]["school"] == "Lincoln Elementary"

    def test_format_candidates_includes_state(self):
        """Candidate formatting includes state alongside the (state-stripped) city.

        Regression guard for kindred#2793: person_city_only strips the state
        suffix out of Person.city, so the candidate dict must carry state
        separately or the AI disambiguation prompt loses it entirely for
        same-named cities in different states.
        """
        builder = ContextBuilder()
        candidate = _create_person(city="Oakland", state="CA")

        formatted = builder._format_candidates([candidate])

        assert formatted[0]["city"] == "Oakland"
        assert formatted[0]["state"] == "CA"

    def test_format_candidates_includes_parent_names(self):
        """Candidate formatting includes parent names when available"""
        import json

        builder = ContextBuilder()
        parent_data = [
            {"first": "David", "last": "Katz", "relationship": "Father", "is_primary": True},
            {"first": "Sarah", "last": "Cohen", "relationship": "Mother", "is_primary": False},
        ]
        candidate = _create_person(
            first_name="Emma",
            last_name="Katz",
            parent_names=json.dumps(parent_data),
        )

        formatted = builder._format_candidates([candidate])

        assert formatted[0]["name"] == "Emma Katz"
        assert "parents" in formatted[0]
        # Should be formatted as "Father: David Katz, Mother: Sarah Cohen"
        assert "David Katz" in formatted[0]["parents"]
        assert "Sarah Cohen" in formatted[0]["parents"]
        assert "Father" in formatted[0]["parents"]
        assert "Mother" in formatted[0]["parents"]

    def test_format_candidates_omits_parents_when_not_available(self):
        """Candidate formatting omits parents field when no parent data exists"""
        builder = ContextBuilder()
        candidate = _create_person(
            first_name="Emma",
            last_name="Smith",
            parent_names=None,  # No parent data
        )

        formatted = builder._format_candidates([candidate])

        assert formatted[0]["name"] == "Emma Smith"
        # Should NOT have parents key when no parent data
        assert "parents" not in formatted[0]

    def test_format_candidates_handles_empty_parent_names(self):
        """Candidate formatting handles empty parent_names string"""
        builder = ContextBuilder()
        candidate = _create_person(
            first_name="Emma",
            last_name="Smith",
            parent_names="[]",  # Empty JSON array
        )

        formatted = builder._format_candidates([candidate])

        # Should NOT have parents key when parent list is empty
        assert "parents" not in formatted[0]

    def test_calculate_age_from_birthdate(self):
        """Age calculation from birth date"""
        builder = ContextBuilder()

        # Test with a known birth date
        age = builder._calculate_age("2015-06-15")

        # Should be around 9-10 depending on current date
        assert age is not None
        assert 8 <= age <= 12

    def test_calculate_age_handles_invalid_date(self):
        """Age calculation handles invalid date gracefully"""
        builder = ContextBuilder()

        age = builder._calculate_age("invalid-date")

        assert age is None

    def test_calculate_age_handles_none(self):
        """Age calculation handles None input"""
        builder = ContextBuilder()

        age = builder._calculate_age(None)  # type: ignore[arg-type]

        assert age is None


# =============================================================================
# =============================================================================


class TestDisambiguationContextNeverUseAsTarget:
    """"""

    def test_disambiguation_context_includes_never_use_as_target(self):
        """
            "NEVER_USE_AS_TARGET": requester_cm_id,  # Critical: prevent self-references

        This prevents the AI from suggesting the requester as their own bunk target.
        """
        builder = ContextBuilder()
        candidates = [_create_person(cm_id=111)]

        context = builder.build_disambiguation_context(
            target_name="Sarah Smith",
            candidates=candidates,
            requester_name="John Doe",
            requester_cm_id=11111,
            requester_school="Lincoln Elementary",
            session_cm_id=1000002,
            session_name="Session 2",
            year=2025,
            ambiguity_reason="Multiple matches",
            local_confidence=0.5,
        )

        # Must include NEVER_USE_AS_TARGET with requester's CM ID
        assert context.additional_context.get("NEVER_USE_AS_TARGET") == 11111

    def test_never_use_as_target_matches_requester_cm_id(self):
        """NEVER_USE_AS_TARGET value must exactly match requester_cm_id"""
        builder = ContextBuilder()
        candidates = [_create_person()]

        # Test with different requester IDs
        for requester_id in [12345, 99999, 1]:
            context = builder.build_disambiguation_context(
                target_name="Test Name",
                candidates=candidates,
                requester_name="Requester",
                requester_cm_id=requester_id,
                requester_school=None,
                session_cm_id=1000002,
                session_name="Session 2",
                year=2025,
                ambiguity_reason="test",
                local_confidence=0.5,
            )
            assert context.additional_context.get("NEVER_USE_AS_TARGET") == requester_id


# =============================================================================
# =============================================================================


class TestDisambiguationContextNicknameMappings:
    """The `name_matching.common_nicknames` PB lookup was a phantom dict-key
    path — it was never seeded, so both callers always got `{}` and fell
    through to the hardcoded NICKNAME_GROUPS table. Both lookups removed in
    the AI Config (Unified) Phase 2 cleanup. The disambiguation context no
    longer emits a `nickname_mappings` key."""

    def test_disambiguation_context_omits_nickname_mappings(self):
        builder = ContextBuilder()
        candidates = [_create_person()]

        context = builder.build_disambiguation_context(
            target_name="Mike Smith",
            candidates=candidates,
            requester_name="John Doe",
            requester_cm_id=11111,
            requester_school=None,
            session_cm_id=1000002,
            session_name="Session 2",
            year=2025,
            ambiguity_reason="Multiple matches",
            local_confidence=0.5,
        )

        # The phantom `nickname_mappings` key is no longer emitted.
        assert "nickname_mappings" not in context.additional_context


# =============================================================================
# =============================================================================


class TestContextBuilderDependencyInjection:
    """Tests for ContextBuilder dependency injection"""

    def test_context_builder_accepts_optional_dependencies(self):
        """ContextBuilder should accept optional repository dependencies.

        `config_service` was dropped in the AI Config (Unified) Phase 2
        cleanup — the ContextBuilder no longer needs a PB lookup hook.
        """
        mock_person_repo = Mock()
        mock_attendee_repo = Mock()

        builder = ContextBuilder(
            person_repository=mock_person_repo,
            attendee_repository=mock_attendee_repo,
        )

        assert builder.person_repository is mock_person_repo
        assert builder.attendee_repository is mock_attendee_repo

    def test_context_builder_works_without_dependencies(self):
        """ContextBuilder should work without dependencies (backward compatible)"""
        builder = ContextBuilder()

        # Should not raise - uses fallback behavior
        context = builder.build_parse_only_context(
            requester_name="John Doe",
            requester_cm_id=11111,
            requester_grade="5",
            session_cm_id=1000002,
            session_name="Session 2",
            year=2025,
            field_name="share_bunk_with",
        )

        assert context is not None


class TestNeedsHistoricalContextFetchesPriorBunkmates:
    """Tests for needs_historical_context actually fetching prior year bunkmate data.

    This addresses the gap documented in MONOLITH_PARITY_TRACKER.md:
    "**Remaining GAP**: `needs_historical_context` flag exists but no actual
    previous year data fetched"

    When needs_historical=True, build_disambiguation_context should:
    1. Call find_prior_year_bunkmates() on the attendee_repository
    2. Include the prior bunkmate data as previous_year_attendees in context
    """

    def test_needs_historical_true_calls_find_prior_year_bunkmates(self):
        """When needs_historical=True, should call find_prior_year_bunkmates().

        prior_data = self.find_prior_year_bunkmates(requester_cm_id, session_name)
        """
        mock_attendee_repo = Mock()
        mock_attendee_repo.find_prior_year_bunkmates.return_value = {
            "cm_ids": [100, 101, 102],
            "prior_bunk_by_cm_id": {100: "B-7", 101: "B-7", 102: "B-4"},
            "prior_bunks": ["B-7", "B-4"],
            "prior_year": 2024,
            "total_in_bunk": 5,
            "returning_count": 3,
        }

        builder = ContextBuilder(attendee_repository=mock_attendee_repo)
        candidates = [_create_person(cm_id=111)]

        builder.build_disambiguation_context(
            target_name="Sarah Smith",
            candidates=candidates,
            requester_name="John Doe",
            requester_cm_id=11111,
            requester_school=None,
            session_cm_id=1000002,
            session_name="Session 2",
            year=2025,
            ambiguity_reason="Historical reference - from last year",
            local_confidence=0.5,
            needs_historical=True,  # <-- This should trigger the call
        )

        # Must call find_prior_year_bunkmates
        # No session is passed: the current session deliberately does not narrow
        # the prior-year pool, and the parameter that implied it did is gone (#2456).
        mock_attendee_repo.find_prior_year_bunkmates.assert_called_once_with(
            11111,  # requester_cm_id
            2025,  # year
        )

    def test_needs_historical_true_includes_prior_bunkmates_in_context(self):
        """When needs_historical=True, context should include prior bunkmate data.

        The context should have:
        - previous_year: int (year - 1)
        - previous_year_bunkmates: dict with cm_ids, prior_bunk_by_cm_id, etc.
        """
        mock_attendee_repo = Mock()
        mock_attendee_repo.find_prior_year_bunkmates.return_value = {
            "cm_ids": [100, 101, 102],
            "prior_bunk_by_cm_id": {100: "B-7", 101: "B-7", 102: "B-4"},
            "prior_bunks": ["B-7", "B-4"],
            "prior_year": 2024,
            "total_in_bunk": 5,
            "returning_count": 3,
        }

        builder = ContextBuilder(attendee_repository=mock_attendee_repo)
        candidates = [_create_person(cm_id=111)]

        context = builder.build_disambiguation_context(
            target_name="Sarah Smith",
            candidates=candidates,
            requester_name="John Doe",
            requester_cm_id=11111,
            requester_school=None,
            session_cm_id=1000002,
            session_name="Session 2",
            year=2025,
            ambiguity_reason="Historical reference",
            local_confidence=0.5,
            needs_historical=True,
        )

        # Context must include prior bunkmate data
        assert context.additional_context.get("previous_year") == 2024
        prior_data = context.additional_context.get("previous_year_bunkmates")
        assert prior_data is not None
        assert prior_data["cm_ids"] == [100, 101, 102]
        assert prior_data["prior_bunk_by_cm_id"][100] == "B-7"
        assert prior_data["returning_count"] == 3

    def test_needs_historical_false_does_not_call_find_prior_year_bunkmates(self):
        """When needs_historical=False (default), should NOT call find_prior_year_bunkmates."""
        mock_attendee_repo = Mock()

        builder = ContextBuilder(attendee_repository=mock_attendee_repo)
        candidates = [_create_person(cm_id=111)]

        builder.build_disambiguation_context(
            target_name="Sarah Smith",
            candidates=candidates,
            requester_name="John Doe",
            requester_cm_id=11111,
            requester_school=None,
            session_cm_id=1000002,
            session_name="Session 2",
            year=2025,
            ambiguity_reason="Multiple matches",
            local_confidence=0.5,
            needs_historical=False,  # Default - should NOT trigger call
        )

        # Should NOT call find_prior_year_bunkmates
        mock_attendee_repo.find_prior_year_bunkmates.assert_not_called()

    def test_needs_historical_without_attendee_repo_gracefully_skips(self):
        """When needs_historical=True but no attendee_repository, should not crash."""
        builder = ContextBuilder()  # No repositories
        candidates = [_create_person(cm_id=111)]

        # Should not raise
        context = builder.build_disambiguation_context(
            target_name="Sarah Smith",
            candidates=candidates,
            requester_name="John Doe",
            requester_cm_id=11111,
            requester_school=None,
            session_cm_id=1000002,
            session_name="Session 2",
            year=2025,
            ambiguity_reason="Historical reference",
            local_confidence=0.5,
            needs_historical=True,
        )

        # Should still set the flag (for AI to know we wanted historical data)
        assert context.additional_context.get("needs_historical_context") is True
        # But no bunkmate data since no repository
        assert context.additional_context.get("previous_year_bunkmates") is None

    def test_needs_historical_with_empty_bunkmate_result(self):
        """When find_prior_year_bunkmates returns empty dict, context should handle gracefully."""
        mock_attendee_repo = Mock()
        mock_attendee_repo.find_prior_year_bunkmates.return_value = {}  # Empty - no prior data

        builder = ContextBuilder(attendee_repository=mock_attendee_repo)
        candidates = [_create_person(cm_id=111)]

        context = builder.build_disambiguation_context(
            target_name="Sarah Smith",
            candidates=candidates,
            requester_name="John Doe",
            requester_cm_id=11111,
            requester_school=None,
            session_cm_id=1000002,
            session_name="Session 2",
            year=2025,
            ambiguity_reason="Historical reference",
            local_confidence=0.5,
            needs_historical=True,
        )

        # Flag should still be set
        assert context.additional_context.get("needs_historical_context") is True
        # previous_year should still be set (year - 1)
        assert context.additional_context.get("previous_year") == 2024
        # But bunkmate data may be empty or None
        prior_data = context.additional_context.get("previous_year_bunkmates")
        assert prior_data == {} or prior_data is None
