"""An Adult Reg session's aid follows its Family Camp weekend (one rule: financial_aid_session_resolver.counted_session).

Adult-only Family Camp guests register in "Adult Reg: Family Camp N" (session type `family_adult`), and intake puts
their request on Family Camp N, the session its parent_id names (owner ruling 2026-10-14). Everything that then asks
"is this registration, or this CampMinder aid, for that request?" has to read the same weekend: whether CampMinder
cancelled the request, whether the row left its session, and whether posted aid is on a request. An unpaired Adult Reg
session (parent 0) names no weekend and stays itself. Fictional people and generic sessions only."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, date, datetime
from decimal import Decimal
from types import SimpleNamespace
from typing import Any

import pytest

from api.schemas.financial_aid_form_intake import FormIntakeRowOut
from api.services.financial_aid_campminder_money import (
    D170Reads,
    aid_on_no_request_lines,
    aid_on_request,
    family_camp_sessions,
)
from api.services.financial_aid_cancellations import (
    Cancellation,
    EnrollmentState,
    cancellations_by_request,
    cancelled_days,
    first_cancelled_on,
)
from api.services.financial_aid_decisions_repository import FinancialAidDecisionsRepository
from api.services.financial_aid_form_intake import FormIntakeService
from api.services.financial_aid_household import build_request_specs
from api.services.financial_aid_intake_service import FinancialAidIntakeService
from api.services.financial_aid_intake_types import (
    STATUS_ACTIVE,
    STATUS_UNMATCHED,
    STATUS_WITHDRAWN,
    AttendeeRow,
    RequestRecord,
    SessionRow,
)
from api.services.financial_aid_reconciliation import CampLine, build_ledger, placeable
from tests.unit.api.services.decisions_fakes import (
    EMMA,
    FakeDecisionsStore,
    log_seeded,
    seed_line,
    seed_override,
    seed_request,
    who_pays_tables,
)
from tests.unit.api.services.financial_aid_fakes import YEAR, FakeAidStore, fa_row
from tests.unit.api.services.financial_aid_gform_fakes import (
    ADULT_REG_6,
    FAMILY_CAMP_6,
    GFORM_SESSIONS,
    GRACE,
    GRACE_HOUSEHOLD,
    form_response,
    gform_store,
)
from tests.unit.api.services.pb_recording import RecordingPb
from tests.unit.api.services.test_financial_aid_decisions_ledger import _past_service
from tests.unit.api.services.test_financial_aid_form_intake_b3 import _dated_status
from tests.unit.api.services.test_financial_aid_registration_ask import register

FAMILY_CAMP_3 = 1000201
ALONE = 1000299  # an Adult Reg session paired with no weekend
SESSIONS = (*GFORM_SESSIONS, SessionRow(ALONE, "Adult Reg: Prospective Weekend", "family_adult", "2027-04-10"))
BY_ID = {s.cm_id: s for s in SESSIONS}
MAR2, MAR5 = date(2027, 3, 2), date(2027, 3, 5)
OLIVIA = 1000102  # Grace's partner, same household


def _request(*, person: int = GRACE, session: int = FAMILY_CAMP_6, program: str = "family_camp") -> RequestRecord:
    return RequestRecord(
        id="reqgrace0000001",
        year=YEAR,
        application_id="appgrace0000001",
        household_cm_id=GRACE_HOUSEHOLD,
        person_cm_id=person,
        session_cm_id=session,
        program_key=program,
        program_option_text="",
        program_option_key=f"gform:{FAMILY_CAMP_6}",
        session_resolution="enrollment" if session else "unmatched",
        ask=500.0,
        headcount_non_infant=0,
        headcount_infant=0,
        headcount_source="",
        status=STATUS_ACTIVE if session else STATUS_UNMATCHED,
        duplicate_of="",
    )


def _state(session: int, status: int, on: date | None = MAR2, *, person: int = GRACE) -> EnrollmentState:
    return EnrollmentState(person, GRACE_HOUSEHOLD, session, status, on)


def _cancelled(request: RequestRecord, *states: EnrollmentState) -> Cancellation | None:
    return cancellations_by_request([request], [], states, SESSIONS).get(request.id)


# -- whether CampMinder cancelled the request ---------------------------------------------------------------------------


@pytest.mark.parametrize("session", [FAMILY_CAMP_6, 0])
def test_a_cancelled_adult_reg_registration_cancels_the_request_it_stands_on(session: int) -> None:
    found = _cancelled(_request(session=session), _state(ADULT_REG_6, 32))
    assert found is not None
    assert (found.by, found.on) == ("campminder", MAR2)


def test_an_adult_who_moved_from_the_weekend_to_its_adult_reg_session_is_still_coming() -> None:
    assert _cancelled(_request(), _state(FAMILY_CAMP_6, 32), _state(ADULT_REG_6, 2, None)) is None
    assert _cancelled(_request(), _state(ADULT_REG_6, 32), _state(FAMILY_CAMP_6, 2, None)) is None


def test_a_household_request_stands_while_its_adult_reg_guest_is_still_enrolled() -> None:
    """The rest of the family cancelled, but an Adult Reg enrolment counts as the household's weekend (owner ruling
    2026-10-14), so the household's request is not cancelled until that guest cancels too."""
    family = [_state(FAMILY_CAMP_6, 32, person=1000103), _state(FAMILY_CAMP_6, 32, person=1000104)]
    household = _request(person=0)
    assert _cancelled(household, *family, _state(ADULT_REG_6, 2, None)) is None
    found = _cancelled(household, *family, _state(ADULT_REG_6, 32, MAR5))
    assert found is not None
    assert found.on == MAR5


