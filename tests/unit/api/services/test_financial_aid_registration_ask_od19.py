"""OD-19 (owner rulings 2026-12-08): which registration an amount typed at registration could be for.

Ruling 2, verbatim: "if they aren't enrolled, they can't fill out the actual aid form, only the indicator they may ask
for aid". Only ENROLLED (status 2) registrations count toward an ask's match: a waitlisted, applied, incomplete,
cancelled or withdrawn registration the same day does not make it ambiguous.

Ruling 1 ("1 - b, but still conservative on the criteria guessing"). The camper ask (CA-) is shared by summer, B*Mitzvah
and Family Camp registrations. A camper ENROLLED in two or more of those that no active request holds has an ask that is
ambiguous for every one of them, whatever the dates. Any doubt about a hold counts the registration as open, so the
guess always falls toward "ambiguous". Family Camp's facts are the FAMILY's (person 0, household x session).

Nothing here makes a request (owner 2026-12-25). Per-camper filing (owner 2026-12-09, "each child needs their own form,
basically"): a shape about Noah's own ask gives him his own summer row (`NOAHS_OWN`, naming Session 2). Family Camp stays
the household's.

Fictional families only (tests/CLAUDE.md)."""

from __future__ import annotations

import pytest

from api.services.financial_aid_intake_types import FaRow, RequestRecord
from api.services.financial_aid_registration_ask import (
    AskFact,
    AskHistoryRow,
    AttendeeDates,
    RegistrationAskFacts,
    registration_ask_facts,
)
from tests.unit.api.services.financial_aid_fakes import YEAR, fa_row
from tests.unit.api.services.test_financial_aid_registration_ask import (
    EMMA,
    JOHNSON,
    NOAH,
    QUEST,
    SEASON_SESSIONS,
    SESSION_2,
    STARTER_1,
    TWR,
    ask,
    build,
    form_intake_row,
    make_store,
    register,
    summer,
)

ASK_DAY = "2026-11-12"
ASK_AT = "2026-11-12T18:00:00.000+00:00"
NOAHS_OWN = summer(NOAH, JOHNSON, "Session 2")


def dated(person: int, session: int, status: int = 2, day: str = ASK_DAY) -> AttendeeDates:
    return AttendeeDates(person, JOHNSON, session, status, f"{day} 00:00:00.000Z", f"{day} 19:00:00.000Z")


# == Ruling 2: only enrolled registrations count ===========================================================================


@pytest.mark.parametrize(
    "status",
    [
        pytest.param(4, id="applied"),
        pytest.param(8, id="waitlisted"),
        pytest.param(512, id="incomplete"),
        pytest.param(32, id="cancelled"),
        pytest.param(16, id="withdrawn"),
        pytest.param(1, id="none"),
    ],
)
def test_a_same_day_registration_that_is_not_enrolled_does_not_make_the_ask_ambiguous(status: int) -> None:
    """Noah (his own row files summer) is enrolled in Starter Camp 1 and, the same day, holds another summer
    registration that is not enrolled: his ask is his Starter Camp 1's."""
    attendees = [dated(EMMA, SESSION_2), dated(NOAH, STARTER_1), dated(NOAH, QUEST, status)]
    found = run([summer(EMMA, JOHNSON, "Session 2"), NOAHS_OWN], attendees, [AskHistoryRow(NOAH, 1500.0, ASK_AT)])
    assert found == RegistrationAskFacts()


def test_two_enrolled_registrations_the_same_day_are_ambiguous() -> None:
    attendees = [dated(EMMA, SESSION_2), dated(NOAH, STARTER_1), dated(NOAH, QUEST)]
    found = run([summer(EMMA, JOHNSON, "Session 2"), NOAHS_OWN], attendees, [AskHistoryRow(NOAH, 1500.0, ASK_AT)])
    assert facts(found.ambiguous) == [(NOAH, STARTER_1), (NOAH, QUEST)]


# == Ruling 1: "always ambiguous" over the OPEN enrolled registrations (reading b) =========================================

FC3, FC6 = 1000201, 1000202


def run(
    fa_rows: list[FaRow],
    attendees: list[AttendeeDates],
    history: list[AskHistoryRow],
    *,
    requests: list[RequestRecord] | None = None,
) -> RegistrationAskFacts:
    return registration_ask_facts(
        YEAR,
        fa_rows=fa_rows,
        sessions=SEASON_SESSIONS,
        attendees=attendees,
        history=history,
        requests=requests or [],
    )


