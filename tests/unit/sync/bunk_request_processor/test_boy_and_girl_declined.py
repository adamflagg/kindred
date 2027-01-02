"""A wish for a boy and a girl to share a cabin is declined: a cabin is for boys or for girls (owner, 2027-01-01).

By CampMinder's gender field, which the cabins follow, and only when matching would have approved the request. A match
it is not sure of, or a first name alone, is probably somebody else and waits for staff. All-gender sessions mix, and a
wish to be kept apart is not declined. The runs are the real ones over an in-memory PocketBase.
"""

import json
from types import SimpleNamespace
from typing import Any

import pytest

from bunking.sync.bunk_request_processor.core.models import RequestStatus, RequestType
from bunking.sync.bunk_request_processor.disposition.disposition_rules import determine_disposition

from .test_changed_answers import PILAR_BIRDSONG, _no_ai  # noqa: F401 — autouse here too
from .test_first_name_alone_waits import NAMESAKE, QUIANA, _Summer
from .test_friend_in_second_session import (
    FIRST,
    FORM,
    LONG_AGO,
    SECOND,
    _run,
    _the_ai_reads_one_name_per_line,  # noqa: F401 — autouse here too
)

DECLINED = (QUIANA, "declined", "boy_and_girl")


UNSURE = ["Quiana V", "Kiana Voss"]  # an initial, and a name that only sounds like hers


@pytest.mark.asyncio
@pytest.mark.parametrize("written", ["Quiana Voss", "Quiana Vos"])
async def test_a_boy_matching_is_sure_of_is_declined(written: str) -> None:
    """One letter off is near enough for matching to approve."""
    camp = _Summer()
    camp.child(QUIANA, "Quiana Voss", gender="M")
    camp.says(written)

    await _run(camp)

    assert camp.pilars() == [DECLINED]
    (row,) = camp.requests().values()
    assert json.loads(row["metadata"])["declined_reason"] == "boy_and_girl"


@pytest.mark.asyncio
async def test_the_friend_asking_back_changes_nothing() -> None:
    camp = _Summer()
    quiana = camp.child(QUIANA, "Quiana Voss", gender="M")
    camp.says("Quiana Voss")
    camp.says("Pilar Birdsong", quiana)

    await _run(camp)

    assert {(r["requester_id"], r["status"], r["disposition_reason"]) for r in camp.requests().values()} == {
        (PILAR_BIRDSONG, "declined", "boy_and_girl"),
        (QUIANA, "declined", "boy_and_girl"),
    }


@pytest.mark.asyncio
@pytest.mark.parametrize("written", UNSURE)
async def test_a_match_that_waits_anyway_keeps_waiting(written: str) -> None:
    """The family probably meant somebody else, and staff don't look at the declined ones. Any later night the same."""
    camp = _Summer()
    camp.child(QUIANA, "Quiana Voss", gender="M")
    await _stored(camp, written)
    first_night = camp.pilars()

    await _run(camp)

    assert first_night == camp.pilars() == [(QUIANA, "pending", "needs_review")]


@pytest.mark.asyncio
async def test_the_friend_asking_back_makes_an_initial_sure() -> None:
    camp = _Summer()
    quiana = camp.child(QUIANA, "Quiana Voss", gender="M")
    camp.says("Quiana V")
    camp.says("Pilar Birdsong", quiana)

    await _run(camp)

    assert camp.pilars() == [DECLINED]


@pytest.mark.asyncio
async def test_a_first_name_alone_still_waits() -> None:
    """The family probably meant somebody else, so staff look."""
    camp = _Summer()
    camp.child(QUIANA, "Quiana Voss", gender="M")
    camp.child(NAMESAKE, "Quiana Huckaby", SECOND)
    camp.says("Quiana")

    await _run(camp)

    assert camp.pilars() == [(QUIANA, "pending", "first_name_boy_and_girl")]


