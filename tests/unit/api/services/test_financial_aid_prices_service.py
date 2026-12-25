"""Reports › Year over year, prices beside aid (kindred#3668): which seasons, where each one's prices, campers, waitlist
and aid come from, and what leaves the server. The arithmetic is tests/unit/bunking/financial_aid/test_report_prices.py.
Invented people and figures only."""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import UTC, date, datetime
from decimal import Decimal
from types import SimpleNamespace
from typing import Any

import pytest

from api.schemas.financial_aid_prices import PricesResponse, PricesRowOut
from api.services.aid_season_cache import AidSeasonCache
from api.services.financial_aid_past_fees import FeeLine
from api.services.financial_aid_prices_service import (
    FinancialAidPricesService,
    PricesRepository,
    SummerSeason,
    SummerSession,
    billed_prices,
)
from api.services.registration_service import RegistrationService
from api.services.waitlist_service import WaitlistService
from bunking.financial_aid.reports.prices import Stay, SummerAid
from tests.unit.api.test_velocity_enrolled import AG, S1, S2, SESSIONS, _app, _repo

EMMA, LIAM, OLIVIA, PILAR = 1000001, 1000002, 1000003, 1000004
HOME, LIAM_HOME = 9000001, 9000002
WEEK, FORTNIGHT, CABIN, QUEST = 101, 102, 103, 104
NOW = datetime(2027, 4, 1, 19, 0, tzinfo=UTC)
ALL_SUMMER = ["main", "embedded", "ag", "quest", "scit", "tli"]

SEASON = SummerSeason(
    sessions=(
        SummerSession(WEEK, "Session 1", "main", 0, date(2027, 6, 13), date(2027, 6, 19)),
        SummerSession(FORTNIGHT, "Session 2", "main", 0, date(2027, 6, 20), date(2027, 7, 3)),
        SummerSession(CABIN, "Session 2 All-Gender Cabin", "ag", FORTNIGHT, date(2027, 6, 20), date(2027, 7, 3)),
        SummerSession(QUEST, "River Quest", "quest", 0, date(2027, 6, 20), date(2027, 7, 3)),
    ),
    stays=(Stay(EMMA, HOME, WEEK), Stay(LIAM, LIAM_HOME, FORTNIGHT)),
    prices={WEEK: Decimal(1400), FORTNIGHT: Decimal(4200)},
    enrolled=2,
    new=1,
    waitlisted=3,
    no_spot=2,
)


def _fee(person: int, session: int, amount: int, description: str = "Fees - Summer") -> FeeLine:
    return FeeLine(HOME, person, session, description, Decimal(amount), 1)


def _in(year: int, session: SummerSession) -> SummerSession:
    assert session.start is not None
    assert session.end is not None
    return replace(session, start=session.start.replace(year=year), end=session.end.replace(year=year))


@dataclass
class FakeSource:
    seasons: Mapping[int, SummerSeason] = field(default_factory=dict)
    fees: Sequence[FeeLine] = ()
    posted: bool = False
    fee_reads: list[int] = field(default_factory=list)

    async def season(self, year: int) -> SummerSeason:
        season = self.seasons.get(year, SEASON)
        return replace(season, sessions=tuple(_in(year, s) for s in season.sessions))

    async def fee_lines(self, year: int) -> list[FeeLine]:
        self.fee_reads.append(year)
        return list(self.fees)

    async def round_one_posted(self, year: int) -> bool:
        assert year == 2027, "a season that is over needs no such read"
        return self.posted


class FakeDevelopment:
    def __init__(self, aid: SummerAid | None = None) -> None:
        self.aid = aid if aid is not None else SummerAid(Decimal(560), frozenset({EMMA}), frozenset())
        self.asked: list[tuple[int, list[int]]] = []

    async def summer_aid(self, year: int, seasons: Iterable[int]) -> dict[int, SummerAid | None]:
        asked = list(seasons)
        self.asked.append((year, asked))
        return dict.fromkeys(asked, self.aid)


def _service(
    source: FakeSource,
    development: FakeDevelopment | None = None,
    cache: AidSeasonCache | None = None,
    now: datetime = NOW,
) -> FinancialAidPricesService:
    return FinancialAidPricesService(source, development or FakeDevelopment(), clock=lambda: now, past_cache=cache)


