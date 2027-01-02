"""A session Manage > Registration marked cancelled, in Camperships (owner, 377): staff choose it nowhere and no new
request lands on it, a request already on it stays where it is, held, until staff cancel or move it, and aid CampMinder
posted there keeps counting. Fictional families only."""

from __future__ import annotations

from collections.abc import Collection
from dataclasses import replace
from datetime import UTC, datetime
from types import SimpleNamespace

import pytest

from api.dependencies import development_history_cache
from api.services.financial_aid_casework_service import CaseworkValidationError, FinancialAidCaseworkService
from api.services.financial_aid_decisions_service import _candidates
from api.services.financial_aid_development_repository import DevelopmentRepository
from api.services.financial_aid_form_intake import FormIntakeService
from api.services.financial_aid_google_form import response_session
from api.services.financial_aid_intake_repository import FinancialAidIntakeRepository
from api.services.financial_aid_intake_types import STATUS_ACTIVE, STATUS_UNMATCHED, SessionRow
from api.services.financial_aid_past_seasons_service import FamilyRows, RegistrationRow
from api.services.financial_aid_session_resolver import resolve_session, session_named_by
from api.services.season_facts_repository import SeasonFactsRepository
from tests.unit.api.services.financial_aid_fakes import SESSIONS, YEAR, FakeAidStore, fa_row
from tests.unit.api.services.pb_recording import RecordingPb
from tests.unit.api.services.test_financial_aid_form_intake import _d170_store
from tests.unit.api.services.test_financial_aid_form_request_campminder_cancelled import FC3, _form_request, _row
from tests.unit.api.services.test_financial_aid_past_seasons_service import (
    FC4,
    PILAR,
    FakeReads,
    fee,
    person,
    posting,
    read,
    season_of,
    session,
)
from tests.unit.api.services.test_financial_aid_past_seasons_service import SESSIONS as PAST_SESSIONS
from tests.unit.api.services.test_financial_aid_registration_ask import (
    EMMA,
    JOHNSON,
    NOAH,
    SESSION_2,
    STARTER_1,
    build,
    make_store,
    register,
    summer,
)

FC6 = 1000202
MARKED = "2027-02-01 20:00:00.000Z"


def cancel(store: FakeAidStore, *session_cm_ids: int) -> None:
    store.sessions = _cancelled(store.sessions, session_cm_ids)


def _cancelled(sessions: Collection[SessionRow], off: Collection[int]) -> list[SessionRow]:
    return [replace(s, cancelled=s.cm_id in off) for s in sessions]


# -- what is read ------------------------------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_the_mark_reaches_pricing_and_every_session_lookup() -> None:
    sessions = [
        SimpleNamespace(id="a", cm_id=1000101, name="Session 2", session_type="main", cancelled_at=MARKED),
        SimpleNamespace(id="b", cm_id=1000104, name="Starter Camp 1", session_type="main", cancelled_at=""),
    ]
    pb = RecordingPb({"camp_sessions": sessions})
    assert (await SeasonFactsRepository(pb).fetch(YEAR)).cancelled == {1000101: datetime(2027, 2, 1, 20, tzinfo=UTC)}
    rows = await FinancialAidIntakeRepository(pb).fetch_sessions(YEAR)
    assert {r.cm_id: r.cancelled for r in rows} == {1000101: True, 1000104: False}


# -- where a request goes ----------------------------------------------------------------------------------------------


def test_an_answer_never_lands_on_a_cancelled_session() -> None:
    sessions = _cancelled(SESSIONS, {SESSION_2})
    both = frozenset({SESSION_2, STARTER_1})
    assert resolve_session("Session 2", "summer", SESSIONS, both, year=YEAR).session_cm_id == SESSION_2
    found = resolve_session("Session 2", "summer", sessions, both, year=YEAR)
    assert (found.session_cm_id, found.candidates) == (STARTER_1, (STARTER_1,))
    assert session_named_by("Session 2", "summer", sessions) == SESSION_2  # what the family wrote


def test_an_adult_form_that_chose_a_cancelled_weekend_looks_at_the_others() -> None:
    sessions = _cancelled(SESSIONS, {FC3})
    found = response_session(YEAR, "family_camp", "Family Camp 3", FC3, sessions, frozenset({FC3, FC6}))
    assert found.session_cm_id == FC6


