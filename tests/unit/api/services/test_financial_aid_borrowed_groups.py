"""ZIP codes and Money > Funders in a season with no approved aid rules (owner ruling 2026-12-23, extending #53): both
follow the nearest approved season's program groups, with the Development report's own note. Fictional only."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import replace
from datetime import UTC, datetime
from typing import Any

import pytest

from api.schemas.financial_aid_reports import NotBuiltOut
from api.services.financial_aid_development_service import FinancialAidDevelopmentService, group_of, pool_families
from api.services.financial_aid_grants_register import RegisterRow
from api.services.financial_aid_intake_types import SessionRow
from bunking.financial_aid.reports.zips import HouseholdAddress
from tests.unit.api.services.decisions_fakes import FakeDecisionsStore, FakeRules, approved, grant_row
from tests.unit.api.services.development_fakes import FakeDevelopmentStore, FixtureSource, went
from tests.unit.api.services.financial_aid_fakes import SESSIONS, YEAR, intake_rules
from tests.unit.api.services.reports_fakes import FakeReportsStore, report_season

pytestmark = pytest.mark.asyncio

EMMA, LIAM, PARENT = 1000011, 1000021, 1000031
POOLS = ["camp_pool", "weekend_pool", "bmitzvah_pool"]
REGIONAL = FixtureSource(
    "src000000000001", "regional grant", "Regional Camp Fund", "outside", False, ("quest", "summer")
)
FOLLOWS_2026 = NotBuiltOut(figure="groups_from", reason="Groups follow 2026's rules until 2027's are approved")
PAST_FOLLOWS_2026 = NotBuiltOut(
    figure="groups_from", reason="Groups follow 2026's rules (2025 has no rules of its own)"
)


class _RulesFor(FakeRules):
    """Rules approved only for the seasons in `years` (FakeRules answers every season alike)."""

    def __init__(self, years: set[int]) -> None:
        super().__init__(approved(intake_rules()))
        self.years = years

    async def latest_approved(self, year: int, sections: Any) -> Any:
        return self.version if year in self.years else None

    async def first_approved(self, year: int, sections: Any) -> Any:
        return self.first if year in self.years else None


def _renamed(session: SessionRow) -> SessionRow:
    """The same session a season earlier, as CampMinder ids it: a new id, so only its name links it."""
    return replace(
        session,
        cm_id=session.cm_id + 2000000,
        parent_cm_id=session.parent_cm_id + 2000000 if session.parent_cm_id else session.parent_cm_id,
    )


def _service(
    *years: int, store: FakeDecisionsStore | None = None, development: FakeDevelopmentStore | None = None
) -> FinancialAidDevelopmentService:
    async def rows(year: int) -> Sequence[RegisterRow]:
        return [grant_row("reqemma00000001", "500")] if year == YEAR else []

    return FinancialAidDevelopmentService(
        store or report_season(),
        _RulesFor(set(years)),
        rows,
        development or FakeDevelopmentStore(source_rows=[REGIONAL]),
        FakeReportsStore(),
        clock=lambda: datetime(2027, 4, 1, 17, 0, tzinfo=UTC),
    )


def _past_season() -> tuple[FakeDecisionsStore, FakeDevelopmentStore]:
    """2025: no rules, its own session ids; two summer campers of one household and a Family Camp parent went."""
    store = report_season()

    async def sessions(year: int) -> list[SessionRow]:
        return [_renamed(s) for s in SESSIONS] if year == 2025 else list(SESSIONS)

    store.fetch_sessions = sessions  # type: ignore[method-assign]
    development = FakeDevelopmentStore(
        source_rows=[REGIONAL],
        registrations=[
            went(EMMA, 1000001, 3000101, year=2025),
            went(LIAM, 1000001, 3000101, year=2025),
            went(PARENT, 1000003, 3000201, session_type="family", year=2025),
        ],
        homes={1000001: HouseholdAddress("94000", "US"), 1000003: HouseholdAddress("94111", "US")},
    )
    return store, development


# --- ZIP codes (bug 233) ------------------------------------------------------------------------------------------


async def test_zip_codes_for_a_past_season_with_no_rules_count_its_campers_in_the_nearest_seasons_groups() -> None:
    """Every camper read "All · 0 ZIPs", a false zero, while Development for the same season showed its groups."""
    store, development = _past_season()
    service = _service(2026, store=store, development=development)
    summer = await service.zip_codes(2025)
    assert [g.key for g in summer.groups] == [*POOLS, "all"]
    assert (summer.group, summer.every_camper.total.campers, summer.every_camper.total.families) == ("camp_pool", 2, 1)
    assert PAST_FOLLOWS_2026 in summer.not_built
    every = await service.zip_codes(2025, "all")  # refused before: "all" was no group of a season with none
    assert (every.every_camper.total.campers, every.every_camper.zips) == (3, 2)


async def test_zip_codes_say_the_groups_note_beside_the_missing_aid_table() -> None:
    store, development = _past_season()
    out = await _service(2026, store=store, development=development).zip_codes(2025)
    assert out.with_aid is None
    assert [n.figure for n in out.not_built] == ["with_aid", "groups_from"]


async def test_zip_codes_for_a_new_season_waiting_on_its_rules_show_its_aid_in_the_borrowed_groups() -> None:
    development = FakeDevelopmentStore(
        registrations=[went(EMMA, 1000001)], homes={1000001: HouseholdAddress("94000", "US")}
    )
    out = await _service(2026, development=development).zip_codes(YEAR)
    assert out.every_camper.total.campers == 1
    assert out.with_aid is not None
    assert out.with_aid.total.dollars == 2000.0  # Emma's posted 1,500 and her 500 grant, as Development counts them
    assert out.not_built == [FOLLOWS_2026]


async def test_zip_codes_with_rules_of_their_own_or_none_anywhere_carry_no_note() -> None:
    assert (await _service(2026, YEAR).zip_codes(YEAR)).not_built == []
    nothing = await _service().zip_codes(YEAR)
    assert (nothing.groups, [n.figure for n in nothing.not_built]) == ([], ["with_aid"])


# --- Money > Funders (bug 176) ------------------------------------------------------------------------------------


async def test_funders_in_a_past_season_with_no_rules_read_their_group_from_the_nearest_season() -> None:
    """With no groups at all, every outside fund read "Needs a group" beside an empty picker, so nothing saved."""
    store, development = _past_season()
    service = _service(2026, store=store, development=development)
    found = await service.season_grouping(2025)
    assert [g.key for g in found.groups] == POOLS
    assert group_of(["quest", "summer"], found)[0] == "camp_pool"
    assert pool_families(2025, "camp_pool", found) >= {"quest", "summer"}  # a picked group saves
    out = await service.funding_sources(2025)
    assert [(s.name, s.group, s.needs_group) for s in out.sources] == [("Regional Camp Fund", "camp_pool", False)]
    assert out.not_built == [PAST_FOLLOWS_2026]


async def test_funders_with_rules_of_their_own_carry_no_note() -> None:
    out = await _service(2026, YEAR).funding_sources(YEAR)
    assert ([g.key for g in out.groups], out.not_built) == (POOLS, [])
