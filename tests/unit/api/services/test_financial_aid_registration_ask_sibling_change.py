"""OD-19 ruling 8 (owner 2026-12-08): a sibling who enters a different amount AFTER the family's Family Camp request was
made is flagged like any changed amount. Before, a camper whose asks never held the frozen amount was never read, so a
second child typing $800 under a $1,200 family request went unseen.

For a HOUSEHOLD (Family Camp) addition only: such a camper counts on the asks they typed after the addition was made;
the latest (after the typed-elsewhere filter), above $0 and not the frozen amount, is a change, dated by the first row
of its run. A camper whose asks held the frozen amount reads exactly as before, and a camper-row addition is
unchanged. Fictional families only."""

from __future__ import annotations

from dataclasses import replace

from api.services.financial_aid_intake_types import AdditionRecord
from api.services.financial_aid_registration_ask import AskHistoryRow, ask_changes
from tests.unit.api.services.test_financial_aid_registration_ask import EMMA, NOAH
from tests.unit.api.services.test_financial_aid_registration_ask_od19 import (
    FC3,
    FC6,
    FC6_DAY,
    RULE_ADD,
    TWR_ROW,
    dated,
)

MADE = "2027-03-02 04:00:00.000Z"  # the night run that made the family's request
FAMILY = replace(
    RULE_ADD,
    person_cm_id=0,
    program_key="family_camp",
    session_cm_id=FC6,
    ask=1200.0,
    created=MADE,
)
ENROLLED = [dated(EMMA, FC6, day="2027-03-01"), dated(NOAH, FC6, day="2027-03-01")]
EMMA_ASKED = AskHistoryRow(EMMA, 1200.0, FC6_DAY, "2027-03-02 04:00:00.000Z")


def _changes(*noah: AskHistoryRow, family: AdditionRecord = FAMILY) -> dict[str, tuple[float, str]]:
    found = ask_changes([family], [EMMA_ASKED, *noah], ENROLLED)
    return {k: (v.amount, v.changed_on) for k, v in found.items()}


def test_a_sibling_who_enters_a_different_amount_after_the_request_is_a_change() -> None:
    noah = AskHistoryRow(NOAH, 800.0, "2027-03-10T19:00:00.000+00:00", "2027-03-11 04:00:00.000Z")
    assert _changes(noah) == {FAMILY.id: (800.0, "2027-03-10")}


def test_the_siblings_change_is_dated_by_the_first_row_of_its_run() -> None:
    first = AskHistoryRow(NOAH, 800.0, "2027-03-10T19:00:00.000+00:00", "2027-03-11 04:00:00.000Z")
    again = AskHistoryRow(NOAH, 800.0, "2027-03-20T19:00:00.000+00:00", "2027-03-21 04:00:00.000Z")
    assert _changes(first, again) == {FAMILY.id: (800.0, "2027-03-10")}


def test_an_amount_the_sibling_entered_before_the_request_was_made_is_not_a_change() -> None:
    noah = AskHistoryRow(NOAH, 800.0, "2027-02-10T19:00:00.000+00:00", "2027-02-11 04:00:00.000Z")
    assert _changes(noah) == {}


def test_a_siblings_zero_after_the_request_is_not_a_change() -> None:
    noah = AskHistoryRow(NOAH, 0.0, "2027-03-10T19:00:00.000+00:00", "2027-03-11 04:00:00.000Z")
    assert _changes(noah) == {}


def test_a_sibling_who_enters_the_frozen_amount_after_the_request_is_no_change() -> None:
    noah = AskHistoryRow(NOAH, 1200.0, "2027-03-10T19:00:00.000+00:00", "2027-03-11 04:00:00.000Z")
    assert _changes(noah) == {}


def test_a_siblings_latest_amount_decides_even_after_a_different_one() -> None:
    """800 then the frozen 1,200: the latest is the family's amount, so nothing to decide."""
    noah = [
        AskHistoryRow(NOAH, 800.0, "2027-03-10T19:00:00.000+00:00", "2027-03-11 04:00:00.000Z"),
        AskHistoryRow(NOAH, 1200.0, "2027-03-12T19:00:00.000+00:00", "2027-03-13 04:00:00.000Z"),
    ]
    assert _changes(*noah) == {}


def test_a_siblings_amount_typed_at_another_registration_is_not_a_change_to_this_one() -> None:
    """The typed-elsewhere filter still applies: Noah registered for Family Camp 3 the day he typed $800."""
    noah = AskHistoryRow(NOAH, 800.0, "2027-03-10T19:00:00.000+00:00", "2027-03-11 04:00:00.000Z")
    found = ask_changes([FAMILY], [EMMA_ASKED, noah], [*ENROLLED, dated(NOAH, FC3, day="2027-03-10")])
    assert found == {}


def test_a_request_with_no_creation_time_reads_no_sibling_change() -> None:
    noah = AskHistoryRow(NOAH, 800.0, "2027-03-10T19:00:00.000+00:00", "2027-03-11 04:00:00.000Z")
    assert _changes(noah, family=replace(FAMILY, created="")) == {}


def test_a_camper_rows_addition_still_needs_its_asks_to_have_held_the_frozen_amount() -> None:
    """Ruling 8 is the family's request only: a camper's own rule-made request is unchanged."""
    made = replace(RULE_ADD, created="2027-10-01 04:00:00.000Z")
    later = AskHistoryRow(EMMA, 600.0, "2027-10-05T21:00:00.000+00:00", "2027-10-06 04:00:00.000Z")
    assert ask_changes([made], [later], [TWR_ROW]) == {}