@pytest.mark.asyncio
async def test_a_new_form_for_a_cancelled_session_makes_a_request_staff_see_with_no_session() -> None:
    store = make_store()
    store.fa_rows = [summer(EMMA, JOHNSON, "Session 2", 2500.0)]
    register(store, EMMA, JOHNSON, SESSION_2, day="2026-10-05")
    cancel(store, SESSION_2)
    await build(store)
    request = _form_request(store)
    assert (request.session_cm_id, request.status) == (0, STATUS_UNMATCHED)


@pytest.mark.asyncio
@pytest.mark.parametrize("also_in", [(), (STARTER_1,)])
async def test_a_request_already_there_stays_there(also_in: tuple[int, ...]) -> None:
    """Also for a camper enrolled in a second session: an award already decided never moves by itself."""
    store = make_store()
    store.fa_rows = [summer(EMMA, JOHNSON, "Session 2", 2500.0)]
    register(store, EMMA, JOHNSON, SESSION_2, day="2026-10-05")
    for other in also_in:
        register(store, EMMA, JOHNSON, other, day="2026-10-05")
    await build(store)
    before = _form_request(store)
    assert before.session_cm_id == SESSION_2
    cancel(store, SESSION_2)
    await build(store)
    assert _form_request(store) == before


@pytest.mark.asyncio
async def test_a_camper_campminder_moved_to_another_session_takes_the_request_along() -> None:
    store = make_store()
    store.fa_rows = [summer(EMMA, JOHNSON, "Session 2", 2500.0)]
    register(store, EMMA, JOHNSON, SESSION_2, day="2026-10-05")
    await build(store)
    cancel(store, SESSION_2)
    store.attendees.clear()
    register(store, EMMA, JOHNSON, STARTER_1, day="2027-02-05")
    await build(store)
    request = _form_request(store)
    assert (request.session_cm_id, request.status) == (STARTER_1, STATUS_ACTIVE)


@pytest.mark.asyncio
async def test_a_family_request_already_there_stays_there() -> None:
    store = make_store()
    store.fa_rows = [fa_row(EMMA, JOHNSON, fc="Family Camp 3", fc_ask=1000.0, total_gross_income=85000.0)]
    register(store, EMMA, JOHNSON, FC3, day="2026-10-01")
    register(store, NOAH, JOHNSON, FC6, day="2026-10-01")
    await build(store)
    cancel(store, FC3)
    await build(store)
    (request,) = [r for r in store.requests.values() if r.person_cm_id == 0]
    assert (request.session_cm_id, request.status) == (FC3, STATUS_ACTIVE)


# -- what staff can choose ---------------------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_staff_cannot_settle_or_add_a_request_on_a_cancelled_session() -> None:
    store = make_store()
    store.fa_rows = [summer(EMMA, JOHNSON, "Session 2", 2500.0)]
    register(store, EMMA, JOHNSON, SESSION_2, day="2026-10-05")
    register(store, EMMA, JOHNSON, STARTER_1, day="2026-10-05")
    await build(store)
    cancel(store, STARTER_1)
    casework = FinancialAidCaseworkService(store)
    with pytest.raises(CaseworkValidationError, match="that session was cancelled"):
        await casework.resolve_session(_form_request(store).id, STARTER_1, "Family moved", "registrar@example.com")
    with pytest.raises(CaseworkValidationError, match="that session was cancelled"):
        await casework.add_request(YEAR, JOHNSON, EMMA, STARTER_1, 600.0, "Second program", "registrar@example.com")


@pytest.mark.asyncio
async def test_a_session_cancelled_since_the_last_intake_is_no_choice_for_an_unsettled_request() -> None:
    store = make_store()
    store.fa_rows = [summer(EMMA, JOHNSON, "Not sure yet", 2500.0)]
    register(store, EMMA, JOHNSON, SESSION_2, day="2026-10-05")
    register(store, EMMA, JOHNSON, STARTER_1, day="2026-10-05")
    await build(store)
    request = _form_request(store)
    (became,) = (await _row(store, EMMA)).became
    assert sorted(became.candidate_session_cm_ids) == [SESSION_2, STARTER_1]
    cancel(store, STARTER_1)
    (became,) = (await _row(store, EMMA)).became
    assert became.candidate_session_cm_ids == [SESSION_2]
    offered = _candidates(request, {s.cm_id: s for s in store.sessions})
    assert [c.session_cm_id for c in offered] == [SESSION_2]