def _row(out: PricesResponse, year: int) -> PricesRowOut:
    return next(r for r in out.rows if r.year == year)


# --- the seasons and their figures ------------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_a_row_a_season_from_2022_to_the_one_picked() -> None:
    development = FakeDevelopment()
    out = await _service(FakeSource(), development).prices(2027)
    assert (out.year, out.figures_on) == (2027, date(2027, 4, 1))
    assert [(r.year, r.to_date) for r in out.rows] == [(y, y == 2027) for y in range(2022, 2028)]
    assert development.asked == [(2027, list(range(2022, 2028)))]


@pytest.mark.asyncio
@pytest.mark.parametrize(("day", "to_date"), [(3, True), (4, False)])
async def test_a_season_is_to_date_until_its_last_summer_session_ends(day: int, to_date: bool) -> None:
    now = datetime(2027, 7, day, 19, 0, tzinfo=UTC)
    out = await _service(FakeSource(), now=now).prices(2027)
    assert _row(out, 2027).to_date is to_date


@pytest.mark.asyncio
async def test_a_finished_seasons_figures() -> None:
    """5,600 over 21 days; 560 of aid on it, Emma's fee 1,400 of it; one camper of two."""
    row = _row(await _service(FakeSource()).prices(2027), 2026)
    assert row == PricesRowOut(
        year=2026,
        to_date=False,
        price_per_day=266.67,
        price_change_pct=0.0,
        fees=5600.0,
        aid=560.0,
        aid_pct_of_fees=10.0,
        aid_pct_of_recipient_fees=40.0,
        pct_of_campers=50.0,
        enrolled=2,
        new=1,
        waitlisted=3,
        no_spot=2,
        unpriced=[],
    )


@pytest.mark.asyncio
@pytest.mark.parametrize(("posted", "share"), [(False, None), (True, 10.0)])
async def test_the_live_seasons_shares_wait_for_round_1(posted: bool, share: float | None) -> None:
    row = _row(await _service(FakeSource(posted=posted)).prices(2027), 2027)
    assert (row.aid, row.aid_pct_of_fees) == (560.0, share)


@pytest.mark.asyncio
async def test_what_is_not_known_is_blank_never_0() -> None:
    development = FakeDevelopment()
    development.aid = None  # type: ignore[assignment]
    row = _row(await _service(FakeSource(), development).prices(2027), 2026)
    assert (row.aid, row.aid_pct_of_fees, row.aid_pct_of_recipient_fees, row.pct_of_campers) == (None,) * 4
    assert row.fees == 5600.0


# --- prices -----------------------------------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_a_season_that_stored_no_prices_reads_what_was_billed() -> None:
    source = FakeSource({2025: replace(SEASON, prices={})}, fees=[_fee(EMMA, WEEK, 1300), _fee(LIAM, FORTNIGHT, 3900)])
    out = await _service(source).prices(2027)
    assert _row(out, 2025).fees == 5200.0
    assert source.fee_reads == [2025]  # the others stored theirs


@pytest.mark.asyncio
async def test_a_stored_price_wins_over_a_billed_one() -> None:
    source = FakeSource(
        {2026: replace(SEASON, prices={WEEK: Decimal(1400)})},
        fees=[_fee(EMMA, WEEK, 1), _fee(LIAM, FORTNIGHT, 3900)],
    )
    assert _row(await _service(source).prices(2027), 2026).fees == 5300.0


@pytest.mark.asyncio
async def test_a_session_with_no_price_anywhere_is_named_and_blanks_the_fees() -> None:
    row = _row(await _service(FakeSource({2025: replace(SEASON, prices={})})).prices(2027), 2025)
    assert (row.fees, row.price_per_day, row.aid_pct_of_fees) == (None, None, None)
    assert row.unpriced == ["Session 1", "Session 2"]
    assert (row.aid, row.enrolled) == (560.0, 2)