@pytest.mark.asyncio
@pytest.mark.parametrize(("one", "other"), [("Quiana", "Quiana Voss"), ("Quiana Voss", "Quiana")])
async def test_a_full_name_in_the_other_note_settles_it(one: str, other: str) -> None:
    """Staff's two notes become one request, and one of them says which Quiana."""
    camp = _Summer()
    camp.child(QUIANA, "Quiana Voss", gender="M")
    camp.child(NAMESAKE, "Quiana Huckaby", SECOND)
    camp.says(one, field="internal_notes")
    camp.says(other, field="bunking_notes")

    await _run(camp)

    assert camp.pilars() == [DECLINED]


@pytest.mark.asyncio
async def test_a_wish_to_be_kept_apart_is_not_touched() -> None:
    camp = _Summer()
    camp.child(QUIANA, "Quiana Voss", gender="M")
    camp.says("not Quiana Voss")

    await _run(camp)

    assert camp.pilars() == [(QUIANA, "resolved", "auto_resolved")]


@pytest.mark.asyncio
async def test_an_all_gender_session_is_not_touched() -> None:
    camp = _Summer()
    camp.all_gender(FIRST)
    camp.child(QUIANA, "Quiana Voss", gender="M")
    camp.says("Quiana Voss")

    await _run(camp)

    assert camp.pilars() == [(QUIANA, "resolved", "exact_match")]


@pytest.mark.asyncio
async def test_the_session_they_share_decides() -> None:
    """Pilar is in two, her answer was read for the first, and the two meet in the all-gender one."""
    camp = _Summer()
    camp.enroll(camp.pilar, SECOND)
    camp.all_gender(SECOND)
    camp.child(QUIANA, "Quiana Voss", SECOND, gender="M")
    camp.says("Quiana Voss")

    await _run(camp)

    assert camp.pilars() == [(QUIANA, "resolved", "exact_match")]


@pytest.mark.asyncio
@pytest.mark.parametrize("gender", ["", None, "Other"])
async def test_a_missing_or_other_gender_stops_nothing(gender: str | None) -> None:
    camp = _Summer()
    camp.child(QUIANA, "Quiana Voss", gender=gender)  # type: ignore[arg-type]
    camp.says("Quiana Voss")

    await _run(camp)

    assert camp.pilars() == [(QUIANA, "resolved", "exact_match")]


@pytest.mark.asyncio
async def test_only_campminders_gender_field_counts() -> None:
    """Cabins follow it. What a family says about identity never stops a request."""
    camp = _Summer()
    camp.pilar.gender_identity_name = "Girl"
    camp.child(QUIANA, "Quiana Voss", gender="F", gender_identity_name="Boy", gender_identity_write_in="Boy")
    camp.says("Quiana Voss")

    await _run(camp)

    assert camp.pilars() == [(QUIANA, "resolved", "exact_match")]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("session", "status_id", "reason"), [(SECOND, 2, "session_mismatch"), (FIRST, 16, "target_not_attending")]
)
async def test_where_the_friend_is_comes_first(session: int, status_id: int, reason: str) -> None:
    """That can change, and the nightly sweep brings such a request back by its reason."""
    camp = _Summer()
    boy = SimpleNamespace(
        id="p1003", cm_id=QUIANA, first_name="Quiana", last_name="Voss", grade=5, gender="M", year=2026
    )
    camp.enroll(boy, session, status_id=status_id)
    camp.says("Quiana Voss")

    await _run(camp)

    ((_, status, why),) = camp.pilars()
    assert status == "declined"
    assert why in {reason, "target_not_enrolled"}


def _rule(**given: Any) -> tuple[RequestStatus, str]:
    verdict = determine_disposition(RequestType.BUNK_WITH, boy_and_girl=True, **given)
    return verdict.status, verdict.reason


@pytest.mark.parametrize("confidence", [0.3, 0.69, 0.7, 0.84, 0.85, 0.99])
@pytest.mark.parametrize("asked_back", [True, False])
@pytest.mark.parametrize("method", ["exact_match", "fuzzy_match", "ai_disambiguation"])
def test_it_declines_what_would_be_approved_and_nothing_else(confidence: float, asked_back: bool, method: str) -> None:
    given: dict[str, Any] = {"match_confidence": confidence, "is_reciprocal": asked_back, "resolution_method": method}
    other_pair = determine_disposition(RequestType.BUNK_WITH, **given)
    if other_pair.status == RequestStatus.RESOLVED:
        assert _rule(**given) == (RequestStatus.DECLINED, "boy_and_girl")
    else:
        assert _rule(**given) == (RequestStatus.PENDING, "needs_review")


