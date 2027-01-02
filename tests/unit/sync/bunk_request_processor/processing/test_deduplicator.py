"""Test-Driven Development for Deduplicator

Tests the deduplication of bunk requests based on source priority."""

import copy
import sys
from pathlib import Path

import pytest

# Add the parent directory to the path
test_dir = Path(__file__).resolve().parent
project_root = test_dir.parent.parent.parent.parent
sys.path.insert(0, str(project_root))

from bunking.satisfaction.request_registry import is_hard_separation
from bunking.sync.bunk_request_processor.core.models import (
    BunkRequest,
    RequestStatus,
    RequestType,
)
from bunking.sync.bunk_request_processor.processing.deduplicator import (
    Deduplicator,
)
from bunking.sync.bunk_request_processor.shared.constants import SourceField


@pytest.fixture
def base_request():
    """Create a base request for modification in tests"""
    return BunkRequest(
        requester_cm_id=12345,
        requested_cm_id=67890,
        request_type=RequestType.BUNK_WITH,
        session_cm_id=1000002,
        is_first_requested=False,
        confidence_score=0.95,
        source_field="bunk_request_form",
        csv_position=0,
        year=2025,
        status=RequestStatus.RESOLVED,
        metadata={},
    )


class TestDeduplicator:
    """Test the Deduplicator"""

    @pytest.fixture
    def deduplicator(self):
        """Create a Deduplicator"""
        return Deduplicator()

    def test_no_duplicates_single_request(self, deduplicator, base_request):
        """Test that single request has no duplicates"""
        requests = [base_request]
        result = deduplicator.deduplicate_batch(requests)

        assert len(result.kept_requests) == 1
        assert result.kept_requests[0] == base_request
        assert len(result.duplicate_groups) == 0
        assert result.statistics["total_requests"] == 1
        assert result.statistics["unique_requests"] == 1
        assert result.statistics["duplicates_removed"] == 0

    def test_an_old_note_with_the_full_name_does_not_settle_a_first_name_alone(self, deduplicator, base_request):
        """The note was declined for its age: what the other note says now still waits."""
        waits = {"status": RequestStatus.PENDING, "disposition_reason": "first_name_grades_apart"}
        other = copy.replace(
            base_request,
            source_field="internal_notes",
            **waits,
            metadata={"first_name_not_enough": "first_name_grades_apart"},
        )
        note = copy.replace(
            base_request,
            source_field="bunking_notes",
            status=RequestStatus.DECLINED,
            disposition_reason="stale_dated_note",
            metadata={},
        )

        (kept,) = deduplicator.deduplicate_batch([note, other]).kept_requests

        assert (kept.status, kept.disposition_reason) == (RequestStatus.PENDING, "first_name_grades_apart")

    @pytest.mark.parametrize("note", [SourceField.BUNKING_NOTES, SourceField.INTERNAL_NOTES])
    def test_the_familys_and_staffs_request_about_one_friend_both_stay(self, deduplicator, base_request, note):
        """One speaker, one request (owner, 2027-01-01): each keeps its own, with its own confidence and words."""
        form = copy.replace(base_request, source_field=SourceField.BUNK_REQUEST_FORM, metadata={})
        staffs = copy.replace(form, source_field=note, confidence_score=0.80, metadata={})

        result = deduplicator.deduplicate_batch([form, staffs])

        assert {r.source_field: r.confidence_score for r in result.kept_requests} == {
            form.source_field: 0.95,
            note: 0.80,
        }
        assert result.duplicate_groups == []
        assert all("merged_sources" not in r.metadata for r in result.kept_requests)

    def test_same_source_dedup_by_confidence(self, deduplicator):
        """Test that same-source duplicates are deduplicated by confidence.

        When multiple requests come from the same source (e.g., mentioned twice
        in bunking_notes), they should deduplicate with highest confidence winning.
        """
        # Same source, different confidence
        high_conf = BunkRequest(
            requester_cm_id=100,
            requested_cm_id=200,
            request_type=RequestType.BUNK_WITH,
            session_cm_id=1000002,
            is_first_requested=False,
            confidence_score=0.95,
            source_field="bunk_request_form",
            csv_position=0,
            year=2025,
            status=RequestStatus.RESOLVED,
            metadata={"version": "high"},
        )
        low_conf = BunkRequest(
            requester_cm_id=100,
            requested_cm_id=200,
            request_type=RequestType.BUNK_WITH,
            session_cm_id=1000002,
            is_first_requested=False,
            confidence_score=0.75,
            source_field="bunk_request_form",
            csv_position=1,
            year=2025,
            status=RequestStatus.RESOLVED,
            metadata={"version": "low"},
        )

        result = deduplicator.deduplicate_batch([low_conf, high_conf])

        assert len(result.kept_requests) == 1
        assert result.kept_requests[0].confidence_score == 0.95
        assert result.kept_requests[0].metadata["version"] == "high"
        assert result.statistics["duplicates_removed"] == 1

    def test_different_request_types_not_duplicates(self, deduplicator):
        """Test that different request types are not considered duplicates"""
        bunk_with = BunkRequest(
            requester_cm_id=100,
            requested_cm_id=200,
            request_type=RequestType.BUNK_WITH,
            session_cm_id=1000002,
            is_first_requested=False,
            confidence_score=0.90,
            source_field="bunk_request_form",
            csv_position=0,
            year=2025,
            status=RequestStatus.RESOLVED,
            metadata={},
        )

        not_bunk_with = BunkRequest(
            requester_cm_id=100,
            requested_cm_id=200,
            request_type=RequestType.NOT_BUNK_WITH,
            session_cm_id=1000002,
            is_first_requested=True,
            confidence_score=0.95,
            source_field="staff_not_bunk_with",
            csv_position=0,
            year=2025,
            status=RequestStatus.RESOLVED,
            metadata={},
        )

        requests = [bunk_with, not_bunk_with]
        result = deduplicator.deduplicate_batch(requests)

        assert len(result.kept_requests) == 2
        assert len(result.duplicate_groups) == 0

    def test_merge_metadata(self, deduplicator, base_request):
        """Test that metadata is merged from same-source duplicates"""
        base_request.metadata = {"field1": "value1", "shared": "base"}

        # Same source as base_request (FAMILY) - these WILL deduplicate
        duplicate = BunkRequest(
            requester_cm_id=12345,
            requested_cm_id=67890,
            request_type=RequestType.BUNK_WITH,
            session_cm_id=1000002,
            is_first_requested=False,
            confidence_score=0.85,
            source_field="bunk_request_form",
            csv_position=1,
            year=2025,
            status=RequestStatus.RESOLVED,
            metadata={"field2": "value2", "shared": "duplicate"},
        )

        requests = [base_request, duplicate]
        result = deduplicator.deduplicate_batch(requests)

        assert len(result.kept_requests) == 1
        kept = result.kept_requests[0]
        # Should have merged metadata
        assert kept.metadata["field1"] == "value1"
        assert kept.metadata["field2"] == "value2"
        assert kept.metadata["shared"] == "base"  # Primary wins
        assert kept.metadata["duplicate_sources"] == ["family"]

    def test_merge_metadata_with_empty_source_field(self, deduplicator, base_request):
        """Empty/unknown source_field on a duplicate must not crash the merge.

        Regression: source_from_field() raises ValueError on unknown values.
        Legacy DB rows can have source_field="" — without a guard, one bad row
        aborts the entire dedup pass.
        """
        duplicate = BunkRequest(
            requester_cm_id=12345,
            requested_cm_id=67890,
            request_type=RequestType.BUNK_WITH,
            session_cm_id=1000002,
            is_first_requested=False,
            confidence_score=0.99,  # Higher than base, exercises confidence_boosted_from path too
            source_field="",  # Empty string — would raise ValueError without the guard
            csv_position=1,
            year=2025,
            status=RequestStatus.RESOLVED,
            metadata={},
        )

        result = deduplicator.deduplicate_batch([base_request, duplicate])

        assert len(result.kept_requests) == 1
        kept = result.kept_requests[0]
        # Falls back to req.source.value rather than raising.
        assert kept.metadata["duplicate_sources"] == ["family"]
        assert kept.metadata["confidence_boosted_from"] == "family"

    def test_multiple_duplicate_groups(self, deduplicator):
        """Test handling multiple separate duplicate groups (same source)"""
        # Group 1 - same requester/target, same source (FAMILY)
        req1a = BunkRequest(
            requester_cm_id=100,
            requested_cm_id=200,
            request_type=RequestType.BUNK_WITH,
            session_cm_id=1000002,
            is_first_requested=False,
            confidence_score=0.90,
            source_field="bunk_request_form",
            csv_position=0,
            year=2025,
            status=RequestStatus.RESOLVED,
            metadata={},
        )
        req1b = BunkRequest(
            requester_cm_id=100,
            requested_cm_id=200,
            request_type=RequestType.BUNK_WITH,
            session_cm_id=1000002,
            is_first_requested=False,
            confidence_score=0.80,
            source_field="bunk_request_form",
            csv_position=1,
            year=2025,
            status=RequestStatus.RESOLVED,
            metadata={},
        )

        # Group 2 - different requester/target, same source (STAFF)
        req2a = BunkRequest(
            requester_cm_id=300,
            requested_cm_id=400,
            request_type=RequestType.NOT_BUNK_WITH,
            session_cm_id=1000002,
            is_first_requested=True,
            confidence_score=0.95,
            source_field="staff_not_bunk_with",
            csv_position=0,
            year=2025,
            status=RequestStatus.RESOLVED,
            metadata={},
        )
        req2b = BunkRequest(
            requester_cm_id=300,
            requested_cm_id=400,
            request_type=RequestType.NOT_BUNK_WITH,
            session_cm_id=1000002,
            is_first_requested=False,
            confidence_score=0.85,
            source_field="staff_not_bunk_with",
            csv_position=1,
            year=2025,
            status=RequestStatus.RESOLVED,
            metadata={},
        )

        requests = [req1a, req1b, req2a, req2b]
        result = deduplicator.deduplicate_batch(requests)

        assert len(result.kept_requests) == 2
        assert len(result.duplicate_groups) == 2
        assert result.statistics["duplicates_removed"] == 2

    def test_preserve_highest_confidence(self, deduplicator):
        """Test that highest confidence is preserved when merging same-source duplicates"""
        # Both from same source - will deduplicate
        high_conf = BunkRequest(
            requester_cm_id=100,
            requested_cm_id=200,
            request_type=RequestType.BUNK_WITH,
            session_cm_id=1000002,
            is_first_requested=False,
            confidence_score=0.99,  # Higher confidence
            source_field="bunk_request_form",
            csv_position=1,
            year=2025,
            status=RequestStatus.RESOLVED,
            metadata={},
        )

        low_conf = BunkRequest(
            requester_cm_id=100,
            requested_cm_id=200,
            request_type=RequestType.BUNK_WITH,
            session_cm_id=1000002,
            is_first_requested=False,
            confidence_score=0.70,  # Lower confidence
            source_field="bunk_request_form",
            csv_position=0,
            year=2025,
            status=RequestStatus.RESOLVED,
            metadata={},
        )

        # high_conf has higher confidence, so it should be primary
        requests = [low_conf, high_conf]
        result = deduplicator.deduplicate_batch(requests)

        assert len(result.kept_requests) == 1
        kept = result.kept_requests[0]
        assert kept.confidence_score == 0.99  # Highest confidence wins
        assert result.statistics["duplicates_removed"] == 1

    def test_socialize_with_bunk_with_deduped_across_fields(self, deduplicator):
        """Test that non-AGE_PREFERENCE socialize_with requests cross-field dedupe normally.

        socialize_with only produces AGE_PREFERENCE requests in production
        (caught by the first branch). If a BUNK_WITH somehow came from
        socialize_with, it should be joined with the form's like any other answer of the family.
        """
        # Request from socialize_with field
        socialize_request = BunkRequest(
            requester_cm_id=12345,
            requested_cm_id=67890,
            request_type=RequestType.BUNK_WITH,
            session_cm_id=1000002,
            is_first_requested=False,
            confidence_score=0.95,
            source_field=SourceField.SOCIALIZE_WITH,
            csv_position=0,
            year=2025,
            status=RequestStatus.RESOLVED,
            metadata={},
        )

        # Same requester→target from the form
        form_request = BunkRequest(
            requester_cm_id=12345,
            requested_cm_id=67890,
            request_type=RequestType.BUNK_WITH,
            session_cm_id=1000002,
            is_first_requested=False,
            confidence_score=0.80,
            source_field="bunk_request_form",
            csv_position=0,
            year=2025,
            status=RequestStatus.RESOLVED,
            metadata={},
        )

        result = deduplicator.deduplicate_batch([socialize_request, form_request])

        # Cross-field dedup merges them — same requester→target pair
        assert len(result.kept_requests) == 1
        assert len(result.duplicate_groups) == 1
        assert result.statistics["duplicates_removed"] == 1

    def test_bunk_with_deduplicated_across_source_fields(self, deduplicator):
        """Staff's two notes about the same friend are one request. They rank the same, so the surer one leads."""
        # Request from internal_notes
        internal_request = BunkRequest(
            requester_cm_id=12345,
            requested_cm_id=67890,
            request_type=RequestType.BUNK_WITH,
            session_cm_id=1000002,
            is_first_requested=False,
            confidence_score=0.95,
            source_field="internal_notes",
            csv_position=0,
            year=2025,
            status=RequestStatus.RESOLVED,
            metadata={"origin": "internal"},
        )

        # Same requester→target from bunking_notes
        notes_request = BunkRequest(
            requester_cm_id=12345,
            requested_cm_id=67890,
            request_type=RequestType.BUNK_WITH,
            session_cm_id=1000002,
            is_first_requested=False,
            confidence_score=0.80,
            source_field="bunking_notes",  # Free text notes field
            csv_position=0,
            year=2025,
            status=RequestStatus.RESOLVED,
            metadata={"origin": "notes"},
        )

        result = deduplicator.deduplicate_batch([internal_request, notes_request])

        # Only ONE kept
        assert len(result.kept_requests) == 1
        assert result.kept_requests[0].source_field == "internal_notes"
        assert result.kept_requests[0].confidence_score == 0.95  # Max confidence from both
        assert result.kept_requests[0].metadata["origin"] == "internal"
        assert result.statistics["duplicates_removed"] == 1


