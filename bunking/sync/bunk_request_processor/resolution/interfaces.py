"""Interfaces for the name resolution system.

Defines contracts for resolution strategies and results."""

from abc import ABC, abstractmethod
from dataclasses import dataclass
from enum import Enum
from typing import Any

from ..core.models import Person


class SessionMatch(Enum):
    """Tri-state classification for target's session vs requester's session.

    Values match the existing metadata["session_match"] strings so call sites
    can stamp `match.value` directly into ResolutionResult metadata.
    """

    SAME = "exact"
    DIFFERENT = "different"
    UNKNOWN = "unknown"


@dataclass
class ResolutionResult:
    """Result of a name resolution attempt"""

    person: Person | None = None
    confidence: float = 0.0
    method: str = "unknown"
    candidates: list[Person] | None = None
    metadata: dict[str, Any] | None = None
    target_name: str = ""  # Original name being resolved (for debugging)

    def __post_init__(self) -> None:
        """Initialize defaults"""
        if self.candidates is None:
            self.candidates = []
        if self.metadata is None:
            self.metadata = {}

    @property
    def is_resolved(self) -> bool:
        """Check if resolution was successful"""
        return self.person is not None

    @property
    def is_ambiguous(self) -> bool:
        """Check if multiple candidates were found"""
        return len(self.candidates or []) > 1

    @property
    def rests_on_a_parents_name(self) -> bool:
        """Whether children are on this list because a parent's last name fits.

        The AI is never told parents' names, so it can't know why they fit and would settle for another child, or
        for nobody. The friend graph may still settle it, otherwise staff do.
        """
        return not self.is_resolved and "parent_surname" in str((self.metadata or {}).get("ambiguity_reason"))


class ResolutionStrategy(ABC):
    """Base class for name resolution strategies"""

    @abstractmethod
    def resolve(
        self,
        name: str,
        requester_cm_id: int,
        session_cm_id: int | None = None,
        year: int | None = None,
        candidates: list[Person] | None = None,
        attendee_info: dict[int, dict[str, Any]] | None = None,
        all_persons: list[Person] | None = None,
    ) -> ResolutionResult:
        """Resolve a name to a Person.

        When candidates/attendee_info/all_persons are provided, uses pre-loaded data
        for batch optimization. Otherwise falls back to database queries.
        """
        pass

    @property
    @abstractmethod
    def name(self) -> str:
        """Strategy name for logging and debugging"""
        pass
