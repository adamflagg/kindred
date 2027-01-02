"""
Pydantic schemas for metrics API endpoints.

Defines response models for retention, registration, and trends metrics.
"""

from typing import Literal

from pydantic import BaseModel, Field

from api.schemas.not_compared import SeasonsNotCompared
from api.schemas.today import AddedInPart

# Every Analytics gender split reads CampMinder's Gender Identity first (#2898; epic #3207 decision 38), and a blank
# answer counts by the binary field (owner ruling 58, api.services.extractors.IDENTITY_FALLS_BACK_TO_BINARY).
# bunking.gender_identity holds the rule, shared with Camperships' development report, which never falls back.
GENDER_IDENTITY_DESCRIPTION = (
    "Gender identity label: CampMinder's Gender Identity, 'self-described' for a write-in; a blank answer counts by "
    "the binary Gender field (F as 'Girl/woman', M as 'Boy/man'), and 'not given' when neither is set"
)


class GenderBreakdown(BaseModel):
    """Breakdown of metrics by gender."""

    gender: str = Field(description=GENDER_IDENTITY_DESCRIPTION)
    count: int = Field(description="Number of campers")
    percentage: float = Field(description="Percentage of total")
    no_enrollment: int = Field(default=0, description="Waitlisted with no other enrollment")
    has_enrollment: int = Field(default=0, description="Waitlisted but enrolled in other session")
    was_enrolled: int = Field(default=0, description="Cancelled after being enrolled")
    was_waitlisted: int = Field(default=0, description="Cancelled after being waitlisted")
    was_applied: int = Field(default=0, description="Cancelled after applying")
    other_prior_status: int = Field(default=0, description="Cancelled from other prior status")


class GradeBreakdown(BaseModel):
    """Breakdown of metrics by grade."""

    grade: int | None = Field(description="Grade level (None if unknown)")
    count: int = Field(description="Number of campers")
    percentage: float = Field(description="Percentage of total")
    no_enrollment: int = Field(default=0, description="Waitlisted with no other enrollment")
    has_enrollment: int = Field(default=0, description="Waitlisted but enrolled in other session")
    was_enrolled: int = Field(default=0, description="Cancelled after being enrolled")
    was_waitlisted: int = Field(default=0, description="Cancelled after being waitlisted")
    was_applied: int = Field(default=0, description="Cancelled after applying")
    other_prior_status: int = Field(default=0, description="Cancelled from other prior status")


class SessionBreakdown(BaseModel):
    """Breakdown of metrics by session."""

    session_cm_id: int = Field(description="Session CampMinder ID")
    session_name: str = Field(description="Session name")
    session_type: str | None = Field(
        None, description="Session type (main, embedded, quest, scit, tli...); teen programs match by type"
    )
    count: int = Field(description="Number of campers")
    capacity: int | None = Field(
        None,
        description=(
            "The session's Max, its all-gender cabins' added, as Availability, Today and Forecast read it. None when not "
            "set (never the bunk plan's beds), and on a teen program's later sessions (`max_with`)"
        ),
    )
    utilization: float | None = Field(None, description="The enrolled campers as a percent of `capacity`")
    max_missing: list[str] | None = Field(
        None, description="When only some of the session and its cabins have a Max: the ones with none"
    )
    max_with: list[str] | None = Field(
        None,
        description=(
            "A teen program has one Max for all its sessions. On the row that carries it: the others counted in "
            "`utilization`; on each other row: that row's name"
        ),
    )


class YearsAtCampBreakdown(BaseModel):
    """Breakdown of metrics by years at camp."""

    years: int = Field(description="Number of years at camp")
    count: int = Field(description="Number of campers")
    percentage: float = Field(description="Percentage of total")


class NewVsReturning(BaseModel):
    """New vs returning camper breakdown."""

    new_count: int = Field(description="Number of new campers (years_at_camp == 1)")
    returning_count: int = Field(description="Number of returning campers")
    new_percentage: float = Field(description="Percentage of new campers")
    returning_percentage: float = Field(description="Percentage of returning campers")


class SchoolBreakdown(BaseModel):
    """Breakdown of metrics by school (raw value from CampMinder)."""

    school: str = Field(description="School name (raw, may need normalization)")
    count: int = Field(description="Number of campers")
    percentage: float = Field(description="Percentage of total")


class CityBreakdown(BaseModel):
    """Breakdown of metrics by city."""

    city: str = Field(description="City name")
    count: int = Field(description="Number of campers")
    percentage: float = Field(description="Percentage of total")
    abroad: bool = Field(default=False, description="Every camper of this town lives outside the US")


class SynagogueBreakdown(BaseModel):
    """Breakdown of metrics by synagogue."""

    synagogue: str = Field(description="Synagogue name")
    count: int = Field(description="Number of campers")
    percentage: float = Field(description="Percentage of total")


class GenderByGradeBreakdown(BaseModel):
    """Gender identity counts for one grade, for the stacked bar chart (#2898)."""

    grade: int | None = Field(description="Grade level (None if unknown)")
    by_gender: dict[str, int] = Field(
        description="Campers per gender identity label (self-described and not given included), in display order"
    )
    total: int = Field(description="Total campers in this grade (every label, 'not given' included)")


class SessionInLengthCategory(BaseModel):
    """A session within a length category.

    Used for stacked bar chart showing session breakdown per length category.
    """

    session_name: str = Field(description="Session name")
    session_cm_id: int = Field(description="CampMinder session ID")
    count: int = Field(description="Number of campers in this session")
    session_type: str | None = Field(
        default=None,
        description="The session's own type (main, embedded, ag, quest, scit, tli): a length counts camp sessions only",
    )


