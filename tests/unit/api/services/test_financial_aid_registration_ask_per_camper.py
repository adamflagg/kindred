"""Per-camper filing (owner 2026-12-09), verbatim: "the whole 'filed for the whole family once any child's form
answers' is 100% wrong because each child needs their own form, basically ... so yes your rec on summer and tbm be per
camper, not family, correct."

It sharpens IN-FORM-ONLY (#3318: a registration amount is only a signal, never a request on its own) and IN-BUCKETS
(#3320: each bucket is judged only by its own aid form and enrolment):

  - summer and B*Mitzvah are filed per CAMPER: a camper counts as filed for the bucket only when their OWN aid-form row
    answers it. A sibling's form files nothing for them. Family Camp stays per HOUSEHOLD (the family's request), and
    the adult aid Google Form per adult, as before;
  - the registration-ask rule makes a request only in a bucket filed for that camper (Family Camp: that household), and
    its "two or more open registrations" ambiguity counts only registrations in those filed buckets;
  - Form intake: a camper whose own row does not answer a bucket gets no Needs a look for that bucket; their amount is a
    signal on Registration ask only, for every bucket alike; "Not on the form" is per bucket.

Rule-made requests the old sibling reading already made are left alone (none in prod as of the 12-08 snapshot): they
still show, and staff can cancel them. Fictional families only (tests/CLAUDE.md)."""

from __future__ import annotations

from typing import Any

import pytest

from api.schemas.financial_aid_form_intake import FormIntakeRowOut
from api.services.financial_aid_form_intake import FormIntakeService
from api.services.financial_aid_intake_types import ADDITION_SOURCE_REGISTRATION_ASK, AdditionRecord, FaRow
from api.services.financial_aid_registration_ask import (
    REGISTRATION_ASK_ACTOR,
    AskHistoryRow,
    AttendeeDates,
    RegistrationAskResult,
    registration_ask_additions,
)
from tests.unit.api.services.financial_aid_fakes import YEAR, FakeAidStore, fa_row
from tests.unit.api.services.test_financial_aid_registration_ask import (
    BMITZVAH,
    EMMA,
    JOHNSON,
    NOAH,
    QUEST,
    SEASON_SESSIONS,
    SESSION_2,
    TASTE_1,
    TWR,
    ask,
    build,
    made,
    make_store,
    register,
    summer,
)
from tests.unit.api.services.test_financial_aid_registration_ask_od19 import FC3, FC6, request

ASK_DAY = "2026-11-12"
ASK_AT = "2026-11-12T18:00:00.000+00:00"
OTHER_DAY = "2027-03-01"


def dated(person: int, session: int, day: str = ASK_DAY, status: int = 2) -> AttendeeDates:
    return AttendeeDates(person, JOHNSON, session, status, f"{day} 00:00:00.000Z", f"{day} 19:00:00.000Z")


def run(
    fa_rows: list[FaRow], attendees: list[AttendeeDates], history: list[AskHistoryRow], **kw: Any
) -> RegistrationAskResult:
    return registration_ask_additions(
        YEAR,
        fa_rows=fa_rows,
        sessions=SEASON_SESSIONS,
        attendees=attendees,
        history=history,
        additions=kw.get("additions", []),
        requests=kw.get("requests", []),
    )


def bmitzvah_form(person: int) -> FaRow:
    return fa_row(person, JOHNSON, tbm="B*Mitzvah", tbm_ask=2000.0, total_gross_income=85000.0)


def fc_form(person: int, text: str = "Family Camp 3") -> FaRow:
    return fa_row(person, JOHNSON, fc=text, fc_ask=900.0, total_gross_income=85000.0)


def camper_asker(person: int, amount: float = 1500.0, **form: Any) -> FaRow:
    """The camper's own mirror row with the camper registration ask, both pairs as the sync writes them."""
    return fa_row(
        person, JOHNSON, interest=True, registration_ask=amount, camper_interest=True, camper_ask=amount, **form
    )


