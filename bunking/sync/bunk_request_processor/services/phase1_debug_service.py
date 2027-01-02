"""Phase 1 Debug Service - Isolated Phase 1 parsing for debug UI.

This service wraps Phase1ParseService to enable:
- Running Phase 1 parsing in isolation (no Phase 2/3)
- Storing results in debug_parse_results collection
- Caching with optional force_reparse
- Token tracking for prompt iteration
"""

from __future__ import annotations

import time
from itertools import batched
from typing import TYPE_CHECKING, Any

from bunking.logging_config import get_logger

from ..core.models import ParseRequest, ParseResult, RequestType
from ..integration.batch_processor import MAX_BATCH_SIZE, MAX_CONCURRENT_BATCHES
from ..integration.original_requests_loader import OriginalRequest, OriginalRequestsLoader

if TYPE_CHECKING:
    from ..data.repositories.debug_parse_repository import DebugParseRepository
    from .phase1_parse_service import Phase1ParseService

logger = get_logger(__name__)

# How many answers are read before their results are saved: what a restart can cost. About as many as the AI step
# takes on at once, so that little time is lost between two parts. Each part waits out its own retries, though: an AI
# that fails now and then costs a long run up to 2.5 minutes a part.
ANSWERS_PER_PART = MAX_BATCH_SIZE * MAX_CONCURRENT_BATCHES

# The answers of each run that goes on now. In memory: the API is one process, and a run ends with it.
_runs: list[list[str]] = []


def answers_being_read() -> list[str]:
    """The answers of the runs that go on now, once each. A run goes on after the browser that asked for it is gone."""
    return sorted({answer_id for run in _runs for answer_id in run})


