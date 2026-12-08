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

    # What the line means follows from those four, and is worked out once, by `line_meaning` (every LineMeaning is made
    # there). Fields, not properties: mutmut never mutates a decorated function, so the aid mutation gate
    # (scripts/ci/mutation_gate.py) can only check the rule in the module-level helpers `line_meaning` calls.
    counts_as_aid: bool
    counts_toward_budget: bool
    pays_last: bool
    offsets_award: bool  # an outside grant whose fund doesn't pay last
    incentive: bool
    by_request: bool
    program_families: frozenset[str]  # none for a by-request fund
    needs_group: bool  # outside, with no program families
    grantor_key: str  # the payer when an outside fund pays
    aid_form_question: str


def line_meaning(payer: str, side: Side, fund: Fund | None, terms: FundTerms | None) -> LineMeaning:
    """The one place a LineMeaning is made: `payer`, `side`, `fund` and `terms`, and what follows from them."""
    return LineMeaning(
        payer=payer,
        side=side,
        fund=fund,
        terms=terms,
        counts_as_aid=_counts_as_aid(side),
        counts_toward_budget=_counts_toward_budget(side),
        pays_last=_pays_last(terms),
        offsets_award=_offsets_award(side, terms),
        incentive=_incentive(terms),
        by_request=_by_request(terms),
        program_families=_program_families(terms),
        needs_group=_needs_group(side, terms),
        grantor_key=_grantor_key(payer, side),
        aid_form_question=_aid_form_question(terms),
    )


def _counts_as_aid(side: Side) -> bool:
    return side in ("camp", "outside")


def _counts_toward_budget(side: Side) -> bool:
    return side == "camp"


def _pays_last(terms: FundTerms | None) -> bool:
    return terms is not None and terms.pays_last


def _offsets_award(side: Side, terms: FundTerms | None) -> bool:
    return side == "outside" and not _pays_last(terms)


def _incentive(terms: FundTerms | None) -> bool:
    return terms is not None and terms.incentive


def _by_request(terms: FundTerms | None) -> bool:
    return terms is not None and terms.by_request


def _program_families(terms: FundTerms | None) -> frozenset[str]:
    if terms is None or terms.by_request:
        return frozenset()
    return terms.program_families


def _needs_group(side: Side, terms: FundTerms | None) -> bool:
    return side == "outside" and not _program_families(terms)


def _grantor_key(payer: str, side: Side) -> str:
    return payer if side == "outside" else ""


def _aid_form_question(terms: FundTerms | None) -> str:
    return terms.aid_form_question if terms is not None else ""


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
        return self.payer_meaning(self._payers.get(description_key, UNDECIDED), year)

    def payer_meaning(self, payer: str, year: int) -> LineMeaning:
        """What a line ``payer`` pays means in ``year``, whatever line holds it (a decision's echo reads it before the
        index is rebuilt)."""
        if payer == UNDECIDED:
            return line_meaning(UNDECIDED, "undecided", None, None)
        if payer == NOT_AID:
            return line_meaning(NOT_AID, "not_aid", None, None)
        fund = self._funds.get(payer)
        if fund is None:
            self._warn_once(payer, year, "aid payer %r names no fund (season %s); reading it as undecided")
            return line_meaning(payer, "undecided", None, None)
        terms = self.fund_terms(payer, year)
        if terms is None:
            self._warn_once(payer, year, "aid fund %r has no terms in or before %s; reading it as undecided")
            return line_meaning(payer, "undecided", None, None)
        return line_meaning(payer, terms.side, fund, terms)

    def _warn_once(self, payer: str, year: int, message: str) -> None:
        if (payer, year) not in self._warned:
            self._warned.add((payer, year))
            logger.warning(message, payer, year)
