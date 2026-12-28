"""kindred#2759: the Jotform admin's pure logic. Fictional names only."""

from __future__ import annotations

from dataclasses import replace
from types import SimpleNamespace

import pytest

from api.schemas.lodging import BunkingRequestVersion
from api.services.jotform_bunking import normalize_request, request_changed
from api.services.jotform_queue import (
    FormReferenceError,
    QueueGuest,
    QueueSubmission,
    duplicate_groups,
    identity_from_answers,
    parse_form_id,
    same_person,
    suggestions_for,
)


class TestParseFormId:
    @pytest.mark.parametrize(
        "ref",
        [
            "261700000000001",
            " 261700000000001 ",
            "https://form.jotform.com/261700000000001",
            "https://www.jotform.com/build/261700000000001",
            "https://www.jotform.com/inbox/261700000000001?submission=1",
            "www.jotform.com/build/261700000000001/publish",
        ],
    )
    def test_an_id_or_any_link_carrying_it(self, ref: str) -> None:
        assert parse_form_id(ref) == "261700000000001"

    def test_a_vanity_url_is_refused_with_a_pointer_to_the_id(self) -> None:
        # Review Focus 4: the real 2026 forms' public links carry NO id.
        with pytest.raises(FormReferenceError, match="builder"):
            parse_form_id("https://form.jotform.com/SomeCamp/Womens-Weekend-2026")

    def test_blank_is_refused(self) -> None:
        with pytest.raises(FormReferenceError):
            parse_form_id("   ")


# The field-map suggester moved to Go with kindred#2828 (the pull resolves the
# mapping itself); its tests live in pocketbase/jotform/mapping_test.go.


S = 1000002
PHONE = "555-555-0100"


def _g(cm: int, first: str, last: str, preferred: str = "") -> QueueGuest:
    return QueueGuest(person_cm_id=cm, session_cm_id=S, first=first, preferred=preferred, last=last)


def _s(rid: str, first: str, last: str, **kw: object) -> QueueSubmission:
    return QueueSubmission(
        record_id=rid,
        submission_id=f"66{rid}",
        session_cm_id=S,
        submitted_at=str(kw.pop("submitted_at", "2026-08-31 09:00:00")),
        first=first,
        last=last,
        **kw,  # type: ignore[arg-type]
    )


OLIVIA = _g(1000004, "Olivia", "Chen")
EMMA = _g(1000005, "Emma", "Johnson")
LIAM = _g(1000006, "Liam", "Garcia")
OLIVIA_FILED = _s("oc", "Olivia", "Chen", emergency_phone=PHONE, match_status="auto", person_cm_id=1000004)
LIAM_FILED = _s("lg", "Liam", "Garcia", emergency_email="test@example.com", match_status="auto", person_cm_id=1000006)


class TestLabels:
    def test_a_near_name_with_no_submission_is_did_you_mean(self) -> None:  # a dropped letter
        sub = _s("u1", "Emma", "Ohnson")
        [suggestion] = suggestions_for(sub, [OLIVIA, EMMA, LIAM], [OLIVIA_FILED, LIAM_FILED, sub])
        assert (suggestion.kind, suggestion.label, suggestion.person_cm_id) == (
            "did_you_mean",
            "Did you mean Emma Johnson?",
            1000005,
        )

    def test_a_typo_sharing_the_emergency_contact_is_a_likely_duplicate(self) -> None:  # a typo plus a shared contact
        sub = _s("u2", "Olivia", "Chenn", emergency_phone="(555) 555-0100")
        [suggestion] = suggestions_for(sub, [OLIVIA, EMMA], [OLIVIA_FILED, sub])
        assert suggestion.kind == "likely_duplicate"
        assert suggestion.label == "Likely a duplicate of Olivia Chen's submission (typo)"

    def test_a_similar_name_whose_guest_already_filed_is_probably_different(
        self,
    ) -> None:  # a similar name, different person
        sub = _s("u3", "Olivia", "Chan", emergency_phone="555-555-0199")
        [suggestion] = suggestions_for(sub, [OLIVIA, EMMA], [OLIVIA_FILED, sub])
        assert suggestion.kind == "probably_different"
        assert suggestion.label == (
            "Similar name, but Olivia Chen already has a submission; probably a different person"
        )

    def test_a_strong_signal_is_flagged_even_when_the_names_differ(self) -> None:  # a middle name typed as the surname
        sub = _s("u4", "Liam", "Riley", emergency_email="TEST@example.com")
        [suggestion] = suggestions_for(sub, [OLIVIA, EMMA, LIAM], [OLIVIA_FILED, LIAM_FILED, sub])
        assert suggestion.kind == "likely_duplicate"
        assert suggestion.person_cm_id == 1000006
        assert suggestion.other_submission_id == "66lg"
        assert suggestion.label == "Likely a duplicate of Liam Garcia's submission"

    def test_an_emergency_contact_alone_is_not_a_signal(self) -> None:
        # Relatives list each other: a shared contact with a DIFFERENT first name is nobody.
        sub = _s("u5", "Riley", "Sam", emergency_phone=PHONE)
        assert suggestions_for(sub, [OLIVIA], [OLIVIA_FILED, sub]) == []


