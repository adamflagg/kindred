"""Pydantic models for Day 1 registration response."""

from pydantic import BaseModel, Field

from api.schemas.not_compared import SeasonsNotCompared
from api.schemas.today import AddedInPart


class Day1CategoryCounts(BaseModel):
    count: int = Field(
        description=(
            "Campers who applied in the first 24 hours (to 9am the day after the phase date), each once. A camper "
            "in two categories is one here, so it can be less than the categories added up"
        )
    )


class Day1Category(BaseModel):
    category: str = Field(description="'at_camp', 'quest', or 'teen'")
    label: str = Field(description="'At Camp', 'Quest', or 'Teens'")
    count: int = Field(description="Campers who applied in the first 24 hours, each once in this category")


class Day1TierData(BaseModel):
    tier: str = Field(description="'priority', 'early', or 'open'")
    tier_label: str = Field(description="'Priority Registration'")
    date: str = Field(description="ISO date of the tier opening")
    window_start: str = Field(description="ISO datetime with timezone")
    window_end: str = Field(description="ISO datetime with timezone")
    categories: list[Day1Category] = Field(
        description=(
            "The programs in the picked scope only, the same list in every year; 0 means no sign-ups that "
            "year, whether or not the program ran a matching session"
        )
    )
    total: Day1CategoryCounts
    approximate: bool = Field(
        False, description="True when some of the count is campers with no registration form time on file"
    )


class Day1YearData(BaseModel):
    year: int
    tiers: list[Day1TierData]
    added_in: list[AddedInPart] = Field(
        default_factory=list,
        description="With one session picked, the embedded sessions of this season added to its match (already in the "
        "counts), each with its own campers who applied in the first 24 hours of a phase",
    )
    this_year: list[Day1TierData] | None = Field(
        None,
        description="The season shown, counted without the sessions this one cancelled: what a change against this "
        "season sets beside its `tiers`. None when that is everybody",
    )
    not_compared: SeasonsNotCompared | None = Field(
        None, description="What the two seasons leave out of their change, because it was cancelled"
    )


class Day1Response(BaseModel):
    year: int
    tiers: list[Day1TierData]
    prior_years: list[Day1YearData] = Field(default_factory=list, description="2 prior years")
