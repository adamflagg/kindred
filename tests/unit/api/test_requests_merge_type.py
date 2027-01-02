"""Merge Requests saves the request type staff picked, and never weakens a staff "keep apart" to do it."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from tests.unit.api.request_store_fake import OTHER_TARGET, TARGET, FakeRequestStore, client_for, merge


@pytest.fixture
def store() -> FakeRequestStore:
    return FakeRequestStore()


@pytest.fixture
def client(store: FakeRequestStore, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    return client_for(store, monkeypatch)


class TestThePickedTypeIsSaved:
    def test_a_type_neither_request_had(self, store: FakeRequestStore, client: TestClient) -> None:
        kept = store.request("kept", "bunk_request_form")
        other = store.request("other", "bunking_notes", requestee_id=OTHER_TARGET)

        response = merge(client, kept, other, final_type="not_bunk_with")

        assert response.status_code == 200, response.text
        assert store.row(kept)["request_type"] == "not_bunk_with"
        assert store.live() == [kept]

    def test_a_changed_type_is_marked_as_a_staff_edit(self, store: FakeRequestStore, client: TestClient) -> None:
        """As the type picker on the row does. The forced-rebuild warning counts these."""
        kept = store.request("kept", "bunk_request_form")
        other = store.request("other", "bunking_notes", requestee_id=OTHER_TARGET)

        merge(client, kept, other, final_type="not_bunk_with")

        assert store.row(kept)["staff_touched"] is True

    def test_an_unchanged_type_is_not(self, store: FakeRequestStore, client: TestClient) -> None:
        kept = store.request("kept", "bunk_request_form")
        other = store.request("other", "bunking_notes", requestee_id=OTHER_TARGET)

        assert merge(client, kept, other).status_code == 200
        assert store.row(kept)["request_type"] == "bunk_with"
        assert store.row(kept)["staff_touched"] is False


class TestAnotherRequestAlreadySaysExactlyThis:
    """The database allows one request per camper, target, type and source, and a merged-away one still holds its
    place. When the result is word for word one of the merged requests, that one stays and the picked one goes."""

    def test_the_picked_type_was_the_other_requests(self, store: FakeRequestStore, client: TestClient) -> None:
        kept = store.request("kept", "bunk_request_form", "bunk_with", status="resolved")
        other = store.request("other", "bunk_request_form", "not_bunk_with", status="pending")

        response = merge(client, kept, other, final_type="not_bunk_with")

        assert response.status_code == 200, response.text
        assert response.json()["merged_request_id"] == other
        assert response.json()["merged_request_ids"] == [kept]
        assert store.live() == [other]
        assert store.row(other)["request_type"] == "not_bunk_with"
        assert store.row(kept)["merged_into"] == other

    def test_it_takes_the_status_of_the_request_staff_kept(self, store: FakeRequestStore, client: TestClient) -> None:
        kept = store.request("kept", "bunk_request_form", "bunk_with", status="resolved")
        other = store.request("other", "bunk_request_form", "not_bunk_with", status="declined")

        merge(client, kept, other, final_type="not_bunk_with")

        assert store.row(other)["status"] == "resolved"
        assert store.row(other)["staff_touched"] is True

    def test_the_stronger_source_was_the_other_requests(self, store: FakeRequestStore, client: TestClient) -> None:
        """Staff kept the note; the parent's form asks the same thing and is the source that counts (#1666)."""
        note = store.request("note", "bunking_notes")
        form = store.request("form", "bunk_request_form")

        response = merge(client, note, form)

        assert response.status_code == 200, response.text
        assert store.live() == [form]
        assert store.row(form)["source_field"] == "bunk_request_form"
        assert store.row(form)["source_fields"] == ["bunking_notes", "bunk_request_form"]

    def test_requests_with_no_target_are_never_swapped(self, store: FakeRequestStore, client: TestClient) -> None:
        """Two age preferences share an empty target but can ask for opposite things, so the picked one stays."""
        older = store.request("older", "bunking_notes", "age_preference", requestee_id=0)
        younger = store.request("younger", "bunk_request_form", "age_preference", requestee_id=0)

        response = merge(client, older, younger, final_type="age_preference")

        assert response.status_code == 200, response.text
        assert store.live() == [older]
        assert store.row(older)["source_field"] == "bunking_notes"

    def test_a_request_outside_the_merge_refuses_it(self, store: FakeRequestStore, client: TestClient) -> None:
        kept = store.request("kept", "bunk_request_form")
        other = store.request("other", "bunking_notes", requestee_id=OTHER_TARGET)
        store.request("third", "bunk_request_form", "not_bunk_with", linked=False)
        before = store.everything()

        response = merge(client, kept, other, final_type="not_bunk_with")

        assert response.status_code == 409
        assert "already has a request" in response.json()["detail"]
        assert store.everything() == before


