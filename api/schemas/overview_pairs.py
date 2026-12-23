"""Registration › Overview: which of this year's sessions are counted together with last year's, as Today counts them."""

from typing import Literal

from pydantic import BaseModel, Field

from api.schemas.today import TodayPriorPart


class OverviewPair(BaseModel):
    """One of this year's sessions that is linked to last year's other than one to one: a split, a merge, or last
    year's embedded sessions added to it."""

    session_cm_id: int = Field(description="This year's session")
    prior: int | None = Field(
        description=(
            "Last year's campers in the sessions this row compares with, each counted once; None on the parts of a "
            "split that do not carry its comparison"
        )
    )
    prior_parts: list[TodayPriorPart] | None = Field(
        None,
        description=(
            "The breakdown of `prior` when it adds up several of last year's sessions (a merge's, an embedded session "
            "added in), in Today's words and order; None when it is one session's alone"
        ),
    )
    folded_session_cm_ids: list[int] = Field(
        default_factory=list,
        description="Last year's embedded sessions added into `prior`: they are not a row of their own on the page",
    )
    compared_enrolled: int | None = Field(
        None,
        description="On the part of a split that carries its comparison: all its parts' campers, each counted once",
    )
    lead_session_cm_id: int | None = Field(
        None, description="A part of a split that does not carry its comparison: the part that does"
    )
    split_with: list[str] | None = Field(
        None,
        description=(
            "A part of a split: on the part that carries the comparison, the other parts' names; on the others, that "
            "part's name. None for a session that is not part of a split"
        ),
    )


class OverviewPairsResponse(BaseModel):
    year: int
    prior_year: int = Field(description="The season compared with; `last year` in these descriptions means it")
    pairs: list[OverviewPair] = Field(
        description="Only the sessions a split, a merge or an added embedded session links; the rest compare one to one"
    )
    prior_basis: Literal["same_point", "final"] | None = Field(
        None,
        description=(
            "How last year was read, as Overview's own comparison reads it. None: no pairing, so the page keeps its "
            "one-to-one pairs (no usable registration dates)"
        ),
    )