class TestStaffLinkedFilerFilesAgain:
    """kindred#2828, owner ruling 2026-12-23: staff linked a filing to a guest
    CampMinder knows by another surname, and the same filer files again."""

    # CampMinder's married name; she files as Emma Johnson.
    GUEST = _g(1000007, "Emma", "Garcia")
    LINKED = _s("s1", "Emma", "Johnson", match_status="staff", person_cm_id=1000007)

    def test_the_guest_staff_linked_before_is_suggested(self) -> None:
        sub = _s("s2", " émma", "JOHNSON", submitted_at="2026-09-16 09:00:00")
        [suggestion] = suggestions_for(sub, [OLIVIA, self.GUEST], [self.LINKED, sub])
        assert (suggestion.kind, suggestion.person_cm_id, suggestion.guest_name, suggestion.demoted) == (
            "likely_duplicate",
            1000007,
            "Emma Garcia",
            False,
        )
        assert suggestion.label == "Same name as a submission staff linked to Emma Garcia"
        assert suggestion.other_submission_id == "66s1"

    def test_two_filings_linked_to_the_same_guest_suggest_them_once(self) -> None:
        sub = _s("s3", "Emma", "Johnson")
        again = replace(self.LINKED, record_id="s2", submission_id="66s2")
        assert len(suggestions_for(sub, [self.GUEST], [self.LINKED, again, sub])) == 1

    def test_filings_linked_to_two_guests_suggest_both(self) -> None:
        # Staff said two people file under this name: Kindred never picks.
        other_guest = _g(1000009, "Emma", "Chen")
        other = _s("s2", "Emma", "Johnson", match_status="staff", person_cm_id=1000009)
        sub = _s("s3", "Emma", "Johnson")
        suggestions = suggestions_for(sub, [self.GUEST, other_guest], [self.LINKED, other, sub])
        assert {s.person_cm_id for s in suggestions} == {1000007, 1000009}

    @pytest.mark.parametrize(
        "decision",
        [
            pytest.param({"match_status": "ignored", "person_cm_id": 0}, id="ignored"),
            pytest.param({"match_status": "ignored"}, id="ignored-with-a-stale-guest"),
            pytest.param({"match_status": "unmatched", "person_cm_id": 0}, id="unlinked"),
            pytest.param({"match_status": "unmatched"}, id="unlinked-with-a-stale-guest"),
            pytest.param({"match_status": "write_in", "person_cm_id": 0, "write_in_key": "k1"}, id="write-in"),
            pytest.param({"session_cm_id": 1000003}, id="another-weekend"),
            pytest.param({"last": "Johnston"}, id="another-name"),
        ],
    )
    def test_any_other_earlier_filing_suggests_nothing(self, decision: dict[str, object]) -> None:
        sub = _s("s2", "Emma", "Johnson")
        earlier = replace(self.LINKED, **decision)  # type: ignore[arg-type]
        assert suggestions_for(sub, [self.GUEST], [earlier, sub]) == []

    def test_a_first_name_alone_suggests_nothing(self) -> None:
        # Two people can both type only "Emma"; staff knew which one was Riley Sam.
        sub = _s("s2", "Emma", "")
        guest = _g(1000007, "Riley", "Sam")
        assert suggestions_for(sub, [guest], [replace(self.LINKED, last=""), sub]) == []

    def test_a_guest_no_longer_enrolled_that_weekend_is_not_suggested(self) -> None:
        # The server refuses that link, so there is nothing to offer.
        sub = _s("s2", "Emma", "Johnson")
        assert suggestions_for(sub, [OLIVIA], [self.LINKED, sub]) == []
        elsewhere = replace(self.GUEST, session_cm_id=1000003)
        assert suggestions_for(sub, [OLIVIA, elsewhere], [self.LINKED, sub]) == []


