"""Edges of the rules checks that a mutation run (2026-12-07) showed no test pinned.

Each test here kills mutants that survived the whole aid suite: a `<` that could be
`<=`, an `and` that could be `or`, a `continue` that could be `break`, or an error no
test ever raised. They describe behaviour the code already has; the proof they bite
is that each fails against the mutant it was written for (see tests/CLAUDE.md
"Mutation gate").
"""

from typing import Any

import pytest

from bunking.financial_aid.rules import validate_rules
from tests.unit.bunking.financial_aid.fixtures import fictional_rules, with_lever, with_levers

# The fictional season has six contiguous bands: 0-40000, 40001-80000, ... 200001-.
SIX_BANDS: list[dict[str, Any]] = [
    {"lower": "0", "upper": "40000"},
    {"lower": "40001", "upper": "80000"},
    {"lower": "80001", "upper": "120000"},
    {"lower": "120001", "upper": "160000"},
    {"lower": "160001", "upper": "200000"},
    {"lower": "200001"},
]


def _bands(**changes: dict[str, Any]) -> list[dict[str, Any]]:
    """SIX_BANDS with band i (0-based, as `b<i>=`) replaced."""
    bands = [dict(b) for b in SIX_BANDS]
    for key, band in changes.items():
        bands[int(key.removeprefix("b"))] = band
    return bands


def _issues(rules: Any) -> set[tuple[str, str]]:
    report = validate_rules(rules)
    return {(i.code, i.path) for i in report.errors + report.warnings}


# --- income bands -----------------------------------------------------------------------


def test_the_fictional_bands_are_clean() -> None:
    codes = {code for code, _ in _issues(with_lever(fictional_rules(), "tiers.bands", SIX_BANDS))}
    assert not codes & {"bands_not_increasing", "band_upper_below_lower", "band_gap_or_overlap"}


def test_an_upper_bound_below_its_lower_is_an_error() -> None:
    bands = _bands(b2={"lower": "80001", "upper": "80000"})
    assert ("band_upper_below_lower", "tiers.bands.2") in _issues(with_lever(fictional_rules(), "tiers.bands", bands))


def test_a_one_value_band_is_allowed() -> None:
    """upper == lower is a band holding exactly one income, not an inverted band."""
    bands = _bands(b1={"lower": "40001", "upper": "40001"}, b2={"lower": "40002", "upper": "120000"})
    assert "band_upper_below_lower" not in {c for c, _ in _issues(with_lever(fictional_rules(), "tiers.bands", bands))}


def test_two_bands_with_the_same_lower_bound_do_not_rise() -> None:
    """Equal lower bounds make the lookup ambiguous; `<` instead of `<=` would let them through."""
    bands = _bands(b1={"lower": "0", "upper": "80000"})
    assert ("bands_not_increasing", "tiers.bands.1") in _issues(with_lever(fictional_rules(), "tiers.bands", bands))


def test_a_gap_between_bands_warns_at_the_band_before_it() -> None:
    bands = _bands(b1={"lower": "40001", "upper": "70000"})
    assert ("band_gap_or_overlap", "tiers.bands.1") in _issues(with_lever(fictional_rules(), "tiers.bands", bands))


def test_a_gap_before_the_last_band_warns_too() -> None:
    """The contiguity check runs up to the second-to-last band, not one short of it."""
    bands = _bands(b4={"lower": "160001", "upper": "190000"})
    assert ("band_gap_or_overlap", "tiers.bands.4") in _issues(with_lever(fictional_rules(), "tiers.bands", bands))


def test_an_upper_bound_on_the_last_band_warns_at_the_last_band() -> None:
    bands = _bands(b5={"lower": "200001", "upper": "500000"})
    assert ("last_band_upper_not_enforced", "tiers.bands.5") in _issues(
        with_lever(fictional_rules(), "tiers.bands", bands)
    )


def test_the_floor_tier_may_be_the_last_tier() -> None:
    rules = with_lever(fictional_rules(), "tiers.floor_tier", 6)
    assert "floor_tier_out_of_range" not in validate_rules(rules).codes()


# --- award tables --------------------------------------------------------------------


@pytest.mark.parametrize("tier", ["1", "6"])
def test_an_override_on_the_first_or_last_tier_is_in_range(tier: str) -> None:
    pct = {"1": "88", "6": "1"}[tier]
    rules = with_lever(fictional_rules(), "award_tables.teen.overrides", {tier: {"r1_pct": pct}})
    assert "override_tier_out_of_range" not in validate_rules(rules).codes()


@pytest.mark.parametrize("tier", ["0", "7"])
def test_an_override_outside_the_tiers_is_an_error(tier: str) -> None:
    rules = with_lever(fictional_rules(), "award_tables.teen.overrides", {tier: {"r1_pct": "5"}})
    assert ("override_tier_out_of_range", f"award_tables.teen.overrides.{tier}") in _issues(rules)


def test_a_table_inheriting_from_an_inheriting_table_is_an_error() -> None:
    rules = with_lever(fictional_rules(), "award_tables.family.inherits", "teen")
    assert ("nested_inheritance", "award_tables.family.inherits") in _issues(rules)


def test_every_broken_table_is_reported_not_just_the_first() -> None:
    """A table that fails moves on to the next one; stopping would hide the rest."""
    rules = with_levers(
        fictional_rules(), {"award_tables.family.inherits": "nowhere", "award_tables.teen.inherits": "elsewhere"}
    )
    issues = _issues(rules)
    assert ("unknown_parent_table", "award_tables.family.inherits") in issues
    assert ("unknown_parent_table", "award_tables.teen.inherits") in issues


def test_every_nested_table_is_reported_not_just_the_first() -> None:
    rules = with_levers(
        fictional_rules(), {"award_tables.family.inherits": "teen", "round2.tables.family.inherits": "teen"}
    )
    issues = _issues(rules)
    assert ("nested_inheritance", "award_tables.family.inherits") in issues
    assert ("nested_inheritance", "round2.tables.family.inherits") in issues


def test_a_round1_percentage_equal_to_the_tier_above_is_not_rising() -> None:
    # Tier 3 is 55 for camp and for teen (teen overrides only tier 2).
    rules = with_lever(fictional_rules(), "award_tables.camp.tiers.4.r1_pct", "55")
    assert "r1_increases_with_tier" not in validate_rules(rules).codes()


def test_a_total_percentage_equal_to_the_tier_above_is_not_rising() -> None:
    rules = with_lever(fictional_rules(), "round2.tables.camp.tiers.3.total_pct", "90")  # tier 2 is 90
    assert "total_increases_with_tier" not in validate_rules(rules).codes()


def test_round1_equal_to_the_total_at_a_tier_is_allowed() -> None:
    rules = with_lever(fictional_rules(), "award_tables.camp.tiers.4.r1_pct", "55")  # round 2 total at tier 4 is 55
    assert "r1_above_total" not in validate_rules(rules).codes()


# --- cost ----------------------------------------------------------------------------


def test_two_rates_for_one_session_is_an_error() -> None:
    rate = {"session_cm_id": 1000201, "standard": "600", "infant": "300"}
    rules = with_lever(fictional_rules(), "cost.family_rates", [rate, dict(rate, standard="650")])
    assert ("duplicate_family_rate", "cost.family_rates") in _issues(rules)


def test_one_rate_per_session_is_not_a_duplicate() -> None:
    assert "duplicate_family_rate" not in validate_rules(fictional_rules()).codes()