def test_a_persons_own_request_reads_only_their_own_registrations() -> None:
    found = _cancelled(_request(), _state(ADULT_REG_6, 32), _state(ADULT_REG_6, 2, None, person=OLIVIA))
    assert found is not None


def test_a_past_day_reads_the_same_registrations() -> None:
    states = [_state(ADULT_REG_6, 32, MAR5), _state(FAMILY_CAMP_6, 256, MAR2)]
    assert first_cancelled_on(_request(), states, BY_ID) == (True, MAR2)
    assert sorted(d for d in cancelled_days(_request(), states, BY_ID) if d is not None) == [MAR2, MAR5]


def test_an_unpaired_or_another_weekends_adult_reg_says_nothing_about_the_request() -> None:
    assert _cancelled(_request(), _state(ALONE, 32)) is None
    assert _cancelled(_request(session=FAMILY_CAMP_3), _state(ADULT_REG_6, 32)) is None
    assert _cancelled(_request(session=1000101, program="summer"), _state(ADULT_REG_6, 32)) is None


# -- intake keeps the cancelled request's weekend -----------------------------------------------------------------------


def test_a_family_camp_answers_cancelled_sessions_count_an_adult_reg_as_its_weekend() -> None:
    rows = [fa_row(GRACE, GRACE_HOUSEHOLD, fc="Family Camp 6", fc_ask=500.0)]
    gone = [AttendeeRow(GRACE, GRACE_HOUSEHOLD, ADULT_REG_6, 32)]
    (spec,) = build_request_specs(GRACE_HOUSEHOLD, rows, SESSIONS, [], year=YEAR, cancelled=gone)
    assert FAMILY_CAMP_6 in spec.cancelled_session_ids
    # Another of them still enrolled in the weekend: nothing there is cancelled for the household.
    still = [AttendeeRow(OLIVIA, GRACE_HOUSEHOLD, FAMILY_CAMP_6, 2)]
    (spec,) = build_request_specs(GRACE_HOUSEHOLD, rows, SESSIONS, still, year=YEAR, cancelled=gone)
    assert FAMILY_CAMP_6 not in spec.cancelled_session_ids