def nothing(result: RegistrationAskResult) -> bool:
    return result == RegistrationAskResult()


# == The rule: a sibling's form files nothing for a camper ================================================================


@pytest.mark.parametrize(
    "session",
    [
        pytest.param(QUEST, id="mateo-quest"),
        pytest.param(TWR, id="mia-twr"),
        pytest.param(TASTE_1, id="noah-taste-1"),
    ],
)
def test_a_siblings_summer_form_makes_no_request_from_a_campers_own_amount(session: int) -> None:
    """Mateo's and Mia's preview cases: their own registration amount plus a SIBLING's summer form made a request. Now
    the camper has no summer form of their own, so the amount is only a signal: no request, and nothing to explain."""
    result = run(
        [summer(EMMA, JOHNSON, "Session 2")],
        [dated(EMMA, SESSION_2, OTHER_DAY), dated(NOAH, session)],
        [AskHistoryRow(NOAH, 900.0, ASK_AT)],
        requests=[request(EMMA, SESSION_2)],
    )
    assert nothing(result)


def test_noahs_amount_beside_his_sisters_summer_form_and_an_unfiled_family_camp_makes_nothing() -> None:
    """Noah's preview case: his sister filed summer, he entered $1,500 at Taste of Camp 1's registration and is also in
    Family Camp 3, which nobody filed. No request (and not a silent $1,500 Taste of Camp 1 one), nothing unclear."""
    result = run(
        [summer(EMMA, JOHNSON, "Session 2")],
        [dated(EMMA, SESSION_2, OTHER_DAY), dated(NOAH, TASTE_1), dated(NOAH, FC3, OTHER_DAY)],
        [AskHistoryRow(NOAH, 1500.0, ASK_AT)],
        requests=[request(EMMA, SESSION_2)],
    )
    assert nothing(result)


def test_a_siblings_bmitzvah_form_makes_no_bmitzvah_request() -> None:
    result = run(
        [bmitzvah_form(EMMA)],
        [dated(EMMA, BMITZVAH, OTHER_DAY), dated(NOAH, BMITZVAH)],
        [AskHistoryRow(NOAH, 5000.0, ASK_AT)],
    )
    assert nothing(result)


def test_the_campers_own_summer_row_files_summer_for_them() -> None:
    """The same shape as Mateo's, with Noah's own row answering the summer question: his amount makes the request."""
    result = run(
        [summer(EMMA, JOHNSON, "Session 2"), summer(NOAH, JOHNSON, "Session 2")],
        [dated(EMMA, SESSION_2, OTHER_DAY), dated(NOAH, SESSION_2, OTHER_DAY), dated(NOAH, QUEST)],
        [AskHistoryRow(NOAH, 900.0, ASK_AT)],
        requests=[request(EMMA, SESSION_2), request(NOAH, SESSION_2)],
    )
    assert [(a.person_cm_id, a.session_cm_id, a.program_key, a.ask) for a in result.additions] == [
        (NOAH, QUEST, "summer", 900.0)
    ]


def test_family_camp_stays_filed_per_household() -> None:
    """The Family Camp answer sits on Emma's row; Noah's amount typed at Family Camp 6's registration still makes the
    FAMILY's request there (person 0), as before: Family Camp is the household's request."""
    result = run(
        [fc_form(EMMA)],
        [dated(EMMA, FC3, OTHER_DAY), dated(NOAH, FC3, OTHER_DAY), dated(NOAH, FC6)],
        [AskHistoryRow(NOAH, 1200.0, ASK_AT)],
        requests=[request(0, FC3, program="family_camp")],
    )
    assert [(a.household_cm_id, a.person_cm_id, a.session_cm_id, a.program_key, a.ask) for a in result.additions] == [
        (JOHNSON, 0, FC6, "family_camp", 1200.0)
    ]


# == The rule: the "two or more open registrations" check counts only filed buckets ======================================


