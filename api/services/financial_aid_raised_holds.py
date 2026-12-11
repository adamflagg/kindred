"""The day a calculator hold was first raised (#3155).

A check hold (a quality check the calculator fires: a placeholder income, a conflicting income, an unmatched session)
is computed fresh whenever a request is priced, so nothing remembered when it first appeared. Today's Holds line needs
that day to say how long a household has waited, and to order the line oldest first. This record is it: one append-only
row per (request, check code), written the first time the nightly intake run (and any run after it) prices the request
and sees the hold.

Never rewritten and never deleted: re-pricing leaves the day alone, so a family resubmitting the form does not restart
its clock. A hold that clears and later fires again keeps its first day (the ruling is the first day Kindred saw it).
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

    @property
    def day(self) -> date:
        """The camp's day it was first raised, as every other Today clock reads a moment."""
        return self.raised_at.astimezone(CAMP_TZ).date()


def raised_hold_record(record: Any) -> RaisedHold:
    """One aid_raised_holds record as the Today read uses it."""
    raised_at = parse_pb_datetime(getattr(record, "created", None))
    if raised_at is None:
        raise ValueError(f"aid_raised_holds {record.id} has no created time")
    return RaisedHold(request_id=str(record.request), code=str(record.code), raised_at=raised_at)


def raised_hold_writes(
    year: int, firing: Mapping[str, Collection[str]], recorded: Iterable[RaisedHold]
) -> list[AidWrite]:
    """The rows to append: one for each (request, check code) holding now that the record has no row for. [] when it
    holds them all. Never an update and never a delete: the first day stands."""
    have = {(r.request_id, r.code) for r in recorded}
    return [
        AidWrite(
            collection=AID_RAISED_HOLDS,
            action="create",
            year=year,
            data={"year": year, "request": request_id, "code": code, "actor": RAISED_HOLDS_ACTOR},
            after={"year": year, "request": request_id, "code": code},
            log_action="raise",
            entity_id=f"{request_id}:{code}",
        )
        for request_id in sorted(firing)
        for code in sorted(firing[request_id])
        if (request_id, code) not in have
    ]