# Owner, 2026-12-23: this pair is the solver's to settle (parent paramount), and staff who picked "not bunk with" are
# not weakening anything.
BOTH_KEPT = (
    "Nothing was changed. Staff want these two kept apart and the camper's family asked for them together, so both "
    "requests are kept and the solver decides between them. If you don't want one of them, reject it."
)


class TestABanTypedInByHandIsNeverWeakened:
    """Its "not bunk with" is the family's, and a rule. Against the form's it is one family that changed its mind, so
    the solver has nothing to decide between."""

    @pytest.mark.parametrize("keep", ["form", "typed"])
    def test_turning_it_into_bunk_with_is_refused(self, store: FakeRequestStore, client: TestClient, keep: str) -> None:
        ids = {
            "form": store.request("form", "bunk_request_form"),
            "typed": store.request("typed", "manual", "not_bunk_with"),
        }
        before = store.everything()

        response = merge(client, *ids.values(), keep=ids[keep], final_type="bunk_with")

        assert response.status_code == 400
        assert response.json()["detail"] == (
            "This merge would weaken a 'do not bunk with' the family told us, so nothing was changed. "
            "Leave that request on its own and reject the one you don't want."
        )
        assert store.everything() == before

    @pytest.mark.parametrize("keep", ["form", "typed"])
    @pytest.mark.parametrize("forms", ["bunk_with", "not_bunk_with"])
    def test_with_the_forms_it_stays_a_ban(
        self, store: FakeRequestStore, client: TestClient, forms: str, keep: str
    ) -> None:
        ids = {
            "form": store.request("form", "bunk_request_form", forms),
            "typed": store.request("typed", "manual", "not_bunk_with"),
        }

        response = merge(client, *ids.values(), keep=ids[keep], final_type="not_bunk_with")

        assert response.status_code == 200, response.text
        (left,) = store.live()
        assert (store.row(left)["source_field"], store.row(left)["request_type"]) == ("manual", "not_bunk_with")

    def test_the_forms_softer_not_with_is_no_ban_because_a_with_was_typed_in(
        self, store: FakeRequestStore, client: TestClient
    ) -> None:
        """Only a "not bunk with" typed in is a ban. What was typed in here asked for them together."""
        form = store.request("form", "bunk_request_form", "not_bunk_with")
        typed = store.request("typed", "manual")

        assert merge(client, form, typed, final_type="not_bunk_with").status_code == 200
        assert store.live() == [form]
        assert store.row(form)["source_field"] == "bunk_request_form"

    def test_one_that_staff_declined_makes_no_ban_of_the_forms(
        self, store: FakeRequestStore, client: TestClient
    ) -> None:
        form = store.request("form", "bunk_request_form", "not_bunk_with")
        typed = store.request("typed", "manual", "not_bunk_with", status="declined")
        before = store.everything()

        assert merge(client, form, typed, final_type="not_bunk_with").status_code == 400
        assert store.everything() == before


