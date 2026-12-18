"""Season facts API models (#3236): the season's own dates, kept outside the versioned aid rules."""

from __future__ import annotations

from datetime import date

from pydantic import BaseModel, Field


class SessionPriceOut(BaseModel):
    """A session's prices in dollars (a float, as every other aid schema sends money); null is blank."""

    cm_id: int
    price: float | None
    family_rate_standard: float | None
    family_rate_infant: float | None
    # An approved aid program claims this session, so it needs a price (typed-cost and closed-to-aid programs claim
    # none). False for a season with no approved rules. Computed server-side so a registrar without the aid view
    # permission still sees the rows.
    aid_claimed: bool
    # The claiming program prices per person: a Family Camp weekend takes two rates, not one price.
    per_person: bool


class SessionPriceIn(BaseModel):
    # A price is above 0, or blank: PocketBase stores blank as 0, so 0 itself is refused.
    cm_id: int
    price: float | None = Field(gt=0, allow_inf_nan=False)
    family_rate_standard: float | None = Field(gt=0, allow_inf_nan=False)
    family_rate_infant: float | None = Field(gt=0, allow_inf_nan=False)


class SessionPricesIn(BaseModel):
    prices: list[SessionPriceIn]


class SeasonFactsOut(BaseModel):
    year: int
    application_deadline: date | None
    # True once the season's Round 1 has posted: the deadline is refused from then on.
    locked: bool
    # Every camp_sessions row of the year, retired ones included, by cm_id.
    prices: list[SessionPriceOut]


class AidDeadlineIn(BaseModel):
    # null clears the deadline (a missing row means no deadline).
    application_deadline: date | None