class TestSimplifiedSourcePriority:
    """Test simplified source priority (STAFF > FAMILY only, no NOTES category)."""

    @pytest.fixture
    def deduplicator(self):
        """Create a Deduplicator without repository (batch-only dedup)"""
        return Deduplicator()

    def test_parent_nbw_does_not_absorb_staff_nbw(self):
        """NBW hard-separation partition: parent bunk_request_form NBW and
        staff_not_bunk_with NBW for the same pair stay SEPARATE (not merged).

        Before the 2026-05-27 fix this test asserted 1 kept row (the bug:
        staff HARD_MNT was silently downgraded to parent HARD_MSO). The fix
        partitions dedup by hardness so both rows survive independently.

        Cross-source merge still applies to other request types (bunk_with, etc.).
        """
        family_request = BunkRequest(
            requester_cm_id=12345,
            requested_cm_id=67890,
            request_type=RequestType.NOT_BUNK_WITH,
            session_cm_id=1000002,
            is_first_requested=True,
            confidence_score=0.95,  # Higher confidence
            source_field="bunk_request_form",  # Parent embedded negative in bunk_with
            csv_position=0,
            year=2025,
            status=RequestStatus.RESOLVED,
            metadata={"original_text": "Please don't put with Ashley"},
        )

        staff_request = BunkRequest(
            requester_cm_id=12345,
            requested_cm_id=67890,
            request_type=RequestType.NOT_BUNK_WITH,
            session_cm_id=1000002,
            is_first_requested=True,
            confidence_score=0.90,  # Lower confidence
            source_field=SourceField.STAFF_NOT_BUNK_WITH,  # Staff explicit validation
            csv_position=0,
            year=2025,
            status=RequestStatus.RESOLVED,
            metadata={"original_text": "Neg req Ashley"},
        )

        deduplicator = Deduplicator()
        result = deduplicator.deduplicate_batch([family_request, staff_request])

        # Both survive: hard staff separation must not be downgraded to parent's HARD_MSO.
        assert len(result.kept_requests) == 2
        kept_fields = {r.source_field for r in result.kept_requests}
        assert SourceField.STAFF_NOT_BUNK_WITH in kept_fields
        assert "bunk_request_form" in kept_fields
        assert result.statistics["duplicates_removed"] == 0

    def test_confidence_tiebreaker_same_source(self):
        """Test that confidence is tiebreaker when sources are equal.

        When both requests have same source priority, higher confidence wins.
        """
        high_conf = BunkRequest(
            requester_cm_id=100,
            requested_cm_id=200,
            request_type=RequestType.BUNK_WITH,
            session_cm_id=1000002,
            is_first_requested=False,
            confidence_score=0.98,  # Higher confidence
            source_field="bunk_request_form",
            csv_position=0,
            year=2025,
            status=RequestStatus.RESOLVED,
            metadata={},
        )

        low_conf = BunkRequest(
            requester_cm_id=100,
            requested_cm_id=200,
            request_type=RequestType.BUNK_WITH,
            session_cm_id=1000002,
            is_first_requested=False,
            confidence_score=0.75,  # Lower confidence
            source_field="bunk_request_form",
            csv_position=1,
            year=2025,
            status=RequestStatus.RESOLVED,
            metadata={},
        )

        deduplicator = Deduplicator()
        result = deduplicator.deduplicate_batch([low_conf, high_conf])

        # Higher confidence wins when source priority is equal
        assert len(result.kept_requests) == 1
        assert result.kept_requests[0].confidence_score == 0.98
        assert result.statistics["duplicates_removed"] == 1

    def test_source_field_priority_structure(self):
        """SOURCE_FIELD_PRIORITY contains all 6 source fields with materiality-based ordering.

        Locks the Stage 3 ordering: manual (admin authority) tied with bunk_with
        (material parent) > not_bunk_with (staff exclusion) > bunking_notes/
        internal_notes (staff observation, tied) > socialize_with (immaterial parent).
        Confidence breaks ties within rank.
        """
        from bunking.sync.bunk_request_processor.processing.deduplicator import SOURCE_FIELD_PRIORITY

        # All 6 canonical source_field values must be present
        assert len(SOURCE_FIELD_PRIORITY) == 6
        assert SourceField.BUNK_REQUEST_FORM in SOURCE_FIELD_PRIORITY
        assert SourceField.STAFF_NOT_BUNK_WITH in SOURCE_FIELD_PRIORITY
        assert SourceField.BUNKING_NOTES in SOURCE_FIELD_PRIORITY
        assert SourceField.INTERNAL_NOTES in SOURCE_FIELD_PRIORITY
        assert SourceField.SOCIALIZE_WITH in SOURCE_FIELD_PRIORITY
        assert SourceField.MANUAL in SOURCE_FIELD_PRIORITY

        # Materiality ordering
        assert SOURCE_FIELD_PRIORITY[SourceField.MANUAL] == SOURCE_FIELD_PRIORITY[SourceField.BUNK_REQUEST_FORM]
        assert (
            SOURCE_FIELD_PRIORITY[SourceField.BUNK_REQUEST_FORM]
            > SOURCE_FIELD_PRIORITY[SourceField.STAFF_NOT_BUNK_WITH]
        )
        assert SOURCE_FIELD_PRIORITY[SourceField.STAFF_NOT_BUNK_WITH] > SOURCE_FIELD_PRIORITY[SourceField.BUNKING_NOTES]
        assert SOURCE_FIELD_PRIORITY[SourceField.BUNKING_NOTES] == SOURCE_FIELD_PRIORITY[SourceField.INTERNAL_NOTES]
        assert SOURCE_FIELD_PRIORITY[SourceField.BUNKING_NOTES] > SOURCE_FIELD_PRIORITY[SourceField.SOCIALIZE_WITH]

    def test_not_bunk_with_beats_bunking_notes_in_dedup(self):
        """Stage 3 ordering: not_bunk_with (STAFF exclusion, rank 3) outranks
        bunking_notes (STAFF observation, rank 2) regardless of confidence.

        Same dedup key (same requester/year/session, AGE_PREFERENCE).
        Lower-confidence not_bunk_with row must win over higher-confidence
        bunking_notes row — proves rank dominates confidence.
        """
        not_bunk_with_req = BunkRequest(
            requester_cm_id=44444,
            requested_cm_id=None,
            request_type=RequestType.AGE_PREFERENCE,
            session_cm_id=1000002,
            is_first_requested=True,
            confidence_score=0.70,  # Lower confidence
            source_field=SourceField.STAFF_NOT_BUNK_WITH,
            csv_position=0,
            year=2025,
            status=RequestStatus.RESOLVED,
            metadata={"age_preference": "younger"},
        )

        bunking_notes_req = BunkRequest(
            requester_cm_id=44444,
            requested_cm_id=None,
            request_type=RequestType.AGE_PREFERENCE,
            session_cm_id=1000002,
            is_first_requested=False,
            confidence_score=0.95,  # Higher confidence
            source_field=SourceField.BUNKING_NOTES,
            csv_position=0,
            year=2025,
            status=RequestStatus.RESOLVED,
            metadata={"age_preference": "younger"},
        )

        deduplicator = Deduplicator()
        result = deduplicator.deduplicate_batch([bunking_notes_req, not_bunk_with_req])

        assert len(result.kept_requests) == 1
        assert result.kept_requests[0].source_field == SourceField.STAFF_NOT_BUNK_WITH, (
            f"Expected not_bunk_with to win over bunking_notes; got {result.kept_requests[0].source_field}"
        )

    def test_bunking_notes_and_internal_notes_tied_confidence_breaks(self):
        """Stage 3 ordering: bunking_notes and internal_notes share rank 2.
        Confidence breaks the tie within rank.

        Same dedup key (same requester/requestee/year/session, BUNK_WITH).
        Higher-confidence internal_notes row wins because the rank tie defers
        to the confidence_score secondary sort.
        """
        bunking_notes_req = BunkRequest(
            requester_cm_id=66666,
            requested_cm_id=77777,
            request_type=RequestType.BUNK_WITH,
            session_cm_id=1000002,
            is_first_requested=False,
            confidence_score=0.85,  # Lower confidence
            source_field=SourceField.BUNKING_NOTES,
            csv_position=0,
            year=2025,
            status=RequestStatus.RESOLVED,
            metadata={"original_text": "wants to bunk with target"},
        )

        internal_notes_req = BunkRequest(
            requester_cm_id=66666,
            requested_cm_id=77777,
            request_type=RequestType.BUNK_WITH,
            session_cm_id=1000002,
            is_first_requested=False,
            confidence_score=0.95,  # Higher confidence
            source_field=SourceField.INTERNAL_NOTES,
            csv_position=0,
            year=2025,
            status=RequestStatus.RESOLVED,
            metadata={"original_text": "internal: bunk with target"},
        )

        deduplicator = Deduplicator()
        result = deduplicator.deduplicate_batch([bunking_notes_req, internal_notes_req])

        assert len(result.kept_requests) == 1
        survivor = result.kept_requests[0]
        assert survivor.source_field == SourceField.INTERNAL_NOTES, (
            f"Expected higher-confidence internal_notes to win on confidence tiebreak; got {survivor.source_field}"
        )
        assert survivor.confidence_score == 0.95


