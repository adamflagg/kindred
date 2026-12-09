"""OD-19 (owner rulings 2026-12-08): the 2027 registration-ask rule, reworked.

Ruling 2, verbatim: "if they aren't enrolled, they can't fill out the actual aid form, only the indicator they may ask
for aid". Only ENROLLED (status 2) registrations count toward an ask's match: a waitlisted, applied, incomplete,
cancelled or withdrawn registration the same day no longer makes it ambiguous. A rule-made request on a session the
camper has left carries `not_enrolled` for staff, as a staff-resolved request does, and the next run makes the request
on the session they are now enrolled in.

Ruling 3: a family that edits its ask after the rule froze a request. The request's addition says "Family's ask is now
$X (changed <date>); this request was made at $Y", and Form intake's Needs a look (so Today's Form intake line) carries
`registration_ask_changed` until staff Mark Reviewed it. Nothing changes the request: Remove stays permanent and the
freeze stays.

Ruling 1 (owner 2026-12-08: "1 - b, but still conservative on the criteria guessing"; "families request for FC"). The camper ask
(CA-) is shared by summer, B*Mitzvah and Family Camp registrations. A camper ENROLLED in two or more of those that no
live request or addition CLEARLY holds has an ask that is ambiguous for every one of them, whatever the dates. Any
doubt about a hold counts the registration as open, so the guess always falls toward "ambiguous", never toward making a
request. Family Camp is now a target, as a FAMILY request (person 0, household x session), made only when every
attributable ask of the household's campers in that session is the same amount.

Per-camper filing (owner 2026-12-09, "each child needs their own form, basically"): summer and B*Mitzvah are filed by the
camper's OWN row, so a shape that needs Noah's ask to make or block a request gives him his own summer row (`NOAHS_OWN`,
naming Session 2, which these shapes never target). Family Camp stays the household's.

Fictional families only (tests/CLAUDE.md); the helpers are PR 4b's own."""

from __future__ import annotations

from dataclasses import replace
from typing import Any

import pytest

