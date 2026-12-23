"""Season facts service (#3236): read the aid deadline, and write it until Round 1 posts."""

from __future__ import annotations

from collections.abc import Awaitable, Callable, Collection, Sequence
from datetime import date
from decimal import Decimal
from typing import Any, Protocol

from api.schemas.season_facts import SeasonFactsOut, SessionPriceOut
from api.services.season_facts_repository import inherited_prices, paired_adult_regs
from bunking.financial_aid.rules.season_facts import SeasonFacts, SessionPrice
from bunking.financial_aid.rules.validation import SessionRef, with_ag_children_of
from bunking.session_fees import AG_SESSION_TYPE


class SeasonLockedError(Exception):
    def __init__(self, year: int) -> None:
        super().__init__(f"Round 1 has posted for {year}; its fees already set and its aid deadline are locked")
        self.year = year


class PriceValidationError(ValueError):
    """The price rows are refused (the router answers 422); nothing was written."""


def _dollars(value: Decimal | None) -> float | None:
    return None if value is None else float(value)


def _holds_a_price(row: SessionPrice | None) -> bool:
    return row is not None and any(v is not None for v in (row.price, row.family_rate_standard, row.family_rate_infant))


def _check(
    prices: Sequence[SessionPrice], types: dict[int, str | None], adult_regs: Collection[int] = frozenset()
) -> None:
    """Refuse a row that cannot be right: Family Camp is priced per person (two rates, no single price), every other
    session takes one price and no rates, so nothing invisible on the screen can be saved. An AG session takes no fee
    at all: its fee is its parent's (owner, 2026-12-18; refused rather than ignored, so a write never looks saved
    when it was not). Nor does an Adult Reg in `adult_regs`, whose fee is its weekend's (2026-12-23). A blank row of
    either passes."""
    seen: set[int] = set()
    for row in prices:
        if row.cm_id in seen:
            raise PriceValidationError(f"Session {row.cm_id} appears twice")
        seen.add(row.cm_id)
        if row.cm_id not in types:
            raise PriceValidationError(f"Session {row.cm_id} has no row this year")
        for value in (row.price, row.family_rate_standard, row.family_rate_infant):
            if value is not None and not (value.is_finite() and value > 0):
                raise PriceValidationError(f"A fee is above 0, or blank (session {row.cm_id})")
            if value is not None and value != value.to_integral_value():
                raise PriceValidationError(f"A fee is whole dollars (session {row.cm_id})")
        if (row.family_rate_standard is None) != (row.family_rate_infant is None):
            raise PriceValidationError(
                f"Session {row.cm_id}: Family Camp needs both the fee and the infant fee, or neither"
            )
        if types[row.cm_id] == "family":
            if row.price is not None:
                raise PriceValidationError(
                    f"Family Camp takes a fee and an infant fee, not a single fee (session {row.cm_id})"
                )
        elif row.family_rate_standard is not None:
            raise PriceValidationError(f"Only Family Camp takes an infant fee (session {row.cm_id})")
        if types[row.cm_id] == AG_SESSION_TYPE and _holds_a_price(row):
            raise PriceValidationError(
                f"Session {row.cm_id} is an AG session: its fee comes from its parent session, so it takes none here"
            )
        if row.cm_id in adult_regs and _holds_a_price(row):
            raise PriceValidationError(
                f"Session {row.cm_id} is an Adult Reg: its fee is its Family Camp weekend's, so it takes none here"
            )


async def approved_not_running(rules_service: Any, year: int) -> frozenset[int]:
    """The newest approved cost section's not-running session list; empty when the season has no approved cost.
    `rules_service` is the RAW FinancialAidRulesService (no season facts)."""
    cost = await rules_service.latest_approved(year, ["cost"])
    return frozenset(cost.document.cost.not_running_session_cm_ids) if cost is not None else frozenset()


class _Repository(Protocol):
    async def fetch(self, year: int) -> SeasonFacts: ...

    async def round_one_posted(self, year: int) -> bool: ...

    async def write_deadline(self, year: int, day: date | None) -> None: ...

    async def fetch_prices(self, year: int) -> list[SessionPrice]: ...

    async def fetch_session_refs(self, year: int) -> list[SessionRef]: ...

    async def fetch_holder_cm_ids(self, year: int) -> frozenset[int]: ...

    async def fetch_cancelled_cm_ids(self, year: int) -> frozenset[int]: ...

    async def write_prices(self, year: int, prices: Sequence[SessionPrice]) -> None: ...


class SeasonFactsService:
    def __init__(
        self,
        repository: _Repository,
        invalidate: Callable[[], object] | None = None,
        not_running: Callable[[int], Awaitable[frozenset[int]]] | None = None,
    ) -> None:
        """`invalidate` clears every server cache that reads camp_sessions; the router passes the real one.
        `not_running` reads the season's approved not-running session list (None: every row runs)."""
        self._repo = repository
        self._invalidate = invalidate
        self._not_running = not_running

    async def read(self, year: int) -> SeasonFactsOut:
        facts = await self._repo.fetch(year)
        refs = await self._repo.fetch_session_refs(year)
        # A placeholder/duplicate lineage row marks a holder session (it never takes a price, and is never listed).
        # An AG session under a holder or a not-running main is one too (the rule the aid validation applies).
        holders = with_ag_children_of(await self._repo.fetch_holder_cm_ids(year), refs)
        # An AG session shows its parent's fee, and names the parent (owner, 2026-12-18): the screen shows it read-only.
        # A paired Adult Reg does the same with its weekend (2026-12-23): the screen gives it no row.
        adult_regs = paired_adult_regs(refs, holders)
        prices = inherited_prices(sorted(await self._repo.fetch_prices(year), key=lambda p: p.cm_id), refs, adult_regs)
        ag_parents = {r.cm_id: r.parent_id for r in refs if r.session_type == AG_SESSION_TYPE}
        inherits_from = ag_parents | adult_regs
        aid_not_running = await self._not_running(year) if self._not_running is not None else frozenset()
        not_running = with_ag_children_of(aid_not_running, refs) - holders
        cancelled = await self._repo.fetch_cancelled_cm_ids(year)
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
                    not_running=p.cm_id in not_running,
                    placeholder=p.cm_id in holders,
                    cancelled=p.cm_id in cancelled,
                    inherits_from=inherits_from.get(p.cm_id),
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
        """All or nothing: refuse every bad row before writing any. Only the rows named change.

        Once Round 1 has posted, a price already set is locked: a row naming a session that holds any price refuses
        the whole write. A session with no price yet may take its first (owner, scan decision 3 on #3549)."""
        if await self._repo.round_one_posted(year):
            stored = {p.cm_id: p for p in await self._repo.fetch_prices(year)}
            if any(_holds_a_price(stored.get(row.cm_id)) for row in prices):
                raise SeasonLockedError(year)
        refs = await self._repo.fetch_session_refs(year)
        adult_regs = paired_adult_regs(refs, await self._repo.fetch_holder_cm_ids(year))
        _check(prices, {r.cm_id: r.session_type for r in refs}, adult_regs)
        try:
            await self._repo.write_prices(year, prices)
        finally:
            # One PATCH per row: a failure partway (or a session vanishing mid-write) may leave earlier rows written,
            # so the caches that read camp_sessions clear whenever a write was attempted.
            if self._invalidate is not None:
                self._invalidate()
        return await self.read(year)
