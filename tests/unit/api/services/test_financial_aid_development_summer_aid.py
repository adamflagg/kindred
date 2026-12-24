"""The summer aid Year over year puts beside prices (kindred#3668) is Reports › Development's own total for its summer
group, season by season: the camp's awards and every outside grant (CampMinder-posted aid always counts), and who got
some, for the shares. The clock is April 1 2027. Fictional only."""

from __future__ import annotations

from collections.abc import Sequence
from datetime import date
from decimal import Decimal
from typing import Any

import pytest

from api.services.financial_aid_grants_register import RegisterRow
from bunking.financial_aid.reports.history import ReportedFigure
from bunking.financial_aid.reports.prices import SummerAid
from tests.unit.api.services.decisions_fakes import FakeRules, grant_row
from tests.unit.api.services.development_fakes import FakeDevelopmentStore, went
from tests.unit.api.services.financial_aid_fakes import YEAR
from tests.unit.api.services.reports_fakes import FakeReportsStore
from tests.unit.api.services.test_financial_aid_development_past_seasons import (
    HOME,
    LIAM_HOME,
    PAST_LINES,
    SAMUEL,
    WEEKEND_HOME,
    _history,
    _line,
    _seasons,
)
from tests.unit.api.services.test_financial_aid_development_service import (
    EMMA,
    LIAM,
    OLIVIA,
    _asks_within_cost,
    _development,
    _on_sheet,
    _row,
    _service,
)

pytestmark = pytest.mark.asyncio

NOBODY: frozenset[int] = frozenset()


def _household(amount: str, household: int, session: int = 0) -> RegisterRow:
    """A live grant on a family that names no camper."""
    return _line(amount, person=0, household=household, session=session, family="summer")


def _past_store(*listed: Any) -> FakeDevelopmentStore:
    development = _seasons(2025)
    development.recipient_rows = list(listed)
    return development


async def _aid_2025(
    *listed: Any, lines: Sequence[RegisterRow] = PAST_LINES, history: FakeReportsStore | None = None, **change: Any
) -> SummerAid | None:
    service = _service(_past_store(*listed), history or _history(2025), past_register=lines, **change)
    return (await service.summer_aid(YEAR, [2025]))[2025]


# --- a season the dashboard priced ------------------------------------------------------------------------------------


async def test_a_priced_season_is_developments_summer_total_and_the_campers_who_got_some() -> None:
    """Emma's 1,500 is posted and she has a 500 grant; Liam's 1,100 is decided, not posted: not money given out."""
    service = _service(_development(), register=[grant_row("reqemma00000001", "500")], store=_asks_within_cost())
    found = await service.summer_aid(YEAR, [YEAR])
    assert found == {YEAR: SummerAid(Decimal(2000), frozenset({EMMA}), NOBODY)}
    report = await service.development(YEAR)
    assert _row(report, "total_awards", "camp_pool").values == [2000.0]  # the two tabs agree


async def test_a_grant_that_names_no_camper_counts_and_names_its_family() -> None:
    service = _service(_development(), register=[_household("300", LIAM_HOME)])
    found = await service.summer_aid(YEAR, [YEAR])
    assert found[YEAR] == SummerAid(Decimal(1800), frozenset({EMMA}), frozenset({LIAM_HOME}))


async def test_another_programs_grant_is_not_summer_aid() -> None:
    development = _development()
    development.registrations.append(went(SAMUEL, WEEKEND_HOME, 1000201, session_type="family"))
    weekend = _line("250", person=0, household=WEEKEND_HOME, session=1000201, family="family_camp")
    found = await _service(development, register=[weekend]).summer_aid(YEAR, [YEAR])
    assert found[YEAR] == SummerAid(Decimal(1500), frozenset({EMMA}), NOBODY)


async def test_a_season_with_no_approved_rules_follows_the_groups_the_development_report_follows() -> None:
    class _LastSeasonsRules(FakeRules):
        async def latest_approved(self, year: int, sections: Any = None) -> Any:
            return await super().latest_approved(year, sections) if year == YEAR - 1 else None

    from tests.unit.api.services.decisions_fakes import approved
    from tests.unit.api.services.financial_aid_fakes import intake_rules

    service = _service(
        _development(),
        register=[grant_row("reqemma00000001", "500")],
        fake_rules=_LastSeasonsRules(approved(intake_rules())),
    )
    report = await service.development(YEAR)
    expected = _row(report, "total_awards", "camp_pool").values[-1]
    found = (await service.summer_aid(YEAR, [YEAR]))[YEAR]
    assert found is not None
    assert float(found.total) == expected
    assert expected >= 500.0


