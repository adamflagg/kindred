"""Reports › Development's past columns (2025 and earlier), rebuilt from their own sources (owner ruling 2026-10-29,
HX-2 C, and the 2026-12-22 build): the camp's awards are the stored total from that season's Campership sheet, and the
outside grants are that season's live CampMinder lines, decided and placed exactly as a priced season's column does.
A typed 2026 column and the priced columns do not move. The clock is April 1 2027. Fictional only."""

from __future__ import annotations

from collections.abc import Collection, Sequence
from dataclasses import replace
from datetime import date
from decimal import Decimal
from typing import Any

import pytest

from api.constants.collections import AID_FUND_TERMS, AID_REPORTED_RECIPIENTS
from api.dependencies import aid_past_seasons_cache
from api.services import aid_sync_inputs as layer1
from api.services.aid_season_cache import on_aid_commit
from api.services.financial_aid_development_repository import AttendanceRecord
from api.services.financial_aid_development_service import FinancialAidDevelopmentService
from api.services.financial_aid_grants_register import RegisterRow
from api.services.financial_aid_intake_types import SessionRow
from api.services.financial_aid_rules_service import RulesVersion
from bunking.financial_aid.change_log import AidWrite
from bunking.financial_aid.reports.history import ReportedFigure
from bunking.financial_aid.rules.schema import SectionName
from tests.unit.api.services.decisions_fakes import FakeDecisionsStore, FakeRules, approved, grant_row
from tests.unit.api.services.development_fakes import FakeDevelopmentStore, FixtureSource, went
from tests.unit.api.services.financial_aid_fakes import YEAR, intake_rules
from tests.unit.api.services.reports_fakes import FakeReportsStore, report_season
from tests.unit.api.services.test_financial_aid_development_service import (
    EMMA,
    LIAM,
    NOW,
    REGIONAL,
    VALLEY,
    _asks_within_cost,
    _development,
    _no_group_line,
    _row,
    _service,
)

pytestmark = pytest.mark.asyncio

HOME, LIAM_HOME, WEEKEND_HOME = 1000001, 1000002, 1000003
SAMUEL = 1000022
WELCOME = FixtureSource("src000000000021", "welcome grant", "Welcome Fund", "outside", True, ("summer",))
WEEKENDS = FixtureSource("src000000000022", "weekend grant", "Weekend Fund", "outside", True, ("family_camp",))

# A season's stored figures: (metric, pool, value). The groups' camp totals and the season's.
STORED: tuple[tuple[str, str, int], ...] = (
    ("total_awards", "", 9000),
    ("total_awards", "camp_pool", 6000),
    ("total_awards", "weekend_pool", 3000),
    ("awards", "", 6),
    ("awards", "camp_pool", 4),
    ("awards", "weekend_pool", 2),
    ("total_requests", "camp_pool", 11000),
    ("families", "camp_pool", 3),
)


def _history(*seasons: int, stored: Sequence[tuple[str, str, int]] = STORED) -> FakeReportsStore:
    history = FakeReportsStore()
    for season in seasons:
        for metric, pool, value in stored:
            history.seed(
                ReportedFigure(
                    season, "development", metric, pool, 0, 0, "season_end", date(season, 12, 31), Decimal(value)
                )
            )
    return history


def _line(
    amount: str,
    source: str = "regional grant",
    *,
    person: int = EMMA,
    household: int = HOME,
    session: int = 1000101,
    family: str = "summer",
    **change: Any,
) -> RegisterRow:
    return replace(
        grant_row("", amount, on_request=False),
        source_key=source,
        person_cm_id=person,
        household_cm_id=household,
        session_cm_id=session,
        program_family=family,
        **change,
    )


# Emma's two summer grants (one incentive), a weekend incentive on a family, and one line nobody can place.
PAST_LINES: tuple[RegisterRow, ...] = (
    _line("700"),
    _line("400", "welcome grant"),
    _line("250", "weekend grant", person=0, household=WEEKEND_HOME, session=1000201, family="family_camp"),
    _no_group_line("150"),
)