@pytest.mark.asyncio
async def test_a_past_seasons_billed_prices_are_read_once() -> None:
    source = FakeSource({2025: replace(SEASON, prices={})}, fees=[_fee(EMMA, WEEK, 1300)])
    cache = AidSeasonCache(ttl_seconds=300, max_size=8)
    for _ in range(2):
        await _service(source, cache=cache).prices(2027)
    assert source.fee_reads == [2025]


@pytest.mark.asyncio
async def test_kept_billed_prices_are_built_from_nothing_read_before_the_build() -> None:
    """A sync lands between a request's read of the season and its build of the prices: what is kept must hold the
    camper it added, or every later request finds her session with no price."""
    late = replace(SEASON, prices={})
    early = replace(late, stays=late.stays[:1])

    @dataclass
    class _Syncing(FakeSource):
        reads: int = 0

        async def season(self, year: int) -> SummerSeason:
            self.reads += year == 2025
            self.seasons = {2025: early if self.reads == 1 else late}
            return await super().season(year)

    source = _Syncing(fees=[_fee(EMMA, WEEK, 1300), _fee(LIAM, FORTNIGHT, 3900)])
    cache = AidSeasonCache(ttl_seconds=300, max_size=8)
    await _service(source, cache=cache).prices(2027)
    row = _row(await _service(source, cache=cache).prices(2027), 2025)
    assert (row.fees, row.unpriced) == (5200.0, [])
    assert source.fee_reads == [2025]


def test_a_sessions_billed_price_is_the_one_most_campers_were_billed() -> None:
    stays = [Stay(p, HOME, WEEK) for p in (EMMA, LIAM, OLIVIA)]
    lines = [_fee(EMMA, WEEK, 1300), _fee(LIAM, WEEK, 1300), _fee(OLIVIA, WEEK, 1900)]
    assert billed_prices(lines, stays, SEASON.sessions) == {WEEK: Decimal(1300)}


def test_two_prices_as_common_as_each_other_read_the_higher() -> None:
    stays = [Stay(EMMA, HOME, WEEK), Stay(LIAM, HOME, WEEK)]
    lines = [_fee(EMMA, WEEK, 1300), _fee(LIAM, WEEK, 1900)]
    assert billed_prices(lines, stays, SEASON.sessions) == {WEEK: Decimal(1900)}


def test_an_all_gender_cabin_costs_what_its_session_does() -> None:
    stays = [Stay(EMMA, HOME, FORTNIGHT), Stay(LIAM, LIAM_HOME, CABIN)]
    lines = [_fee(EMMA, FORTNIGHT, 3900), _fee(LIAM, CABIN, 3000)]
    assert billed_prices(lines, stays, SEASON.sessions) == {FORTNIGHT: Decimal(3900), CABIN: Decimal(3900)}


def test_a_camper_in_two_sessions_has_each_ones_price() -> None:
    stays = [Stay(EMMA, HOME, WEEK), Stay(EMMA, HOME, FORTNIGHT)]
    lines = [_fee(EMMA, WEEK, 1300), _fee(EMMA, FORTNIGHT, 3900), _fee(EMMA, FORTNIGHT, 25, "Canteen")]
    assert billed_prices(lines, stays, SEASON.sessions[:2]) == {WEEK: Decimal(1300), FORTNIGHT: Decimal(3900)}


# --- the reads --------------------------------------------------------------------------------------------------------

WAITING, TEEN, FALL_TEEN = 8, 1201, 1202


