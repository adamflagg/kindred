"""Pydantic models for Day 1 registration response."""

from pydantic import BaseModel, Field


class Day1CategoryCounts(BaseModel):
    count: int = Field(
        description="Enrollments signed up for in the first 24 hours (to 9am the day after the phase date)"
    )


class Day1Category(BaseModel):
    category: str = Field(description="'at_camp', 'quest', or 'teen'")
    label: str = Field(description="'At Camp', 'Quest', or 'Teens'")
    count: int = Field(description="Enrollments signed up for in the first 24 hours, for this category")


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
    pending: bool = Field(
        False,
        description=(
            "True on this tier's opening date and the day after (camp today, current year only): the 24 "
            "hours are still running, or the office is still approving them, and a sign-up counts once it "
            "is approved. The page reads 'updates tomorrow' in place of the comparison"
        ),
    )


class Day1YearData(BaseModel):
    year: int
    tiers: list[Day1TierData]


class Day1Response(BaseModel):
    year: int
    tiers: list[Day1TierData]
    prior_years: list[Day1YearData] = Field(default_factory=list, description="2 prior years")