def _grace_store() -> FakeAidStore:
    """Grace, enrolled only in Adult Reg: Family Camp 6, whose own aid form is linked."""
    response = form_response("resp-grace-1", person=GRACE, household=GRACE_HOUSEHOLD, program="family_camp",
                             weekend=FAMILY_CAMP_6)  # fmt: skip
    store = gform_store(response, attendees=[])
    register(store, GRACE, GRACE_HOUSEHOLD, ADULT_REG_6, day="2026-11-03")
    return store


async def _build(store: FakeAidStore) -> RequestRecord:
    await FinancialAidIntakeService(store).build(YEAR)
    return store.request_for(person=GRACE, program="family_camp")


async def _row(store: FakeAidStore, person: int = GRACE) -> FormIntakeRowOut:
    rows = (await FormIntakeService(store).forms(YEAR)).rows
    return next(r for r in rows if (r.household_cm_id, r.person_cm_id) == (GRACE_HOUSEHOLD, person))


@pytest.mark.asyncio
@pytest.mark.parametrize("decided", [False, True])
async def test_a_cancelled_adults_form_request_keeps_its_weekend(decided: bool) -> None:
    """As a CampMinder form's request does (owner 2026-12-09): it reads as cancelled on its session, never as a request
    with no session and nothing to pick."""
    store = _grace_store()
    request = await _build(store)
    if decided:
        store.decision_events.append(
            SimpleNamespace(request_id=request.id, kind="award", id="ev1", round=1, created=datetime.now(UTC))  # type: ignore[arg-type]
        )
    _dated_status(store, GRACE, ADULT_REG_6, 32, "2027-03-02")
    request = await _build(store)
    assert (request.session_cm_id, request.status) == (FAMILY_CAMP_6, "active")


# -- Form intake ----------------------------------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_an_enrolled_adult_reg_guest_has_not_left_the_weekend() -> None:
    store = _grace_store()
    request = await _build(store)
    row = await _row(store)
    assert (row.left_sessions, row.look_reasons, row.needs_look) == ([], [], False)
    # One line, on the weekend its request is on: the Adult Reg session's own line would read "No request".
    assert row.enrolled_session_cm_ids == [FAMILY_CAMP_6]
    assert [(b.request_id, b.session_cm_id) for b in row.became] == [(request.id, FAMILY_CAMP_6)]
    assert not (await FormIntakeService(store).needs_a_look(YEAR)).rows


@pytest.mark.asyncio
async def test_a_cancelled_adult_reg_guest_reads_cancelled_on_the_day_and_asks_for_a_reason() -> None:
    store = _grace_store()
    request = await _build(store)
    _dated_status(store, GRACE, ADULT_REG_6, 32, "2027-03-02")
    await _build(store)
    row = await _row(store)
    assert [(s.session_cm_id, s.status, s.on, s.request_id, s.campminder_cancelled) for s in row.left_sessions] == [
        (FAMILY_CAMP_6, "cancelled", "2027-03-02", request.id, True)
    ]
    assert row.look_reasons == ["cancelled_no_reason"]


@pytest.mark.asyncio
async def test_a_waitlisted_adult_reg_guest_is_no_left_session() -> None:
    store = _grace_store()
    await _build(store)
    _dated_status(store, GRACE, ADULT_REG_6, 8, "2027-03-02")
    assert (await _row(store)).left_sessions == []


@pytest.mark.asyncio
async def test_an_unpaired_adult_reg_session_stays_itself_on_the_row() -> None:
    store = _grace_store()
    store.sessions = list(SESSIONS)
    register(store, GRACE, GRACE_HOUSEHOLD, ALONE, day="2026-11-04")
    await _build(store)
    assert (await _row(store)).enrolled_session_cm_ids == [ALONE, FAMILY_CAMP_6]


@pytest.mark.asyncio
async def test_the_row_says_which_weekend_the_adult_is_on_through_adult_reg() -> None:
    """Staff read "FC6 Adults" on the line (owner, question 128). The line itself stays on the weekend."""
    store = _grace_store()
    await _build(store)
    found = await FormIntakeService(store).forms(YEAR)
    row = next(r for r in found.rows if r.person_cm_id == GRACE)
    assert row.enrolled_session_cm_ids == [FAMILY_CAMP_6]
    assert row.adult_reg_session_cm_ids == {FAMILY_CAMP_6: ADULT_REG_6}
    # The page names a session from the read's own list.
    assert {FAMILY_CAMP_6, ADULT_REG_6} <= {s.session_cm_id for s in found.sessions}


