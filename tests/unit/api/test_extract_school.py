"""The school Analytics counts a camper under: the clean name, or what the family typed until there is one."""

from types import SimpleNamespace

import pytest

from api.services.extractors import extract_school


@pytest.mark.parametrize(
    ("normalized", "typed", "school"),
    [
        ("Oakwood Academy", "oakwood", "Oakwood Academy"),
        ("", "Oakwood", "Oakwood"),  # typed since the last nightly
        (None, None, ""),
        # The clean-up leaves these blank, and what was typed is still no school.
        ("", "n/a", ""),
        ("", "Tba", ""),
        ("", "emma.johnson@example.com", ""),
    ],
)
def test_the_clean_name_then_the_typed_one_unless_it_names_no_school(
    normalized: str | None, typed: str | None, school: str
) -> None:
    assert extract_school(SimpleNamespace(normalized_school=normalized, school=typed)) == school
