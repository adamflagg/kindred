"""CS-30: hold a family's Round 1 offer while a grant it had before that offer sits on no one.

Owner ruling 2026-12-08 (option A), amended 2026-12-17: from 2027 on, a family's Round 1 offer waits, per program
bucket, while a qualifying grant line on file before the family's first Round 1 post in that bucket is not attached.
Qualifying lines are outside funders' lines that are not reversed and not pays-last, and the camp's match lines no
request takes. D3: the hold clears only when every such line is attached, to a camper, an adult or the family
(`attached`); no release lifts it (UNRELEASABLE). A request whose Round 1, priced without this hold, is $0 has nothing
to lower and is never held. A line whose fund names a reporting group (D100) holds only the family's requests in those
camper programs; any other line holds every camper request in the family (the lead's ruling, 2026-12-17).

The hold never touches a posted round: a posted Round 1 is not held, and a line that arrives after the family's first
post is D5's (the sole-camper tie, then the lower-the-award to-do), never this hold's.
"""

from __future__ import annotations

from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from decimal import Decimal
from typing import Any, Final

from api.services.financial_aid_grants_register import CAMPER_PROGRAM_FAMILIES, RegisterRow, attached
from api.services.financial_aid_intake_types import PROGRAM_BMITZVAH, PROGRAM_SUMMER
from api.services.financial_aid_ledger_service import family_household_set
from api.services.financial_aid_reconciliation import CampLine
from bunking.financial_aid.calculator import CalcIssue
from bunking.financial_aid.decisions.holds import GRANT_NOT_ATTACHED
from bunking.financial_aid.payer import PayerIndex

__all__ = [
    "GRANT_HOLD_FIRST_SEASON",
    "GRANT_NOT_ATTACHED",
    "GrantHoldFacts",
    "Offer",
    "PendingLine",
    "aid_families",
    "family_of",
    "fund_groups",
    "grant_holds",
    "pending_lines",
    "waits_outside",
]

GRANT_HOLD_FIRST_SEASON: Final = 2027
# The intake buckets a grant can pay for (D95): a camper's. Family Camp and adult requests are never held.
CAMPER_BUCKETS: Final = frozenset({PROGRAM_SUMMER, PROGRAM_BMITZVAH})
OUTSIDE_MESSAGE: Final = (
    "An outside grant the family had before this Round 1 offer is not placed on a camper, an adult or the family"
)
MATCH_MESSAGE: Final = "A camp match line the family had before this Round 1 offer is not placed on a request"


@dataclass(frozen=True)
class GrantHoldFacts:
    """What the hold reads beyond the priced season (one typed read, so a scenario snapshot can freeze it): the
    season's families of linked households (aid_household_links, excluded links skipped), and each fund's reporting
    group this season, for the funds that name one."""

    families: tuple[tuple[int, ...], ...] = ()
    fund_groups: dict[str, tuple[str, ...]] = field(default_factory=dict)


NO_FACTS: Final = GrantHoldFacts()


def aid_families(links: Iterable[Any]) -> tuple[tuple[int, ...], ...]:
    """The season's families of linked households (aid_household_links rows, excluded links skipped), each as
    family_household_set reads it, in a stable order. A household with no link is its own family and is left out."""
    seen: set[int] = set()
    out: list[tuple[int, ...]] = []
    for household in sorted({int(link.household_cm_id) for link in links if not link.excluded}):
        if household in seen:
            continue
        family = tuple(family_household_set(links, household))
        seen.update(family)
        if len(family) > 1:
            out.append(family)
    return tuple(out)


def fund_groups(payers: PayerIndex, year: int) -> dict[str, tuple[str, ...]]:
    """Each fund's reporting group this season (D100), for the funds that name one."""
    out: dict[str, tuple[str, ...]] = {}
    for key in payers.funds():
        group = payers.payer_meaning(key, year).program_families
        if group:
            out[key] = tuple(sorted(group))
    return out


@dataclass(frozen=True)
class Offer:
    """What the hold reads of one aid request. `round1` is its Round 1 (the match included) as priced WITHOUT this
    hold, None when Round 1 did not compute; `live` is false for a closed or cancelled request. `program_family` is
    its session's program family, "" when it names none."""

    request_id: str
    household_cm_id: int
    bucket: str
    program_family: str
    live: bool
    offsets_grants: bool
    round1: Decimal | None
    posted: bool
    posted_at: datetime | None