def _seasons(*seasons: int) -> FakeDevelopmentStore:
    """This season's Emma and Liam, and in each past season Emma and Liam at summer and Samuel's family at a weekend."""
    store = _development(source_rows=[REGIONAL, VALLEY, WELCOME, WEEKENDS])
    for season in seasons:
        store.registrations += [
            went(EMMA, HOME, year=season, start=date(season, 6, 20)),
            went(LIAM, LIAM_HOME, year=season, start=date(season, 6, 20)),
            went(SAMUEL, WEEKEND_HOME, 1000201, session_type="family", year=season, start=date(season, 5, 28)),
        ]
    return store


# --- 2026 and later never move ---------------------------------------------------------------------------------------

# Every non-blank, non-zero cell of a typed 2026 column and of 2027's priced one, pinned from the report as it stood
# BEFORE past columns were rebuilt, with 2025 and 2026 both typed and both holding outside lines.
PINNED: dict[tuple[str, str | None], list[float | None]] = {
    ("budget", None): [None, 500000.0],
    ("total_requests", "camp_pool"): [11000.0, 4000.0],
    ("total_requests", None): [None, 4000.0],
    ("total_awards", "camp_pool"): [6000.0, 2090.0],
    ("total_awards", "weekend_pool"): [3000.0, 0.0],
    ("total_awards", None): [9000.0, 2390.0],
    ("camp_awards", "camp_pool"): [None, 1500.0],
    ("camp_awards", None): [None, 1500.0],
    ("outside_awards", "camp_pool"): [None, 590.0],
    ("outside_awards", None): [None, 890.0],
    ("incentive_awards", "camp_pool"): [None, 90.0],
    ("incentive_awards", None): [None, 90.0],
    ("not_in_group_amount", None): [None, 300.0],
    ("not_in_group_awards", None): [None, 1.0],
    ("awards", "camp_pool"): [4.0, 2.0],
    ("awards", "weekend_pool"): [2.0, 0.0],
    ("awards", None): [6.0, 3.0],
    ("average_award", "camp_pool"): [1500.0, 1045.0],
    ("average_award", "weekend_pool"): [1500.0, None],
    ("average_award", None): [1500.0, 796.67],
    ("need_met", "camp_pool"): [None, 52.3],
    ("recipients", "camp_pool"): [None, 2.0],
    ("recipients", None): [None, 2.0],
    ("families", "camp_pool"): [3.0, 2.0],
    ("families", None): [None, 2.0],
    ("teens", "camp_pool"): [None, 1.0],
    ("youth", "camp_pool"): [None, 1.0],
    ("gender_recipients", "camp_pool"): [None, 1.0],
    ("gender_enrolled", "camp_pool"): [None, 1.0],
    ("first_time", "camp_pool"): [None, 2.0],
}


async def test_the_2026_and_later_columns_do_not_move() -> None:
    register = [grant_row("reqemma00000001", "500"), _line("90", "welcome grant", person=LIAM, household=LIAM_HOME)]
    out = await _service(
        _seasons(2025, 2026),
        _history(2025, 2026),
        register=[*register, _no_group_line("300")],
        past_register=PAST_LINES,
        store=_asks_within_cost(),
    ).development(YEAR)
    assert [(c.season, c.basis, c.label) for c in out.columns[1:]] == [
        (2026, "r", "2026 (as reported)"),
        (2027, "P", "2027"),
    ]
    found = {(r.key, r.group): r.values[1:] for r in out.rows if any(r.values[1:])}
    assert found == PINNED


# --- past columns: the camp's stored total plus the season's own outside lines -----------------------------------------


MONEY = ("total_awards", "camp_awards", "outside_awards", "incentive_awards")


def _first(out: Any, key: str, group: str | None) -> float | None:
    value: float | None = _row(out, key, group).values[0]
    return value


async def _past(
    lines: Sequence[RegisterRow] = PAST_LINES,
    stored: Sequence[tuple[str, str, int]] = STORED,
    development: FakeDevelopmentStore | None = None,
    **change: Any,
) -> Any:
    """The 2027 report whose first column is 2025."""
    return await _service(
        development or _seasons(2025), _history(2025, stored=stored), past_register=lines, **change
    ).development(YEAR)


