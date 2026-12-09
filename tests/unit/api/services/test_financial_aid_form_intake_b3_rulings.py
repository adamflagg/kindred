"""Form intake B3, owner rulings 2026-12-08 (round two): what a left session asks staff to do, the Family Camp request a
camper's weekend already sits on, and the request's CURRENT amount beside a changed registration ask.

- Ruling 2 (+ clarification): a WAITLISTED registration is not a left session at all (the request stays, unflagged).
  A session CampMinder cancelled is listed only while its cancellation still needs a reason ("Cancelled in CampMinder:
  give a reason", `cancelled_no_reason`), dated by that cancellation, and agrees with the household page's
  cancellations_by_request. Any other left session (no registration, dismissed, ...) is staff's to cancel
  (`request_left_session`). Each names the request that stands on it.
- Ruling 6: a camper row names the weekends it is enrolled in that the household's live Family Camp request stands on.
- Ruling 7: "This request is $X" reads the request's current ask (a request-scoped ask correction wins), and once the
  request already holds the family's new amount there is nothing left to decide: no changed-ask note, no look.

Fictional families only."""

from __future__ import annotations

from dataclasses import replace
from datetime import UTC, datetime

import pytest

from api.schemas.financial_aid_form_intake import BecameOut, FormIntakeRowOut
from api.services.aid_season_state import season_done
from api.services.financial_aid_cancellations import CancelEvent
from api.services.financial_aid_casework_service import FinancialAidCaseworkService
from api.services.financial_aid_form_intake import FormIntakeService
from api.services.financial_aid_intake_types import AttendeeRow
from tests.unit.api.services.financial_aid_fakes import YEAR, FakeAidStore, fa_row
from tests.unit.api.services.test_financial_aid_form_intake_b3 import _dated_status, _dropped_backup
from tests.unit.api.services.test_financial_aid_registration_ask import (
    ACTOR,
    EMMA,
    JOHNSON,
    NOAH,
    QUEST,
    SESSION_2,
    TASTE_1,
    TWR,
    build,
    make_store,
    register,
    rule_made,
    set_status,
)
from tests.unit.api.services.test_financial_aid_registration_ask_od19 import FC3, _captured, _fired_store


async def _row(store: FakeAidStore, person: int, household: int = JOHNSON) -> FormIntakeRowOut:
    rows = (await FormIntakeService(store).forms(YEAR)).rows
    return next(r for r in rows if (r.household_cm_id, r.person_cm_id) == (household, person))


def _noah_taste_request(store: FakeAidStore) -> str:
    (found,) = [r.id for r in store.requests.values() if r.person_cm_id == NOAH and r.session_cm_id == TASTE_1]
    return found


async def _cancelled_by_campminder() -> FakeAidStore:
    """CampMinder cancelled Noah's Taste of Camp 1, where his request still stands; he is still only waitlisted for
    Quest, so nothing in summer holds him (the household page's cancellations_by_request reads it as cancelled)."""
    store = _dropped_backup()
    await build(store)
    _dated_status(store, NOAH, TASTE_1, 32, "2027-03-02")
    await build(store)
    return store


# == Ruling 2: left sessions ============================================================================================


@pytest.mark.asyncio
async def test_a_campminder_cancellation_with_no_reason_is_listed_to_give_one() -> None:
    store = await _cancelled_by_campminder()
    noah = await _row(store, NOAH)
    assert [(s.session_cm_id, s.status, s.on, s.request_id, s.campminder_cancelled) for s in noah.left_sessions] == [
        (TASTE_1, "cancelled", "2027-03-02", _noah_taste_request(store), True)
    ]
    assert "cancelled_no_reason" in noah.look_reasons
    assert "request_left_session" not in noah.look_reasons
    assert noah.needs_look


@pytest.mark.asyncio
async def test_a_campminder_cancellation_dates_from_the_cancellation_the_household_page_reads() -> None:
    """The household page's cancellations_by_request dates it by the latest cancelled registration's status date, in
    camp time: a late-evening UTC stamp is the camp day before."""
    store = _dropped_backup()
    await build(store)
    set_status(store, NOAH, TASTE_1, 32)
    store.attendee_dates = [
        replace(a, enrollment_date="2027-03-03 02:00:00.000Z") if (a.person_cm_id, a.session_cm_id) == (NOAH, TASTE_1)
        else a
        for a in store.attendee_dates
    ]  # fmt: skip
    await build(store)
    (left,) = (await _row(store, NOAH)).left_sessions
    assert (left.on, left.campminder_cancelled) == ("2027-03-02", True)


