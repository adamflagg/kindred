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

from bisect import bisect_right
from collections import defaultdict
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Final, Literal

from bunking.logging_config import get_logger

logger = get_logger(__name__)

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


Side = Literal["camp", "outside", "not_aid", "undecided"]


@dataclass(frozen=True)
class Fund:
    """One ``aid_grantors`` row: a fund a line's payer can name. ``archived`` is a set ``retired_at``."""

    key: str
    name: str
    archived: bool
    notes: str


@dataclass(frozen=True)
class LineMeaning:
    """What a CampMinder line means, derived from its payer and that fund's terms in the line's season (spec §5).

    ``fund`` and ``terms`` are None for ``not_aid`` and ``undecided`` lines.
    """

    payer: str
    side: Side
    fund: Fund | None
    terms: FundTerms | None

    @property
    def counts_as_aid(self) -> bool:
        return self.side in ("camp", "outside")

    @property
    def counts_toward_budget(self) -> bool:
        return self.side == "camp"

    @property
    def pays_last(self) -> bool:
        return self.terms is not None and self.terms.pays_last

    @property
    def offsets_award(self) -> bool:
        return self.side == "outside" and not self.pays_last

    @property
    def incentive(self) -> bool:
        return self.terms is not None and self.terms.incentive

    @property
    def by_request(self) -> bool:
        return self.terms is not None and self.terms.by_request

    @property
    def program_families(self) -> frozenset[str]:
        if self.terms is None or self.terms.by_request:
            return frozenset()
        return self.terms.program_families

    @property
    def needs_group(self) -> bool:
        return self.side == "outside" and not self.program_families

    @property
    def grantor_key(self) -> str:
        return self.payer if self.side == "outside" else ""

    @property
    def aid_form_question(self) -> str:
        return self.terms.aid_form_question if self.terms is not None else ""


_UNDECIDED_MEANING: Final = LineMeaning(UNDECIDED, "undecided", None, None)
_NOT_AID_MEANING: Final = LineMeaning(NOT_AID, "not_aid", None, None)


class PayerIndex:
    """The one rule every reader uses to read a line's payer. Built once per season build (never per row).

    ``payers`` is description_key -> payer, ``funds`` is fund key -> Fund, ``terms`` is every fund's rows keyed
    (fund_key, year). A payer naming a fund that is missing, or one with no terms by the line's season, reads as
    ``undecided`` and logs a warning: a bad row never crashes a read, and never silently counts as aid.
    """

    def __init__(
        self, payers: Mapping[str, str], funds: Mapping[str, Fund], terms: Mapping[tuple[str, int], FundTerms]
    ) -> None:
        self._payers = payers
        self._funds = funds
        self._terms = terms
        by_fund: defaultdict[str, list[int]] = defaultdict(list)
        for fund_key, year in terms:
            by_fund[fund_key].append(year)
        self._years = {key: sorted(years) for key, years in by_fund.items()}
        self._warned: set[tuple[str, int]] = set()  # (payer, year) cases already logged: one warning each, not per line

    def funds(self) -> Mapping[str, Fund]:
        return self._funds

    def fund_terms(self, fund_key: str, year: int) -> FundTerms | None:
        """``terms_for`` over the rows, with each fund's years sorted once instead of scanned per call."""
        years = self._years.get(fund_key, [])
        at = bisect_right(years, year)
        return self._terms[(fund_key, years[at - 1])] if at else None

    def meaning(self, description_key: str, year: int) -> LineMeaning:
        payer = self._payers.get(description_key, UNDECIDED)
        if payer == UNDECIDED:
            return _UNDECIDED_MEANING
        if payer == NOT_AID:
            return _NOT_AID_MEANING
        fund = self._funds.get(payer)
        if fund is None:
            self._warn_once(payer, year, "aid payer %r names no fund (season %s); reading it as undecided")
            return LineMeaning(payer, "undecided", None, None)
        terms = self.fund_terms(payer, year)
        if terms is None:
            self._warn_once(payer, year, "aid fund %r has no terms in or before %s; reading it as undecided")
            return LineMeaning(payer, "undecided", None, None)
        return LineMeaning(payer, terms.side, fund, terms)

    def _warn_once(self, payer: str, year: int, message: str) -> None:
        if (payer, year) not in self._warned:
            self._warned.add((payer, year))
            logger.warning(message, payer, year)
