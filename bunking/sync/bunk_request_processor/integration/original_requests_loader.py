"""Original Bunk Requests Loader - Reads from original_bunk_requests table (Go-imported data)

This loader fetches records from the original_bunk_requests table that need processing.
Change detection is hash-based: Go sync computes content_hash (MD5) and clears 'processed'
when content actually changes, so Python only needs to filter for processed = ''.

The original_bunk_requests table structure (from Go import):
- id: PocketBase ID
- requester: relation to persons table
- year: camp year
- field: select (bunk_with, not_bunk_with, bunking_notes, internal_notes, socialize_with)
- content: raw text from CSV
- content_hash: MD5 hash of content for change detection
- content_changed: the text changed since the requests made from it were written, so they are replaced
- processed: timestamp of last processing (empty if needs processing)
- created: auto timestamp
- updated: auto timestamp"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any

from pocketbase.errors import ClientResponseError

from api.utils.pb_filters import pb_escape
from api.utils.retired import LIVE_FILTER
from api.utils.session_metrics import get_person_from_expand, get_session_from_expand
from bunking.logging_config import get_logger
from pocketbase import PocketBase

if TYPE_CHECKING:
    from ..data.pocketbase_wrapper import PocketBaseWrapper

from ..data.repositories.session_repository import SessionRepository
from ..shared.constants import (
    AI_PROCESSING_FIELDS,
    ALL_PROCESSING_FIELDS,
)

logger = get_logger(__name__)


@dataclass
class OriginalRequest:
    """A single request record from original_bunk_requests table.
    One record = one person + one field type.
    """

    id: str  # PocketBase record ID
    _requester_ref: str  # PocketBase relation ref (internal, not for relationships)
    requester_cm_id: int  # CampMinder person ID
    first_name: str
    last_name: str
    preferred_name: str | None
    grade: int | None
    year: int
    field: str  # bunk_with, not_bunk_with, etc.
    content: str  # Raw text to process
    processed: datetime | None  # Last processed timestamp
    created: datetime
    updated: datetime
    school: str | None = None
    content_hash: str = ""
    content_changed: bool = False  # replace the requests made from the old text

    @property
    def source_field(self) -> str:
        """Source field name — same as self.field (V2 internal name)."""
        return self.field

    @property
    def needs_processing(self) -> bool:
        """Check if this record needs (re)processing"""
        if self.processed is None:
            return True
        return self.updated > self.processed

    def to_orchestrator_format(self, session_cm_id: int) -> dict[str, Any]:
        """Convert to the format expected by RequestOrchestrator.

        Args:
            session_cm_id: Session CM ID for this person

        Returns:
            Dict in orchestrator's expected format
        """
        return {
            "requester_cm_id": self.requester_cm_id,
            "first_name": self.first_name,
            "last_name": self.last_name,
            "preferred_name": self.preferred_name,
            "Grade": self.grade or 0,
            "year": self.year,
            self.field: self.content,
            # Additional metadata
            "_original_request_id": self.id,
            "_field": self.field,
        }


class OriginalRequestsLoader:
    """Loads records from original_bunk_requests that need AI processing.

    Handles:
    - Fetching unprocessed/updated records
    - Expanding person relations to get requester details
    - Converting to orchestrator format
    - Marking records as processed after completion
    """

    def __init__(self, pb: PocketBase | PocketBaseWrapper, year: int, session_cm_ids: list[int] | None = None):
        """Initialize loader.

        Args:
            pb: Authenticated PocketBase client
            year: Year to process requests for
            session_cm_ids: Optional list of session CM IDs to filter by
        """
        self.pb = pb
        self.year = year
        self.session_cm_ids = session_cm_ids  # Target sessions to process
        self._person_sessions: dict[int, list[int]] = {}  # CM ID -> session CM IDs (current year)
        self._person_previous_year_sessions: dict[int, list[int]] = {}  # CM ID -> session CM IDs (previous year)
        self._loaded_hashes: dict[str, str] = {}  # answer ID -> hash of the text this loader read
        self._answer_campers: dict[str, str] = {}  # answer ID -> the camper whose answer it is (relation ref)
        self._session_names: dict[int, str] = {}  # session CM ID -> name (current year: CampMinder reuses IDs)

        # Session repository for DB-based session queries
        self._session_repo = SessionRepository(pb)

    def for_year(self, year: int) -> OriginalRequestsLoader:
        """A loader for another season, with that season's enrollments loaded."""
        loader = OriginalRequestsLoader(self.pb, year)
        loader.load_persons_cache()
        return loader

    def load_persons_cache(self) -> None:
        """Pre-load session data for the year.

        Loads:
        - _person_sessions: CM ID → session CM IDs (current year, for filtering)
        - _person_previous_year_sessions: CM ID → session CM IDs (for disambiguation)

        Session continuity is a strong signal - kids often return to the same
        session year after year.
        """
        logger.info(f"Loading session data for year {self.year} (with previous year sessions)")
        # A failed read raises, as a failed attendee read below does: an empty set would drop every
        # requester as not enrolled.
        valid_session_ids = self._session_repo.get_valid_bunking_session_ids(self.year, raise_on_error=True)

        try:
            # Get attendees for current AND previous year
            previous_year = self.year - 1
            attendees = self.pb.collection("attendees").get_full_list(
                query_params={
                    "filter": f"(year = {self.year} || year = {previous_year}) && status = 'enrolled' && {LIVE_FILTER}",
                    "expand": "person,session",
                }
            )

            prev_year_count = 0

            for attendee in attendees:
                person = get_person_from_expand(attendee)
                session = get_session_from_expand(attendee)
                attendee_year = attendee.year  # type: ignore[attr-defined]

                if person:
                    cm_id = person.cm_id

                    # Track sessions per person - only valid bunking sessions (from DB)
                    if session:
                        session_cm_id = session.cm_id
                        if session_cm_id in valid_session_ids:
                            if attendee_year == self.year:
                                # Current year sessions
                                self._session_names[session_cm_id] = getattr(session, "name", "")
                                if cm_id not in self._person_sessions:
                                    self._person_sessions[cm_id] = []
                                if session_cm_id not in self._person_sessions[cm_id]:
                                    self._person_sessions[cm_id].append(session_cm_id)
                            elif attendee_year == previous_year:
                                # Previous year sessions - for disambiguation
                                if cm_id not in self._person_previous_year_sessions:
                                    self._person_previous_year_sessions[cm_id] = []
                                if session_cm_id not in self._person_previous_year_sessions[cm_id]:
                                    self._person_previous_year_sessions[cm_id].append(session_cm_id)
                                    prev_year_count += 1

            logger.info(f"Loaded {len(self._person_sessions)} persons with current year sessions")
            if prev_year_count > 0:
                logger.info(
                    f"Loaded {len(self._person_previous_year_sessions)} persons with "
                    f"{prev_year_count} previous year sessions (for disambiguation)"
                )

        except Exception as e:
            logger.error(f"Failed to load persons cache: {e}")
            raise

    def _get_valid_requester_cm_ids(self) -> set[int]:
        """Get CampMinder IDs of persons enrolled in target sessions.

        Returns:
            Set of CM IDs for persons in target sessions
        """
        if not self.session_cm_ids:
            # No session filter - return all persons with sessions
            return set(self._person_sessions.keys())

        valid_cm_ids = set()
        for cm_id, person_sessions in self._person_sessions.items():
            if any(s in self.session_cm_ids for s in person_sessions):
                valid_cm_ids.add(cm_id)

        return valid_cm_ids

    def fetch_requests_needing_processing(
        self, fields: list[str] | None = None, limit: int | None = None
    ) -> list[OriginalRequest]:
        """Fetch original_bunk_requests that need processing.

        When session_cm_ids is specified, filters to only include requests from
        persons enrolled in those sessions BEFORE applying the limit.

        Args:
            fields: Specific fields to fetch (default: AI_PROCESSING_FIELDS)
            limit: Optional limit for testing (applied AFTER session filtering)

        Returns:
            List of OriginalRequest objects
        """
        if fields is None:
            fields = AI_PROCESSING_FIELDS

        # Build filter for fields that need AI processing
        field_conditions = [f"field = '{pb_escape(f)}'" for f in fields]
        field_filter = "(" + " || ".join(field_conditions) + ")"

        # Filter: year matches AND needs processing
        # Change detection is handled by Go sync which:
        # - Computes content_hash (MD5) when importing from CampMinder CSV
        # - Compares hash vs stored hash to detect actual content changes
        # - Clears `processed` field when content changes, triggering reprocessing
        filter_str = f"year = {self.year} && {field_filter} && processed = ''"

        # If session filtering is needed with a limit, we need to handle it specially
        # to ensure the limit applies AFTER session filtering, not before
        apply_session_filter_in_python = bool(self.session_cm_ids and limit)

        if apply_session_filter_in_python:
            # Get valid requester CM IDs for target sessions
            valid_cm_ids = self._get_valid_requester_cm_ids()

            if len(valid_cm_ids) == 0:
                logger.warning(f"No persons found in target sessions {self.session_cm_ids}")
                return []

            # If small number of valid IDs, add to filter directly (more efficient)
            # Use requester.cm_id to filter by relation field - no PB IDs needed
            if len(valid_cm_ids) <= 50:
                id_conditions = [f"requester.cm_id = {cm_id}" for cm_id in valid_cm_ids]
                requester_filter = "(" + " || ".join(id_conditions) + ")"
                filter_str = f"{filter_str} && {requester_filter}"
                logger.info(f"Added session filter for {len(valid_cm_ids)} persons to query")
                apply_session_filter_in_python = False  # No need for Python filtering

        logger.info(f"Fetching requests with filter: {filter_str}")

        try:
            # Fetch with expand on requester relation
            # When session filtering in Python, fetch all then filter+limit
            if limit and not apply_session_filter_in_python:
                records = self.pb.collection("original_bunk_requests").get_list(
                    page=1,
                    per_page=limit,
                    query_params={"filter": filter_str, "expand": "requester", "sort": "-updated"},
                )
                items = records.items
            else:
                items = self.pb.collection("original_bunk_requests").get_full_list(
                    query_params={"filter": filter_str, "expand": "requester", "sort": "-updated"}
                )

            logger.info(f"Found {len(items)} records needing processing")

            # Convert to OriginalRequest objects
            requests = []
            for record in items:
                orig_req = self._parse_record(record)
                if orig_req:
                    requests.append(orig_req)

            # Apply session filtering in Python if we have many valid IDs
            if apply_session_filter_in_python:
                valid_cm_ids = self._get_valid_requester_cm_ids()
                before_count = len(requests)
                requests = [r for r in requests if r.requester_cm_id in valid_cm_ids]
                logger.info(
                    f"Session filter: {before_count} -> {len(requests)} requests "
                    f"(target sessions: {self.session_cm_ids})"
                )

                # Apply limit after session filtering
                if limit and len(requests) > limit:
                    requests = requests[:limit]
                    logger.info(f"Applied limit: {limit} requests")

            return requests

        except Exception as e:
            logger.error(f"Failed to fetch requests: {e}")
            raise

    def count_already_processed(self, fields: list[str] | None = None) -> int:
        """Count records that are already processed for the given scope.

        This provides visibility into how many records were skipped because
        they were already processed, separate from the "needs processing" query.

        Args:
            fields: Specific fields to count (default: AI_PROCESSING_FIELDS)

        Returns:
            Count of already processed records for the scope
        """
        if fields is None:
            fields = AI_PROCESSING_FIELDS

        # Build filter for specified fields
        field_conditions = [f"field = '{pb_escape(f)}'" for f in fields]
        field_filter = "(" + " || ".join(field_conditions) + ")"

        # Filter: year matches AND already processed (non-empty processed field)
        filter_str = f"year = {self.year} && {field_filter} && processed != ''"

        try:
            # Just get the count, no need for full records
            records = self.pb.collection("original_bunk_requests").get_full_list(
                query_params={"filter": filter_str, "fields": "id"}
            )

            count = len(records)
            logger.debug(f"Found {count} already processed records for fields {fields}")
            return count

        except Exception as e:
            logger.warning(f"Failed to count already processed records: {e}")
            return 0

    def _parse_record(self, record: Any) -> OriginalRequest | None:
        """Parse a PocketBase record into OriginalRequest"""
        try:
            # Get requester from expand (always included in fetch query)
            requester_ref = record.requester  # PB relation value (internal use only)

            if hasattr(record, "expand") and record.expand and "requester" in record.expand:
                person = record.expand["requester"]
                person_data = {
                    "cm_id": person.cm_id,
                    "first_name": person.first_name,
                    "last_name": person.last_name,
                    "preferred_name": getattr(person, "preferred_name", None),
                    "grade": getattr(person, "grade", None),
                    # The cleaned name first, as the campers in the AI's list carry it (person_repository.py)
                    "school": getattr(person, "normalized_school", None) or getattr(person, "school", None),
                }
            else:
                # expand: requester is always included - if missing, something is wrong
                logger.warning(f"Missing expand data for requester ref {requester_ref}")
                return None

            # Parse timestamps (PocketBase client may return datetime or string)
            def parse_timestamp(val: Any) -> datetime | None:
                if val is None or val == "":
                    return None
                if isinstance(val, datetime):
                    return val
                if isinstance(val, str):
                    try:
                        return datetime.fromisoformat(val)
                    except ValueError, TypeError:
                        return None
                return None

            processed = parse_timestamp(record.processed)
            created = parse_timestamp(record.created) or datetime.now(tz=UTC)
            updated = parse_timestamp(record.updated) or datetime.now(tz=UTC)

            # Ensure proper type conversion (PocketBase may return strings)
            cm_id = person_data["cm_id"]
            if isinstance(cm_id, str):
                cm_id = int(cm_id)

            grade = person_data.get("grade")
            if isinstance(grade, str):
                grade = int(grade) if grade else None

            year = record.year
            if isinstance(year, str):
                year = int(year)

            content_hash = getattr(record, "content_hash", None) or ""
            self._loaded_hashes[record.id] = content_hash
            self._answer_campers[record.id] = requester_ref

            return OriginalRequest(
                id=record.id,
                _requester_ref=requester_ref,
                requester_cm_id=cm_id,
                first_name=person_data["first_name"],
                last_name=person_data["last_name"],
                preferred_name=person_data.get("preferred_name"),
                grade=grade,
                year=year,
                field=record.field,
                content=record.content,
                processed=processed,
                created=created,
                updated=updated,
                school=person_data["school"] or None,
                content_hash=content_hash,
                content_changed=getattr(record, "content_changed", False) is True,
            )

        except Exception as e:
            logger.error(f"Failed to parse record {record.id}: {e}")
            return None

    def get_session_for_person(self, cm_id: int) -> int | None:
        """Get the primary session CM ID for a person"""
        sessions = self._person_sessions.get(cm_id, [])
        return sessions[0] if sessions else None

    def get_all_sessions_for_person(self, cm_id: int) -> list[int]:
        """Get all session CM IDs for a person"""
        return self._person_sessions.get(cm_id, [])

    def get_previous_year_session(self, cm_id: int) -> int | None:
        """Get the session a person attended in the previous year.

        Used for session-based disambiguation when resolving names like
        "Sarah from last year" - prioritizes Sarahs who were in the same
        session as the requester last year.

        Args:
            cm_id: Person's CampMinder ID

        Returns:
            Session CM ID from previous year, or None if not found
        """
        sessions = self._person_previous_year_sessions.get(cm_id, [])
        return sessions[0] if sessions else None

    def convert_to_orchestrator_input(self, requests: list[OriginalRequest]) -> list[dict[str, Any]]:
        """Convert OriginalRequest objects to orchestrator input format.

        Groups requests by person and builds the row format expected
        by the orchestrator.

        Args:
            requests: List of OriginalRequest objects

        Returns:
            List of dicts in orchestrator format
        """
        # Group by person to handle multiple fields per person
        by_person: dict[int, list[OriginalRequest]] = {}
        for req in requests:
            if req.requester_cm_id not in by_person:
                by_person[req.requester_cm_id] = []
            by_person[req.requester_cm_id].append(req)

        result = []
        skipped_wrong_session = 0
        for cm_id, person_requests in by_person.items():
            person_sessions = self.get_all_sessions_for_person(cm_id)
            if not person_sessions:
                logger.warning(f"No bunking session found for person {cm_id}, skipping")
                continue

            # Find first matching target session (or use first session if no filter)
            if self.session_cm_ids:
                matching = [s for s in person_sessions if s in self.session_cm_ids]
                if not matching:
                    skipped_wrong_session += 1
                    continue
                session_cm_id = matching[0]
            else:
                session_cm_id = person_sessions[0]

            result.append(self.build_row(person_requests, session_cm_id))

        if skipped_wrong_session > 0:
            logger.info(f"Skipped {skipped_wrong_session} persons not in target sessions {self.session_cm_ids}")

        # Count actual requests included (not skipped)
        included_request_count = sum(len(row.get("_original_request_ids", {})) for row in result)
        logger.info(
            f"Converted {included_request_count} requests to {len(result)} orchestrator rows (from {len(requests)} total)"
        )
        return result

    def build_row(self, person_requests: list[OriginalRequest], session_cm_id: int) -> dict[str, Any]:
        """One camper's orchestrator row. The debug screens build theirs here too, so both send the AI the same."""
        first_req = person_requests[0]
        row: dict[str, Any] = {
            "requester_cm_id": first_req.requester_cm_id,
            "first_name": first_req.first_name,
            "last_name": first_req.last_name,
            "preferred_name": first_req.preferred_name,
            "Grade": first_req.grade or 0,
            "year": first_req.year,
            "session_cm_id": session_cm_id,
            # For the matching step (Phase 3) alone. "school" and "Session" are not used for these: Phase 1
            # reads those keys, and its prompt would change with them. By id, because the orchestrator picks
            # its own session for a camper in two.
            "requester_school": first_req.school,
            "session_names": self._session_names,
            # Track original request IDs for marking processed
            "_original_request_ids": {},
            # Fields whose old requests go before the new ones are saved, and which the trace calls changed
            "_changed_fields": [r.field for r in person_requests if r.content_changed],
        }

        # Add each field's content
        for req in person_requests:
            row[req.field] = req.content
            row["_original_request_ids"][req.field] = req.id

        return row

    def mark_as_processed(self, request_ids: list[str]) -> int:
        """Mark original_bunk_requests as processed.

        A run takes minutes, and an upload can store a new text meanwhile. An answer whose text is no longer
        the one this loader read stays unprocessed, so the next run reads the new one. So do the camper's other
        answers: one that asked for the same thing shares the request this run saved, which goes when the next
        run (or import) replaces the changed answer's requests. Read again, they keep what is already theirs.

        Args:
            request_ids: List of PocketBase record IDs to mark

        Returns:
            Number of records successfully marked
        """
        if not request_ids:
            return 0

        success_count = 0
        now = datetime.now(tz=UTC).isoformat()

        answers = self.pb.collection("original_bunk_requests")
        unread: set[str] = set()  # campers with an answer whose new text this run did not read
        settled: list[str] = []
        for req_id in request_ids:
            read = self._loaded_hashes.get(req_id)
            try:
                if read is None or (getattr(answers.get_one(req_id), "content_hash", None) or "") == read:
                    settled.append(req_id)
                    continue
                logger.info(f"Answer {req_id} changed while it was being read; leaving it for the next run")
            except ClientResponseError as e:
                if e.status != 404:
                    logger.error(f"Failed to mark {req_id} as processed: {e}")
                    continue
                logger.info(f"Answer {req_id} was removed while it was being read")
            except Exception as e:
                logger.error(f"Failed to mark {req_id} as processed: {e}")
                continue
            unread.add(self._answer_campers[req_id])

        for req_id in settled:
            if self._answer_campers.get(req_id) in unread:
                continue
            try:
                answers.update(req_id, {"processed": now, "content_changed": False})
                success_count += 1
            except Exception as e:
                logger.error(f"Failed to mark {req_id} as processed: {e}")

        logger.info(f"Marked {success_count}/{len(request_ids)} records as processed")
        return success_count

    def mark_row_as_processed(self, row: dict[str, Any]) -> int:
        """Mark all original_bunk_requests associated with an orchestrator row as processed.

        Args:
            row: Orchestrator row with _original_request_ids metadata

        Returns:
            Number of records marked
        """
        request_ids = row.get("_original_request_ids", {})
        if not request_ids:
            return 0

        return self.mark_as_processed(list(request_ids.values()))

    def clear_processed_flags(self, fields: list[str] | None = None, limit: int | None = None) -> int:
        """Clear processed flags to force reprocessing.

        Filters: year, processed != '', source fields, session (via person enrollment).
        Limit is applied after all filtering — clears at most `limit` matching records.

        Args:
            fields: Source fields to clear (default: ALL_PROCESSING_FIELDS)
            limit: Max records to clear (applied after all filtering)

        Returns:
            Number of records cleared
        """
        if fields is None:
            fields = ALL_PROCESSING_FIELDS

        # Build base filter: year + processed + source fields
        field_conditions = [f"field = '{pb_escape(f)}'" for f in fields]
        field_filter = "(" + " || ".join(field_conditions) + ")"
        filter_str = f"year = {self.year} && processed != '' && {field_filter}"

        # Determine session filter strategy
        need_python_session_filter = False
        if self.session_cm_ids:
            valid_cm_ids = self._get_valid_requester_cm_ids()
            if len(valid_cm_ids) == 0:
                logger.warning(f"No persons in target sessions {self.session_cm_ids}")
                return 0
            if len(valid_cm_ids) <= 50:
                # Small set: add to PocketBase filter directly
                id_conditions = [f"requester.cm_id = {cm_id}" for cm_id in valid_cm_ids]
                filter_str = f"{filter_str} && ({' || '.join(id_conditions)})"
            else:
                # Large set: filter in Python after fetch
                need_python_session_filter = True

        logger.info(f"Clearing processed flags with filter: {filter_str}")

        # Fetch records — single fetch, strategy depends on filters
        if need_python_session_filter:
            # Must fetch all to filter in Python, include expand for cm_id check
            items = self.pb.collection("original_bunk_requests").get_full_list(
                query_params={"filter": filter_str, "sort": "-updated", "expand": "requester"}
            )
            # Filter to persons in target sessions
            items = [
                r
                for r in items
                if hasattr(r, "expand") and r.expand.get("requester") and r.expand["requester"].cm_id in valid_cm_ids
            ]
        elif limit:
            # No Python filtering needed, limit at DB level
            result = self.pb.collection("original_bunk_requests").get_list(
                page=1,
                per_page=limit,
                query_params={"filter": filter_str, "sort": "-updated"},
            )
            items = result.items
        else:
            # No Python filtering, no limit — fetch all
            items = self.pb.collection("original_bunk_requests").get_full_list(
                query_params={"filter": filter_str, "sort": "-updated"}
            )

        # Apply limit after Python-side filtering (when applicable)
        if limit and len(items) > limit:
            items = items[:limit]

        # Clear processed field on each record
        cleared = 0
        for record in items:
            try:
                self.pb.collection("original_bunk_requests").update(record.id, {"processed": ""})
                cleared += 1
            except Exception as e:
                logger.error(f"Failed to clear processed flag for {record.id}: {e}")

        logger.info(f"Cleared {cleared} processed flags (matched {len(items)} records)")
        return cleared

    def load_by_ids(self, record_ids: list[str]) -> list[OriginalRequest]:
        """Load original_bunk_requests by PocketBase record IDs.

        Used by debug service to load specific records for parsing.

        Args:
            record_ids: List of PocketBase record IDs

        Returns:
            List of OriginalRequest objects
        """
        if not record_ids:
            return []

        # Build filter for specific IDs
        id_conditions = [f'id = "{pb_escape(rid)}"' for rid in record_ids]
        filter_str = "(" + " || ".join(id_conditions) + ")"

        try:
            items = self.pb.collection("original_bunk_requests").get_full_list(
                query_params={"filter": filter_str, "expand": "requester"}
            )

            requests = []
            for record in items:
                orig_req = self._parse_record(record)
                if orig_req:
                    requests.append(orig_req)

            return requests
        except Exception as e:
            logger.error(f"Failed to load requests by IDs: {e}")
            return []

    def load_by_filter(
        self,
        session_cm_id: int | list[int] | None = None,
        source_field: str | None = None,
        limit: int = 50,
    ) -> list[OriginalRequest]:
        """Load original_bunk_requests by filter criteria.

        Used by debug service to load records matching certain criteria.

        Args:
            session_cm_id: Optional session CM ID(s) to filter by. Can be single ID or list.
            source_field: Optional source field to filter by (bunk_with, etc.)
            limit: Maximum number of records to return

        Returns:
            List of OriginalRequest objects
        """
        # Build filter
        filters = [f"year = {self.year}"]

        if source_field:
            filters.append(f'field = "{pb_escape(source_field)}"')

        # Session filtering requires joining through person enrollment
        # For simplicity, we filter in Python after loading
        filter_str = " && ".join(filters)

        try:
            if limit:
                result = self.pb.collection("original_bunk_requests").get_list(
                    page=1,
                    per_page=limit * 2,  # Fetch extra in case we filter some out
                    query_params={"filter": filter_str, "expand": "requester", "sort": "-updated"},
                )
                items = result.items
            else:
                items = self.pb.collection("original_bunk_requests").get_full_list(
                    query_params={"filter": filter_str, "expand": "requester", "sort": "-updated"}
                )

            # Normalize session_cm_id to a set for efficient lookup
            session_cm_ids: set[int] | None = None
            if session_cm_id is not None:
                if isinstance(session_cm_id, list):
                    session_cm_ids = set(session_cm_id)
                else:
                    session_cm_ids = {session_cm_id}

            requests = []
            for record in items:
                orig_req = self._parse_record(record)
                if orig_req:
                    # Apply session filter if specified
                    if session_cm_ids:
                        person_sessions = self.get_all_sessions_for_person(orig_req.requester_cm_id)
                        # Check if any of the person's sessions match our filter
                        if not session_cm_ids.intersection(person_sessions):
                            continue

                    requests.append(orig_req)

                    if limit and len(requests) >= limit:
                        break

            return requests
        except Exception as e:
            logger.error(f"Failed to load requests by filter: {e}")
            return []
