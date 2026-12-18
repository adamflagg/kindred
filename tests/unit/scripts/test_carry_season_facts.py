"""The carry-over script that moves each season's approved aid deadline onto its config row (#3236). Rules reads come
from the real rules service over an in-memory store; the config row is an in-memory fake that, like the real
repository, never checks the lock. Synthetic years and dates only."""

from __future__ import annotations

from collections.abc import Iterable
from datetime import UTC, date, datetime
from typing import Any

import pytest

from api.services.financial_aid_rules_service import FinancialAidRulesService
from api.services.season_facts_repository import SeasonFactsCorruptError
from scripts.financial_aid import carry_season_facts as carry
from tests.unit.api.services.rules_fakes import FakeStore
from tests.unit.bunking.financial_aid.fixtures import fictional_rules, with_lever

AT = datetime(2031, 1, 15, 18, 0, tzinfo=UTC)
ACTOR = "finance@example.com"


class FakeConfig:
    """The config rows, one deadline per year; writes are recorded; Round 1 may have posted (never consulted)."""

    def __init__(self, rows: dict[int, date] | None = None, posted: Iterable[int] = ()) -> None:
        self.rows: dict[int, date] = dict(rows or {})
        self.posted = set(posted)
        self.writes: list[tuple[int, date | None]] = []
        self.corrupt: dict[int, object] = {}

    async def fetch(self, year: int) -> Any:
        if year in self.corrupt:
            raise SeasonFactsCorruptError(year, self.corrupt[year])
        return type("Facts", (), {"year": year, "application_deadline": self.rows.get(year)})()

    async def round_one_posted(self, year: int) -> bool:
        return year in self.posted

    async def write_deadline(self, year: int, day: date | None) -> None:
        self.writes.append((year, day))
        if day is None:
            self.rows.pop(year, None)
        else:
            self.rows[year] = day


async def _season(stores: dict[int, FakeStore], year: int, deadline: str | None, *, approved: bool = True) -> None:
    """A season whose rules carry `deadline` in the stored milestones; approved or left in draft."""
    store = stores.setdefault(year, FakeStore())
    service = FinancialAidRulesService(store, clock=lambda: AT)
    document = fictional_rules().model_copy(update={"year": year})
    document = with_lever(document, "milestones.application_deadline", deadline)
    await service.create_version(document, actor=ACTOR)
    if approved:
        await service.approve_sections(year, 1, ["milestones"], actor=ACTOR, note="Finance")


def _wire(monkeypatch: pytest.MonkeyPatch, stores: dict[int, FakeStore], config: FakeConfig) -> None:
    def rules_service(pb: object) -> FinancialAidRulesService:
        class ByYear:
            def __getattr__(self, name: str) -> Any:
                async def call(year: int, *args: Any, **kwargs: Any) -> Any:
                    store = stores.get(year)
                    if store is None:
                        return []
                    return await getattr(store, name)(year, *args, **kwargs)

                return call

        return FinancialAidRulesService(ByYear(), clock=lambda: AT)

    monkeypatch.setattr(carry, "_rules_service", rules_service)
    monkeypatch.setattr(carry, "SeasonFactsRepository", lambda pb: config)


@pytest.mark.asyncio
async def test_carry_writes_each_years_approved_deadline(monkeypatch: pytest.MonkeyPatch) -> None:
    stores: dict[int, FakeStore] = {}
    await _season(stores, 2031, "2031-02-01")
    await _season(stores, 2032, "2032-02-03")
    config = FakeConfig()
    _wire(monkeypatch, stores, config)
    report = await carry.carry_deadlines(object(), [2031, 2032], write=True)
    assert config.rows == {2031: date(2031, 2, 1), 2032: date(2032, 2, 3)}
    assert [(e.year, e.deadline) for e in report.written] == [(2031, date(2031, 2, 1)), (2032, date(2032, 2, 3))]
    assert report.unchanged == report.missing == report.conflicts == ()


@pytest.mark.asyncio
async def test_carry_dry_run_writes_nothing(monkeypatch: pytest.MonkeyPatch) -> None:
    stores: dict[int, FakeStore] = {}
    await _season(stores, 2031, "2031-02-01")
    config = FakeConfig()
    _wire(monkeypatch, stores, config)
    report = await carry.carry_deadlines(object(), [2031], write=False)
    assert config.writes == []
    assert config.rows == {}
    assert [(e.year, e.deadline) for e in report.written] == [(2031, date(2031, 2, 1))]  # what it WOULD write
    printed = carry.format_report(report)
    assert "would write" in printed
    assert "wrote" not in printed
    assert "Dry run: nothing written" in printed


@pytest.mark.asyncio
async def test_carry_is_idempotent(monkeypatch: pytest.MonkeyPatch) -> None:
    stores: dict[int, FakeStore] = {}
    await _season(stores, 2031, "2031-02-01")
    config = FakeConfig()
    _wire(monkeypatch, stores, config)
    await carry.carry_deadlines(object(), [2031], write=True)
    again = await carry.carry_deadlines(object(), [2031], write=True)
    assert again.written == ()
    assert [e.year for e in again.unchanged] == [2031]
    assert config.writes == [(2031, date(2031, 2, 1))]  # the second run wrote nothing