async def test_a_past_column_is_the_camps_stored_total_plus_that_seasons_outside_lines() -> None:
    out = await _past()
    assert [_first(out, key, "camp_pool") for key in MONEY] == [7100.0, 6000.0, 1100.0, 400.0]
    assert [_first(out, key, "weekend_pool") for key in MONEY] == [3250.0, 3000.0, 250.0, 250.0]
    assert [_first(out, key, None) for key in MONEY] == [10500.0, 9000.0, 1500.0, 650.0]
    assert _first(out, "not_in_group_amount", None) == 150.0
    assert _first(out, "not_in_group_awards", None) == 0.0


async def test_a_past_columns_average_is_the_camps_awards_over_their_count() -> None:
    """Outside grants are in the total and not in the average: the stored count is the camp's own awards."""
    out = await _past()
    assert [_first(out, "average_award", g) for g in ("camp_pool", "weekend_pool", None)] == [1500.0, 1500.0, 1500.0]
    assert [_first(out, "awards", g) for g in ("camp_pool", "weekend_pool", None)] == [4.0, 2.0, 6.0]


async def test_a_past_season_with_no_outside_lines_reads_zero_not_blank() -> None:
    out = await _past(lines=())
    assert [_first(out, key, "camp_pool") for key in MONEY] == [6000.0, 6000.0, 0.0, 0.0]
    assert [_first(out, key, None) for key in MONEY] == [9000.0, 9000.0, 0.0, 0.0]
    assert _first(out, "not_in_group_amount", None) == 0.0


async def test_a_reversed_line_and_a_line_on_someone_who_attended_nothing_stay_out_as_in_a_priced_column() -> None:
    out = await _past(
        lines=(
            _line("700"),
            _line("5000", is_reversed=True, reversal_date="2025-03-01"),
            _line("6000", person=1000099, household=1000099),
        )
    )
    assert _first(out, "outside_awards", "camp_pool") == 700.0
    assert _first(out, "outside_awards", None) == 700.0


async def test_a_past_seasons_counts_stay_what_was_stored() -> None:
    """Families, recipients, first-time and returning are not rebuilt here: the ledger's lines never fill them."""
    out = await _past()
    assert _first(out, "families", "camp_pool") == 3.0
    assert _first(out, "total_requests", "camp_pool") == 11000.0
    for key in ("recipients", "first_time", "returning", "household_level_amount"):
        assert _first(out, key, "camp_pool") is None, key


async def test_a_group_with_no_stored_total_shows_its_outside_money_and_no_total() -> None:
    development = _seasons(2025)
    development.registrations.append(went(EMMA, HOME, 1000301, session_type="bmitzvah", year=2025))
    out = await _past(
        lines=(_line("80", session=1000301, family="bmitzvah"),), development=development, stored=STORED[1:]
    )
    assert [_first(out, key, "bmitzvah_pool") for key in MONEY] == [None, None, 80.0, 0.0]
    assert [_first(out, key, None) for key in MONEY] == [None, None, 80.0, 0.0]  # no season total stored


# --- the camp's awards in no program (a Family School award) read as money in no group ---------------------------------


def _with(**season: int) -> tuple[tuple[str, str, int], ...]:
    """STORED with the season's own total_awards or awards replaced (the groups' stay)."""
    return tuple((m, p, season.get(m, v) if not p else v) for m, p, v in STORED)


async def test_the_camps_awards_in_no_program_are_money_in_no_group_and_the_lines_add_up_to_the_total() -> None:
    out = await _past(stored=_with(total_awards=9500, awards=7))
    assert _first(out, "not_in_group_amount", None) == 650.0  # the 150 nobody can place, and the camp's 500
    assert _first(out, "not_in_group_awards", None) == 1.0
    programs = [_first(out, "total_awards", g) or 0.0 for g in ("camp_pool", "weekend_pool", "bmitzvah_pool")]
    assert sum(programs) + 650.0 == _first(out, "total_awards", None) == 11000.0


async def test_program_totals_above_the_seasons_never_make_a_negative_line() -> None:
    out = await _past(stored=_with(total_awards=8000, awards=5))
    assert _first(out, "not_in_group_amount", None) == 150.0
    assert _first(out, "not_in_group_awards", None) is None


@pytest.mark.parametrize("stored", [STORED[1:3] + STORED[4:], (STORED[0], STORED[3])], ids=["no season", "no groups"])
async def test_with_only_one_of_the_two_stored_the_line_holds_the_outside_money_alone(
    stored: tuple[tuple[str, str, int], ...],
) -> None:
    out = await _past(stored=stored)
    assert _first(out, "not_in_group_amount", None) == 150.0
    assert _first(out, "not_in_group_awards", None) is None