class SessionLengthBySessionBreakdown(BaseModel):
    """Session breakdown for a specific length category.

    Shows which sessions fall into each length category with camper counts.
    """

    length_category: str = Field(description="Length category (1-week, 2-week, etc.)")
    sessions: list[SessionInLengthCategory] = Field(description="Sessions in this category")
    total: int = Field(description="Total campers in this length category")


class GenderBySessionLengthBreakdown(BaseModel):
    """Gender identity counts for one session length category, for the stacked bar chart (#2898)."""

    length_category: str = Field(description="Length category (1-week, 2-week, etc.)")
    by_gender: dict[str, int] = Field(
        description="Campers per gender identity label (self-described and not given included), in display order"
    )
    total: int = Field(description="Total campers in this length category (every label, 'not given' included)")


class SummerYearsBreakdown(BaseModel):
    """Breakdown by Summers at Camp: CampMinder's Years At Camp for the season.

    Reads persons.years_at_camp (epic #3207 decision 36). Attendance history
    starts in 2017, so it undercounts anyone who came before.
    """

    summer_years: int = Field(description="CampMinder Years At Camp (0 when none is recorded)")
    count: int = Field(description="Number of campers")
    percentage: float = Field(description="Percentage of total")


class AgeBandBreakdown(BaseModel):
    """Campers in one age band: the season year minus the birth year (D-UNCOVERED)."""

    band: str = Field(description='Age band key: "5-7", "8-10", "11-13", "14-16", "17+", or "none" (no birthdate)')
    count: int = Field(description="Number of distinct campers")
    percentage: float = Field(description="Percentage of total enrolled")


class FirstSummerYearBreakdown(BaseModel):
    """Breakdown by first summer year (cohort analysis).

    Shows how many current campers started in each year.
    """

    first_summer_year: int = Field(
        description="Year camper first attended summer camp, from history; 2017 means 2017 or earlier"
    )
    count: int = Field(description="Number of campers")
    percentage: float = Field(description="Percentage of total")


# ============================================================================
# Retention Metrics
# ============================================================================


class RetentionByGender(BaseModel):
    """Retention metrics by gender."""

    gender: str = Field(description=GENDER_IDENTITY_DESCRIPTION)
    base_count: int = Field(description="Count in base year")
    returned_count: int = Field(description="Count that returned in compare year")
    retention_rate: float = Field(description="Retention rate (0-1)")


class RetentionByGrade(BaseModel):
    """Retention metrics by grade (base year grade)."""

    grade: int | None = Field(description="Grade level in base year")
    base_count: int = Field(description="Count in base year")
    returned_count: int = Field(description="Count that returned in compare year")
    retention_rate: float = Field(description="Retention rate (0-1)")


class RetentionBySession(BaseModel):
    """Retention metrics by session."""

    session_cm_id: int = Field(description="Session CampMinder ID")
    session_name: str = Field(description="Session name")
    session_type: str = Field(description="Its session_type")
    base_count: int = Field(description="Count in base year")
    returned_count: int = Field(description="Count that returned in compare year")
    retention_rate: float = Field(description="Retention rate (0-1)")


class RetentionByYearsAtCamp(BaseModel):
    """Retention metrics by years at camp (base year value)."""

    years: int = Field(description="Years at camp in base year")
    base_count: int = Field(description="Count in base year")
    returned_count: int = Field(description="Count that returned in compare year")
    retention_rate: float = Field(description="Retention rate (0-1)")


class RetentionBySchool(BaseModel):
    """Retention metrics by school."""

    school: str = Field(description="School name")
    base_count: int = Field(description="Count in base year")
    returned_count: int = Field(description="Count that returned in compare year")
    retention_rate: float = Field(description="Retention rate (0-1)")


class RetentionByCity(BaseModel):
    """Retention metrics by city."""

    city: str = Field(description="City name")
    base_count: int = Field(description="Count in base year")
    returned_count: int = Field(description="Count that returned in compare year")
    retention_rate: float = Field(description="Retention rate (0-1)")
    abroad: bool = Field(default=False, description="Every camper of this town lives outside the US")


class RetentionBySynagogue(BaseModel):
    """Retention metrics by synagogue."""

    synagogue: str = Field(description="Synagogue name")
    base_count: int = Field(description="Count in base year")
    returned_count: int = Field(description="Count that returned in compare year")
    retention_rate: float = Field(description="Retention rate (0-1)")


class RetentionBySessionBunk(BaseModel):
    """Retention metrics by session+bunk combination."""

    session: str = Field(description="Session name")
    bunk: str = Field(description="Bunk name")
    base_count: int = Field(description="Count in base year")
    returned_count: int = Field(description="Count that returned in compare year")
    retention_rate: float = Field(description="Retention rate (0-1)")


class BunkStaffMember(BaseModel):
    """A counselor of a cabin. Only what the page draws: a staff record's pay and contract never get here."""

    person_id: int = Field(description="CampMinder person ID")
    name: str = Field(description="Preferred or first name, and last name")
    status: str | None = Field(default=None, description="active, resigned, dismissed or cancelled; admins only")
    retired_at: str | None = Field(default=None, description="When CampMinder stopped returning the person")


class BunkStaffCabin(BaseModel):
    """Who staffed one cabin in one session. The two names match RetentionBySessionBunk's."""

    session: str = Field(description="Session name; an all-gender session under its parent's")
    bunk: str = Field(description="Bunk name")
    staff: list[BunkStaffMember]


class BunkStaffResponse(BaseModel):
    """Response for bunk-staff endpoint."""

    year: int
    cabins: list[BunkStaffCabin]


