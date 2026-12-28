"""The camp's match CampMinder posted before Kindred knew (spec A v2, R-d and R-e; Task 6). Pure: it reads a priced
season and D170's lines, and plans; the ledger's nightly job writes the plan (FinancialAidDecisionsService).

A match line is a camp line the match fund pays (`CampLine.camp_fund_key`: camp side and not by request, from the fund
terms, never a key here). Reversed lines never count.

  - RECORD (R-d): a live request holding live match lines (placed on it by the ledger, N9: the line's session) and no
    recorded match gets the match recorded on its Round 1. Unposted, Round 1 prices again with it: the regular part goes
    down by the match (dollar rule) or by the tier's share (fee-first). Posted, it is a late match, ticked Posted at once
    from CampMinder's money, but only when the money beyond Round 1's lock covers it: otherwise the line is already
    inside the lock (a Round 1 recorded at CampMinder's money, whose lock names the line), and recording it would
    count it twice. A late match a person undid is recorded without that tick, even once they removed it: CampMinder
    still holds the money, so it shows, and only a person ticks it again (owner ruling 208, 2026-12-26). Skipping the
    line would let its money tick a later round.
  - CREATE (R-e): a live match line D170 finds on no request, credited to a camper, makes a match-only request for that
    camper on its session. Casework's planner refuses a camper with no enrolled registration there; that line waits.

One match per request, from one fund: two match funds on one request, or on one camper's session, plan nothing (a
person decides)."""

from __future__ import annotations

from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import TYPE_CHECKING

from api.services.financial_aid_campminder_money import NoRequestAid
from api.services.financial_aid_grants_register import LIVE_REQUEST_STATUSES
from api.services.financial_aid_intake_types import ORIGIN_MATCH, request_origin
from api.services.financial_aid_reconciliation import CampLine, camp_date, live_net, locked_total
from bunking.financial_aid.decisions.rounds import RoundState
from bunking.financial_aid.money import ZERO

if TYPE_CHECKING:
    from api.services.financial_aid_decisions_service import Season

# The match-only request's addition reason, and the source its match event records (beside "staff").
MATCH_ONLY_REASON = "CampMinder posted a match before a request existed"
SOURCE_CAMPMINDER = "campminder"


@dataclass(frozen=True)
class MatchRecord:
    """Record `amount` from `fund_key` as the request's match; `tick`: it is late (Round 1 is posted) and no person undid
    its Posted, so tick it Posted too, dated `posted_on` (the latest match line's camp day, never after today)."""

    request_id: str
    fund_key: str
    amount: Decimal
    posted_on: date
    tick: bool


@dataclass(frozen=True)
class MatchOnly:
    """A match-only request to make: the camper's match on `session_cm_id`, from `lines` (live, the match fund's)."""

    household_cm_id: int
    person_cm_id: int
    session_cm_id: int
    fund_key: str
    amount: Decimal
    lines: tuple[CampLine, ...]


@dataclass(frozen=True)
class MatchPlan:
    record: tuple[MatchRecord, ...] = ()
    create: tuple[MatchOnly, ...] = ()

    @property
    def empty(self) -> bool:
        return not self.record and not self.create


def _inside_the_lock(state: RoundState, mine: Sequence[CampLine], placed: Sequence[CampLine], locked: Decimal) -> bool:
    """Whether a posted Round 1's lock already holds these match lines. It does when its lock named them (a Round 1
    recorded at CampMinder's money lists the lines it took), or when the request's other live money doesn't cover the
    locks without them. The second test is blind to a later round's posting not yet ticked; the first is exact for the
    one lock that takes CampMinder's lines whole."""
    named = ((state.snapshot or {}).get("added") or {}).get("transactions") or ()
    if any(line.transaction_cm_id in named for line in mine):
        return True
    taken = {line.transaction_cm_id for line in mine}
    other = live_net([line for line in placed if line.transaction_cm_id not in taken])
    return other < locked


def _posted_on(lines: Sequence[CampLine], today: date) -> date:
    days = [camp_date(line.post_date) for line in lines if line.post_date is not None]
    return min(max(days), today) if days else today


def plan_campminder_matches(
    season: Season, no_request: Sequence[NoRequestAid], lines: Sequence[CampLine], *, today: date
) -> MatchPlan:
    """What the match job writes tonight. `no_request` is D170's line-by-line read (aid_on_no_request_lines) and
    `lines` the season's camp lines; only their live match lines count."""
    match_lines = {line.transaction_cm_id for line in lines if line.camp_fund_key and line.live()}
    record: list[MatchRecord] = []
    used: set[int] = set()
    for request_id, request in season.requests.items():
        if request.status not in LIVE_REQUEST_STATUSES or request_id in season.cancellations:
            continue
        if request_origin(request.program_option_key) == ORIGIN_MATCH:
            continue
        state = season.rounds.get(request_id, {}).get(1)
        if state is not None and (state.match is not None or state.match_in_lock or state.late_match_posted):
            continue  # one match per request: the one recorded stands
        placed = season.ledger.lines(request_id)
        mine = [line for line in placed if line.live() and line.transaction_cm_id in match_lines]
        funds = {line.camp_fund_key for line in mine}
        if len(funds) != 1:
            continue
        amount = sum((line.amount for line in mine), ZERO)
        late = state is not None and state.posted
        if (
            late
            and state is not None
            and _inside_the_lock(state, mine, placed, locked_total(season.priced[request_id]))
        ):
            continue  # the line's money is already inside Round 1's lock
        tick = late and request_id not in season.undone_matches
        record.append(MatchRecord(request_id, funds.pop(), amount, _posted_on(mine, today), tick))
        used.update(line.transaction_cm_id for line in mine)
    groups: dict[tuple[int, int, int], list[CampLine]] = defaultdict(list)
    for found in no_request:
        line = found.line
        if found.group is None or line.transaction_cm_id not in match_lines or line.transaction_cm_id in used:
            continue
        person = line.attributed_person_cm_id or line.person_cm_id
        if person:  # the match is a camper's: a line credited to no one waits on D170
            groups[(found.group[0], person, found.group[1])].append(line)
    create: list[MatchOnly] = []
    for (household, person, session), group in sorted(groups.items()):
        funds = {line.camp_fund_key for line in group}
        if len(funds) == 1:
            amount = sum((line.amount for line in group), ZERO)
            create.append(MatchOnly(household, person, session, funds.pop(), amount, tuple(group)))
    return MatchPlan(tuple(record), tuple(create))