async def test_a_stored_total_of_a_group_this_report_does_not_have_is_money_in_no_group() -> None:
    """The report's groups are the newest rules': a program they no longer name still has to add up."""
    out = await _past(stored=(*_with(total_awards=9200), ("total_awards", "retired_pool", 200)))
    assert _first(out, "not_in_group_amount", None) == 350.0


async def test_when_every_stored_group_is_one_the_report_dropped_the_whole_season_is_money_in_no_group() -> None:
    """Pool figures are stored, so the split is known: none of it is in a group shown here."""
    retired = (STORED[0], ("total_awards", "retired_pool", 9000), STORED[3], ("awards", "retired_pool", 6))
    out = await _past(stored=retired)
    assert _first(out, "not_in_group_amount", None) == 9150.0
    assert _first(out, "not_in_group_awards", None) == 6.0


# --- how a past session finds its group, and which seasons there are ---------------------------------------------------


class _RenamedSessions(FakeDecisionsStore):
    """2025 ran its summer session under another id than the rules name (CampMinder's ids change every year)."""

    async def fetch_sessions(self, year: int) -> list[SessionRow]:
        rows = await super().fetch_sessions(year)
        return [SessionRow(1009101, "Session 2", "main", "2025-06-20")] if year == 2025 else rows


async def test_a_past_session_is_placed_through_its_counterpart_in_the_rules_season() -> None:
    development = _seasons()
    development.registrations.append(went(EMMA, HOME, 1009101, year=2025, start=date(2025, 6, 20)))
    store = _RenamedSessions()
    vars(store).update(vars(report_season()))
    out = await _past(lines=(_line("700", session=1009101),), development=development, store=store)
    assert _first(out, "outside_awards", "camp_pool") == 700.0


async def test_with_no_approved_rules_anywhere_the_outside_money_is_blank_never_a_false_zero() -> None:
    out = await _past(fake_rules=FakeRules(None))
    assert [_first(out, key, None) for key in MONEY] == [None, 9000.0, None, None]
    assert _first(out, "not_in_group_amount", None) is None


async def test_the_columns_reach_back_to_2019_and_a_season_with_no_figures_has_none() -> None:
    history = _history(2018, 2019, 2021, 2022)
    out = await _service(_seasons(2019, 2021), history, past_register=PAST_LINES).development(2023)
    assert [(c.season, c.basis) for c in out.columns] == [(2019, "r"), (2021, "r"), (2022, "r")]
    assert _row(out, "outside_awards", "camp_pool").values == [1100.0, 1100.0, 0.0]


async def test_a_past_column_says_it_is_rebuilt_and_a_typed_2026_one_is_as_reported() -> None:
    out = await _service(_seasons(2025), _history(2025, 2026), past_register=PAST_LINES).development(YEAR)
    assert [(c.season, c.basis, c.rebuilt, c.label) for c in out.columns] == [
        (2025, "r", True, "2025"),
        (2026, "r", False, "2026 (as reported)"),
        (2027, "P", False, "2027"),
    ]
    assert "rebuild" not in {n.figure for n in out.not_built}


# --- what a past season's build costs: once, kept small, and never a live season's place in layer 1 --------------------


class _Report:
    """The report service with the real past-seasons cache, counting each season's register build."""

    def __init__(self, development: FakeDevelopmentStore, lines: Sequence[RegisterRow] = PAST_LINES) -> None:
        self.development, self.lines = development, list(lines)
        self.rules = FakeRules(approved(intake_rules()))
        self.built: list[int] = []
        self.kept_out: list[bool] = []  # whether each past build held layer 1's cache closed

    async def _rows(self, year: int) -> Sequence[RegisterRow]:
        if year >= 2026:
            return []
        self.built.append(year)
        self.kept_out.append(layer1.inputs_are_unstored())
        return self.lines

    def service(self) -> FinancialAidDevelopmentService:
        return FinancialAidDevelopmentService(
            report_season(),
            self.rules,
            self._rows,
            self.development,
            _history(2024, 2025),
            clock=lambda: NOW,
            past_cache=aid_past_seasons_cache,
        )

    async def open(self, year: int = YEAR) -> Any:
        return await self.service().development(year)


