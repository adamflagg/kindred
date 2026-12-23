"""Pydantic models for registration forecast response.

Per-session forecast data with budget goals and revenue projections, and the same season by program length.
"""

from typing import Literal

from pydantic import BaseModel, Field

from api.schemas.today import TodayPriorPart
from api.utils.session_metrics import SessionLength

Opening = Literal["priority", "early", "open"]
"""A registration opening (``camp_calendar.REGISTRATION_TIERS``)."""


class WeekOption(BaseModel):
    week_number: int = Field(description="1-based week number from registration anchor")
    day_offset: int = Field(description="Days since registration anchor (canonical param for forecast)")
    label: str = Field(description="Display label, e.g. 'Week 5 · Nov 19'")
    is_today: bool = Field(description="Whether this entry represents today's live data")
    opening: Opening | None = Field(
        None,
        description=(
            "Set on 'Priority Day 1' and the like: the forecast's `opening` param, sent instead of `day_offset`, since "
            "each earlier season is read at its own opening"
        ),
    )


class SessionForecast(BaseModel):
    session_cm_id: int = Field(description="Session CampMinder ID")
    session_name: str = Field(description="Session display name")
    session_type: str = Field(description="main, embedded, ag, quest, scit, tli, or total")
    parent_cm_id: int | None = Field(
        None,
        description=(
            "Set on an all-gender cabin: the session row that already counts it (enrolled, waitlist, prior years, goal "
            "and revenue). None on every row that counts on its own"
        ),
    )
    participant_goal: int | None = Field(
        None,
        description=(
            "Target enrollment from the budget config. A session's adds its all-gender cabins'; None when any of them "
            "has none (`goal_missing`), never a partial total"
        ),
    )
    goal_missing: list[str] | None = Field(
        None,
        description=(
            "When some of a session's parts have a goal and some do not: the ones with none, which is why "
            "`participant_goal` is None"
        ),
    )
    goal_enrolled: int | None = Field(
        None,
        description=(
            "On a total: the campers in the sessions whose goal is complete, the figure `participant_goal` is compared "
            "with (as on Today's total). `enrolled` stays everyone. None on a session row and when no session has a goal"
        ),
    )
    price: float | None = Field(None, description="Per-participant price from the session record")
    enrolled: int = Field(description="Current enrolled count")
    waitlisted: int | None = Field(
        description="Current waitlist count; None in week mode (a past waitlist cannot be rebuilt)"
    )
    pct_of_goal: float | None = Field(None, description="enrolled / goal * 100")
    prior_year_count: int | None = Field(
        None,
        description=(
            "Last year's figure for the session, paired as Today pairs it (`season_pairing.py`): its lineage match with its "
            "all-gender cabins, plus the embedded sessions with no match this year that it contains. None when nothing "
            "matches, and on a split's rows that do not carry its comparison"
        ),
    )
    two_year_prior_count: int | None = Field(None, description="The same figure two years ago")
    prior_parts: list[TodayPriorPart] | None = Field(
        None,
        description="What `prior_year_count` adds up, when that is more than one session; the matched ones first",
    )
    two_year_parts: list[TodayPriorPart] | None = Field(None, description="The same for `two_year_prior_count`")
    prior_cabins_not_offered: int | None = Field(
        None,
        description=(
            "Last year's campers in the session's all-gender cabins that no cabin row this year shows, counted in "
            "`prior_year_count`"
        ),
    )
    compared_enrolled: int | None = Field(
        None,
        description=(
            "On the row that carries a split's comparison: this year's campers in all its parts, each once, the figure "
            "`prior_year_count` compares with. On the total with a length picked, when a split runs in two lengths: this "
            "year's side of the change. None elsewhere, where `enrolled` compares"
        ),
    )
    split_with: list[str] | None = Field(
        None,
        description=(
            "For a part of a split: on the row that carries the comparison, the other parts' names; on the others, that "
            "row's name"
        ),
    )
    split_length: SessionLength | None = Field(
        None,
        description=(
            "On a part compared on another row (`split_with`): how long that row's session runs, as a length pick can leave it "
            "out of view"
        ),
    )
    two_year_split_with: list[str] | None = Field(None, description="The same for `two_year_prior_count`")
    two_year_split_length: SessionLength | None = Field(None, description="The same for `two_year_split_with`")
    participants_vs_budget: int | None = Field(None, description="enrolled - participant_goal")
    participants_vs_prior_year: int | None = Field(
        None, description="enrolled (or compared_enrolled) - prior_year_count"
    )
    budget_revenue: float | None = Field(None, description="goal * fee")
    actual_revenue: float | None = Field(None, description="enrolled * fee")
    revenue_delta: float | None = Field(None, description="actual_revenue - budget_revenue")
    revenue_pct: float | None = Field(None, description="actual / budget * 100")
    enrolled_boys: int | None = Field(None, description="Enrolled male count (from reconstruction or live)")
    enrolled_girls: int | None = Field(None, description="Enrolled female count (from reconstruction or live)")


