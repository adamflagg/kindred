"""What Form intake can tell about an amount typed at registration (financial_aid_registration_ask): whether it could be
for an enrolled session no request holds. It is a signal: nothing here makes a request (owner 2026-12-25;
test_financial_aid_no_request_from_registration).

The shapes are the design's §7.2 table (design 96 §3-§5), each the 2026 one it measured, rebuilt with fictional ids:
people and households from 1000001, sessions as the other intake tests name them (tests/CLAUDE.md). Nothing here is, or
resembles, a real family.

An amount TIED to a session (typed at its registration, and at no other) gives no fact: nothing is unclear about it.
`told` runs intake's build first, so what the form's own request holds is what intake makes of it."""

from __future__ import annotations

import pytest

from api.schemas.financial_aid_form_intake import FormIntakeRowOut
from api.services.financial_aid_casework_service import FinancialAidCaseworkService
from api.services.financial_aid_form_intake import FormIntakeService
from api.services.financial_aid_intake_service import FinancialAidIntakeService, IntakeReport
from api.services.financial_aid_intake_types import (
    REGISTERED_STATUS_IDS,
    AttendeeRow,
    FaRow,
    RequestRecord,
    SessionRow,
)
from api.services.financial_aid_registration_ask import (
    ASK_DATES_FIRST_SEASON,
    AskHistoryRow,
    AttendeeDates,
    RegistrationAskFacts,
    registration_ask_facts,
)
from tests.unit.api.services.financial_aid_fakes import SESSIONS, YEAR, FakeAidStore, fa_row, intake_rules

ACTOR = "registrar@example.com"

SESSION_2, AG_2, TASTE_1, QUEST, SCIT = 1000101, 1000103, 1000104, 1000106, 1000107
TASTE_OF_QUEST, TLI, TWR = 1000109, 1000110, 1000501
FAMILY_CAMP_2, BMITZVAH = 1000203, 1000301
HEBREW, SCHOOL, OTHER = 1000701, 1000702, 1000703

EXTRA_SESSIONS = (
    SessionRow(TASTE_OF_QUEST, "Starter Quest", "quest", "2027-06-13"),
    SessionRow(TLI, "Teen Leadership Institute", "tli", "2027-06-20"),
    SessionRow(TWR, "Teen Winter Retreat", "teen", "2027-12-27"),
    SessionRow(FAMILY_CAMP_2, "Family Camp 2", "family", "2027-06-04"),
    SessionRow(HEBREW, "Hebrew School Sundays", "hebrew", "2027-09-12"),
    SessionRow(SCHOOL, "School Partnership Week", "school", "2027-04-05"),
    SessionRow(OTHER, "Alumni Day", "other", "2027-05-01"),
)
# The fixture's AG session sits under Session 2, as the sessions sync sets parent_id for an exact date match.
SEASON_SESSIONS = tuple(
    SessionRow(s.cm_id, s.name, s.session_type, s.start_date, s.end_date, SESSION_2) if s.cm_id == AG_2 else s
    for s in (*SESSIONS, *EXTRA_SESSIONS)
)

# Fictional families. The Johnsons file for Emma; her twin Noah is not on the form. Per-camper filing (owner 2026-12-09,
# "each child needs their own form, basically"): a sibling's row files nothing for summer or B*Mitzvah, so a shape about
# Noah's own amount gives him his own row, naming a session the test doesn't target.
JOHNSON, EMMA, NOAH = 1000001, 1000011, 1000012
CHEN, OLIVIA, OLIVIA_SIBLING = 1000002, 1000021, 1000022
GARCIA, LIAM = 1000005, 1000051


def make_store() -> FakeAidStore:
    store = FakeAidStore()
    store.rules = intake_rules()
    store.sessions = list(SEASON_SESSIONS)
    return store


def register(
    store: FakeAidStore,
    person: int,
    household: int,
    session: int,
    *,
    day: str,
    status: int = 2,
    posted: str = "",
) -> None:
    """One registration: the all-status dated row the match reads, and intake's registered-status row when it counts.
    `day` is the registration day (effective_date, a calendar date stored at 00:00Z); `posted` the status date."""
    store.attendee_dates.append(
        AttendeeDates(person, household, session, status, f"{day} 00:00:00.000Z", posted or f"{day} 19:00:00.000Z")
    )
    if status in REGISTERED_STATUS_IDS:
        store.attendees.append(AttendeeRow(person, household, session, status))


