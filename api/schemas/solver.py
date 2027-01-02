"""
Pydantic schemas for solver endpoints.
"""

from typing import Annotated, Any

from pydantic import AfterValidator, BaseModel, Field, model_validator

from bunking.pb_ids import PBRecordId


class SolverRequest(BaseModel):
    """Request to run the solver for a session."""

    session_cm_id: int
    year: int
    apply_results: bool = False
    time_limit: int | None = Field(default=None, ge=1, le=600, description="Override config time limit")
    scenario: str | None = None  # PocketBase ID of saved_scenario (relation)
    debug_constraints: dict[str, Any] | None = None
    debug_mode: bool = False
    respect_locks: bool = Field(
        default=True, description="Keep friend groups together. Cabins in locked_bunk_cm_ids stay locked either way"
    )
    locked_bunk_cm_ids: list[int] = Field(
        default_factory=list,
        description="Bunk CM IDs to freeze in place during a partial re-solve (#1609)",
    )


class SolverResponse(BaseModel):
    """Response from solver run."""

    run_id: str
    status: str
    message: str


class SkippedCamper(BaseModel):
    """A camper whose cabin from the solver could not be saved, and why, in words for staff."""

    person_cm_id: int
    name: str
    reason: str


class ApplySolverResponse(BaseModel):
    """What applying a run saved. A failed save is an error status, never this."""

    message: str
    applied: int
    skipped: list[SkippedCamper]


# One sweep runs its budgets back to back and holds the session's solver for the whole time.
MAX_SWEEP_BUDGETS = 8
MAX_SWEEP_TOTAL_SECONDS = 3600


class SweepRequest(BaseModel):
    """Request to run a benchmark sweep across multiple time budgets.

    Exactly one of session_cm_id or scenario_id must be set.
    """

    session_cm_id: int | None = None
    year: int | None = None
    scenario_id: PBRecordId | None = None
    time_budgets: list[int] = Field(default_factory=lambda: [30, 60, 180, 300])
    label: str | None = Field(default=None, max_length=120)

    @model_validator(mode="after")
    def _exactly_one_source(self) -> SweepRequest:
        has_session = self.session_cm_id is not None
        has_scenario = self.scenario_id is not None
        if has_session == has_scenario:
            raise ValueError("Exactly one of session_cm_id or scenario_id must be set")
        if has_session and self.year is None:
            raise ValueError("year is required when session_cm_id is set")
        if not self.time_budgets:
            raise ValueError("time_budgets must contain at least one value")
        if any(b <= 0 for b in self.time_budgets):
            raise ValueError("All time_budgets must be > 0")
        if any(b > 3600 for b in self.time_budgets):
            raise ValueError("Each time_budget must be <= 3600 seconds")
        if len(self.time_budgets) > MAX_SWEEP_BUDGETS:
            raise ValueError(f"A sweep takes at most {MAX_SWEEP_BUDGETS} time budgets")
        if sum(self.time_budgets) > MAX_SWEEP_TOTAL_SECONDS:
            raise ValueError(f"A sweep's time budgets must total at most {MAX_SWEEP_TOTAL_SECONDS} seconds")
        return self


class SweepResponse(BaseModel):
    """Response from kicking off a benchmark sweep."""

    sweep_id: str
    run_ids: list[str]


def _two_different(campers: tuple[int, int]) -> tuple[int, int]:
    if campers[0] == campers[1]:
        raise ValueError("A pair is two different campers")
    return campers


_CamperId = Annotated[int, Field(gt=0)]


class LeftPairKey(BaseModel):
    """Two campers on one session's board in one season, in either order."""

    session_cm_id: int = Field(gt=0)
    year: int = Field(ge=2000, le=2100)
    camper_cm_ids: Annotated[tuple[_CamperId, _CamperId], AfterValidator(_two_different)]


class LeavePairRequest(LeftPairKey):
    """ "Leave both" in Pre-Check."""

    said: str = Field(pattern=r"^[0-9a-f]{64}$", description="The pair's `said` in the reply staff were looking at")


class LeftPairResponse(BaseModel):
    """Who left the pair as it is, and the West Coast day."""

    by: str
    day: str | None
    is_yours: bool = Field(description="False when somebody else had left it first, with the same answers")