@pytest.mark.parametrize(
    ("given", "reason"),
    [
        ({"requester_is_inactive": True}, "requester_not_attending"),
        ({"is_stale_dated_note": True}, "stale_dated_note"),
        ({"target_is_inactive": True}, "target_not_attending"),
        ({"target_has_bunking_session": False}, "target_not_enrolled"),
        ({"target_waitlisted": True}, "target_not_attending"),
        ({"session_match": False}, "session_mismatch"),
    ],
)
def test_every_other_decline_comes_first(given: dict[str, Any], reason: str) -> None:
    assert _rule(**given) == (RequestStatus.DECLINED, reason)


# What a later night makes of a stored request (Phase C, and an answer read again)


async def _stored(camp: _Summer, written: str = "Quiana Voss", field: str = FORM, **staff: Any) -> dict[str, Any]:
    """Pilar's request from that answer after a first night, with what staff then did to it."""
    camp.says(written, field=field)
    await _run(camp)
    (row,) = (r for r in camp.shown() if r["source_field"] == field)
    row["metadata"] = json.loads(row["metadata"])  # as PocketBase answers
    row.update(staff)
    return row


def _read_again(camp: _Summer) -> None:
    for answer in camp.tables["original_bunk_requests"].values():
        answer["processed"] = ""


APPROVED_BY_STAFF: dict[str, Any] = {"status": "resolved", "staff_touched": True}


@pytest.mark.asyncio
@pytest.mark.parametrize("read_again", [False, True])
async def test_one_staff_approved_by_hand_stays_approved(read_again: bool) -> None:
    """Approve leaves the reason that was there, so the row still says boy_and_girl."""
    camp = _Summer()
    camp.child(QUIANA, "Quiana Voss", gender="M")
    await _stored(camp, **APPROVED_BY_STAFF)
    if read_again:
        _read_again(camp)

    await _run(camp)

    assert camp.pilars() == [(QUIANA, "resolved", "boy_and_girl")]


@pytest.mark.asyncio
@pytest.mark.parametrize("read_again", [False, True])
@pytest.mark.parametrize(
    ("written", "reason"), [*((name, "needs_review") for name in UNSURE), ("Quiana", "first_name_boy_and_girl")]
)
async def test_a_waiting_one_staff_approve_stays_approved(written: str, reason: str, read_again: bool) -> None:
    camp = _Summer()
    camp.child(QUIANA, "Quiana Voss", gender="M")
    await _stored(camp, written, **APPROVED_BY_STAFF)
    if read_again:
        _read_again(camp)

    await _run(camp)

    assert camp.pilars() == [(QUIANA, "resolved", reason)]


@pytest.mark.asyncio
async def test_a_declined_one_stays_declined() -> None:
    camp = _Summer()
    camp.child(QUIANA, "Quiana Voss", gender="M")
    await _stored(camp)

    await _run(camp)

    assert camp.pilars() == [DECLINED]


@pytest.mark.asyncio
@pytest.mark.parametrize("gender", ["F", ""])
async def test_it_comes_back_for_review_when_campminders_field_changes(gender: str) -> None:
    camp = _Summer()
    quiana = camp.child(QUIANA, "Quiana Voss", gender="M")
    await _stored(camp)
    quiana.gender = gender

    await _run(camp)

    assert camp.pilars() == [(QUIANA, "pending", "needs_review")]


@pytest.mark.asyncio
async def test_one_staff_rejected_does_not_come_back() -> None:
    """Reject on a declined request leaves no trace but staff_touched."""
    camp = _Summer()
    quiana = camp.child(QUIANA, "Quiana Voss", gender="M")
    await _stored(camp, staff_touched=True)
    quiana.gender = "F"

    await _run(camp)

    assert camp.pilars() == [(QUIANA, "declined", "boy_and_girl")]