class Phase1DebugService:
    """Service for isolated Phase 1 parsing for debugging."""

    def __init__(
        self,
        debug_repo: DebugParseRepository,
        original_requests_loader: OriginalRequestsLoader,
        phase1_service: Phase1ParseService,
        prompt_version: str | None = None,
    ) -> None:
        """Initialize the debug service.

        Args:
            debug_repo: Repository for storing debug results
            original_requests_loader: Loader for original_bunk_requests
            phase1_service: Phase 1 parsing service
            prompt_version: Version string to track which prompt was used
        """
        self.debug_repo = debug_repo
        self.original_requests_loader = original_requests_loader
        self.phase1_service = phase1_service
        self.prompt_version = prompt_version or "unknown"
        self._season_loaders: dict[int, OriginalRequestsLoader] = {}

    def _season_loader(self, year: int) -> OriginalRequestsLoader:
        """The loader for the season an answer belongs to, so a re-parse sends that season's session."""
        if year not in self._season_loaders:
            self._season_loaders[year] = self.original_requests_loader.for_year(year)
        return self._season_loaders[year]

    async def parse_selected_records(
        self, original_request_ids: list[str], force_reparse: bool = False
    ) -> list[dict[str, Any]]:
        """Parse selected original_bunk_requests records with Phase 1 only.

        In parts, each saved before the next is read. An old result goes only when its new one is saved, and a good
        one stays when the new read failed. When a whole part fails, the rest is not read.

        Args:
            original_request_ids: List of original_bunk_requests PocketBase IDs
            force_reparse: If True, ignore cache and reparse

        Returns:
            List of formatted debug results. One that failed, or could not be saved, is not valid.
        """
        _runs.append(original_request_ids)
        try:
            return await self._parse_records(original_request_ids, force_reparse)
        finally:
            _runs.remove(original_request_ids)

    async def _parse_records(self, original_request_ids: list[str], force_reparse: bool) -> list[dict[str, Any]]:
        if not original_request_ids:
            return []

        results: list[dict[str, Any]] = []
        to_parse_ids: list[str] = []

        # Check cache for each request
        for orig_id in original_request_ids:
            if not force_reparse:
                cached = self.debug_repo.get_by_original_request(orig_id)
                if cached:
                    results.append(cached)
                    continue

            # Need to parse this one
            to_parse_ids.append(orig_id)

        if not to_parse_ids:
            return results

        # Load original requests
        original_records = self.original_requests_loader.load_by_ids(to_parse_ids)

        if not original_records:
            logger.warning(f"No original records found for IDs: {to_parse_ids}")
            return results

        # Before anything is read, and outside the conversion's own catch: a failed read must not look like an
        # answer with nothing in it
        for year in {orig.year for orig in original_records}:
            self._season_loader(year)

        to_parse = [(orig, req) for orig in original_records if (req := self._convert_to_parse_request(orig))]

        for part in batched(to_parse, ANSWERS_PER_PART, strict=False):
            start_time = time.time()
            parse_results = await self.phase1_service.batch_parse([req for _, req in part])
            each_ms = int((time.time() - start_time) * 1000) // len(part)

            read = [
                self._save(orig.id, parse_result, each_ms, replace=force_reparse)
                for (orig, _), parse_result in zip(part, parse_results, strict=False)
            ]
            results.extend(read)

            if not any(result["is_valid"] for result in read):
                # The AI or PocketBase is away: every further part would wait out its retries too
                logger.warning(f"None of {len(part)} answers could be read and saved, so the rest is not read")
                break

        return results

    def _save(
        self, original_id: str, parse_result: ParseResult, processing_time_ms: int, replace: bool
    ) -> dict[str, Any]:
        """Save one result, in place of the old ones when `replace`. A failed read never takes a good one's place."""
        formatted = self._format_parse_result(parse_result, original_id)
        formatted["processing_time_ms"] = processing_time_ms

        if replace and not formatted["is_valid"] and self._may_have_good_result(original_id):
            return formatted

        saved_id = self.debug_repo.save_result(
            {
                "original_request_id": original_id,
                "session_id": None,  # a session's results are found through the camper, who can be in two
                "parsed_intents": formatted["parsed_intents"],
                "ai_raw_response": parse_result.metadata.get("ai_raw_response"),
                "token_count": formatted.get("token_count"),
                "prompt_version": self.prompt_version,
                "processing_time_ms": formatted["processing_time_ms"],
                "is_valid": formatted["is_valid"],
                "error_message": formatted.get("error_message"),
            }
        )
        if not saved_id:
            return formatted | {
                "is_valid": False,
                "error_message": formatted["error_message"] or "The result could not be saved",
            }

        if replace:
            try:
                self.debug_repo.delete_by_original_request(original_id, keep=saved_id)
            except Exception as e:
                # Go on: the new result is saved, and the page shows the newest
                logger.warning(f"Failed to delete the old debug result of {original_id}: {e}")

        return formatted | {"id": saved_id}

    def _may_have_good_result(self, original_id: str) -> bool:
        try:
            saved = self.debug_repo.get_by_original_request(original_id)
        except Exception as e:
            logger.warning(f"Failed to read the old debug result of {original_id}: {e}")
            return True
        return bool(saved and saved["is_valid"])

    def _convert_to_parse_request(
        self, original: Any, session_cm_id: int | None = None, session_name: str | None = None
    ) -> ParseRequest | None:
        """Convert an original_bunk_requests record to ParseRequest format.

        Args:
            original: OriginalRequest or PocketBase record
            session_cm_id: Session CM ID (optional, will try to get from person cache)
            session_name: Session name (optional; the nightly run sends the first step none, so neither does this)

        Returns:
            ParseRequest or None if conversion fails
        """
        try:
            # Handle both OriginalRequest dataclass and raw PB records. The name goes without the nickname, as in the
            # nightly run: the AI must be asked the same here
            if hasattr(original, "expand") and original.expand:
                # Raw PocketBase record with expand
                requester = original.expand.get("requester")
                if not requester:
                    return None

                requester_name = f"{requester.first_name} {requester.last_name}".strip()
                requester_cm_id = getattr(requester, "cm_id", 0)
                grade = getattr(requester, "grade", None)
                content = getattr(original, "content", "")
                field = getattr(original, "field", "")
                year = getattr(original, "year", 2025)
            else:
                # OriginalRequest dataclass
                requester_name = f"{original.first_name} {original.last_name}".strip()
                requester_cm_id = original.requester_cm_id
                grade = original.grade
                content = original.content
                field = original.field
                year = original.year

            # Get session info if not provided
            if session_cm_id is None:
                session_cm_id = self._season_loader(year).get_session_for_person(requester_cm_id) or 0
            # The nightly run's own row, so what the first step reads from it cannot differ here
            row_data = (
                self._season_loader(year).build_row([original], session_cm_id)
                if isinstance(original, OriginalRequest)
                else {}
            )

            return ParseRequest(
                request_text=content,
                field_name=field,  # V2: field IS the source field name
                requester_name=requester_name,
                requester_cm_id=requester_cm_id,
                requester_grade=str(grade) if grade else "",
                session_cm_id=session_cm_id,
                session_name=session_name or "",
                year=year,
                row_data=row_data,
            )
        except Exception as e:
            logger.warning(f"Failed to convert original request: {e}")
            return None

    def _format_parse_result(self, parse_result: ParseResult, original_request_id: str) -> dict[str, Any]:
        """Format a ParseResult for API response.

        Args:
            parse_result: Result from Phase 1 parsing
            original_request_id: ID of the original request

        Returns:
            Formatted dictionary for API/storage
        """
        parsed_intents = []
        for i, parsed_req in enumerate(parse_result.parsed_requests):
            intent = {
                "request_type": parsed_req.request_type.value
                if isinstance(parsed_req.request_type, RequestType)
                else str(parsed_req.request_type),
                "target_name": parsed_req.target_name,
                "keywords_found": parsed_req.metadata.get("keywords_found", []),
                "parse_notes": parsed_req.metadata.get("parse_notes", ""),
                "reasoning": parsed_req.metadata.get("reasoning", ""),
                "list_position": parsed_req.csv_position,
                "needs_clarification": parsed_req.metadata.get("needs_clarification", False),
                "temporal_info": None,
            }

            # Include temporal info if present
            if parsed_req.temporal_date or parsed_req.is_superseded:
                intent["temporal_info"] = {
                    "date": str(parsed_req.temporal_date) if parsed_req.temporal_date else None,
                    "is_superseded": parsed_req.is_superseded,
                    "supersedes_reason": parsed_req.supersedes_reason,
                }

            parsed_intents.append(intent)

        # Extract error message from metadata
        error_message = None
        if not parse_result.is_valid:
            error_message = parse_result.metadata.get("failure_reason", "Unknown error")

        return {
            "original_request_id": original_request_id,
            "parsed_intents": parsed_intents,
            "is_valid": parse_result.is_valid,
            "error_message": error_message,
            "token_count": parse_result.metadata.get("token_count"),
            "processing_time_ms": parse_result.metadata.get("processing_time_ms"),
            "prompt_version": self.prompt_version,
        }
