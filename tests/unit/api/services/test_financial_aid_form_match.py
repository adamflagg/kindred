"""Link…'s ticks for people "Someone else" finds: the same three clues the matcher (pocketbase/aidform/match.go) reads.

The cases are match_test.go's own, so the two readings of a clue cannot drift. Fictional data only (tests/CLAUDE.md)."""

from __future__ import annotations

import pytest

from api.services.financial_aid_form_match import PersonEvidence, match_signals

GRACE = PersonEvidence("Grace", "Gracie", "Chen-Whitfield", "1971-04-02", ("grace@example.com", "home@example.com"))


@pytest.mark.parametrize(
    ("typed", "hit"),
    [
        ("Grace Chen-Whitfield", True),
        ("gracie  chen whitfield", True),  # the preferred name; a hyphen reads as a space
        ("Grace Chen", True),  # one word of a two-part surname
        ("Gráce Whitfield.", True),  # accents and stray punctuation
        ("Grace", False),
        ("Whitfield", False),
        ("Emma Chen", False),
        ("Grace Garcia", False),
        ("", False),
    ],
)
def test_the_name_clue(typed: str, hit: bool) -> None:
    assert ("name" in match_signals(typed, "", "", GRACE)) is hit


def test_a_longer_typed_surname_is_not_the_shorter_one_on_file() -> None:
    person = PersonEvidence("Olivia", "", "Chen", "", ())
    assert match_signals("Olivia Chen-Whitfield", "", "", person) == []


@pytest.mark.parametrize(
    ("typed", "hit"), [("1971-04-02", True), ("1971-04-03", False), ("", False), ("4/2/71", False)]
)
def test_the_birthdate_clue(typed: str, hit: bool) -> None:
    assert ("birthdate" in match_signals("", typed, "", GRACE)) is hit


def test_a_birthdate_missing_on_either_side_is_no_clue() -> None:
    assert match_signals("", "", "", PersonEvidence("", "", "", "", ("",))) == []


@pytest.mark.parametrize(
    ("typed", "hit"),
    [("GRACE@example.com ", True), ("home@example.com", True), ("other@example.com", False), ("", False)],
)
def test_the_email_clue_reads_both_addresses(typed: str, hit: bool) -> None:
    assert ("email" in match_signals("", "", typed, GRACE)) is hit


def test_the_clues_keep_the_matchers_order() -> None:
    assert match_signals("Grace Chen", "1971-04-02", "grace@example.com", GRACE) == ["name", "birthdate", "email"]
