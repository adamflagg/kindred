"""Today warns before a season closes (Decide walk #50, PA-3319-4; owner ruling 12-08, "B, and each year thereafter").

From Sept 15 until the season closes on Oct 15, Today says "<year> closes Oct 15: N money rows still not reconciled",
N the closing season's requests still in To reverse or Not reconciled, each once. The season still closes on schedule
and nothing is deleted. Every season, never one hard-coded year.
"""

from __future__ import annotations

from datetime import UTC, date, datetime
from typing import Any

import pytest

from api.schemas.financial_aid_decisions import GridRowOut
from api.services.aid_season_state import SeasonSetting, closing_season
from api.services.financial_aid_today import TodayService, season_closing
from tests.unit.api.services.decisions_fakes import FakeDecisionsStore, FakeRules, approved
from tests.unit.api.services.test_financial_aid_today import _Drafts, _Grants, _grants, _Ledger, _row


def _queued(request_id: str, *queues: str) -> GridRowOut:
    return _row(request_id, 1000001).model_copy(update={"queues": list(queues)})


@pytest.mark.parametrize(
    ("today", "closing"),
    [
        (date(2027, 9, 14), None),  # before the warning starts
        (date(2027, 9, 15), 2026),  # the first day of the warning: 2026 closes Oct 15, 2027
        (date(2027, 10, 14), 2026),  # the last day before the close
        (date(2027, 10, 15), None),  # the close itself: 2026 is history now, nothing to warn about
        (date(2027, 12, 1), None),
        (date(2028, 9, 20), 2027),  # every year, not 2026 alone
        (date(2031, 10, 1), 2030),
    ],
)
def test_the_closing_season_is_last_years_from_sept_15_until_oct_15(today: date, closing: int | None) -> None:
    """The season follows the Oct 15 rule here, as the sync's does unless it is pinned: N is today's rule season."""
    rule = today.year + 1 if (today.month, today.day) >= (10, 15) else today.year
    assert closing_season(today, SeasonSetting(rule, pinned=False)) == closing


@pytest.mark.parametrize(
    "setting",
    [
        SeasonSetting(2027, pinned=True),  # pinned (CAMPMINDER_SEASON_ID): it never rolls, so 2026 stays open
        SeasonSetting(2026, pinned=True),  # pinned behind the calendar: 2026 is the season and does not close
        SeasonSetting(2026, pinned=False),  # behind the rule (a sync that has not caught up): no close to promise
        SeasonSetting(2028, pinned=False),  # ahead of the rule: 2026 is already done
    ],
)
def test_a_season_that_will_not_roll_over_on_oct_15_never_says_it_closes(setting: SeasonSetting) -> None:
    """Coordinator ruling 12-08 (#50): the window follows the app's season-state rule (aid_season_state, as the sync's
    closed seasons do), never the bare calendar. A pinned or overridden season never says "closes Oct 15"."""
    assert closing_season(date(2027, 9, 20), setting) is None


def test_the_warning_counts_to_reverse_and_not_reconciled_rows_each_once() -> None:
    rows = [
        _queued("reqshort0000001", "not_reconciled"),
        _queued("reqreverse00001", "to_reverse"),
        _queued("reqboth00000001", "not_reconciled", "to_reverse"),  # one request in both: one money row
        _queued("reqneedsoffer01", "needs_offer"),  # not money to reconcile
        _queued("reqquiet0000001"),
    ]
    out = season_closing(2026, rows)
    assert out is not None
    assert (out.year, out.closes_on, out.rows, out.not_reconciled, out.to_reverse) == (
        2026,
        date(2027, 10, 15),
        3,
        2,
        2,
    )


def test_nothing_left_to_reconcile_says_nothing() -> None:
    assert season_closing(2026, [_queued("reqneedsoffer01", "needs_offer")]) is None
    assert season_closing(2026, []) is None


class _ClosingRows(TodayService):
    """The closing season's rows, as the real read would price them, counted per read."""

    def __init__(self, rows: list[GridRowOut], **kwargs: Any) -> None:
        super().__init__(**kwargs)
        self.closing_rows = rows
        self.reads: list[int] = []

    async def _closing_rows(self, year: int) -> list[GridRowOut]:
        self.reads.append(year)
        return self.closing_rows


def _setting(year: int, *, pinned: bool = False):  # type: ignore[no-untyped-def]
    async def read() -> SeasonSetting:
        return SeasonSetting(year, pinned=pinned)

    return read


def _service(today: datetime, rows: list[GridRowOut], setting: Any = None) -> _ClosingRows:
    return _ClosingRows(
        rows,
        store=FakeDecisionsStore(),
        pricing=FakeRules(approved()),
        rules=_Drafts(None),
        grants=_Grants(_grants(year=2027)),
        ledger=_Ledger(),
        clock=lambda: today,
        season_setting=setting or _setting(2027),
    )