@dataclass(frozen=True)
class PendingLine:
    """A qualifying line that sits on no one: an outside grant, or the camp's match (`match`). `group` is its fund's
    reporting group, empty when the fund names none."""

    match: bool
    household_cm_id: int
    recorded_at: datetime | None
    group: frozenset[str]
    # The line's own program ("" when unknown, as for a match line). A known non-camper program (Family Camp, an adult
    # weekend) holds no camper request: buckets never cross (CS-30 B3).
    program_family: str = ""


def waits_outside(row: RegisterRow) -> bool:
    """An outside ledger line the hold waits on: not reversed, not pays-last, and on no one. The household page marks
    its grant rows with it, so the banner's link reads the hold's own filter."""
    return (
        row.kind == "ledger"
        and row.side == "outside"
        and not row.is_reversed
        and not row.pays_after_camp_aid
        and not attached(row)
    )


def pending_lines(
    register: Iterable[RegisterRow],
    unplaced_camp_lines: Mapping[int, Sequence[CampLine]],
    fund_groups: Mapping[str, Collection[str]],
    *,
    at: datetime | None = None,
) -> tuple[PendingLine, ...]:
    """Every qualifying line not attached: an outside ledger line that is not reversed and not pays-last and sits
    on no one, and a live camp match line no request takes (To place's lines whose fund is a match fund). `at`: a past
    date's read, whose register is already dated, so only a camp line's liveness is read as of then."""
    out = [
        PendingLine(
            False,
            row.household_cm_id,
            row.recorded_at,
            frozenset(fund_groups.get(row.grantor_key, ())),
            row.line_program_family,
        )
        for row in register
        if waits_outside(row)
    ]
    out.extend(
        PendingLine(True, line.household_cm_id, line.post_date, frozenset(fund_groups.get(line.camp_fund_key, ())))
        for lines in unplaced_camp_lines.values()
        for line in lines
        if line.camp_fund_key and line.live(at)
    )
    return tuple(out)


def family_of(household: int, families: Iterable[Collection[int]]) -> frozenset[int]:
    """The household's family of linked households, or the household alone."""
    for family in families:
        if household in family:
            return frozenset(family)
    return frozenset({household})


def _holdable(offer: Offer) -> bool:
    return (
        offer.live
        and offer.offsets_grants
        and offer.bucket in CAMPER_BUCKETS
        and not offer.posted
        and (offer.round1 is None or offer.round1 != 0)
    )


def _covers(line: PendingLine, offer: Offer) -> bool:
    """A line whose fund names a reporting group holds only the requests in its camper programs; a request on no
    known program could be one of them, so it is held (over-holding is the safe direction)."""
    if line.program_family not in ("", "other") and line.program_family not in CAMPER_PROGRAM_FAMILIES:
        return False
    camper_group = line.group & CAMPER_PROGRAM_FAMILIES if line.group else CAMPER_PROGRAM_FAMILIES
    return not offer.program_family or offer.program_family in camper_group


def _before(line: PendingLine, first: datetime | None) -> bool:
    """On file before the family's first Round 1 post in the bucket. Before any post every line is; after one, a
    line with no date can't be shown to be."""
    if first is None:
        return True
    return line.recorded_at is not None and line.recorded_at < first


def grant_holds(
    year: int, offers: Sequence[Offer], lines: Sequence[PendingLine], families: Iterable[Collection[int]]
) -> dict[str, CalcIssue]:
    """The grant_not_attached hold for each request it holds, by request id."""
    if year < GRANT_HOLD_FIRST_SEASON or not lines:
        return {}
    groups = tuple(frozenset(f) for f in families)
    first: dict[tuple[frozenset[int], str], datetime] = {}
    for offer in offers:
        if offer.posted and offer.posted_at is not None:
            key = (family_of(offer.household_cm_id, groups), offer.bucket)
            first[key] = min(first.get(key, offer.posted_at), offer.posted_at)
    out: dict[str, CalcIssue] = {}
    for offer in offers:
        if not _holdable(offer):
            continue
        family = family_of(offer.household_cm_id, groups)
        cutoff = first.get((family, offer.bucket))
        waiting = [
            line for line in lines if line.household_cm_id in family and _covers(line, offer) and _before(line, cutoff)
        ]
        if waiting:
            outside = any(not line.match for line in waiting)
            match = any(line.match for line in waiting)
            out[offer.request_id] = CalcIssue(
                code=GRANT_NOT_ATTACHED,
                severity="hold",
                message=OUTSIDE_MESSAGE if outside else MATCH_MESSAGE,
                step="grants",
                causes=(*(("outside",) if outside else ()), *(("match",) if match else ())),
            )
    return out
