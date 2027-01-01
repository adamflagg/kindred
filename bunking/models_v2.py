"""
Direct models for solver V2 - works directly with PocketBase schema.
No transformation needed.
"""

from datetime import datetime
from typing import Any

from pydantic import BaseModel, Field

from bunking.camp_time import pacific_today


class DirectBunkRequest(BaseModel):
    """Direct representation of bunk_requests table data."""

    id: str
    requester_person_cm_id: int
    requested_person_cm_id: int | None = None
    request_type: str  # 'bunk_with', 'not_bunk_with', 'age_preference'
    is_first_requested: bool = Field(default=False)
    session_cm_id: int
    year: int
    confidence_score: float = 0.0
    status: str = "pending"

    # Additional fields for context
    original_text: str | None = None
    age_preference_target: str | None = None  # 'older', 'younger'
    request_source: str | None = None  # 'csv_explicit', 'socialize_field', 'prior_year', 'manual_entry'
    source_field: str | None = None  # Which CSV field it came from
    csv_source_fields: list[str] | None = None  # Actual CSV fields that contributed to this request
    ai_reasoning: dict[str, Any] | None = None  # AI reasoning data including csv_source_fields


class DirectPerson(BaseModel):
    """Minimal person data needed for solver - direct from persons table."""

    campminder_person_id: int
    first_name: str
    last_name: str
    grade: int
    birthdate: str
    gender: str | None = None  # 'M', 'F', etc.
    session_cm_id: int  # Track which session this person is enrolled in

    @property
    def age(self) -> float | None:
        """Calculate age from birthdate in CampMinder format (e.g., 12.02 for 12 years, 2 months).

        None with no readable birthdate: the age checks leave that camper out. Never 0, which they would read as a
        baby.
        """
        try:
            birth = datetime.fromisoformat(self.birthdate)
        except ValueError:  # empty, or not a date
            return None

        today = pacific_today()

        years = today.year - birth.year
        months = today.month - birth.month

        if months < 0 or (months == 0 and today.day < birth.day):
            years -= 1
            months += 12

        if today.day < birth.day:
            months -= 1
            if months < 0:
                months = 11

        # Return age in CampMinder format
        return years + (months / 100)

    @property
    def name(self) -> str:
        """Full name for display."""
        return f"{self.first_name} {self.last_name}"


class DirectBunk(BaseModel):
    """Bunk data - direct from bunks table."""

    id: str
    campminder_id: int
    name: str
    capacity: int = 12
    area: str | None = None
    gender: str | None = None  # 'M', 'F', 'Mixed' for cabin gender eligibility
    session_cm_id: int  # Track which session this bunk belongs to


class DirectBunkAssignment(BaseModel):
    """Assignment data for output - maps to bunk_assignments table."""

    person_cm_id: int
    session_cm_id: int
    bunk_cm_id: int
    year: int


class HistoricalBunkingRecord(BaseModel):
    """Record of a camper's historical bunk assignment from prior years.

    Used by level_progression constraint to ensure returning campers
    don't regress to lower bunk levels.
    """

    person_cm_id: int
    bunk_name: str  # e.g., "B-5", "G-3", "AG-8"
    year: int  # The year this assignment was from


class DirectSolverInput(BaseModel):
    """All data needed for solver in direct format."""

    # The season this input was built for; assignments the solver emits carry it.
    year: int
    persons: list[DirectPerson]
    requests: list[DirectBunkRequest]
    bunks: list[DirectBunk]
    existing_assignments: list[DirectBunkAssignment] = Field(default_factory=list)
    historical_bunking: list[HistoricalBunkingRecord] = Field(default_factory=list)
    # True when last year's cabins could not be read. The solver does not use it; a run's result says it.
    last_year_unread: bool = False
    lock_groups_data: dict[str, list[int]] = Field(default_factory=dict)
    # Partial cabin re-solve (#1609): bunk_cm_id -> occupant person_cm_ids to
    # freeze in place. Empty = normal full solve. Occupants are resolved in
    # run_solver_task_v2 from freshly-fetched assignments (independent of respect_locks).
    locked_bunks: dict[int, list[int]] = Field(default_factory=dict)
    # Opt-in: raise per-unlocked-cabin cap from 12 to 13 during a partial re-solve.
    allow_overflow: bool = False

    @property
    def person_by_cm_id(self) -> dict[int, DirectPerson]:
        """Quick lookup of persons by CampMinder ID."""
        return {p.campminder_person_id: p for p in self.persons}

    @property
    def requests_by_person(self) -> dict[int, list[DirectBunkRequest]]:
        """Group requests by requester person CM ID."""
        result: dict[int, list[DirectBunkRequest]] = {}
        for request in self.requests:
            person_id = request.requester_person_cm_id
            if person_id not in result:
                result[person_id] = []
            result[person_id].append(request)
        return result

    @property
    def group_locks(self) -> dict[str, list[int]]:
        """Get group locks as group_lock_id -> list of person_cm_ids."""
        return self.lock_groups_data


class DirectSolverOutput(BaseModel):
    """Solver results in direct format."""

    assignments: list[DirectBunkAssignment]
    stats: dict[str, Any] = Field(default_factory=dict)
    satisfied_requests: dict[int, list[str]] = Field(
        default_factory=dict
    )  # person_cm_id -> list of satisfied request IDs
    warnings: list[str] = Field(default_factory=list)
    log_file_path: str | None = None  # Path to saved solver log file
    # Stream C: count of bunks in the returned assignments that exceed
    # DEFAULT_BUNK_CAPACITY (i.e., are at 13). 0 means a clean 12-cap solve.
    # Populated by DirectBunkingSolver.solve when pass 2 runs.
    overflow_used: int = 0
    break_glass_used: bool = False
    """Stream D: True when the solver placed every camper by relaxing the request
    layer (MSO / staff NBW) because no clean or overflow-only solution existed. The
    compromised requests surface via the post-solve bunking check."""
    # Stream C: when solve() returns an INFEASIBLE result (empty assignments),
    # this holds the actionable diagnostic message for staff. None when
    # solve succeeded. Populated from the tier-3 diagnostic flow.
    infeasibility_diagnosis: str | None = None
