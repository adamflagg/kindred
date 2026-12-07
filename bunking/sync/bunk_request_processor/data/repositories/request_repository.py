"""Request repository for data access.

Handles all database operations related to BunkRequest records."""

import json
from enum import Enum
from typing import Any

from pocketbase.errors import ClientResponseError

from api.utils.pb_filters import pb_escape
from bunking.logging_config import get_logger
from pocketbase import PocketBase

from ...core.models import (
    BunkRequest,
    RequestStatus,
    RequestType,
)
from ...integration.ai_schemas import SOURCE_FRAGMENT_MAX_LEN
from ..pocketbase_wrapper import PocketBaseWrapper

logger = get_logger(__name__)

# PocketBase's field error code for a value the collection's unique index refuses.
_NOT_UNIQUE_CODE = "validation_not_unique"


class CreateOutcome(Enum):
    """What happened when a bunk request was handed to PocketBase."""

    CREATED = "created"
    # The unique index (requester, requestee, type, year, session, source_field) already holds
    # this request. Nothing is wrong: the request is in place, so the caller skips it.
    EXISTS = "exists"
    FAILED = "failed"


def _is_unique_violation(error: ClientResponseError) -> bool:
    """True when PocketBase refused the row only because the unique index already holds it.

    Every field it names must be a not-unique error. A response that also names another
    problem (a missing field, say) is a real failure, and one with no field detail at all
    proves nothing about duplicates.
    """
    if error.status != 400:
        return False
    fields = error.data.get("data")
    if not isinstance(fields, dict) or not fields:
        return False
    return all(isinstance(detail, dict) and detail.get("code") == _NOT_UNIQUE_CODE for detail in fields.values())


