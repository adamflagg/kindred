"""Pydantic models for Day 1 registration response."""

from pydantic import BaseModel, Field


class Day1CategoryCounts(BaseModel):
    count: int = Field(description="Number of enrollments in the first two days (phase date and the next day)")


class Day1Category(BaseModel):
    category: str = Field(description="'at_camp', 'quest', or 'teen'")
    label: str = Field(description="'At Camp', 'Quest', or 'Teens'")
    count: int = Field(description="Enrollments in the first two days for this category")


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
    approximate: bool = Field(False, description="True when using date-only fallback")
    opening_day: bool = Field(
        False,
        description=(
            "True on this tier's opening date itself (camp today, current year only): the year holds "
            "only that day until the next morning's sync, so the page reads 'updates tomorrow'"
        ),
    )


class Day1YearData(BaseModel):
    year: int
    tiers: list[Day1TierData]


class Day1Response(BaseModel):
    year: int
    tiers: list[Day1TierData]
    prior_years: list[Day1YearData] = Field(default_factory=list, description="2 prior years")