class TestRanking:
    JOHNSTON = _g(1000008, "Emma", "Johnston")
    JOHNSTON_FILED = _s(
        "ej", "Emma", "Johnston", emergency_phone="555-555-0177", match_status="auto", person_cm_id=1000008
    )

    def test_did_you_mean_ranks_above_probably_different(self) -> None:
        sub = _s("u6", "Emma", "Johnsen")
        kinds = [s.kind for s in suggestions_for(sub, [EMMA, self.JOHNSTON], [self.JOHNSTON_FILED, sub])]
        assert kinds == ["did_you_mean", "probably_different"]

    def test_a_guest_named_in_the_submissions_own_request_is_demoted(self) -> None:
        sub = _s("u7", "Emma", "Johnsen", bunking_request="Emma Johnson, Riley Sam")
        suggestions = suggestions_for(sub, [EMMA, self.JOHNSTON], [self.JOHNSTON_FILED, sub])
        assert [(s.person_cm_id, s.demoted) for s in suggestions] == [(1000008, False), (1000005, True)]


class TestNamedInRequestMatchesWholeNames:
    """A guest is demoted only when the request names them: whole name words,
    not a run of letters inside someone else's name (kindred#2828)."""

    @staticmethod
    def _demoted(request: str, guest: QueueGuest) -> bool:
        sub = _s("n1", guest.first, guest.last, bunking_request=request)
        [suggestion] = suggestions_for(sub, [guest], [sub])
        return suggestion.demoted

    @pytest.mark.parametrize(
        ("request_text", "first", "last"),
        [
            pytest.param("Samuel Johnson", "Samuel", "Sam", id="short-surname-inside-a-first-name"),
            pytest.param("Emma Johnson", "Emma", "John", id="short-surname-inside-a-longer-one"),
            pytest.param("Liam Garciaz", "Liam", "Garcia", id="surname-with-a-tail"),
            pytest.param("Samuel Chen", "Sam", "Chen", id="short-first-name-inside-a-longer-one"),
            pytest.param("Olivia Chen Riley", "Olivia", "Chen Sam", id="half-a-two-word-surname"),
            pytest.param("Olivia Sam, Riley Chen", "Olivia", "Chen Sam", id="two-word-surname-out-of-order"),
            pytest.param("Emma, Riley Garcia", "Riley Emma", "Garcia", id="two-word-first-name-out-of-order"),
            pytest.param("", "Emma", "Johnson", id="empty-request"),
            pytest.param("   ,  ", "Emma", "Johnson", id="punctuation-only-request"),
            pytest.param("Liam Johnson", "-", "Johnson", id="first-name-with-no-letters"),
            pytest.param("Emma Garcia", "Emma", ".", id="surname-with-no-letters"),
        ],
    )
    def test_a_partial_name_is_not_demoted(self, request_text: str, first: str, last: str) -> None:
        assert not self._demoted(request_text, _g(1000005, first, last))

    @pytest.mark.parametrize(
        ("request_text", "first", "last"),
        [
            pytest.param("Emma Johnson", "Emma", "Johnson", id="exact"),
            pytest.param("Johnson,Emma", "Emma", "Johnson", id="comma-no-space"),
            pytest.param("(Emma Johnson). And others!", "Emma", "Johnson", id="brackets-and-full-stop"),
            pytest.param("Emma and Liam/Johnson's", "Emma", "Johnson", id="slash-and-possessive"),
            pytest.param("Olivia Chen Sam", "Olivia", "Chen Sam", id="two-word-surname"),
            pytest.param("olivia chen-sam", "Olivia", "Chen-Sam", id="hyphenated-surname"),
            pytest.param("Olivia Chen Sam", "Olivia", "Chen-Sam", id="hyphen-typed-as-a-space"),
            pytest.param("Olivia Chen-Sam", "Olivia", "Chen Sam", id="space-typed-as-a-hyphen"),
            pytest.param("Riley Emma Garcia", "Riley Emma", "Garcia", id="two-word-first-name"),
            pytest.param("Émma O'Johnson", "Emma", "O\u2019Johnson", id="accent-and-apostrophe"),
        ],
    )
    def test_a_whole_name_is_demoted(self, request_text: str, first: str, last: str) -> None:
        assert self._demoted(request_text, _g(1000005, first, last))

    def test_the_preferred_name_counts_as_a_whole_first_name(self) -> None:
        assert self._demoted("Riley Johnson", _g(1000005, "Emma", "Johnson", preferred="Riley"))

    def test_matching_changes_only_the_demotion(self) -> None:
        guest = _g(1000005, "Emma", "Johnson")
        plain = _s("n2", "Emma", "Johnson")
        named = _s("n2", "Emma", "Johnson", bunking_request="Emma Johnson")
        [before] = suggestions_for(plain, [guest], [plain])
        [after] = suggestions_for(named, [guest], [named])
        assert after == before.model_copy(update={"demoted": True})


