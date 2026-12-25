"""OD-19 (owner 2026-12-08): from 2027, a summer form answer reaches Teen Winter Retreat only when it NAMES it.

TWR is session_type `teen`, its own session group, in December. The summer aid form lists it as an option ("Teen Winter
Retreat") and covers SCIT, TLI and TWR, so the resolver counts `teen` as summer. A camper in SCIT and TWR whose answer
is the in-training option ("Specialist and Counselor In-Training") was therefore left unmatched between the two. From
TWR_BY_NAME_FIRST_SEASON, a TWR session is a candidate for an answer only when the answer's text names it
(the resolver's exact or contains tier); otherwise it is not one of the answer's candidates. TWR stays in the summer
filing bucket, and an answer that doesn't name it leaves it with no request: an amount typed at its registration is a
signal on Form intake, never a request (owner 2026-12-25). 2026 does not move.

Fictional families and session ids only (tests/CLAUDE.md)."""

from __future__ import annotations

import pytest

from api.services.financial_aid_household import build_request_specs
from api.services.financial_aid_intake_types import AttendeeRow, SessionResolution
from api.services.financial_aid_session_resolver import TWR_BY_NAME_FIRST_SEASON, resolve_session
from tests.unit.api.services.financial_aid_fakes import YEAR
from tests.unit.api.services.test_financial_aid_registration_ask import (
    EMMA,
    JOHNSON,
    SEASON_SESSIONS,
    TLI,
    TWR,
    ask,
    build,
    form_intake_row,
    make_store,
    register,
    request_on,
    summer,
)

SIT = 1000108  # "Specialist In-Training" (scit)
IN_TRAINING = "Specialist and Counselor In-Training"
BEFORE = TWR_BY_NAME_FIRST_SEASON - 1


def resolve(text: str, enrolled: set[int], year: int) -> SessionResolution:
    return resolve_session(text, "summer", SEASON_SESSIONS, frozenset(enrolled), year=year)


# -- the resolver -----------------------------------------------------------------------------------------------------


def test_2027_an_in_training_answer_beside_twr_resolves_to_the_in_training_session() -> None:
    assert resolve(IN_TRAINING, {SIT, TWR}, YEAR) == SessionResolution(SIT, "enrollment", (SIT,))


def test_2027_an_answer_that_names_teen_winter_retreat_keeps_twr_as_a_candidate() -> None:
    assert resolve("Teen Winter Retreat", {SIT, TWR}, YEAR) == SessionResolution(TWR, "enrollment_text", (SIT, TWR))
    assert resolve("Teen Winter Retreat", {TWR}, YEAR) == SessionResolution(TWR, "enrollment", (TWR,))


def test_2027_twr_alone_is_no_candidate_for_an_answer_that_does_not_name_it() -> None:
    """Before, the one enrolled summer-typed session decided whatever the text said. A form answer
    for another program never lands on TWR."""
    assert resolve(IN_TRAINING, {TWR}, YEAR) == SessionResolution(0, "unmatched", ())


def test_2027_other_summer_types_are_untouched() -> None:
    """Only TWR needs its name: TLI beside TWR still resolves, now with TWR out of the candidates."""
    assert resolve("Teen Leadership Institute", {TLI, TWR}, YEAR) == SessionResolution(TLI, "enrollment", (TLI,))


def test_before_2027_nothing_moves() -> None:
    assert resolve(IN_TRAINING, {SIT, TWR}, BEFORE) == SessionResolution(0, "unmatched", (SIT, TWR))
    assert resolve(IN_TRAINING, {TWR}, BEFORE) == SessionResolution(TWR, "enrollment", (TWR,))
    assert resolve("Teen Leadership Institute", {TLI, TWR}, BEFORE) == SessionResolution(
        TLI, "enrollment_text", (TLI, TWR)
    )


@pytest.mark.parametrize(
    ("year", "expected"),
    [
        pytest.param(YEAR, SessionResolution(SIT, "enrollment", (SIT,)), id="2027"),
        pytest.param(BEFORE, SessionResolution(0, "unmatched", (SIT, TWR)), id="2026"),
    ],
)
def test_the_household_builder_passes_its_season_to_the_resolver(year: int, expected: SessionResolution) -> None:
    attendees = [AttendeeRow(EMMA, JOHNSON, SIT, 2), AttendeeRow(EMMA, JOHNSON, TWR, 2)]
    (spec,) = build_request_specs(JOHNSON, [summer(EMMA, JOHNSON, IN_TRAINING)], SEASON_SESSIONS, attendees, year=year)
    assert spec.resolution == expected


# -- end to end: the form resolves SCIT, and TWR has no request ----------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("typed", "why"),
    [
        pytest.param(
            (585.0, "2027-10-01T17:02:11.000+00:00"), ("enrolled_no_request", None), id="typed-at-twrs-registration"
        ),
        pytest.param(
            (4000.0, "2026-11-12T18:00:00.000+00:00"),
            ("registration_ask_unattributed", "ask_predates_registration"),
            id="typed-at-scits-registration",
        ),
    ],
)
async def test_2027_scit_and_twr_the_form_takes_scit_and_the_typed_amount_is_a_signal_on_twr(
    typed: tuple[float, str], why: tuple[str, str | None]
) -> None:
    store = make_store()
    store.fa_rows = [summer(EMMA, JOHNSON, IN_TRAINING, 4000.0)]
    register(store, EMMA, JOHNSON, SIT, day="2026-11-12")
    register(store, EMMA, JOHNSON, TWR, day="2027-10-01")
    ask(store, EMMA, *typed)
    await build(store)
    assert request_on(store, EMMA, SIT) == ["specialist and counselor in-training"]
    assert request_on(store, EMMA, TWR) == []
    emma = await form_intake_row(store, EMMA)
    assert [g.session_cm_id for g in emma.gap_sessions] == [TWR]
    assert (emma.why_not, emma.why_not_detail) == why