def request(
    person: int,
    session: int,
    *,
    status: str = "active",
    program: str = "summer",
    flags: list | None = None,  # type: ignore[type-arg]
) -> RequestRecord:
    return RequestRecord(
        id=f"req{person}{session}{status[:3]}",
        year=YEAR,
        application_id="app1",
        household_cm_id=JOHNSON,
        person_cm_id=person,
        session_cm_id=session,
        program_key=program,
        program_option_text="Session 2",
        program_option_key="session 2",
        session_resolution="enrollment",
        ask=3000.0,
        headcount_non_infant=1,
        headcount_infant=0,
        headcount_source="form",
        status=status,
        duplicate_of="",
        flags=tuple(flags or ()),
    )


def fc_filed(person: int = EMMA, text: str = "Family Camp 3") -> FaRow:
    return fa_row(person, JOHNSON, fc=text, fc_ask=900.0, total_gross_income=85000.0)


def facts(found: tuple[AskFact, ...]) -> list[tuple[int, int]]:
    return sorted((f.person_cm_id, f.session_cm_id) for f in found)


def test_twr_beside_a_summer_session_the_form_holds_is_still_tied_by_date() -> None:
    """Row 1's shape, the case reading (b) keeps: Session 2 is clearly held (the form's request is on it), so TWR is the
    one open registration and the ask typed at TWR's registration is TWR's."""
    result = run(
        [summer(EMMA, JOHNSON, "Session 2")],
        [dated(EMMA, SESSION_2, day="2026-11-12"), dated(EMMA, TWR, day="2027-09-30")],
        [AskHistoryRow(EMMA, 290.0, "2027-09-30T21:00:00.000+00:00")],
        requests=[request(EMMA, SESSION_2)],
    )
    assert result == RegistrationAskFacts()


def test_two_open_enrolled_registrations_make_the_ask_ambiguous_whatever_the_dates() -> None:
    """Noah (his own row files summer) is enrolled in Starter Camp 1 and, months later, Quest; his ask is dated at
    Quest. Both are open, so one amount on a shared field cannot be split: ambiguous for both."""
    result = run(
        [summer(EMMA, JOHNSON, "Session 2"), NOAHS_OWN],
        [dated(EMMA, SESSION_2), dated(NOAH, STARTER_1, day="2026-11-12"), dated(NOAH, QUEST, day="2027-02-19")],
        [AskHistoryRow(NOAH, 1500.0, "2027-02-19T18:00:00.000+00:00")],
        requests=[request(EMMA, SESSION_2)],
    )
    assert facts(result.ambiguous) == [(NOAH, STARTER_1), (NOAH, QUEST)]
    assert result.unattributed == ()


def test_an_open_family_camp_registration_the_household_did_not_file_leaves_the_summer_ask_to_its_date() -> None:
    """Flipped by per-camper filing (owner 2026-12-09; IN-BUCKETS: a bucket is judged only by its own form): ruling 1
    made Noah's open Family Camp 3 registration count, so his summer ask was ambiguous. The household did not file
    Family Camp, so that registration is in no filed bucket and no longer counts: the ask is Starter Camp 1's, by date.
    With Family Camp filed and open it still counts (test_a_filed_open_family_camp_registration_still_makes_...)."""
    result = run(
        [summer(EMMA, JOHNSON, "Session 2"), NOAHS_OWN],
        [dated(EMMA, SESSION_2), dated(NOAH, STARTER_1, day="2026-11-12"), dated(NOAH, FC3, day="2027-03-01")],
        [AskHistoryRow(NOAH, 1500.0, ASK_AT)],
        requests=[request(EMMA, SESSION_2)],
    )
    assert result == RegistrationAskFacts()


def test_a_filed_open_family_camp_registration_still_makes_a_summer_ask_ambiguous_whatever_the_dates() -> None:
    """Ruling 1 where the household DID file Family Camp: Family Camp 3 is enrolled and no family request holds it, so
    Noah's summer ask cannot be told from a Family Camp one."""
    result = run(
        [summer(EMMA, JOHNSON, "Session 2"), NOAHS_OWN, fc_filed()],
        [dated(EMMA, SESSION_2), dated(NOAH, STARTER_1, day="2026-11-12"), dated(NOAH, FC3, day="2027-03-01")],
        [AskHistoryRow(NOAH, 1500.0, ASK_AT)],
        requests=[request(EMMA, SESSION_2)],
    )
    # Both open registrations: Noah's Starter Camp 1, and Family Camp 3's family request (person 0).
    assert facts(result.ambiguous) == [(0, FC3), (NOAH, STARTER_1)]
    assert result.unattributed == ()