def set_status(store: FakeAidStore, person: int, session: int, status: int) -> None:
    store.attendee_dates = [
        AttendeeDates(a.person_cm_id, a.household_cm_id, a.session_cm_id, status, a.effective_date, a.enrollment_date)
        if (a.person_cm_id, a.session_cm_id) == (person, session)
        else a
        for a in store.attendee_dates
    ]
    rows = [a for a in store.attendees if (a.person_cm_id, a.session_cm_id) != (person, session)]
    household = next(a.household_cm_id for a in store.attendee_dates if a.person_cm_id == person)
    if status in REGISTERED_STATUS_IDS:
        rows.append(AttendeeRow(person, household, session, status))
    store.attendees = rows


def ask(store: FakeAidStore, person: int, amount: float, at: str) -> None:
    """One history row as the Go recorder writes it: CampMinder's last_updated verbatim, in arrival order."""
    n = len(store.ask_history)
    store.ask_history.append(
        AskHistoryRow(person, amount, at, observed_at=f"2027-01-01 00:00:{n:02d}.000Z", created=f"{n:04d}")
    )


async def build(store: FakeAidStore, year: int = YEAR) -> IntakeReport:
    return await FinancialAidIntakeService(store).build(year)


def facts(store: FakeAidStore) -> RegistrationAskFacts:
    """The facts Form intake reads, over the requests that stand in the store now."""
    return registration_ask_facts(
        YEAR,
        fa_rows=store.fa_rows,
        sessions=store.sessions,
        attendees=store.attendee_dates,
        history=store.ask_history,
        requests=list(store.requests.values()),
    )


Told = tuple[list[tuple[int, int]], list[tuple[int, int, bool]]]
NOTHING: Told = ([], [])


def words(found: RegistrationAskFacts) -> Told:
    """(person, session) for each ambiguous fact; (person, session, predates) for each unattributed one."""
    return (
        sorted((f.person_cm_id, f.session_cm_id) for f in found.ambiguous),
        sorted((f.person_cm_id, f.session_cm_id, f.predates) for f in found.unattributed),
    )


async def told(store: FakeAidStore) -> Told:
    await build(store)
    return words(facts(store))


async def form_intake_row(store: FakeAidStore, person: int, household: int = JOHNSON) -> FormIntakeRowOut:
    rows = (await FormIntakeService(store).forms(YEAR)).rows
    return next(r for r in rows if (r.household_cm_id, r.person_cm_id) == (household, person))


def request_on(store: FakeAidStore, person: int, session: int) -> list[str]:
    return [
        r.program_option_key
        for r in store.requests.values()
        if r.person_cm_id == person and r.session_cm_id == session and r.status == "active"
    ]


def summer(person: int, household: int, text: str, ask_amount: float = 3000.0) -> FaRow:
    return fa_row(person, household, summer=text, summer_ask=ask_amount, total_gross_income=85000.0)


def bmitzvah_filed(person: int, household: int) -> FaRow:
    """IN-BUCKETS (IB-1, owner 2026-10-28): B*Mitzvah is its own bucket; per camper (owner 2026-12-09), the camper's OWN
    row files it. In a full build that answer makes the form's request on the camper's one B*Mitzvah session, so the
    B*Mitzvah shapes call the pure function with their requests given."""
    return fa_row(person, household, tbm="B*Mitzvah", tbm_ask=2000.0, total_gross_income=85000.0)


def _request(person: int, session: int, status: str) -> RequestRecord:
    """A request of the camper's on a session, as intake reads it back (form-made: its key is the option text)."""
    return RequestRecord(
        id=f"req{person}{session}",
        year=YEAR,
        application_id="app1",
        household_cm_id=JOHNSON,
        person_cm_id=person,
        session_cm_id=session,
        program_key="summer",
        program_option_text="Session 2",
        program_option_key="session 2",
        session_resolution="enrollment",
        ask=3000.0,
        headcount_non_infant=1,
        headcount_infant=0,
        headcount_source="form",
        status=status,
        duplicate_of="",
    )


def on(session: int, day: str, posted: str = "") -> AttendeeDates:
    """Emma enrolled in the session on `day`; `posted` is the status date when it is another."""
    return AttendeeDates(EMMA, JOHNSON, session, 2, f"{day} 00:00:00.000Z", posted or f"{day} 19:00:00.000Z")


