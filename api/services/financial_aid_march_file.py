"""The March bulk file (campership slice 3, ask 6; clean spec §8.3; D21, D52, D73; owner ruling S3-7).

A download-only read: it changes no state, and nothing marks a row posted (D52, D73). The file is SENT to
CampMinder's staff in the registrar's 2025 layout (S3-7), so the server owns the row rule (D21) and the browser only
writes the five columns.

THE ROWS. Every request whose Round 1 needs an offer: decided and not ticked Posted (pricing's `needs_offer`; the
Round 1 group of Requests > Needs an offer, §8.3). One row per payer share of it, at that share's whole-dollar part of
Round 1's decided amount (split_award, the split the grid and the household page show); one payer is one row.
THE CAMP'S MATCH (owner, 12-09). CampMinder's intake form has no fund column, so the match reaches CampMinder as
regular camp aid, in the same five columns. `MATCH_ON_ITS_OWN_ROW` says how:
  * True (the default since 12-16, finance's choice): Round 1's regular part (decided less the match; none when that
    is $0) and the match are two rows;
  * False (the 2025 file exactly): the match is summed into the camper's Round 1 row.
Either way the match follows Round 1's payer split, and what CampMinder already holds of it (a converted lock, or a
match line posted first) is never sent again. A late match (recorded after Round 1 posted) is owed its own row beside
the posted Round 1, which itself is never sent again: a regular row of the amount owed, under either setting.
Never in the file:
  * a posted Round 1, whatever its later rounds need, except a live request's late match: sending Round 1 again
    double-posts (D73's risk);
  * a held, pending or undecided Round 1: nothing is decided to send (D44);
  * a request that isn't live (withdrawn, duplicate, cancelled in Kindred or CampMinder): pricing gives it no Round 1
    to offer (Decision 14);
  * from the first ticked season, a Round 1 CampMinder already holds money for (D162 Q1; Season.in_campminder): one
    short of its offer or otherwise in Requests > Not reconciled, or one covered in full that tonight's tick posts (C1).
    Sending it again risks posting the family twice.
A $0 ROUND 1 writes no row (owner ruling E, 10-06; it replaces owner question 2's default, a $0 row): CampMinder
has nothing to post, and the family needs a letter, not a posting. The read counts those requests (`zero_left_out`,
requests not rows) so the button can say how many it left out; they stay in Requests > Needs an offer, where the
registrar tells the family and marks Round 1 Posted by hand. A $0 Round 1 CampMinder already holds money for is out
for that reason (D162, checked first) and is not counted. Only exactly $0 is left out: a Round 1 of cents is an offer.

A FAMILY CAMP ROW (owner ruling A3 (a), 2026-10-02). A household's own request has no camper (person_cm_id 0), so its
rows name the OLDEST CHILD attending that Family Camp session, as the registrar's 2025 file does (one child per
family, all under 18): the child's CampMinder first and last names, and the child's Personal Id. Primary Childhood
ID stays each payer share's household, and every payer share of the request names the same child. The rules:
  * Attending: enrolled in the request's session_cm_id this season with status_id 2 (ACTIVE_ENROLLED_STATUS_ID,
    the house rule for active enrolled).
  * A member of the request's household: the membership rule Go's attribution and the grants register (D142's
    `_sole_camper`) use, FinancialAidRepository.fetch_household_persons_by_household: the person's own household or
    their primary or alternate childhood household.
  * A child: under 18 on the session's first day (camp_sessions.start_date), by birthdate. A session with no start
    date has no first day, so no child can be chosen.
  * Oldest: the earliest birthdate. A tie on birthdate (twins) goes to the lowest Personal Id, so the file is
    deterministic.
  * A person with no birthdate can't be ranked, so is never chosen; nor is one born after the first day (bad data,
    not a child at camp).
  * If no child qualifies (an all-adult household, or no dated child), the row stays as it was: blank names and no
    Personal Id, and the request is logged at info. The read counts those requests (`no_child_requests`, requests not
    rows) so the result line can warn the registrar before the file is sent (UB-3097-4).
The household's members are read in one batch for the whole file (the store's fetch_household_attendees), never
per request.

Names are CampMinder's (persons.first_name and last_name, never the preferred name): CampMinder's staff match on them.
"""

from __future__ import annotations

from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import date
from decimal import Decimal
from typing import TYPE_CHECKING, Protocol

from api.constants.filters import ACTIVE_ENROLLED_STATUS_ID
from api.schemas.financial_aid_march_file import MarchFileOut, MarchFileRowOut
from api.services.financial_aid_intake_types import PayerShareRecord, RequestRecord
from api.services.financial_aid_ledger_service import money
from api.services.financial_aid_share_split import payers, split
from bunking.financial_aid.decisions import PricedRequest
from bunking.logging_config import get_logger

if TYPE_CHECKING:  # annotations only, as To place does: the service module is heavy
    from api.services.financial_aid_decisions_service import FinancialAidDecisionsService, Season

logger = get_logger(__name__)
ZERO = Decimal(0)