class ForecastOutsideRow(BaseModel):
    """What a section's comparison counts beyond its session rows, so the rows shown add up to its totals."""

    kind: Literal["not_offered", "repeats"] = Field(
        description=(
            "not_offered: sessions that year that nothing this year continues; repeats: the places of campers who held "
            "two sessions a split or a merge links, whom the session's row counts once"
        )
    )
    enrolled: int | None = Field(
        None,
        description=(
            "repeats: this year's second places in a split. Its rows' own enrolled count them already; only their "
            "comparison leaves them out"
        ),
    )
    prior_year_count: int | None = None
    two_year_prior_count: int | None = None
    prior_parts: list[TodayPriorPart] | None = Field(None, description="not_offered: the sessions by name")
    two_year_parts: list[TodayPriorPart] | None = None


class LengthSession(BaseModel):
    """One session counted in a length, its all-gender cabins with it."""

    name: str
    count: int


class LengthOwnComparison(BaseModel):
    """A session's own comparison, for a length last year ran none of."""

    session_name: str
    enrolled: int = Field(description="This year's figure: a split's parts together, each camper once")
    prior_year_count: int | None = Field(None, description="As on the session's row; None when nothing matches")
    prior_sessions: list[str] = Field(description="The last-year sessions that figure counts")
    prior_beds: int | None = Field(None, description="Their beds; None when any of them has none planned")
    split_with: list[str] | None = Field(None, description="As on the session's row")
    split_length: SessionLength | None = Field(None, description="As on the session's row")


class ForecastLengthRow(BaseModel):
    """Every camp session of one length, whatever its lineage."""

    length: SessionLength | Literal["unknown"] | None = Field(description="None on the total")
    sessions: list[LengthSession] = Field(description="This year's sessions of this length, largest first")
    prior_sessions: list[LengthSession]
    two_year_sessions: list[LengthSession]
    enrolled: int
    prior_year_count: int | None = Field(None, description="None when last year ran no session of this length")
    participants_vs_prior_year: int | None = Field(None, description="None when either season ran none")
    two_year_prior_count: int | None = None
    participant_goal: int | None = Field(None, description="The sessions' goals added up; None when any has none")
    goal_enrolled: int | None = Field(
        None, description="On the total: the campers in the sessions with a goal, which `pct_of_goal` divides"
    )
    pct_of_goal: float | None = None
    beds: int | None = Field(None, description="Availability's beds added up; None when any session has none planned")
    prior_beds: int | None = None
    by_session: list[LengthOwnComparison] | None = Field(
        None, description="When last year ran none of this length: each session's own comparison instead"
    )


class ForecastLengthTable(BaseModel):
    rows: list[ForecastLengthRow] = Field(description="Shortest first: every length any of the three seasons ran")
    total: ForecastLengthRow | None = Field(
        description="The camp section's own totals. None with a length picked: its one row needs none"
    )


class ForecastResponse(BaseModel):
    year: int
    sessions: list[SessionForecast] = Field(description="Per-session forecast data")
    grand_total: SessionForecast = Field(description="Summed totals across sessions")
    week_number: int | None = Field(None, description="Week number relative to registration anchor")
    day_offset: int | None = Field(None, description="Days since registration anchor")
    prior_basis: Literal["same_point", "final", "unavailable"] = Field(
        "final",
        description=(
            "same_point: prior years counted at the same registration day; final: their final enrollment; "
            "unavailable: the season's registration dates could not be read or are not set, so the prior "
            "columns are no comparison (they carry the final read and must not be shown)"
        ),
    )
    prior_unavailable_reason: Literal["season_dates_unreadable", "no_registration_anchor"] | None = Field(
        None, description="Set with prior_basis 'unavailable': why the comparison cannot be worked out"
    )
    opening: Opening | None = Field(
        None,
        description=(
            "Set when Day 1 of an opening was asked for: every season is read at the end of the day after its own"
        ),
    )
    as_of_date: str | None = Field(None, description="A past read: the day whose end this season is counted at")
    prior_as_of_date: str | None = Field(None, description="Same-point reads: the day last year is counted at")
    section_totals: dict[str, SessionForecast] = Field(
        default_factory=dict,
        description=(
            "Totals by section: camp (main/embedded/ag), quest, teen (scit/tli). Each session, goal and price counts "
            "once; the prior years are the section's whole scope that year. With a length picked, the rows shown: each "
            "session's own match, and `outside_rows`"
        ),
    )
    outside_rows: dict[str, list[ForecastOutsideRow]] = Field(
        default_factory=dict, description="By section: what the prior totals count beyond the rows; absent when nothing"
    )
    lengths: ForecastLengthTable | None = Field(
        None,
        description=(
            "At Camp by program length; with a length picked, its row alone. None with a session picked, and in a scope "
            "with no camp sessions"
        ),
    )
    duration: SessionLength | None = Field(
        None,
        description=(
            "The length picked: `sessions` and `lengths` are the ones of that length, with the figures they have with "
            "none picked"
        ),
    )
    length_teens_only: bool = Field(
        default=False,
        description=(
            "Set where this year ran no camp session of the length picked but a teen program as long as it (which no "
            "length counts), so the empty table says so rather than a plain no program"
        ),
    )
