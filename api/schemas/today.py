"""Analytics Today (#3207 PR 8): Session fill and Recent sign-ups."""

from typing import Literal

from pydantic import BaseModel, Field

from api.schemas.not_compared import SeasonsNotCompared
from api.utils.session_metrics import SessionLength


class TodayPriorPart(BaseModel):
    """One prior-year session in a folded figure's breakdown (#15 embedded add, #50 tooltip)."""

    name: str = Field(description="The prior-year session's name")
    prior: int = Field(description="Its prior-year figure, on the same basis as the folded figure")
    folded: bool = Field(
        description="True for an embedded session added to the figure (#15); false for last year's matched session"
    )


class AddedInPart(TodayPriorPart):
    """An embedded session of an earlier season that was added to a picked session's match there."""

    added_to: int = Field(
        description="The picked session it was added to: its CampMinder ID in the season it was picked in"
    )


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


class TodayTotal(BaseModel):
    """Session fill's total, by Forecast's rule: every session this year against every session last year."""

    prior: int | None = Field(description="Last year's side at the same registration day; None when it ran none")
    compared_enrolled: int | None = Field(
        description="This year's side: the rows' enrolled, without what last year cancelled, unless a picked length holds "
        "only part of a split. None when last year cancelled all of it: no change then, whatever else last year ran"
    )
    outside_rows: dict[str, list[ForecastOutsideRow]] = Field(description="Forecast's grey rows, by section")


class TodayLengthComparison(BaseModel):
    """What the headline and Pace compare with session lengths picked: every session that long in each season."""

    durations: list[SessionLength] = Field(
        description="The lengths this compares, as the ``duration`` filter names them"
    )
    prior: int | None = Field(
        description=(
            "Last year's enrolled camper-sessions, at the same registration day, in every session of the picked "
            "lengths, all-gender cabins included. None when a season ran none (`missing_year`)"
        )
    )
    counted: list[TodayPriorPart] = Field(
        description="The last-year sessions `prior` adds up, largest first; empty when a season ran none"
    )
    missing_year: int | None = Field(
        description="The season that ran no session of the picked length, so there is no gain or loss to show"
    )
    not_run: list[SessionLength] = Field(
        default_factory=list,
        description="The picked lengths last year ran no session of, while it ran another of them. Empty with one picked",
    )
    teens_only: bool = Field(
        default=False,
        description=(
            "Set with `missing_year`: that season ran no camp session of the length, but a teen program as long as it "
            "(which no length counts). The page says so instead of a plain no program"
        ),
    )


class TodayLengthRow(BaseModel):
    """One program length: this year's camp sessions of it beside every one last year ran."""

    length: str = Field(description="The length, as the ``duration`` filter names it")
    session_cm_ids: list[int] = Field(
        description="This year's rows of the length, in session order; empty when this year runs none"
    )
    prior: int | None = Field(
        description=(
            "Last year's enrolled camper-sessions, at the same registration day, in every session of the length, "
            "all-gender cabins included. None when last year ran none, or there is no same day to read"
        )
    )
    prior_sessions: list[TodayPriorPart] = Field(description="The sessions `prior` adds up, in date order")


class TodayLengths(BaseModel):
    """Session fill's camp sessions again, by program length: a session counts under its own length in its own season."""

    rows: list[TodayLengthRow] = Field(description="Shortest first; every length either season ran")


class TodaySessionPart(BaseModel):
    """One cabin group of a session (Girls, Boys, AG), or the whole of a quest or teen program (""). The session's Max is
    never split between them."""

    label: Literal["Girls", "Boys", "AG", ""] = Field(description="The cabin group; empty for a one-part row")
    enrolled: int = Field(description="Enrolled camper-sessions")
    waitlisted: int = Field(description="Waitlisted camper-sessions")
    prior: int | None = Field(
        description="Last year's figure for this group; None when the session has no match, or is part of a split"
    )
    prior_parts: list[TodayPriorPart] | None = Field(
        None,
        description="The breakdown when embedded sessions folded into this group's figure: the main session first",
    )


class TodaySessionRow(BaseModel):
    """A session this year, with its own match last year (ruling #15)."""

    session_cm_id: int = Field(description="Session CampMinder ID; 0 for a teen program row (SCIT, TLI)")
    session_name: str
    session_type: str
    enrolled: int = Field(description="Enrolled camper-sessions, all-gender cabins included")
    waitlisted: int
    max: int | None = Field(
        description="The session's Max, its all-gender cabins' added, as Availability reads it; None when any has none"
    )
    max_missing: list[str] | None = Field(
        None, description="When only some of the session and its cabins have a Max: the ones with none (`max` is None)"
    )
    goal: int | None = Field(
        description=(
            "The budget config's participant goal, a session's all-gender cabins' added; None when any of them has none"
        )
    )
    goal_missing: list[str] | None = Field(
        None,
        description="When a session or its all-gender cabins have goals only in part: the ones with none (`goal` is None)",
    )
    prior: int | None = Field(
        description=(
            "Last year's enrolled camper-sessions in the matched session, plus the unmatched embedded sessions "
            "it contains (#15); each camper once across them on a split's or merge's row (`split_with`, `merged`). "
            "None when nothing matches, and on a split's rows that do not carry its comparison"
        )
    )
    prior_parts: list[TodayPriorPart] | None = Field(
        None,
        description=(
            "The breakdown when embedded sessions folded into the figure, or several sessions match: the matched ones "
            "first. When campers held more than one of them, a last, negative line takes the repeats off"
        ),
    )
    merged: bool = Field(
        False,
        description="Several of last year's sessions continue in this row, so `prior` counts each of their campers once",
    )
    compared_enrolled: int | None = Field(
        None,
        description=(
            "Set on the one row that carries a split's comparison (several sessions this year continue one of last "
            "year's): this year's campers in all its parts, each counted once, the figure `prior` compares with. "
            "None on every other row, whose own `enrolled` compares"
        ),
    )
    split_with: list[str] | None = Field(
        None,
        description=(
            "For a part of a split: on the row that carries the comparison, the other parts' names; on the others, "
            "the name of that row's session. None for any other session"
        ),
    )
    split_length: SessionLength | None = Field(
        None,
        description=(
            "On a part compared on another row (`split_with`): how long that row's session runs, as a length pick can leave it "
            "out of view"
        ),
    )
    parts: list[TodaySessionPart]


