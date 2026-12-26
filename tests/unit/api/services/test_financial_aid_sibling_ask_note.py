"""G0-02 (owner 2026-12-10): merged Family Camp sibling asks keep the larger ask, and their disagreement is a NOTE on
the request, "Siblings asked $X and $Y; using $Y", never a hold. Fictional only."""

from collections.abc import Mapping
from dataclasses import replace
from decimal import Decimal
from typing import Any

from api.schemas.financial_aid_decisions import GridRowOut
from api.services.financial_aid_decisions_service import grid_row
from api.services.financial_aid_household import RequestSpec, build_request_specs
from api.services.financial_aid_intake_types import RequestRecord
from bunking.financial_aid.decisions.holds import HoldState
from bunking.financial_aid.decisions.pricing import price_request
from tests.unit.api.services.financial_aid_fakes import SESSIONS, YEAR, fa_row
from tests.unit.api.services.test_financial_aid_household import _attendees
from tests.unit.bunking.financial_aid.fixtures import fictional_rules, req
from tests.unit.bunking.financial_aid.test_decision_pricing import item

RECORD = RequestRecord(
    id="req-fc",
    year=2031,
    application_id="app-1",
    household_cm_id=1000001,
    person_cm_id=0,
    session_cm_id=1000102,
    program_key="family_camp",
    program_option_text="Family Camp 6",
    program_option_key="family camp 6",
    session_resolution="matched",
    ask=1200.0,
    headcount_non_infant=1,
    headcount_infant=0,
    headcount_source="application",
    status="open",
    duplicate_of="",
)


def _specs(*asks: float) -> tuple[RequestSpec, ...]:
    rows = [fa_row(1000011 + i, fc="Family Camp 6", fc_ask=ask) for i, ask in enumerate(asks)]
    return build_request_specs(1000001, rows, SESSIONS, _attendees(), year=YEAR)


def _row(
    flags: tuple[Mapping[str, Any], ...], *, live: bool = True, status: str = "open", r1_ask: str = "1200"
) -> GridRowOut:
    """`r1_ask` is the ask the request prices at (staff corrections applied); the record's own ask is 1200."""
    priced = price_request(item(request=req(ask=r1_ask), live=live, r1_ask=Decimal(r1_ask)), fictional_rules())
    return grid_row(replace(RECORD, flags=flags, status=status), priced, {}, {}, {}, {}, HoldState())


def _flags_of(*asks: float) -> tuple[Mapping[str, Any], ...]:
    (spec,) = _specs(*asks)
    return tuple({"code": f.code, "detail": f.detail} for f in spec.flags)


def test_two_siblings_keep_the_larger_ask_and_one_request() -> None:
    specs = _specs(900.0, 1200.0)
    assert [s.ask for s in specs] == [1200.0]


def test_the_note_names_both_asks_and_the_one_used() -> None:
    notes = _row(_flags_of(900.0, 1200.0)).notes
    assert notes is not None
    assert [(n.code, n.severity, n.message) for n in notes] == [
        ("ask_conflict", "warn", "Siblings asked $900 and $1,200; using $1,200")
    ]


def test_three_differing_asks_read_as_a_list_ending_in_the_one_used() -> None:
    notes = _row(_flags_of(1500.0, 900.0, 1200.0), r1_ask="1500").notes  # intake keeps the larger, 1500
    assert notes is not None
    assert [n.message for n in notes] == ["Siblings asked $900, $1,200 and $1,500; using $1,500"]


def test_equal_asks_write_no_note() -> None:
    assert _flags_of(900.0, 900.0) == ()
    assert _row(()).notes == []


def test_the_note_is_never_a_hold() -> None:
    row = _row(_flags_of(900.0, 1200.0))
    assert row.holds == []


def test_a_request_no_longer_live_keeps_its_old_flag_but_shows_no_note() -> None:
    """Intake withdraws a request by changing only its status, so the last run's flags stay on it; a cancelled
    request keeps them too. Neither is live, so the disagreement is nothing to look at there."""
    assert _row(_flags_of(900.0, 1200.0), live=False, status="withdrawn").notes == []


def test_a_corrected_ask_is_the_one_the_note_says_is_used() -> None:
    """Staff can correct the ask; the request then prices at the corrected figure, and the note must agree with it."""
    notes = _row(_flags_of(900.0, 1200.0), r1_ask="1000").notes
    assert notes is not None
    assert [n.message for n in notes] == ["Siblings asked $900 and $1,200; using $1,000"]


def test_the_note_reads_in_whole_dollars() -> None:
    """Owner 2026-12-24: Camperships shows whole dollars; the asks behind the note keep their cents."""
    notes = _row(_flags_of(900.4, 1200.5), r1_ask="1200.5").notes
    assert notes is not None
    assert [n.message for n in notes] == ["Siblings asked $900 and $1,201; using $1,201"]


def test_a_corrected_ask_cents_off_a_sibling_s_is_not_read_as_theirs() -> None:
    notes = _row(_flags_of(500.0, 600.0), r1_ask="500.4").notes
    assert notes is not None
    assert [n.message for n in notes] == ["Siblings asked $500 and $600; using $500.40"]


def test_asks_that_differ_only_in_cents_keep_them_so_the_note_still_shows_a_difference() -> None:
    notes = _row(_flags_of(900.1, 900.4), r1_ask="900.4").notes
    assert notes is not None
    assert [n.message for n in notes] == ["Siblings asked $900.10 and $900.40; using $900.40"]
