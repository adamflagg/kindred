"""OD-19 gap rows: Mark Reviewed on an enrolled session no request holds (owner ruling, 2026-12-08, verbatim):

"Gap rows (enrolled, no request): YES, Mark Reviewed applies. Build the small backend dismissal, test-first. It records
a reviewed mark per camper × session × season gap, and the row leaves Needs a look and Today's count. Make it a per-gap
stored mark, following how Mark Reviewed already stores other intake reviews: find the existing mechanism and reuse it,
no new pattern. It must be undoable the same way the others are. [...] It also re-flags only if the facts change (the
camper drops and re-enrolls, or a new amount is entered)."

The mark is an aid_intake_gap_reviews row holding the gap's fingerprint (its enrollment and the registration amount);
a gap is reviewed while its row's fingerprint is the gap's current one. Undo deletes the row. Fictional families only
(tests/CLAUDE.md)."""

from __future__ import annotations

from dataclasses import replace

import pytest

from api.constants.collections import AID_INTAKE_GAP_REVIEWS
from api.schemas.financial_aid_form_intake import FormIntakeRowOut
from api.services.financial_aid_casework_service import CaseworkValidationError
from api.services.financial_aid_form_intake import FormIntakeService
from api.services.financial_aid_intake_gap_reviews import (
    ACTION_REOPEN_GAP,
    ACTION_REVIEW_GAP,
    IntakeGapReviewService,
)
from api.services.financial_aid_season_history import ENTITY_KINDS, Subject, subjects_from
from tests.unit.api.services.financial_aid_fakes import YEAR, FakeAidStore, fa_row
from tests.unit.api.services.test_financial_aid_form_intake import camp
from tests.unit.api.services.test_financial_aid_registration_ask import (
    ACTOR,
    EMMA,
    JOHNSON,
    SESSION_2,
    TWR,
    build,
    make_store,
    register,
    set_status,
    summer,
)

OKAFOR, ADA = 1000006, 1000061  # a Family Camp household that never filed the form
FAMILY_CAMP_3, FAMILY_CAMP_6 = 1000201, 1000202


def _emma_in_the_winter_retreat() -> FakeAidStore:
    """The Johnsons file for Emma's Session 2; she is also enrolled in the winter retreat, which no request holds."""
    store = make_store()
    store.fa_rows = [summer(EMMA, JOHNSON, "Session 2")]
    register(store, EMMA, JOHNSON, SESSION_2, day="2026-11-12")
    register(store, EMMA, JOHNSON, TWR, day="2027-01-12")
    return store


async def _gap_store() -> FakeAidStore:
    store = _emma_in_the_winter_retreat()
    await build(store)
    return store


async def _row(store: FakeAidStore, household: int, person: int) -> FormIntakeRowOut:
    rows = (await FormIntakeService(store).forms(YEAR)).rows
    (found,) = [r for r in rows if (r.household_cm_id, r.person_cm_id) == (household, person)]
    return found


async def _today_keys(store: FakeAidStore) -> set[str]:
    return {r.key for r in (await FormIntakeService(store).needs_a_look(YEAR)).rows}


async def _review(store: FakeAidStore, household: int, person: int, *sessions: int) -> int:
    return (await IntakeGapReviewService(store).review(YEAR, household, person, list(sessions), ACTOR)).written


async def _reopen(store: FakeAidStore, household: int, person: int, *sessions: int) -> int:
    return (await IntakeGapReviewService(store).reopen(YEAR, household, person, list(sessions), ACTOR)).written


def _reenrol(store: FakeAidStore, person: int, session: int, on: str) -> None:
    """The camper dropped the session and enrolled again: the registration's status date (PostDate) moves to `on`."""
    set_status(store, person, session, 2)
    store.attendee_dates = [
        replace(a, enrollment_date=f"{on} 19:00:00.000Z") if (a.person_cm_id, a.session_cm_id) == (person, session)
        else a
        for a in store.attendee_dates
    ]  # fmt: skip


def _new_amount(store: FakeAidStore, person: int, amount: float) -> None:
    store.fa_rows = [
        replace(r, camper_interest=True, camper_registration_ask=amount) if r.person_cm_id == person else r
        for r in store.fa_rows
    ]