class TodaySessionsResponse(BaseModel):
    year: int
    prior_year: int
    session_types: dict[str, str] = Field(
        default_factory=dict,
        description=(
            "Each session's session_type by its name, for this season and each one it is compared with. The answer lists "
            "sessions by name alone in places, and this tells a session from any other line"
        ),
    )
    rows: list[TodaySessionRow] = Field(description="This year's sessions in session order (ruling #14)")
    total: TodayTotal | None = Field(None, description="None with a session picked, or no same registration day")
    limited_threshold: int = Field(description="The Availability page's 'limited' threshold, in percent")
    season_has_goals: bool = Field(
        description=(
            "Whether any participant goal is entered for the season, whatever this answer's pick shows. Today opens "
            "on the budget goal, and on Max only in a season with none"
        )
    )
    prior_basis: Literal["same_point"] | None = Field(
        None,
        description=(
            "same_point: last year at the same registration day, all year (PM-8 A: Today never compares with "
            "last year's final). None: no comparison, see prior_unavailable_reason"
        ),
    )
    prior_unavailable_reason: (
        Literal["registration_dates_unreadable", "season_dates_unreadable", "no_registration_anchor"] | None
    ) = Field(
        None,
        description=(
            "Why there is no comparison: this season or last has no registration anchor to read a day from, or this "
            "season's ('season_dates_unreadable') or last's ('registration_dates_unreadable') could not be read"
        ),
    )
    day_offset: int | None = Field(None, description="This season's registration day (0 = the priority date)")
    as_of_date: str | None = Field(None, description="The day last year was read at (YYYY-MM-DD)")
    headline_prior: int | None = Field(
        None,
        description=(
            "#51: with one session picked, when embedded sessions fold into it or it is part of a split or merge, last "
            "year's enrolled campers in the sessions it compares with and the folded ones, each once. None otherwise"
        ),
    )
    headline_compared: int | None = Field(
        None,
        description=(
            "This year's side of the headline's change when last year cancelled a session in view: the campers in the "
            "others. None when the change compares everybody the headline counts"
        ),
    )
    not_compared: SeasonsNotCompared | None = Field(
        None,
        description="What last year or this year cancelled, so no change counts it. None with no comparison at all",
    )
    picked_parts: list[str] | None = Field(
        None,
        description=(
            "With a session picked that runs in parts (by its session lineage): the parts' names, in date order, "
            "which the page counts together. None for any other scope"
        ),
    )
    length: TodayLengthComparison | None = Field(
        None,
        description=(
            "With a session length picked: what the headline and Pace compare, every session of the length in each "
            "season. None with no length picked, or no same registration day to read"
        ),
    )
    lengths: TodayLengths | None = Field(
        None,
        description=(
            "The camp sessions by program length; with lengths picked, their rows alone. None with a session picked (At Camp "
            "picked whole beside it keeps them), and where the scope has no camp session (Quests and teen programs have no length)"
        ),
    )
    durations: list[SessionLength] = Field(
        default_factory=list,
        description=(
            "The lengths picked: `rows` and `lengths` are the ones of those lengths, with the figures they have with none "
            "picked"
        ),
    )
    length_teens_only: bool = Field(
        default=False,
        description=(
            "Set where this year ran no camp session of the length picked but a teen program as long as it (which no "
            "length counts), so the empty table says so rather than a plain no program"
        ),
    )


class RecentSignupLine(BaseModel):
    """One camper on one Enrolled-on day (decision 40)."""

    person_id: int = Field(description="Person CampMinder ID")
    first_name: str
    last_name: str
    preferred_name: str | None = None
    day: str = Field(description="Enrolled on, the camp-time day (YYYY-MM-DD)")
    sessions: list[str] = Field(description="The sessions enrolled in that day, in session order")
    is_new: bool = Field(description="New to camp (CampMinder's Years At Camp is 1)")
    is_second: bool = Field(description="Already held a summer session this season from an earlier day")


class RecentSignupsResponse(BaseModel):
    year: int
    since: str = Field(description="The window's first day (YYYY-MM-DD): today and the 6 days before it")
    today: str = Field(description="The camp-time day the window ends on (YYYY-MM-DD)")
    session_types: dict[str, str] = Field(
        default_factory=dict,
        description="Each session's session_type by its name: a line lists its sessions by name alone, and this tells a session from any other line",
    )
    lines: list[RecentSignupLine] = Field(description="At most 6, newest first")
    enrollments: int = Field(description="Enrollments in scope whose Enrolled on day is in the window")
    waitlist_joins: int = Field(
        description="Campers in scope who joined a waitlist in the same window, wherever they are now: the day the sync first saw them waitlisted (status history, camp-time day), or their registration day when they were waitlisted before the first sync saw them"
    )