@pytest.mark.asyncio
async def test_an_adult_on_the_weekend_itself_does_not_read_adults() -> None:
    store = _grace_store()
    register(store, GRACE, GRACE_HOUSEHOLD, FAMILY_CAMP_6, day="2026-11-04")
    await _build(store)
    row = await _row(store)
    assert row.enrolled_session_cm_ids == [FAMILY_CAMP_6]
    assert row.adult_reg_session_cm_ids == {}
    assert "adult_reg_session_cm_ids" not in row.model_dump()


@pytest.mark.asyncio
async def test_a_cancelled_adult_reg_guest_still_reads_adults() -> None:
    store = _grace_store()
    await _build(store)
    _dated_status(store, GRACE, ADULT_REG_6, 32, "2027-03-02")
    await _build(store)
    row = await _row(store)
    assert [s.session_cm_id for s in row.left_sessions] == [FAMILY_CAMP_6]
    assert row.adult_reg_session_cm_ids == {FAMILY_CAMP_6: ADULT_REG_6}


@pytest.mark.asyncio
async def test_a_left_weekend_reads_as_the_registration_its_status_came_from() -> None:
    """The line's status and day are the registration that changed last, so its name is that registration's too: an
    adult who moved to Adult Reg and then cancelled it still reads Adults, and one who moved the other way does not."""
    store = _grace_store()
    register(store, GRACE, GRACE_HOUSEHOLD, FAMILY_CAMP_6, day="2026-11-01", status=32)
    await _build(store)
    assert (await _row(store)).adult_reg_session_cm_ids == {FAMILY_CAMP_6: ADULT_REG_6}
    _dated_status(store, GRACE, ADULT_REG_6, 32, "2027-03-02")
    await _build(store)
    row = await _row(store)
    assert [(s.session_cm_id, s.on) for s in row.left_sessions] == [(FAMILY_CAMP_6, "2027-03-02")]
    assert row.adult_reg_session_cm_ids == {FAMILY_CAMP_6: ADULT_REG_6}
    _dated_status(store, GRACE, FAMILY_CAMP_6, 32, "2027-03-05")
    await _build(store)
    row = await _row(store)
    assert [(s.session_cm_id, s.on) for s in row.left_sessions] == [(FAMILY_CAMP_6, "2027-03-05")]
    assert row.adult_reg_session_cm_ids == {}


@pytest.mark.asyncio
async def test_find_a_camper_says_adults_too() -> None:
    store = _grace_store()
    register(store, OLIVIA, GRACE_HOUSEHOLD, ADULT_REG_6, day="2026-11-04")
    await _build(store)
    found = await FormIntakeService(store).unlisted(YEAR, str(OLIVIA))
    assert [r.adult_reg_session_cm_ids for r in found.rows] == [{FAMILY_CAMP_6: ADULT_REG_6}]
    assert ADULT_REG_6 in {s.session_cm_id for s in found.sessions}


# -- CampMinder's posted aid ------------------------------------------------------------------------------------------------


def _posting(txn: int, session: int, *, person: int = GRACE) -> SimpleNamespace:
    return SimpleNamespace(
        transaction_cm_id=txn,
        household_cm_id=GRACE_HOUSEHOLD,
        person_cm_id=person,
        amount=-500,
        post_date="2027-03-08 18:00:00.000Z",
        is_reversed=False,
        reversal_date="",
        attributed_person_cm_id=person,
        attributed_session_cm_id=session,
        program_family="family_camp",
        attribution_level="session",
        source_key="camp fa",
        effective_source_key="camp fa",
        flags=[],
        transaction_note="",
        created="2027-03-09 06:00:00.000Z",
        updated="2027-03-09 06:00:00.000Z",
    )


