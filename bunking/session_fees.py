"""Whose fee a session pays: the one rule every read of a session's fee for pricing goes through.

- An AG session's fee is its parent's. Owner, 2026-12-18: "AG sessions should always just auto inherit their parents
  fee". An AG session (`session_type = "ag"`) rides with its main session (`camp_sessions.parent_id`). One with no
  parent, or whose parent has no fee, has no fee.
- An Adult Reg's fee is its Family Camp weekend's fee per adult (`family_rate_standard`). Owner, 2026-12-23. An Adult
  Reg (`session_type = "family_adult"`) is paired with its weekend by `parent_id` too. One whose weekend has no fee has
  no fee. One that matches no weekend (`adult_reg_weekends`) keeps the fee stored on it.

So wherever a fee prices something (Camperships' cost, the forecast's revenue, the season-facts read) the price stored on
such a session is ignored. Nothing writes one any more (the prices endpoint refuses it); those already stored are left as
they are and never read as a fee.
"""

from __future__ import annotations

from collections.abc import Collection, Iterable, Mapping
from typing import Final, NamedTuple

AG_SESSION_TYPE: Final = "ag"
ADULT_REG_SESSION_TYPE: Final = "family_adult"
FAMILY_CAMP_SESSION_TYPE: Final = "family"


class FeeSession(NamedTuple):
    """What the rule reads of a session. A `parent_id` of 0 is none."""

    cm_id: int
    session_type: str | None
    parent_id: int | None
    retired: bool = False


def ag_fee_parents(sessions: Iterable[tuple[int, str | None, int | None]]) -> dict[int, int | None]:
    """Each AG session's fee source, by cm_id: its parent's cm_id, or None when it has none (a 0 is none).

    `sessions` is (cm_id, session_type, parent_id) per session; every other type is left out."""
    return {cm_id: parent_id or None for cm_id, session_type, parent_id in sessions if session_type == AG_SESSION_TYPE}


def inherit_ag_fees[V](fees: Mapping[int, V], ag_parents: Mapping[int, int | None]) -> dict[int, V]:
    """`fees` (by cm_id; a session with no fee is absent) with each AG session's own fee dropped and its parent's
    put in its place. An AG session with no parent, or whose parent has no fee, is left out: it has no fee."""
    inherited = {cm_id: fee for cm_id, fee in fees.items() if cm_id not in ag_parents}
    for cm_id, parent_id in ag_parents.items():
        if parent_id is not None and parent_id in inherited:
            inherited[cm_id] = inherited[parent_id]
    return inherited


def adult_reg_weekends(sessions: Iterable[FeeSession], holders: Collection[int] = ()) -> dict[int, int]:
    """Each paired Adult Reg's Family Camp weekend, by cm_id.

    `sessions` is the whole season's. A weekend counts while CampMinder still returns it and it is no holder (`holders`:
    a holder never takes a fee), which is when Manage › Registration lists it. An Adult Reg left out keeps its own fee."""
    listed = list(sessions)
    weekends = {
        s.cm_id
        for s in listed
        if s.session_type == FAMILY_CAMP_SESSION_TYPE and not s.retired and s.cm_id not in holders
    }
    return {
        s.cm_id: s.parent_id
        for s in listed
        if s.session_type == ADULT_REG_SESSION_TYPE and s.parent_id is not None and s.parent_id in weekends
    }


def inherit_weekend_fees[V](
    fees: Mapping[int, V], adult_regs: Mapping[int, int], weekend_fees: Mapping[int, V]
) -> dict[int, V]:
    """`fees` (by cm_id; a session with no fee is absent) with each paired Adult Reg's own fee dropped and its weekend's
    fee per adult put in its place. `weekend_fees` holds that fee by the weekend's cm_id; a weekend with none is absent,
    and so then is its Adult Reg."""
    inherited = {cm_id: fee for cm_id, fee in fees.items() if cm_id not in adult_regs}
    return inherited | {cm_id: weekend_fees[w] for cm_id, w in adult_regs.items() if w in weekend_fees}
