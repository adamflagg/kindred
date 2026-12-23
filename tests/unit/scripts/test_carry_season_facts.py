"""The carry-over script that moves each season's approved aid deadline onto its config row (#3236). Rules reads come
from the real rules service over an in-memory store; the config row is an in-memory fake that, like the real
repository, never checks the lock. Synthetic years and dates only."""

from __future__ import annotations

from collections.abc import Iterable
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

import pytest

from api.services.financial_aid_rules_service import FinancialAidRulesService
from api.services.season_facts_repository import SeasonFactsCorruptError
from bunking.financial_aid.rules.season_facts import SessionPrice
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


# --- session prices (#3048) ------------------------------------------------------------------------------------------


class FakePrices(FakeConfig):
    """FakeConfig plus the camp_sessions rows: the price of each session by year, and each session's type."""

    def __init__(
        self,
        sessions: dict[int, dict[int, SessionPrice]],
        types: dict[int, dict[int, str]] | None = None,
        inheriting: dict[int, frozenset[int]] | None = None,
        **kw: Any,
    ):
        super().__init__(**kw)
        self.sessions = sessions
        self.types = types or {}
        self.inheriting = inheriting or {}
        self.price_writes: list[tuple[int, list[SessionPrice]]] = []

    async def fetch_prices(self, year: int) -> list[SessionPrice]:
        return sorted(self.sessions.get(year, {}).values(), key=lambda p: p.cm_id)

    async def fetch_session_types(self, year: int) -> dict[int, str]:
        return self.types.get(year, {})

    async def fetch_inheriting_cm_ids(self, year: int) -> frozenset[int]:
        return self.inheriting.get(year, frozenset())

    async def write_prices(self, year: int, prices: list[SessionPrice]) -> None:
        self.price_writes.append((year, list(prices)))
        for p in prices:
            self.sessions[year][p.cm_id] = p


class FakeBudget:
    """The budget config rows by year: config_key -> value dict. Writes are recorded."""

    def __init__(self, rows: dict[int, dict[str, dict[str, Any]]]) -> None:
        self.rows = rows
        self.writes: list[tuple[int, str, dict[str, Any]]] = []

    async def rows_for(self, year: int) -> list[Any]:
        return [
            type("Row", (), {"id": f"{year}:{k}", "config_key": k, "value": dict(v)})()
            for k, v in self.rows.get(year, {}).items()
        ]

    async def years(self) -> list[int]:
        return sorted(self.rows)

    async def write_value(self, year: int, key: str, value: dict[str, Any]) -> None:
        self.writes.append((year, key, value))
        self.rows[year][key] = value


def _blank(cm_id: int) -> SessionPrice:
    return SessionPrice(cm_id, None, None, None)


def _priced(cm_id: int, price: str | None, std: str | None = None, infant: str | None = None) -> SessionPrice:
    d = lambda v: None if v is None else Decimal(v)  # noqa: E731
    return SessionPrice(cm_id, d(price), d(std), d(infant))


async def _cost_season(
    stores: dict[int, FakeStore], year: int, tuition: dict[str, str], family_rates: list[dict[str, Any]] | None = None
) -> None:
    store = stores.setdefault(year, FakeStore())
    service = FinancialAidRulesService(store, clock=lambda: AT)
    document = fictional_rules().model_copy(update={"year": year})
    document = with_lever(document, "cost.tuition", tuition)
    document = with_lever(document, "cost.family_rates", family_rates or [])
    await service.create_version(document, actor=ACTOR)
    await service.approve_sections(year, 1, ["cost"], actor=ACTOR, note="Finance")


def _wire_prices(
    monkeypatch: pytest.MonkeyPatch, stores: dict[int, FakeStore], config: FakePrices, budget: FakeBudget
) -> None:
    _wire(monkeypatch, stores, config)
    monkeypatch.setattr(carry, "BudgetFees", lambda pb: budget)


