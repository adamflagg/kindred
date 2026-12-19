"""A rules document refuses numbers and lists too big to price with.

One oversized value in an approved version made every priced read of the season fail
(decimal overflow deep in the calculator), so the schema stops it where it is submitted.
"""

from __future__ import annotations

import copy
from typing import Any

import pytest
from pydantic import ValidationError

from bunking.financial_aid.rules import AidRules
from tests.unit.bunking.financial_aid.fixtures import fictional_rules_json


def _with(path: list[str], value: Any) -> dict[str, Any]:
    doc = copy.deepcopy(fictional_rules_json())
    node: Any = doc
    for key in path[:-1]:
        node = node[key]
    node[path[-1]] = value
    return doc


def test_the_fictional_document_is_valid() -> None:
    AidRules.model_validate(fictional_rules_json())


@pytest.mark.parametrize("huge", ["1E+29", "1E+1000000", "99999999999"])
@pytest.mark.parametrize(
    "path",
    [
        ["income", "per_dependent_reduction"],
        ["income", "medical_threshold"],
        ["awards", "minimum"],
        ["equity", "weights", "camp", "bipoc"],
    ],
)
def test_an_oversized_number_is_refused(path: list[str], huge: str) -> None:
    with pytest.raises(ValidationError):
        AidRules.model_validate(_with(path, huge))


def test_an_oversized_quality_check_threshold_is_refused() -> None:
    doc = copy.deepcopy(fictional_rules_json())
    doc["quality_checks"]["checks"] = {"household_answer_conflict": {"enabled": True, "threshold": "1E+29"}}
    with pytest.raises(ValidationError):
        AidRules.model_validate(doc)


def test_a_huge_list_of_income_terms_is_refused() -> None:
    term = {"figure": "total_rent", "direction": "deduct", "threshold": "0", "rate": "1"}
    with pytest.raises(ValidationError):
        AidRules.model_validate(_with(["income", "extra_terms"], [term] * 500))


def test_a_huge_weight_row_is_refused() -> None:
    row = {f"c{i}": "0" for i in range(500)}
    with pytest.raises(ValidationError):
        AidRules.model_validate(_with(["equity", "weights", "camp"], row))
