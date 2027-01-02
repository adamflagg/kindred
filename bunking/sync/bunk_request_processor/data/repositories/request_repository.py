"""Request repository for data access.

Handles all database operations related to BunkRequest records."""

import json
from dataclasses import dataclass
from enum import Enum
from typing import Any

from pocketbase.errors import ClientResponseError

from api.constants.paging import PB_PAGE_SIZE
from api.utils.pb_filters import pb_escape
from bunking.logging_config import get_logger
from bunking.pocketbase_batch import NOT_UNIQUE, BatchRequest
from pocketbase import PocketBase

from ...core.models import (
    BunkRequest,
    RequestStatus,
    RequestType,
)
from ...integration.ai_schemas import SOURCE_FRAGMENT_MAX_LEN
from ...shared.constants import (
    AGE_ANSWERS,
    DIRECTIONAL_PREFERENCE,
    FORM_AND_DROPDOWN_DISAGREE,
    JOINED_INTO,
    KEPT_FOR_STAFF,
    SESSION_MOVE_KEY,
    SPLIT_APART,
    SourceField,
)
from ..pocketbase_wrapper import PocketBaseWrapper

logger = get_logger(__name__)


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
    return all(isinstance(detail, dict) and detail.get("code") == NOT_UNIQUE for detail in fields.values())


# The metadata keys that a request's row also holds as a column of its own (_map_to_db)
_METADATA_COLUMNS = {
    "source_detail": "source_detail",
    "original_text": "original_text",
    "parse_notes": "parse_notes",
    "keywords_found": "keywords_found",
    "ai_p1_reasoning": "ai_p1_reasoning",
    "ai_p3_reasoning": "ai_p3_reasoning",
    "ai_parsed": "ai_parsed",
    "is_reciprocal": "is_reciprocal",
    "age_preference": "age_preference_target",
}