@pytest.mark.asyncio
async def test_a_camper_who_switched_to_another_summer_session_is_staffs_to_move_not_a_campminder_cancellation() -> (
    None
):
    """Taste of Camp 1 cancelled, Quest enrolled: the rule-made request's session is staff-held, so the household page
    reads the program and calls it a switch, not a cancellation. Form intake agrees: staff cancel or move the request."""
    store = _dropped_backup()
    await build(store)
    set_status(store, NOAH, QUEST, 2)
    _dated_status(store, NOAH, TASTE_1, 32, "2027-03-02")
    await build(store)
    noah = await _row(store, NOAH)
    assert [(s.session_cm_id, s.status, s.on, s.campminder_cancelled) for s in noah.left_sessions] == [
        (TASTE_1, "cancelled", "2027-03-02", False)
    ]
    assert "request_left_session" in noah.look_reasons
    assert "cancelled_no_reason" not in noah.look_reasons


@pytest.mark.asyncio
async def test_a_campminder_cancellation_with_a_reason_recorded_is_not_listed() -> None:
    store = await _cancelled_by_campminder()
    store.cancel_events.append(
        CancelEvent(
            id="cnl000000000001",
            request_id=_noah_taste_request(store),
            kind="cancel",
            created=datetime(2027, 3, 4, 18, tzinfo=UTC),
            reason="schedule",
            actor=ACTOR,
        )
    )
    noah = await _row(store, NOAH)
    assert noah.left_sessions == []
    assert not {"cancelled_no_reason", "request_left_session"} & set(noah.look_reasons)


@pytest.mark.asyncio
async def test_a_waitlisted_registration_under_a_request_is_not_a_left_session() -> None:
    """Ruling 2: the request stays and is not flagged."""
    store = _dropped_backup()
    await build(store)
    _dated_status(store, NOAH, TASTE_1, 8, "2027-03-02")
    noah = await _row(store, NOAH)
    assert noah.left_sessions == []
    assert not {"cancelled_no_reason", "request_left_session"} & set(noah.look_reasons)


@pytest.mark.asyncio
async def test_a_waitlisted_registration_read_without_dates_is_not_a_left_session_either() -> None:
    """The registered-status path (the season's read has no dated row for it)."""
    store = _dropped_backup()
    await build(store)
    store.attendee_dates = [a for a in store.attendee_dates if (a.person_cm_id, a.session_cm_id) != (NOAH, TASTE_1)]
    store.attendees = [a for a in store.attendees if (a.person_cm_id, a.session_cm_id) != (NOAH, TASTE_1)]
    store.attendees.append(AttendeeRow(NOAH, JOHNSON, TASTE_1, 8))
    noah = await _row(store, NOAH)
    assert noah.left_sessions == []


@pytest.mark.asyncio
async def test_a_session_with_no_registration_left_under_a_request_is_staffs_to_cancel() -> None:
    store = _dropped_backup()
    await build(store)
    store.attendee_dates = [a for a in store.attendee_dates if (a.person_cm_id, a.session_cm_id) != (NOAH, TASTE_1)]
    store.attendees = [a for a in store.attendees if (a.person_cm_id, a.session_cm_id) != (NOAH, TASTE_1)]
    noah = await _row(store, NOAH)
    assert [(s.session_cm_id, s.status, s.request_id, s.campminder_cancelled) for s in noah.left_sessions] == [
        (TASTE_1, "not_registered", _noah_taste_request(store), False)
    ]
    assert "request_left_session" in noah.look_reasons
    assert "cancelled_no_reason" not in noah.look_reasons
    assert noah.needs_look


@pytest.mark.asyncio
async def test_a_dismissal_is_not_a_campminder_cancellation_so_staff_cancel_the_request() -> None:
    store = _dropped_backup()
    await build(store)
    _dated_status(store, NOAH, TASTE_1, 64, "2027-03-02")
    noah = await _row(store, NOAH)
    assert [(s.status, s.on, s.campminder_cancelled) for s in noah.left_sessions] == [
        ("dismissed", "2027-03-02", False)
    ]
    assert "request_left_session" in noah.look_reasons


