"""#3236: every Camperships service that prices, reports, plays what-ifs or reads history is built with the season's
facts written over its rules (SeasonFactsRules); the rules editor's own service stays raw. The services themselves
are tested over fakes; this pins only who is built with what."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from api.routers import financial_aid as fa
from api.routers import internal
from api.services.financial_aid_rules_service import FinancialAidRulesService
from api.services.season_facts_repository import SeasonFactsRepository
from api.services.season_facts_rules import SeasonFactsDevelopmentRules, SeasonFactsRules

YEAR = 2027
_ADMIN = SimpleNamespace(is_admin=True, permissions=frozenset(), email="staff@example.com")


def _built(target: Any, name: str, call: Any) -> Any:
    built = MagicMock()
    for method in ("read", "season", "ledger_ticks", "record_placements"):
        setattr(built.return_value, method, AsyncMock(return_value=None))
    with patch.object(target, name, built):
        call()
    return built.call_args


def test_the_rules_editors_service_reads_the_facts_for_the_approved_read_only() -> None:
    call = _built(fa, "FinancialAidRulesService", fa._rules)
    assert isinstance(call.kwargs["facts"], SeasonFactsRepository)


@pytest.mark.parametrize(
    ("service", "factory", "kind"),
    [
        ("FinancialAidDecisionsService", "_decisions", SeasonFactsRules),
        ("FinancialAidReportsService", "_reports", SeasonFactsRules),
        ("FinancialAidDevelopmentService", "_development", SeasonFactsDevelopmentRules),
        ("GrantsRegisterService", "_grants_register", SeasonFactsRules),
    ],
)
def test_the_pricing_services_price_with_the_season_facts(service: str, factory: str, kind: type) -> None:
    call = _built(fa, service, getattr(fa, factory))
    rules = call.args[2] if service == "GrantsRegisterService" else call.args[1]
    assert type(rules) is kind


def test_reports_read_the_deadline_from_the_season_facts() -> None:
    call = _built(fa, "FinancialAidReportsService", fa._reports)
    assert isinstance(call.kwargs["facts"], SeasonFactsRepository)


@pytest.mark.asyncio
async def test_scenarios_capture_with_the_season_facts_and_edit_raw_rules() -> None:
    call = _built(fa, "FinancialAidScenariosService", fa._scenarios)
    assert type(call.args[1]) is FinancialAidRulesService  # options start from and promote into stored documents
    assert isinstance(call.kwargs["facts"], SeasonFactsRepository)
    capture = AsyncMock(return_value=None)
    with patch.object(fa, "capture_season", capture):
        await call.args[2](YEAR)
    assert type(capture.call_args.args[2]) is SeasonFactsRules


def test_a_rules_approvals_effect_is_measured_with_the_season_facts() -> None:
    call = _built(fa, "SeasonApprovalEffects", fa._rules_approving)
    assert isinstance(call.args[2], SeasonFactsRepository)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("service", "route", "args"),
    [
        ("TodayService", "get_today", (YEAR,)),
        ("TodayWeekService", "get_today_week", (YEAR,)),
        ("HouseholdPageService", "get_household_page", (YEAR, 1000001)),
    ],
)
async def test_the_page_reads_price_with_the_season_facts(service: str, route: str, args: tuple[int, ...]) -> None:
    built = MagicMock()
    built.return_value.read = AsyncMock(return_value=None)
    with patch.object(fa, service, built):
        await getattr(fa, route)(*args, user=_ADMIN)
    assert type(built.call_args.kwargs["pricing"]) is SeasonFactsRules
    if "rules" in built.call_args.kwargs:  # the rules drafts finance edits: stored documents
        assert type(built.call_args.kwargs["rules"]) is FinancialAidRulesService


@pytest.mark.asyncio
async def test_the_overnight_jobs_price_with_the_season_facts() -> None:
    built = MagicMock()
    built.return_value.ledger_ticks = AsyncMock(return_value=None)
    built.return_value.record_placements = AsyncMock(return_value=SimpleNamespace())
    with (
        patch.object(internal, "FinancialAidDecisionsService", built),
        patch.object(internal, "asdict", lambda value: {}),
    ):
        await internal.run_financial_aid_ledger_ticks(internal.FinancialAidLedgerTicksRun(year=YEAR))
        assert type(built.call_args.args[1]) is SeasonFactsRules
        await internal.record_grant_placements(internal.GrantPlacementsRun(year=YEAR))
        assert type(built.call_args.args[1]) is SeasonFactsRules


@pytest.mark.asyncio
async def test_dating_the_raised_holds_prices_with_the_season_facts() -> None:
    """#3048 (B4's reader sweep): the intake's hold-dating prices the season, so a hold a missing price raises must be
    the one the staff reads show: the record's prices, never the document's."""
    built = MagicMock()
    built.return_value.record_raised_holds = AsyncMock(return_value=0)
    with patch.object(internal, "FinancialAidDecisionsService", built):
        await internal._date_raised_holds(YEAR)
    assert type(built.call_args.args[1]) is SeasonFactsRules


def test_the_approve_routes_validation_reads_the_season_facts() -> None:
    """#3048: approving validates the document with the season's prices, as the editor's own reads do."""
    call = _built(fa, "FinancialAidRulesService", fa._rules_approving)
    assert isinstance(call.kwargs["facts"], SeasonFactsRepository)
