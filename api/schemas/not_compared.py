"""What is not compared with another season, because camp cancelled the same session there
(`api/services/season_pairing.left_out`). The screens say it in one note."""

from __future__ import annotations

from pydantic import BaseModel, Field


class ApartSession(BaseModel):
    """A session whose match in the other season was cancelled. SCIT, TLI and Hebrew are one each."""

    cm_id: int
    name: str
    session_type: str = Field(description="As on the rows, so the page names it as it names them")
    campers: int | None = Field(
        None,
        description="Its campers as the page counts them, its all-gender cabins' and those of a session added in to it "
        "included; null where the page gives no count",
    )


class NotCompared(BaseModel):
    """What a season beside one or two earlier ones leaves out."""

    this_year: list[ApartSession] = Field(
        default_factory=list,
        description="This season's, cancelled last year: in this season's own figures, and in no change",
    )
    prior: list[ApartSession] = Field(
        default_factory=list, description="Last year's, cancelled this season: in none of last year's figures"
    )
    two_year: list[ApartSession] = Field(
        default_factory=list, description="The same of two years back, on a page that shows it"
    )


class SeasonsNotCompared(NotCompared):
    """The same for two seasons in one view of a page (its session types and what is picked)."""

    cancelled_seasons: list[int] = Field(
        default_factory=list, description="Of the two, a season whose every summer session was cancelled"
    )
    nothing_left: bool = Field(
        False,
        description="One of the two has no session left to compare, because of a cancellation: the page shows no "
        "comparison, never one with 0",
    )