from api.schemas.financial_aid_form_intake import BecameOut, FormIntakeRowOut
from api.services.financial_aid_addition_view import addition_view, additions_by_request_key
from api.services.financial_aid_casework_service import FinancialAidCaseworkService
from api.services.financial_aid_form_intake import FormIntakeService
from api.services.financial_aid_household import RequestSpec
from api.services.financial_aid_intake_types import AdditionRecord, FaRow, RequestRecord, SessionResolution
from api.services.financial_aid_registration_ask import (
    AskFact,
    AskHistoryRow,
    AttendeeDates,
    RegistrationAskResult,
    ask_changes,
    registration_ask_additions,
)
from api.services.financial_aid_today import _form_intake_line
from tests.unit.api.services.financial_aid_fakes import YEAR, FakeAidStore, fa_row
from tests.unit.api.services.test_financial_aid_registration_ask import (
    ACTOR,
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
    rule_made,
    set_status,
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
def test_a_same_day_registration_that_is_not_enrolled_no_longer_makes_the_ask_ambiguous(status: int) -> None:
    """Noah (his own row files summer) is enrolled in Taste of Camp 1 and, the same day, holds another summer
    registration that is not enrolled. Before OD-19 that made his ask ambiguous; now it is his Taste of Camp 1's."""
    result = registration_ask_additions(
        YEAR,
        fa_rows=[summer(EMMA, JOHNSON, "Session 2"), NOAHS_OWN],
        sessions=SEASON_SESSIONS,
        attendees=[dated(EMMA, SESSION_2), dated(NOAH, TASTE_1), dated(NOAH, QUEST, status)],
        history=[AskHistoryRow(NOAH, 1500.0, ASK_AT)],
        additions=[],
        requests=[],
    )
    assert [(a.person_cm_id, a.session_cm_id, a.program_key, a.ask) for a in result.additions] == [
        (NOAH, TASTE_1, "summer", 1500.0)
    ]
    assert (result.ambiguous, result.unattributed) == ((), ())


def test_two_enrolled_registrations_the_same_day_are_still_ambiguous() -> None:
    result = registration_ask_additions(
        YEAR,
        fa_rows=[summer(EMMA, JOHNSON, "Session 2"), NOAHS_OWN],
        sessions=SEASON_SESSIONS,
        attendees=[dated(EMMA, SESSION_2), dated(NOAH, TASTE_1), dated(NOAH, QUEST)],
        history=[AskHistoryRow(NOAH, 1500.0, ASK_AT)],
        additions=[],
        requests=[],
    )
    assert result.additions == ()
    assert sorted((f.person_cm_id, f.session_cm_id) for f in result.ambiguous) == [(NOAH, TASTE_1), (NOAH, QUEST)]


def _waitlist_store() -> FakeAidStore:
    """Noah registered the same day for Quest (waitlisted) and Taste of Camp 1 (enrolled, the backup). His own form
    names Session 2, registered earlier."""
    store = make_store()
    store.fa_rows = [summer(EMMA, JOHNSON, "Session 2"), NOAHS_OWN]
    register(store, EMMA, JOHNSON, SESSION_2, day="2026-10-01")
    register(store, NOAH, JOHNSON, SESSION_2, day="2026-10-01")
    register(store, NOAH, JOHNSON, TASTE_1, day=ASK_DAY)
    register(store, NOAH, JOHNSON, QUEST, day=ASK_DAY, status=8)
    ask(store, NOAH, 1500.0, ASK_AT)
    return store


@pytest.mark.asyncio
async def test_an_enrolled_session_beside_a_waitlisted_one_gets_the_request_and_form_intake_says_no_ambiguity() -> None:
    store = _waitlist_store()
    report = await build(store)
    assert made(store) == [(NOAH, TASTE_1, "summer", 1500.0)]
    assert (report.registration_ask_ambiguous, report.registration_ask_unattributed) == (0, 0)
    noah = next(r for r in (await FormIntakeService(store).forms(YEAR)).rows if r.person_cm_id == NOAH)
    assert noah.why_not is None


@pytest.mark.asyncio
async def test_a_camper_who_clears_the_waitlist_and_drops_the_backup_is_flagged_then_gets_the_new_sessions_request() -> (
    None
):
    store = _waitlist_store()
    await build(store)
    (backup,) = rule_made(store)
    # Quest clears the waitlist; the family drops the Taste of Camp 1 backup.
    set_status(store, NOAH, QUEST, 2)
    set_status(store, NOAH, TASTE_1, 32)
    report = await build(store)
    # The frozen request stays, flagged for staff, and its addition is never retired by the rule.
    assert store.additions[backup.id].live
    (old,) = [r for r in store.requests.values() if r.program_option_key == f"registration_ask:{TASTE_1}"]
    assert old.status == "active"
    assert any(f.get("code") == "not_enrolled" for f in old.flags)
    # Quest is now the one enrolled registration the ask's day registered: its own request, at the same ask.
    assert made(store) == [(NOAH, TASTE_1, "summer", 1500.0), (NOAH, QUEST, "summer", 1500.0)]
    assert report.registration_ask_added == 1
    # Form intake says why the old one is not on a session any more.
    noah = next(r for r in (await FormIntakeService(store).forms(YEAR)).rows if r.person_cm_id == NOAH)
    (old_became,) = [b for b in noah.became if b.request_id == old.id]
    assert old_became.why == "not_enrolled"


# == Ruling 3: the family's ask changed after the request was frozen ======================================================


def _fired_store() -> FakeAidStore:
    """Emma's TWR ask of $290 made a request (row 1's shape)."""
    store = make_store()
    store.fa_rows = [summer(EMMA, JOHNSON, "Session 2")]
    register(store, EMMA, JOHNSON, SESSION_2, day="2026-11-12")
    register(store, EMMA, JOHNSON, TWR, day="2027-09-30")
    ask(store, EMMA, 290.0, "2027-09-30T21:00:00.000+00:00")
    return store


def _captured(store: FakeAidStore, amount: float, at: str, observed: str) -> None:
    """A later history row, captured by Kindred at `observed`."""
    store.ask_history.append(
        AskHistoryRow(EMMA, amount, at, observed_at=observed, created=f"{len(store.ask_history):04d}")
    )


async def _emma_became(store: FakeAidStore) -> tuple[FormIntakeRowOut, BecameOut]:
    emma = next(r for r in (await FormIntakeService(store).forms(YEAR)).rows if r.person_cm_id == EMMA)
    (became,) = [b for b in emma.became if b.origin == "registration_ask"]
    return emma, became


@pytest.mark.asyncio
async def test_an_ask_edited_after_the_freeze_is_shown_and_never_applied() -> None:
    store = _fired_store()
    await build(store)
    (addition,) = rule_made(store)
    await FinancialAidCaseworkService(store).review_addition(YEAR, addition.id, ACTOR)
    # The family edits the ask in CampMinder on October 5 (camp time); Kindred captures it that night.
    _captured(store, 600.0, "2027-10-05T21:00:00.000+00:00", "2027-10-06 04:00:00.000Z")
    report = await build(store)
    assert report.operation_id == ""  # the request is never touched
    assert made(store) == [(EMMA, TWR, "summer", 290.0)]
    emma, became = await _emma_became(store)
    assert became.ask == 290.0
    assert became.ask_changed is not None
    assert (became.ask_changed.amount, became.ask_changed.changed_on, became.ask_changed.made_at) == (
        600.0,
        "2027-10-05",
        290.0,
    )
    assert became.ask_changed.reviewed is False
    assert emma.look_reasons == ["registration_ask_changed"]


@pytest.mark.asyncio
async def test_today_carries_the_changed_ask_on_its_form_intake_line() -> None:
    store = _fired_store()
    await build(store)
    (addition,) = rule_made(store)
    await FinancialAidCaseworkService(store).review_addition(YEAR, addition.id, ACTOR)
    _captured(store, 600.0, "2027-10-05T21:00:00.000+00:00", "2027-10-06 04:00:00.000Z")
    line = _form_intake_line(await FormIntakeService(store).needs_a_look(YEAR))
    assert line.items == 1
    assert [r.code for r in line.reasons] == ["registration_ask_changed"]


@pytest.mark.asyncio
async def test_a_change_to_zero_is_a_change_too() -> None:
    """The family took the ask back: the request stays (row 13), and staff are told."""
    store = _fired_store()
    await build(store)
    _captured(store, 0.0, "2027-10-09T21:00:00.000+00:00", "2027-10-10 04:00:00.000Z")
    _, became = await _emma_became(store)
    assert became.ask_changed is not None
    assert (became.ask_changed.amount, became.ask_changed.made_at) == (0.0, 290.0)


@pytest.mark.asyncio
async def test_an_ask_that_returns_to_the_frozen_amount_is_no_change() -> None:
    store = _fired_store()
    await build(store)
    _captured(store, 600.0, "2027-10-05T21:00:00.000+00:00", "2027-10-06 04:00:00.000Z")
    _captured(store, 290.0, "2027-10-07T21:00:00.000+00:00", "2027-10-08 04:00:00.000Z")
    emma, became = await _emma_became(store)
    assert became.ask_changed is None
    assert "registration_ask_changed" not in emma.look_reasons


@pytest.mark.asyncio
async def test_no_change_says_nothing() -> None:
    store = _fired_store()
    await build(store)
    emma, became = await _emma_became(store)
    assert became.ask_changed is None
    assert emma.look_reasons == ["registration_ask_unreviewed"]


@pytest.mark.asyncio
async def test_mark_reviewed_after_the_change_clears_the_look_and_keeps_the_note() -> None:
    store = _fired_store()
    await build(store)
    (addition,) = rule_made(store)
    service = FinancialAidCaseworkService(store)
    await service.review_addition(YEAR, addition.id, ACTOR)
    _captured(store, 600.0, "2027-10-05T21:00:00.000+00:00", "2099-10-06 04:00:00.000Z")  # captured after the stamp
    await service.review_addition(YEAR, addition.id, "director@example.com")
    # Reviewed again: a new stamp, by the person who saw the change.
    assert store.additions[addition.id].reviewed_by == "director@example.com"
    (restamp,) = [row for row in store.change_log if row["action"] == "review_added_request"][1:]
    assert restamp["before"]["reviewed_by"] == ACTOR
    emma, became = await _emma_became(store)
    assert became.ask_changed is not None
    assert became.ask_changed.reviewed is False  # captured in 2099: still after the stamp
    # A review stamped after the capture clears it.
    store.additions[addition.id] = replace(store.additions[addition.id], reviewed_at="2099-10-07 00:00:00.000Z")
    emma, became = await _emma_became(store)
    assert became.ask_changed is not None
    assert became.ask_changed.reviewed is True
    assert (became.ask_changed.amount, became.ask_changed.made_at) == (600.0, 290.0)  # the note stays
    assert emma.look_reasons == []


@pytest.mark.asyncio
async def test_mark_reviewed_with_no_new_change_still_changes_nothing() -> None:
    """PR 4b's contract stands: a second Mark Reviewed with nothing new keeps the first stamp."""
    store = _fired_store()
    await build(store)
    (addition,) = rule_made(store)
    service = FinancialAidCaseworkService(store)
    await service.review_addition(YEAR, addition.id, ACTOR)
    first = store.additions[addition.id]
    await service.review_addition(YEAR, addition.id, "director@example.com")
    assert store.additions[addition.id].reviewed_at == first.reviewed_at
    assert store.additions[addition.id].reviewed_by == ACTOR


@pytest.mark.asyncio
async def test_a_removed_rule_made_request_shows_no_changed_ask() -> None:
    store = _fired_store()
    await build(store)
    (addition,) = rule_made(store)
    await FinancialAidCaseworkService(store).retire_addition(YEAR, addition.id, "Asked in error", ACTOR)
    await build(store)
    _captured(store, 600.0, "2027-10-05T21:00:00.000+00:00", "2027-10-06 04:00:00.000Z")
    emma, became = await _emma_became(store)
    assert became.ask_changed is None
    assert "registration_ask_changed" not in emma.look_reasons


@pytest.mark.asyncio
async def test_a_staff_added_request_never_shows_a_changed_ask() -> None:
    """Only the rule froze an ask from the registration form; a staff Add a Request… typed its own."""
    store = _fired_store()
    await build(store)
    (addition,) = rule_made(store)
    store.additions[addition.id] = replace(addition, source="staff", actor=ACTOR)
    _captured(store, 600.0, "2027-10-05T21:00:00.000+00:00", "2027-10-06 04:00:00.000Z")
    _, became = await _emma_became(store)
    assert became.ask_changed is None


# == Ruling 1: "always ambiguous" over the OPEN enrolled registrations (reading b) =========================================

FC3, FC6 = 1000201, 1000202


def run(
    fa_rows: list[FaRow],
    attendees: list[AttendeeDates],
    history: list[AskHistoryRow],
    *,
    requests: list[RequestRecord] | None = None,
    additions: list[AdditionRecord] | None = None,
) -> RegistrationAskResult:
    return registration_ask_additions(
        YEAR,
        fa_rows=fa_rows,
        sessions=SEASON_SESSIONS,
        attendees=attendees,
        history=history,
        additions=additions or [],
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


def addition(person: int, session: int, *, program: str = "summer", retired: bool = False) -> AdditionRecord:
    return AdditionRecord(
        id=f"add{person}{session}",
        year=YEAR,
        household_cm_id=JOHNSON,
        person_cm_id=person,
        program_key=program,
        session_cm_id=session,
        ask=800.0,
        source="staff",
        reason="Called in",
        actor=ACTOR,
        retired_at="2027-02-01 00:00:00.000Z" if retired else "",
    )


def fc_filed(person: int = EMMA, text: str = "Family Camp 3") -> FaRow:
    return fa_row(person, JOHNSON, fc=text, fc_ask=900.0, total_gross_income=85000.0)


def facts(found: tuple[AskFact, ...]) -> list[tuple[int, int]]:
    return sorted((f.person_cm_id, f.session_cm_id) for f in found)


def test_twr_beside_a_summer_session_the_form_holds_is_still_attributed_by_date() -> None:
    """Row 1's shape, the case reading (b) keeps: Session 2 is clearly held (the form's request is on it), so TWR is the
    one open registration and the ask typed at TWR's registration is TWR's."""
    result = run(
        [summer(EMMA, JOHNSON, "Session 2")],
        [dated(EMMA, SESSION_2, day="2026-11-12"), dated(EMMA, TWR, day="2027-09-30")],
        [AskHistoryRow(EMMA, 290.0, "2027-09-30T21:00:00.000+00:00")],
        requests=[request(EMMA, SESSION_2)],
    )
    assert [(a.person_cm_id, a.session_cm_id, a.ask) for a in result.additions] == [(EMMA, TWR, 290.0)]


def test_two_open_enrolled_registrations_make_the_ask_ambiguous_whatever_the_dates() -> None:
    """Noah (his own row files summer) is enrolled in Taste of Camp 1 and, months later, Quest; his ask is dated at
    Quest. Both are open, so one amount on a shared field cannot be split: ambiguous for both."""
    result = run(
        [summer(EMMA, JOHNSON, "Session 2"), NOAHS_OWN],
        [dated(EMMA, SESSION_2), dated(NOAH, TASTE_1, day="2026-11-12"), dated(NOAH, QUEST, day="2027-02-19")],
        [AskHistoryRow(NOAH, 1500.0, "2027-02-19T18:00:00.000+00:00")],
        requests=[request(EMMA, SESSION_2)],
    )
    assert result.additions == ()
    assert facts(result.ambiguous) == [(NOAH, TASTE_1), (NOAH, QUEST)]
    assert result.unattributed == ()


def test_an_open_family_camp_registration_the_household_did_not_file_leaves_the_summer_ask_to_its_date() -> None:
    """Flipped by per-camper filing (owner 2026-12-09; IN-BUCKETS: a bucket is judged only by its own form): ruling 1
    made Noah's open Family Camp 3 registration count, so his summer ask was ambiguous. The household did not file
    Family Camp, so that registration is in no filed bucket and no longer counts: the ask is Taste of Camp 1's, by date.
    With Family Camp filed and open it still counts (test_a_filed_open_family_camp_registration_still_makes_...)."""
    result = run(
        [summer(EMMA, JOHNSON, "Session 2"), NOAHS_OWN],
        [dated(EMMA, SESSION_2), dated(NOAH, TASTE_1, day="2026-11-12"), dated(NOAH, FC3, day="2027-03-01")],
        [AskHistoryRow(NOAH, 1500.0, ASK_AT)],
        requests=[request(EMMA, SESSION_2)],
    )
    assert [(a.person_cm_id, a.session_cm_id, a.ask) for a in result.additions] == [(NOAH, TASTE_1, 1500.0)]
    assert result.ambiguous == ()


def test_a_filed_open_family_camp_registration_still_makes_a_summer_ask_ambiguous_whatever_the_dates() -> None:
    """Ruling 1 where the household DID file Family Camp: Family Camp 3 is enrolled and no family request holds it, so
    Noah's summer ask cannot be told from a Family Camp one."""
    result = run(
        [summer(EMMA, JOHNSON, "Session 2"), NOAHS_OWN, fc_filed()],
        [dated(EMMA, SESSION_2), dated(NOAH, TASTE_1, day="2026-11-12"), dated(NOAH, FC3, day="2027-03-01")],
        [AskHistoryRow(NOAH, 1500.0, ASK_AT)],
        requests=[request(EMMA, SESSION_2)],
    )
    assert result.additions == ()
    # Both open registrations: Noah's Taste of Camp 1, and Family Camp 3's family request (person 0).
    assert facts(result.ambiguous) == [(0, FC3), (NOAH, TASTE_1)]
    assert result.unattributed == ()


def test_a_family_camp_session_the_familys_own_request_holds_does_not_count() -> None:
    """The household filed Family Camp and its form request is on Family Camp 3: that registration is clearly held, so
    Noah's summer ask is matched by date as before (typed at Taste of Camp 1's registration)."""
    result = run(
        [summer(EMMA, JOHNSON, "Session 2"), NOAHS_OWN, fc_filed()],
        [dated(EMMA, SESSION_2), dated(NOAH, TASTE_1, day="2026-11-12"), dated(NOAH, FC3, day="2027-03-01")],
        [AskHistoryRow(NOAH, 1500.0, ASK_AT)],
        requests=[request(EMMA, SESSION_2), request(0, FC3, program="family_camp")],
    )
    assert [(a.person_cm_id, a.session_cm_id, a.ask) for a in result.additions] == [(NOAH, TASTE_1, 1500.0)]


def test_a_held_registration_the_same_day_still_makes_the_ask_ambiguous() -> None:
    """Conservative: with one open registration the ask is still matched by date over EVERY enrolled one, held or not,
    as before. Session 2 (held) and Quest (open) registered the same day: which one the ask was for is a guess."""
    result = run(
        [summer(EMMA, JOHNSON, "Session 2")],
        [dated(EMMA, SESSION_2), dated(EMMA, QUEST)],
        [AskHistoryRow(EMMA, 900.0, ASK_AT)],
        requests=[request(EMMA, SESSION_2)],
    )
    assert result.additions == ()
    assert facts(result.ambiguous) == [(EMMA, QUEST)]


@pytest.mark.parametrize(
    ("held_by", "label"),
    [
        pytest.param({"requests": [request(EMMA, SESSION_2, status="withdrawn")]}, "withdrawn", id="withdrawn-request"),
        pytest.param({"requests": [request(EMMA, SESSION_2, status="duplicate")]}, "duplicate", id="duplicate-request"),
        pytest.param(
            {"requests": [request(EMMA, SESSION_2, status="duplicate_pending")]}, "pending", id="duplicate-pending"
        ),
        pytest.param(
            {
                "requests": [
                    request(
                        EMMA,
                        0,
                        status="unmatched_session",
                        flags=[{"code": "unmatched_session", "detail": {"candidates": [SESSION_2, TASTE_1]}}],
                    )
                ]
            },
            "unmatched",
            id="unmatched-candidate",
        ),
        pytest.param({"additions": [addition(EMMA, SESSION_2, retired=True)]}, "retired", id="retired-addition"),
    ],
)
def test_an_uncertain_hold_counts_the_registration_as_open(held_by: dict[str, Any], label: str) -> None:
    """Any doubt about a hold counts the registration open, so Emma's two enrolled registrations make her TWR ask
    ambiguous instead of guessing it is TWR's."""
    result = run(
        [summer(EMMA, JOHNSON, "Session 2")],
        [dated(EMMA, SESSION_2, day="2026-11-12"), dated(EMMA, TWR, day="2027-09-30")],
        [AskHistoryRow(EMMA, 290.0, "2027-09-30T21:00:00.000+00:00")],
        **held_by,
    )
    assert result.additions == (), label
    assert (EMMA, TWR) in facts(result.ambiguous), label


def test_a_live_staff_addition_clearly_holds_its_session() -> None:
    result = run(
        [summer(EMMA, JOHNSON, "Session 2")],
        [dated(EMMA, SESSION_2, day="2026-11-12"), dated(EMMA, TWR, day="2027-09-30")],
        [AskHistoryRow(EMMA, 290.0, "2027-09-30T21:00:00.000+00:00")],
        additions=[addition(EMMA, SESSION_2)],
    )
    assert [(a.person_cm_id, a.session_cm_id) for a in result.additions] == [(EMMA, TWR)]


def test_a_retired_addition_still_blocks_its_own_slot_forever() -> None:
    """Remove is permanent: the slot of a retired addition is never made again, and it holds nothing either."""
    result = run(
        [summer(EMMA, JOHNSON, "Session 2")],
        [dated(NOAH, SESSION_2)],
        [AskHistoryRow(NOAH, 1500.0, ASK_AT)],
        additions=[addition(NOAH, SESSION_2, retired=True)],
    )
    assert (result.additions, result.ambiguous, result.unattributed) == ((), (), ())


# == Ruling 1: Family Camp as a FAMILY request ==============================================================================


def _two_fc(*asks: tuple[int, float, str]) -> tuple[list[FaRow], list[AttendeeDates], list[AskHistoryRow]]:
    """The Johnsons filed Family Camp for Family Camp 3 (their form request holds it) and are also enrolled in Family
    Camp 6, where the rule may make the family's request. Each ask is (camper, amount, typed at)."""
    attendees = [dated(EMMA, FC3, day="2026-10-01"), dated(NOAH, FC3, day="2026-10-01")]
    attendees += [dated(EMMA, FC6, day="2027-03-01"), dated(NOAH, FC6, day="2027-03-01")]
    history = [AskHistoryRow(person, amount, at) for person, amount, at in asks]
    return [fc_filed()], attendees, history


FC6_DAY = "2027-03-01T18:00:00.000+00:00"
FC3_HELD = [request(0, FC3, program="family_camp")]


def test_one_asker_makes_the_familys_family_camp_request() -> None:
    fa_rows, attendees, history = _two_fc((NOAH, 1200.0, FC6_DAY))
    result = run(fa_rows, attendees, history, requests=FC3_HELD)
    assert [(a.household_cm_id, a.person_cm_id, a.session_cm_id, a.program_key, a.ask) for a in result.additions] == [
        (JOHNSON, 0, FC6, "family_camp", 1200.0)
    ]
    assert (result.ambiguous, result.unattributed) == ((), ())


def test_every_asker_at_one_amount_makes_one_request_at_that_amount() -> None:
    fa_rows, attendees, history = _two_fc((EMMA, 1200.0, FC6_DAY), (NOAH, 1200.0, "2027-03-01T18:05:00.000+00:00"))
    result = run(fa_rows, attendees, history, requests=FC3_HELD)
    assert [(a.person_cm_id, a.session_cm_id, a.ask) for a in result.additions] == [(0, FC6, 1200.0)]


def test_two_different_asks_make_no_request_and_say_the_familys_asks_differ() -> None:
    """Never summed, never the largest: two campers' asks differ, so staff decide."""
    fa_rows, attendees, history = _two_fc((EMMA, 1200.0, FC6_DAY), (NOAH, 800.0, "2027-03-01T18:05:00.000+00:00"))
    result = run(fa_rows, attendees, history, requests=FC3_HELD)
    assert result.additions == ()
    (fact,) = result.ambiguous
    assert (fact.household_cm_id, fact.person_cm_id, fact.session_cm_id, fact.asks_differ) == (JOHNSON, 0, FC6, True)


def test_a_household_that_did_not_file_family_camp_gets_no_family_camp_request() -> None:
    _, attendees, history = _two_fc((NOAH, 1200.0, FC6_DAY))
    result = run([summer(EMMA, JOHNSON, "Session 2")], attendees, history)
    assert result.additions == ()


def test_a_family_camp_session_any_request_of_the_familys_holds_gets_none() -> None:
    fa_rows, attendees, history = _two_fc((NOAH, 1200.0, FC6_DAY))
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
        assert run(fa_rows, attendees, history, requests=[*FC3_HELD, holder]).additions == (), holder.status


def test_a_removed_family_camp_request_is_never_made_again() -> None:
    fa_rows, attendees, history = _two_fc((NOAH, 1200.0, FC6_DAY))
    removed = replace(addition(0, FC6, program="family_camp", retired=True), source="registration_ask")
    result = run(fa_rows, attendees, history, requests=FC3_HELD, additions=[removed])
    assert (result.additions, result.ambiguous, result.unattributed) == ((), (), ())


def test_a_family_camp_asker_also_open_in_summer_is_ambiguous_for_the_family() -> None:
    """Noah is also enrolled in Taste of Camp 1, which no request holds, and his own row files summer: his ask is
    ambiguous, so the family's Family Camp 6 request is not made (and his summer session is not either)."""
    fa_rows, attendees, history = _two_fc((NOAH, 1200.0, FC6_DAY))
    attendees.append(dated(NOAH, TASTE_1, day="2026-11-12"))
    result = run([*fa_rows, summer(EMMA, JOHNSON, "Session 2"), NOAHS_OWN], attendees, history, requests=FC3_HELD)
    assert result.additions == ()
    assert facts(result.ambiguous) == [(0, FC6), (NOAH, TASTE_1)]
    assert all(not f.asks_differ for f in result.ambiguous)


def test_a_family_camp_ask_typed_elsewhere_is_unattributed_for_the_family() -> None:
    fa_rows, attendees, history = _two_fc((NOAH, 1200.0, "2026-11-20T18:00:00.000+00:00"))
    result = run(fa_rows, attendees, history, requests=FC3_HELD)
    assert result.additions == ()
    assert [(f.person_cm_id, f.session_cm_id, f.predates) for f in result.unattributed] == [(0, FC6, True)]


@pytest.mark.asyncio
async def test_the_family_camp_request_is_priced_by_the_billed_headcount_as_a_form_made_one_is() -> None:
    """End to end: intake makes the family's request through its own household-level path (headcount from billing)."""
    from api.services.financial_aid_intake_types import BillingLine

    store = make_store()
    store.fa_rows = [fc_filed()]
    register(store, EMMA, JOHNSON, FC3, day="2026-10-01")
    register(store, EMMA, JOHNSON, FC6, day="2027-03-01")
    ask(store, EMMA, 1200.0, FC6_DAY)
    store.billing = [
        BillingLine(JOHNSON, 0, 0, 17006, "Family Camp 6", "Family Camp 6 - Adult", 2, 600.0, False),
        BillingLine(JOHNSON, EMMA, FC6, 17006, "Family Camp 6", "Family Camp 6 - Child", 1, 600.0, False),
    ]
    report = await build(store)
    assert made(store) == [(0, FC6, "family_camp", 1200.0)]
    assert report.registration_ask_added == 1
    (fc,) = [r for r in store.requests.values() if r.program_option_key == f"registration_ask:{FC6}"]
    assert (fc.person_cm_id, fc.household_cm_id, fc.status) == (0, JOHNSON, "active")
    assert fc.headcount_source == "billed"
    second = await build(store)
    assert second.registration_ask_added == 0


@pytest.mark.asyncio
async def test_form_intake_says_the_familys_asks_differ() -> None:
    store = make_store()
    store.fa_rows = [fc_filed()]
    for person in (EMMA, NOAH):
        register(store, person, JOHNSON, FC3, day="2026-10-01")
        register(store, person, JOHNSON, FC6, day="2027-03-01")
    ask(store, EMMA, 1200.0, FC6_DAY)
    ask(store, NOAH, 800.0, "2027-03-01T18:05:00.000+00:00")
    report = await build(store)
    assert made(store) == []
    assert report.registration_ask_ambiguous == 1
    family = next(
        r
        for r in (await FormIntakeService(store).forms(YEAR)).rows
        if r.household_cm_id == JOHNSON and r.person_cm_id == 0
    )
    assert (family.why_not, family.why_not_detail) == ("registration_ask_ambiguous", "family_asks_differ")


@pytest.mark.asyncio
async def test_a_family_camp_request_shows_a_changed_ask_from_its_campers() -> None:
    store = make_store()
    store.fa_rows = [fc_filed()]
    register(store, EMMA, JOHNSON, FC3, day="2026-10-01")
    register(store, EMMA, JOHNSON, FC6, day="2027-03-01")
    ask(store, EMMA, 1200.0, FC6_DAY)
    await build(store)
    _captured(store, 1500.0, "2027-04-02T18:00:00.000+00:00", "2027-04-03 04:00:00.000Z")
    family = next(
        r
        for r in (await FormIntakeService(store).forms(YEAR)).rows
        if r.household_cm_id == JOHNSON and r.person_cm_id == 0
    )
    (became,) = [b for b in family.became if b.origin == "registration_ask"]
    assert became.ask_changed is not None
    assert (became.ask_changed.amount, became.ask_changed.changed_on, became.ask_changed.made_at) == (
        1500.0,
        "2027-04-02",
        1200.0,
    )
    assert "registration_ask_changed" in family.look_reasons


# == Review findings (code-review xhigh on #3463) ===========================================================================

HEBREW = 1000701
RULE_ADD = AdditionRecord(
    id="addrule0000001",
    year=YEAR,
    household_cm_id=JOHNSON,
    person_cm_id=EMMA,
    program_key="summer",
    session_cm_id=TWR,
    ask=290.0,
    source="registration_ask",
    reason="CampMinder registration ask $290",
    actor="system:registration_ask",
)
TWR_ROW = dated(EMMA, TWR, day="2027-09-30")


def test_a_later_ask_typed_at_another_registration_is_not_a_change_to_this_request() -> None:
    """Row 12's shape: the $1,500 was typed at a Hebrew-school registration, so it says nothing about the TWR ask."""
    history = [
        AskHistoryRow(EMMA, 290.0, "2027-09-30T21:00:00.000+00:00", "2027-10-01 04:00:00.000Z"),
        AskHistoryRow(EMMA, 1500.0, "2027-10-20T20:00:00.000+00:00", "2027-10-21 04:00:00.000Z"),
    ]
    attendees = [TWR_ROW, dated(EMMA, HEBREW, day="2027-10-20")]
    assert ask_changes([RULE_ADD], history, attendees) == {}
    # Typed on a day with no registration: the family edited it.
    assert RULE_ADD.id in ask_changes([RULE_ADD], history, [TWR_ROW])


def test_an_ask_typed_at_a_new_registration_the_day_this_one_was_cancelled_is_not_a_change_to_it() -> None:
    """B3's dropped-session shape (preview, 2026-12-08): the camper cancels Taste 1 and registers for Quest the same
    day, typing $1,800 there. The cancellation's status date is not a registration where an ask is typed, so the $1,800
    belongs to Quest and says nothing about the Taste 1 request."""
    taste = replace(RULE_ADD, session_cm_id=TASTE_1, ask=1500.0)
    history = [
        AskHistoryRow(EMMA, 1500.0, "2027-01-10T19:00:00.000+00:00", "2027-01-11 04:00:00.000Z"),
        AskHistoryRow(EMMA, 1800.0, "2027-03-02T19:05:00.000+00:00", "2027-03-03 04:00:00.000Z"),
    ]
    cancelled = AttendeeDates(EMMA, JOHNSON, TASTE_1, 32, "2027-01-10 00:00:00.000Z", "2027-03-02 19:00:00.000Z")
    attendees = [cancelled, dated(EMMA, QUEST, day="2027-03-02")]
    assert ask_changes([taste], history, attendees) == {}


def test_a_change_typed_the_day_another_session_was_cancelled_is_still_a_change() -> None:
    """Review finding (2026-12-08): cancelling another session the day the family lowers its ask does not hide the
    change. The cancellation's status date is no registration, so the new amount is still this request's."""
    history = [
        AskHistoryRow(EMMA, 290.0, "2027-09-30T21:00:00.000+00:00", "2027-10-01 04:00:00.000Z"),
        AskHistoryRow(EMMA, 600.0, "2027-10-20T19:05:00.000+00:00", "2027-10-21 04:00:00.000Z"),
    ]
    cancelled = AttendeeDates(EMMA, JOHNSON, SESSION_2, 32, "2027-01-10 00:00:00.000Z", "2027-10-20 19:00:00.000Z")
    change = ask_changes([RULE_ADD], history, [TWR_ROW, cancelled])[RULE_ADD.id]
    assert (change.amount, change.changed_on) == (600.0, "2027-10-20")


def test_the_same_amount_saved_again_keeps_the_first_change_and_its_review() -> None:
    history = [
        AskHistoryRow(EMMA, 290.0, "2027-09-30T21:00:00.000+00:00", "2027-10-01 04:00:00.000Z"),
        AskHistoryRow(EMMA, 600.0, "2027-10-05T21:00:00.000+00:00", "2027-10-06 04:00:00.000Z"),
        AskHistoryRow(EMMA, 600.0, "2027-11-01T21:00:00.000+00:00", "2027-11-02 04:00:00.000Z"),
    ]
    reviewed = replace(RULE_ADD, reviewed_at="2027-10-10 00:00:00.000Z", reviewed_by=ACTOR)
    change = ask_changes([reviewed], history, [TWR_ROW])[RULE_ADD.id]
    assert (change.amount, change.changed_on, change.reviewed) == (600.0, "2027-10-05", True)


def test_a_family_change_captured_after_the_review_is_not_reviewed_whichever_camper_changed_last() -> None:
    family = replace(
        RULE_ADD,
        person_cm_id=0,
        program_key="family_camp",
        session_cm_id=FC6,
        ask=1200.0,
        reviewed_at="2027-04-10 00:00:00.000Z",
    )
    history = [
        AskHistoryRow(EMMA, 1200.0, FC6_DAY, "2027-03-02 04:00:00.000Z"),
        AskHistoryRow(NOAH, 1200.0, "2027-03-01T18:05:00.000+00:00", "2027-03-02 04:00:00.000Z"),
        AskHistoryRow(EMMA, 1500.0, "2027-04-05T18:00:00.000+00:00", "2027-04-06 04:00:00.000Z"),
        AskHistoryRow(NOAH, 900.0, "2027-04-02T18:00:00.000+00:00", "2027-04-15 04:00:00.000Z"),  # captured late
    ]
    attendees = [dated(EMMA, FC6, day="2027-03-01"), dated(NOAH, FC6, day="2027-03-01")]
    change = ask_changes([family], history, attendees)[RULE_ADD.id]
    assert change.reviewed is False


def test_in_a_build_a_request_this_run_moves_off_a_session_does_not_hold_it() -> None:
    """The form's answer moved Emma's summer request from Session 2 to Quest this run. After the run Session 2 holds
    nothing, so it is open beside TWR and the TWR ask is ambiguous (as Form intake will read it), not attributed."""
    old = request(EMMA, SESSION_2)
    moved = RequestSpec(
        JOHNSON,
        EMMA,
        "summer",
        "Quest",
        "quest",
        3000.0,
        SessionResolution(QUEST, "enrollment_text", (QUEST,)),
        frozenset({SESSION_2, QUEST, TWR}),
        (),
    )
    result = registration_ask_additions(
        YEAR,
        fa_rows=[summer(EMMA, JOHNSON, "Quest")],
        sessions=SEASON_SESSIONS,
        attendees=[dated(EMMA, SESSION_2), dated(EMMA, QUEST), dated(EMMA, TWR, day="2027-09-30")],
        history=[AskHistoryRow(EMMA, 290.0, "2027-09-30T21:00:00.000+00:00")],
        additions=[],
        requests=[old],
        specs=[moved],
    )
    assert result.additions == ()
    assert (EMMA, TWR) in facts(result.ambiguous)


def test_a_cancelled_or_not_live_request_shows_no_changed_ask_on_any_surface() -> None:
    rule_request = replace(request(EMMA, TWR), program_option_key=f"registration_ask:{TWR}")
    by_key = additions_by_request_key([RULE_ADD])
    changes = ask_changes(
        [RULE_ADD],
        [
            AskHistoryRow(EMMA, 290.0, "2027-09-30T21:00:00.000+00:00", "2027-10-01 04:00:00.000Z"),
            AskHistoryRow(EMMA, 600.0, "2027-10-05T21:00:00.000+00:00", "2027-10-06 04:00:00.000Z"),
        ],
        [TWR_ROW],
    )
    live = addition_view(rule_request, by_key, {}, ask_changes=changes)
    assert live is not None
    assert live.ask_changed is not None
    cancelled = addition_view(rule_request, by_key, {}, cancelled=True, ask_changes=changes)
    assert cancelled is not None
    assert cancelled.ask_changed is None
    duplicate = addition_view(replace(rule_request, status="duplicate"), by_key, {}, ask_changes=changes)
    assert duplicate is not None
    assert duplicate.ask_changed is None
    # Review finding (2026-12-08): CampMinder cancelled it. The card still offers Remove… (only a Kindred cancel refuses
    # it), but the request is out of play, so the household card agrees with Form intake and shows no changed ask.
    by_campminder = addition_view(rule_request, by_key, {}, out_of_play=True, ask_changes=changes)
    assert by_campminder is not None
    assert (by_campminder.cancelled, by_campminder.ask_changed) == (False, None)