def _metrics() -> Any:
    """One season on Analytics' own fake: Emma in two sessions, Liam in the all-gender cabin, Pilar waiting for one
    and in none, Olivia waiting for one and in another; a fall teen program is no summer session."""
    apps = [
        _app(EMMA, 0, sid=S1),
        _app(EMMA, 0, sid=S2),
        _app(LIAM, 0, sid=AG),
        _app(OLIVIA, 0, sid=S1),
        _app(OLIVIA, 0, sid=S2, status_id=WAITING),
        _app(PILAR, 0, sid=S2, status_id=WAITING),
        _app(EMMA, 0, sid=FALL_TEEN),
    ]
    sessions = {
        **SESSIONS[2027],
        TEEN: SimpleNamespace(cm_id=TEEN, name="Teen Program", session_type="tli", parent_id=0,
                              start_date="2027-07-01", end_date="2027-07-10"),
        FALL_TEEN: SimpleNamespace(cm_id=FALL_TEEN, name="Fall Teens", session_type="scit", parent_id=0,
                                   start_date="2027-10-01", end_date="2027-10-03"),
    }  # fmt: skip
    for app in apps:
        app.expand["session"] = sessions[app.expand["session"].cm_id]
    repo = _repo({2027: apps}, seasons={2027: sessions})
    homes = {EMMA: HOME, LIAM: LIAM_HOME, OLIVIA: HOME, PILAR: 0}
    repo.fetch_persons.side_effect = lambda year: {
        p: SimpleNamespace(cm_id=p, household_id=h, years_at_camp=1 if p == LIAM else 3, gender="F", grade=5)
        for p, h in homes.items()
    }
    repo.fetch_session_prices.return_value = {S1: Decimal(1400), 999: Decimal(1)}
    repo.fetch_status_history.return_value = []
    return repo


class _Pb:
    def __init__(self, rows: Sequence[Any]) -> None:
        self.rows, self.asked = rows, []  # type: ignore[var-annotated]

    def collection(self, name: str) -> Any:
        def get_full_list(batch: int, query_params: dict[str, Any]) -> list[Any]:
            self.asked.append((name, query_params))
            return list(self.rows)

        return SimpleNamespace(get_full_list=get_full_list)


@pytest.mark.asyncio
async def test_a_seasons_campers_and_waitlist_are_analytics_own_counts() -> None:
    repo = _metrics()
    found = await PricesRepository(_Pb([]), repo).season(2027)
    registration = await RegistrationService(repo).calculate_registration(2027, ALL_SUMMER)
    waitlist = await WaitlistService(repo).calculate_waitlist(2027, ALL_SUMMER)
    assert (found.enrolled, found.new) == (registration.total_enrolled, registration.new_vs_returning.new_count)
    assert (found.waitlisted, found.no_spot) == (waitlist.total_waitlisted, waitlist.waitlisted_no_enrollment)
    assert (found.enrolled, found.new, found.waitlisted, found.no_spot) == (3, 1, 2, 1)


@pytest.mark.asyncio
async def test_a_stay_is_each_enrolled_summer_session_with_the_campers_household() -> None:
    found = await PricesRepository(_Pb([]), _metrics()).season(2027)
    assert sorted((s.person_cm_id, s.household_cm_id, s.session_cm_id) for s in found.stays) == [
        (EMMA, HOME, S1), (EMMA, HOME, S2), (LIAM, LIAM_HOME, AG), (OLIVIA, HOME, S1),
    ]  # fmt: skip
    assert found.prices[S1] == Decimal(1400)
    ids = {s.cm_id for s in found.sessions}
    assert TEEN in ids
    assert FALL_TEEN not in ids
    cabin = next(s for s in found.sessions if s.cm_id == AG)
    assert (cabin.parent_cm_id, cabin.start, cabin.end) == (S2, date(2027, 6, 21), date(2027, 7, 10))


@pytest.mark.asyncio
async def test_a_seasons_fee_lines_are_its_live_ones_that_name_a_camper() -> None:
    row = SimpleNamespace(
        id="t1", household_cm_id=HOME, person_cm_id=EMMA, session_cm_id=0, description="Fees", amount=1300.0,
        quantity=1,
    )  # fmt: skip
    pb = _Pb([row])
    assert await PricesRepository(pb, _metrics()).fee_lines(2025) == [FeeLine(HOME, EMMA, 0, "Fees", Decimal(1300), 1)]
    [(collection, query)] = pb.asked
    assert collection == "financial_transactions"
    assert query["filter"] == "year = 2025 && is_reversed = false && amount > 0 && person_cm_id > 0"


# --- what leaves the server -------------------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_the_answer_is_season_totals_with_no_camper_family_or_session_id() -> None:
    out = (await _service(FakeSource()).prices(2027)).model_dump_json()
    for secret in (EMMA, LIAM, HOME, LIAM_HOME):
        assert str(secret) not in out
    assert not {name for name in PricesRowOut.model_fields if "cm_id" in name or "person" in name}