def test_an_unfiled_family_camp_registration_no_longer_makes_a_summer_ask_ambiguous() -> None:
    """Emma's own summer form is on Session 2 (its request holds it). She is also in Taste of Camp 1 (open) and in
    Family Camp 3, which nobody filed. Only her filed summer bucket counts: one open registration, so her amount, typed
    at Taste of Camp 1's registration, makes that request."""
    result = run(
        [summer(EMMA, JOHNSON, "Session 2")],
        [dated(EMMA, SESSION_2, "2026-10-01"), dated(EMMA, TASTE_1), dated(EMMA, FC3, OTHER_DAY)],
        [AskHistoryRow(EMMA, 1500.0, ASK_AT)],
        requests=[request(EMMA, SESSION_2)],
    )
    assert [(a.person_cm_id, a.session_cm_id, a.ask) for a in result.additions] == [(EMMA, TASTE_1, 1500.0)]
    assert (result.ambiguous, result.unattributed) == ((), ())


def test_an_unfiled_registration_the_same_day_still_leaves_the_ask_unclear() -> None:
    """Conservative, as for a held registration the same day: the amount was typed the day she registered for both
    Taste of Camp 1 and the unfiled Family Camp 3, so which one it was for is a guess. No request; it is unclear."""
    result = run(
        [summer(EMMA, JOHNSON, "Session 2")],
        [dated(EMMA, SESSION_2, "2026-10-01"), dated(EMMA, TASTE_1), dated(EMMA, FC3)],
        [AskHistoryRow(EMMA, 1500.0, ASK_AT)],
        requests=[request(EMMA, SESSION_2)],
    )
    assert result.additions == ()
    assert [(f.person_cm_id, f.session_cm_id) for f in result.ambiguous] == [(EMMA, TASTE_1)]


# == Intake's build ==========================================================================================================


@pytest.mark.asyncio
async def test_avas_own_summer_form_still_makes_the_request_from_registration_on_another_summer_session() -> None:
    """Ava's case: her own form names Session 2, and the amount she entered at Taste of Camp 1's registration makes
    that session's request "from registration"."""
    store = make_store()
    store.fa_rows = [summer(EMMA, JOHNSON, "Session 2")]
    register(store, EMMA, JOHNSON, SESSION_2, day="2026-10-01")
    register(store, EMMA, JOHNSON, TASTE_1, day=ASK_DAY)
    ask(store, EMMA, 1500.0, ASK_AT)
    await build(store)
    assert made(store) == [(EMMA, TASTE_1, "summer", 1500.0)]


@pytest.mark.asyncio
@pytest.mark.parametrize("session", [pytest.param(QUEST, id="mateo"), pytest.param(TWR, id="mia")])
async def test_intake_makes_no_request_from_a_campers_amount_beside_a_siblings_form(session: int) -> None:
    store = make_store()
    store.fa_rows = [summer(EMMA, JOHNSON, "Session 2"), camper_asker(NOAH, 900.0)]
    register(store, EMMA, JOHNSON, SESSION_2, day=OTHER_DAY)
    register(store, NOAH, JOHNSON, session, day=ASK_DAY)
    ask(store, NOAH, 900.0, ASK_AT)
    report = await build(store)
    assert made(store) == []
    assert (report.registration_ask_ambiguous, report.registration_ask_unattributed) == (0, 0)


# == Form intake ===============================================================================================================


def _noah_store() -> FakeAidStore:
    """Noah's preview case: his sister Emma's own form files summer; Noah entered $1,500 at Taste of Camp 1's
    registration and is also in Family Camp 3, which nobody filed."""
    store = make_store()
    store.fa_rows = [summer(EMMA, JOHNSON, "Session 2"), camper_asker(NOAH, 1500.0)]
    register(store, EMMA, JOHNSON, SESSION_2, day=OTHER_DAY)
    register(store, NOAH, JOHNSON, TASTE_1, day=ASK_DAY)
    register(store, NOAH, JOHNSON, FC3, day=OTHER_DAY)
    ask(store, NOAH, 1500.0, ASK_AT)
    return store