class RetentionBySummerYears(BaseModel):
    """Retention metrics by Summers at Camp: CampMinder's Years At Camp in the base season.

    Reads the base year's persons.years_at_camp (epic #3207 decision 36), the
    tenure a camper had in the summer they did or didn't return from.
    """

    summer_years: int = Field(description="CampMinder Years At Camp in the base season (0 when none is recorded)")
    base_count: int = Field(description="Count in base year")
    returned_count: int = Field(description="Count that returned in compare year")
    retention_rate: float = Field(description="Retention rate (0-1)")


class RetentionByFirstSummerYear(BaseModel):
    """Retention metrics by first summer year (cohort analysis).

    Shows retention by when campers first joined summer camp,
    enabling cohort-based retention analysis.
    """

    first_summer_year: int = Field(
        description="Year camper first attended summer camp, from history; 2017 means 2017 or earlier"
    )
    base_count: int = Field(description="Count in base year")
    returned_count: int = Field(description="Count that returned in compare year")
    retention_rate: float = Field(description="Retention rate (0-1)")


class RetentionByPriorSession(BaseModel):
    """Retention metrics by prior year session.

    Shows retention rate broken down by what session campers
    were enrolled in during the prior year.
    """

    prior_session: str = Field(description="Session name from prior year")
    session_type: str = Field(description="Its session_type")
    session_cm_id: int | None = Field(
        default=None, description="The session's CampMinder ID (AG folded into its parent), for lineage pairing"
    )
    start_date: str | None = Field(default=None, description="Session start date for sorting")
    base_count: int = Field(description="Count in base year")
    returned_count: int = Field(description="Count that returned in compare year (any session)")
    retention_rate: float = Field(description="Retention rate (0-1)")


class SessionFlowItem(BaseModel):
    """A single flow link for the session flow Sankey diagram.

    Represents how many campers moved from a base year session
    to a compare year session (or did not return).
    """

    source: str = Field(description="Base year session name")
    target: str = Field(description="Compare year session name or 'Did Not Return'")
    value: int = Field(description="Number of campers in this flow")
    source_cm_id: int = Field(description="CampMinder session ID for the source (base year)")
    target_cm_id: int | None = Field(
        default=None, description="CampMinder session ID for the target, None for 'Did Not Return'"
    )


class RetentionMetricsResponse(BaseModel):
    """Response model for retention metrics endpoint."""

    base_year: int = Field(description="Base year for comparison")
    compare_year: int = Field(description="Comparison year")
    base_year_total: int = Field(description="Total enrolled in base year")
    base_season_total: int = Field(
        default=0,
        description="Everyone in the base year's summer who could return, whatever is picked: by_session counts its returners "
        "among them, so at 0 its rates are not a measurement and nothing may be compared with them",
    )
    returned_count: int = Field(description="Number who returned from base year")
    overall_retention_rate: float = Field(description="Overall retention rate (0-1)")

    by_gender: list[RetentionByGender] = Field(description="Retention by gender")
    gender_fallback_count: int = Field(
        default=0,
        description="Campers in the gender split with no Gender Identity answer, counted by the binary Gender field "
        "(owner ruling 58): the number the split's note states",
    )
    gender_fallback_returned_count: int = Field(
        default=0,
        description="How many of gender_fallback_count returned: the 'Read with care' line (#82) compares the "
        "return rate of campers with and without an identity answer",
    )
    by_grade: list[RetentionByGrade] = Field(description="Retention by grade")
    by_session: list[RetentionBySession] = Field(description="Retention by base year session")
    by_years_at_camp: list[RetentionByYearsAtCamp] = Field(description="Retention by years at camp")
    by_school: list[RetentionBySchool] = Field(default_factory=list, description="Retention by school")
    by_city: list[RetentionByCity] = Field(default_factory=list, description="Retention by city")
    by_synagogue: list[RetentionBySynagogue] = Field(default_factory=list, description="Retention by synagogue")
    by_session_bunk: list[RetentionBySessionBunk] = Field(
        default_factory=list, description="Retention by session+bunk combination"
    )
    # New breakdowns for retention tab redesign (calculated from attendees history)
    by_summer_years: list[RetentionBySummerYears] = Field(
        default_factory=list, description="Retention by Summers at Camp (CampMinder Years At Camp, base season)"
    )
    by_first_summer_year: list[RetentionByFirstSummerYear] = Field(
        default_factory=list, description="Retention by first summer year (cohort analysis)"
    )
    by_prior_session: list[RetentionByPriorSession] = Field(
        default_factory=list, description="Retention by prior year session"
    )
    session_flow: list[SessionFlowItem] = Field(
        default_factory=list, description="Session-to-session flow data for Sankey diagram"
    )
    aged_out_count: int = Field(0, description="Base year campers excluded (aged out of all eligible sessions)")
    season_live: bool | None = Field(
        default=None,
        description=(
            "Without same_point_of: whether compare_year is still registering, so its rates are 'so far'. None when its "
            "registration dates could not be read or are not set (MG-8), and on a comparison read"
        ),
    )
    # #3207 PR 11 (decision 7): a prior year's retention asked for with same_point_of
    prior_basis: Literal["same_point", "final", "unavailable"] | None = Field(
        default=None,
        description=(
            "Set when same_point_of was asked: 'same_point' when the compare year was read at the registration "
            "day that season has reached (who was enrolled then), 'final' when it was "
            "read as it stands now (that season is over), 'unavailable' when either season's registration dates "
            "could not be read or are not set (see prior_unavailable_reason); the "
            "figures are then the final read and must not be shown as a comparison"
        ),
    )
    prior_unavailable_reason: (
        Literal["registration_dates_unreadable", "season_dates_unreadable", "no_registration_anchor"] | None
    ) = Field(
        default=None,
        description=(
            "Set with prior_basis 'unavailable': why the comparison cannot be worked out. "
            "'registration_dates_unreadable': the compare year's dates could not be read; "
            "'season_dates_unreadable' / 'no_registration_anchor': the season being viewed has dates "
            "that could not be read, or none set, so there is no day to compare at (MG-8). Without same_point_of, only "
            "'season_dates_unreadable': why season_live is not known"
        ),
    )
    day_offset: int | None = Field(
        default=None,
        description="Same-point reads: the registration day (days from its anchor) the same_point_of season is on",
    )
    as_of_date: str | None = Field(
        default=None,
        description="Same-point reads: the last day (YYYY-MM-DD) the compare year was read through",
    )
    added_in: list[AddedInPart] = Field(
        default_factory=list,
        description=(
            "With a session picked: the embedded sessions of the base year added to its match, each with its own campers "
            "among those followed. The page's figures count each camper once across them"
        ),
    )


