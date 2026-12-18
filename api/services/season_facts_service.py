"""Season facts service (#3236): read the aid deadline, and write it until Round 1 posts."""

from __future__ import annotations

from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Any, Protocol

from api.schemas.season_facts import SeasonFactsOut, SessionPriceOut
from bunking.financial_aid.rules.lookup import resolve_program
from bunking.financial_aid.rules.schema import AidRules
from bunking.financial_aid.rules.season_facts import SeasonFacts, SessionPrice
from bunking.financial_aid.rules.validation import SessionRef


class SeasonLockedError(Exception):
    def __init__(self, year: int) -> None:
        super().__init__(f"Round 1 has posted for {year}; its prices and aid deadline are locked")
        self.year = year


class PriceValidationError(ValueError):
    """The price rows are refused (the router answers 422); nothing was written."""


def _dollars(value: Decimal | None) -> float | None:
    return None if value is None else float(value)


def _check(prices: Sequence[SessionPrice], known: set[int]) -> None:
    seen: set[int] = set()
    for row in prices:
        if row.cm_id in seen:
            raise PriceValidationError(f"Session {row.cm_id} appears twice")
        seen.add(row.cm_id)
        if row.cm_id not in known:
            raise PriceValidationError(f"Session {row.cm_id} has no row this year")
        for value in (row.price, row.family_rate_standard, row.family_rate_infant):
            if value is not None and not (value.is_finite() and value > 0):
                raise PriceValidationError(f"A price is above 0, or blank (session {row.cm_id})")
        if (row.family_rate_standard is None) != (row.family_rate_infant is None):
            raise PriceValidationError(f"Session {row.cm_id}: a Family Camp rate needs both values, or neither")


@dataclass(frozen=True)
class AidClaimRules:
    """The season's approved aid programs (read RAW: programs are not season facts) and the approved not-running list."""

    rules: AidRules
    not_running: frozenset[int]


async def approved_claim_rules(rules_service: Any, year: int) -> AidClaimRules | None:
    """The newest approved programs and, separately, the newest approved cost section's not-running list. None when
    the season has no approved programs. `rules_service` is the RAW FinancialAidRulesService (no season facts)."""
    programs = await rules_service.latest_approved(year, ["programs"])
    if programs is None:
        return None
    cost = await rules_service.latest_approved(year, ["cost"])
    not_running = frozenset(cost.document.cost.not_running_session_cm_ids) if cost is not None else frozenset()
    return AidClaimRules(rules=programs.document, not_running=not_running)


def _claims(claim: AidClaimRules | None, refs: Sequence[SessionRef]) -> dict[int, bool]:
    """cm_id -> per_person for every session an approved program claims and so needs a price. The rule is
    validation.py's `_group_sessions`: a program closed to aid or priced by typed amounts claims none, and a session
    not running, retired, or an AG session under a parent (priced at its parent's) is left out."""
    if claim is None:
        return {}
    by_id = {r.cm_id: r for r in refs}
    retired = {r.cm_id for r in refs if r.retired_at}
    retired |= {r.cm_id for r in refs if r.session_type == "ag" and r.parent_id in retired}
    children = {r.cm_id for r in refs if r.session_type == "ag" and r.parent_id}
    not_running = set(claim.not_running) | {
        r.cm_id for r in refs if r.session_type == "ag" and r.parent_id in claim.not_running
    }
    skip = retired | children | not_running
    out: dict[int, bool] = {}
    for ref in refs:
        if ref.cm_id in skip:
            continue
        parent = by_id.get(ref.parent_id) if ref.parent_id else None
        key = resolve_program(
            claim.rules,
            ref.cm_id,
            ref.session_type,
            ag_parent=None if parent is None else (parent.cm_id, parent.session_type),
        )
        program = None if key is None else claim.rules.programs[key]
        if program is None or not program.open_to_aid or program.cost_source == "typed":
            continue
        out[ref.cm_id] = program.cost_source == "per_person"
    return out


class _Repository(Protocol):
    async def fetch(self, year: int) -> SeasonFacts: ...

    async def round_one_posted(self, year: int) -> bool: ...

    async def write_deadline(self, year: int, day: date | None) -> None: ...

    async def fetch_prices(self, year: int) -> list[SessionPrice]: ...

    async def fetch_session_refs(self, year: int) -> list[SessionRef]: ...

    async def write_prices(self, year: int, prices: Sequence[SessionPrice]) -> None: ...


class SeasonFactsService:
    def __init__(
        self,
        repository: _Repository,
        invalidate: Callable[[], object] | None = None,
        claim_rules: Callable[[int], Awaitable[AidClaimRules | None]] | None = None,
    ) -> None:
        """`invalidate` clears every server cache that reads camp_sessions; the router passes the real one.
        `claim_rules` reads the season's approved aid programs (None: no claims, every row false)."""
        self._repo = repository
        self._invalidate = invalidate
        self._claim_rules = claim_rules

    async def read(self, year: int) -> SeasonFactsOut:
        facts = await self._repo.fetch(year)
        prices = sorted(await self._repo.fetch_prices(year), key=lambda p: p.cm_id)
        claim = await self._claim_rules(year) if self._claim_rules is not None else None
        claims = _claims(claim, await self._repo.fetch_session_refs(year) if claim is not None else [])
        return SeasonFactsOut(
            year=year,
            application_deadline=facts.application_deadline,
            locked=await self._repo.round_one_posted(year),
            prices=[
                SessionPriceOut(
                    cm_id=p.cm_id,
                    price=_dollars(p.price),
                    family_rate_standard=_dollars(p.family_rate_standard),
                    family_rate_infant=_dollars(p.family_rate_infant),
                    aid_claimed=p.cm_id in claims,
                    per_person=claims.get(p.cm_id, False),
                )
                for p in prices
            ],
        )

    async def set_deadline(self, year: int, day: date | None) -> SeasonFactsOut:
        if await self._repo.round_one_posted(year):
            raise SeasonLockedError(year)
        await self._repo.write_deadline(year, day)
        return await self.read(year)

    async def set_prices(self, year: int, prices: Sequence[SessionPrice]) -> SeasonFactsOut:
        """All or nothing: refuse a locked season, then every bad row, before writing any. Only the rows named change."""
        if await self._repo.round_one_posted(year):
            raise SeasonLockedError(year)
        _check(prices, {p.cm_id for p in await self._repo.fetch_prices(year)})
        await self._repo.write_prices(year, prices)
        if self._invalidate is not None:
            self._invalidate()
        return await self.read(year)