# == the read model ====================================================================================================


@pytest.mark.asyncio
async def test_the_gap_needs_a_look_before_anyone_reviews_it() -> None:
    store = await _gap_store()
    emma = await _row(store, JOHNSON, EMMA)
    assert [(g.session_cm_id, g.reviewed) for g in emma.gap_sessions] == [(TWR, False)]
    assert "enrolled_no_request" in emma.look_reasons
    assert f"{JOHNSON}:{EMMA}" in await _today_keys(store)


@pytest.mark.asyncio
async def test_a_reviewed_gap_leaves_needs_a_look_and_todays_count_and_can_still_be_added() -> None:
    store = await _gap_store()
    before = (await FormIntakeService(store).summary(YEAR)).needs_look
    assert await _review(store, JOHNSON, EMMA, TWR) == 1
    emma = await _row(store, JOHNSON, EMMA)
    (gap,) = emma.gap_sessions
    assert (gap.session_cm_id, gap.reviewed, gap.reviewed_by) == (TWR, True, ACTOR)
    assert gap.reviewed_at
    assert "enrolled_no_request" not in emma.look_reasons
    assert (emma.needs_look, emma.can_add) == (False, True)
    assert (await FormIntakeService(store).summary(YEAR)).needs_look == before - 1
    assert f"{JOHNSON}:{EMMA}" not in await _today_keys(store)


@pytest.mark.asyncio
async def test_the_mark_holds_while_the_facts_hold_across_a_rebuild() -> None:
    store = await _gap_store()
    await _review(store, JOHNSON, EMMA, TWR)
    await build(store)
    assert [g.reviewed for g in (await _row(store, JOHNSON, EMMA)).gap_sessions] == [True]


@pytest.mark.asyncio
async def test_dropping_and_re_enrolling_flags_the_gap_again() -> None:
    store = await _gap_store()
    await _review(store, JOHNSON, EMMA, TWR)
    set_status(store, EMMA, TWR, 32)
    assert (await _row(store, JOHNSON, EMMA)).gap_sessions == []  # dropped: no gap while she is not enrolled
    _reenrol(store, EMMA, TWR, "2027-02-20")
    emma = await _row(store, JOHNSON, EMMA)
    assert [(g.session_cm_id, g.reviewed) for g in emma.gap_sessions] == [(TWR, False)]
    assert "enrolled_no_request" in emma.look_reasons
    assert emma.needs_look


@pytest.mark.asyncio
async def test_a_new_registration_amount_flags_the_gap_again() -> None:
    store = await _gap_store()
    await _review(store, JOHNSON, EMMA, TWR)
    _new_amount(store, EMMA, 750.0)
    emma = await _row(store, JOHNSON, EMMA)
    assert [g.reviewed for g in emma.gap_sessions] == [False]
    assert "enrolled_no_request" in emma.look_reasons


def _request_on(store: FakeAidStore, person: int, session: int, status: str) -> str:
    """Staff add a request for the camper on the session (Add a Request…), in `status`: a copy of their request with
    the session moved. Returns its id."""
    (base,) = [r for r in store.requests.values() if r.person_cm_id == person]
    rid = f"added-{session}"
    store.requests[rid] = replace(base, id=rid, session_cm_id=session, program_key="twr", status=status)
    return rid


@pytest.mark.asyncio
async def test_a_request_added_on_the_session_clears_the_mark_so_add_then_remove_needs_a_look_again() -> None:
    """Owner 2026-12-08 (F11): adding a request to a reviewed gap's session clears its mark, so when that request is
    removed again the gap is back in Needs a look."""
    store = await _gap_store()
    await _review(store, JOHNSON, EMMA, TWR)
    rid = _request_on(store, EMMA, TWR, "active")
    assert (await _row(store, JOHNSON, EMMA)).gap_sessions == []  # the request holds TWR: no gap
    store.requests[rid] = replace(store.requests[rid], status="cancelled")
    emma = await _row(store, JOHNSON, EMMA)
    assert [(g.session_cm_id, g.reviewed) for g in emma.gap_sessions] == [(TWR, False)]
    assert "enrolled_no_request" in emma.look_reasons
    assert f"{JOHNSON}:{EMMA}" in await _today_keys(store)
    # Mark Reviewed again holds against the new facts.
    assert await _review(store, JOHNSON, EMMA, TWR) == 1
    assert [g.reviewed for g in (await _row(store, JOHNSON, EMMA)).gap_sessions] == [True]


