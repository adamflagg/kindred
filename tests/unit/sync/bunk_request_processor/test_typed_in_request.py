"""A request typed in by hand is the family's, and no later answer takes it away (owner, 2027-01-01).

The same friend on the form and typed in is one request, the form's in front. When the form no longer names that
friend, the one typed in is back: the families' side of that is in pocketbase/sync and pocketbase/bunk_requests.
"""

import pytest

from bunking.sync.bunk_request_processor.data.repositories import RequestRepository

from .test_changed_answers import PILAR_BIRDSONG, YEAR, _Store
from .test_one_request import BY_HAND, FORM, NOTES, apart, ask, live, metadata, night, of


def _typed_in(store: _Store, kind: str = "bunk_with", status: str = "resolved") -> None:
    """Staff typed it in, in the window on the Requests page: a request with no answer behind it."""
    request = (apart if kind == "not_bunk_with" else ask)(BY_HAND)
    assert RequestRepository(store).create(request)  # type: ignore[arg-type]
    of(store, BY_HAND).update(status=status, staff_touched=True)


def _later_the_form_is_emptied(store: _Store) -> None:
    RequestRepository(store).delete_from_answer(PILAR_BIRDSONG, FORM, YEAR)  # type: ignore[arg-type]


def test_the_form_leads_the_same_friend_typed_in() -> None:
    store = _Store()
    _typed_in(store)
    night(store, ask(FORM))

    (shown,) = live(store)
    assert (shown["source_field"], shown["status"]) == (FORM, "resolved")
    assert shown["source_fields"] == [FORM, BY_HAND]
    assert metadata(of(store, BY_HAND))["joined_into"] == shown["id"]


def test_a_note_about_the_same_friend_stays_staffs_own_request() -> None:
    store = _Store()
    _typed_in(store)
    night(store, ask(NOTES))
    assert {row["source_field"] for row in live(store)} == {BY_HAND, NOTES}


def test_the_forms_request_goes_when_the_form_changes_and_the_typed_in_one_stays() -> None:
    store = _Store()
    _typed_in(store)
    night(store, ask(FORM))
    _later_the_form_is_emptied(store)
    assert {row["source_field"] for row in store.requests().values()} == {BY_HAND}


def test_one_that_staff_merged_by_hand_still_stays_when_the_form_changes() -> None:
    store = _Store()
    _typed_in(store)
    night(store, ask(FORM, friend=777))
    of(store, FORM).update(source_fields=[FORM, BY_HAND], metadata={"merged_from": [of(store, BY_HAND)["id"]]})
    _later_the_form_is_emptied(store)
    assert {row["source_field"] for row in store.requests().values()} == {FORM, BY_HAND}


def test_a_typed_in_ban_is_never_behind_the_forms_softer_not_with() -> None:
    store = _Store()
    _typed_in(store, "not_bunk_with")
    night(store, apart(FORM))
    (shown,) = live(store)
    assert (shown["source_field"], shown["status"]) == (BY_HAND, "resolved")
    assert shown["source_fields"] == [BY_HAND, FORM]


def test_a_form_that_asks_for_a_ban_staff_declined_waits_for_them() -> None:
    store = _Store()
    _typed_in(store, "not_bunk_with", "declined")
    night(store, apart(FORM))
    (shown,) = live(store)
    assert (shown["source_field"], shown["status"]) == (FORM, "pending")


@pytest.mark.parametrize("later", [FORM, NOTES])
def test_a_declined_request_of_the_form_never_swallows_the_typed_in_one(later: str) -> None:
    """Staff declined the form's friend, the family said it again on the phone."""
    store = _Store()
    night(store, ask(FORM))
    of(store, FORM).update(status="declined", staff_touched=True)
    _typed_in(store)
    night(store, ask(later))

    typed = of(store, BY_HAND)
    assert (typed["status"], typed["merged_into"]) == ("resolved", "")
    assert of(store, FORM)["status"] == "declined"