class TestSamePerson:
    def test_identical_names_are_one_person(self) -> None:
        assert same_person(_s("a", "Emma", "Johnson"), _s("b", "emma", "JOHNSON")) == "identical name"

    def test_a_shared_contact_plus_a_nickname_first_name(self) -> None:
        a = _s("a", "Samuel", "Johnson", emergency_email="test@example.com")
        b = _s("b", "Sam", "Jonson", emergency_email="test@example.com")
        assert same_person(a, b) is not None


class TestIdentityFromAnswers:
    def test_fullname_parts_and_plain_answers(self) -> None:
        answers = {
            "4": SimpleNamespace(
                question_type="control_fullname",
                answer_text="Olivia Chen",
                answer_json={"first": "Olivia", "last": "Chen"},
            ),
            "12": SimpleNamespace(question_type="control_phone", answer_text=PHONE, answer_json=None),
        }
        identity = identity_from_answers(answers, {"first_name": "4", "last_name": "4", "emergency_phone": "12"})
        assert (identity["first"], identity["last"], identity["emergency_phone"]) == ("Olivia", "Chen", PHONE)
        assert identity["nametag"] == ""


class TestDuplicateGroups:
    def test_guests_with_two_or_more_live_filings_show_their_change(self) -> None:
        subs = [
            _s(
                "d1",
                "Olivia",
                "Chen",
                submitted_at="2026-08-03 09:00:00",
                bunking_request="Emma Johnson",
                match_status="auto",
                person_cm_id=1000004,
            ),
            _s(
                "d2",
                "Olivia",
                "Chen",
                submitted_at="2026-08-31 09:00:00",
                bunking_request="Emma Johnson, Liam Garcia",
                match_status="staff",
                person_cm_id=1000004,
            ),
            _s("d3", "Emma", "Johnson", match_status="auto", person_cm_id=1000005),
        ]
        [group] = duplicate_groups(subs, [OLIVIA, EMMA])
        assert (group.person_cm_id, group.guest_name, group.change_kind) == (1000004, "Olivia Chen", "list")
        assert [s.submission_id for s in group.submissions] == ["66d1", "66d2"]

    @pytest.mark.parametrize(
        ("requests", "kind"),
        [
            pytest.param(["Tariq Castellanos", "", "Tariq Castellanos"], "list", id="withdrawn-then-asked-again"),
            pytest.param(["", "Tariq Castellanos", "Tariq Castellanos"], "list", id="blank-first-then-asked-twice"),
            pytest.param(["Tariq Castellanos", "tariq castellanos."], "identical", id="plain-refiling"),
            pytest.param(["", "no request"], "none", id="never-asked"),
        ],
    )
    def test_the_label_agrees_with_the_cards_dot(self, requests: list[str], kind: str) -> None:
        # Owner ruling 2026-12-23 (kindred#2828): "Changed" here is the card's
        # own rule, so the two never disagree. "list" is drawn as "Changed".
        subs = [
            _s(
                f"p{day}",
                "Pilar",
                "Birdsong",
                submitted_at=f"2026-08-0{day} 09:00:00",
                bunking_request=text,
                match_status="auto",
                person_cm_id=1000007,
            )
            for day, text in enumerate(requests, start=1)
        ]
        [group] = duplicate_groups(subs, [_g(1000007, "Pilar", "Birdsong")])
        versions = [
            BunkingRequestVersion(submitted_at=s.submitted_at, text=normalize_request(s.bunking_request)) for s in subs
        ]
        assert group.change_kind == kind
        assert (group.change_kind in ("list", "prose")) is request_changed(versions)

    def test_one_filing_at_each_of_two_weekends_is_not_a_duplicate(self) -> None:
        # A guest enrolled in two adult weekends files once for each: two
        # weekends' requests, not one guest re-filing. Diffing them against
        # each other would invent a change.
        ww = _s("w1", "Olivia", "Chen", bunking_request="Emma Johnson", match_status="auto", person_cm_id=1000004)
        mw = replace(
            _s("m1", "Olivia", "Chen", bunking_request="Liam Garcia", match_status="auto", person_cm_id=1000004),
            session_cm_id=1000003,
        )
        assert duplicate_groups([ww, mw], [OLIVIA]) == []

    def test_a_group_holds_only_one_weekends_filings(self) -> None:
        first = _s(
            "w1", "Olivia", "Chen", submitted_at="2026-08-03 09:00:00", match_status="auto", person_cm_id=1000004
        )
        second = _s(
            "w2", "Olivia", "Chen", submitted_at="2026-08-31 09:00:00", match_status="auto", person_cm_id=1000004
        )
        other_weekend = replace(
            _s("m1", "Olivia", "Chen", submitted_at="2026-09-10 09:00:00", match_status="auto", person_cm_id=1000004),
            session_cm_id=1000003,
        )
        [group] = duplicate_groups([first, second, other_weekend], [OLIVIA])
        assert group.session_cm_id == S
        assert [s.submission_id for s in group.submissions] == ["66w1", "66w2"]