class TestOneTypedInByHandKeepsItsSource:
    def test_when_the_forms_about_another_camper_goes_behind_it(
        self, store: FakeRequestStore, client: TestClient
    ) -> None:
        """Named as the form's, it would be deleted with the form's requests when that answer is read again, and no
        answer would bring it back."""
        typed = store.request("typed", "manual")
        form = store.request("form", "bunk_request_form", requestee_id=OTHER_TARGET)

        assert merge(client, typed, form).status_code == 200
        assert store.live() == [typed]
        assert store.row(typed)["source_field"] == "manual"


class TestAStaffKeepApartIsNeverWeakened:
    @pytest.mark.parametrize("parent_source", ["bunk_request_form", "manual"])
    @pytest.mark.parametrize("keep", ["parent", "staff"])
    def test_turning_it_into_bunk_with_is_refused(
        self, store: FakeRequestStore, client: TestClient, parent_source: str, keep: str
    ) -> None:
        ids = {
            "parent": store.request("parent", parent_source),
            "staff": store.request("staff", "staff_not_bunk_with", "not_bunk_with"),
        }
        before = store.everything()

        response = merge(client, *ids.values(), keep=ids[keep], final_type="bunk_with")

        assert response.status_code == 400
        assert response.json()["detail"] == BOTH_KEPT
        assert store.everything() == before

    @pytest.mark.parametrize("parent_source", ["bunk_request_form", "manual"])
    def test_leaving_it_as_a_parents_not_bunk_with_is_refused(
        self, store: FakeRequestStore, client: TestClient, parent_source: str
    ) -> None:
        """The type is right, but the family's is the source that counts, and staff's rule would be gone."""
        parent = store.request("parent", parent_source)
        staff = store.request("staff", "staff_not_bunk_with", "not_bunk_with")
        before = store.everything()

        response = merge(client, staff, parent, final_type="not_bunk_with")

        assert response.status_code == 400
        assert response.json()["detail"] == BOTH_KEPT
        assert store.everything() == before

    @pytest.mark.parametrize(
        ("other", "keep"),
        [
            pytest.param({"source_field": "bunking_notes"}, "staff", id="a staff note asks for the child"),
            pytest.param(
                {"source_field": "bunk_request_form", "requestee_id": OTHER_TARGET}, "other", id="another child"
            ),
        ],
    )
    def test_any_other_pair_says_what_it_would_weaken(
        self, store: FakeRequestStore, client: TestClient, other: dict[str, object], keep: str
    ) -> None:
        """The solver has no choice to make here: only the family's own form can outweigh a staff keep-apart, and only
        for the same child."""
        ids = {
            "staff": store.request("staff", "staff_not_bunk_with", "not_bunk_with"),
            "other": store.request("other", **other),  # type: ignore[arg-type]
        }

        detail = merge(client, *ids.values(), keep=ids[keep], final_type="bunk_with").json()["detail"]

        assert detail == (
            "This merge would weaken a staff 'do not bunk with', so nothing was changed. "
            "Leave that request on its own and reject the one you don't want."
        )

    @pytest.mark.parametrize("status", ["pending", "declined"])
    @pytest.mark.parametrize("not_approved", ["parent", "staff"])
    def test_it_does_not_say_the_solver_decides_when_one_is_not_approved(
        self, store: FakeRequestStore, client: TestClient, not_approved: str, status: str
    ) -> None:
        """The solver reads approved requests only, so it would never weigh the two against each other."""
        statuses = {"parent": "resolved", "staff": "resolved", not_approved: status}
        parent = store.request("parent", "bunk_request_form", status=statuses["parent"])
        staff = store.request("staff", "staff_not_bunk_with", "not_bunk_with", status=statuses["staff"])
        before = store.everything()

        response = merge(client, parent, staff, final_type="bunk_with")

        assert response.status_code == 400
        assert "This merge would weaken a staff" in response.json()["detail"]
        assert "solver" not in response.json()["detail"]
        assert store.everything() == before

    def test_two_staff_ones_cannot_become_bunk_with(self, store: FakeRequestStore, client: TestClient) -> None:
        first = store.request("first", "staff_not_bunk_with", "not_bunk_with")
        second = store.request("second", "manual", "not_bunk_with", requestee_id=OTHER_TARGET)

        assert merge(client, first, second, final_type="bunk_with").status_code == 400

    def test_moving_it_to_another_camper_is_refused(self, store: FakeRequestStore, client: TestClient) -> None:
        """Still a staff "not bunk with", but no longer about the person staff named."""
        note = store.request("note", "bunking_notes", requestee_id=OTHER_TARGET)
        staff = store.request("staff", "staff_not_bunk_with", "not_bunk_with")
        before = store.everything()

        response = merge(client, note, staff, final_type="not_bunk_with")

        assert response.status_code == 400
        assert "weaken a staff" in response.json()["detail"]
        assert store.everything() == before

    def test_naming_the_person_staff_meant_is_allowed(self, store: FakeRequestStore, client: TestClient) -> None:
        """The staff one never found its camper (a negative id). Merging it with the one that did is the point."""
        note = store.request("note", "bunking_notes")
        staff = store.request("staff", "staff_not_bunk_with", "not_bunk_with", requestee_id=-4321)

        response = merge(client, note, staff, final_type="not_bunk_with")

        assert response.status_code == 200, response.text
        assert store.live() == [note]
        assert store.row(note)["source_field"] == "staff_not_bunk_with"
        assert store.row(note)["request_type"] == "not_bunk_with"

    @pytest.mark.parametrize("chosen_status", ["pending", "declined"])
    def test_one_in_force_stays_in_force(self, store: FakeRequestStore, client: TestClient, chosen_status: str) -> None:
        note = store.request("note", "bunking_notes", status=chosen_status)
        staff = store.request("staff", "staff_not_bunk_with", "not_bunk_with", status="resolved")

        response = merge(client, note, staff, final_type="not_bunk_with")

        assert response.status_code == 200, response.text
        assert store.live() == [staff]
        assert store.row(staff)["status"] == "resolved"

    def test_a_merge_that_keeps_it_a_staff_one_is_allowed(self, store: FakeRequestStore, client: TestClient) -> None:
        note = store.request("note", "bunking_notes")
        staff = store.request("staff", "staff_not_bunk_with", "not_bunk_with")

        response = merge(client, staff, note, final_type="not_bunk_with")

        assert response.status_code == 200, response.text
        assert store.live() == [staff]
        assert store.row(staff)["source_field"] == "staff_not_bunk_with"
        assert store.row(staff)["request_type"] == "not_bunk_with"