IN_WINDOW = datetime(2027, 9, 20, 17, 0, tzinfo=UTC)
ROWS = [_queued("reqshort0000001", "not_reconciled"), _queued("reqreverse00001", "to_reverse")]


@pytest.mark.asyncio
async def test_the_next_seasons_today_warns_about_the_closing_season() -> None:
    service = _service(IN_WINDOW, ROWS)
    out = await service.read(2027, casework=True, finance=False)
    assert out.season_closing is not None
    assert (out.season_closing.year, out.season_closing.rows) == (2026, 2)
    assert service.reads == [2026]


@pytest.mark.asyncio
async def test_no_warning_outside_the_window_and_no_closing_season_read() -> None:
    service = _service(datetime(2027, 8, 1, 17, 0, tzinfo=UTC), ROWS)
    out = await service.read(2027, casework=True, finance=False)
    assert out.season_closing is None
    assert service.reads == []


@pytest.mark.parametrize(
    ("now", "year"),
    [
        (datetime(2027, 8, 1, 17, 0, tzinfo=UTC), 2027),  # outside the Sept 15 to Oct 14 window
        (IN_WINDOW, 2024),  # an old season's Today in the window: neither closing nor the next one
    ],
)
@pytest.mark.asyncio
async def test_today_reads_the_sync_status_only_when_a_warning_could_show(now: datetime, year: int) -> None:
    """Review 12-09: the close warning's status read is a PocketBase round-trip; most of the year, and on an old
    season's Today, no warning can show, so it is never made."""
    calls: list[int] = []

    async def counted() -> SeasonSetting:
        calls.append(1)
        return SeasonSetting(2027, pinned=False)

    service = _service(now, ROWS, counted)
    out = await service.read(year, casework=True, finance=False)
    assert out.season_closing is None
    assert calls == []


@pytest.mark.asyncio
async def test_only_the_people_who_work_the_queues_are_warned() -> None:
    """To reverse and Not reconciled are casework queues: development and view-only Today read no closing season."""
    service = _service(IN_WINDOW, ROWS)
    for out in (
        await service.read(2027, casework=False, finance=False, development=True),
        await service.read(2027, casework=False, finance=False, view=True),
    ):
        assert out.season_closing is None
    assert service.reads == []


@pytest.mark.asyncio
async def test_an_older_seasons_today_is_not_warned_about_a_later_one() -> None:
    """Only the two open seasons (the closing one and the one after) carry the warning."""
    service = _service(IN_WINDOW, ROWS)
    out = await service.read(2025, casework=True, finance=False)
    assert out.season_closing is None
    assert service.reads == []


class _BrokenClosingRows(_ClosingRows):
    async def _closing_rows(self, year: int) -> list[GridRowOut]:
        raise RuntimeError("the closing season's register could not be read")


@pytest.mark.asyncio
async def test_a_closing_season_that_cannot_be_read_drops_only_the_warning() -> None:
    service = _BrokenClosingRows(
        ROWS,
        store=FakeDecisionsStore(),
        pricing=FakeRules(approved()),
        rules=_Drafts(None),
        grants=_Grants(_grants(year=2027)),
        ledger=_Ledger(),
        clock=lambda: IN_WINDOW,
        season_setting=_setting(2027),
    )
    out = await service.read(2027, casework=True, finance=False)
    assert out.season_closing is None
    assert out.casework is not None


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "setting",
    [_setting(2027, pinned=True), _setting(2026, pinned=True), _setting(2028)],
    ids=["pinned", "pinned-behind", "already-rolled"],
)
async def test_no_warning_when_the_dashboards_season_will_not_close_the_prior_one(setting: Any) -> None:
    """Coordinator ruling 12-08 (#50): the dashboard's season decides, as it decides when a season is done. A pinned
    season never rolls on Oct 15, and one already past it has closed the prior season, so neither warns or reads."""
    service = _service(IN_WINDOW, ROWS, setting)
    for year in (2026, 2027):
        out = await service.read(year, casework=True, finance=False)
        assert out.season_closing is None
    assert service.reads == []


@pytest.mark.asyncio
async def test_without_a_season_reader_today_never_warns() -> None:
    """No reader (internal callers, as with `season_done`): nothing is promised to close."""
    service = _ClosingRows(
        ROWS,
        store=FakeDecisionsStore(),
        pricing=FakeRules(approved()),
        rules=_Drafts(None),
        grants=_Grants(_grants(year=2027)),
        ledger=_Ledger(),
        clock=lambda: IN_WINDOW,
    )
    out = await service.read(2027, casework=True, finance=False)
    assert out.season_closing is None
    assert service.reads == []
