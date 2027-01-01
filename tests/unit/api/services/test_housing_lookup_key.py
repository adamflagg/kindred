"""The key a typed cabin name is looked up by is the one Go stores (kindred#2762).

`lodging_name_meanings.lookup_key` is written by `AliasLookupKey` in Go. A key made any other way here finds no line,
and the page shows the typed words without an error. The cases are shared with `TestAliasLookupKey_ThePagesMakeTheSameKey`
(`pocketbase/sync/lodging_alias_key_test.go`).
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from api.services.lodging_rules import housing_lookup_key

_CASES = json.loads((Path(__file__).parents[3] / "fixtures" / "cabin_name_key_cases.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("case", _CASES, ids=lambda case: case["case"])
def test_the_key_is_gos(case: dict[str, str]) -> None:
    assert housing_lookup_key(case["typed"]) == case["key"]