@pytest.mark.asyncio
async def test_a_household_row_is_reviewed_and_its_other_reasons_stay() -> None:
    """A Family Camp household row (person 0): its gap is reviewed, and CampMinder's aid on no request still needs a
    look (the mark dismisses only the gap). Only a bucket the row's own form covers has a gap that needs a look (owner
    2026-12-09), so the household filed Family Camp, for Family Camp 3; Family Camp 6 is the weekend no request holds."""
    store = make_store()
    store.fa_rows = [fa_row(ADA, OKAFOR, fc="Family Camp 3", fc_ask=900.0, total_gross_income=85000.0)]
    register(store, ADA, OKAFOR, FAMILY_CAMP_3, day="2026-11-05")
    register(store, ADA, OKAFOR, FAMILY_CAMP_6, day="2027-01-05")
    store.camp_lines = [camp(59000002, OKAFOR, "458", session=FAMILY_CAMP_6)]
    await build(store)
    household = await _row(store, OKAFOR, 0)
    assert household.look_reasons == ["campminder_aid", "enrolled_no_request"]
    assert await _review(store, OKAFOR, 0, FAMILY_CAMP_6) == 1
    household = await _row(store, OKAFOR, 0)
    assert [(g.session_cm_id, g.reviewed) for g in household.gap_sessions] == [(FAMILY_CAMP_6, True)]
    assert (household.look_reasons, household.needs_look) == (["campminder_aid"], True)


@pytest.mark.asyncio
async def test_a_mark_counts_only_for_its_own_camper() -> None:
    store = await _gap_store()
    await _review(store, JOHNSON, EMMA, TWR)
    (mark,) = store.gap_reviews.values()
    store.gap_reviews = {"recsibling00001": replace(mark, id="recsibling00001", person_cm_id=EMMA + 1)}
    assert [g.reviewed for g in (await _row(store, JOHNSON, EMMA)).gap_sessions] == [False]


# == the writes ========================================================================================================


@pytest.mark.asyncio
async def test_mark_reviewed_stores_one_row_per_gap_logged_as_one_operation() -> None:
    store = await _gap_store()
    out = await IntakeGapReviewService(store).review(YEAR, JOHNSON, EMMA, [TWR], ACTOR)
    assert (out.year, out.household_cm_id, out.person_cm_id, out.session_cm_ids, out.written) == (
        YEAR,
        JOHNSON,
        EMMA,
        [TWR],
        1,
    )
    assert out.operation_id
    (stored,) = store.gap_reviews.values()
    assert (stored.year, stored.household_cm_id, stored.person_cm_id, stored.session_cm_id, stored.actor) == (
        YEAR,
        JOHNSON,
        EMMA,
        TWR,
        ACTOR,
    )
    assert stored.fingerprint
    (logged,) = [r for r in store.change_log if r["entity"] == AID_INTAKE_GAP_REVIEWS]
    assert (logged["action"], logged["entity_id"], logged["actor"], logged["operation_id"]) == (
        ACTION_REVIEW_GAP,
        f"{JOHNSON}:{EMMA}:{TWR}",
        ACTOR,
        out.operation_id,
    )
    assert logged["reason"]
    operation = store.operations[-1]  # intake's own build committed the operations before it
    assert operation["actor"] == ACTOR
    assert [w.collection for w in operation["writes"]] == [AID_INTAKE_GAP_REVIEWS]


@pytest.mark.asyncio
async def test_mark_reviewed_twice_changes_nothing_the_second_time() -> None:
    store = await _gap_store()
    await _review(store, JOHNSON, EMMA, TWR)
    logged = len(store.change_log)
    assert await _review(store, JOHNSON, EMMA, TWR) == 0
    assert len(store.change_log) == logged
    assert len(store.gap_reviews) == 1