# --- a past season -------------------------------------------------------------------------------------------------------


async def test_a_past_season_is_the_camps_stored_summer_total_plus_that_seasons_grants() -> None:
    """2025: 6,000 stored for the summer group, and Emma's 700 and 400 grants. The weekend's 3,000 and 250, and the
    150 nobody can place, are not summer aid."""
    found = await _aid_2025(_on_sheet(EMMA, HOME))
    assert found == SummerAid(Decimal(7100), frozenset({EMMA}), NOBODY)


async def test_a_past_season_agrees_with_the_development_report() -> None:
    service = _service(_past_store(_on_sheet(EMMA, HOME)), _history(2025), past_register=PAST_LINES)
    found = (await service.summer_aid(YEAR, [2025]))[2025]
    report = await service.development(YEAR)
    assert found is not None
    assert float(found.total) == _row(report, "total_awards", "camp_pool").values[0]


async def test_a_past_seasons_recipients_are_the_ones_its_age_lines_count() -> None:
    """Liam is on the sheet for an outside grant only, and still got aid."""
    found = await _aid_2025(_on_sheet(EMMA, HOME), _on_sheet(LIAM, LIAM_HOME, source="outside"))
    assert found is not None
    assert found.campers == frozenset({EMMA, LIAM})


async def test_a_past_grant_names_its_camper_though_the_sheet_lists_only_a_sibling() -> None:
    """Olivia's grant is in the total, so she is one of the campers who got some, as in a season priced here. The age
    lines still count the sheet's own (CS-AGES25)."""
    development = _past_store(_on_sheet(EMMA, HOME))
    development.registrations.append(went(OLIVIA, HOME, year=2025, start=date(2025, 6, 20)))
    lines = (_line("300", person=OLIVIA),)
    service = _service(development, _history(2025), past_register=lines)
    found = (await service.summer_aid(YEAR, [2025]))[2025]
    assert found == SummerAid(Decimal(6300), frozenset({EMMA, OLIVIA}), NOBODY)
    report = await service.development(YEAR)
    ages = [_row(report, key, "camp_pool").values[0] for key in ("teens", "youth", "adults", "age_unknown")]
    assert sum(age or 0 for age in ages) == 1


async def test_a_past_grant_that_names_no_camper_names_its_family() -> None:
    found = await _aid_2025(_on_sheet(EMMA, HOME), lines=(_household("300", LIAM_HOME, session=1000101),))
    assert found == SummerAid(Decimal(6300), frozenset({EMMA}), frozenset({LIAM_HOME}))


async def test_until_a_seasons_sheet_is_loaded_its_recipients_are_not_known() -> None:
    found = await _aid_2025()
    assert found == SummerAid(Decimal(7100), None, NOBODY)


async def test_a_past_season_with_no_stored_camp_total_is_not_known_never_its_grants_alone() -> None:
    assert await _aid_2025(_on_sheet(EMMA, HOME), history=FakeReportsStore()) is None


async def test_with_no_approved_rules_anywhere_a_past_season_is_not_known() -> None:
    assert (await _aid_2025(_on_sheet(EMMA, HOME), fake_rules=FakeRules(None))) is None


async def test_a_camp_total_stored_twice_reads_the_later_one() -> None:
    history = _history(2025)
    history.seed(
        ReportedFigure(
            2025, "development", "total_awards", "camp_pool", 0, 0, "season_end", date(2026, 3, 1), Decimal(6500)
        )
    )
    found = await _aid_2025(_on_sheet(EMMA, HOME), history=history)
    assert found is not None
    assert found.total == Decimal(7600)


async def test_finances_own_typed_figures_are_never_read_as_developments() -> None:
    history = FakeReportsStore()
    history.seed(
        ReportedFigure(2025, "finance", "total_awards", "camp_pool", 0, 0, "season_end", date(2025, 12, 31), Decimal(1))
    )
    assert (await _aid_2025(_on_sheet(EMMA, HOME), history=history)) is None


async def test_2026_before_its_decisions_load_is_not_known() -> None:
    """The season had requests and nothing posted (D67): its money isn't in the dashboard yet, which is not $0."""
    store = _asks_within_cost()
    store.events.clear()
    found = await _service(_seasons(2026), store=store).summer_aid(YEAR, [2026])
    assert found[2026] is None


async def test_every_season_asked_for_answers() -> None:
    found = await _service(_seasons(2024, 2025), _history(2025), past_register=PAST_LINES).summer_aid(
        YEAR, [2024, 2025, YEAR]
    )
    assert sorted(found) == [2024, 2025, YEAR]
    assert found[2024] is None
