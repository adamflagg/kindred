"""calculate_age must not write the raw birthdate into the logs.

Code scanning alert #389 (py/clear-text-logging-sensitive-data): the failure
branch logged the unparseable value, and the ValueError text repeats it too.
"""

import logging

import pytest

from api.routers.validation import calculate_age


@pytest.mark.parametrize("birthdate", ["", "not-a-date-2014"])
def test_no_readable_birthdate_is_no_age(birthdate: str) -> None:
    """Not age 0, which the age checks would read as a baby in the cabin (owner, 2026-12-23)."""
    assert calculate_age(birthdate) is None


def test_unparseable_birthdate_is_not_logged(caplog):
    with caplog.at_level(logging.DEBUG):
        calculate_age("not-a-date-2014")

    assert caplog.records, "the parse failure should still be logged"
    for record in caplog.records:
        message = record.getMessage()
        assert "2014" not in message
        assert "not-a-date" not in message


def test_valid_birthdate_still_computes_age():
    age = calculate_age("2014-05-03")
    assert age is not None
    assert age > 0