def emmas(attendees: list[AttendeeDates], *asks: tuple[float, str], bmitzvah: bool = False, **kw: object) -> Told:
    """The pure function on Emma's own summer form (Session 2, whose request holds it) and her asks, oldest first."""
    form = [summer(EMMA, JOHNSON, "Session 2"), *([bmitzvah_filed(EMMA, JOHNSON)] if bmitzvah else [])]
    held = kw.get("requests", [_request(EMMA, SESSION_2, "active")])
    assert isinstance(held, list)
    return words(
        registration_ask_facts(
            YEAR,
            fa_rows=form,
            sessions=SEASON_SESSIONS,
            attendees=attendees,
            history=[AskHistoryRow(EMMA, amount, at, created=f"{n:04d}") for n, (amount, at) in enumerate(asks)],
            requests=held,
        )
    )


# -- the gate ---------------------------------------------------------------------------------------------------------


def test_nothing_is_told_before_the_first_season_with_dates() -> None:
    assert ASK_DATES_FIRST_SEASON == 2027
    quest = AttendeeDates(EMMA, JOHNSON, QUEST, 2, "2026-02-19 00:00:00.000Z", "2026-02-19 19:00:00.000Z")
    told: dict[int, tuple[list[Any], list[Any]]] = {2026: ([], []), 2027: ([], [(EMMA, QUEST, False)])}
    for year in told:
        result = registration_ask_facts(
            year,
            fa_rows=[summer(EMMA, JOHNSON, "Session 2")],
            sessions=SEASON_SESSIONS,
            attendees=[quest],
            history=[AskHistoryRow(EMMA, 290.0, "2026-09-30T21:00:00.000+00:00")],
            requests=[],
        )
        assert words(result) == told[year]


# -- rows 1 to 4: an amount typed at the registration is tied to it, so nothing is unclear ------------------------------


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("answer", "session"), [("Teen Leadership Institute", TLI), ("Summer 2027 teen programs", SCIT)]
)
async def test_an_amount_typed_at_twrs_registration_is_tied_to_it(answer: str, session: int) -> None:
    """Rows 1 and 2. OD-19 (owner 2026-12-08): from 2027 a summer answer reaches TWR only when its text names it, so the
    form's request takes the other session and TWR is the one open registration."""
    store = make_store()
    store.fa_rows = [summer(EMMA, JOHNSON, answer, 4000.0)]
    register(store, EMMA, JOHNSON, session, day="2026-11-12")
    register(store, EMMA, JOHNSON, TWR, day="2027-09-30")
    ask(store, EMMA, 290.0, "2027-09-30T21:14:05.120+00:00")
    assert await told(store) == NOTHING
    assert request_on(store, EMMA, session) == [answer.lower()]
    assert request_on(store, EMMA, TWR) == []


def test_an_ask_on_registration_day_is_tied_though_the_status_date_is_27_hours_later() -> None:
    """Row 3."""
    twr = on(TWR, "2027-08-02", posted="2027-08-03 21:27:00.000Z")
    assert emmas([on(SESSION_2, "2026-11-12"), twr], (500.0, "2027-08-02T18:35:00.000+00:00")) == NOTHING


def test_the_status_date_alone_also_ties_an_ask_to_a_back_dated_registration() -> None:
    """Row 3, §3.1's second test: the status date within 24 hours of the ask, whatever the registration day says."""
    typed = (500.0, "2027-08-02T18:35:00.000+00:00")
    session_2 = on(SESSION_2, "2026-11-12")
    assert emmas([session_2, on(TWR, "2027-07-01", posted="2027-08-02 09:00:00.000Z")], typed) == NOTHING
    far = on(TWR, "2027-07-01", posted="2027-08-04 09:00:00.000Z")
    assert emmas([session_2, far], typed) == ([], [(EMMA, TWR, False)])


def test_a_bmitzvah_ask_typed_the_next_utc_day_is_tied_on_the_registration_day_alone() -> None:
    """Row 4: the status date is weeks away, so only the one-day window can tie the ask."""
    bmitzvah = on(BMITZVAH, "2027-07-27", posted="2027-08-20 19:00:00.000Z")
    typed = (5000.0, "2027-07-28T05:40:00.000+00:00")
    assert emmas([on(SESSION_2, "2026-11-12"), bmitzvah], typed, bmitzvah=True) == NOTHING


