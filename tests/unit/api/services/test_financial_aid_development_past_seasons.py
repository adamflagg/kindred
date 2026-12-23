"""Reports › Development's past columns (2025 and earlier), rebuilt from their own sources (owner ruling 2026-10-29,
HX-2 C, and the 2026-12-22 build): the camp's awards are the stored total from that season's Campership sheet, and the
outside grants are that season's live CampMinder lines, decided and placed exactly as a priced season's column does.
A typed 2026 column and the priced columns do not move. The clock is April 1 2027. Fictional only."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import replace
from datetime import date
from decimal import Decimal
from typing import Any

import pytest

from api.services.financial_aid_grants_register import RegisterRow
from bunking.financial_aid.reports.history import ReportedFigure
from tests.unit.api.services.decisions_fakes import grant_row
from tests.unit.api.services.development_fakes import FakeDevelopmentStore, FixtureSource, went
from tests.unit.api.services.financial_aid_fakes import YEAR
from tests.unit.api.services.reports_fakes import FakeReportsStore
from tests.unit.api.services.test_financial_aid_development_service import (
    EMMA,
    LIAM,
    REGIONAL,
    VALLEY,
    _asks_within_cost,
    _development,
    _no_group_line,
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