class TestAgePreferenceDeduplication:
    """Test age_preference request deduplication across source fields.

    One speaker's answers that ask for the same age are one request. The family's and staff's, and older against
    younger, stay apart.
    """

    @pytest.fixture
    def deduplicator(self):
        """Create a Deduplicator without repository (batch-only dedup)"""
        return Deduplicator()

    def test_age_preference_from_different_sources_deduplicated(self, deduplicator):
        """The form's text and the dropdown ask for the same: the form's row survives as primary, and its
        confidence is boosted to the dropdown's.
        """
        # Age preference from the form's text (AI-parsed)
        ai_parsed = BunkRequest(
            requester_cm_id=12345,
            requested_cm_id=None,  # age_preference has no target
            request_type=RequestType.AGE_PREFERENCE,
            session_cm_id=1000002,
            is_first_requested=False,
            confidence_score=0.85,
            source_field=SourceField.BUNK_REQUEST_FORM,
            csv_position=0,
            year=2025,
            status=RequestStatus.RESOLVED,
            metadata={"age_preference": "older", "origin": "ai_parsed"},
        )

        # Age preference from dropdown (direct parse)
        dropdown_parsed = BunkRequest(
            requester_cm_id=12345,
            requested_cm_id=None,  # age_preference has no target
            request_type=RequestType.AGE_PREFERENCE,
            session_cm_id=1000002,
            is_first_requested=False,
            confidence_score=1.0,  # Dropdown is 100% confidence
            source_field=SourceField.SOCIALIZE_WITH,  # Dropdown field (immaterial parent)
            csv_position=0,
            year=2025,
            status=RequestStatus.RESOLVED,
            metadata={"age_preference": "older", "origin": "dropdown"},
        )

        result = deduplicator.deduplicate_batch([ai_parsed, dropdown_parsed])

        assert len(result.kept_requests) == 1
        assert result.statistics["duplicates_removed"] == 1

        kept = result.kept_requests[0]
        assert kept.source_field == SourceField.BUNK_REQUEST_FORM

        # Confidence is boosted to max from all sources via merge_metadata
        assert kept.confidence_score == 1.0

        # Metadata should be merged
        assert kept.metadata.get("is_merged_duplicate") is True

    @pytest.mark.parametrize(
        ("one", "other"),
        [
            (SourceField.BUNKING_NOTES, SourceField.INTERNAL_NOTES),
            (SourceField.BUNK_REQUEST_FORM, SourceField.SOCIALIZE_WITH),
            (SourceField.BUNKING_NOTES, SourceField.SOCIALIZE_WITH),
        ],
    )
    def test_older_and_younger_both_stay(self, deduplicator, base_request, one, other):
        """Nobody's answer is hidden behind one that asks for the opposite. That a form and a dropdown which disagree
        wait for staff is settled on the stored ones (RequestRepository.settle_age_answers)."""
        ask = {"requested_cm_id": None, "request_type": RequestType.AGE_PREFERENCE}
        older = copy.replace(base_request, **ask, source_field=one, metadata={"age_preference": "older"})
        younger = copy.replace(base_request, **ask, source_field=other, metadata={"age_preference": "younger"})

        result = deduplicator.deduplicate_batch([older, younger])

        kept = {r.source_field: (r.metadata["age_preference"], r.status) for r in result.kept_requests}
        assert kept == {one: ("older", RequestStatus.RESOLVED), other: ("younger", RequestStatus.RESOLVED)}
        assert result.statistics["duplicates_removed"] == 0

    def test_age_preference_same_source_same_field_deduplicated(self, deduplicator):
        """Test that multiple age_preference from same source/field are deduplicated."""
        req1 = BunkRequest(
            requester_cm_id=12345,
            requested_cm_id=None,
            request_type=RequestType.AGE_PREFERENCE,
            session_cm_id=1000002,
            is_first_requested=False,
            confidence_score=0.90,
            source_field="bunking_notes",
            csv_position=0,
            year=2025,
            status=RequestStatus.RESOLVED,
            metadata={},
        )

        req2 = BunkRequest(
            requester_cm_id=12345,
            requested_cm_id=None,
            request_type=RequestType.AGE_PREFERENCE,
            session_cm_id=1000002,
            is_first_requested=False,
            confidence_score=0.85,
            source_field="bunking_notes",
            csv_position=1,
            year=2025,
            status=RequestStatus.RESOLVED,
            metadata={},
        )

        result = deduplicator.deduplicate_batch([req1, req2])

        assert len(result.kept_requests) == 1
        assert result.kept_requests[0].confidence_score == 0.90
        assert result.statistics["duplicates_removed"] == 1

    def test_age_preference_different_sessions_not_deduplicated(self, deduplicator):
        """Test that age_preference for different sessions are NOT deduplicated."""
        session1 = BunkRequest(
            requester_cm_id=12345,
            requested_cm_id=None,
            request_type=RequestType.AGE_PREFERENCE,
            session_cm_id=1000002,  # Session 2
            is_first_requested=False,
            confidence_score=0.90,
            source_field="ret_parent_socialize_with_best",
            csv_position=0,
            year=2025,
            status=RequestStatus.RESOLVED,
            metadata={},
        )

        session2 = BunkRequest(
            requester_cm_id=12345,
            requested_cm_id=None,
            request_type=RequestType.AGE_PREFERENCE,
            session_cm_id=1000003,  # Session 3 - different!
            is_first_requested=False,
            confidence_score=0.90,
            source_field="ret_parent_socialize_with_best",
            csv_position=0,
            year=2025,
            status=RequestStatus.RESOLVED,
            metadata={},
        )

        result = deduplicator.deduplicate_batch([session1, session2])

        # Different sessions - both kept
        assert len(result.kept_requests) == 2
        assert result.statistics["duplicates_removed"] == 0

    def test_age_preference_different_requesters_not_deduplicated(self, deduplicator):
        """Test that age_preference for different people are NOT deduplicated."""
        person1 = BunkRequest(
            requester_cm_id=12345,  # Person 1
            requested_cm_id=None,
            request_type=RequestType.AGE_PREFERENCE,
            session_cm_id=1000002,
            is_first_requested=False,
            confidence_score=0.90,
            source_field="ret_parent_socialize_with_best",
            csv_position=0,
            year=2025,
            status=RequestStatus.RESOLVED,
            metadata={},
        )

        person2 = BunkRequest(
            requester_cm_id=67890,  # Person 2 - different!
            requested_cm_id=None,
            request_type=RequestType.AGE_PREFERENCE,
            session_cm_id=1000002,
            is_first_requested=False,
            confidence_score=0.90,
            source_field="ret_parent_socialize_with_best",
            csv_position=0,
            year=2025,
            status=RequestStatus.RESOLVED,
            metadata={},
        )

        result = deduplicator.deduplicate_batch([person1, person2])

        # Different people - both kept
        assert len(result.kept_requests) == 2
        assert result.statistics["duplicates_removed"] == 0

    def test_age_preference_not_duplicated(self, deduplicator):
        """AGE_PREFERENCE requests must not be added twice.

        AGE_PREFERENCE requests get a valid dedup key (requester, age, type, speaker, year, session)
        and should be processed via request_groups — not added unconditionally via a
        separate placeholder branch (the now-deleted is_placeholder dead branch).

        Fix: Use the key as source of truth. If key=None, add directly. Otherwise,
        only add via request_groups processing.
        """
        # Single AGE_PREFERENCE request
        age_pref = BunkRequest(
            requester_cm_id=12345,
            requested_cm_id=None,  # No target for age preferences
            request_type=RequestType.AGE_PREFERENCE,
            session_cm_id=1000002,
            is_first_requested=False,
            confidence_score=0.90,
            source_field="ret_parent_socialize_with_best",
            csv_position=0,
            year=2025,
            status=RequestStatus.RESOLVED,
            metadata={"age_preference": "older"},
        )

        result = deduplicator.deduplicate_batch([age_pref])

        # MUST be exactly 1 - not duplicated
        assert len(result.kept_requests) == 1, (
            f"Expected 1 kept request, got {len(result.kept_requests)}. Bug: AGE_PREFERENCE being added twice."
        )
        assert result.statistics["unique_requests"] == 1
        assert result.statistics["duplicates_removed"] == 0

    def test_age_preference_deduplicates_across_sources(self, deduplicator):
        """Staff's two notes that ask for the same age are one request, and the surer one leads."""
        # AI-parsed from bunking_notes
        ai_parsed = BunkRequest(
            requester_cm_id=12345,
            requested_cm_id=None,
            request_type=RequestType.AGE_PREFERENCE,
            session_cm_id=1000002,
            is_first_requested=False,
            confidence_score=0.85,
            source_field=SourceField.BUNKING_NOTES,
            csv_position=0,
            year=2025,
            status=RequestStatus.RESOLVED,
            metadata={"age_preference": "older", "origin": "ai_parsed"},
        )

        # AI-parsed from internal_notes
        internal = BunkRequest(
            requester_cm_id=12345,
            requested_cm_id=None,
            request_type=RequestType.AGE_PREFERENCE,
            session_cm_id=1000002,
            is_first_requested=False,
            confidence_score=1.0,
            source_field=SourceField.INTERNAL_NOTES,
            csv_position=0,
            year=2025,
            status=RequestStatus.RESOLVED,
            metadata={"age_preference": "older", "origin": "internal"},
        )

        result = deduplicator.deduplicate_batch([ai_parsed, internal])

        # Should deduplicate to 1 (not 2 from dedup, and not 4 from double-add bug)
        assert len(result.kept_requests) == 1, (
            f"Expected 1 kept request after dedup, got {len(result.kept_requests)}. "
            f"Possible bugs: double-add or no dedup across sources."
        )
        assert result.statistics["duplicates_removed"] == 1
        assert result.kept_requests[0].source_field == SourceField.INTERNAL_NOTES