@pytest.mark.asyncio
async def test_camperships_price_wins_over_the_budget_fee(monkeypatch: pytest.MonkeyPatch) -> None:
    stores: dict[int, FakeStore] = {}
    await _cost_season(stores, 2031, {"500": "4000"})
    config = FakePrices({2031: {500: _blank(500)}})
    budget = FakeBudget({2031: {"session_500": {"participant_goal": 90, "session_fee": 3500}}})
    _wire_prices(monkeypatch, stores, config, budget)
    report = await carry.carry_prices(object(), [2031], write=True)
    assert config.sessions[2031][500].price == Decimal(4000)
    assert [e.cm_id for e in report.written] == [500]
    (conflict,) = report.conflicts  # the differing budget fee is listed, never used
    assert (conflict.cm_id, conflict.subject, conflict.value, conflict.existing_value) == (
        500,
        "budget fee",
        "4000",
        "3500",
    )
    assert "3500" in carry.format_report(report)


@pytest.mark.asyncio
async def test_a_budget_only_fee_is_copied_and_flagged(monkeypatch: pytest.MonkeyPatch) -> None:
    stores: dict[int, FakeStore] = {}
    await _cost_season(stores, 2031, {})
    config = FakePrices({2031: {500: _blank(500)}})
    budget = FakeBudget({2031: {"session_500": {"participant_goal": 90, "session_fee": 3500}}})
    _wire_prices(monkeypatch, stores, config, budget)
    report = await carry.carry_prices(object(), [2031], write=True)
    assert config.sessions[2031][500].price == Decimal(3500)
    (entry,) = report.written
    assert entry.check  # listed under "check these"
    assert "check these" in carry.format_report(report).lower()


@pytest.mark.asyncio
async def test_a_teen_programs_fee_is_copied_to_each_of_its_sessions(monkeypatch: pytest.MonkeyPatch) -> None:
    stores: dict[int, FakeStore] = {}
    await _cost_season(stores, 2031, {"502": "1700"})  # Camperships already prices 502
    config = FakePrices(
        {2031: {501: _blank(501), 502: _blank(502), 503: _blank(503), 600: _blank(600)}},
        types={2031: {501: "scit", 502: "scit", 503: "tli", 600: "main"}},
    )
    budget = FakeBudget({2031: {"type_scit": {"participant_goal": 40, "session_fee": 1500}}})
    _wire_prices(monkeypatch, stores, config, budget)
    report = await carry.carry_prices(object(), [2031], write=True)
    assert config.sessions[2031][501].price == Decimal(1500)  # the program's fee
    assert config.sessions[2031][502].price == Decimal(1700)  # Camperships wins
    assert config.sessions[2031][503].price is None
    assert config.sessions[2031][600].price is None
    assert {e.cm_id for e in report.written if e.check} == {501}


@pytest.mark.asyncio
async def test_a_rules_price_with_no_session_is_reported_not_invented(monkeypatch: pytest.MonkeyPatch) -> None:
    stores: dict[int, FakeStore] = {}
    await _cost_season(stores, 2031, {"500": "4000", "999": "2500"})
    config = FakePrices({2031: {500: _blank(500)}})
    _wire_prices(monkeypatch, stores, config, FakeBudget({}))
    report = await carry.carry_prices(object(), [2031], write=True)
    assert set(config.sessions[2031]) == {500}  # nothing invented
    (no_session,) = report.no_session
    assert no_session.cm_id == 999
    assert "no session" in carry.format_report(report).lower()


@pytest.mark.asyncio
async def test_prices_carry_into_a_locked_season(monkeypatch: pytest.MonkeyPatch) -> None:
    stores: dict[int, FakeStore] = {}
    await _cost_season(stores, 2031, {"500": "4000"})
    config = FakePrices({2031: {500: _blank(500)}}, posted=[2031])
    _wire_prices(monkeypatch, stores, config, FakeBudget({}))
    report = await carry.carry_prices(object(), [2031], write=True)
    assert config.sessions[2031][500].price == Decimal(4000)
    assert "LOCKED" in carry.format_report(report)