# ============================================================================
# Registration Metrics
# ============================================================================


class RegistrationMetricsResponse(BaseModel):
    """Response model for registration metrics endpoint."""

    year: int = Field(description="Year for metrics")
    total_enrolled: int = Field(description="Total enrolled campers")
    total_waitlisted: int | None = Field(
        description="Total waitlisted campers. None on a same-point read: a past waitlist cannot be rebuilt"
    )
    total_cancelled: int = Field(description="Total cancelled registrations")

    by_gender: list[GenderBreakdown] = Field(description="Enrollment by gender")
    gender_fallback_count: int = Field(
        default=0,
        description="Campers in the gender split with no Gender Identity answer, counted by the binary Gender field "
        "(owner ruling 58): the number the split's note states",
    )
    by_grade: list[GradeBreakdown] = Field(description="Enrollment by grade")
    by_session: list[SessionBreakdown] = Field(description="Enrollment by session")
    by_years_at_camp: list[YearsAtCampBreakdown] = Field(description="Enrollment by years at camp")
    new_vs_returning: NewVsReturning = Field(description="New vs returning breakdown")
    # New breakdowns (computed from persons.school/address_city/synagogue)
    by_school: list[SchoolBreakdown] = Field(default_factory=list, description="Enrollment by school")
    by_city: list[CityBreakdown] = Field(default_factory=list, description="Enrollment by city")
    by_synagogue: list[SynagogueBreakdown] = Field(default_factory=list, description="Enrollment by synagogue")
    # New breakdowns for registration tab redesign
    by_gender_grade: list[GenderByGradeBreakdown] = Field(
        default_factory=list, description="Gender breakdown by grade (for stacked bar chart)"
    )
    by_session_length_by_session: list[SessionLengthBySessionBreakdown] = Field(
        default_factory=list, description="Session breakdown by length category (for stacked bar chart)"
    )
    by_gender_by_session_length: list[GenderBySessionLengthBreakdown] = Field(
        default_factory=list, description="Gender breakdown by session length category (for stacked bar chart)"
    )
    by_summer_years: list[SummerYearsBreakdown] = Field(
        default_factory=list, description="Enrollment by Summers at Camp (CampMinder Years At Camp)"
    )
    average_summers_at_camp: float | None = Field(
        default=None,
        description="Mean CampMinder Years At Camp of the campers in by_summer_years; null when there are none",
    )
    by_first_summer_year: list[FirstSummerYearBreakdown] = Field(
        default_factory=list, description="Enrollment by first summer year (cohort analysis)"
    )
    added_in: list[AddedInPart] = Field(
        default_factory=list,
        description=(
            "With picked_in: the embedded sessions of this year added to the picked session's match, each with its own "
            "campers. The page's figures count each camper once across them"
        ),
    )
    # Decision 7: a comparison year asked for with same_point_of
    prior_basis: Literal["same_point", "final", "unavailable"] | None = Field(
        default=None,
        description=(
            "Set when same_point_of was asked: 'same_point' when this year was read at the registration day "
            "that season has reached (who was enrolled then), 'final' when it was read "
            "as it stands now (that season is over, or the compare year has no registration anchor), 'unavailable' "
            "when the season's dates could not be read or are not set, or on an all_year read with no anchor to "
            "read a day from (see prior_unavailable_reason): no comparison"
        ),
    )
    prior_unavailable_reason: (
        Literal["registration_dates_unreadable", "season_dates_unreadable", "no_registration_anchor"] | None
    ) = Field(
        default=None,
        description=(
            "Why prior_basis is 'unavailable'. 'registration_dates_unreadable': this year's own dates, on an all_year "
            "read only (any other read fails)"
        ),
    )
    length_not_run: bool = Field(
        default=False,
        description=(
            "A session length was asked for (duration) and this season ran no camp session of it, so its zeros are "
            "no answer: a page says there was no such program and shows no gain or loss against it. Teen programs "
            "are not in a length. Today's rule (`compare_length`)"
        ),
    )
    length_teens_only: bool = Field(
        default=False,
        description=(
            "Set with `length_not_run`: the season ran no camp session of the length but a teen program as long as it "
            "(which no length counts), so a page says so rather than a plain no program"
        ),
    )
    day_offset: int | None = Field(
        default=None,
        description="Same-point reads: the registration day (days from its anchor) the same_point_of season is on",
    )
    as_of_date: str | None = Field(
        default=None,
        description="Same-point reads: the last day (YYYY-MM-DD) this year was read through",
    )
    by_age: list[AgeBandBreakdown] = Field(
        default_factory=list,
        description="Enrollment by age band (season year minus birth year), every band in order, zeros included",
    )


# ============================================================================
# Historical Trends Metrics
# ============================================================================


class BesideLastSeason(BaseModel):
    """A season's enrolled and the season before's, each without what the other cancelled: what their change reads."""

    this_year: int
    last_year: int


