"""Who pays a CampMinder aid line.

A line's ``payer`` is a fund's key (``aid_grantors.key``), or one of two reserved values:
``UNDECIDED`` (staff have not said) and ``NOT_AID`` (never counted as aid). No fund may take the key ``NOT_AID``.

The legacy rule (``payer_from_legacy``) is what the PR 1 backfill decided from the old fields. It is kept so the
backfill can be proven against the database it ran on (``scripts/financial_aid/check_who_pays_backfill.py``).

What a fund IS in a season is its ``aid_fund_terms`` row (``FundTerms``). A season reads its own row, else the latest
earlier season's (``terms_for``); an edit to one season never changes another
(``api/services/financial_aid_fund_terms.py`` pins the later seasons that were inheriting before it writes).
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from typing import Final, Literal

NOT_AID: Final = "not_aid"
UNDECIDED: Final = ""
OWN_AID_KEY: Final = "own_aid"
# The season a fund's FIRST aid_fund_terms row is written at: the backfill's (1500000258_aid_who_pays.js TERMS_YEAR,
# keep the two equal), and any fund made later. A line's payer is not per season, so a fund's terms must reach back to
# its lines' earliest season; every later season inherits the row until one is edited (financial_aid_fund_terms.py).
BASE_TERMS_YEAR: Final = 2017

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


@dataclass(frozen=True)
class FundTerms:
    """One fund's ``aid_fund_terms`` row: what the fund is in ``year`` (who-pays spec §5).

    ``pays_last`` is the column ``pays_after_camp_aid`` (shown as "Pays last"). ``aid_form_question`` is ``''`` or
    the aid form question the fund answers. ``changed_at`` is when side, pays_last or program_families last changed.
    """

    fund_key: str
    year: int
    side: Literal["camp", "outside"]
    by_request: bool
    program_families: frozenset[str]
    incentive: bool
    pays_last: bool
    aid_form_question: str
    changed_at: str


def terms_for(rows: Mapping[tuple[str, int], FundTerms], fund_key: str, year: int) -> FundTerms | None:
    """The terms ``fund_key`` has in ``year``: its own row, else the latest earlier season's, else None.

    ``rows`` is keyed (fund_key, year). Never a later season's row: a season before a fund's first row has no terms.
    """
    years = [row_year for key, row_year in rows if key == fund_key and row_year <= year]
    return rows[(fund_key, max(years))] if years else None
