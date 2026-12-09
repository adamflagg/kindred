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
from api.services.financial_aid_intake_gap_reviews import IntakeGapReviewService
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
        pytest.param(QUEST, id="quest"),
        pytest.param(TWR, id="twr"),
        pytest.param(TASTE_1, id="taste-1"),
    ],
)
def test_a_siblings_summer_form_makes_no_request_from_a_campers_own_amount(session: int) -> None:
    """Two preview cases: a camper's own registration amount plus a SIBLING's summer form made a request. Now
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
    """The same shape as the preview's Quest case, with Noah's own row answering the summer question: his amount makes the request."""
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
async def test_a_campers_own_summer_form_still_makes_the_request_from_registration_on_another_summer_session() -> None:
    """A preview case: the camper's own form names Session 2, and the amount entered at Taste of Camp 1's registration
    makes that session's request "from registration"."""
    store = make_store()
    store.fa_rows = [summer(EMMA, JOHNSON, "Session 2")]
    register(store, EMMA, JOHNSON, SESSION_2, day="2026-10-01")
    register(store, EMMA, JOHNSON, TASTE_1, day=ASK_DAY)
    ask(store, EMMA, 1500.0, ASK_AT)
    await build(store)
    assert made(store) == [(EMMA, TASTE_1, "summer", 1500.0)]


@pytest.mark.asyncio
@pytest.mark.parametrize("session", [pytest.param(QUEST, id="quest"), pytest.param(TWR, id="twr")])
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


# == Review (xhigh, per-camper diff) =======================================================================================

LIAM = 1000051  # Liam Garcia: a camper CampMinder links to no household


@pytest.mark.asyncio
async def test_a_camper_with_no_household_still_needs_a_look_for_their_own_forms_session() -> None:
    """The no-household row is staff's cue to fix the household in CampMinder (why no_household). Filings are keyed by
    household, so per-camper filing must not quietly drop its gap from Needs a look, as 2026 never did."""
    store = make_store()
    store.fa_rows = [fa_row(LIAM, 0, summer="Session 2", summer_ask=3000.0, total_gross_income=85000.0)]
    register(store, LIAM, 0, SESSION_2, day=OTHER_DAY)
    await build(store)
    liam = next(r for r in (await FormIntakeService(store).forms(YEAR)).rows if r.person_cm_id == LIAM)
    assert (liam.why_not, liam.needs_look) == ("no_household", True)
    assert liam.look_reasons == ["enrolled_no_request"]


@pytest.mark.asyncio
async def test_only_a_gap_in_a_bucket_the_campers_own_form_covers_is_marked_as_needing_a_look() -> None:
    """Noah's own row answers summer (Session 2); Emma's answers B*Mitzvah. His Taste of Camp 1 needs a look, his
    B*Mitzvah does not (no form of his own covers it): What to do, the amber chip and Mark Reviewed read the flag."""
    store = make_store()
    store.fa_rows = [summer(NOAH, JOHNSON, "Session 2"), bmitzvah_form(EMMA)]
    register(store, EMMA, JOHNSON, BMITZVAH, day=OTHER_DAY)
    register(store, NOAH, JOHNSON, SESSION_2, day=OTHER_DAY)
    register(store, NOAH, JOHNSON, TASTE_1, day=OTHER_DAY)
    register(store, NOAH, JOHNSON, BMITZVAH, day=OTHER_DAY)
    noah = (await rows_of(store))[NOAH]
    assert {g.session_cm_id: g.needs_look for g in noah.gap_sessions} == {TASTE_1: True, BMITZVAH: False}
    assert noah.look_reasons == ["enrolled_no_request"]
    dumped = {g["session_cm_id"]: g for g in noah.model_dump(mode="json")["gap_sessions"]}
    # A look gap serializes as before (the flag left out); only a gap that needs no look carries it.
    assert ("needs_look" in dumped[TASTE_1], dumped[BMITZVAH].get("needs_look")) == (False, False)


@pytest.mark.asyncio
async def test_a_family_camp_household_row_never_reads_another_households_registration_ask_reason() -> None:
    """Pre-existing: the registration-ask facts for a Family Camp weekend were matched on person 0 alone, so the
    Johnsons' differing asks for Family Camp 6 explained the Chens' gap there too."""
    chen, olivia = 1000002, 1000021
    store = make_store()
    store.fa_rows = [fc_form(EMMA), fa_row(olivia, chen, fc="Family Camp 3", fc_ask=900.0, total_gross_income=85000.0)]
    for person in (EMMA, NOAH):
        register(store, person, JOHNSON, FC3, day="2026-10-01")
        register(store, person, JOHNSON, FC6, day=OTHER_DAY)
    register(store, olivia, chen, FC3, day="2026-10-01")
    register(store, olivia, chen, FC6, day=OTHER_DAY)
    ask(store, EMMA, 1200.0, "2027-03-01T18:00:00.000+00:00")
    ask(store, NOAH, 800.0, "2027-03-01T18:05:00.000+00:00")
    await build(store)
    rows = {(r.household_cm_id, r.person_cm_id): r for r in (await FormIntakeService(store).forms(YEAR)).rows}
    assert (rows[(JOHNSON, 0)].why_not, rows[(JOHNSON, 0)].why_not_detail) == (
        "registration_ask_ambiguous",
        "family_asks_differ",
    )
    assert (rows[(chen, 0)].why_not, rows[(chen, 0)].why_not_detail) == ("enrolled_no_request", None)