class TestParentAgePreferenceDeduplication:
    """Test Stage 1 parent-paramount fix: bunk_with source wins parent-vs-parent age_pref dedupe.

    When a parent submits an age preference both via bunk_with prose AND the
    socialize_with checkbox, both become "family" with the same dedupe key.
    The old sort was (SOURCE_PRIORITY, confidence_score) — the socialize_with dropdown
    gets a deterministic confidence=1.0 which beat the AI-parsed bunk_with at 0.85-0.95,
    so the wrong request was kept as primary.

    Stage 1 fix: insert bunk_with-source preference between SOURCE_PRIORITY and
    confidence_score so the prose-derived request wins.
    """

    @pytest.fixture
    def deduplicator(self):
        """Create a Deduplicator without repository (batch-only dedup)"""
        return Deduplicator()

    def _age_pref(
        self,
        source_field: str,
        confidence: float,
        requester_cm_id: int = 1001,
        year: int = 2025,
        session_cm_id: int = 1000001,
    ) -> BunkRequest:
        return BunkRequest(
            requester_cm_id=requester_cm_id,
            requested_cm_id=None,
            request_type=RequestType.AGE_PREFERENCE,
            session_cm_id=session_cm_id,
            is_first_requested=False,
            confidence_score=confidence,
            source_field=source_field,
            csv_position=0,
            year=year,
            status=RequestStatus.RESOLVED,
            metadata={"age_preference": "older"},
        )

    def test_dedupe_prefers_bunk_with_over_socialize_with_on_parent_age_pref_tie(self, deduplicator):
        """When a parent submits an age preference both via bunk_with prose AND the
        socialize_with checkbox, dedupe must keep the bunk_with-derived request as
        primary — the prose carries richer signal than a binary checkbox tick.

        Without this fix, confidence_score tiebreaks (checkbox=1.0 > AI parse=0.92)
        pick the wrong winner.
        """
        bunk_with_req = self._age_pref(SourceField.BUNK_REQUEST_FORM, confidence=0.92)
        socialize_req = self._age_pref(SourceField.SOCIALIZE_WITH, confidence=1.0)

        result = deduplicator.deduplicate_batch([socialize_req, bunk_with_req])

        assert len(result.kept_requests) == 1
        primary = result.kept_requests[0]
        assert primary.source_field == SourceField.BUNK_REQUEST_FORM, (
            f"Expected bunk_with to win parent-vs-parent age_pref dedupe; got {primary.source_field}"
        )
        assert len(result.duplicate_groups) == 1
        assert result.duplicate_groups[0].duplicates[0].source_field == SourceField.SOCIALIZE_WITH

    def test_bunk_with_wins_even_when_listed_second(self, deduplicator):
        """Input order must not affect outcome — bunk_with wins regardless of position."""
        bunk_with_req = self._age_pref(SourceField.BUNK_REQUEST_FORM, confidence=0.88)
        socialize_req = self._age_pref(SourceField.SOCIALIZE_WITH, confidence=1.0)

        # bunk_with listed second
        result = deduplicator.deduplicate_batch([socialize_req, bunk_with_req])
        assert result.kept_requests[0].source_field == SourceField.BUNK_REQUEST_FORM

        # bunk_with listed first
        result2 = deduplicator.deduplicate_batch([bunk_with_req, socialize_req])
        assert result2.kept_requests[0].source_field == SourceField.BUNK_REQUEST_FORM

    def test_rank_dominates_confidence_when_both_non_bunk_with(self, deduplicator):
        """Even when neither request is bunk_with, source_field rank dominates confidence.

        Under #1142 Stage 3 materiality ordering, staff_not_bunk_with (rank 3) outranks
        bunking_notes (rank 2). The lower-confidence staff_not_bunk_with row wins —
        confidence only breaks ties WITHIN the same rank (e.g., bunking_notes
        vs internal_notes, both rank 2).
        """
        high_conf = self._age_pref(SourceField.BUNKING_NOTES, confidence=1.0)
        low_conf = self._age_pref(SourceField.STAFF_NOT_BUNK_WITH, confidence=0.75)

        result = deduplicator.deduplicate_batch([low_conf, high_conf])

        assert len(result.kept_requests) == 1
        assert result.kept_requests[0].source_field == SourceField.STAFF_NOT_BUNK_WITH