class YearMetrics(BaseModel):
    """Summary metrics for a single year in historical trends."""

    year: int = Field(description="Year")
    total_enrolled: int = Field(description="Total enrolled campers")
    by_gender: list[GenderBreakdown] = Field(description="Enrollment by gender")
    gender_fallback_count: int = Field(
        default=0,
        description="Campers in the gender split with no Gender Identity answer, counted by the binary Gender field "
        "(owner ruling 58): the number the split's note states",
    )
    new_vs_returning: NewVsReturning = Field(description="New vs returning breakdown")
    total_cancelled: int = Field(
        default=0,
        description="Campers whose final status is cancelled this year (same count as Overview). One still enrolled in "
        "the same session, its all-gender cabin or another part of its program only moved, and is not counted",
    )
    cancellation_rate: float | None = Field(
        default=0.0,
        description=(
            "Cancelled / (enrolled + cancelled); null when nobody was enrolled that year (camp did not run, "
            "or the scoped view had no such session), where the ratio would read 100% of nothing"
        ),
    )
    has_cancellation_data: bool = Field(
        default=True,
        description=(
            "Whether this year's cancellations were measured. total_cancelled counts campers "
            "whose final status is cancelled and who left (decision 10), which every season has, so this is "
            "false only when the fetch failed -- consumers render 'no data', never a fabricated 0/0.0%."
        ),
    )
    added_in: list[AddedInPart] = Field(
        default_factory=list,
        description="With a session picked: the embedded sessions of this year added to its match, each with its own "
        "campers, as Overview's compare year names them. Empty in the season it was picked in",
    )
    cancelled_in_view: bool = Field(
        False, description="Nothing to count, because camp cancelled every session in view: no figure, never 0"
    )
    not_compared: SeasonsNotCompared | None = Field(
        None,
        description="What this season and the one before leave out of their change, because it was cancelled. None for "
        "the first season shown",
    )
    beside_last: BesideLastSeason | None = Field(
        None, description="Set when not_compared leaves something out: the change is not one total less the other"
    )


class HistoricalTrendsResponse(BaseModel):
    """Response model for historical trends endpoint."""

    years: list[YearMetrics] = Field(description="Metrics for each year")


# ============================================================================
# Enrollment By Year (3-Year Comparison)
# ============================================================================


class GenderEnrollment(BaseModel):
    """Gender enrollment count for a single year."""

    gender: str = Field(description=GENDER_IDENTITY_DESCRIPTION)
    count: int = Field(description="Number enrolled")


class GradeEnrollment(BaseModel):
    """Grade enrollment count for a single year."""

    grade: int | None = Field(description="Grade level")
    count: int = Field(description="Number enrolled")


class SummerYearsEnrollment(BaseModel):
    """Summer years enrollment count for a single year."""

    summer_years: int = Field(description="CampMinder Years At Camp that year (0 when none is recorded)")
    count: int = Field(description="Number of campers")


class FirstSummerYearEnrollment(BaseModel):
    """First summer year enrollment count for a single year."""

    first_summer_year: int = Field(description="First summer year; 2017 means 2017 or earlier")
    count: int = Field(description="Number of campers")


class CityEnrollment(BaseModel):
    """City enrollment count for a single year."""

    city: str = Field(description="City name")
    count: int = Field(description="Number of campers")
    abroad: bool = Field(default=False, description="Every camper of this town lives outside the US")


class SchoolEnrollment(BaseModel):
    """School enrollment count for a single year."""

    school: str = Field(description="School name")
    count: int = Field(description="Number of campers")


class SynagogueEnrollment(BaseModel):
    """Synagogue enrollment count for a single year."""

    synagogue: str = Field(description="Synagogue name")
    count: int = Field(description="Number of campers")


class YearEnrollment(BaseModel):
    """Enrollment breakdown for a single year."""

    year: int = Field(description="Year")
    total: int = Field(description="Total enrolled")
    by_gender: list[GenderEnrollment] = Field(description="Enrollment by gender")
    gender_fallback_count: int = Field(
        default=0,
        description="Campers in the gender split with no Gender Identity answer, counted by the binary Gender field "
        "(owner ruling 58): the number the split's note states",
    )
    by_grade: list[GradeEnrollment] = Field(description="Enrollment by grade")
    by_summer_years: list[SummerYearsEnrollment] = Field(
        default_factory=list, description="Enrollment by summers at camp"
    )
    by_first_summer_year: list[FirstSummerYearEnrollment] = Field(
        default_factory=list, description="Enrollment by first summer year"
    )
    by_city: list[CityEnrollment] = Field(default_factory=list, description="Enrollment by city")
    by_school: list[SchoolEnrollment] = Field(default_factory=list, description="Enrollment by school")
    by_synagogue: list[SynagogueEnrollment] = Field(default_factory=list, description="Enrollment by synagogue")
    added_in: list[AddedInPart] = Field(
        default_factory=list,
        description="With a session picked: the embedded sessions of this year added to its match, each with its own campers, "
        "as /historical names them. The first year here is one before /historical's: the first rate follows its campers",
    )


# ============================================================================
# Retention Trends (3-Year View)
# ============================================================================