@pytest.mark.asyncio
async def test_carry_writes_a_locked_season(monkeypatch: pytest.MonkeyPatch) -> None:
    """Review Focus 1: Round 1 has posted, which locks the screen, but the carry-over still writes."""
    stores: dict[int, FakeStore] = {}
    await _season(stores, 2031, "2031-02-01")
    config = FakeConfig(posted=[2031])
    _wire(monkeypatch, stores, config)
    report = await carry.carry_deadlines(object(), [2031], write=True)
    assert config.rows == {2031: date(2031, 2, 1)}
    assert [e.year for e in report.written] == [2031]


@pytest.mark.asyncio
async def test_carry_reports_a_conflict_and_keeps_the_screens_date(monkeypatch: pytest.MonkeyPatch) -> None:
    stores: dict[int, FakeStore] = {}
    await _season(stores, 2031, "2031-02-01")
    config = FakeConfig({2031: date(2031, 3, 5)})
    _wire(monkeypatch, stores, config)
    report = await carry.carry_deadlines(object(), [2031], write=True)
    assert config.rows == {2031: date(2031, 3, 5)}
    assert config.writes == []
    (conflict,) = report.conflicts
    assert (conflict.year, conflict.deadline, conflict.existing) == (2031, date(2031, 2, 1), date(2031, 3, 5))
    assert "2031-02-01" in carry.format_report(report)
    assert "2031-03-05" in carry.format_report(report)


@pytest.mark.asyncio
async def test_carry_reports_a_year_with_no_approved_deadline(monkeypatch: pytest.MonkeyPatch) -> None:
    stores: dict[int, FakeStore] = {}
    await _season(stores, 2031, "2031-02-01", approved=False)  # a deadline in a draft is not approved
    await _season(stores, 2032, None)  # approved milestones with no date
    config = FakeConfig()
    _wire(monkeypatch, stores, config)
    report = await carry.carry_deadlines(object(), [2031, 2032, 2033], write=True)  # 2033 has no rules at all
    assert [e.year for e in report.missing] == [2031, 2032, 2033]
    assert config.writes == []


@pytest.mark.asyncio
async def test_a_missing_season_whose_round_one_posted_is_flagged_locked(monkeypatch: pytest.MonkeyPatch) -> None:
    """The screen refuses a locked season (409), so only a superuser could set it: the report says so."""
    stores: dict[int, FakeStore] = {}
    await _season(stores, 2031, None)
    await _season(stores, 2032, None)
    config = FakeConfig(posted=[2031])
    _wire(monkeypatch, stores, config)
    report = await carry.carry_deadlines(object(), [2031, 2032], write=True)
    lines = {line.split(":")[0]: line for line in carry.format_report(report).splitlines() if line[:4].isdigit()}
    assert "LOCKED" in lines["2031"]
    assert "Round 1 has posted" in lines["2031"]
    assert "LOCKED" not in lines["2032"]
    assert config.writes == []


@pytest.mark.asyncio
async def test_carry_takes_the_newest_approved_version(monkeypatch: pytest.MonkeyPatch) -> None:
    """A newer version whose milestones went back to draft is skipped for the approved one before it."""
    stores: dict[int, FakeStore] = {}
    await _season(stores, 2031, "2031-02-01")
    service = FinancialAidRulesService(stores[2031], clock=lambda: AT)
    await service.new_version(2031, 1, actor=ACTOR)
    config = FakeConfig()
    _wire(monkeypatch, stores, config)
    await carry.carry_deadlines(object(), [2031], write=True)
    assert config.rows == {2031: date(2031, 2, 1)}


def test_main_refuses_a_write_without_a_pocketbase_url(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.delenv("POCKETBASE_URL", raising=False)
    assert carry.main(["--year", "2031", "--write"]) == 2
    assert "POCKETBASE_URL" in capsys.readouterr().err


def test_main_needs_year_or_all() -> None:
    with pytest.raises(SystemExit):
        carry.main([])


@pytest.mark.asyncio
async def test_a_corrupt_config_row_is_a_conflict_and_does_not_stop_the_run(monkeypatch: pytest.MonkeyPatch) -> None:
    stores: dict[int, FakeStore] = {}
    await _season(stores, 2031, "2031-02-01")
    await _season(stores, 2032, "2032-02-03")
    config = FakeConfig()
    config.corrupt[2031] = "soon"
    _wire(monkeypatch, stores, config)
    report = await carry.carry_deadlines(object(), [2031, 2032], write=True)
    (conflict,) = report.conflicts
    assert (conflict.year, conflict.raw, conflict.deadline) == (2031, "soon", date(2031, 2, 1))
    assert [e.year for e in report.written] == [2032]  # the later year was still carried
    assert config.writes == [(2032, date(2032, 2, 3))]  # the corrupt row was never overwritten
    assert "'soon'" in carry.format_report(report)


def test_main_prints_the_url_it_read_and_says_a_dry_run_wrote_nothing(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    async def run(years: object, *, write: bool) -> carry.CarryReport:
        return carry.CarryReport((carry.CarryEntry(2031, "written", date(2031, 2, 1)),), wrote=write)

    monkeypatch.setattr(carry, "_run", run)
    monkeypatch.setenv("POCKETBASE_URL", "http://pocketbase.invalid:8090")
    assert carry.main(["--year", "2031"]) == 0
    out = capsys.readouterr().out
    assert out.splitlines()[0] == "PocketBase: http://pocketbase.invalid:8090"  # equality, not a URL substring check
    assert "would write" in out
    assert "nothing written" in out.lower()