class TestFormAndDropdownAge:
    """The form's text and the dropdown, when both say older or younger. What happens when they disagree is in
    test_older_and_younger_both_stay and, with both stored, in test_form_and_dropdown_age.py."""

    @pytest.fixture
    def deduplicator(self):
        """Create a Deduplicator without repository (batch-only dedup)"""
        return Deduplicator()

    def _age_pref(
        self,
        source_field: str,
        age_target: str,
        confidence: float = 0.90,
        requester_cm_id: int = 4001,
        year: int = 2025,
        session_cm_id: int = 1000001,
    ) -> BunkRequest:
        return BunkRequest(
            requester_cm_id=requester_cm_id,
            requested_cm_id=None,
            request_type=RequestType.AGE_PREFERENCE,
            session_cm_id=session_cm_id,
            is_first_requested=False,
            confidence_score=confidence,
            source_field=source_field,
            csv_position=0,
            year=year,
            status=RequestStatus.RESOLVED,
            metadata={"age_preference": age_target},
        )

    def test_same_target_age_preference_still_merges(self, deduplicator):
        """Regression: when bunk_with prose parses age_pref=older AND boolean is older,
        they merge as before — bunk_with-source survivor at standard priority.

        Exactly ONE row remains with source_field=bunk_with.
        """
        bunk_with_row = self._age_pref(
            source_field=SourceField.BUNK_REQUEST_FORM,
            age_target="older",
            confidence=0.92,
        )
        socialize_row = self._age_pref(
            source_field=SourceField.SOCIALIZE_WITH,
            age_target="older",
            confidence=1.0,
        )

        result = deduplicator.deduplicate_batch([bunk_with_row, socialize_row])

        # Same-target: merges to ONE row
        assert len(result.kept_requests) == 1, f"Expected 1 row (same-target merge), got {len(result.kept_requests)}"
        assert result.kept_requests[0].source_field == SourceField.BUNK_REQUEST_FORM, (
            f"Expected bunk_with to survive merge; got {result.kept_requests[0].source_field}"
        )
        # Merged row stays resolved
        assert result.kept_requests[0].status == RequestStatus.RESOLVED

    def test_a_form_that_is_unclear_about_the_age_is_not_joined_with_the_dropdown(self, deduplicator):
        """Nobody can say they ask for the same, so the dropdown's answer is not hidden behind it."""
        unclear = self._age_pref(source_field=SourceField.BUNK_REQUEST_FORM, age_target="older", confidence=0.85)
        unclear.metadata["age_preference"] = None
        dropdown = self._age_pref(source_field=SourceField.SOCIALIZE_WITH, age_target="younger", confidence=1.0)

        result = deduplicator.deduplicate_batch([unclear, dropdown])

        assert {r.source_field for r in result.kept_requests} == {
            SourceField.BUNK_REQUEST_FORM,
            SourceField.SOCIALIZE_WITH,
        }
        assert all(not r.behind for r in result.kept_requests)