@pytest.mark.asyncio
async def test_a_gap_marked_while_no_form_of_theirs_covered_it_needs_a_look_once_their_own_form_does() -> None:
    """A Mark Reviewed stamped on a gap that needed no look (no form of the camper's own covered its bucket) must not
    hide it once their own form covers the bucket: the filing is one of the facts the mark holds."""
    store = make_store()
    store.fa_rows = [bmitzvah_form(NOAH)]
    register(store, NOAH, JOHNSON, BMITZVAH, day=OTHER_DAY)
    register(store, NOAH, JOHNSON, TASTE_1, day=OTHER_DAY)
    register(store, NOAH, JOHNSON, QUEST, day=OTHER_DAY)
    await build(store)
    await IntakeGapReviewService(store).review(YEAR, JOHNSON, NOAH, [TASTE_1], "registrar@example.com")
    before = (await rows_of(store))[NOAH]
    assert {g.session_cm_id: (g.reviewed, g.needs_look) for g in before.gap_sessions}[TASTE_1] == (True, False)
    store.fa_rows = [fa_row(NOAH, JOHNSON, tbm="B*Mitzvah", tbm_ask=2000.0, summer="Quest", summer_ask=3000.0)]
    after = (await rows_of(store))[NOAH]
    assert {g.session_cm_id: (g.reviewed, g.needs_look) for g in after.gap_sessions}[TASTE_1] == (False, True)
    assert "enrolled_no_request" in after.look_reasons


@pytest.mark.asyncio
async def test_not_on_the_form_names_a_waitlisted_kind_their_amount_is_registration_ask_only_for() -> None:
    """Emma's own row answers B*Mitzvah; she is waitlisted for Session 2 and entered an amount at registration. The
    amount shows on the cell, so the cell names the kind it has no form for."""
    store = make_store()
    store.fa_rows = [camper_asker(EMMA, tbm="B*Mitzvah", tbm_ask=2000.0, total_gross_income=85000.0)]
    register(store, EMMA, JOHNSON, BMITZVAH, day=OTHER_DAY)
    register(store, EMMA, JOHNSON, SESSION_2, day=OTHER_DAY, status=8)
    emma = (await rows_of(store))[EMMA]
    assert (emma.registration_only_programs, emma.not_on_form_programs) == (["summer"], ["summer"])


# == "On the family's form" (owner 2026-12-09, "reword the family's form piece") ==========================================


def _family_camp_kid_store() -> FakeAidStore:
    """The 2026 shape (37 people): the household's Family Camp answer sits on Emma's row; Noah, at Family Camp 3 too,
    answers nothing on his own but typed an amount at registration, so he has a row of his own."""
    store = make_store()
    store.fa_rows = [fc_form(EMMA), camper_asker(NOAH, 1200.0)]
    register(store, EMMA, JOHNSON, FC3, day=OTHER_DAY)
    register(store, NOAH, JOHNSON, FC3, day=OTHER_DAY)
    return store


@pytest.mark.asyncio
async def test_a_family_camp_camper_whose_household_filed_family_camp_is_on_the_familys_form() -> None:
    """Family Camp is the family's, so Noah's row reads "On the family's form", not "Not on the form"."""
    noah = (await rows_of(_family_camp_kid_store()))[NOAH]
    assert (noah.answers, noah.on_family_form, noah.not_on_form_programs) == ([], True, [])
    assert noah.model_dump(mode="json")["on_family_form"] is True


@pytest.mark.asyncio
async def test_a_family_camp_camper_also_in_summer_is_on_the_familys_form_and_not_on_the_form_for_summer() -> None:
    store = _family_camp_kid_store()
    register(store, NOAH, JOHNSON, TASTE_1, day=OTHER_DAY)
    noah = (await rows_of(store))[NOAH]
    assert (noah.on_family_form, noah.not_on_form_programs) == (True, ["summer"])


@pytest.mark.asyncio
async def test_a_summer_sibling_or_an_unfiled_family_camp_weekend_is_not_on_the_familys_form() -> None:
    """Noah's preview case: his sister's summer form, and Family Camp 3 that nobody filed. He keeps "Not on the form",
    and the field stays out of the JSON, so his row serializes as before."""
    rows = await rows_of(_noah_store())
    assert rows[NOAH].on_family_form is False
    assert "on_family_form" not in rows[NOAH].model_dump(mode="json")
    assert rows[EMMA].on_family_form is False


@pytest.mark.asyncio
async def test_the_family_camp_household_row_is_never_marked_on_the_familys_form() -> None:
    """The household row carries the Family Camp answer itself."""
    store = _family_camp_kid_store()
    await build(store)
    rows = {(r.household_cm_id, r.person_cm_id): r for r in (await FormIntakeService(store).forms(YEAR)).rows}
    assert rows[(JOHNSON, 0)].on_family_form is False