class RetentionTrendYear(BaseModel):
    """Retention metrics for a single year transition."""

    from_year: int = Field(description="Base year")
    to_year: int = Field(description="Compare year")
    retention_rate: float | None = Field(
        description=(
            "Overall retention rate (0-1); null when it cannot be worked out (PM-4): the base year had nobody "
            "enrolled, or to_year is a past season nobody attended (camp did not run, or the scoped view had "
            "no such session). The newest season keeps its rate so far, 0 before anyone registers"
        )
    )
    base_count: int = Field(description="Total campers in base year")
    returned_count: int = Field(description="Campers who returned")
    by_gender: list[RetentionByGender] = Field(default_factory=list, description="Retention by gender")
    gender_fallback_count: int = Field(
        default=0,
        description="Campers in the gender split with no Gender Identity answer, counted by the binary Gender field "
        "(owner ruling 58): the number the split's note states",
    )
    by_grade: list[RetentionByGrade] = Field(default_factory=list, description="Retention by grade")
    aged_out_count: int = Field(0, description="Base year campers excluded (aged out of all eligible sessions)")
    same_point_rate: float | None = Field(
        default=None,
        description=(
            "While the newest season is live (#3207 PR 11, ruling #89): this transition's retention (0-1) at the "
            "registration day the newest season has reached, counted in to_year's own registration (who was "
            "enrolled then). The live transition's is today's rate. None when not live or "
            "to_year has no registration anchor"
        ),
    )
    same_point_as_of: str | None = Field(
        default=None, description="The last day (YYYY-MM-DD) to_year was read through for same_point_rate"
    )


class RetentionTrendsResponse(BaseModel):
    """Response model for retention trends endpoint (3-year view)."""

    years: list[RetentionTrendYear] = Field(description="Retention data for each year transition")
    prior_basis: Literal["same_point", "final", "unavailable"] | None = Field(
        default=None,
        description=(
            "Set when the same-point series was asked for: 'same_point' while the newest season is live (each "
            "transition carries same_point_rate), 'final' when it is over, 'unavailable' when its registration "
            "dates could not be read or are not set (see prior_unavailable_reason): no comparison"
        ),
    )
    prior_unavailable_reason: Literal["season_dates_unreadable", "no_registration_anchor"] | None = Field(
        default=None,
        description="Set with prior_basis 'unavailable': why the newest season's comparison cannot be worked out",
    )
    dates_unread: list[int] = Field(
        default_factory=list,
        description=(
            "Same-point reads: the earlier seasons whose registration dates could not be read, so they carry no "
            "same_point_rate; every other season does"
        ),
    )
    day_offset: int | None = Field(
        default=None,
        description="Same-point reads: the registration day (days from its anchor) the newest season is on",
    )
    as_of_date: str | None = Field(
        default=None,
        description=(
            "Same-point reads: the last day (YYYY-MM-DD) the season before the newest was read through; without one, "
            "that of the newest earlier season that has one, else the newest season's own"
        ),
    )
    # Enrollment counts per year for 3-year comparison charts
    enrollment_by_year: list[YearEnrollment] = Field(
        default_factory=list,
        description="Enrollment counts per year for 3-year comparison. With a session picked, every other year adds the "
        "embedded sessions /historical names in added_in, as the retention in `years` does",
    )


# ============================================================================
# Waitlist Analysis
# ============================================================================


class WaitlistEnrolledSessionCount(BaseModel):
    """Count of waitlisted persons enrolled in a specific session."""

    session_cm_id: int = Field(description="Session CampMinder ID")
    session_name: str = Field(description="Session name")
    session_type: str = Field(description="Its session_type")
    count: int = Field(description="Number of waitlisted persons enrolled in this session")


class WaitlistSessionBreakdown(BaseModel):
    """Per-session waitlist breakdown."""

    session_cm_id: int = Field(description="Session CampMinder ID")
    session_name: str = Field(description="Session name")
    session_type: str = Field(description="Its session_type")
    waitlisted: int = Field(description="Currently waitlisted count")
    no_enrollment: int = Field(default=0, description="Waitlisted with no other enrollment")
    has_enrollment: int = Field(default=0, description="Waitlisted but enrolled in other session")
    accepted: int = Field(0, description="Previously waitlisted, now enrolled")
    declined: int = Field(0, description="Previously waitlisted, cancelled/withdrawn/dismissed")
    enrolled_in: list[WaitlistEnrolledSessionCount] = Field(
        default_factory=list, description="Per-session enrollment breakdown for has_enrollment persons"
    )


class WaitlistMetricsResponse(BaseModel):
    """Response model for waitlist analysis endpoint."""

    year: int = Field(description="Year for metrics")
    total_waitlisted: int = Field(description="Total currently waitlisted (unique persons)")
    waitlisted_no_enrollment: int = Field(description="Waitlisted with no enrolled summer sessions (UC1)")
    waitlisted_has_enrollment: int = Field(description="Waitlisted but enrolled in other sessions (UC2)")
    total_accepted: int = Field(description="Previously waitlisted, now enrolled (UC3)")
    total_declined: int = Field(description="Previously waitlisted, declined placement (UC4)")
    avg_days_to_acceptance: float | None = Field(
        default=None, description="Avg days from waitlist application to acceptance"
    )
    median_days_to_acceptance: float | None = Field(
        default=None, description="Median days from waitlist application to acceptance"
    )
    avg_days_to_decline: float | None = Field(default=None, description="Avg days from waitlist application to decline")
    median_days_to_decline: float | None = Field(
        default=None, description="Median days from waitlist application to decline"
    )
    by_session: list[WaitlistSessionBreakdown] = Field(
        default_factory=list, description="Per-session waitlist breakdown"
    )
    by_grade: list[GradeBreakdown] = Field(default_factory=list, description="Waitlisted by grade")
    by_gender: list[GenderBreakdown] = Field(default_factory=list, description="Waitlisted by gender")
    gender_fallback_count: int = Field(
        default=0,
        description="Campers in the gender split with no Gender Identity answer, counted by the binary Gender field "
        "(owner ruling 58): the number the split's note states",
    )
    prior_basis: Literal["final", "unavailable"] | None = Field(
        default=None,
        description=(
            "Set when same_point_of was asked (PM-8 A): 'final' once that season is over (this year as it stands is "
            "the comparison), 'unavailable' while it is live, or when its registration dates could not be read or "
            "are not set (MG-8): a past waitlist can't be rebuilt for a day, so this year's figures (as they "
            "stand) are no comparison for it"
        ),
    )
    prior_unavailable_reason: (
        Literal["waitlist_not_rebuildable", "season_dates_unreadable", "no_registration_anchor"] | None
    ) = Field(default=None, description="Why prior_basis is 'unavailable'")
    offers_recorded: bool | None = Field(
        default=None,
        description=(
            "Set when same_point_of was asked: False when this year's status history starts after its registration "
            "did, so total_accepted and total_declined are 0 or part counts because the offers were not all "
            "recorded, and are no comparison"
        ),
    )
    added_in: list[AddedInPart] = Field(
        default_factory=list,
        description=(
            "With picked_in: the embedded sessions of this year added to the picked session's match, each with its own "
            "campers: waitlisted, plus accepted and declined unless offers_recorded is false. The page's figures count "
            "each camper once across them"
        ),
    )
    length_not_run: bool = Field(
        default=False,
        description=(
            "A session length was asked for (duration) and this season ran no camp session of it, so its zeros are "
            "no answer: a page says there was no such program and shows no gain or loss against it. Today's rule "
            "(`compare_length`)"
        ),
    )
    length_teens_only: bool = Field(
        default=False,
        description=(
            "Set with `length_not_run`: the season ran no camp session of the length but a teen program as long as it "
            "(which no length counts), so a page says so rather than a plain no program"
        ),
    )