@pytest.mark.asyncio
async def test_a_left_session_reaches_the_json_with_its_request_and_whether_campminder_cancelled_it() -> None:
    store = await _cancelled_by_campminder()
    dumped = (await _row(store, NOAH)).model_dump()
    (left,) = dumped["left_sessions"]
    assert left["request_id"] == _noah_taste_request(store)
    assert left["campminder_cancelled"] is True


# == Ruling 6: the Family Camp request a camper's weekend sits on =======================================================


def _summer_and_family_camp() -> FakeAidStore:
    """Emma's form answers summer for her and Family Camp 3 for the family; she is enrolled in both."""
    store = make_store()
    store.fa_rows = [
        fa_row(
            EMMA,
            JOHNSON,
            summer="Session 2",
            summer_ask=3000.0,
            fc="Family Camp 3",
            fc_ask=900.0,
            total_gross_income=85000.0,
        )
    ]
    register(store, EMMA, JOHNSON, SESSION_2, day="2026-10-01")
    register(store, EMMA, JOHNSON, FC3, day="2026-10-01")
    return store


@pytest.mark.asyncio
async def test_a_camper_row_names_the_weekend_its_familys_request_stands_on() -> None:
    store = _summer_and_family_camp()
    await build(store)
    emma = await _row(store, EMMA)
    assert emma.family_request_session_cm_ids == [FC3]
    assert FC3 not in {g.session_cm_id for g in emma.gap_sessions}  # never a gap on the camper row
    family = await _row(store, 0)
    assert family.family_request_session_cm_ids == []
    assert "family_request_session_cm_ids" not in family.model_dump()
    assert emma.model_dump()["family_request_session_cm_ids"] == [FC3]


@pytest.mark.asyncio
async def test_a_withdrawn_family_request_stands_on_nothing() -> None:
    store = _summer_and_family_camp()
    await build(store)
    for r in list(store.requests.values()):
        if r.person_cm_id == 0:
            store.requests[r.id] = replace(r, status="withdrawn")
    emma = await _row(store, EMMA)
    assert emma.family_request_session_cm_ids == []


@pytest.mark.asyncio
async def test_a_cancelled_family_request_stands_on_nothing() -> None:
    """Review 2026-12-08: a Kindred cancellation keeps the request's raw status active, so the camper row must not read
    "family request" on a weekend whose family request is cancelled."""
    store = _summer_and_family_camp()
    await build(store)
    (family,) = [r for r in store.requests.values() if r.person_cm_id == 0]
    store.cancel_events.append(
        CancelEvent(
            id="cnl000000000002",
            request_id=family.id,
            kind="cancel",
            created=datetime(2027, 3, 4, 18, tzinfo=UTC),
            reason="schedule",
            actor=ACTOR,
        )
    )
    emma = await _row(store, EMMA)
    assert emma.family_request_session_cm_ids == []


# == Ruling 7: the request's current ask beside a changed registration ask =============================================


async def _changed_to_600() -> tuple[FakeAidStore, str]:
    store = _fired_store()
    await build(store)
    _captured(store, 600.0, "2027-10-05T21:00:00.000+00:00", "2027-10-06 04:00:00.000Z")
    (request,) = [r for r in store.requests.values() if r.person_cm_id == EMMA and r.session_cm_id == TWR]
    return store, request.id


async def _emma_twr(store: FakeAidStore) -> tuple[FormIntakeRowOut, BecameOut]:
    emma = await _row(store, EMMA)
    (became,) = [b for b in emma.became if b.session_cm_id == TWR]
    return emma, became


@pytest.mark.asyncio
async def test_a_changed_ask_names_the_requests_amount_as_made_when_nobody_corrected_it() -> None:
    store, _ = await _changed_to_600()
    _, became = await _emma_twr(store)
    assert became.ask_changed is not None
    assert became.ask_changed.request_ask == 290.0