@pytest.mark.asyncio
async def test_form_intake_asks_for_no_request_on_a_cancelled_session_and_keeps_the_family() -> None:
    store = make_store()
    store.fa_rows = [summer(EMMA, JOHNSON, "Session 2", 2500.0)]
    register(store, EMMA, JOHNSON, SESSION_2, day="2026-10-05")
    register(store, EMMA, JOHNSON, STARTER_1, day="2026-10-05")
    await build(store)
    assert [g.session_cm_id for g in (await _row(store, EMMA)).gap_sessions] == [STARTER_1]
    cancel(store, STARTER_1)
    emma = await _row(store, EMMA)
    assert (emma.gap_sessions, emma.enrolled_session_cm_ids) == ([], [SESSION_2])


@pytest.mark.asyncio
async def test_form_intake_reads_a_request_already_there_as_it_did() -> None:
    """The request still stands and Requests says why it waits, so the row neither loses the session nor says the
    camper left it."""
    store = make_store()
    store.fa_rows = [summer(EMMA, JOHNSON, "Session 2", 2500.0)]
    register(store, EMMA, JOHNSON, SESSION_2, day="2026-10-05")
    await build(store)
    before = (await FormIntakeService(store).forms(YEAR)).rows
    cancel(store, SESSION_2)
    await build(store)
    assert (await FormIntakeService(store).forms(YEAR)).rows == before


@pytest.mark.asyncio
async def test_aid_campminder_posted_there_still_gets_its_request() -> None:
    """ "If it didn't get refunded we should reflect it": the money still asks for a look, and its request, its Round 1
    the posted money, can be added."""
    store = await _d170_store()  # Riley: $2,300 on Starter Camp 1, no request
    (line, _) = (await FormIntakeService(store).aid_on_no_request(YEAR)).lines
    riley, sam = line.person_cm_id, line.household_cm_id
    before = await _row(store, riley, sam)
    cancel(store, STARTER_1)
    row = await _row(store, riley, sam)
    assert (row.can_add, row.look_reasons) == (True, before.look_reasons)
    assert [(g.session_cm_id, g.campminder_amount) for g in row.gap_sessions] == [(STARTER_1, 2300.0)]
    added = await FinancialAidCaseworkService(store).add_request(
        YEAR, sam, riley, STARTER_1, 2300.0, "Not refunded", "registrar@example.com", round1_campminder=2300.0
    )
    assert added.request.session_cm_id == STARTER_1
    await build(store)
    assert [r.status for r in store.requests.values() if r.person_cm_id == riley] == [STATUS_ACTIVE]


# -- a cancelled session is no season at camp --------------------------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.parametrize("billed", [0, 700002])
async def test_a_cancelled_sessions_sign_up_is_no_stay_and_its_bill_is_never_anothers_price(billed: int) -> None:
    """Signed up for the session that was cancelled and for one that ran; one bill, which may name no session."""
    other = 700009
    marked = [
        SimpleNamespace(**{**vars(s), "cancelled_at": MARKED if (s.year, s.cm_id) == (2025, 700002) else ""})
        for s in [session(2025, other, "Session 3", "main", 3), *PAST_SESSIONS]
    ]
    rows = FamilyRows(
        registrations=[RegistrationRow(2025, PILAR, 700002), RegistrationRow(2025, PILAR, other)],
        fees=[fee(2025, 6480, person=PILAR, session_cm_id=billed, text="Session 2")],
    )
    people = [person(y) for y in range(2022, 2028)]
    reads = FakeReads([posting(2025, 300, "summer", person=PILAR)], people, rows, sessions_=marked)
    (pilar,) = season_of(await read(reads), 2025, "summer").campers
    assert [(s.session_cm_id, s.price) for s in pilar.sessions] == [(other, None)]


@pytest.mark.asyncio
async def test_development_never_counts_a_cancelled_session_as_an_earlier_season_and_marks_this_seasons() -> None:
    def row(rid: str, year: int, mark: str) -> SimpleNamespace:
        session = SimpleNamespace(cm_id=SESSION_2, session_type="main", start_date=f"{year}-06-20", cancelled_at=mark)
        at = SimpleNamespace(household_id=JOHNSON)
        return SimpleNamespace(
            id=rid, person_id=EMMA, status_id=2, year=year, expand={"session": session, "person": at}
        )

    def repo(mark: str) -> DevelopmentRepository:
        return DevelopmentRepository(RecordingPb({"attendees": [row("a", 2018, mark)]}))

    assert [r.year for r in await repo("").earlier_attendance(2019, {EMMA}, set())] == [2018]
    development_history_cache.invalidate_all()
    assert await repo(MARKED).earlier_attendance(2019, {EMMA}, set()) == []
    development_history_cache.invalidate_all()
    assert [r.session_cancelled for r in await repo("").attendances(2018)] == [False]
    assert [r.session_cancelled for r in await repo(MARKED).attendances(2018)] == [True]


