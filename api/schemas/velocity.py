"""Pydantic models for registration velocity response."""

from typing import Literal

from pydantic import BaseModel, Field

from api.schemas.not_compared import SeasonsNotCompared

# #2898 owner answer #78: Velocity's split reads the Gender field (cabin pacing, the default) or gender identity.
GenderBasis = Literal["field", "identity"]


class DailyDataPoint(BaseModel):
    date: str = Field(description="ISO date YYYY-MM-DD")
    day_offset: int = Field(description="Days since season start. 0 = Day 1 (priority reg day)")
    gross_enrolled: int = Field(description="Campers who had applied by this day, each once")
    enrolled: int = Field(
        description=(
            "Camper-sessions enrolled on this day: no waitlisted or not yet approved campers. "
            "Cancellation metric: the cumulative cancelled count"
        )
    )
    cancelled: int = Field(description="Camper-sessions enrolled earlier that had left by this day")
    daily_new: int = Field(0, description="Campers who first applied on this day")
    daily_enrolled: int = Field(0, description="Camper-sessions enrolled on this day")
    daily_cancelled: int = Field(0, description="Camper-sessions that left on this day")


class WeeklyDataPoint(BaseModel):
    week_number: int = Field(description="1-based week offset from season start")
    week_label: str = Field(description="Human-readable label like 'Wk 1 (Nov 12–18)'")
    week_start: str = Field(description="ISO date of the first day of this week bucket")
    week_end: str = Field(description="ISO date of the last day of this week bucket")
    is_partial: bool = Field(False, description="True if current week is incomplete")
    days_in_week: int = Field(7, description="Days elapsed in this week bucket (1-7)")
    enrolled: int = Field(description="Camper-sessions enrolled at the end of this week")
    gross_enrolled: int = Field(0, description="Campers who had applied by the end of this week, each once")
    weekly_new: int = Field(0, description="Campers who first applied in this week")
    weekly_enrolled: int = Field(0, description="Camper-sessions enrolled in this week")
    weekly_cancelled: int = Field(0, description="Camper-sessions that left in this week")
    delta: int = Field(
        description=(
            "The week's change in enrolled: weekly_enrolled - weekly_cancelled, except for a camper who left a session "
            "and joined it again later, out in one week and back in another"
        )
    )


class VelocityCurve(BaseModel):
    year: int
    session_cm_id: int | None = Field(None, description="None = combined across sessions")
    session_name: str | None = None
    gender: str | None = Field(
        None,
        description=(
            "None=all; Gender field split: 'M'=boys, 'F'=girls; gender identity split: one of the five groups "
            "(Girl/woman, Boy/man, Non-binary, Another identity, No answer)"
        ),
    )
    weekly: list[WeeklyDataPoint]
    daily: list[DailyDataPoint] = Field(
        default_factory=list, description="Daily granularity data for cumulative charts"
    )


class LengthRan(BaseModel):
    """Whether a season ran the picked session length, in the words Registration's responses use."""

    length_not_run: bool = Field(
        False,
        description=(
            "A session length was asked for (duration) and this season ran no camp session of it, so it has no figure: "
            "a page says so and shows no gain or loss against it"
        ),
    )
    length_teens_only: bool = Field(
        False, description="Set with `length_not_run`: only a teen program ran that length, which no length counts"
    )


class ThisYearBeside(BaseModel):
    """The season shown, counted without the sessions an earlier one cancelled: what a change against that season reads
    in place of the season's own line, which keeps them."""

    daily: list[DailyDataPoint]
    weekly: list[WeeklyDataPoint]
    by_gender: list[VelocityCurve] = Field(default_factory=list)