# How the camp's match goes out (owner, 12-09; its own row since 12-16): True writes it as a five-column row of its own
# beside the regular part; False sums it into the camper's Round 1 row (the 2025 file exactly). A late match is its own
# row either way.
MATCH_ON_ITS_OWN_ROW: bool = True


@dataclass(frozen=True)
class MarchShare:
    """One payer share of a Round 1 offer: one row of the file."""

    request_id: str
    person_cm_id: int  # the camper; 0 for a household's own request (Family Camp)
    household_cm_id: int  # the payer share's household: the file's Primary Childhood ID
    amount: Decimal  # the share's whole-dollar part of Round 1's decided amount
    applicant: bool  # the household that applied: its row comes first
    # The match's own row (MATCH_ON_ITS_OWN_ROW, or a late match): sorted after the request's regular row.
    match: bool = False


def round1_to_offer(priced: PricedRequest) -> Decimal | None:
    """Round 1's decided amount while it needs an offer (decided, not ticked Posted); None otherwise."""
    view = next((v for v in priced.rounds if v.round == 1), None)
    if view is None or view.status != "needs_offer":
        return None
    return view.decided


def priced_late_match_to_offer(priced: PricedRequest) -> Decimal | None:
    """A posted Round 1's match that was recorded after its lock and is still owed an offer: its amount. A clawed-back
    Round 1 owes nothing."""
    view = next((v for v in priced.rounds if v.round == 1), None)
    if not priced.live or view is None or view.status != "posted" or view.clawed_back or view.late_match_due <= 0:
        return None
    return view.late_match_due


def march_shares(
    requests: Mapping[str, RequestRecord],
    priced: Mapping[str, PricedRequest],
    shares: Mapping[str, Sequence[PayerShareRecord]],
    left_out: list[str] | None = None,
    in_campminder: Collection[tuple[str, int]] = frozenset(),
    zero_left_out: list[str] | None = None,
) -> list[MarchShare]:
    """Every payer share of every Round 1 offer still to make, by request. A request whose shares don't split is left
    out; its id is appended to `left_out` when the caller passes one, so the read can count it. `in_campminder`: the
    (request, round)s CampMinder already holds money for (Season.in_campminder), whose Round 1 is never sent. A Round 1
    decided at $0 is never sent either (ruling E); its id is appended to `zero_left_out` when the caller passes one.

    The camp's match (MATCH_ON_ITS_OWN_ROW): its own row beside the regular part (decided less the match) by default,
    or summed into Round 1's row, each split across the payers; a regular part of $0 writes no row, and Round 1 is a
    $0 offer only when the match is $0 too. A match recorded after Round 1 posted is owed its own row beside the posted
    Round 1, which is never sent again."""
    out: list[MarchShare] = []
    for request_id, request in sorted(requests.items()):
        item = priced.get(request_id)
        if item is None or (request_id, 1) in in_campminder:
            continue
        decided = round1_to_offer(item)
        view = next((v for v in item.rounds if v.round == 1), None)
        # C1, C2: what CampMinder already holds of the match (a converted lock, or a match line posted first) is never
        # sent again; only the regular part and the rest of the match are.
        already = view.match_posted + view.match_in_campminder if view is not None else ZERO
        match = max(view.match - already, ZERO) if decided is not None and view is not None else ZERO
        parts: list[tuple[Decimal, bool]] = []  # (amount, the match's own row)
        if decided is not None:
            if decided == 0:  # ruling E: no $0 row; the read counts it for the button
                if zero_left_out is not None:
                    zero_left_out.append(request_id)
                continue
            if not MATCH_ON_ITS_OWN_ROW:
                match, regular = ZERO, decided - already  # (b): the match rides in Round 1's own row
            else:
                regular = decided - already - match
            if regular > 0:
                parts.append((regular, False))
        late = priced_late_match_to_offer(item)
        if late is not None:
            match = late
        if match > 0:
            parts.append((match, True))
        if not parts:
            continue
        applicant = request.household_cm_id
        payer_shares = payers(request_id, applicant, shares.get(request_id, ()))
        built = [(split(amount, payer_shares, applicant), own) for amount, own in parts]
        if any(not each for each, _ in built):  # incomplete shares hold the request, so this can't happen; never guess
            logger.warning("March file: request %s needs a Round 1 offer but its payer shares don't split", request_id)
            if left_out is not None:
                left_out.append(request_id)
            continue
        out.extend(
            MarchShare(request_id, request.person_cm_id, household, amount, household == applicant, own)
            for each, own in built
            for household, amount in each.items()
        )
    return out