@pytest.mark.asyncio
async def test_a_changed_ask_names_the_requests_corrected_amount() -> None:
    store, request_id = await _changed_to_600()
    await FinancialAidCaseworkService(store).add_correction(YEAR, JOHNSON, "ask", "450", "", ACTOR, request_id)
    emma, became = await _emma_twr(store)
    assert became.ask_changed is not None
    assert (became.ask_changed.amount, became.ask_changed.request_ask) == (600.0, 450.0)
    assert "registration_ask_changed" in emma.look_reasons


@pytest.mark.asyncio
async def test_a_request_already_at_the_familys_new_amount_has_nothing_left_to_decide() -> None:
    store, request_id = await _changed_to_600()
    await FinancialAidCaseworkService(store).add_correction(YEAR, JOHNSON, "ask", "600", "", ACTOR, request_id)
    emma, became = await _emma_twr(store)
    assert became.ask_changed is None
    assert "registration_ask_changed" not in emma.look_reasons


@pytest.mark.asyncio
async def test_a_request_carries_its_current_ask_after_update_amount() -> None:
    """Review 2026-12-08: once Update Amount makes the request the family's new amount, ask_changed is gone, so the
    request's own current_ask is what Check Request… and its Sessions line show; ask stays the amount it was made
    from."""
    store, request_id = await _changed_to_600()
    (addition,) = rule_made(store)
    await FinancialAidCaseworkService(store).add_correction(
        YEAR, JOHNSON, "ask", "600", "", ACTOR, request_id, review_addition_id=addition.id
    )
    _, became = await _emma_twr(store)
    assert became.ask_changed is None
    assert (became.ask, became.current_ask) == (290.0, 600.0)


@pytest.mark.asyncio
async def test_a_request_nobody_corrected_has_its_made_ask_as_current() -> None:
    store, _ = await _changed_to_600()
    _, became = await _emma_twr(store)
    assert became.current_ask == 290.0


@pytest.mark.asyncio
async def test_updating_the_amount_with_the_review_clears_the_look_in_one_operation() -> None:
    """Update amount: the correction and Mark Reviewed are one commit."""
    store, request_id = await _changed_to_600()
    (addition,) = rule_made(store)
    before = len(store.operations)
    await FinancialAidCaseworkService(store).add_correction(
        YEAR, JOHNSON, "ask", "600", "", ACTOR, request_id, review_addition_id=addition.id
    )
    assert len(store.operations) == before + 1
    assert store.additions[addition.id].reviewed_by == ACTOR
    emma, _ = await _emma_twr(store)
    assert not {"registration_ask_changed", "registration_ask_unreviewed"} & set(emma.look_reasons)


# == Today counts it once (owner 2026-12-08: "once, correct") ==========================================================


@pytest.mark.asyncio
async def test_today_counts_a_campminder_cancellation_with_no_reason_only_on_its_own_line() -> None:
    """A request CampMinder cancelled with no reason given is Today's "Cancelled: give a reason" line's, so Form
    intake's Today line leaves it out: the row still shows on the page, with its reason, but Today's look does not carry
    the reason, and a row with nothing else to do is not in Today's look at all."""
    store = await _cancelled_by_campminder()
    noah = await _row(store, NOAH)
    assert "cancelled_no_reason" in noah.look_reasons
    others = [r for r in noah.look_reasons if r != "cancelled_no_reason"]
    look = await FormIntakeService(store).needs_a_look(YEAR)
    today = [r for r in look.rows if (r.household_cm_id, r.person_cm_id) == (JOHNSON, NOAH)]
    if others:
        (row,) = today
        assert row.look_reasons == others
    else:
        assert today == []
    assert all("cancelled_no_reason" not in r.look_reasons for r in look.rows)


@pytest.mark.asyncio
async def test_today_drops_a_row_whose_only_look_is_a_campminder_cancellation_with_no_reason() -> None:
    store = await _cancelled_by_campminder()
    noah = await _row(store, NOAH)
    service = FormIntakeService(store)
    only = noah.model_copy(update={"look_reasons": ["cancelled_no_reason"], "needs_look": True})
    kept = noah.model_copy(update={"look_reasons": ["cancelled_no_reason", "campminder_aid"], "needs_look": True})
    assert service.today_rows([only, kept]) == [kept.model_copy(update={"look_reasons": ["campminder_aid"]})]


