"""Season facts API models (#3236): the season's own dates, kept outside the versioned aid rules."""

from __future__ import annotations

from datetime import date

from pydantic import BaseModel


class SeasonFactsOut(BaseModel):
    year: int
    application_deadline: date | None
    # True once the season's Round 1 has posted: the deadline is refused from then on.
    locked: bool


class AidDeadlineIn(BaseModel):
    # null clears the deadline (a missing row means no deadline).
    application_deadline: date | None