def test_a_type_the_source_cannot_hold_is_refused(store: FakeRequestStore, client: TestClient) -> None:
    """The socialize-with question only ever asks for an age. The score reader raises on any other pairing."""
    first = store.request("first", "socialize_with", "age_preference", requestee_id=0)
    second = store.request("second", "socialize_with", "age_preference", requestee_id=OTHER_TARGET)
    before = store.everything()

    response = merge(client, first, second, final_type="bunk_with")

    assert response.status_code == 400
    assert "can't be" in response.json()["detail"]
    assert store.everything() == before


@pytest.mark.parametrize(
    ("kept_type", "final_type"), [("bunk_with", "age_preference"), ("age_preference", "bunk_with")]
)
def test_a_type_the_kept_request_has_no_answer_for_is_refused(
    store: FakeRequestStore, client: TestClient, kept_type: str, final_type: str
) -> None:
    """A request about a camper holds no age, and an age preference names no camper. Saved with the other type it
    would be approved and could never be met."""
    people = {"bunk_with": TARGET, "age_preference": 0}
    kept = store.request("kept", "bunk_request_form", kept_type, requestee_id=people[kept_type])
    other = store.request("other", "bunking_notes", final_type, requestee_id=people[final_type])
    before = store.everything()

    response = merge(client, kept, other, final_type=final_type)

    assert response.status_code == 400
    assert "age preference" in response.json()["detail"]
    assert store.everything() == before

    assert merge(client, kept, other, final_type=final_type, keep=other).status_code == 200
    assert store.live() == [other]
