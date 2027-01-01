"""Base match strategy for name resolution.

Provides shared functionality for FuzzyMatchStrategy and PhoneticMatchStrategy,
including session disambiguation, confidence calculation, and result building.

Tunable confidence/boost values live as module-level constants on the concrete
strategy modules (`fuzzy_match.py` and `phonetic_match.py`). The PB-driven
config injection point was removed in the AI Config (Unified) Phase 2 cleanup —
see `docs/reference/solver-config-decisions.md`. GATE_DEMOTION_CONFIDENCE
(0.5) is a control-flow sentinel chosen so disposition rule 8 routes the result
to PENDING regardless of the bunk_with/not_bunk_with thresholds — it's not a
tunable knob."""

from typing import Any

import jellyfish

from ...core.models import Person
from ...data.repositories import AttendeeRepository, PersonRepository
from ..interfaces import ResolutionStrategy

# Default values used by BaseMatchStrategy's session-adjustment when a
# subclass doesn't override `_default_*` class attributes.
DEFAULT_CONFIDENCE = 0.75
DEFAULT_SESSION_MATCH = 0.80
DEFAULT_SAME_SESSION_BOOST = 0.05
DEFAULT_DIFFERENT_SESSION_PENALTY = -0.10
DEFAULT_NOT_ENROLLED_PENALTY = -0.05


def session_to_compare(
    person_cm_id: int,
    session_cm_id: int,
    year: int,
    attendee_info: dict[int, dict[str, Any]] | None,
    attendee_repo: AttendeeRepository,
) -> int | None:
    """The child's session to hold against the requester's: that same one if the child is in it, else her first.

    `attendee_info` holds every enrolled child, so one who is not in it is not enrolled. The database is asked only
    without it: asking about the children a run happens not to know made the answer depend on who else was in the run.
    """
    if attendee_info is None:
        return attendee_repo.bulk_get_sessions_for_persons([person_cm_id], year).get(person_cm_id)
    info = attendee_info.get(person_cm_id, {})
    return session_cm_id if session_cm_id in info.get("session_cm_ids", ()) else info.get("session_cm_id")


class BaseMatchStrategy(ResolutionStrategy):
    """Base class for name resolution strategies with shared disambiguation logic.

    Provides common functionality for:
    - Filtering self-references from matches
    - Session-based disambiguation
    - Building consistent ambiguous results

    Subclasses override the `_default_*` class attributes to set strategy-
    specific session-adjustment values.
    """

    # Subclass-overridable session-adjustment values.
    _default_same_session_boost: float = DEFAULT_SAME_SESSION_BOOST
    _default_different_session_penalty: float = DEFAULT_DIFFERENT_SESSION_PENALTY
    _default_not_enrolled_penalty: float = DEFAULT_NOT_ENROLLED_PENALTY

    def __init__(
        self,
        person_repository: PersonRepository,
        attendee_repository: AttendeeRepository,
    ):
        """Initialize the base match strategy.

        Args:
            person_repository: Repository for person data access
            attendee_repository: Repository for attendee data access
        """
        self.person_repo = person_repository
        self.attendee_repo = attendee_repository

        # Allow subclasses to set their strategy name
        self._strategy_name = "base_match"

    @property
    def name(self) -> str:
        """Strategy name for logging"""
        return self._strategy_name

    def _filter_self_references(self, matches: list[Person], requester_cm_id: int) -> list[Person]:
        """Filter out the requester from the matches list.

        Args:
            matches: List of candidate persons
            requester_cm_id: The person making the request

        Returns:
            Filtered list without the requester
        """
        return [m for m in matches if m.cm_id != requester_cm_id]

    def _apply_session_adjustment_simple(
        self, base_confidence: float, person_session: int | None, requester_session: int | None
    ) -> float:
        """Apply session-based confidence adjustment using session IDs directly.

        This is a simplified version for when we have session IDs already looked up.

        Args:
            base_confidence: Starting confidence value
            person_session: Session the matched person is in
            requester_session: Session the requester is in

        Returns:
            Adjusted confidence value
        """
        if requester_session is None or person_session is None:
            return base_confidence + self._default_not_enrolled_penalty

        if person_session == requester_session:
            return base_confidence + self._default_same_session_boost
        return base_confidence + self._default_different_session_penalty


# Module-level helper — gate for first-name-only auto-resolve decisions.
# Threshold of 0.90 deliberately tighter than the general JW threshold used
# by _try_jaro_winkler_first_name (which targets full-name matching).
_FIRST_NAME_CLOSE_SPELLING_THRESHOLD = 0.90

# Confidence value the gate stamps on demoted candidates. Chosen so disposition
# rule 8 routes the result to PENDING regardless of bunk_with vs not_bunk_with
# request type (both thresholds sit at 0.80+).
GATE_DEMOTION_CONFIDENCE = 0.5


def _is_exact_or_close_first_name(target_first: str, cand_first: str, cand_pref: str | None) -> bool:
    """Gate for first-name-only auto-resolve.

    Returns True when the target first-name token is:
      - exactly equal to candidate's first_name (case-insensitive), OR
      - exactly equal to candidate's preferred_name (case-insensitive), OR
      - close in spelling (Jaro-Winkler similarity >= 0.90) to either.

    Used by _try_normalized_search to demote nickname-table inferences and
    distant fuzzy matches to ambiguous (PENDING) when the AI provided only
    a first name to work with.
    """
    t = target_first.strip().lower()
    f = (cand_first or "").strip().lower()
    p = (cand_pref or "").strip().lower()
    if not t or (not f and not p):
        return False
    if (f and t == f) or (p and t == p):
        return True
    sim_f = jellyfish.jaro_winkler_similarity(t, f) if f else 0.0
    sim_p = jellyfish.jaro_winkler_similarity(t, p) if p else 0.0
    return max(sim_f, sim_p) >= _FIRST_NAME_CLOSE_SPELLING_THRESHOLD