def test_a_family_camp_session_the_familys_own_request_holds_does_not_count() -> None:
    """The household filed Family Camp and its form request is on Family Camp 3: that registration is clearly held, so
    Noah's summer ask is matched by date as before (typed at Starter Camp 1's registration)."""
    result = run(
        [summer(EMMA, JOHNSON, "Session 2"), NOAHS_OWN, fc_filed()],
        [dated(EMMA, SESSION_2), dated(NOAH, STARTER_1, day="2026-11-12"), dated(NOAH, FC3, day="2027-03-01")],
        [AskHistoryRow(NOAH, 1500.0, ASK_AT)],
        requests=[request(EMMA, SESSION_2), request(0, FC3, program="family_camp")],
    )
    assert result == RegistrationAskFacts()


def test_a_held_registration_the_same_day_still_makes_the_ask_ambiguous() -> None:
    """Conservative: with one open registration the ask is still matched by date over EVERY enrolled one, held or not,
    as before. Session 2 (held) and Quest (open) registered the same day: which one the ask was for is a guess."""
    result = run(
        [summer(EMMA, JOHNSON, "Session 2")],
        [dated(EMMA, SESSION_2), dated(EMMA, QUEST)],
        [AskHistoryRow(EMMA, 900.0, ASK_AT)],
        requests=[request(EMMA, SESSION_2)],
    )
    assert facts(result.ambiguous) == [(EMMA, QUEST)]


@pytest.mark.parametrize(
    "held_by",
    [
        pytest.param([request(EMMA, SESSION_2, status="withdrawn")], id="withdrawn-request"),
        pytest.param([request(EMMA, SESSION_2, status="duplicate")], id="duplicate-request"),
        pytest.param([request(EMMA, SESSION_2, status="duplicate_pending")], id="duplicate-pending"),
        pytest.param(
            [
                request(
                    EMMA,
                    0,
                    status="unmatched_session",
                    flags=[{"code": "unmatched_session", "detail": {"candidates": [SESSION_2, STARTER_1]}}],
                )
            ],
            id="unmatched-candidate",
        ),
    ],
)
def test_an_uncertain_hold_counts_the_registration_as_open(held_by: list[RequestRecord]) -> None:
    """Any doubt about a hold counts the registration open, so Emma's two enrolled registrations make her TWR ask
    ambiguous instead of guessing it is TWR's."""
    result = run(
        [summer(EMMA, JOHNSON, "Session 2")],
        [dated(EMMA, SESSION_2, day="2026-11-12"), dated(EMMA, TWR, day="2027-09-30")],
        [AskHistoryRow(EMMA, 290.0, "2027-09-30T21:00:00.000+00:00")],
        requests=held_by,
    )
    assert (EMMA, TWR) in facts(result.ambiguous)


# == Ruling 1: Family Camp is the FAMILY's ==============================================================================


def _two_fc(*asks: tuple[int, float, str]) -> tuple[list[FaRow], list[AttendeeDates], list[AskHistoryRow]]:
    """The Johnsons filed Family Camp for Family Camp 3 (their form request holds it) and are also enrolled in Family
    Camp 6, which no request holds. Each ask is (camper, amount, typed at)."""
    attendees = [dated(EMMA, FC3, day="2026-10-01"), dated(NOAH, FC3, day="2026-10-01")]
    attendees += [dated(EMMA, FC6, day="2027-03-01"), dated(NOAH, FC6, day="2027-03-01")]
    history = [AskHistoryRow(person, amount, at) for person, amount, at in asks]
    return [fc_filed()], attendees, history


FC6_DAY = "2027-03-01T18:00:00.000+00:00"
FC3_HELD = [request(0, FC3, program="family_camp")]


def test_one_askers_amount_is_tied_to_the_weekend_it_was_typed_at() -> None:
    fa_rows, attendees, history = _two_fc((NOAH, 1200.0, FC6_DAY))
    assert run(fa_rows, attendees, history, requests=FC3_HELD) == RegistrationAskFacts()


def test_every_asker_at_one_amount_leaves_nothing_unclear() -> None:
    fa_rows, attendees, history = _two_fc((EMMA, 1200.0, FC6_DAY), (NOAH, 1200.0, "2027-03-01T18:05:00.000+00:00"))
    assert run(fa_rows, attendees, history, requests=FC3_HELD) == RegistrationAskFacts()


