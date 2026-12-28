"""A family's past seasons, side by side (kindred#3526): what it asked for, what the camp and other funders gave, and
what was left of the session price, per program and season.

Money is aid dollars, positive, rounded to cents, as on the household page. None is "not known" or "nothing there"; 0
is a real zero. The words staff read are the screen's; this carries the facts.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

# A family's program buckets. They are never added together, except in a season whose aid was posted with no program.
PastProgramKey = Literal["summer", "bmitzvah", "family_camp", "adult_weekend", "family_school"]


class PastSharesOut(BaseModel):
    """Who paid the session price, in whole percents that always add to 100. Aid above the price fills the price in
    order (the camp's first, then grants), and the family's part is 0."""

    camp: int
    outside: int
    family: int


class PastFiguresOut(BaseModel):
    """One line's money: a season's, or one camper's in it."""

    price: float | None = Field(
        description="The sessions' price; None when any of them has none (see price_missing), or when there is no "
        "session to price: an aid request that names none"
    )
    asked: float | None = Field(description="The aid form's own figure; None when no form asked. Never a later ask")
    rounds: list[float | None] | None = Field(
        description="Round 1, 2 and 3 as posted (None: not posted). The whole list is None before 2026: not recorded"
    )
    camp: float | None = Field(
        description="The camp's aid. None: nothing posted yet (this season), or a camper's part was not recorded"
    )
    outside: float | None = Field(description="Outside grants. None: a camper's part was not recorded")
    family_share: float | None = Field(
        description="The price less camp aid and grants, never below 0. It is not what the family has paid"
    )
    over_price: float = Field(default=0, description="Aid beyond the price, when camp aid and grants pass it")
    camp_beyond_rounds: float = Field(
        default=0,
        description="How much more camp aid CampMinder holds than Round 1 to 3 add up to. 0 when rounds is None",
    )
    shares: PastSharesOut | None


class PastSessionOut(BaseModel):
    session_cm_id: int
    name: str
    session_type: str = Field(description="camp_sessions.session_type, which the short names go by; empty: not known")
    nights: int | None = Field(description="None when its dates are no stay: it meets all year, or on one day")
    price: float | None
    price_missing: Literal["no_fee_billed"] | None = Field(
        default=None,
        description="Why there is no price: no fee CampMinder billed that season could be told to be this session's",
    )
    people: int | None = Field(default=None, description="Family Camp: how many people the price is for")
    nights_before: int | None = Field(
        default=None,
        description="Its length the last season the family was there, when it was the same session and "
        "its length has changed since",
    )
    nights_before_year: int | None = None


class PastCamperOut(PastFiguresOut):
    person_cm_id: int = Field(description="0 is the household itself: a Family Camp line")
    first_name: str
    last_name: str
    sessions: list[PastSessionOut]
    split_recorded: bool = Field(
        description="False: the season's aid is known only for the family, not for each camper (camp and outside None)"
    )


class PastCampersChangedOut(BaseModel):
    """Who is different from the last season the family was in this program."""

    year: int
    count: int
    added: list[str] = Field(description="New since FIRST_SEASON: in no earlier season read")
    back: list[str] = Field(description="Not there that last season, but in an earlier one")
    gone: list[str]


class PastSeasonOut(BaseModel):
    year: int
    so_far: bool = Field(description="The season is still open: its figures can move")
    kind: Literal["here", "away"] = Field(
        description="away: nobody in the family was in this program that season. A season with nobody there that still "
        "holds aid is `here`, with no campers"
    )
    asked_not_here: float | None = Field(
        default=None, description="What aid forms asked for anyone who was not there. It is in no `asked`"
    )
    totals: PastFiguresOut | None = Field(description="None for a season away")
    aid_under_across: bool = Field(
        default=False, description="Its aid is on the `across` line of the same season, so totals carry none"
    )
    campers: list[PastCamperOut]
    campers_before: PastCampersChangedOut | None = None
    aid_without_program: float = Field(
        default=0, description="The part CampMinder holds with no program, counted here as the family's only one"
    )
    camp_not_split: float = Field(default=0, description="Camp aid in the total that is on no camper's line")
    outside_not_split: float = Field(default=0, description="Outside grants in the total that are on no camper's line")


class PastProgramOut(BaseModel):
    program: PastProgramKey
    seasons: list[PastSeasonOut] = Field(description="Newest first, with no year left out")


class PastAcrossOut(BaseModel):
    """A season whose aid was posted with no program while the family was in several: shown once, for all of them."""

    year: int
    so_far: bool
    programs: list[PastProgramKey] = Field(description="Empty: the family was in none, so no program can be told")
    aid_without_program: float
    totals: PastFiguresOut


class PastUndecidedOut(BaseModel):
    """Money posted under a description nobody has said who pays, so it is in no figure."""

    year: int
    amount: float


class PastSeasonsResponse(BaseModel):
    year: int
    household_cm_id: int
    first_season: int = Field(description="The earliest season this reads. It is no claim about the family's first")
    programs: list[PastProgramOut] = Field(description="Only programs with an ask or aid in one of the seasons")
    across: list[PastAcrossOut]
    undecided: list[PastUndecidedOut]
