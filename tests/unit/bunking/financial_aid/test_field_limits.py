"""Pin every pydantic field limit in the aid rules schema and calculator inputs.

The Aid Mutation Gate (#3412) mutates code inside functions. mutmut never touches
module- or class-level statements, so ``Field(ge=0, le=100)`` becoming ``le=1000`` (or
losing its ``ge=0``) passes the gate unseen. This file is the check for those lines.

Two layers, both driven by the models themselves so the test cannot drift:

1. ``test_the_limits_are_exactly_the_checked_in_table`` walks every model in both files,
   collects each limit, and compares it to ``EXPECTED_LIMITS``. A limit that is added,
   removed or changed fails until the table is edited in the same PR. That table edit
   is the review moment.
2. ``test_each_limit_accepts_its_edge_and_rejects_one_step_past`` takes each collected
   limit and proves the edge is accepted and one step past it is rejected. That is the
   ``<`` versus ``<=`` check mutmut would have made on function code.

Path grammar: ``Model.field`` is the field itself; ``[]`` appends for a list item or a
dict value; ``{key}`` is a dict key. A union such as ``int | None`` adds no suffix.
"""

from __future__ import annotations

import importlib
import inspect
import pkgutil
import types
import typing
from decimal import Decimal
from typing import Annotated, Any, Union

import pytest
from pydantic import BaseModel, TypeAdapter, ValidationError
from pydantic.fields import FieldInfo

import bunking.financial_aid as aid_package

LIMIT_KEYS = (
    "ge", "gt", "le", "lt", "min_length", "max_length", "pattern", "strip_whitespace",
    "max_digits", "decimal_places", "multiple_of", "allow_inf_nan",
)  # fmt: skip
# Keys a limit may carry that _edges has no edge generator for: fail loudly rather than pin nothing.
EDGE_KEYS = {"ge", "gt", "le", "lt", "min_length", "max_length", "pattern", "strip_whitespace"}
KEY = {"max_length": 64, "pattern": "^[a-z][a-z0-9_]*$"}
MONEY = {"ge": 0}
RULE_MONEY = {"ge": 0, "le": 100_000_000}  # a figure the rules document sets
SIGNED_RULE_MONEY = {"ge": -100_000_000, "le": 100_000_000}
WEIGHT = {"ge": 0, "le": 1_000}
ITEMS = {"max_length": 200}  # rows in a list or map of the rules document
PERCENT = {"ge": 0, "le": 100}
FRACTION = {"ge": 0, "le": 1}
NONEMPTY = {"min_length": 1}