# -- rows 5, 6, 9: what is not told about at all -------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_a_household_that_filed_no_form_is_registration_ask_only_not_unclear() -> None:
    """Row 5."""
    store = make_store()
    store.fa_rows = [fa_row(LIAM, GARCIA, interest=True, registration_ask=400.0)]  # no program answer: not filed
    register(store, LIAM, GARCIA, SESSION_2, day="2026-11-12")
    register(store, LIAM, GARCIA, TWR, day="2027-09-30")
    ask(store, LIAM, 400.0, "2026-11-12T18:00:00.000+00:00")
    assert await told(store) == NOTHING


@pytest.mark.asyncio
async def test_a_candidate_of_an_unmatched_request_is_held() -> None:
    """Row 6: the request may stand on either session, so neither is a session no request holds."""
    store = make_store()
    store.fa_rows = [summer(EMMA, JOHNSON, "Summer 2027")]
    register(store, EMMA, JOHNSON, TASTE_1, day="2026-11-12")
    register(store, EMMA, JOHNSON, TASTE_OF_QUEST, day="2026-12-01")
    ask(store, EMMA, 1200.0, "2026-11-12T18:00:00.000+00:00")
    assert await told(store) == NOTHING


@pytest.mark.asyncio
async def test_a_twin_the_form_did_not_name_is_registration_ask_only_not_unclear() -> None:
    """Row 9 (owner 2026-12-09: "each child needs their own form, basically")."""
    store = make_store()
    store.fa_rows = [summer(EMMA, JOHNSON, "Session 2"), fa_row(NOAH, JOHNSON, registration_ask=1800.0)]
    register(store, EMMA, JOHNSON, SESSION_2, day="2026-11-12")
    register(store, NOAH, JOHNSON, SESSION_2, day="2026-11-12")
    ask(store, EMMA, 3000.0, "2026-11-12T18:00:00.000+00:00")
    ask(store, NOAH, 1800.0, "2026-11-12T18:01:00.000+00:00")
    assert await told(store) == NOTHING
    assert request_on(store, NOAH, SESSION_2) == []


# -- row 7: one ask, two sessions registered the same day ----------------------------------------------------------------


@pytest.mark.asyncio
async def test_one_ask_on_a_day_that_registered_two_sessions_is_ambiguous_for_both() -> None:
    """Noah's own row answers summer with Session 2 (registered another day), so his summer ask is his to match."""
    store = make_store()
    store.fa_rows = [
        summer(EMMA, JOHNSON, "Session 2"),
        fa_row(NOAH, JOHNSON, summer="Session 2", summer_ask=3000.0, registration_ask=1500.0),
    ]
    register(store, EMMA, JOHNSON, SESSION_2, day="2026-10-01")
    register(store, NOAH, JOHNSON, SESSION_2, day="2026-10-01")
    register(store, NOAH, JOHNSON, TASTE_1, day="2026-11-12")
    register(store, NOAH, JOHNSON, TWR, day="2026-11-12")
    ask(store, NOAH, 1500.0, "2026-11-12T18:00:00.000+00:00")
    assert await told(store) == ([(NOAH, TASTE_1), (NOAH, TWR)], [])
    noah = await form_intake_row(store, NOAH)
    assert (noah.why_not, noah.why_not_detail) == ("registration_ask_ambiguous", None)
    assert noah.look_reasons == ["enrolled_no_request"]


# -- row 8: an ask typed at no registration of this one --------------------------------------------------------------------


@pytest.mark.asyncio
async def test_an_ask_older_than_the_registration_is_unattributed_to_it() -> None:
    store = make_store()
    store.fa_rows = [summer(EMMA, JOHNSON, "Session 2")]
    register(store, EMMA, JOHNSON, SESSION_2, day="2026-11-12")
    register(store, EMMA, JOHNSON, QUEST, day="2027-02-19")
    ask(store, EMMA, 3000.0, "2026-11-12T18:00:00.000+00:00")
    assert await told(store) == ([], [(EMMA, QUEST, True)])
    emma = await form_intake_row(store, EMMA)
    assert (emma.why_not, emma.why_not_detail) == ("registration_ask_unattributed", "ask_predates_registration")