class TestNotBunkWithHardSeparation:
    """A hard separation (staff's field, or one made by hand) is never led by anything softer: the family's keeps a
    request of its own, and staff's notes go behind it."""

    @pytest.fixture
    def deduplicator(self):
        return Deduplicator()

    def _nbw(self, source_field: str, confidence: float = 0.9) -> BunkRequest:
        return BunkRequest(
            requester_cm_id=100,
            requested_cm_id=200,
            request_type=RequestType.NOT_BUNK_WITH,
            session_cm_id=1000002,
            is_first_requested=False,
            confidence_score=confidence,
            source_field=source_field,
            csv_position=0,
            year=2025,
            status=RequestStatus.RESOLVED,
            metadata={},
        )

    def test_parent_and_staff_nbw_kept_separate(self, deduplicator):
        result = deduplicator.deduplicate_batch(
            [
                self._nbw(SourceField.BUNK_REQUEST_FORM, confidence=0.95),
                self._nbw(SourceField.STAFF_NOT_BUNK_WITH, confidence=0.80),
            ]
        )
        assert len(result.kept_requests) == 2, (
            f"parent + staff_not_bunk_with NBW must stay separate, got {len(result.kept_requests)}"
        )
        kept_fields = {r.source_field for r in result.kept_requests}
        assert SourceField.STAFF_NOT_BUNK_WITH in kept_fields, "hard staff row must survive"
        assert SourceField.BUNK_REQUEST_FORM in kept_fields, "parent row must survive"

    def test_manual_and_parent_nbw_kept_separate(self, deduplicator):
        result = deduplicator.deduplicate_batch(
            [
                self._nbw(SourceField.BUNK_REQUEST_FORM, confidence=0.95),
                self._nbw(SourceField.MANUAL, confidence=0.80),
            ]
        )
        assert len(result.kept_requests) == 2
        kept_fields = {r.source_field for r in result.kept_requests}
        assert SourceField.MANUAL in kept_fields
        assert SourceField.BUNK_REQUEST_FORM in kept_fields

    @pytest.mark.parametrize("hard", [SourceField.STAFF_NOT_BUNK_WITH, SourceField.MANUAL])
    @pytest.mark.parametrize("note", [SourceField.BUNKING_NOTES, SourceField.INTERNAL_NOTES])
    def test_a_staff_note_goes_behind_the_hard_one_however_sure_it_is(self, deduplicator, hard, note):
        result = deduplicator.deduplicate_batch([self._nbw(note, confidence=0.99), self._nbw(hard, confidence=0.80)])
        (kept,) = result.kept_requests
        assert kept.source_field == hard
        assert is_hard_separation(kept.source_field, kept.request_type.value)
        assert [r.source_field for r in kept.behind] == [note]

    def test_parent_and_notes_nbw_kept_separate(self, deduplicator):
        result = deduplicator.deduplicate_batch(
            [
                self._nbw(SourceField.BUNK_REQUEST_FORM, confidence=0.95),
                self._nbw(SourceField.BUNKING_NOTES, confidence=0.80),
            ]
        )
        assert len(result.kept_requests) == 2

    def test_two_staff_nbw_still_merge(self, deduplicator):
        result = deduplicator.deduplicate_batch(
            [
                self._nbw(SourceField.STAFF_NOT_BUNK_WITH, confidence=0.90),
                self._nbw(SourceField.STAFF_NOT_BUNK_WITH, confidence=0.70),
            ]
        )
        assert len(result.kept_requests) == 1
        assert result.kept_requests[0].source_field == SourceField.STAFF_NOT_BUNK_WITH


if __name__ == "__main__":
    pytest.main([__file__, "-v"])
