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
    # The server reads all three, so a registrar sees them without the aid view or lodging permissions.
    # Not running: the latest approved aid rules list it (or its AG parent) as not running. Shown read-only.
    not_running: bool
    # A holder: its lineage row marks it `placeholder` or `duplicate` for the year (or its AG parent). Never shown.
    placeholder: bool
    # An AG session's fee is its parent's (owner, 2026-12-18): the prices above are the parent's, and this names the
    # parent's cm_id. An Adult Reg's is its Family Camp weekend's (2026-12-23): `price` above is the weekend's
    # `family_rate_standard`, and this names the weekend. None on every other session: an AG session with no parent
    # (which has no fee) and an Adult Reg that matches no weekend (which keeps its own) included.
    inherits_from: int | None = None


class SessionPriceIn(BaseModel):
    # A fee is whole dollars above 0, or blank: PocketBase stores blank as 0, so 0 itself is refused. A whole number
    # sent as a float (4200.0) is taken; one with cents (4200.5) is refused (owner: "everything is whole dollars").
    cm_id: int
    price: int | None = Field(gt=0)
    family_rate_standard: int | None = Field(gt=0)
    family_rate_infant: int | None = Field(gt=0)


class SessionPricesIn(BaseModel):
    prices: list[SessionPriceIn]


class SeasonFactsOut(BaseModel):
    year: int
    application_deadline: date | None
    # True once the camp's own Round 1 has posted (never for a grant's match alone): the deadline is refused from then on.
    locked: bool
    # Every camp_sessions row of the year, retired ones included, by cm_id.
    prices: list[SessionPriceOut]


class AidDeadlineIn(BaseModel):
    # null clears the deadline (a missing row means no deadline).
    application_deadline: date | None


class SessionNamesIn(BaseModel):
    """One session's names as staff typed them; "" is blank. The service checks them."""

    cm_id: int
    short_name: str = Field(max_length=100)
    tiny_name: str = Field(max_length=100)


class SeasonSessionNamesIn(BaseModel):
    names: list[SessionNamesIn]


class SessionNamesRow(BaseModel):
    """One session staff can name: what CampMinder calls it, and what its two boxes hold ("" is blank)."""

    cm_id: int
    name: str
    session_type: str
    short_name: str
    tiny_name: str
    # What CampMinder called it when the names were given, where it has since renamed it; else "".
    named_as: str


class SeasonSessionNamesOut(BaseModel):
    year: int
    names: list[SessionNamesRow]


class SeasonSessionOut(BaseModel):
    """One line of the cancellation mode. An all-gender session and an Adult Registration have none: they go with their
    main session, and its `enrolled` counts their people too."""

    cm_id: int
    name: str
    session_type: str
    start_date: str
    end_date: str
    # When staff marked it cancelled, as PocketBase stores a date; "" while it runs.
    cancelled_at: str
    # People still enrolled, each counted once.
    enrolled: int


class SeasonCancellationsOut(BaseModel):
    year: int
    sessions: list[SeasonSessionOut]


class SessionCancelledIn(BaseModel):
    cm_id: int
    # False takes the mark off.
    cancelled: bool


class SeasonCancellationsIn(BaseModel):
    """The sessions whose mark changes, all or nothing; every other session keeps its own."""

    sessions: list[SessionCancelledIn] = Field(min_length=1)