class TestANicknameThatHoldsTheLastName:
    """Release check finding `name-twice`: the last name was added to a nickname that already ended with it."""

    @pytest.mark.parametrize(
        ("first", "last", "preferred", "shown"),
        [
            (
                "Marcus",
                "Adeyemi",
                "Adeyemi",
                "Adeyemi Adeyemi",
            ),  # shown, though it is the last name (owner, 2026-12-28)
            ("Marcus", "Adeyemi", "marcus", "Marcus Adeyemi"),
            ("Fiona", "Lindqvist", "Fiona Lindqvist", "Fiona Lindqvist"),
            ("Theodore", "Winterbourne", "Teddy winterbourne ", "Teddy Winterbourne"),
            ("Theodore", "Winterbourne", "Teddy", "Teddy Winterbourne"),
            ("Theodore", "Winterbourne", "", "Theodore Winterbourne"),
        ],
    )
    def test_the_last_name_is_written_once(self, first: str, last: str, preferred: str, shown: str) -> None:
        assert _g(1000004, first, last, preferred).display_name == shown

    def test_the_guest_list_sends_the_name_a_nickname_stands_in_for(self) -> None:
        assert _g(1000004, "Bruno", "Rook", "Rook").legal_name == "Bruno Rook"
        assert _g(1000004, "Bruno", "Rook").legal_name == ""

    def test_the_names_a_submission_is_matched_on_do_not_change(self) -> None:
        guest = _g(1000004, "Theodore", "Winterbourne", "Teddy Winterbourne")
        assert guest.firsts == {"theodore", "teddy winterbourne"}