@pytest.mark.asyncio
async def test_dry_run_writes_nothing(monkeypatch: pytest.MonkeyPatch) -> None:
    stores: dict[int, FakeStore] = {}
    await _cost_season(stores, 2031, {"500": "4000"})
    config = FakePrices({2031: {500: _blank(500)}})
    budget = FakeBudget({2031: {"session_500": {"participant_goal": 90, "session_fee": 4000}}})
    _wire_prices(monkeypatch, stores, config, budget)
    report = await carry.carry_prices(object(), [2031], write=False)
    assert config.price_writes == []
    assert budget.writes == []
    assert [e.cm_id for e in report.written] == [500]  # what it WOULD write
    printed = carry.format_report(report)
    assert "would write" in printed
    assert "Dry run: nothing written" in printed
    dropped = await carry.drop_session_fee(object(), [2031], write=False)
    assert budget.writes == []
    assert "Dry run" in carry.format_report(dropped)


@pytest.mark.asyncio
async def test_a_session_already_priced_differently_is_a_conflict_and_never_overwritten(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    stores: dict[int, FakeStore] = {}
    await _cost_season(stores, 2031, {"500": "4000", "501": "2000"})
    config = FakePrices({2031: {500: _priced(500, "4200"), 501: _priced(501, "2000")}})
    _wire_prices(monkeypatch, stores, config, FakeBudget({}))
    report = await carry.carry_prices(object(), [2031], write=True)
    assert config.price_writes == []
    assert [e.cm_id for e in report.conflicts] == [500]
    assert [e.cm_id for e in report.unchanged] == [501]


@pytest.mark.asyncio
async def test_family_rates_are_written_together_and_keep_the_price(monkeypatch: pytest.MonkeyPatch) -> None:
    stores: dict[int, FakeStore] = {}
    await _cost_season(
        stores, 2031, {"500": "4000"}, [{"session_cm_id": 500, "standard": "600", "infant": "300", "child": None}]
    )
    config = FakePrices({2031: {500: _blank(500)}})
    _wire_prices(monkeypatch, stores, config, FakeBudget({}))
    await carry.carry_prices(object(), [2031], write=True)
    assert config.sessions[2031][500] == _priced(500, "4000", "600", "300")
    again = await carry.carry_prices(object(), [2031], write=True)
    assert again.written == ()
    assert len(config.price_writes) == 1


@pytest.mark.asyncio
async def test_drop_fee_keeps_the_goal(monkeypatch: pytest.MonkeyPatch) -> None:
    stores: dict[int, FakeStore] = {}
    config = FakePrices({2031: {500: _priced(500, "4000"), 501: _priced(501, "1500")}}, types={2031: {501: "scit"}})
    budget = FakeBudget(
        {
            2031: {
                "session_500": {"participant_goal": 90, "session_fee": 3500, "note": "x"},
                "type_scit": {"participant_goal": 40, "session_fee": 1500},
            }
        }
    )
    _wire_prices(monkeypatch, stores, config, budget)
    report = await carry.drop_session_fee(object(), [2031], write=True)
    assert budget.rows[2031]["session_500"] == {"participant_goal": 90, "note": "x"}
    assert budget.rows[2031]["type_scit"] == {"participant_goal": 40}
    assert len(report.dropped) == 2
    again = await carry.drop_session_fee(object(), [2031], write=True)
    assert again.dropped == ()
    assert len(budget.writes) == 2


@pytest.mark.asyncio
async def test_drop_fee_refuses_an_uncarried_year(monkeypatch: pytest.MonkeyPatch) -> None:
    stores: dict[int, FakeStore] = {}
    config = FakePrices(
        {2031: {500: _blank(500), 501: _priced(501, "1500"), 502: _blank(502)}, 2032: {600: _priced(600, "900")}},
        types={2031: {501: "scit", 502: "scit"}},
    )
    budget = FakeBudget(
        {
            2031: {"session_500": {"participant_goal": 9, "session_fee": 3500}, "type_scit": {"session_fee": 1500}},
            2032: {"session_600": {"participant_goal": 9, "session_fee": 900}},
        }
    )
    _wire_prices(monkeypatch, stores, config, budget)
    report = await carry.drop_session_fee(object(), [2031, 2032], write=True)
    assert [e.year for e in report.refused] == [2031]  # sessions 500 and 502 are still unpriced
    assert budget.rows[2031]["session_500"]["session_fee"] == 3500  # nothing written for the refused year
    assert budget.rows[2031]["type_scit"]["session_fee"] == 1500
    assert "session_fee" not in budget.rows[2032]["session_600"]  # the carried year went ahead
    assert "500" in carry.format_report(report)


@pytest.mark.asyncio
async def test_drop_fee_skips_a_blank_teen_fee_with_no_session_this_year(monkeypatch: pytest.MonkeyPatch) -> None:
    """A type_<x> row whose fee is blank or 0 has nothing to carry: no session of that type is no reason to refuse."""
    config = FakePrices({2031: {500: _priced(500, "4000")}}, types={2031: {500: "main"}})
    budget = FakeBudget(
        {
            2031: {
                "session_500": {"participant_goal": 90, "session_fee": 4000},
                "type_tli": {"participant_goal": 10, "session_fee": 0},
            }
        }
    )
    _wire_prices(monkeypatch, {}, config, budget)
    report = await carry.drop_session_fee(object(), [2031], write=True)
    assert report.refused == ()
    assert "session_fee" not in budget.rows[2031]["session_500"]
    assert budget.rows[2031]["type_tli"] == {"participant_goal": 10}


@pytest.mark.asyncio
async def test_drop_fee_a_session_fee_with_no_session_that_year_does_not_block(monkeypatch: pytest.MonkeyPatch) -> None:
    """Ruling B7b: a session_<id> fee whose session has no camp_sessions row that year never refuses the drop; it is
    dropped and listed as "dropped, no session"."""
    config = FakePrices({2031: {500: _priced(500, "4000")}})
    budget = FakeBudget(
        {
            2031: {
                "session_500": {"participant_goal": 90, "session_fee": 4000},
                "session_777": {"participant_goal": 5, "session_fee": 2500},
            }
        }
    )
    _wire_prices(monkeypatch, {}, config, budget)
    report = await carry.drop_session_fee(object(), [2031], write=True)
    assert report.refused == ()
    assert budget.rows[2031]["session_777"] == {"participant_goal": 5}
    assert sorted(e.label for e in report.dropped) == ["session_500", "session_777"]
    lines = carry.format_report(report).splitlines()
    assert any("session_777" in line and "dropped, no session" in line for line in lines)
    assert not any("session_500" in line and "no session" in line for line in lines)


@pytest.mark.asyncio
async def test_a_budget_only_fee_with_no_session_is_called_a_budget_fee(monkeypatch: pytest.MonkeyPatch) -> None:
    stores: dict[int, FakeStore] = {}
    await _cost_season(stores, 2031, {})
    config = FakePrices({2031: {500: _blank(500)}})
    budget = FakeBudget({2031: {"session_777": {"participant_goal": 5, "session_fee": 2500}}})
    _wire_prices(monkeypatch, stores, config, budget)
    report = await carry.carry_prices(object(), [2031], write=True)
    (entry,) = report.no_session
    assert entry.subject == "budget fee"
    assert "for the budget fee 2500" in carry.format_report(report)


@pytest.mark.asyncio
async def test_a_copied_fee_that_conflicts_names_the_budget_fee_not_the_rules(monkeypatch: pytest.MonkeyPatch) -> None:
    stores: dict[int, FakeStore] = {}
    await _cost_season(stores, 2031, {})
    config = FakePrices({2031: {500: _priced(500, "4200")}})
    budget = FakeBudget({2031: {"session_500": {"participant_goal": 90, "session_fee": 3500}}})
    _wire_prices(monkeypatch, stores, config, budget)
    report = await carry.carry_prices(object(), [2031], write=True)
    printed = carry.format_report(report)
    assert "the budget fee had 3500" in printed
    assert "the approved rules had" not in printed


@pytest.mark.asyncio
async def test_a_rules_price_that_conflicts_still_names_the_approved_rules(monkeypatch: pytest.MonkeyPatch) -> None:
    stores: dict[int, FakeStore] = {}
    await _cost_season(stores, 2031, {"500": "4000"})
    config = FakePrices({2031: {500: _priced(500, "4200")}})
    _wire_prices(monkeypatch, stores, config, FakeBudget({}))
    report = await carry.carry_prices(object(), [2031], write=True)
    assert "the approved rules had 4000" in carry.format_report(report)


def test_main_drop_session_fee_is_a_mode_of_its_own(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    seen: list[tuple[str, bool]] = []

    async def run_drop(years: object, *, write: bool) -> carry.CarryReport:
        seen.append(("drop", write))
        return carry.CarryReport((), wrote=write)

    monkeypatch.setattr(carry, "_run_drop", run_drop)
    monkeypatch.setenv("POCKETBASE_URL", "http://pocketbase.invalid:8090")
    assert carry.main(["--year", "2031", "--drop-session-fee"]) == 0
    assert seen == [("drop", False)]
    monkeypatch.delenv("POCKETBASE_URL")
    assert carry.main(["--year", "2031", "--drop-session-fee", "--write"]) == 2


# --- An AG session's fee is its parent's (owner, 2026-12-18), and an Adult Reg's its weekend's (2026-12-23): the carry
# never writes one, nor asks for one. `fetch_inheriting_cm_ids` names both. ---


@pytest.mark.asyncio
async def test_carry_never_writes_or_reports_an_ag_sessions_fee(monkeypatch: pytest.MonkeyPatch) -> None:
    stores: dict[int, FakeStore] = {}
    await _cost_season(stores, 2031, {"500": "4000", "501": "4000"})  # the rules priced the AG session too
    config = FakePrices(
        {2031: {500: _blank(500), 501: _blank(501), 502: _priced(502, "3000")}},
        types={2031: {500: "main", 501: "ag", 502: "ag"}},
        inheriting={2031: frozenset({501, 502})},
    )
    budget = FakeBudget(
        {2031: {"session_501": {"participant_goal": 9, "session_fee": 4000}, "session_502": {"session_fee": 2000}}}
    )
    _wire_prices(monkeypatch, stores, config, budget)
    report = await carry.carry_prices(object(), [2031], write=True)
    assert config.price_writes == [(2031, [_priced(500, "4000")])]
    assert {e.cm_id for e in report.entries} == {500}  # no AG entry: written, conflict or otherwise
    assert "501" not in carry.format_report(report)
    assert "502" not in carry.format_report(report)


@pytest.mark.asyncio
async def test_drop_fee_never_waits_on_an_ag_sessions_price(monkeypatch: pytest.MonkeyPatch) -> None:
    stores: dict[int, FakeStore] = {}
    config = FakePrices(
        {2031: {500: _priced(500, "4000"), 501: _blank(501)}},
        types={2031: {500: "main", 501: "ag"}},
        inheriting={2031: frozenset({501})},
    )
    budget = FakeBudget(
        {
            2031: {
                "session_500": {"participant_goal": 90, "session_fee": 4000},
                "session_501": {"participant_goal": 9, "session_fee": 4000},
            }
        }
    )
    _wire_prices(monkeypatch, stores, config, budget)
    report = await carry.drop_session_fee(object(), [2031], write=True)
    assert report.refused == ()
    assert budget.rows[2031]["session_501"] == {"participant_goal": 9}
    assert len(report.dropped) == 2