def march_rows(shares: Sequence[MarchShare], names: Mapping[int, tuple[str, str]]) -> list[MarchFileRowOut]:
    """The file's rows: by camper (last, then first name), then person and request, the applying household first."""

    def row(share: MarchShare) -> MarchFileRowOut:
        first, last = names.get(share.person_cm_id, ("", "")) if share.person_cm_id > 0 else ("", "")
        return MarchFileRowOut(
            request_id=share.request_id,
            camper_first=first,
            camper_last=last,
            total_award=money(share.amount),
            primary_childhood_id=share.household_cm_id,
            personal_id=share.person_cm_id if share.person_cm_id > 0 else None,
        )

    built = [(share, row(share)) for share in shares]
    built.sort(
        key=lambda pair: (
            pair[1].camper_last.casefold(),
            pair[1].camper_first.casefold(),
            pair[0].person_cm_id,
            pair[0].request_id,
            pair[0].match,  # a request's regular row, then its match row
            not pair[0].applicant,
            pair[0].household_cm_id,
        )
    )
    return [out for _, out in built]


@dataclass(frozen=True)
class HouseholdAttendee:
    """One registration of one member of a household (own or childhood household): who, where, and their birthdate."""

    household_cm_id: int
    person_cm_id: int
    session_cm_id: int
    status_id: int
    birthdate: date | None


class CamperNames(Protocol):
    async def fetch_camper_names(self, year: int, person_cm_ids: Collection[int]) -> dict[int, tuple[str, str]]: ...

    async def fetch_household_attendees(
        self, year: int, household_cm_ids: Collection[int]
    ) -> Sequence[HouseholdAttendee]: ...


def _day(text: str) -> date | None:
    """A PocketBase date or date-time string ("2027-08-20 00:00:00.000Z"), or None."""
    try:
        return date.fromisoformat(text[:10]) if text else None
    except ValueError:
        return None


def _age_on(born: date, day: date) -> int:
    return day.year - born.year - ((day.month, day.day) < (born.month, born.day))


def oldest_child(
    attendees: Sequence[HouseholdAttendee], household_cm_id: int, session_cm_id: int, first_day: date | None
) -> int | None:
    """The Personal Id of the oldest child (under 18 on the session's first day) of the household actively enrolled
    in the session: earliest birthdate, twins to the lowest Personal Id. None when no child qualifies."""
    if first_day is None:
        return None
    kids = [
        (a.birthdate, a.person_cm_id)
        for a in attendees
        if a.household_cm_id == household_cm_id
        and a.session_cm_id == session_cm_id
        and a.status_id == ACTIVE_ENROLLED_STATUS_ID
        and a.person_cm_id > 0
        and a.birthdate is not None
        and a.birthdate <= first_day
        and _age_on(a.birthdate, first_day) < 18
    ]
    return min(kids)[1] if kids else None


class MarchFileService:
    def __init__(self, decisions: FinancialAidDecisionsService, store: CamperNames) -> None:
        self._decisions = decisions
        self._store = store

    async def read(self, year: int) -> MarchFileOut:
        """The season's March file, live (§8.3: made the morning it is sent). Changes nothing."""
        # D162 Q1: the ledger walk the grid runs says which Round 1s CampMinder already holds money for (from the
        # first ticked season; before it, the season comes back unchanged).
        season = await self._decisions.with_unticked(await self._decisions.season(year))
        left_out: list[str] = []
        zero_left_out: list[str] = []
        shares = march_shares(
            season.requests,
            season.priced,
            season.shares,
            left_out,
            season.in_campminder(),
            zero_left_out,
        )
        shares, no_child = await self._name_family_camp_children(year, season, shares)
        people = sorted({share.person_cm_id for share in shares if share.person_cm_id > 0})
        names = await self._store.fetch_camper_names(year, people)
        rows = march_rows(shares, names)
        logger.info(
            "March file year=%s rows=%s requests=%s left_out=%s zero_left_out=%s no_child=%s",
            year,
            len(rows),
            len({s.request_id for s in shares}),
            len(left_out),
            len(zero_left_out),
            no_child,
        )
        return MarchFileOut(year=year, rows=rows, zero_left_out=len(zero_left_out), no_child_requests=no_child)

    async def _name_family_camp_children(
        self, year: int, season: Season, shares: list[MarchShare]
    ) -> tuple[list[MarchShare], int]:
        """Each household request's shares (person 0) take the oldest attending child's Personal Id (ruling A3 (a));
        one read of the household members for the whole file. Also how many of those requests found no child, whose
        rows stay blank (UB-3097-4)."""
        asks = {s.request_id for s in shares if s.person_cm_id <= 0}
        if not asks:
            return shares, 0
        households = {season.requests[r].household_cm_id for r in asks}
        attendees = await self._store.fetch_household_attendees(year, households)
        chosen: dict[str, int] = {}
        for request_id in sorted(asks):
            request = season.requests[request_id]
            session = season.sessions.get(request.session_cm_id)
            child = oldest_child(
                attendees,
                request.household_cm_id,
                request.session_cm_id,
                _day(session.start_date) if session is not None else None,
            )
            if child is None:
                logger.info("March file: request %s has no child attending to name; its row stays blank", request_id)
            else:
                chosen[request_id] = child
        named = [replace(s, person_cm_id=chosen[s.request_id]) if s.request_id in chosen else s for s in shares]
        return named, len(asks) - len(chosen)
