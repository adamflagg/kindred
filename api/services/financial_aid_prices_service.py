"""Reports › Year over year, prices beside aid (kindred#3668): gathers each season's figures for
bunking/financial_aid/reports/prices.py, whose header says what every column counts.

Nothing here counts for itself: enrolled, new and waitlisted are Analytics' own (docs/architecture/
analytics-counting-rules.md: who was enrolled, a finished season at its final), and aid is Reports › Development's own
total. A season's price list is camp_sessions' where it is stored (2026 on), else what most campers of a session were
billed (financial_aid_past_fees). Campers and households are read to add seasons up and never leave this module.
"""

from __future__ import annotations

import asyncio
from collections import Counter, defaultdict
from collections.abc import Awaitable, Callable, Coroutine, Iterable, Mapping, Sequence
from dataclasses import asdict, dataclass
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any, Final, Protocol

from api.constants.collections import FINANCIAL_TRANSACTIONS
from api.schemas.financial_aid_prices import PricesResponse, PricesRowOut
from api.services.aid_season_cache import AidSeasonCache
from api.services.camp_calendar import CAMP_TZ
from api.services.financial_aid_past_fees import FeeLine, camper_fees
from api.services.financial_aid_repository import FinancialAidRepository
from api.services.lodging_repository import STABLE_SORT
from api.services.registration_service import RegistrationService
from api.services.season_facts_repository import SeasonFactsRepository
from api.services.waitlist_service import WaitlistService
from api.utils.session_metrics import (
    DISPLAY_SESSION_TYPES,
    LENGTH_SESSION_TYPES,
    get_session_from_expand,
    resolve_cohort_session_ids,
)
from bunking.financial_aid.reports.prices import PricedSession, PricesRow, SeasonFigures, Stay, SummerAid, prices_rows
from bunking.session_fees import ag_fee_parents, inherit_ag_fees

# Owner, 2026-12-23: "since 2022". Before it, one season had no camp and the next ran two four-week sessions only.
FIRST_PRICES_SEASON: Final = 2022
_BILLED: Final = "billed prices"  # the cached part's name


@dataclass(frozen=True)
class SummerSession:
    cm_id: int
    name: str
    session_type: str
    parent_cm_id: int  # 0: none
    start: date | None
    end: date | None

    @property
    def days(self) -> int | None:
        return (self.end - self.start).days + 1 if self.start is not None and self.end is not None else None


@dataclass(frozen=True)
class SummerSeason:
    sessions: tuple[SummerSession, ...]
    stays: tuple[Stay, ...]
    prices: Mapping[int, Decimal]  # the stored ones; a session with none is absent
    enrolled: int
    new: int
    waitlisted: int
    no_spot: int


class PricesSource(Protocol):
    async def season(self, year: int) -> SummerSeason: ...
    async def fee_lines(self, year: int) -> list[FeeLine]: ...
    async def round_one_posted(self, year: int) -> bool: ...


class AidTotals(Protocol):
    async def summer_aid(self, year: int, seasons: Iterable[int]) -> dict[int, SummerAid | None]: ...


def billed_prices(
    lines: Iterable[FeeLine], stays: Iterable[Stay], sessions: Sequence[SummerSession]
) -> dict[int, Decimal]:
    """Each session's price as most of its campers were billed it (the higher of two as common); an all-gender
    cabin's is its session's, as in a season that stores prices."""
    by_camper: dict[int, list[FeeLine]] = defaultdict(list)
    for line in lines:
        by_camper[line.person_cm_id].append(line)
    at: dict[int, list[int]] = defaultdict(list)
    for stay in stays:
        at[stay.person_cm_id].append(stay.session_cm_id)
    billed: dict[int, Counter[Decimal]] = defaultdict(Counter)
    for camper, theirs in at.items():
        for session, fee in camper_fees(by_camper[camper], camper, theirs).items():
            billed[session][fee.price] += 1
    prices = {
        session: max(counts.items(), key=lambda found: (found[1], found[0]))[0] for session, counts in billed.items()
    }
    return inherit_ag_fees(prices, ag_fee_parents((s.cm_id, s.session_type, s.parent_cm_id) for s in sessions))


def _still_running(year: int, season: SummerSeason, today: date) -> bool:
    """Whether the season's last summer session hasn't ended. The page's other tables count every program, so theirs
    can still be "to date" for a program year that runs on into spring."""
    ends = [s.end for s in season.sessions if s.end is not None]
    return today <= max(ends) if ends else year >= today.year


def _row_out(row: PricesRow) -> PricesRowOut:
    values = {k: float(v) if isinstance(v, Decimal) else v for k, v in asdict(row).items()}
    return PricesRowOut.model_validate({**values, "unpriced": list(row.unpriced)})