@pytest.mark.parametrize(
    "typed",
    [
        pytest.param("2027-03-30T18:00:00.000+00:00", id="weeks-after"),
        pytest.param("2027-02-21T18:00:00.000+00:00", id="two-days-after"),  # the window is one day
    ],
)
def test_an_ask_typed_after_the_registration_is_unattributed_without_the_predates_detail(typed: str) -> None:
    quest = on(QUEST, "2027-02-19", posted="2027-04-20 19:00:00.000Z")
    assert emmas([on(SESSION_2, "2026-11-12"), quest], (3000.0, typed)) == ([], [(EMMA, QUEST, False)])


# -- what holds a session --------------------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("status", "found"), [("withdrawn", ([], [(EMMA, TWR, True)])), ("active", NOTHING), ("duplicate", NOTHING)]
)
def test_a_request_holds_its_session_in_any_status_but_withdrawn(status: str, found: Told) -> None:
    """Design §4.2. The ask was typed at Session 2's registration, so an open TWR is told as unattributed."""
    held = [_request(EMMA, SESSION_2, "active"), _request(EMMA, TWR, status)]
    attendees = [on(SESSION_2, "2026-11-12"), on(TWR, "2027-09-30")]
    assert emmas(attendees, (290.0, "2026-11-12T18:00:00.000+00:00"), requests=held) == found


@pytest.mark.asyncio
async def test_a_match_only_request_holds_its_session() -> None:
    """N10 (spec A v2): CampMinder posted the camp's match (Riverbend Match, fictional) on a session the camper had no
    request for, so the match made one. Nothing is left to tell about the amount typed there."""
    from decimal import Decimal

    from api.services.financial_aid_match_intake import MatchOnly

    store = make_store()
    store.fa_rows = [summer(EMMA, JOHNSON, "Session 2")]
    register(store, EMMA, JOHNSON, SESSION_2, day="2026-11-12")
    register(store, EMMA, JOHNSON, TASTE_1, day="2027-08-20")
    ask(store, EMMA, 700.0, "2026-11-12T18:00:00.000+00:00")
    assert await told(store) == ([], [(EMMA, TASTE_1, True)])
    item = MatchOnly(JOHNSON, EMMA, TASTE_1, "riverbend_match", Decimal(400), ())
    writes = await FinancialAidCaseworkService(store).add_match_only_requests(YEAR, [item], "system:ledger")
    await store.commit(writes, actor="system:ledger")
    for _ in range(2):  # and on every later run
        assert await told(store) == NOTHING
    assert [a.source for a in store.additions.values()] == ["campminder_match"]
    emma = await form_intake_row(store, EMMA)
    assert (emma.why_not, emma.gap_sessions, emma.look_reasons) == (None, [], [])
    assert sorted((b.origin, b.session_cm_id) for b in emma.became) == [("form", SESSION_2), ("match", TASTE_1)]


# -- rows 10, 11, 15: what a later form, ask or enrolment changes ------------------------------------------------------------


@pytest.mark.asyncio
async def test_a_late_form_opens_the_facts_of_its_own_program() -> None:
    """Row 10: before Noah's own form lands in March his amount is Registration ask only; after it, the session the form
    doesn't list is one the amount (typed at Session 2's registration) can't be tied to."""
    store = make_store()
    register(store, NOAH, JOHNSON, SESSION_2, day="2026-10-01")
    register(store, NOAH, JOHNSON, TASTE_1, day="2026-11-12")
    ask(store, NOAH, 1800.0, "2026-10-01T18:00:00.000+00:00")
    assert await told(store) == NOTHING
    store.fa_rows = [summer(NOAH, JOHNSON, "Session 2")]
    assert await told(store) == ([], [(NOAH, TASTE_1, True)])


@pytest.mark.asyncio
async def test_an_ask_captured_after_the_registration_ties_to_it() -> None:
    """Row 11: the November ask predates TWR's registration; the one typed the day they registered is TWR's."""
    store = make_store()
    store.fa_rows = [summer(EMMA, JOHNSON, "Session 2")]
    register(store, EMMA, JOHNSON, SESSION_2, day="2026-11-12")
    register(store, EMMA, JOHNSON, TWR, day="2027-10-02")
    ask(store, EMMA, 3000.0, "2026-11-12T16:00:00.000+00:00")
    assert await told(store) == ([], [(EMMA, TWR, True)])
    ask(store, EMMA, 250.0, "2027-10-02T16:00:00.000+00:00")
    assert await told(store) == NOTHING


