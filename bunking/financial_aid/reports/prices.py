"""Reports › Year over year: prices beside aid, one row a season (kindred#3668; the owner's picks of 2026-12-23).
Pure: no I/O.

Summer programs only: camp sessions, Quests and the teen programs.

  average a day   the full camp session prices of everyone enrolled ÷ the days those campers were enrolled for, first
                  and last day included. Session lengths change between seasons, so a day compares better than a
                  session. Camp sessions only: a Quest or a teen program is priced for another kind of trip.
  fees            the full price of every enrolled camper's sessions, before aid or any discount.
  aid             Reports › Development's own total for the summer group: the camp's awards and every outside grant. It
                  holds the winter retreat's aid too, though the retreat's campers and fees are in no other column (a
                  teen session outside the summer programs); the page says so under the table.
  how much aid    ÷ the fees of everyone enrolled; ÷ the fees of the campers who got some; and campers with aid ÷
  covers          everyone enrolled. Blank until the season's Round 1 is posted: a few early grants are not a season.
  a family whose  grant names no camper counts as ONE camper at its campers' average fee, unless one of its campers is
                  already counted by name.

A figure that isn't known is None, never 0. One enrolled session with no price blanks every figure built on fees (a
total short of it would read as a real one) and is named in `unpriced`. These seasons show what moved together; they
can't show that a price changed who came, and nothing here says so.
"""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Iterable, Mapping
from dataclasses import dataclass, replace
from decimal import ROUND_HALF_UP, Decimal
from typing import Final

from bunking.financial_aid.money import ZERO
from bunking.financial_aid.scenarios.committee import pct


@dataclass(frozen=True)
class PricedSession:
    name: str
    camp: bool  # a camp session (main, embedded, all-gender): what the average a day reads
    days: int | None  # first and last day included; None: no dates to count
    price: Decimal | None


@dataclass(frozen=True)
class Stay:
    """One enrolled registration. Ids stay in here: a row carries season totals only."""

    person_cm_id: int
    household_cm_id: int
    session_cm_id: int


@dataclass(frozen=True)
class SummerAid:
    total: Decimal
    campers: frozenset[int] | None  # who got some, by name; None: that season's isn't known
    families: frozenset[int]  # the households with a grant that names no camper


@dataclass(frozen=True)
class SeasonFigures:
    year: int
    to_date: bool
    sessions: Mapping[int, PricedSession]
    stays: tuple[Stay, ...]
    enrolled: int  # Analytics' own counts, each camper once
    new: int
    waitlisted: int
    no_spot: int  # waitlisted, and enrolled in no other summer session
    aid: SummerAid | None  # None: not known
    round1_posted: bool


@dataclass(frozen=True)
class PricesRow:
    year: int
    to_date: bool
    price_per_day: Decimal | None = None
    price_change_pct: Decimal | None = None  # against the season before; None on the first one shown
    fees: Decimal | None = None
    aid: Decimal | None = None
    aid_pct_of_fees: Decimal | None = None
    aid_pct_of_recipient_fees: Decimal | None = None
    pct_of_campers: Decimal | None = None
    enrolled: int | None = None
    new: int | None = None
    waitlisted: int | None = None
    no_spot: int | None = None
    unpriced: tuple[str, ...] = ()  # the enrolled sessions with no price, by name


_CENT: Final = Decimal("0.01")


def _sum(amounts: Iterable[Decimal]) -> Decimal:
    return sum(amounts, ZERO)  # pragma: no mutate  # an int 0 start sums to the same Decimal


def _per_day(season: SeasonFigures) -> Decimal | None:
    """The average a day, unrounded; None when a camp session somebody is enrolled in has no price or no dates."""
    fees, days = ZERO, 0
    for stay in season.stays:
        session = season.sessions[stay.session_cm_id]
        if not session.camp:
            continue
        if session.price is None or not session.days:
            return None
        fees += session.price
        days += session.days
    return fees / days if days else None


def _fees(season: SeasonFigures) -> dict[int, Decimal] | None:
    """Each enrolled camper's full fees; None when a session one of them is in has no price."""
    fees: dict[int, Decimal] = defaultdict(lambda: ZERO)
    for stay in season.stays:
        price = season.sessions[stay.session_cm_id].price
        if price is None:
            return None
        fees[stay.person_cm_id] += price
    return dict(fees)


def _unpriced(season: SeasonFigures) -> tuple[str, ...]:
    enrolled = {stay.session_cm_id for stay in season.stays}
    return tuple(sorted({season.sessions[i].name for i in enrolled if season.sessions[i].price is None}))


def _recipients(season: SeasonFigures, aid: SummerAid) -> tuple[set[int], list[set[int]]] | None:
    """The enrolled campers who got aid by name, and the enrolled campers of each family whose grant names none of
    them (one camper each); None when that season's recipients aren't known."""
    if aid.campers is None:
        return None
    homes: dict[int, set[int]] = defaultdict(set)
    for stay in season.stays:
        homes[stay.household_cm_id].add(stay.person_cm_id)
    named = {stay.person_cm_id for stay in season.stays} & aid.campers
    return named, [homes[h] for h in sorted(aid.families) if h in homes and not homes[h] & named]


def _row(season: SeasonFigures, per_day: Decimal | None, before: Decimal | None) -> PricesRow:
    if not season.stays:
        return PricesRow(season.year, season.to_date)
    fees, aid = _fees(season), season.aid
    row = PricesRow(
        year=season.year,
        to_date=season.to_date,
        price_per_day=per_day.quantize(_CENT, rounding=ROUND_HALF_UP) if per_day is not None else None,
        price_change_pct=pct(per_day - before, before) if per_day is not None and before is not None else None,
        fees=_sum(fees.values()) if fees is not None else None,
        aid=aid.total if aid is not None else None,
        enrolled=season.enrolled,
        new=season.new,
        waitlisted=season.waitlisted,
        no_spot=season.no_spot,
        unpriced=_unpriced(season),
    )
    if aid is None or not season.round1_posted:
        return row
    row = replace(row, aid_pct_of_fees=pct(aid.total, row.fees))
    found = _recipients(season, aid)
    if found is None:
        return row
    named, families = found
    row = replace(row, pct_of_campers=pct(Decimal(len(named) + len(families)), Decimal(season.enrolled)))
    if fees is None:
        return row
    theirs = _sum(fees[p] for p in named) + _sum(_sum(fees[p] for p in family) / len(family) for family in families)
    return replace(row, aid_pct_of_recipient_fees=pct(aid.total, theirs))


def prices_rows(seasons: Iterable[SeasonFigures]) -> tuple[PricesRow, ...]:
    """A row a season, oldest first; each season's average a day compares with the row before it."""
    out: list[PricesRow] = []
    before: Decimal | None = None
    for season in sorted(seasons, key=lambda s: s.year):
        per_day = _per_day(season)
        out.append(_row(season, per_day, before))
        before = per_day
    return tuple(out)