class FinancialAidPricesService:
    def __init__(
        self,
        source: PricesSource,
        aid: AidTotals,
        *,
        clock: Callable[[], datetime] | None = None,
        past_cache: AidSeasonCache | None = None,
    ) -> None:
        self._source = source
        self._aid = aid
        self._clock: Callable[[], datetime] = clock or (lambda: datetime.now(UTC))
        self._past_cache = past_cache

    async def prices(self, year: int) -> PricesResponse:
        """A row a season from FIRST_PRICES_SEASON to `year`."""
        shown = range(FIRST_PRICES_SEASON, year + 1)
        aid = await self._aid.summer_aid(year, shown)
        today = self._clock().astimezone(CAMP_TZ).date()
        seasons = await asyncio.gather(*(self._figures(y, aid[y], today) for y in shown))
        return PricesResponse(
            year=year,
            figures_on=today,
            rows=[_row_out(row) for row in prices_rows(seasons)],
        )

    async def _figures(self, year: int, aid: SummerAid | None, today: date) -> SeasonFigures:
        season = await self._source.season(year)
        prices = dict(season.prices)
        if any(stay.session_cm_id not in prices for stay in season.stays):
            prices = {**await self._billed(year), **prices}
        to_date = _still_running(year, season, today)
        return SeasonFigures(
            year=year,
            to_date=to_date,
            sessions={
                s.cm_id: PricedSession(s.name, s.session_type in LENGTH_SESSION_TYPES, s.days, prices.get(s.cm_id))
                for s in season.sessions
            },
            stays=season.stays,
            enrolled=season.enrolled,
            new=season.new,
            waitlisted=season.waitlisted,
            no_spot=season.no_spot,
            aid=aid,
            round1_posted=not to_date or await self._source.round_one_posted(year),
        )

    async def _billed(self, year: int) -> dict[int, Decimal]:
        """Kept beside Development's past seasons: a whole season's bills are read for a dozen prices. A build reads its
        own season: the caller's was read before a sync's clear this build could straddle, and what is kept must hold
        nothing older (AidSeasonCache)."""

        async def build() -> dict[int, Decimal]:
            season, lines = await asyncio.gather(self._source.season(year), self._source.fee_lines(year))
            return billed_prices(lines, season.stays, season.sessions)

        if self._past_cache is None:
            return await build()
        return await self._past_cache.get_or_build_part(year, date.min, _BILLED, build)


def _day(value: Any) -> date | None:
    try:
        return date.fromisoformat(str(value or "")[:10])
    except ValueError:
        return None


type OffLoop = Callable[[Any, Coroutine[Any, Any, SummerSeason]], Awaitable[SummerSeason]]


async def _here(_metrics: Any, work: Coroutine[Any, Any, SummerSeason]) -> SummerSeason:
    return await work


class PricesRepository:
    """The reads. `metrics` is the Analytics pages' own repository, so their services count here as they do there;
    `off_loop` runs a season's reads through it where the Analytics routes run theirs (metrics.compute_off_loop)."""

    def __init__(self, pb: Any, metrics: Any, off_loop: OffLoop = _here) -> None:
        self._aid = FinancialAidRepository(pb)
        self._facts = SeasonFactsRepository(pb)
        self._metrics = metrics
        self._off_loop = off_loop

    async def season(self, year: int) -> SummerSeason:
        return await self._off_loop(self._metrics, self._season(year))

    async def _season(self, year: int) -> SummerSeason:
        types = list(DISPLAY_SESSION_TYPES)
        registration = await RegistrationService(self._metrics).calculate_registration(year, types)
        waitlist = await WaitlistService(self._metrics).calculate_waitlist(year, types)
        every, attendees, persons, prices = await asyncio.gather(
            self._metrics.fetch_sessions(year, None),
            self._metrics.fetch_attendees(year),  # enrolled
            self._metrics.fetch_persons(year),
            self._metrics.fetch_session_prices(year),
        )
        summer = resolve_cohort_session_ids(every, types)  # the sessions both services count
        stays = [
            (int(a.person_id), int(session.cm_id))
            for a in attendees
            if (session := get_session_from_expand(a)) is not None and int(session.cm_id) in summer
        ]
        return SummerSeason(
            sessions=tuple(
                SummerSession(
                    cm_id, str(s.name), str(s.session_type), int(s.parent_id or 0), _day(s.start_date), _day(s.end_date)
                )
                for cm_id, s in every.items()
                if cm_id in summer
            ),
            stays=tuple(
                Stay(person, int(getattr(persons.get(person), "household_id", 0) or 0), session)
                for person, session in stays
            ),
            prices=prices,
            enrolled=registration.total_enrolled,
            new=registration.new_vs_returning.new_count,
            waitlisted=waitlist.total_waitlisted,
            no_spot=waitlist.waitlisted_no_enrollment,
        )

    async def fee_lines(self, year: int) -> list[FeeLine]:
        rows = await self._aid._page(
            FINANCIAL_TRANSACTIONS,
            {
                "filter": f"year = {int(year)} && is_reversed = false && amount > 0 && person_cm_id > 0",
                "sort": STABLE_SORT,
                "fields": "id,household_cm_id,person_cm_id,session_cm_id,description,amount,quantity",
            },
        )
        return [
            FeeLine(
                int(r.household_cm_id or 0),
                int(r.person_cm_id),
                int(r.session_cm_id or 0),
                str(r.description or ""),
                Decimal(str(r.amount)),
                float(r.quantity or 0),
            )
            for r in rows
        ]

    async def round_one_posted(self, year: int) -> bool:
        return await self._facts.round_one_posted(year)
