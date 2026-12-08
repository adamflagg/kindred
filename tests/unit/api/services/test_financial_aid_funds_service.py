"""Funds (who-pays spec §5): a new fund's key, the keys no fund may take, and a reporting group turned into program
families and back through a season's rules. The routes' behaviour end to end is
tests/unit/api/routers/test_financial_aid_funders_routes.py. Fictional data only."""

from __future__ import annotations

from typing import get_args

import pytest

from api.schemas.financial_aid import ProgramFamily
from api.schemas.financial_aid_grants import GrantorCreate, GrantorSave
from api.services.financial_aid_development_service import Grouping, group_of, pool_families
from api.services.financial_aid_funds_service import fund_key_from_name
from api.services.financial_aid_grants_service import RESERVED_FUND_KEYS
from api.services.financial_aid_ledger_service import FinancialAidValidationError
from api.services.financial_aid_reports_service import ReportsRefusedError
from bunking.financial_aid.reports.development import DevGroup

FOUND = Grouping(
    groups=(
        DevGroup("summer_pool", "Summer", "summer"),
        DevGroup("family_pool", "Family programs", "families"),
        DevGroup("empty_pool", "Nothing yet", "campers"),
    ),
    by_session={},
    by_family={"summer": "summer_pool", "quest": "summer_pool", "family_camp": "family_pool"},
)


@pytest.mark.parametrize(
    ("name", "key"),
    [
        ("Community Fund A", "community_fund_a"),
        ("  Valley Foundation -- 2nd Fund ", "valley_foundation_2nd_fund"),
        ("2027 Match", "fund_2027_match"),
        ("Fondation Été", "fondation_ete"),
        ("x" * 80, "x" * 60),
    ],
)
def test_a_funds_key_is_made_from_its_name(name: str, key: str) -> None:
    assert fund_key_from_name(name) == key


def test_a_name_with_no_letters_or_digits_makes_no_key() -> None:
    with pytest.raises(FinancialAidValidationError):
        fund_key_from_name("!!! ---")


def test_no_fund_may_take_a_reserved_payer_the_ledgers_outside_or_a_program_family() -> None:
    assert {"not_aid", "own_aid", "outside"} <= RESERVED_FUND_KEYS
    assert set(get_args(ProgramFamily)) <= RESERVED_FUND_KEYS


def test_the_grantor_directorys_writes_no_longer_carry_the_dropped_facts() -> None:
    dropped = {"aliases", "full_coverage", "covers_canteen", "eligibility", "contacts"}
    assert not dropped & set(GrantorCreate.model_fields)
    assert not dropped & set(GrantorSave.model_fields)


def test_a_reporting_group_is_the_families_its_pool_funds_that_season() -> None:
    assert pool_families(2026, "summer_pool", FOUND) == {"summer", "quest"}
    assert pool_families(2026, None, FOUND) == frozenset()


@pytest.mark.parametrize("pool", ["teen_pool", "empty_pool"])
def test_a_pool_the_season_has_not_or_funds_nothing_is_refused(pool: str) -> None:
    with pytest.raises(ReportsRefusedError):
        pool_families(2026, pool, FOUND)


def test_families_read_back_as_their_one_group() -> None:
    assert group_of(["quest", "summer"], FOUND) == ("summer_pool", "Summer")
    assert group_of(["summer", "family_camp"], FOUND) == (None, "several groups")
    assert group_of([], FOUND) == (None, "")
    assert group_of(["teen"], FOUND) == (None, "")  # a family no program of the season claims