@pytest.mark.asyncio
async def test_a_waitlisted_registration_is_told_about_only_once_enrolled() -> None:
    """Row 15."""
    store = make_store()
    store.fa_rows = [summer(EMMA, JOHNSON, "Session 2")]
    register(store, EMMA, JOHNSON, SESSION_2, day="2026-11-12")
    register(store, EMMA, JOHNSON, TWR, day="2027-09-30", status=8)
    ask(store, EMMA, 290.0, "2026-11-12T21:00:00.000+00:00")
    assert await told(store) == NOTHING
    set_status(store, EMMA, TWR, 2)
    assert await told(store) == ([], [(EMMA, TWR, True)])


# -- row 12: the slot overwritten later ---------------------------------------------------------------------------------------


@pytest.mark.parametrize("late", [FAMILY_CAMP_2, HEBREW])
def test_an_ask_overwritten_by_a_later_registration_is_still_tied_from_history(late: int) -> None:
    """Emma registers B*Mitzvah and asks $5,000; a later registration in a bucket nobody filed (or that shares no ask)
    overwrites the slot with $1,500. Our own history still ties the $5,000 to the B*Mitzvah; without it, the $1,500 is
    all there is and it was typed elsewhere."""
    attendees = [on(SESSION_2, "2026-11-12"), on(BMITZVAH, "2027-06-03"), on(late, "2027-07-10")]
    first, second = (5000.0, "2027-06-03T20:00:00.000+00:00"), (1500.0, "2027-07-10T20:00:00.000+00:00")
    assert emmas(attendees, first, second, bmitzvah=True) == NOTHING
    assert emmas(attendees, second, bmitzvah=True) == ([], [(EMMA, BMITZVAH, False)])


# -- row 17: Hebrew, school and other session types ------------------------------------------------------------------------------


@pytest.mark.asyncio
@pytest.mark.parametrize("session", [HEBREW, SCHOOL, OTHER])
async def test_hebrew_school_and_other_sessions_are_never_told_about(session: int) -> None:
    store = make_store()
    store.fa_rows = [summer(EMMA, JOHNSON, "Session 2")]
    register(store, EMMA, JOHNSON, SESSION_2, day="2026-11-12")
    register(store, EMMA, JOHNSON, session, day="2027-08-20")
    ask(store, EMMA, 700.0, "2026-11-12T18:00:00.000+00:00")
    assert await told(store) == NOTHING


# -- row 20: an AG session and its parent main session are one registration --------------------------------------------------------


@pytest.mark.parametrize("parent_status", [2, 32])
@pytest.mark.asyncio
async def test_an_ag_session_and_its_parent_registered_together_are_one_registration(parent_status: int) -> None:
    store = make_store()
    # Noah's own form (owner 2026-12-09) names Starter Camp 1, registered another day.
    store.fa_rows = [fa_row(NOAH, JOHNSON, summer="Starter Camp 1", summer_ask=3000.0, registration_ask=2000.0)]
    register(store, NOAH, JOHNSON, TASTE_1, day="2026-10-01")
    register(store, NOAH, JOHNSON, SESSION_2, day="2026-11-13", status=parent_status)
    register(store, NOAH, JOHNSON, AG_2, day="2026-11-13")
    ask(store, NOAH, 2000.0, "2026-11-13T18:00:00.000+00:00")
    assert await told(store) == NOTHING


def test_a_request_on_the_parent_covers_its_ag_session_too() -> None:
    attendees = [on(SESSION_2, "2026-11-13"), on(AG_2, "2026-11-13")]
    assert emmas(attendees, (2000.0, "2026-11-13T18:00:00.000+00:00")) == NOTHING


# -- intake's own log ------------------------------------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_the_run_logs_counts_never_names(caplog: pytest.LogCaptureFixture) -> None:
    store = make_store()
    store.fa_rows = [summer(EMMA, JOHNSON, "Session 2")]
    register(store, EMMA, JOHNSON, SESSION_2, day="2026-10-01")
    with caplog.at_level("INFO"):
        await build(store)
    line = next(r.getMessage() for r in caplog.records if "intake built" in r.getMessage())
    assert "created=1" in line
    assert str(EMMA) not in line