class PriorYearVelocity(LengthRan):
    year: int
    daily: list[DailyDataPoint] = Field(default_factory=list)
    weekly: list[WeeklyDataPoint] = Field(default_factory=list)
    at_current_point: int | None = Field(
        None,
        description=(
            "This year's value on the same registration day as the current year's latest point "
            "(greatest day_offset <= current_day_offset). Enrollment metric: enrolled; "
            "cancellation metric: cumulative cancelled. None when this year has no records"
        ),
    )
    applications_at_current_point: int | None = Field(
        None, description="Campers who had applied by that same day; None on the cancellation metric"
    )
    beside: ThisYearBeside | None = Field(
        None, description="Set when this season cancelled a session in view that the season shown runs"
    )


class PhaseMarker(BaseModel):
    phase: str = Field(description="Registration phase: priority, early, open")
    date: str = Field(description="ISO date")
    label: str = Field(description="Display label")
    week_number: int = Field(description="1-based week offset from season start")


class SessionGenderBreakdown(BaseModel):
    session_cm_id: int
    session_name: str | None = None
    boys_enrolled: int
    girls_enrolled: int
    by_identity: dict[str, int] = Field(
        default_factory=dict,
        description="Gender identity split only: count per identity group with any campers; empty on the Gender field",
    )
    applications: dict[str, int] = Field(
        default_factory=dict,
        description=(
            "Campers who applied to this session, by 'M'/'F' or identity group (those with any); empty on the "
            "cancellation metric"
        ),
    )


class PriorYearCancelledSummary(BaseModel):
    year: int
    cancelled_at_current_week: int | None = Field(
        None, description="Cancelled count on the same registration day (day offset) as the current year's latest"
    )
    cancelled_final: int | None = Field(
        None, description="Total cancelled for that year; None when the year has no cancellation data"
    )
    has_cancellation_data: bool = Field(
        True, description="False exactly when cancelled_final is None because the year has no registration records"
    )
    beside: int | None = Field(
        None,
        description="The season shown's cancelled_to_date without the sessions this year cancelled. None when it is the same",
    )


class PriorSessionPart(BaseModel):
    """One session's share of a prior summary that has sessions added in. The figures are the summary's own four.

    On a row that counts a camper once (a split or a merge), a last part named "in more than one" takes the repeats off:
    its figures are below zero."""

    name: str
    folded: bool = Field(description="An embedded session added to this one, as Today does; False for the match itself")
    enrolled_at_current_week: int | None = None
    final_enrolled: int
    applications_at_current_week: int | None = None
    final_applications: int | None = None


class PriorYearSessionSummary(BaseModel):
    """What one session compares with in a prior year. Every figure includes the sessions added in (``parts``)."""

    year: int
    session_name: str | None = None
    session_cm_id: int | None = None
    current_session_cm_id: int | None = Field(
        None,
        description=(
            "The current-year session this prior session is 'the same session' as "
            "(through the session lineage table); None when no current session matches, and always None with a "
            "session length picked, which compares as one total"
        ),
    )
    enrolled_at_current_week: int | None = Field(
        None,
        description=(
            "Prior session's value on the same registration day (day offset) as the current year's latest point "
            "(cancellation metric: cumulative cancelled); field name kept for API stability"
        ),
    )
    final_enrolled: int = Field(description="The session's value at the end of the prior year")
    applications_at_current_week: int | None = Field(
        None, description="Campers who had applied to it by that same day; None on the cancellation metric"
    )
    final_applications: int | None = Field(
        None, description="Campers who applied to it by the end of the prior year; None on the cancellation metric"
    )
    parts: list[PriorSessionPart] = Field(
        default_factory=list,
        description=(
            "Set when embedded sessions of that year were added in: they ran inside this session's dates and nothing in "
            "the viewed year continues them (Today's rule, `season_pairing.py`). The session itself comes first; an "
            "added session has no summary of its own"
        ),
    )


class GenderHistoryGap(BaseModel):
    """Cancellation Velocity, split by gender: how much of a season's total the gender lines cannot show.

    On the Gender field's boys and girls lines a camper with another or no answer has no line, so they are in the
    total but never on a line. The identity lines hold every answer.
    """

    year: int
    unseen_count: int = Field(description="The season's cancellation total minus the gender lines' sum (never below 0)")


