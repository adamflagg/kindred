"""Who pays a CampMinder aid line.

A line's ``payer`` is a fund's key (``aid_grantors.key``), or one of two reserved values:
``UNDECIDED`` (staff have not said) and ``NOT_AID`` (never counted as aid). No fund may take the key ``NOT_AID``.

This part is the legacy rule: what the PR 1 backfill decided from the old fields. It is kept so the backfill can
be proven against the database it ran on (``scripts/financial_aid/check_who_pays_backfill.py``).
"""

from __future__ import annotations

from typing import Final

NOT_AID: Final = "not_aid"
UNDECIDED: Final = ""
OWN_AID_KEY: Final = "own_aid"

_OUTSIDE_TYPES: Final = frozenset({"outside", "incentive"})


def payer_from_legacy(funder_type: str, counts_as_aid: bool, grantor_key: str) -> str | None:
    """The payer the backfill gives a line, from its old funder_type, counts_as_aid and grantor_key.

    ``None`` is the STOP case: the old fields cannot say who pays (an outside line that counts but names no
    grantor, names a reserved or camp-side key, or a funder_type with no rule). The backfill never defaults.
    """
    if funder_type == "unknown":
        return UNDECIDED
    if funder_type == "camp":
        return OWN_AID_KEY if counts_as_aid else NOT_AID
    if funder_type in _OUTSIDE_TYPES:
        if not counts_as_aid:
            return NOT_AID
        if grantor_key == "" or grantor_key in (NOT_AID, OWN_AID_KEY):
            return None
        return grantor_key
    return None