def _pb(postings: list[Any] | None = None, overrides: list[Any] | None = None) -> RecordingPb:
    sessions = [
        SimpleNamespace(id=f"ses{s.cm_id}", cm_id=s.cm_id, name=s.name, session_type=s.session_type,
                        start_date=s.start_date, end_date=s.end_date, parent_id=s.parent_cm_id, expand={})
        for s in SESSIONS
    ]  # fmt: skip
    return RecordingPb(
        {
            "aid_postings": postings or [],
            "aid_attribution_overrides": overrides or [],
            "camp_sessions": sessions,
            **who_pays_tables(),
        }
    )


async def _lines(*sessions: int) -> list[CampLine]:
    pb = _pb([_posting(9001 + n, sid) for n, sid in enumerate(sessions)])
    return await FinancialAidDecisionsRepository(pb).fetch_camp_lines(YEAR)


@pytest.mark.asyncio
async def test_camp_aid_on_an_adult_reg_session_is_read_on_its_weekend() -> None:
    postings = [_posting(9001, ADULT_REG_6), _posting(9002, ALONE), _posting(9003, 1000101), _posting(9004, 0)]
    want = [(9001, FAMILY_CAMP_6), (9002, ALONE), (9003, 1000101), (9004, 0)]
    repo = FinancialAidDecisionsRepository(_pb(postings))
    lines = await repo.fetch_camp_lines(YEAR)
    assert [(ln.transaction_cm_id, ln.attributed_session_cm_id) for ln in lines] == want
    season, _ = await repo.fetch_season_lines(YEAR)
    assert season == lines  # the season build's own read of the same lines


@pytest.mark.asyncio
async def test_a_staff_or_sheet_placement_naming_an_adult_reg_session_places_on_its_weekend() -> None:
    override = SimpleNamespace(
        id="ovr000000009001",
        transaction_cm_id=9001,
        attributed_person_cm_id=GRACE,
        attributed_session_cm_id=ADULT_REG_6,
        program_family="family_camp",
        split=None,
    )
    repo = FinancialAidDecisionsRepository(_pb(overrides=[override]))
    placement = (await repo.fetch_line_placements(YEAR))[9001]
    assert (placement.person_cm_id, placement.session_cm_id) == (GRACE, FAMILY_CAMP_6)
    # The replay's `current` stays as the change log words it; the past ledger maps what it replayed.
    current = await repo.fetch_line_overrides(YEAR)
    assert [o.attributed_session_cm_id for o in current] == [ADULT_REG_6]


@pytest.mark.asyncio
async def test_a_past_read_places_the_same_line_on_the_same_weekend() -> None:
    """A past read replays the placements from their change log, which words them as they were typed."""
    store = FakeDecisionsStore()
    store.sessions = list(SESSIONS)
    seed_request(store, EMMA, session=FAMILY_CAMP_6)
    log_seeded(store, datetime(2027, 2, 1, tzinfo=UTC))
    seed_line(store, 9001, "500", person=0)
    seed_override(store, 9001, 1000011, datetime(2027, 3, 9, tzinfo=UTC), session=ADULT_REG_6, family="family_camp")
    past = await _past_service(store).past_season(YEAR, date(2027, 4, 1))
    assert past.past_ledger is not None
    assert [ln.transaction_cm_id for ln in past.past_ledger.lines(EMMA)] == [9001]


def _reads(*requests: RequestRecord) -> D170Reads:
    attendees = [AttendeeRow(GRACE, GRACE_HOUSEHOLD, ADULT_REG_6, 2)]
    return D170Reads(list(requests), [], [], family_camp_sessions(SESSIONS), attendees)


