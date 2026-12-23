"""Context Builder Service - Constructs appropriate contexts for each processing phase"""

from __future__ import annotations

from datetime import datetime
from typing import TYPE_CHECKING, Any

from bunking.camp_time import pacific_today
from bunking.logging_config import get_logger

from ..core.models import Person
from ..integration.ai_service import AIRequestContext

if TYPE_CHECKING:
    from ..data.repositories import AttendeeRepository, PersonRepository

logger = get_logger(__name__)


class ContextBuilder:
    """Builds appropriate contexts for each phase of processing, with self-reference prevention."""

    def __init__(
        self,
        person_repository: PersonRepository | None = None,
        attendee_repository: AttendeeRepository | None = None,
    ):
        """Initialize context builder with optional dependencies.

        Args:
            person_repository: Repository for person data access
            attendee_repository: Repository for attendee data access
        """
        self.person_repository = person_repository
        self.attendee_repository = attendee_repository

    def build_parse_only_context(
        self,
        requester_name: str,
        requester_cm_id: int,
        requester_grade: str,
        session_cm_id: int,
        session_name: str,
        year: int,
        field_name: str,
        additional_data: dict[str, Any] | None = None,
    ) -> AIRequestContext:
        """Build context for Phase 1 parse-only mode.

        This context tells the AI to extract request structure without
        attempting to match names to specific person IDs.
        """
        additional_context = {
            "parse_only": True,  # CRITICAL FLAG
            "field_type": field_name,
            "csv_source_field": field_name,
            "NEVER_USE_AS_TARGET": requester_cm_id,  # Self-reference prevention
            "requester_grade": requester_grade,
            "session_name": session_name,
        }

        # Add any additional data
        if additional_data:
            additional_context.update(additional_data)

        return AIRequestContext(
            requester_name=requester_name,
            requester_cm_id=requester_cm_id,
            session_cm_id=session_cm_id,
            year=year,
            additional_context=additional_context,
        )

    def build_disambiguation_context(
        self,
        target_name: str,
        candidates: list[Person],
        requester_name: str,
        requester_cm_id: int,
        requester_school: str | None,
        session_cm_id: int,
        session_name: str,
        year: int,
        ambiguity_reason: str,
        local_confidence: float,
        needs_historical: bool = False,
    ) -> AIRequestContext:
        """Build context for Phase 3 AI disambiguation.

        The model is shown Phase 2's candidates cut to 10: the same list the re-ranker checks its
        pick against. Phase 2's strategies and SpreadFilter already built that list, so Phase 3
        runs no second search (#2931 item 2; the phonetic and age-filtered fallbacks copied from
        the pre-V2 monolith never ran).

        With needs_historical, candidates who bunked with the requester last year are marked
        ``prior_bunkmate`` so the prompt can say so.
        """
        candidates_data = self._format_candidates(candidates[:10])

        additional_context: dict[str, Any] = {
            "parse_only": False,  # We want ID matching now
            "candidates": candidates_data,
            "target_name": target_name,
            "ambiguity_reason": ambiguity_reason,
            "local_confidence": local_confidence,
            "requester_school": requester_school,
            "session_name": session_name,
            "disambiguation_mode": True,  # Signal this is disambiguation
            "needs_historical_context": needs_historical,
            "NEVER_USE_AS_TARGET": requester_cm_id,
        }

        if needs_historical:
            additional_context["previous_year"] = year - 1
            if self.attendee_repository:
                try:
                    prior_bunkmates = self.attendee_repository.find_prior_year_bunkmates(
                        requester_cm_id,
                        year,
                    )
                    additional_context["previous_year_bunkmates"] = prior_bunkmates or None
                    prior_ids = set((prior_bunkmates or {}).get("cm_ids") or [])
                    for candidate in candidates_data:
                        if candidate["person_id"] in prior_ids:
                            candidate["prior_bunkmate"] = True
                except Exception as e:
                    logger.warning(f"Failed to fetch prior year bunkmates: {e}")
                    additional_context["previous_year_bunkmates"] = None

        return AIRequestContext(
            requester_name=requester_name,
            requester_cm_id=requester_cm_id,
            session_cm_id=session_cm_id,
            year=year,
            additional_context=additional_context,
        )

    def build_historical_context(
        self,
        requester_cm_id: int,
        target_name: str,
        session_name: str,
        previous_year: int,
        previous_attendees: list[dict[str, Any]],
    ) -> dict[str, Any]:
        """Build historical context for requests that need prior year information.

        This is used when AI signals it needs historical context for
        requests like "same as last year".
        """
        # Filter to relevant attendees only
        relevant_attendees = self._filter_relevant_attendees(target_name, previous_attendees, requester_cm_id)

        return {
            "previous_year": previous_year,
            "previous_year_attendees": relevant_attendees,
            "session_name": session_name,
            "historical_context_type": "filtered",  # Not full list
        }

    def _format_candidates(self, candidates: list[Person]) -> list[dict[str, Any]]:
        """Format candidate information for AI disambiguation.

        Includes parent/guardian names when available to help disambiguate
        campers who might be referred to by their parents' last names.
        """
        formatted = []

        for candidate in candidates:
            candidate_data = {
                "person_id": candidate.cm_id,
                "name": f"{candidate.first_name} {candidate.last_name}",
                "first_name": candidate.first_name,
                "last_name": candidate.last_name,
                "preferred_name": candidate.preferred_name,
                "school": candidate.school,
                "grade": candidate.grade,
                "age": self._calculate_age(candidate.birth_date) if candidate.birth_date else None,
                "city": candidate.city,
                "state": candidate.state,
                "congregation": candidate.congregation,
            }

            # Add parent/guardian names if available
            # This helps AI disambiguate when requests use parent surnames
            # Format: "Mother: Sarah Katz, Father: David Smith"
            parent_names = candidate.parent_names_formatted
            if parent_names:
                candidate_data["parents"] = parent_names

            # Add social signals if available in metadata
            if hasattr(candidate, "metadata") and candidate.metadata:
                if "social_distance" in candidate.metadata:
                    candidate_data["social_distance"] = candidate.metadata["social_distance"]
                if "mutual_connections" in candidate.metadata:
                    candidate_data["mutual_connections"] = candidate.metadata["mutual_connections"]
                if "found_by" in candidate.metadata:
                    candidate_data["found_by"] = candidate.metadata["found_by"]

            formatted.append(candidate_data)

        return formatted

    def _filter_relevant_attendees(
        self, target_name: str, attendees: list[dict[str, Any]], requester_cm_id: int
    ) -> list[dict[str, Any]]:
        """Filter attendees to only those potentially relevant for the target name.

        This reduces the context size for historical lookups.
        """
        if not target_name:
            # For generic "last year" requests, return bunkmates only
            return [a for a in attendees if a.get("was_bunkmate", False)]

        # For specific names, filter by name similarity
        target_parts = target_name.lower().split()
        if not target_parts:
            return []

        relevant = []
        for attendee in attendees:
            # Skip self
            if attendee.get("person_id") == requester_cm_id:
                continue

            # Check name similarity
            first_name = (attendee.get("first_name") or "").lower()
            last_name = (attendee.get("last_name") or "").lower()

            # First name match or partial match
            if (
                target_parts[0] in first_name
                or first_name in target_parts[0]
                or (len(target_parts) > 1 and (target_parts[-1] in last_name or last_name in target_parts[-1]))
            ):
                relevant.append(attendee)

        # Limit to top 20 to keep context reasonable
        return relevant[:20]

    def _calculate_age(self, birth_date: str | datetime) -> int | None:
        """Calculate age from birth date string or datetime"""
        if not birth_date:
            return None

        try:
            # Handle both string and datetime inputs
            if isinstance(birth_date, str):
                birth = datetime.strptime(birth_date[:10], "%Y-%m-%d")
            else:
                birth = birth_date

            today = pacific_today()
            age = today.year - birth.year
            if today.month < birth.month or (today.month == birth.month and today.day < birth.day):
                age -= 1
            return age
        except Exception:
            return None