# ============================================================================
# Cancellation Analysis
# ============================================================================


class TimeBucket(BaseModel):
    """A time distribution bucket."""

    label: str = Field(description="Bucket label (e.g. '< 30 days')")
    count: int = Field(description="Number of records in this bucket")
    percentage: float = Field(description="Percentage of total")


class RegistrationMonthBreakdown(BaseModel):
    """Breakdown by registration month."""

    month: str = Field(description="Month label (e.g. 'Nov 2025')")
    count: int = Field(description="Number of cancellations from this registration month")
    percentage: float = Field(description="Percentage of total")


class CancellationSessionBreakdown(BaseModel):
    """Per-session cancellation breakdown."""

    session_cm_id: int = Field(description="Session CampMinder ID")
    session_name: str = Field(description="Session name")
    session_type: str = Field(description="Its session_type")
    total_cancelled: int = Field(description="Total cancelled in this session")
    was_enrolled: int = Field(default=0, description="Cancelled after being enrolled")
    was_waitlisted: int = Field(default=0, description="Cancelled after being waitlisted")
    was_applied: int = Field(default=0, description="Cancelled after applying")
    other_prior_status: int = Field(
        default=0, description="Cancelled from other prior status (inquiry, incomplete, etc.)"
    )
    has_other_sessions: int = Field(default=0, description="Cancelled but enrolled in other session")
    no_other_sessions: int = Field(default=0, description="Cancelled with no remaining enrollment")
    session_swap_count: int = Field(default=0, description="Session swaps (cancelled and enrolled in another)")


class CancellationMetricsResponse(BaseModel):
    """Response model for cancellation analysis endpoint."""

    year: int = Field(description="Year for metrics")
    total_cancelled: int = Field(description="Total cancelled (unique persons)")
    was_enrolled: int | None = Field(
        description="Cancelled after being enrolled. None on a same-point read the status history can't rebuild"
    )
    was_waitlisted: int | None = Field(
        description="Cancelled after being waitlisted. None on a same-point read the status history can't rebuild"
    )
    was_applied: int | None = Field(default=0, description="Cancelled after applying (None as was_enrolled)")
    other_prior_status: int | None = Field(
        default=0, description="Cancelled from other prior status (inquiry, incomplete, etc.; None as was_enrolled)"
    )
    has_other_sessions: int = Field(description="Cancelled but enrolled in other session")
    no_other_sessions: int = Field(description="Cancelled with no remaining enrollment")
    total_re_enrolled: int | None = Field(
        default=0,
        description="Cancelled then later re-enrolled (recovery). None on a same-point read the status history "
        "can't rebuild",
    )
    session_swap_count: int = Field(default=0, description="Cancellations that are session swaps")
    true_departure_count: int = Field(default=0, description="True departures (not session swaps)")
    avg_days_to_cancellation: float | None = Field(
        default=None, description="Avg days between registration and cancellation (non-swaps)"
    )
    median_days_to_cancellation: float | None = Field(
        default=None, description="Median days between registration and cancellation (non-swaps)"
    )
    time_to_cancellation_buckets: list[TimeBucket] = Field(
        default_factory=list, description="Time-to-cancellation distribution"
    )
    by_registration_month: list[RegistrationMonthBreakdown] = Field(
        default_factory=list, description="Cancellations grouped by registration month"
    )
    by_session: list[CancellationSessionBreakdown] = Field(
        default_factory=list, description="Per-session cancellation breakdown"
    )
    by_grade: list[GradeBreakdown] = Field(default_factory=list, description="Cancellations by grade")
    by_gender: list[GenderBreakdown] = Field(default_factory=list, description="Cancellations by gender")
    gender_fallback_count: int = Field(
        default=0,
        description="Campers in the gender split with no Gender Identity answer, counted by the binary Gender field "
        "(owner ruling 58): the number the split's note states",
    )
    added_in: list[AddedInPart] = Field(
        default_factory=list,
        description=(
            "With picked_in: the embedded sessions of this year added to the picked session's match, each with its own "
            "cancelled campers. The page's figures count each camper once across them"
        ),
    )
    prior_basis: Literal["same_point", "final", "unavailable"] | None = Field(
        default=None,
        description=(
            "Set when same_point_of was asked (PM-8 A): 'same_point' when this year was read at the registration "
            "day that season has reached (cancelled by then, and enrolled elsewhere then), 'final' when it was read "
            "as it stands now (that season is over, or this year has no registration anchor), 'unavailable' when "
            "the season's registration dates could not be read or are not set (see prior_unavailable_reason): "
            "the figures are then the final read and must not be shown as a comparison"
        ),
    )
    prior_unavailable_reason: Literal["season_dates_unreadable", "no_registration_anchor"] | None = Field(
        default=None, description="Set with prior_basis 'unavailable': why the comparison cannot be worked out"
    )
    length_not_run: bool = Field(
        default=False,
        description=(
            "A session length was asked for (duration) and this season ran no camp session of it, so its zeros are "
            "no answer: a page says there was no such program and shows no gain or loss against it. Today's rule "
            "(`compare_length`)"
        ),
    )
    length_teens_only: bool = Field(
        default=False,
        description=(
            "Set with `length_not_run`: the season ran no camp session of the length but a teen program as long as it "
            "(which no length counts), so a page says so rather than a plain no program"
        ),
    )
    day_offset: int | None = Field(
        default=None,
        description="Same-point reads: the registration day (days from its anchor) the same_point_of season is on",
    )
    as_of_date: str | None = Field(
        default=None, description="Same-point reads: the last day (YYYY-MM-DD) this year was read through"
    )