async def rows_of(store: FakeAidStore) -> dict[int, FormIntakeRowOut]:
    await build(store)
    out = await FormIntakeService(store).forms(YEAR)
    return {r.person_cm_id: r for r in out.rows if r.household_cm_id == JOHNSON}


@pytest.mark.asyncio
async def test_noah_is_registration_ask_only_for_summer_and_family_camp_with_nothing_to_look_at() -> None:
    noah = (await rows_of(_noah_store()))[NOAH]
    assert (noah.registration_only, noah.registration_only_programs, noah.why_not) == (
        True,
        ["summer", "family_camp"],
        "registration_only",
    )
    assert (noah.needs_look, noah.look_reasons, noah.became) == (False, [], [])
    # The gap is still there to add a request to by hand; it just needs no look.
    assert ([g.session_cm_id for g in noah.gap_sessions], noah.can_add) == ([TASTE_1], True)


@pytest.mark.asyncio
async def test_noah_is_counted_on_registration_ask_only_and_not_on_today_or_the_requests_band() -> None:
    store = _noah_store()
    await build(store)
    service = FormIntakeService(store)
    summary = await service.summary(YEAR)
    look = await service.needs_a_look(YEAR)
    assert NOAH not in {r.person_cm_id for r in look.rows}
    assert (summary.needs_look, summary.registration_only) == (0, 1)


@pytest.mark.asyncio
async def test_a_camper_with_no_own_form_gets_no_needs_a_look_for_the_bucket_even_without_an_amount() -> None:
    """A rule-made request the old sibling reading made (Quest) still shows and still asks to be checked; staff can
    cancel it. Noah's other summer session, Taste of Camp 1, is a session no form of his asked about: no look."""
    store = make_store()
    store.fa_rows = [summer(EMMA, JOHNSON, "Session 2")]
    register(store, EMMA, JOHNSON, SESSION_2, day=OTHER_DAY)
    register(store, NOAH, JOHNSON, QUEST, day=ASK_DAY)
    register(store, NOAH, JOHNSON, TASTE_1, day=OTHER_DAY)
    store.additions["recoldsibling01"] = AdditionRecord(
        id="recoldsibling01",
        year=YEAR,
        household_cm_id=JOHNSON,
        person_cm_id=NOAH,
        program_key="summer",
        session_cm_id=QUEST,
        ask=900.0,
        source=ADDITION_SOURCE_REGISTRATION_ASK,
        reason="CampMinder registration ask $900, typed 2026-11-12 at this session's registration",
        actor=REGISTRATION_ASK_ACTOR,
    )
    noah = (await rows_of(store))[NOAH]
    assert [(b.session_cm_id, b.origin, b.status) for b in noah.became] == [(QUEST, "registration_ask", "active")]
    assert noah.look_reasons == ["registration_ask_unreviewed"]
    assert [g.session_cm_id for g in noah.gap_sessions] == [TASTE_1]


@pytest.mark.asyncio
async def test_not_on_the_form_is_per_bucket() -> None:
    """Noah's own row answers nothing: summer is not on the form for him, whatever his sister filed (Family Camp is the
    family row's, never a camper's). Emma's own row answers summer, and she is in a B*Mitzvah year her row doesn't
    answer: only B*Mitzvah is not on the form for her."""
    store = _noah_store()
    register(store, EMMA, JOHNSON, BMITZVAH, day=OTHER_DAY)
    rows = await rows_of(store)
    assert rows[NOAH].not_on_form_programs == ["summer"]
    assert rows[EMMA].not_on_form_programs == ["bmitzvah"]


@pytest.mark.asyncio
async def test_a_camper_whose_own_form_covers_every_bucket_they_are_in_has_nothing_not_on_the_form() -> None:
    store = make_store()
    store.fa_rows = [summer(EMMA, JOHNSON, "Session 2")]
    register(store, EMMA, JOHNSON, SESSION_2, day=OTHER_DAY)
    emma = (await rows_of(store))[EMMA]
    assert emma.not_on_form_programs == []
    assert "not_on_form_programs" not in emma.model_dump(mode="json")