@pytest.mark.asyncio
async def test_it_comes_back_in_the_all_gender_session_they_now_share() -> None:
    camp = _Summer()
    camp.all_gender(SECOND)
    quiana = camp.child(QUIANA, "Quiana Voss", gender="M")
    await _stored(camp)
    camp.enroll(camp.pilar, SECOND)
    del camp.tables["attendees"][f"p{QUIANA} in {FIRST}"]
    camp.enroll(quiana, SECOND)

    await _run(camp)

    (row,) = camp.requests().values()
    assert (row["session_id"], row["status"], row["disposition_reason"]) == (SECOND, "pending", "needs_review")


@pytest.mark.asyncio
async def test_the_field_changing_declines_one_the_matching_approved() -> None:
    camp = _Summer()
    quiana = camp.child(QUIANA, "Quiana Voss")
    assert (await _stored(camp))["status"] == "resolved"
    quiana.gender = "M"

    await _run(camp)

    assert camp.pilars() == [DECLINED]


@pytest.mark.asyncio
@pytest.mark.parametrize("written", UNSURE)
async def test_the_field_changing_leaves_a_waiting_one_waiting(written: str) -> None:
    camp = _Summer()
    quiana = camp.child(QUIANA, "Quiana Voss")
    assert (await _stored(camp, written))["status"] == "pending"
    quiana.gender = "M"

    await _run(camp)

    assert camp.pilars() == [(QUIANA, "pending", "needs_review")]


@pytest.mark.asyncio
@pytest.mark.parametrize("written", ["Quiana", "not Quiana"])
async def test_the_field_changing_sends_a_first_name_alone_to_staff(written: str) -> None:
    """Matching approved the only Quiana in the session, and now she can't be who was meant. So on a first reading."""
    camp = _Summer()
    quiana = camp.child(QUIANA, "Quiana Voss")
    camp.child(NAMESAKE, "Quiana Huckaby", SECOND)
    assert (await _stored(camp, written))["status"] == "resolved"
    quiana.gender = "M"

    await _run(camp)
    that_night = camp.pilars()
    await _run(camp)

    assert that_night == camp.pilars() == [(QUIANA, "pending", "first_name_boy_and_girl")]


@pytest.mark.asyncio
@pytest.mark.parametrize("written", ["Quiana Voss", "Quiana"])
@pytest.mark.parametrize(
    "staff",
    [
        {"staff_touched": True},
        {"metadata": {"merged_from": ["br9"]}},
        {"source_field": "manual"},
        {"disposition_reason": "needs_review"},  # approved before staff_touched was kept: matching never says this
    ],
    ids=["touched", "merged", "made by hand", "an old approval"],
)
async def test_the_field_changing_leaves_what_staff_approved(staff: dict[str, Any], written: str) -> None:
    camp = _Summer()
    quiana = camp.child(QUIANA, "Quiana Voss")
    camp.child(NAMESAKE, "Quiana Huckaby", SECOND)
    if "metadata" in staff:
        staff = {"metadata": {**staff["metadata"], "target_name": written}}
    await _stored(camp, written, **staff)
    quiana.gender = "M"

    await _run(camp)

    ((_, status, _),) = camp.pilars()
    assert status == "resolved"