# ============================================================================
# Drilldown (Chart Click-Through)
# ============================================================================


class DrilldownSession(BaseModel):
    """Session info for a deduped drilldown attendee."""

    session_name: str = Field(description="Session name")
    session_type: str = Field(description="Its session_type")
    session_cm_id: int = Field(description="Session CampMinder ID")
    effective_date: str | None = Field(
        None,
        description="This enrollment's Registered day, for one row per enrollment, as the row's own effective_date",
    )
    enrollment_date: str | None = Field(
        None, description="This enrollment's current-status instant (PostDate): Enrolled on, Cancelled or Applied"
    )


class DrilldownAttendee(BaseModel):
    """Attendee record for drill-down display.

    Contains person and enrollment info for displaying in a modal when
    clicking a chart segment.
    """

    person_id: int = Field(description="Person CampMinder ID")
    first_name: str = Field(description="First name")
    last_name: str = Field(description="Last name")
    preferred_name: str | None = Field(None, description="Preferred name if set")
    grade: int | None = Field(None, description="Grade level")
    gender: str | None = Field(None, description=GENDER_IDENTITY_DESCRIPTION)
    gender_field: str | None = Field(
        None,
        description="The binary Gender field (F / M / Other) as CampMinder holds it: the CSV's Gender field column",
    )
    gender_counted_by_field: bool = Field(
        False,
        description="True when gender is read from the Gender field because the camper has no identity answer "
        "(ruling 58): the modal marks the row with the note number",
    )
    age: int | None = Field(
        None, description="Season year minus birth year (the rule CampMinder uses); None without a birth date"
    )
    school: str | None = Field(None, description="School name")
    city: str | None = Field(None, description="City (parsed from address)")
    state: str | None = Field(None, description="State abbreviation (parsed from address)")
    years_at_camp: int | None = Field(None, description="Years at camp")
    enrollment_date: str | None = Field(None, description="Enrollment date for waitlist ordering")
    effective_date: str | None = Field(
        None,
        description="The day registered: EffectiveDate from CampMinder. On the Cancellations lists, the day applied "
        "that the page counts from",
    )
    session_name: str = Field(description="Session name")
    session_type: str = Field(description="Its session_type")
    session_cm_id: int = Field(description="Session CampMinder ID")
    status: str = Field(description="Enrollment status")
    is_returning: bool = Field(False, description="Whether camper is returning (years_at_camp > 1)")
    sessions: list[DrilldownSession] = Field(
        default_factory=list, description="All sessions for this person (populated for person-level breakdowns)"
    )
    enrolled_sessions: list[DrilldownSession] = Field(
        default_factory=list, description="Enrolled sessions (for waitlist breakdowns)"
    )
    zip: str | None = Field(
        None, description="Billing postal code of the primary childhood household (CSV only, decision 13)"
    )
    household_cm_id: int | None = Field(
        None,
        description="CampMinder id of the primary childhood household: the key the list groups by, and the CSV's Household ID (PR 6b)",
    )
    caregivers: list[str] = Field(
        default_factory=list,
        description="Caregiver names as stored in parent_names: the household's mailing-title order (CSV only, decision 44)",
    )
    retired_at: str = Field(
        "",
        description="When CampMinder stopped returning this person (owner ruling OD-08 = (a)): the PocketBase date as "
        'stored, for the CSV\'s "No longer in CampMinder since" column; "" while live. The row stays in the list, so '
        "the list still adds up to its bar, and wears no chip (owner, 2026-12-08)",
    )


class SessionLineageEntry(BaseModel):
    """One session's place in its lineage (``docs/reference/session-lineages.md``), for the frontend's pairing.

    Two sessions are "the same session" in two seasons when their keys are equal, the other's position is the season
    asked, and both roles are ``member`` or ``part``. The key is opaque: it is the lineage key, scoped to the session
    type for an id lineage (an ``ID:`` lineage pairs only within one type), so equality is the whole test.
    """

    year: int = Field(description="The CampMinder season the session is filed under")
    cm_id: int = Field(description="Session CampMinder ID")
    key: str = Field(description="Opaque pairing key: equal keys are one lineage")
    role: Literal["member", "part", "placeholder", "duplicate"] = Field(
        description="member or part pair; placeholder and duplicate never pair"
    )
    position: int = Field(description="The season the session occupies in its lineage's chain")


class SessionLineagesResponse(BaseModel):
    """Every scope session of every season, resolved through the session lineage table."""

    entries: list[SessionLineageEntry]
