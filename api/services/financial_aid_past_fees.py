"""What a session cost a family in a season that stored no prices, read from what CampMinder billed (kindred#3526).

`camp_sessions` holds prices for 2026 on only. Before that the fee lines do, and measured on 2022-2025 they give one
price per session:
  * a camper's session is one fee line naming the camper and the session. Smaller lines beside it (canteen, occupancy
    tax, a bus, lessons) are extras, so the price is the largest line. Some sessions' lines name no session at all; a
    camper with one clear fee among those is read by it, and one with two like-sized fees is not guessed. A Family
    Camp child's line can name none either, and is never a camper's session.
  * a Family Camp weekend is priced by the head: "<weekend> - Child" lines name the child and mostly the session,
    "- Infant" names the child only, and "- Adult" names nobody and carries the number of adults. The words before the
    dash say which weekend, so a family's own lines add up to its price.
A reversed line and its reversal are both flagged; callers pass the live lines only.
"""

from __future__ import annotations

import re
from collections import defaultdict
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from decimal import Decimal
from typing import Final

_EXTRA: Final = re.compile(r"canteen|\btax\b|\brefund\b|\bforfeit\b", re.IGNORECASE)
# "Family Camp 4 - Adult", "Spring Family Retreat-Adult", "Spring Family Retreat (Child)".
_HEAD: Final = re.compile(r"^(?P<weekend>.+?)\s*[-(]\s*(?P<kind>adult|child|infant)\)?\s*$", re.IGNORECASE)
# A second fee this big beside the first is another session's, not an extra (a teen bus is 4% of its program).
_LIKE_SIZED: Final = Decimal("0.5")
# A fee that names no session is taken for one only at a session's size: what is billed beside a session (a bus,
# lessons, a ride, a card fee) stays below this, and every session fee found this way is above it.
_SESSION_SIZED: Final = Decimal(400)


@dataclass(frozen=True)
class FeeLine:
    household_cm_id: int
    person_cm_id: int  # 0: billed to the household
    session_cm_id: int  # 0: the line names no session
    description: str
    amount: Decimal
    quantity: float


@dataclass(frozen=True)
class Fee:
    price: Decimal
    people: int = 0  # Family Camp only


def camper_fees(lines: Sequence[FeeLine], person_cm_id: int, sessions: Sequence[int]) -> dict[int, Fee]:
    """The price of each of a camper's `sessions` this season; a session no fee can be told for is left out."""
    mine = [ln for ln in lines if ln.person_cm_id == person_cm_id and not _EXTRA.search(ln.description)]
    fees: dict[int, Fee] = {}
    for session in sessions:
        own = [ln.amount for ln in mine if ln.session_cm_id == session]
        if own:
            fees[session] = Fee(max(own))
    left = [s for s in sessions if s not in fees]
    unnamed = sorted(
        (
            ln.amount
            for ln in mine
            if not ln.session_cm_id and ln.amount >= _SESSION_SIZED and not _HEAD.match(ln.description.strip())
        ),
        reverse=True,
    )
    if len(left) == 1 and unnamed and (len(unnamed) == 1 or unnamed[1] < unnamed[0] * _LIKE_SIZED):
        fees[left[0]] = Fee(unnamed[0])
    return fees


def _words(name: str) -> str:
    return " ".join(name.lower().split())


def weekend_fees(
    lines: Sequence[FeeLine],
    weekends: Mapping[int, str],
    enrolled: Sequence[int],
    adult_regs: Mapping[int, int],
) -> dict[int, Fee]:
    """What each Family Camp weekend cost the family this season, over every adult, child and infant billed for it.

    `lines` is one family's season. `weekends` names every weekend of the season by session, `enrolled` is the ones the
    family has a child at, and `adult_regs` is each adults-only registration session's weekend. A set of lines finds
    its weekend by a child line's own session, else by the weekend's name up to its colon, else as the one set left
    for the one enrolled weekend left (a weekend renamed since)."""
    price: dict[int, Decimal] = defaultdict(Decimal)
    people: dict[int, float] = defaultdict(float)
    named = {_words(name.split(":", 1)[0]): cm_id for cm_id, name in weekends.items()}
    sets: dict[str, list[FeeLine]] = defaultdict(list)
    for ln in lines:
        if _EXTRA.search(
            ln.description
        ):  # first: a tax can be billed by the head too, "Occupancy Tax (<weekend>-Child)"
            continue
        head = _HEAD.match(ln.description.strip())
        if head is not None:
            sets[_words(head["weekend"])].append(ln)
        elif ln.session_cm_id in adult_regs:
            price[adult_regs[ln.session_cm_id]] += ln.amount
            people[adult_regs[ln.session_cm_id]] += ln.quantity
    of: dict[str, int] = {}
    for words, billed in sets.items():
        own = sorted({ln.session_cm_id for ln in billed} & set(weekends))
        if own:
            of[words] = own[0]
        elif words in named:
            of[words] = named[words]
    sets_left = [words for words in sets if words not in of]
    weekends_left = [cm_id for cm_id in enrolled if cm_id not in of.values() and cm_id not in price]
    if len(sets_left) == 1 and len(weekends_left) == 1:
        of[sets_left[0]] = weekends_left[0]
    for words, cm_id in of.items():
        price[cm_id] += sum((ln.amount for ln in sets[words]), Decimal(0))
        people[cm_id] += sum(ln.quantity for ln in sets[words])
    return {cm_id: Fee(price[cm_id], round(people[cm_id])) for cm_id in price}