# One line per limit, keyed "Model.field-path". Edit this in the same PR as the limit.
EXPECTED_LIMITS: dict[str, dict[str, Any]] = {
    # rules/schema.py: income
    "IncomeWeights.prior_year": FRACTION,
    "IncomeWeights.current_year": FRACTION,
    "IncomeTerm.threshold": RULE_MONEY,
    "IncomeTerm.rate": FRACTION,
    "IncomeSection.medical_threshold": RULE_MONEY,
    "IncomeSection.medical_rate": FRACTION,
    "IncomeSection.education_threshold": RULE_MONEY,
    "IncomeSection.education_rate": FRACTION,
    "IncomeSection.savings_threshold": RULE_MONEY,
    "IncomeSection.savings_inclusion_rate": FRACTION,
    "IncomeSection.per_dependent_reduction": RULE_MONEY,
    "IncomeSection.floor": RULE_MONEY,
    # rules/schema.py: tiers
    "TierBand.lower": RULE_MONEY,
    "TierBand.upper": RULE_MONEY,
    "TiersSection.bands": NONEMPTY | ITEMS,
    "TiersSection.income_ceiling": RULE_MONEY,
    "TiersSection.floor_tier": {"ge": 1},
    # rules/schema.py: equity
    "EquityCriterion.key": KEY,
    "EquityCriterion.label": NONEMPTY,
    "EquityCriterion.field": NONEMPTY,
    "EquitySection.weights{key}": KEY,
    "EquitySection.weights[]{key}": KEY,
    "EquitySection.weights[][]": WEIGHT,
    "EquitySection.max_shift": {"ge": 0},
    # rules/schema.py: award tables
    "R1Percent.r1_pct": PERCENT,
    "TotalPercent.total_pct": PERCENT,
    "TierTable.inherits": KEY,
    "AwardTable.inherits": KEY,
    "Round2Table.inherits": KEY,
    # rules/schema.py: programs, cost, grants
    "ProgramProfile.label": NONEMPTY,
    "ProgramProfile.r1_table": KEY,
    "ProgramProfile.equity_class": KEY,
    "ProgramProfile.budget_pool": KEY,
    "ProgramProfile.campminder_description": {"max_length": 200, "strip_whitespace": True},
    "FamilyRate.standard": RULE_MONEY,
    "FamilyRate.infant": RULE_MONEY,
    "CostSection.tuition[]": RULE_MONEY,
    "CostSection.infant_age_cutoff_months": {"ge": 0},
    "CostSection.override_reasons[]": KEY,
    "GrantsSection.offset_programs[]": KEY,
    # rules/schema.py: awards and rounds
    "DecisionType.label": NONEMPTY,
    "DecisionType.round": {"ge": 1, "le": 3},
    "DecisionType.amount": RULE_MONEY,
    "DecisionType.extra_amount": RULE_MONEY,
    "TotalCap.pct_of_cost": PERCENT,
    "AwardsSection.minimum": RULE_MONEY,
    "AwardsSection.decision_types{key}": KEY,
    "Round2Section.tables{key}": KEY,
    "Round2Section.program_tables{key}": KEY,
    "Round2Section.program_tables[]": KEY,
    "Round3Section.max_amount": RULE_MONEY,
    "Round3Section.max_total_pct_of_cost": PERCENT,
    "Round3Section.registrar_limit": RULE_MONEY,
    # rules/schema.py: budget and the document
    "BudgetPool.label": NONEMPTY,
    "BudgetPool.share_pct": PERCENT,
    "BudgetSection.total": RULE_MONEY,
    "BudgetSection.pools{key}": KEY,
    "AidRules.year": {"ge": 2000, "le": 2100},
    "AidRules.award_tables{key}": KEY,
    "AidRules.programs{key}": KEY,
    # rules/schema.py: the size of the document
    "AidRules.award_tables": ITEMS,
    "AidRules.programs": ITEMS,
    "AwardTable.overrides": ITEMS,
    "AwardTable.tiers": ITEMS,
    "AwardsSection.decision_types": ITEMS,
    "BudgetSection.pools": ITEMS,
    "CostSection.family_rates": ITEMS,
    "CostSection.not_running_session_cm_ids": ITEMS,
    "CostSection.override_reasons": ITEMS,
    "CostSection.tuition": ITEMS,
    "EquityCriterion.also_fields": ITEMS,
    "EquityCriterion.values": ITEMS,
    "EquitySection.criteria": ITEMS,
    "EquitySection.weights": ITEMS,
    "EquitySection.weights[]": ITEMS,
    "GrantsSection.offset_programs": ITEMS,
    "IncomeSection.extra_terms": ITEMS,
    "ProgramProfile.session_cm_ids": ITEMS,
    "ProgramProfile.session_types": ITEMS,
    "QualityChecksSection.checks": ITEMS,
    "Round2Section.program_tables": ITEMS,
    "Round2Section.tables": ITEMS,
    "Round2Table.overrides": ITEMS,
    "Round2Table.tiers": ITEMS,
    "TierTable.overrides": ITEMS,
    "TierTable.tiers": ITEMS,
    "EquityCriterion.min_value": SIGNED_RULE_MONEY,
    "QualityCheck.threshold": SIGNED_RULE_MONEY,
    # calculator/inputs.py
    "ApplicationInputs.dependents": {"ge": 0},
    "GrantInput.amount": MONEY,
    "IncentiveInput.amount": MONEY,
    "CostOverride.amount": MONEY,
    "CostOverride.reason": NONEMPTY,
    "Headcount.standard": {"ge": 0},
    "Headcount.infants": {"ge": 0},
    "Headcount.children": {"ge": 0},
    "RequestInputs.ask": MONEY,
    "RequestInputs.appeal_amount": MONEY,
    "RequestInputs.round3_amount": MONEY,
    "RequestInputs.discretionary_amount": MONEY,
    "RequestInputs.r1_locked": MONEY,
    "RequestInputs.r2_locked": MONEY,
    "RequestInputs.r3_locked": MONEY,
    "RequestInputs.locked_top_up": MONEY,
    "RequestInputs.locked_discretionary": MONEY,
    "RequestInputs.match_amount": MONEY,
    "RequestInputs.late_match": MONEY,
}  # fmt: skip