@dataclass
class StoredRequest:
    """A request an earlier run saved."""

    request: BunkRequest
    staff_work: bool  # staff edited, made, merged or split it
    split_apart: bool  # staff split it from another
    age_preference: str  # "older" or "younger", as staff last left it; empty for any other kind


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
            if result is None:
                return CreateOutcome.FAILED
            request.id = result.id  # its source link and the requests hidden behind it need it
            return CreateOutcome.CREATED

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

    def stored_requests(self, requester_cm_id: int, year: int) -> list[StoredRequest]:
        """Every request of one camper, with the ones hidden behind another. Raises when they cannot be read."""
        rows: list[Any] = self.pb.collection("bunk_requests").get_full_list(
            batch=PB_PAGE_SIZE,
            query_params={"filter": f"requester_id = {int(requester_cm_id)} && year = {int(year)}", "sort": "created"},
        )
        return [
            StoredRequest(
                request=self._map_from_db(row),
                staff_work=self._is_staff_work(row),
                split_apart=SPLIT_APART in self._metadata(row),
                age_preference=row.age_preference_target or "",
            )
            for row in rows
        ]

    def has_changed(self, was: BunkRequest) -> bool:
        """Whether a stored request is no longer as the run read it. Raises when it cannot be read.

        A run reads every camper's requests and saves much later, and staff may have decided about one in between.
        """
        return self._map_from_db(self.pb.collection("bunk_requests").get_one(str(was.id))) != was

    def save_joined(self, request: BunkRequest, was: BunkRequest) -> None:
        """Store what a join made of a request that was there already, if anything. Raises when it cannot be saved.

        Args:
            was: The request as stored
        """
        if body := self.joined_changes(request, was):
            self.pb.collection("bunk_requests").update(str(was.id), body)

    @staticmethod
    def joined_changes(request: BunkRequest, was: BunkRequest) -> dict[str, Any]:
        """The columns a join, or taking one apart, changed."""
        body: dict[str, Any] = {
            column: value
            for column, value, before in (
                ("confidence_score", request.confidence_score, was.confidence_score),
                ("status", request.status.value, was.status.value),
                ("disposition_reason", request.disposition_reason, was.disposition_reason),
                ("merged_into", request.merged_into or "", was.merged_into or ""),
                # Left empty on a request that was never joined
                (
                    "source_fields",
                    request.source_fields or [request.source_field],
                    was.source_fields or [was.source_field],
                ),
            )
            if value != before
        }
        if request.metadata != was.metadata:
            body["metadata"] = request.metadata
            for key, column in _METADATA_COLUMNS.items():
                if request.metadata.get(key) != was.metadata.get(key):
                    body[column] = request.metadata.get(key)
        return body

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

            for field in source_fields:
                self._let_waiting_ages_go(requester_cm_id, field, year, session_cm_ids, answer_changed=False)
            return deleted_count

        except Exception as e:
            logger.error(f"Error clearing requests by source fields: {e}")
            return 0

    def delete_from_answer(self, requester_cm_id: int, source_field: str, year: int) -> int:
        """Delete every request made from one camper's answer to one question, in any session.

        One typed in by hand stays, on its own or when staff merged it into another. Behind one the sync itself
        put in front of it, it comes back when that one goes (isHandMadeBunkRequest in
        pocketbase/sync/bunk_requests.go). Raises when a request cannot be read or deleted.

        Returns:
            Number of requests deleted
        """
        requests = self.pb.collection("bunk_requests")
        rows = requests.get_full_list(
            query_params={
                "filter": f"requester_id = {int(requester_cm_id)} && year = {int(year)}"
                f" && source_field = '{pb_escape(source_field)}'"
            }
        )
        deleted = 0
        for row in rows:
            if SourceField.MANUAL in (getattr(row, "source_fields", None) or []) and not self._keeps_typed_in_apart(
                row
            ):
                continue
            requests.delete(row.id)
            deleted += 1
        self._let_waiting_ages_go(requester_cm_id, source_field, year, answer_changed=True)
        return deleted

    def _let_waiting_ages_go(
        self,
        requester_cm_id: int,
        source_field: str,
        year: int,
        session_cm_ids: list[int] | None = None,
        *,
        answer_changed: bool,
    ) -> None:
        """The requests from this answer are gone, so an older or younger that waited because of it is resolved again.

        What the family says there now is compared when its own request is saved (settle_age_answers). A dropdown
        answer that changed also leaves the requests it was merged into. One set aside because the camper changed
        session no longer waits if they come back. The import does the same for an answer the family emptied
        (letWaitingAgesGo in pocketbase/sync/bunk_requests.go).

        Args:
            session_cm_ids: The sessions whose requests are gone, when not all of them are
        """
        if source_field not in AGE_ANSWERS:
            return
        for row in self._age_requests(requester_cm_id, year, session_cm_ids):
            if self._is_staff_work(row):
                continue
            resolved = {"status": RequestStatus.RESOLVED.value, "disposition_reason": DIRECTIONAL_PREFERENCE}
            changes: dict[str, Any] = {}
            metadata = self._metadata(row)
            if answer_changed and source_field == SourceField.SOCIALIZE_WITH:
                sources = metadata.get("merged_sources") or []
                left = [source for source in sources if source.get("source_field") != source_field]
                if len(left) < len(sources):
                    changes["metadata"] = metadata = {**metadata, "merged_sources": left}
            before = metadata.get(SESSION_MOVE_KEY) or {}
            if before.get("disposition_reason") == FORM_AND_DROPDOWN_DISAGREE:
                changes["metadata"] = {**metadata, SESSION_MOVE_KEY: {**before, **resolved}}
            # One that waits for another reason (staff declined the same) keeps waiting.
            now = (row.status, row.disposition_reason)
            if row.age_preference_target and now == (RequestStatus.PENDING.value, FORM_AND_DROPDOWN_DISAGREE):
                changes |= resolved
            if changes:
                self.pb.collection("bunk_requests").update(row.id, changes)

    def settle_age_answers(
        self, requester_cm_id: int, year: int, session_cm_id: int, new: set[str]
    ) -> dict[str, tuple[RequestStatus, str]]:
        """Compare the older or younger the form's text asks for with the dropdown's, on the requests as stored.

        When they disagree both requests wait for staff, and when they agree both are resolved again. A request staff
        worked on is never changed, and the other one then only when it was made just now: the same words read again
        do not ask staff a second time. Also for two answers read in one run.
        Raises when a request cannot be read or saved.

        Args:
            new: The source fields of the requests this run made

        Returns:
            The status and reason of each request that changed, by source field
        """
        by_field = {row.source_field: row for row in self._age_requests(requester_cm_id, year, [session_cm_id])}
        form, (dropdown, dropdown_asks) = by_field.pop(SourceField.BUNK_REQUEST_FORM, None), self._dropdown(by_field)
        pair = [row for row in (form, dropdown) if row and not row.merged_into]
        if len(pair) < 2 or any(row.status == RequestStatus.DECLINED.value for row in pair):
            return {}

        asks = form.age_preference_target
        now = (RequestStatus.RESOLVED, DIRECTIONAL_PREFERENCE)
        if asks and dropdown_asks and asks != dropdown_asks:
            now = (RequestStatus.PENDING, FORM_AND_DROPDOWN_DISAGREE)
        staffs = [row for row in pair if self._is_staff_work(row)]
        changed: dict[str, tuple[RequestStatus, str]] = {}
        for row in pair:
            if row in staffs or (staffs and row.source_field not in new):
                continue
            if row.age_preference_target and (row.status, row.disposition_reason) != (now[0].value, now[1]):
                self.pb.collection("bunk_requests").update(
                    row.id, {"status": now[0].value, "disposition_reason": now[1]}
                )
                changed[row.source_field] = now
        return changed

    def from_staffs_field(self, requester_cm_id: int, year: int) -> list[tuple[int, str, str]]:
        """Each request made from staff's "not bunk with" answer on the camper: its session, the name it was made for,
        and what it stands for if it was kept for staff (KEPT_FOR_STAFF), else "".

        The name is the one from the answer, also after staff said who was meant. Also one staff merged into another.
        Raises when they cannot be read.
        """
        rows: list[Any] = self.pb.collection("bunk_requests").get_full_list(
            query_params={
                "filter": f"requester_id = {int(requester_cm_id)} && year = {int(year)}"
                f" && source_field = '{pb_escape(SourceField.STAFF_NOT_BUNK_WITH)}'"
            },
        )
        stored = ((row.session_id, self._metadata(row)) for row in rows)
        return [(session, str(d.get("target_name") or ""), str(d.get(KEPT_FOR_STAFF) or "")) for session, d in stored]

    def _age_requests(self, requester_cm_id: int, year: int, session_cm_ids: list[int] | None = None) -> list[Any]:
        sessions = " || ".join(f"session_id = {int(session)}" for session in session_cm_ids or [])
        in_session = f" && ({sessions})" if sessions else ""
        rows: list[Any] = self.pb.collection("bunk_requests").get_full_list(
            query_params={
                "filter": f"requester_id = {int(requester_cm_id)} && year = {int(year)}{in_session}"
                f" && request_type = '{pb_escape(RequestType.AGE_PREFERENCE.value)}'"
            }
        )
        return rows

    def _dropdown(self, by_field: dict[str, Any]) -> tuple[Any, str]:
        """The request that holds the dropdown's answer, and what it asks for: its own, or else the staff note's it
        was merged into."""
        own = by_field.get(SourceField.SOCIALIZE_WITH)
        if own and not (own.merged_into and self._metadata(own).get(JOINED_INTO) == own.merged_into):
            return own, str(own.age_preference_target)
        for row in by_field.values():
            for source in self._metadata(row).get("merged_sources") or []:
                if source.get("source_field") == SourceField.SOCIALIZE_WITH:
                    return row, str(source.get("age_preference") or "")
        return None, ""

    def _keeps_typed_in_apart(self, row: Any) -> bool:
        """Whether the sync put this one in front of a request typed in by hand, which still has its own row."""
        metadata = self._metadata(row)
        joined = {source.get("source_field") for source in metadata.get("merged_sources") or []}
        return row.source_field != SourceField.MANUAL and SourceField.MANUAL in joined and "merged_from" not in metadata

    def _is_staff_work(self, row: Any) -> bool:
        """Whether staff edited, made, merged or split the request by hand (isStaffWork in
        pocketbase/sync/reconcile_request_lifecycle.go, and a split). One the sync itself hid behind another is not."""
        metadata = self._metadata(row)
        return bool(
            row.staff_touched
            or (row.merged_into and metadata.get(JOINED_INTO) != row.merged_into)
            or row.source_field == SourceField.MANUAL
            or SourceField.MANUAL in (self._string_list(row.source_fields) or [])
            or "merged_from" in metadata
            or SPLIT_APART in metadata
        )

    @staticmethod
    def _metadata(row: Any) -> dict[str, Any]:
        """The metadata column of a stored row: PocketBase hands it back decoded, older rows as text."""
        value = getattr(row, "metadata", None)
        if isinstance(value, str) and value:
            try:
                value = json.loads(value)
            except json.JSONDecodeError:
                logger.warning(f"Error parsing metadata for request {row.id}")
        return value if isinstance(value, dict) else {}

    def _map_to_db(self, request: BunkRequest) -> dict[str, Any]:
        """Map BunkRequest model to database format

        Note: Field names match current PocketBase schema (post-migration):
        - requester_id (not requester_person_id)
        - requestee_id (not requested_person_id)
        - session_id (still a direct number field with CM ID)
        """
        data: dict[str, Any] = {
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

        if request.source_fields:
            data["source_fields"] = request.source_fields
        if request.merged_into:
            data["merged_into"] = request.merged_into
        if request.staff_touched:
            data["staff_touched"] = True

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

    # The three below build one write each and send nothing. A merge or a split sends all of its writes together
    # with `send_batch`, so it saves everything or nothing (api/routers/requests.py).

    @staticmethod
    def absorb_write(request: BunkRequest, merged_into_id: str) -> BatchRequest:
        """Hide a request behind the one it was merged into. The row keeps all its data, so a split can bring it back.

        But for the mark of an earlier split: staff put the two together again.
        """
        body: dict[str, Any] = {"merged_into": merged_into_id}
        if SPLIT_APART in request.metadata:
            body["metadata"] = {key: value for key, value in request.metadata.items() if key != SPLIT_APART}
        return BatchRequest.update("bunk_requests", str(request.id), body)

    @staticmethod
    def restore_write(request: BunkRequest) -> BatchRequest:
        """Bring a merged-away request back, as it was. Marked, so the sync does not join it again."""
        metadata = {key: value for key, value in request.metadata.items() if key != JOINED_INTO}
        return BatchRequest.update(
            "bunk_requests", str(request.id), {"merged_into": "", "metadata": {**metadata, SPLIT_APART: True}}
        )

    @staticmethod
    def split_write(request: BunkRequest, was: BunkRequest, source_field: str) -> BatchRequest:
        """Update the request a split leaves in place: what it gave back, and the source that counts now."""
        body = {**RequestRepository.joined_changes(request, was), "source_field": source_field}
        return BatchRequest.update("bunk_requests", str(was.id), {**body, "source_fields": request.source_fields})

    @staticmethod
    def kept_request_write(
        record_id: str,
        *,
        source_fields: list[str],
        metadata: dict[str, Any] | None = None,
        confidence_score: float | None = None,
        source_field: str | None = None,
        staff_changes: dict[str, str] | None = None,
    ) -> BatchRequest:
        """Update the request a merge or a split leaves in place. What is not given stays as it is.

        Args:
            record_id: PocketBase record ID of the kept request
            source_fields: Every source field that now contributes to it
            metadata: The whole metadata dict to store
            confidence_score: The highest score of the merged requests
            source_field: The source that counts
            staff_changes: What staff changed about the request itself (its type, its status). Marks the row
                `staff_touched`, as an edit in the review table does.
        """
        body: dict[str, Any] = {"source_fields": source_fields}
        if metadata is not None:
            body["metadata"] = metadata
        if confidence_score is not None:
            body["confidence_score"] = confidence_score
        if source_field is not None:
            body["source_field"] = source_field
        if staff_changes:
            body |= {**staff_changes, "staff_touched": True}
        return BatchRequest.update("bunk_requests", record_id, body)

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
            rows = self.pb.collection("bunk_requests").get_full_list(
                batch=PB_PAGE_SIZE, query_params={"filter": f'merged_into = "{pb_escape(kept_request_id)}"'}
            )
            return [self._map_from_db(row) for row in rows]
        except Exception as e:
            logger.warning(f"Error getting merged requests for {kept_request_id}: {e}")
            return []

    @staticmethod
    def _string_list(value: Any) -> list[str] | None:
        """A JSON column holding a list of strings: PocketBase hands it back decoded, older rows as text."""
        if isinstance(value, str):
            try:
                value = json.loads(value)
            except json.JSONDecodeError:
                return [value] if value else None
        return [str(item) for item in value] if isinstance(value, list) else None

    def _map_from_db(self, db_record: Any) -> BunkRequest:
        """Map database record to BunkRequest model

        Note: Field names match current PocketBase schema (post-migration):
        - requester_id (not requester_person_id)
        - requestee_id (not requested_person_id)
        """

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
            confidence_score=get_field(db_record, "confidence_score") or 0.0,
            source_field=get_field(db_record, "source_field"),
            csv_position=get_field(db_record, "csv_position"),
            year=get_field(db_record, "year"),
            status=RequestStatus(get_field(db_record, "status")),
            disposition_reason=get_field(db_record, "disposition_reason") or "",
            metadata=self._metadata(db_record),
            id=get_field(db_record, "id"),  # PocketBase record ID for updates
            source_fields=self._string_list(get_field(db_record, "source_fields")),
            merged_into=get_field(db_record, "merged_into") or None,
            staff_touched=bool(get_field(db_record, "staff_touched", False)),
        )

        return request