class RequestRepository:
    """Repository for BunkRequest data access"""

    def __init__(self, pb_client: PocketBase | PocketBaseWrapper) -> None:
        """Initialize repository with PocketBase client.

        Args:
            pb_client: PocketBase client instance
        """
        self.pb = pb_client

    def create(self, request: BunkRequest) -> CreateOutcome:
        """Create a new bunk request in the database.

        A request the unique index already holds comes back as ``EXISTS`` rather than a
        failure, so re-running the processor over answers it has seen is harmless.
        """
        try:
            data = self._map_to_db(request)
            result = self.pb.collection("bunk_requests").create(data)
            return CreateOutcome.CREATED if result is not None else CreateOutcome.FAILED

        except ClientResponseError as e:
            if _is_unique_violation(e):
                logger.debug(
                    f"Bunk request already exists "
                    f"(requester={request.requester_cm_id}, requestee={request.requested_cm_id}, "
                    f"type={request.request_type.value}, session={request.session_cm_id}, "
                    f"source={request.source_field})"
                )
                return CreateOutcome.EXISTS
            self._log_create_failure(e, request)
            return CreateOutcome.FAILED

        except Exception as e:
            self._log_create_failure(e, request)
            return CreateOutcome.FAILED

    @staticmethod
    def _log_create_failure(error: Exception, request: BunkRequest) -> None:
        logger.warning(
            f"Error creating bunk request: {error} "
            f"(requester={request.requester_cm_id}, requestee={request.requested_cm_id}, "
            f"type={request.request_type.value}, session={request.session_cm_id}, "
            f"source={request.source_field})"
        )

    def update(self, request: BunkRequest) -> bool:
        """Update an existing bunk request"""
        if not request.id:
            logger.warning("Cannot update request without ID")
            return False

        try:
            data = self._map_to_db(request)
            self.pb.collection("bunk_requests").update(request.id, data)
            return True

        except Exception as e:
            logger.warning(f"Error updating bunk request {request.id}: {e}")
            return False

    def clear_by_source_fields(
        self, requester_cm_id: int, source_fields: list[str], year: int, session_cm_ids: list[int] | None = None
    ) -> int:
        """Clear all requests from specific source fields for a person.

        This implements granular per-field clearing like V1:
        - Only clears requests matching the specified source_fields
        - Optionally filters by session for multi-session support
        - Paginates through all matching records (handles >1000 records)

        Args:
            requester_cm_id: Person to clear requests for
            source_fields: List of source_field values to clear
            year: Year to clear requests in
            session_cm_ids: Optional list of session CM IDs to filter by

        Returns:
            Number of requests deleted
        """
        if not source_fields:
            return 0

        page_size = 500  # Use smaller page size for safer pagination

        try:
            # Build source field filter
            field_conditions = [f"source_field = '{pb_escape(field)}'" for field in source_fields]
            field_filter = "(" + " || ".join(field_conditions) + ")"

            filter_str = f"requester_id = {requester_cm_id} && year = {year} && {field_filter}"

            # Add session filter if provided
            if session_cm_ids:
                session_conditions = [f"session_id = {int(sid)}" for sid in session_cm_ids]
                session_filter = "(" + " || ".join(session_conditions) + ")"
                filter_str += f" && {session_filter}"

            # Paginate through all matching records
            deleted_count = 0
            page = 1

            while True:
                result = self.pb.collection("bunk_requests").get_list(
                    page=page, per_page=page_size, query_params={"filter": filter_str}
                )

                if not result.items:
                    break

                # Delete each record in this page
                for item in result.items:
                    try:
                        self.pb.collection("bunk_requests").delete(item.id)
                        deleted_count += 1
                    except Exception as e:
                        logger.warning(f"Error deleting request {item.id}: {e}")

                # If we got fewer than page_size, we're done
                if len(result.items) < page_size:
                    break

                # Move to next page
                page += 1

            return deleted_count

        except Exception as e:
            logger.error(f"Error clearing requests by source fields: {e}")
            return 0

    def clear_all_for_year(self, year: int, verify: bool = False, batch_size: int = 500) -> int | tuple[int, bool]:
        """Clear ALL bunk requests for a specific year (test/reset mode).

        This implements the monolith's "test mode" (person_cm_ids=None) for clearing
        the entire year's requests. Useful for admin/testing scenarios.

        Args:
            year: Year to clear all requests for
            verify: If True, verify clearing succeeded and return tuple (count, verified)
            batch_size: Number of records to fetch per batch (default 500)

        Returns:
            If verify=False: int - count of deleted requests
            If verify=True: tuple (int, bool) - (count deleted, verification passed)
        """
        total_deleted = 0

        try:
            logger.info(f"Clearing ALL bunk requests for year {year} (test mode)")

            while True:
                # Always fetch page 1 - as we delete, new records become "first"
                result = self.pb.collection("bunk_requests").get_list(page=1, per_page=batch_size)

                if not result.items:
                    break

                # This ensures we never accidentally delete wrong year's data
                year_filtered = [r for r in result.items if getattr(r, "year", None) == year]

                if not year_filtered:
                    # No more records for this year
                    break

                # Delete this batch
                for request in year_filtered:
                    try:
                        self.pb.collection("bunk_requests").delete(request.id)
                        total_deleted += 1
                        if total_deleted % 100 == 0:
                            logger.debug(f"Progress: deleted {total_deleted} requests")
                    except Exception as e:
                        logger.warning(f"Error deleting request {request.id}: {e}")

            logger.info(f"Deleted {total_deleted} existing requests for year {year}")

            if verify:
                # Verify the table is empty for this year
                verify_result = self.pb.collection("bunk_requests").get_list(
                    page=1, per_page=1, query_params={"filter": f"year = {year}"}
                )
                verified = verify_result.total_items == 0
                if not verified:
                    logger.warning(f"After deletion, {verify_result.total_items} requests still remain for year {year}")
                return total_deleted, verified

            return total_deleted

        except Exception as e:
            logger.error(f"Error clearing all requests for year {year}: {e}")
            if verify:
                return total_deleted, False
            return total_deleted

    def _map_to_db(self, request: BunkRequest) -> dict[str, Any]:
        """Map BunkRequest model to database format

        Note: Field names match current PocketBase schema (post-migration):
        - requester_id (not requester_person_id)
        - requestee_id (not requested_person_id)
        - session_id (still a direct number field with CM ID)
        """
        data = {
            "requester_id": request.requester_cm_id,
            "requestee_id": request.requested_cm_id,
            "requested_person_name": request.requested_name,  # Store target name for GUI display
            "request_type": request.request_type.value,
            "session_id": request.session_cm_id,
            "is_first_requested": request.is_first_requested,
            "priority_keyword_detected": request.priority_keyword_detected,
            "confidence_score": request.confidence_score,
            "source_field": request.source_field,
            "csv_position": request.csv_position,
            "year": request.year,
            "status": request.status.value,
            "metadata": json.dumps(request.metadata) if request.metadata else "{}",
        }

        # Extract fields from metadata to top-level DB columns
        if request.metadata:
            if "source_detail" in request.metadata:
                data["source_detail"] = request.metadata["source_detail"]
            if "original_text" in request.metadata:
                data["original_text"] = request.metadata["original_text"]
            if "parse_notes" in request.metadata:
                data["parse_notes"] = request.metadata["parse_notes"]
            if "keywords_found" in request.metadata:
                data["keywords_found"] = json.dumps(request.metadata["keywords_found"])
            if "ai_p1_reasoning" in request.metadata:
                data["ai_p1_reasoning"] = json.dumps(request.metadata["ai_p1_reasoning"])
            if "ai_p3_reasoning" in request.metadata:
                data["ai_p3_reasoning"] = json.dumps(request.metadata["ai_p3_reasoning"])

        # Always set source_fragment column (even if empty — old rows need clearing on re-save)
        raw_fragment = request.metadata.get("source_fragment", "") if request.metadata else ""
        data["source_fragment"] = raw_fragment[:SOURCE_FRAGMENT_MAX_LEN]

        if request.metadata:
            if "ai_parsed" in request.metadata:
                data["ai_parsed"] = request.metadata["ai_parsed"]
            if "is_reciprocal" in request.metadata:
                data["is_reciprocal"] = request.metadata["is_reciprocal"]
            if "age_preference" in request.metadata:
                data["age_preference_target"] = request.metadata["age_preference"]

        # Write promoted fields from BunkRequest (not metadata)
        data["disposition_reason"] = request.disposition_reason
        data["resolution_method"] = request.resolution_method

        # Clean legacy keys from metadata if present (old records may have them)
        if request.metadata:
            cleaned = {
                k: v
                for k, v in request.metadata.items()
                # disposition_reason and resolution_method are promoted to top-level columns above.
                # match_type is intentionally stripped as defensive cleanup for legacy DB rows from
                # pre-PR-D writes; can be removed in a future PR once a re-sync confirms no legacy
                # rows still have it. sub_method is intentionally NOT stripped: it is a diagnostic
                # field retained in metadata (unlike disposition_reason/resolution_method which are
                # promoted to columns), so it must pass through.
                if k not in ("disposition_reason", "resolution_method", "match_type")
            }
            data["metadata"] = json.dumps(cleaned)

        # Add optional fields
        if hasattr(request, "resolution_notes") and request.resolution_notes:
            data["resolution_notes"] = request.resolution_notes

        return data

    def get_by_id(self, record_id: str) -> BunkRequest | None:
        """Get a bunk request by its PocketBase record ID.

        Args:
            record_id: PocketBase record ID

        Returns:
            BunkRequest if found, None otherwise
        """
        try:
            result = self.pb.collection("bunk_requests").get_one(record_id)
            return self._map_from_db(result)
        except Exception as e:
            logger.warning(f"Error getting request by id {record_id}: {e}")
            return None

    def delete(self, record_id: str) -> bool:
        """Delete a bunk request by its PocketBase record ID.

        Args:
            record_id: PocketBase record ID

        Returns:
            True if deleted, False otherwise
        """
        try:
            self.pb.collection("bunk_requests").delete(record_id)
            return True
        except Exception as e:
            logger.warning(f"Error deleting request {record_id}: {e}")
            return False

    def update_source_fields(self, record_id: str, source_fields: list[str]) -> bool:
        """Update the source_fields array for a request.

        Args:
            record_id: PocketBase record ID
            source_fields: Updated list of source fields

        Returns:
            True if updated, False otherwise
        """
        try:
            self.pb.collection("bunk_requests").update(record_id, {"source_fields": json.dumps(source_fields)})
            return True
        except Exception as e:
            logger.warning(f"Error updating source_fields for {record_id}: {e}")
            return False

    def update_merged_from(self, record_id: str, merged_from: list[str]) -> bool:
        """Update the merged_from metadata for a request after split.

        Updates the metadata.merged_from array to track which request IDs
        are still merged into this request after a split operation.

        Args:
            record_id: PocketBase record ID
            merged_from: Updated list of merged request IDs

        Returns:
            True if updated, False otherwise
        """
        try:
            # Get current metadata to preserve other fields
            existing = self.get_by_id(record_id)
            if not existing:
                logger.warning(f"Cannot update merged_from: request {record_id} not found")
                return False

            metadata = existing.metadata or {}
            metadata["merged_from"] = merged_from

            self.pb.collection("bunk_requests").update(record_id, {"metadata": json.dumps(metadata)})
            return True
        except Exception as e:
            logger.warning(f"Error updating merged_from for {record_id}: {e}")
            return False

    def soft_delete_for_merge(self, record_id: str, merged_into_id: str) -> bool:
        """Mark request as merged into another (soft delete).

        Instead of deleting the absorbed request, sets merged_into field
        to preserve all AI-generated data for potential restoration via split.

        Args:
            record_id: PocketBase record ID of the request being absorbed
            merged_into_id: PocketBase record ID of the kept request

        Returns:
            True if updated, False on error
        """
        try:
            self.pb.collection("bunk_requests").update(record_id, {"merged_into": merged_into_id})
            return True
        except Exception as e:
            logger.warning(f"Error soft-deleting request {record_id} for merge: {e}")
            return False

    def restore_from_merge(self, record_id: str) -> bool:
        """Restore a merged request by clearing merged_into.

        Used by split operations to restore a soft-deleted request
        with all its original data intact.

        Args:
            record_id: PocketBase record ID of the merged request

        Returns:
            True if restored, False on error
        """
        try:
            self.pb.collection("bunk_requests").update(record_id, {"merged_into": ""})
            return True
        except Exception as e:
            logger.warning(f"Error restoring merged request {record_id}: {e}")
            return False

    def get_merged_requests(self, kept_request_id: str) -> list[BunkRequest]:
        """Get all requests that were merged into a given request.

        Used by split operations to find soft-deleted requests that
        can be restored.

        Args:
            kept_request_id: PocketBase record ID of the kept request

        Returns:
            List of BunkRequest objects that were merged into the kept request
        """
        try:
            result = self.pb.collection("bunk_requests").get_list(
                query_params={"filter": f'merged_into = "{pb_escape(kept_request_id)}"', "perPage": 100}
            )
            return [self._map_from_db(item) for item in result.items]
        except Exception as e:
            logger.warning(f"Error getting merged requests for {kept_request_id}: {e}")
            return []

    def flag_for_review(
        self,
        record_id: str,
        reason: str,
        changed_original_id: str | None = None,
    ) -> bool:
        """Flag a request for manual review.

        Adds a flag to the request's metadata indicating it needs staff attention.

        Args:
            record_id: PocketBase record ID
            reason: Why this request needs review
            changed_original_id: Optional original_request_id that triggered the flag

        Returns:
            True if flagged, False otherwise
        """
        try:
            # Get current request to preserve metadata
            existing = self.get_by_id(record_id)
            if not existing:
                return False

            # Update metadata with review flag
            metadata = existing.metadata or {}
            metadata["needs_review"] = True
            metadata["review_reason"] = reason
            if changed_original_id:
                metadata["changed_original_id"] = changed_original_id

            self.pb.collection("bunk_requests").update(record_id, {"metadata": json.dumps(metadata)})
            return True
        except Exception as e:
            logger.warning(f"Error flagging request {record_id} for review: {e}")
            return False

    def update_for_merge(
        self,
        record_id: str,
        source_fields: list[str],
        confidence_score: float,
        metadata: dict[str, Any],
        source_field: str | None = None,
    ) -> bool:
        """Update an existing request during merge operation.

        Updates the source_fields array, confidence score, metadata, and
        (optionally) the winning source_field when merging a new source into
        an existing request.

        Args:
            record_id: PocketBase record ID of the request to update
            source_fields: Combined list of all contributing source fields
            confidence_score: New confidence score (should be max of old and new)
            metadata: Merged metadata dict
            source_field: Winning source field (highest-priority source wins).
                          When supplied the stored source_field column is updated
                          so the surviving row always reflects the most-authoritative
                          origin regardless of save order.

        Returns:
            True if update succeeded, False otherwise
        """
        try:
            data: dict[str, Any] = {
                "source_fields": json.dumps(source_fields),
                "confidence_score": confidence_score,
                "metadata": json.dumps(metadata),
            }
            if source_field is not None:
                data["source_field"] = source_field
            self.pb.collection("bunk_requests").update(record_id, data)
            return True
        except Exception as e:
            logger.warning(f"Error updating request for merge {record_id}: {e}")
            return False

    def _map_from_db(self, db_record: Any) -> BunkRequest:
        """Map database record to BunkRequest model

        Note: Field names match current PocketBase schema (post-migration):
        - requester_id (not requester_person_id)
        - requestee_id (not requested_person_id)
        """
        # Parse metadata - handle both JSON string and dict (PocketBase varies by version)
        metadata: dict[str, Any] = {}
        if hasattr(db_record, "metadata") and db_record.metadata:
            if isinstance(db_record.metadata, dict):
                metadata = db_record.metadata
            elif isinstance(db_record.metadata, str):
                try:
                    metadata = json.loads(db_record.metadata)
                except json.JSONDecodeError:
                    logger.warning(f"Error parsing metadata for request {db_record.id}")

        # Get field values with fallback for attribute access
        def get_field(record: Any, name: str, default: Any = None) -> Any:
            if hasattr(record, name):
                return getattr(record, name)
            elif isinstance(record, dict):
                return record.get(name, default)
            return default

        request = BunkRequest(
            requester_cm_id=get_field(db_record, "requester_id"),
            requested_cm_id=get_field(db_record, "requestee_id"),
            request_type=RequestType(get_field(db_record, "request_type")),
            session_cm_id=get_field(db_record, "session_id"),
            is_first_requested=bool(get_field(db_record, "is_first_requested", False)),
            priority_keyword_detected=bool(get_field(db_record, "priority_keyword_detected", False)),
            confidence_score=get_field(db_record, "confidence_score"),
            source_field=get_field(db_record, "source_field"),
            csv_position=get_field(db_record, "csv_position"),
            year=get_field(db_record, "year"),
            status=RequestStatus(get_field(db_record, "status")),
            metadata=metadata,
            id=get_field(db_record, "id"),  # PocketBase record ID for updates
        )

        return request