@pytest.mark.asyncio
async def test_a_weekend_cancelled_in_a_past_season_is_no_visit_and_its_aid_still_shows() -> None:
    def sessions(mark: str) -> list[SimpleNamespace]:
        return [
            SimpleNamespace(**{**vars(s), "cancelled_at": mark if (s.year, s.cm_id) == (2025, FC4) else ""})
            for s in PAST_SESSIONS
        ]

    rows = FamilyRows(fees=[fee(2025, 900, person=0, session_cm_id=FC4, text="Family Camp 4 - Adult")])
    people = [person(y) for y in range(2022, 2028)]

    async def season(mark: str) -> tuple[int, float | None]:
        reads = FakeReads([posting(2025, 300, "family_camp")], people, rows, sessions_=sessions(mark))
        got = season_of(await read(reads), 2025, "family_camp")
        return len(got.campers), got.totals.camp if got.totals is not None else None

    ran, cancelled = await season(""), await season(MARKED)
    assert ran == (1, 300.0)
    assert cancelled == (0, 300.0)


@pytest.mark.asyncio
async def test_a_cancelled_weekends_bill_is_never_shown_as_another_weekends_price() -> None:
    """Billed for the weekend that was cancelled, moved to one nobody billed: that one's price stays unknown."""
    other = 800006
    weekends = [session(2025, other, "Family Camp 6: Autumn", "family", 3), *PAST_SESSIONS]
    marked = [
        SimpleNamespace(**{**vars(s), "cancelled_at": MARKED if (s.year, s.cm_id) == (2025, FC4) else ""})
        for s in weekends
    ]
    rows = FamilyRows(
        registrations=[RegistrationRow(2025, PILAR, other)],
        fees=[fee(2025, 900, person=0, session_cm_id=0, text="Family Camp 4 - Adult")],
    )
    people = [person(y) for y in range(2022, 2028)]
    reads = FakeReads([posting(2025, 300, "family_camp")], people, rows, sessions_=marked)
    (family,) = season_of(await read(reads), 2025, "family_camp").campers
    assert [(s.session_cm_id, s.price) for s in family.sessions] == [(other, None)]


@pytest.mark.asyncio
async def test_a_cancelled_weekend_an_adult_was_billed_for_by_its_adult_reg_session_is_no_visit() -> None:
    adults = session(2025, 800014, "Adult Registration 4", "family_adult", 3, parent=FC4)
    marked = [
        SimpleNamespace(
            **{**vars(s), "cancelled_at": MARKED if (s.year, s.cm_id) in {(2025, FC4), (2025, 800014)} else ""}
        )
        for s in [*PAST_SESSIONS, adults]
    ]
    rows = FamilyRows(fees=[fee(2025, 450, person=0, session_cm_id=800014, text="Adult Fee")])
    people = [person(y) for y in range(2022, 2028)]
    reads = FakeReads([posting(2025, 300, "family_camp")], people, rows, sessions_=marked)
    assert season_of(await read(reads), 2025, "family_camp").campers == []


@pytest.mark.asyncio
async def test_a_weekend_made_again_under_the_cancelled_ones_name_keeps_its_bill() -> None:
    again = session(2025, 800005, "Family Camp 4: Labor Day Weekend", "family", 3)
    marked = [
        SimpleNamespace(**{**vars(s), "cancelled_at": MARKED if (s.year, s.cm_id) == (2025, FC4) else ""})
        for s in [again, *PAST_SESSIONS]
    ]
    rows = FamilyRows(fees=[fee(2025, 900, person=0, session_cm_id=0, text="Family Camp 4 - Adult")])
    people = [person(y) for y in range(2022, 2028)]
    reads = FakeReads([posting(2025, 300, "family_camp")], people, rows, sessions_=marked)
    (family,) = season_of(await read(reads), 2025, "family_camp").campers
    assert [(s.session_cm_id, s.price) for s in family.sessions] == [(800005, 900.0)]