# Pattern limits need hand-picked samples: what the pattern accepts, and what it must refuse.
PATTERN_SAMPLES: dict[str, tuple[list[str], list[str]]] = {
    "^[a-z][a-z0-9_]*$": (
        ["a", "a_1", "abc_def9"],
        ["", "A", "1a", "_a", "a-b", "a b", "a\n"],
    ),
}


def _limits(metadata: typing.Iterable[Any]) -> dict[str, Any]:
    found: dict[str, Any] = {}
    for item in metadata:
        parts = item.metadata if isinstance(item, FieldInfo) else [item]
        for part in parts:
            for key in LIMIT_KEYS:
                value = getattr(part, key, None)
                if value is not None:
                    found[key] = value
    return found


def _collect(annotation: Any, path: str, out: list[tuple[str, dict[str, Any], Any]]) -> None:
    """Append (path, limits, annotation-carrying-them) for every limit under ``annotation``."""
    origin = typing.get_origin(annotation)
    if origin is Annotated:
        base, *metadata = typing.get_args(annotation)
        limits = _limits(metadata)
        if limits:
            out.append((path, limits, annotation))
        _collect(base, path, out)
        return
    args = typing.get_args(annotation)
    if origin is dict and len(args) == 2:
        _collect(args[0], f"{path}{{key}}", out)
        _collect(args[1], f"{path}[]", out)
    elif origin in (Union, types.UnionType):
        for arg in args:
            _collect(arg, path, out)
    else:
        for arg in args:
            _collect(arg, f"{path}[]", out)


def _aid_modules() -> list[types.ModuleType]:
    """Every module under bunking.financial_aid, so a limit added to a new file is caught too."""
    found = [aid_package]
    for info in pkgutil.walk_packages(aid_package.__path__, f"{aid_package.__name__}."):
        found.append(importlib.import_module(info.name))
    return found


AID_MODULES = _aid_modules()


def collected_limits() -> list[tuple[str, dict[str, Any], Any]]:
    out: list[tuple[str, dict[str, Any], Any]] = []
    for module in AID_MODULES:
        for name, obj in vars(module).items():
            if not (inspect.isclass(obj) and issubclass(obj, BaseModel)) or obj.__module__ != module.__name__:
                continue
            if "[" in name:  # a parametrised alias of a generic already collected
                continue
            for field_name, info in obj.model_fields.items():
                path = f"{name}.{field_name}"
                own = _limits(info.metadata)
                if own:
                    out.append((path, own, Annotated[(info.annotation, *info.metadata)]))
                _collect(info.annotation, path, out)
    return out


COLLECTED = collected_limits()


def test_the_limits_are_exactly_the_checked_in_table() -> None:
    actual = {path: limits for path, limits, _ in COLLECTED}
    assert len(actual) == len(COLLECTED), "two limits share a path; refine the path grammar"
    added = sorted(set(actual) - set(EXPECTED_LIMITS))
    removed = sorted(set(EXPECTED_LIMITS) - set(actual))
    changed = sorted(p for p in set(actual) & set(EXPECTED_LIMITS) if actual[p] != EXPECTED_LIMITS[p])
    assert (added, removed, changed) == ([], [], []), (
        "A field limit changed. Update EXPECTED_LIMITS in this file in the same PR: "
        f"added={added} removed={removed} changed={changed}"
    )