@pytest.mark.asyncio
async def test_mark_reviewed_after_the_facts_changed_stamps_the_same_row_again() -> None:
    store = await _gap_store()
    await _review(store, JOHNSON, EMMA, TWR)
    (first,) = store.gap_reviews.values()
    _new_amount(store, EMMA, 750.0)
    assert await _review(store, JOHNSON, EMMA, TWR) == 1
    (again,) = store.gap_reviews.values()
    assert again.id == first.id
    assert again.fingerprint != first.fingerprint
    assert [g.reviewed for g in (await _row(store, JOHNSON, EMMA)).gap_sessions] == [True]
    assert [r["action"] for r in store.change_log if r["entity"] == AID_INTAKE_GAP_REVIEWS] == [
        ACTION_REVIEW_GAP,
        ACTION_REVIEW_GAP,
    ]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "sessions",
    [pytest.param([SESSION_2], id="held-by-a-request"), pytest.param([TWR, SESSION_2], id="one-of-two-is-not")],
)
async def test_mark_reviewed_refuses_a_session_that_is_not_a_gap_of_the_row(sessions: list[int]) -> None:
    store = await _gap_store()
    with pytest.raises(CaseworkValidationError):
        await IntakeGapReviewService(store).review(YEAR, JOHNSON, EMMA, sessions, ACTOR)
    assert store.gap_reviews == {}
    assert [r for r in store.change_log if r["entity"] == AID_INTAKE_GAP_REVIEWS] == []


@pytest.mark.asyncio
async def test_mark_reviewed_refuses_a_row_form_intake_does_not_list() -> None:
    store = await _gap_store()
    with pytest.raises(CaseworkValidationError):
        await IntakeGapReviewService(store).review(YEAR, JOHNSON, EMMA + 7, [TWR], ACTOR)
    assert store.gap_reviews == {}


@pytest.mark.asyncio
async def test_undo_deletes_the_mark_logged_and_the_gap_needs_a_look_again() -> None:
    store = await _gap_store()
    await _review(store, JOHNSON, EMMA, TWR)
    out = await IntakeGapReviewService(store).reopen(YEAR, JOHNSON, EMMA, [TWR], ACTOR)
    assert (out.written, out.session_cm_ids) == (1, [TWR])
    assert store.gap_reviews == {}
    assert [(r["action"], r["entity_id"]) for r in store.change_log if r["entity"] == AID_INTAKE_GAP_REVIEWS] == [
        (ACTION_REVIEW_GAP, f"{JOHNSON}:{EMMA}:{TWR}"),
        (ACTION_REOPEN_GAP, f"{JOHNSON}:{EMMA}:{TWR}"),
    ]
    emma = await _row(store, JOHNSON, EMMA)
    assert [g.reviewed for g in emma.gap_sessions] == [False]
    assert "enrolled_no_request" in emma.look_reasons


@pytest.mark.asyncio
async def test_undo_with_nothing_marked_changes_nothing() -> None:
    store = await _gap_store()
    assert await _reopen(store, JOHNSON, EMMA, TWR) == 0
    assert store.change_log == [r for r in store.change_log if r["entity"] != AID_INTAKE_GAP_REVIEWS]


# == Season › History ==================================================================================================


def test_season_history_files_the_marks_under_offers_and_names_their_camper_and_session() -> None:
    assert ENTITY_KINDS[AID_INTAKE_GAP_REVIEWS] == "offers"
    subjects = subjects_from([], [], [])
    assert subjects.of(AID_INTAKE_GAP_REVIEWS, f"{JOHNSON}:{EMMA}:{TWR}") == Subject(JOHNSON, EMMA, "", TWR)
    assert subjects.of(AID_INTAKE_GAP_REVIEWS, f"{OKAFOR}:0:{FAMILY_CAMP_6}") == Subject(OKAFOR, 0, "", FAMILY_CAMP_6)
    assert subjects.of(AID_INTAKE_GAP_REVIEWS, "not-a-gap") is None
