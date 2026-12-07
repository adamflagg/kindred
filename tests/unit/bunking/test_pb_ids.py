"""The shared PocketBase record-id type refuses anything that is not one record's id.

A record id is 15 characters of [a-z0-9]. Anything else -- above all '.' and '..', which httpx removes as dot
segments -- must never be put into a ``records/<id>`` URL.
"""

import pytest
from pydantic import TypeAdapter, ValidationError

from bunking.pb_ids import PBRecordId, SolverRunKey, is_pb_record_id

VALID = "abcdefghij12345"

NOT_RECORD_IDS = [
    "",
    ".",
    "..",
    "%2E%2E",
    ".%2E",
    "abc",
    "abcdefghij1234",  # 14
    "abcdefghij123456",  # 16
    "ABCDEFGHIJ12345",
    "abcdefghij1234.",
    "abcdefghij/1234",
    "abcdefg_ij12345",
    "abcdefg-ij12345",
    "abcdefghij12345\n",
]


def test_a_record_id_is_fifteen_lowercase_letters_and_digits() -> None:
    assert is_pb_record_id(VALID)
    assert TypeAdapter(PBRecordId).validate_python(VALID) == VALID


@pytest.mark.parametrize("value", NOT_RECORD_IDS)
def test_anything_else_is_not_a_record_id(value: str) -> None:
    assert not is_pb_record_id(value)
    with pytest.raises(ValidationError):
        TypeAdapter(PBRecordId).validate_python(value)


@pytest.mark.parametrize("value", [None, 123, b"abcdefghij12345"])
def test_a_non_string_is_not_a_record_id(value: object) -> None:
    assert not is_pb_record_id(value)


@pytest.mark.parametrize("value", [VALID, "2e8660bd-fea0-45d9-a622-09c69e67b961", "run_0123456789ab", "sweep_0a1b2c"])
def test_a_solver_run_key_is_a_record_id_or_a_key_the_api_minted(value: str) -> None:
    assert TypeAdapter(SolverRunKey).validate_python(value) == value


@pytest.mark.parametrize("value", ["", ".", "..", "%2E%2E", "a/b", "a.b", "x" * 65])
def test_a_solver_run_key_is_never_a_dot_or_a_slash(value: str) -> None:
    with pytest.raises(ValidationError):
        TypeAdapter(SolverRunKey).validate_python(value)