def _base_kind(annotation: Any) -> tuple[Any, str]:
    """The innermost concrete type, with list contents opened up so we need not build models."""
    while True:
        origin = typing.get_origin(annotation)
        if origin is Annotated:
            annotation = typing.get_args(annotation)[0]
        elif origin in (Union, types.UnionType):
            annotation = next(a for a in typing.get_args(annotation) if a is not type(None))
        else:
            break
    if typing.get_origin(annotation) is list:
        return list[Any], "list"
    if typing.get_origin(annotation) is dict:
        return dict[Any, Any], "dict"
    kinds = {int: "int", Decimal: "decimal", str: "str"}
    assert annotation in kinds, f"limit on an unsupported type {annotation}: teach _base_kind about it"
    return annotation, kinds[annotation]


def _carrier(annotation: Any) -> tuple[Any, str]:
    """Rebuild the annotation as ``Annotated[<simple base>, *its limits]`` for a TypeAdapter."""
    metadata: list[Any] = []
    node = annotation
    while typing.get_origin(node) is Annotated:
        base, *meta = typing.get_args(node)
        metadata = [*meta, *metadata]
        node = base
    simple, kind = _base_kind(node)
    return Annotated[(simple, *metadata)], kind


def _number(kind: str, value: Decimal | int) -> Decimal | int:
    return int(value) if kind == "int" else Decimal(value)


def _sized(kind: str, size: int) -> Any:
    if kind == "dict":
        return dict.fromkeys(range(size), 0)
    return [0] * size if kind == "list" else "x" * size


def _edges(limits: dict[str, Any], kind: str) -> tuple[list[Any], list[Any]]:
    """(accepted edge values, values one step past an edge that must be refused)."""
    step = Decimal(1) if kind == "int" else Decimal("0.01")
    ok: list[Any] = []
    bad: list[Any] = []
    if "ge" in limits:
        ok.append(_number(kind, limits["ge"]))
        bad.append(_number(kind, Decimal(limits["ge"]) - step))
    if "gt" in limits:
        ok.append(_number(kind, Decimal(limits["gt"]) + step))
        bad.append(_number(kind, limits["gt"]))
    if "le" in limits:
        ok.append(_number(kind, limits["le"]))
        bad.append(_number(kind, Decimal(limits["le"]) + step))
    if "lt" in limits:
        ok.append(_number(kind, Decimal(limits["lt"]) - step))
        bad.append(_number(kind, limits["lt"]))
    if "min_length" in limits:
        ok.append(_sized(kind, limits["min_length"]))
        bad.append(_sized(kind, limits["min_length"] - 1))
    if "max_length" in limits:
        ok.append(_sized(kind, limits["max_length"]))
        bad.append(_sized(kind, limits["max_length"] + 1))
    if limits.get("strip_whitespace"):
        # Padding is stripped before any length check, so it is never counted.
        ok.append("  " + _sized(kind, limits.get("max_length", 1)) + "  ")
        if "min_length" in limits:
            bad.append("   ")
    if "pattern" in limits:
        assert limits["pattern"] in PATTERN_SAMPLES, f"add accepted/refused samples for {limits['pattern']!r}"
        good_samples, bad_samples = PATTERN_SAMPLES[limits["pattern"]]
        ok.extend(good_samples)
        bad.extend(bad_samples)
    return ok, bad


@pytest.mark.parametrize(
    ("path", "limits", "annotation"),
    COLLECTED,
    ids=[path for path, _, _ in COLLECTED],
)
def test_each_limit_accepts_its_edge_and_rejects_one_step_past(
    path: str, limits: dict[str, Any], annotation: Any
) -> None:
    carrier, kind = _carrier(annotation)
    adapter = TypeAdapter(carrier)
    unsupported = set(limits) - EDGE_KEYS
    assert not unsupported, f"{path}: no edge generator for {sorted(unsupported)}; add one to _edges"
    ok, bad = _edges(limits, kind)
    assert ok or bad, f"{path}: no edge values generated for {limits}"
    for value in ok:
        adapter.validate_python(value)  # must not raise
    for value in bad:
        with pytest.raises(ValidationError):
            adapter.validate_python(value)