@pytest.mark.asyncio
@pytest.mark.parametrize("person", [GRACE, 0])
async def test_an_adult_reg_guests_aid_is_on_their_request_and_nowhere_else(person: int) -> None:
    """The adult's own request, or their household's: the ledger places the line on it, and D170 leaves it out."""
    lines = await _lines(ADULT_REG_6)
    request = _request(person=person)
    assert aid_on_no_request_lines(lines, _reads(request)) == []
    assert aid_on_request(lines, _reads(request)) == {(GRACE_HOUSEHOLD, person, FAMILY_CAMP_6): Decimal(500)}
    ledger = build_ledger(lines, {}, [placeable(request, BY_ID, ())], None)
    assert [ln.transaction_cm_id for ln in ledger.lines(request.id)] == [9001]


@pytest.mark.asyncio
async def test_a_partners_own_request_does_not_hold_the_other_guests_aid() -> None:
    """Only Olivia filed. The aid is posted on Grace, so it is hers (#49, PER CAMPER), and the ledger places it on
    nothing: it waits on no request, on the household's row, instead of showing nowhere."""
    lines = await _lines(ADULT_REG_6)
    olivias = _request(person=OLIVIA)
    (found,) = aid_on_no_request_lines(lines, _reads(olivias))
    assert found.group == (GRACE_HOUSEHOLD, FAMILY_CAMP_6)
    assert aid_on_request(lines, _reads(olivias)) == {}
    ledger = build_ledger(lines, {}, [placeable(olivias, BY_ID, ())], None)
    assert ledger.lines(olivias.id) == ()
    # Beside the household's own request, it is on that one.
    both = _reads(olivias, replace(_request(person=0), id="reqhousehold001"))
    assert aid_on_request(lines, both) == {(GRACE_HOUSEHOLD, 0, FAMILY_CAMP_6): Decimal(500)}


@pytest.mark.asyncio
async def test_a_guests_closed_request_does_not_take_aid_the_households_live_one_holds() -> None:
    """The ledger places it on the live household request; Form intake shows on-request aid on live requests only."""
    lines = await _lines(ADULT_REG_6)
    withdrawn = replace(_request(), status=STATUS_WITHDRAWN)
    household = replace(_request(person=0), id="reqhousehold001")
    assert aid_on_request(lines, _reads(withdrawn, household)) == {(GRACE_HOUSEHOLD, 0, FAMILY_CAMP_6): Decimal(500)}
    ledger = build_ledger(lines, {}, [placeable(r, BY_ID, ()) for r in (withdrawn, household)], None)
    assert [ln.transaction_cm_id for ln in ledger.lines(household.id)] == [9001]
    # With no other request there, her closed one still holds it (a request of any status takes its session).
    assert aid_on_no_request_lines(lines, _reads(withdrawn)) == []


@pytest.mark.asyncio
async def test_a_match_line_on_an_adult_reg_session_is_on_the_guests_request() -> None:
    """A match line is placed by its session alone (N9), so it found no request on the Adult Reg session."""
    lines = [replace(ln, camp_fund_key="match_fund") for ln in await _lines(ADULT_REG_6)]
    request = _request()
    ledger = build_ledger(lines, {}, [placeable(request, BY_ID, ())], None)
    assert [ln.transaction_cm_id for ln in ledger.lines(request.id)] == [9001]
    assert aid_on_no_request_lines(lines, _reads(request)) == []


@pytest.mark.asyncio
async def test_aid_with_no_request_waits_on_the_weekend_where_a_request_can_be_added() -> None:
    """Add a Request… refuses an Adult Reg session, so the to-do must name the weekend."""
    (found,) = aid_on_no_request_lines(await _lines(ADULT_REG_6), _reads())
    assert found.group == (GRACE_HOUSEHOLD, FAMILY_CAMP_6)


@pytest.mark.asyncio
async def test_form_intake_shows_the_guests_aid_on_their_own_request() -> None:
    store = _grace_store()
    await _build(store)
    store.camp_lines = await _lines(ADULT_REG_6)
    row = await _row(store)
    assert [(a.session_cm_id, a.amount, a.on_request) for a in row.campminder_aid] == [(FAMILY_CAMP_6, 500.0, True)]
    assert "campminder_aid" not in row.look_reasons