async def test_a_second_open_rebuilds_no_past_season() -> None:
    report = _Report(_seasons(2024, 2025))
    first, second = await report.open(), await report.open()
    assert report.built == [2024, 2025]
    assert second == first
    assert _row(second, "outside_awards", None).values[:2] == [1500.0, 1500.0]


@pytest.mark.parametrize("own_rules", [True, False], ids=["its own rules", "an earlier season's"])
async def test_the_warm_builds_what_the_report_then_opens(own_rules: bool) -> None:
    """Today opens this read too, so the warm that follows each clear builds the past seasons in the background, under
    the very groups the report asks for."""

    class _EarlierRules(FakeRules):
        async def latest_approved(self, year: int, sections: Collection[SectionName]) -> RulesVersion | None:
            return self.version if year == YEAR - 1 else None

    report = _Report(_seasons(2024, 2025))
    if not own_rules:
        report.rules = _EarlierRules(report.rules.version)
    await report.service().warm_past_seasons(YEAR)
    assert report.built == [2024, 2025]
    out = await report.open()
    assert report.built == [2024, 2025]
    assert _row(out, "outside_awards", None).values[:2] == [1500.0, 1500.0]


async def test_the_warm_builds_only_the_seasons_the_report_shows() -> None:
    report = _Report(_seasons(2024, 2025))
    await report.service().warm_past_seasons(2030)
    assert report.built == [2025]


async def test_a_past_build_never_takes_a_live_seasons_place_in_layer_one() -> None:
    report = _Report(_seasons(2024, 2025))
    await report.open()
    assert report.kept_out == [True, True]
    assert not layer1.inputs_are_unstored()


def _write(collection: str, year: int) -> AidWrite:
    return AidWrite(collection=collection, action="update", year=year, record_id="rec000000000001", before={}, data={})


@pytest.mark.parametrize(
    ("write", "rebuilt"),
    [
        (_write(AID_REPORTED_RECIPIENTS, 2025), [2025]),
        (_write("aid_attribution_overrides", YEAR), []),
        (_write("aid_grantors", YEAR), [2024, 2025]),
        (_write(AID_FUND_TERMS, 2025), [2025]),
        (_write(AID_FUND_TERMS, 2024), [2024, 2025]),
    ],
    ids=["that season", "another season", "every season's table", "a season's terms", "terms later seasons inherit"],
)
async def test_a_camperships_write_clears_the_past_seasons_it_can_move(write: AidWrite, rebuilt: list[int]) -> None:
    report = _Report(_seasons(2024, 2025))
    await report.open()
    report.built.clear()
    on_aid_commit([write], "staff@example.com")
    await report.open()
    assert report.built == rebuilt


async def test_new_approved_rules_regroup_the_past_seasons() -> None:
    """The kept figures are grouped by the report's rules, so other rules (or another report year's) never read them."""
    report = _Report(_seasons(2024, 2025))
    await report.open()
    rules = intake_rules()
    pools = {**rules.budget.pools}
    pools["camp_pool"] = pools["camp_pool"].model_copy(update={"label": "Summer and Quest"})
    changed = rules.model_copy(update={"budget": rules.budget.model_copy(update={"pools": pools})})
    report.rules = FakeRules(approved(changed))
    await report.open()
    assert report.built == [2024, 2025, 2024, 2025]


async def test_who_pays_changed_while_the_page_was_reading_is_never_kept() -> None:
    """The page's own who-pays index was read before the change; the kept past season reads it again. The regional
    grant is moved to a fund labelled incentive while the page reads 2027."""

    class _Edited(FakeDevelopmentStore):
        async def attendances(self, year: int) -> list[AttendanceRecord]:
            if year == YEAR and not self.payers:
                self.payers["regional grant"] = "welcome grant"
                on_aid_commit([_write("aid_sources", YEAR)], "staff@example.com")
            return await super().attendances(year)

    report = _Report(_Edited(**vars(_seasons(2024, 2025))))
    await report.open()
    out = await report.open()
    assert report.built == [2024, 2025]
    assert _row(out, "incentive_awards", "camp_pool").values[:2] == [1100.0, 1100.0]