class VelocityResponse(LengthRan):
    year: int
    prior_basis: Literal["same_point", "final", "unavailable"] = Field(
        "same_point",
        description=(
            "#3207 PR 12, ruling #98: the viewed season decides how the pace card reads prior seasons. 'same_point' "
            "while it is live (read_live_same_point, before its priority date included), 'final' once it is over, "
            "'unavailable' when its registration dates could not be read or are not set (MG-8): no pace comparison"
        ),
    )
    prior_unavailable_reason: Literal["season_dates_unreadable", "no_registration_anchor"] | None = Field(
        None, description="Set with prior_basis 'unavailable': why the comparison cannot be worked out"
    )
    season_start: str = Field(description="ISO date of season start (priority or early registration date)")
    combined: VelocityCurve
    by_session: list[VelocityCurve]
    by_gender: list[VelocityCurve] = Field(
        default_factory=list,
        description="Empty when not split; [M, F] on the Gender field; the identity groups with any campers on identity",
    )
    gender_basis: GenderBasis = Field("field", description="Which gender the split reads (#2898 answer #78)")
    gender_fallback_count: int = Field(
        0,
        description=(
            "Gender identity split: this season's campers with no identity answer, counted by the Gender field "
            "(ruling 58). 0 on the Gender field or when not split"
        ),
    )
    prior_year_gender_fallback_counts: dict[int, int] = Field(
        default_factory=dict,
        description="The same count for each compared prior year above 0 (gender identity split only)",
    )
    gender_history_gaps: list[GenderHistoryGap] = Field(
        default_factory=list,
        description=(
            "Cancellation metric split by gender only: one entry for this season, then each compared prior season "
            "in request order, saying how many cancellations the gender lines cannot show"
        ),
    )
    not_compared: dict[int, SeasonsNotCompared] = Field(
        default_factory=dict,
        description="By compare year, what the two seasons leave out of their change because it was cancelled. A year "
        "with nothing left to compare (nothing_left) has no line and no figures",
    )
    prior_years: list[PriorYearVelocity]
    prior_year_by_gender: list[VelocityCurve] = Field(default_factory=list, description="Prior year gender curves")
    phase_markers: list[PhaseMarker]
    warnings: list[str] = Field(default_factory=list)
    session_gender_breakdown: list[SessionGenderBreakdown] = Field(default_factory=list)
    cancelled_to_date: int | None = Field(None, description="Total cancellations for current year through latest week")
    prior_year_cancelled_to_date: list[PriorYearCancelledSummary] = Field(default_factory=list)
    prior_year_session_summaries: list[PriorYearSessionSummary] = Field(default_factory=list)
    prior_year_season_starts: dict[int, str] = Field(
        default_factory=dict,
        description="Season start date (ISO) for each prior year, for tooltip date computation",
    )
    prior_year_phase_markers: dict[int, list[PhaseMarker]] = Field(
        default_factory=dict,
        description=(
            "Each compared season's own registration openings. The seasons are lined up on the first day of "
            "registration, so one can be open to all on a day when the other is not"
        ),
    )
    current_day_offset: int | None = Field(
        None, description="Day offset of the current year's latest daily point; None when there is no daily data"
    )
    today_day_offset: int | None = Field(
        None, description="(today - season_start) in days while the season is live, else None; drives the TODAY line"
    )
    session_swap_count: int = Field(
        0,
        description="Cancellations whose camper is still enrolled in another session of the view: a share of cancelled_to_date",
    )
    departed_camper_count: int = Field(
        0, description="Campers behind the other cancellations, each counted once: enrolled in no session of the view"
    )
    daily: list[DailyDataPoint] = Field(default_factory=list, description="Combined daily data for cumulative charts")
    weekly: list[WeeklyDataPoint] = Field(
        default_factory=list, description="Combined weekly data for delta chart + WoW table"
    )
