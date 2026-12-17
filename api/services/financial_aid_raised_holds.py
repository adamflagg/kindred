"""The day a calculator hold was first raised (#3155).

A check hold (a quality check the calculator fires: a placeholder income, a conflicting income, an unmatched session)
is computed fresh whenever a request is priced, so nothing remembered when it first appeared. Today's Holds line needs
that day to say how long a household has waited, and to order the line oldest first. This record is it: one append-only
row per (request, check code, latest posted round), written the first time the nightly intake run (and any run after
it) prices the request and sees the hold.

Never rewritten and never deleted: re-pricing leaves the day alone, so a family resubmitting the form does not restart
its clock. A hold that clears and fires again within the same round keeps its first day (the ruling is the first day
Kindred saw it).

The key carries the request's latest posted round (`after_round`, 0 before any round posts), because a posted round
closes the hold's story (owner, 2026-12-17): a Round 1 hold is held for the bulk or cleared and posted, so it cannot
re-fire. The same check firing after a round posted is a new hold with a new first day. Only the row made at the
request's current latest posted round dates it; older rows stay as history.
A manual hold has its own day, the day staff placed it (aid_hold_events), and is never recorded here.
"""

from __future__ import annotations

from collections.abc import Collection, Iterable, Mapping
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any, Final

from api.constants.collections import AID_RAISED_HOLDS
from api.services.camp_calendar import CAMP_TZ
from api.services.financial_aid_ledger_service import parse_pb_datetime
from bunking.financial_aid.change_log import AidWrite

# 4a's actor for this record, as intake writes as "system:intake" and the placement log as "system:grant-placement".
RAISED_HOLDS_ACTOR: Final = "system:raised-holds"
RAISED_HOLDS_REASON: Final = "The first time the calculator held this request on this check"


@dataclass(frozen=True)
class RaisedHold:
    """One check hold of one request, and the moment Kindred first saw it."""

    request_id: str
    code: str
    raised_at: datetime
    after_round: int = 0  # the request's latest posted round when it was raised; 0 when none had posted

    @property
    def day(self) -> date:
        """The camp's day it was first raised, as every other Today clock reads a moment."""
        return self.raised_at.astimezone(CAMP_TZ).date()


def raised_hold_record(record: Any) -> RaisedHold:
    """One aid_raised_holds record as the Today read uses it."""
    raised_at = parse_pb_datetime(getattr(record, "created", None))
    if raised_at is None:
        raise ValueError(f"aid_raised_holds {record.id} has no created time")
    return RaisedHold(
        request_id=str(record.request),
        code=str(record.code),
        raised_at=raised_at,
        after_round=int(getattr(record, "after_round", 0) or 0),
    )


def latest_posted_round(rounds: Mapping[int, Any] | None) -> int:
    """The newest round of a request that has posted (RoundState.posted), 0 when none has."""
    return max((n for n, state in (rounds or {}).items() if state.posted), default=0)


def raised_hold_writes(
    year: int,
    firing: Mapping[str, Collection[str]],
    recorded: Iterable[RaisedHold],
    posted_round: Mapping[str, int] | None = None,
) -> list[AidWrite]:
    """The rows to append: one for each (request, check code) holding now that the record has no row for at the
    request's latest posted round (`posted_round`, 0 when absent). [] when it holds them all. Never an update and
    never a delete: the first day stands."""
    posted_round = posted_round or {}
    have = {(r.request_id, r.code, r.after_round) for r in recorded}
    return [
        AidWrite(
            collection=AID_RAISED_HOLDS,
            action="create",
            year=year,
            data={
                "year": year,
                "request": request_id,
                "code": code,
                "after_round": posted_round.get(request_id, 0),
                "actor": RAISED_HOLDS_ACTOR,
            },
            after={"year": year, "request": request_id, "code": code, "after_round": posted_round.get(request_id, 0)},
            log_action="raise",
            entity_id=f"{request_id}:{code}",
        )
        for request_id in sorted(firing)
        for code in sorted(firing[request_id])
        if (request_id, code, posted_round.get(request_id, 0)) not in have
    ]