def test_an_amount_edited_the_same_day_counts_as_its_last_one() -> None:
    """Row 19: captured out of order, the $1,200 typed later is what Noah asked, so the family asked one amount."""
    fa_rows, attendees, history = _two_fc(
        (EMMA, 1200.0, FC6_DAY),
        (NOAH, 1200.0, "2027-03-01T20:05:00.000+00:00"),
        (NOAH, 800.0, "2027-03-01T18:05:00.000+00:00"),
    )
    assert run(fa_rows, attendees, history, requests=FC3_HELD) == RegistrationAskFacts()


def test_two_different_asks_say_the_familys_asks_differ() -> None:
    """Never summed, never the largest: two campers' asks differ, so staff decide."""
    fa_rows, attendees, history = _two_fc((EMMA, 1200.0, FC6_DAY), (NOAH, 800.0, "2027-03-01T18:05:00.000+00:00"))
    result = run(fa_rows, attendees, history, requests=FC3_HELD)
    (fact,) = result.ambiguous
    assert (fact.household_cm_id, fact.person_cm_id, fact.session_cm_id, fact.asks_differ) == (JOHNSON, 0, FC6, True)


TYPED_ELSEWHERE = "2026-11-20T18:00:00.000+00:00"


def test_a_household_that_did_not_file_family_camp_has_no_family_camp_fact() -> None:
    _, attendees, history = _two_fc((NOAH, 1200.0, TYPED_ELSEWHERE))
    assert run([summer(EMMA, JOHNSON, "Session 2")], attendees, history) == RegistrationAskFacts()


def test_a_family_camp_session_any_request_of_the_familys_holds_has_no_fact() -> None:
    fa_rows, attendees, history = _two_fc((NOAH, 1200.0, TYPED_ELSEWHERE))
    assert run(fa_rows, attendees, history, requests=FC3_HELD).unattributed
    for holder in (
        request(0, FC6, program="family_camp"),
        request(0, FC6, program="family_camp", status="duplicate"),
        request(
            0,
            0,
            program="family_camp",
            status="unmatched_session",
            flags=[{"code": "unmatched_session", "detail": {"candidates": [FC3, FC6]}}],
        ),
    ):
        found = run(fa_rows, attendees, history, requests=[*FC3_HELD, holder])
        assert found == RegistrationAskFacts(), holder.status


def test_a_family_camp_asker_also_open_in_summer_is_ambiguous_for_the_family() -> None:
    """Noah is also enrolled in Starter Camp 1, which no request holds, and his own row files summer: his ask is
    ambiguous for the family's Family Camp 6 and for his summer session."""
    fa_rows, attendees, history = _two_fc((NOAH, 1200.0, FC6_DAY))
    attendees.append(dated(NOAH, STARTER_1, day="2026-11-12"))
    result = run([*fa_rows, summer(EMMA, JOHNSON, "Session 2"), NOAHS_OWN], attendees, history, requests=FC3_HELD)
    assert facts(result.ambiguous) == [(0, FC6), (NOAH, STARTER_1)]
    assert all(not f.asks_differ for f in result.ambiguous)


def test_a_family_camp_ask_typed_elsewhere_is_unattributed_for_the_family() -> None:
    fa_rows, attendees, history = _two_fc((NOAH, 1200.0, "2026-11-20T18:00:00.000+00:00"))
    result = run(fa_rows, attendees, history, requests=FC3_HELD)
    assert [(f.person_cm_id, f.session_cm_id, f.predates) for f in result.unattributed] == [(0, FC6, True)]


@pytest.mark.asyncio
async def test_form_intake_says_the_familys_asks_differ() -> None:
    store = make_store()
    store.fa_rows = [fc_filed()]
    for person in (EMMA, NOAH):
        register(store, person, JOHNSON, FC3, day="2026-10-01")
        register(store, person, JOHNSON, FC6, day="2027-03-01")
    ask(store, EMMA, 1200.0, FC6_DAY)
    ask(store, NOAH, 800.0, "2027-03-01T18:05:00.000+00:00")
    await build(store)
    family = await form_intake_row(store, 0)
    assert (family.why_not, family.why_not_detail) == ("registration_ask_ambiguous", "family_asks_differ")
    assert [(f.session_cm_id, f.amounts) for f in family.family_asks] == [(FC6, [1200.0, 800.0])]