@pytest.mark.asyncio
async def test_a_campminder_cancelled_request_is_not_also_a_new_request_to_check() -> None:
    """Review 2026-12-08 ("once, correct"): Noah's Taste 1 request was made from his registration amount and nobody
    checked it, but CampMinder cancelled it with no reason. Its one thing to do is Give a Reason…, so the row does not
    also say "new request from registration", and Today, which leaves the cancellation to its own line, has nothing of
    Noah's to count."""
    store = await _cancelled_by_campminder()
    noah = await _row(store, NOAH)
    assert noah.look_reasons == ["cancelled_no_reason"]
    look = await FormIntakeService(store).needs_a_look(YEAR)
    assert [r for r in look.rows if (r.household_cm_id, r.person_cm_id) == (JOHNSON, NOAH)] == []


@pytest.mark.asyncio
async def test_the_requests_band_count_leaves_out_a_row_whose_only_look_is_a_campminder_cancellation() -> None:
    """Owner 2026-12-08 (F5): the Form intake count on the Requests page counts a CampMinder cancellation once, as
    Today does: only under "Cancelled: give a reason". The page itself still lists Noah's row under Needs a look."""
    store = await _cancelled_by_campminder()
    noah = await _row(store, NOAH)
    assert noah.look_reasons == ["cancelled_no_reason"]
    service = FormIntakeService(store)
    out = await service.forms(YEAR)
    summary = await service.summary(YEAR)
    assert summary.needs_look == out.counts.needs_look - 1
    assert summary.needs_look == len((await service.needs_a_look(YEAR)).rows)


@pytest.mark.parametrize(("configured", "listed"), [(YEAR, True), (YEAR + 1, True), (YEAR + 2, False)])
@pytest.mark.asyncio
async def test_a_request_left_on_a_session_is_listed_only_while_the_season_is_open(
    configured: int, listed: bool
) -> None:
    """Owner 2026-12-08 (F6): "Request left on a session" is limited to seasons still open, by the season close rule
    (aid_season_state: done once older than the prior season N-1), not a fixed year. In a done season nothing can be
    cancelled, so the session is not listed and the row has no look for it."""
    store = _dropped_backup()
    await build(store)
    set_status(store, NOAH, QUEST, 2)
    _dated_status(store, NOAH, TASTE_1, 32, "2027-03-02")
    await build(store)

    async def configured_year() -> int:
        return configured

    async def done(year: int) -> bool:
        return await season_done(year, configured_year)

    rows = (await FormIntakeService(store, season_done=done).forms(YEAR)).rows
    noah = next(r for r in rows if (r.household_cm_id, r.person_cm_id) == (JOHNSON, NOAH))
    assert [s.session_cm_id for s in noah.left_sessions] == ([TASTE_1] if listed else [])
    assert ("request_left_session" in noah.look_reasons) is listed


@pytest.mark.parametrize(("configured", "listed"), [(YEAR, True), (YEAR + 1, True), (YEAR + 2, False)])
@pytest.mark.asyncio
async def test_a_campminder_cancellation_waiting_for_a_reason_is_hidden_in_a_closed_season(
    configured: int, listed: bool
) -> None:
    """Owner 2026-12-09: "hide the cancel without reasons in closed seasons". Nothing can be saved in a done season,
    so a CampMinder cancellation still waiting for its reason is not listed on Form intake, and Requests' band count
    and Today's queue do not count it (by the season close rule, aid_season_state)."""
    store = await _cancelled_by_campminder()

    async def configured_year() -> int:
        return configured

    async def done(year: int) -> bool:
        return await season_done(year, configured_year)

    service = FormIntakeService(store, season_done=done)
    rows = (await service.forms(YEAR)).rows
    noah = next(r for r in rows if (r.household_cm_id, r.person_cm_id) == (JOHNSON, NOAH))
    assert [s.session_cm_id for s in noah.left_sessions] == ([TASTE_1] if listed else [])
    assert ("cancelled_no_reason" in noah.look_reasons) is listed
    keys = {f"{r.household_cm_id}:{r.person_cm_id}" for r in (await service.needs_a_look(YEAR)).rows}
    assert (f"{JOHNSON}:{NOAH}" in keys) is False  # Today's queue counts it as its own line, never as Form intake
    assert (await service.summary(YEAR)).needs_look == len((await service.needs_a_look(YEAR)).rows)