@pytest.mark.asyncio
async def test_a_keep_apart_her_full_name_settled_stays_approved() -> None:
    """The surer note's "Quiana" is the request that is kept, and the other note said which one."""
    camp = _Summer()
    camp.child(QUIANA, "Quiana Voss", gender="M")
    camp.child(NAMESAKE, "Quiana Huckaby", SECOND)
    camp.says("not Quiana Voss", field="internal_notes")
    assert (await _stored(camp, "not Quiana", "staff_not_bunk_with"))["disposition_reason"] == "auto_resolved"

    await _run(camp)

    assert camp.pilars() == [(QUIANA, "resolved", "auto_resolved")]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("field", "text", "other_note", "becomes"),
    [
        ("staff_not_bunk_with", "not Quiana", "not Quiana Voss", (QUIANA, "resolved", "auto_resolved")),
        # matching is not sure of that one either, so the two stand beside each other
        ("bunking_notes", "Quiana", "Quiana V", (QUIANA, "pending", "first_name_boy_and_girl")),
    ],
)
async def test_the_field_changing_goes_by_the_fuller_name_when_matching_was_sure_of_it(
    field: str, text: str, other_note: str, becomes: tuple[int, str, str]
) -> None:
    camp = _Summer()
    quiana = camp.child(QUIANA, "Quiana Voss")
    camp.child(NAMESAKE, "Quiana Huckaby", SECOND)
    camp.says(other_note, field="internal_notes")
    assert (await _stored(camp, text, field))["status"] == "resolved"
    quiana.gender = "M"

    await _run(camp)

    (one,) = (r for r in camp.shown() if r["source_field"] == field)
    assert (one["requestee_id"], one["status"], one["disposition_reason"]) == becomes


@pytest.mark.asyncio
async def test_a_keep_apart_sent_to_staff_is_not_approved_when_the_other_moves_session() -> None:
    """She cancels and then enrolls in another session: apart already, but still maybe not who was meant."""
    camp = _Summer()
    quiana = camp.child(QUIANA, "Quiana Voss")
    camp.child(NAMESAKE, "Quiana Huckaby", SECOND)
    await _stored(camp, "not Quiana")
    quiana.gender = "M"
    await _run(camp)
    del camp.tables["attendees"][f"p{QUIANA} in {FIRST}"]
    await _run(camp)
    assert camp.pilars() == [(QUIANA, "declined", "target_not_attending")]
    camp.enroll(quiana, SECOND)

    await _run(camp)

    assert camp.pilars() == [(QUIANA, "pending", "first_name_boy_and_girl")]


@pytest.mark.asyncio
async def test_a_first_name_alone_keeps_waiting() -> None:
    camp = _Summer()
    camp.child(QUIANA, "Quiana Voss", gender="M")
    camp.child(NAMESAKE, "Quiana Huckaby", SECOND)
    camp.says("Quiana")
    await _run(camp)
    (row,) = camp.shown()
    row["metadata"] = json.loads(row["metadata"])

    await _run(camp)

    assert camp.pilars() == [(QUIANA, "pending", "first_name_boy_and_girl")]


@pytest.mark.asyncio
async def test_a_session_that_has_ended_stays_as_it_was() -> None:
    camp = _Summer()
    quiana = camp.child(QUIANA, "Quiana Voss")
    await _stored(camp)
    camp.sessions[FIRST].end_date = LONG_AGO
    quiana.gender = "M"

    await _run(camp)

    assert camp.pilars() == [(QUIANA, "resolved", "exact_match")]


@pytest.mark.asyncio
async def test_a_friend_who_gets_in_after_all_is_declined_for_this_instead() -> None:
    camp = _Summer()
    camp.child(QUIANA, "Quiana Voss", gender="M")
    await _stored(camp, disposition_reason="target_not_attending")

    await _run(camp)

    assert camp.pilars() == [DECLINED]


@pytest.mark.asyncio
@pytest.mark.parametrize("written", UNSURE)
async def test_an_unsure_one_comes_back_for_review_when_the_friend_gets_in(written: str) -> None:
    camp = _Summer()
    camp.child(QUIANA, "Quiana Voss", gender="M")
    await _stored(camp, written, status="declined", disposition_reason="target_not_attending")

    await _run(camp)
    that_night = camp.pilars()
    await _run(camp)

    assert that_night == camp.pilars() == [(QUIANA, "pending", "enrollment_change")]


@pytest.mark.asyncio
async def test_one_staff_had_approved_comes_back_for_review_when_the_friend_does() -> None:
    """As any other request staff approved: they look again, and nothing declines it."""
    camp = _Summer()
    camp.child(QUIANA, "Quiana Voss", gender="M")
    await _stored(camp, staff_touched=True, disposition_reason="target_not_attending")

    await _run(camp)
    await _run(camp)

    assert camp.pilars() == [(QUIANA, "pending", "enrollment_change")]
