"""Pydantic schemas for session availability API endpoint."""

from pydantic import BaseModel, Field

from api.services.session_max import MaxStatus


class WaitlistedPerson(BaseModel):
    """Lightweight person record for tooltip display. Uses CampMinder person_id."""

    person_id: int
    first_name: str
    last_name: str
    preferred_name: str | None = None
    grade: int | None = None
    position: int


class GenderAvailability(BaseModel):
    """One gender's campers in a session. No Max and no status: those are the whole session's."""

    enrolled: int = 0
    waitlisted: int = 0
    waitlisted_by_grade: dict[int, int] = Field(default_factory=dict)
    waitlisted_persons: list[WaitlistedPerson] = Field(default_factory=list)


class SessionAvailability(BaseModel):
    """One non-AG session, judged whole: its enrolled campers against its typed Max."""

    session_cm_id: int
    session_name: str
    session_type: str
    sort_order: int = 0
    min_grade: int | None = None
    max_grade: int | None = None
    enrolled: int = Field(0, description="Enrolled campers, its all-gender cabins' included")
    cabins_enrolled: int = Field(0, description="How many of `enrolled` are in its all-gender cabins")
    waitlisted: int = Field(0, description="Waitlisted campers, its all-gender cabins' included")
    max: int | None = Field(
        None, description="The Max typed for it, its all-gender cabins' added; None when any has none"
    )
    max_missing: list[str] | None = Field(
        None, description="When only some of the session and its cabins have a Max: the ones with none"
    )
    status: MaxStatus = Field("not_set", description="How full `enrolled` makes `max`; not_set without one")
    waitlisted_by_grade: dict[int, int] = Field(
        default_factory=dict,
        description="The session's own waitlist, every gender together (cabins have their own rows)",
    )
    waitlisted_persons: list[WaitlistedPerson] = Field(default_factory=list)
    girls: GenderAvailability = Field(default_factory=GenderAvailability)
    boys: GenderAvailability = Field(default_factory=GenderAvailability)


class AGSessionAvailability(BaseModel):
    """Availability for one AG session."""

    session_cm_id: int
    session_name: str
    parent_session_name: str | None = None
    min_grade: int | None = None
    max_grade: int | None = None
    enrolled: int = 0
    waitlisted: int = 0
    max: int | None = None
    status: MaxStatus = "not_set"
    waitlisted_by_grade: dict[int, int] = Field(default_factory=dict)
    waitlisted_persons: list[WaitlistedPerson] = Field(default_factory=list)


class TeenSessionAvailability(BaseModel):
    """Aggregated availability row for a teen program (SCIT or TLI).

    No gender split — mirrors AGSessionAvailability minus parent_session_name.
    SCIT merges all CIT + SIT sub-sessions into one row.
    """

    session_cm_id: int = 0  # aggregated row — no single CM id
    session_name: str
    session_type: str  # 'scit' | 'tli'
    min_grade: int | None = None
    max_grade: int | None = None
    enrolled: int = 0
    waitlisted: int = 0
    max: int | None = None
    status: MaxStatus = "not_set"
    waitlisted_by_grade: dict[int, int] = Field(default_factory=dict)
    waitlisted_persons: list[WaitlistedPerson] = Field(default_factory=list)


class SessionAvailabilityResponse(BaseModel):
    """Full session availability response."""

    sessions: list[SessionAvailability] = Field(default_factory=list)
    ag_sessions: list[AGSessionAvailability] = Field(default_factory=list)
    teen_sessions: list[TeenSessionAvailability] = Field(default_factory=list)
    limited_threshold: int = 80
