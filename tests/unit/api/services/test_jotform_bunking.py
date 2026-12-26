"""kindred#2759: the Jotform bunking-request change rule, computed server-side.

Fictional names only (tests/CLAUDE.md).
"""

from __future__ import annotations

import sys
from types import SimpleNamespace
from typing import Any

import pytest

from api.schemas.lodging import (
    BunkingRequestSummary,
    BunkingRequestVersion,
    JotformAccommodationAnswer,
    JotformNeedAnswer,
    JotformWriteInPerson,
)
from api.services.adult_need_answers import ADULT_CPAP_FIELD_CM_ID, HOUSING_ACCOMODATION_FIELD_CM_ID
from api.services.jotform_bunking import (
    ROSTER_ROLES,
    JotformBunkingRows,
    JotformFiling,
    build_bunking_request,
    build_write_in_request,
    coming_with_tokens,
    diff_items,
    filings_by_person,
    filings_by_write_in,
    is_name_shaped,
    jotform_need_disagreements,
    normalize_request,
    request_changed,
    request_items,
    resolve_change,
)


def _v(date: str, text: str) -> BunkingRequestVersion:
    return BunkingRequestVersion(submitted_at=f"2026-{date} 09:00:00", text=normalize_request(text))


class TestNormalisation:
    @pytest.mark.parametrize("text", ["no request", "No preference.", "N/A", "none", "no", "-", "No requests", "  "])
    def test_no_request_words_mean_no_request(self, text: str) -> None:
        assert normalize_request(text) == ""

    @pytest.mark.parametrize(
        "text",
        [
            "no preference!",
            "NO PREFERENCE",
            "No request!!",
            "none.",
            "Anyone",
            "anyone!",
            "No one in particular",
            "no one in particular.",
            "Doesn't matter",
            "doesn’t matter!",
            "Does not matter.",
        ],
    )
    def test_ruled_no_request_phrases_tolerate_case_and_trailing_punctuation(self, text: str) -> None:
        # Controller ruling D6 (2026-09-24).
        assert normalize_request(text) == ""

    @pytest.mark.parametrize("text", ["Anyone but Liam Garcia", "Emma Johnson!", "Nobody Garcia"])
    def test_a_named_request_is_never_read_as_no_request(self, text: str) -> None:
        assert normalize_request(text) == text

    def test_a_name_is_kept_verbatim_but_trimmed(self) -> None:
        assert normalize_request("  Emma Johnson ") == "Emma Johnson"


class TestItems:
    def test_splits_on_every_ruled_separator(self) -> None:
        text = "Emma Johnson, Liam Garcia; Riley Sam / Olivia Chen & Samuel Johnson\nOlivia Kim and Emma Patel."
        assert request_items(text) == [
            "Emma Johnson",
            "Liam Garcia",
            "Riley Sam",
            "Olivia Chen",
            "Samuel Johnson",
            "Olivia Kim",
            "Emma Patel",
        ]

    @pytest.mark.parametrize(
        ("text", "items"),
        [
            pytest.param("Emma and Olivia Johnson", ["Emma Johnson", "Olivia Johnson"], id="and"),
            pytest.param("Emma & Olivia Johnson", ["Emma Johnson", "Olivia Johnson"], id="ampersand"),
            pytest.param("emma and olivia johnson", ["emma johnson", "olivia johnson"], id="all-lower-case"),
            pytest.param("Emma and Olivia Chen-Garcia.", ["Emma Chen-Garcia", "Olivia Chen-Garcia"], id="hyphenated"),
            pytest.param(
                "Emma and Olivia Johnson (sisters)", ["Emma Johnson", "Olivia Johnson (sisters)"], id="trailing-note"
            ),
            pytest.param(
                "Emma and Olivia Johnson, Liam Garcia",
                ["Emma Johnson", "Olivia Johnson", "Liam Garcia"],
                id="more-names-after",
            ),
            pytest.param(
                "Liam Garcia\nEmma and Olivia Johnson",
                ["Liam Garcia", "Emma Johnson", "Olivia Johnson"],
                id="on-its-own-line",
            ),
        ],
    )
    def test_a_lone_first_name_takes_the_surname_it_shares(self, text: str, items: list[str]) -> None:
        # Owner ruling 2026-12-23 (kindred#2828), replacing the accepted edge of
        # the first build ("a shared surname is not repaired").
        assert request_items(text) == items

    @pytest.mark.parametrize(
        ("text", "items"),
        [
            # Is Riley the only Garcia, or are all three? Nobody can tell.
            pytest.param("Emma, Olivia and Riley Garcia", ["Emma", "Olivia", "Riley Garcia"], id="end-of-a-list"),
            pytest.param(
                "Liam Garcia, Emma and Olivia Johnson",
                ["Liam Garcia", "Emma", "Olivia Johnson"],
                id="end-of-a-list-of-full-names",
            ),
            pytest.param(
                "Liam Garcia,\nEmma and Olivia Johnson",
                ["Liam Garcia", "Emma", "Olivia Johnson"],
                id="end-of-a-list-over-two-lines",
            ),
            pytest.param("Emma and Olivia and Riley Garcia", ["Emma", "Olivia", "Riley Garcia"], id="two-ands"),
            pytest.param("Emma and Olivia", ["Emma", "Olivia"], id="no-surname"),
            pytest.param("Emma Johnson and Olivia Chen", ["Emma Johnson", "Olivia Chen"], id="both-have-one"),
            pytest.param("Emma and Olivia Grace Johnson", ["Emma", "Olivia Grace Johnson"], id="three-words"),
            pytest.param("Emma and Olivia J.", ["Emma", "Olivia J"], id="an-initial"),
            pytest.param("Emma and Olivia Grace", ["Emma", "Olivia Grace"], id="a-double-first-name"),
            pytest.param("emma and olivia beth", ["emma", "olivia beth"], id="a-double-first-name-in-lower-case"),
            pytest.param("Emma / Olivia Johnson", ["Emma", "Olivia Johnson"], id="slash"),
            pytest.param("Emma and her sister", ["Emma", "her sister"], id="a-relation-after"),
            pytest.param("EMMA AND HER SISTER", ["EMMA", "HER SISTER"], id="a-relation-after-in-capitals"),
            pytest.param("Me and Olivia Johnson", ["Me", "Olivia Johnson"], id="a-pronoun-before"),
            pytest.param("Mom and Olivia Johnson", ["Mom", "Olivia Johnson"], id="a-relation-before"),
            pytest.param("Emma and Olivia thankfully", ["Emma", "Olivia thankfully"], id="a-plain-word-after"),
        ],
    )
    def test_a_surname_that_may_not_be_shared_is_left_alone(self, text: str, items: list[str]) -> None:
        # A wrong guess would invent a person.
        assert request_items(text) == items

    @pytest.mark.parametrize(
        ("text", "shaped"),
        [
            ("Emma Johnson, Liam Garcia", True),
            ("", True),
            ("I would love to room with Emma", False),
            ("Whoever is quiet", False),
            ("whomever", False),
            ("Not sure yet", False),
            ("Emma Johnson Garcia Kim Patel", False),  # more than 4 words
            ("Please put me near Liam", False),
            # A contraction of a ruled word is still that word: "I'm" is "I".
            ("I'm with Emma", False),
            ("We're flexible", False),
            ("Olivia O'Brien", True),
        ],
    )
    def test_name_shape(self, text: str, shaped: bool) -> None:
        assert is_name_shaped(text) is shaped


class TestDiff:
    def test_add_remove_respell_and_a_drop_keeps_its_position(self) -> None:
        items = diff_items(
            ["Emma Johnson", "Liam Garcia", "Riley Sam"],
            ["Emma Johnson", "Riley Samm", "Olivia Chen"],
        )
        assert [(i.text, i.op, i.was) for i in items] == [
            ("Emma Johnson", "keep", ""),
            ("Liam Garcia", "remove", ""),
            ("Riley Samm", "respell", "Sam"),
            ("Olivia Chen", "add", ""),
        ]

    def test_respell_shows_only_the_words_that_moved(self) -> None:
        items = diff_items(["Emma Johnston"], ["Emma Johnson"])
        assert [(i.op, i.was) for i in items] == [("respell", "Johnston")]

    def test_a_shortened_surname_reads_as_a_respelling(self) -> None:
        # The measured edge: a double-barrelled surname cut to one part passes 0.88.
        items = diff_items(["Olivia Chen-Garcia"], ["Olivia Chen"])
        assert items[0].op == "respell"

    def test_unrelated_names_are_a_remove_plus_an_add(self) -> None:
        items = diff_items(["Liam Garcia"], ["Olivia Chen"])
        assert sorted((i.op, i.text) for i in items) == [("add", "Olivia Chen"), ("remove", "Liam Garcia")]


class TestResolveChange:
    def test_one_filing_has_no_change(self) -> None:
        assert resolve_change([_v("08-03", "Emma Johnson")]) is None

    def test_identical_filings_ignore_separators_and_case(self) -> None:
        change = resolve_change([_v("08-03", "Emma Johnson, Liam Garcia"), _v("08-31", "emma johnson / Liam Garcia")])
        assert change is not None
        assert (change.kind, change.count, change.from_date[:10], change.to_date[:10]) == (
            "identical",
            2,
            "2026-08-03",
            "2026-08-31",
        )

    def test_name_lists_diff_first_against_current(self) -> None:
        change = resolve_change(
            [
                _v("08-03", "Emma Johnson, Liam Garcia"),
                _v("08-20", "Emma Johnson"),
                _v("09-16", "Emma Johnson, Olivia Chen"),
            ]
        )
        assert change is not None
        assert change.kind == "list"
        assert [(i.text, i.op) for i in change.items] == [
            ("Emma Johnson", "keep"),
            ("Liam Garcia", "remove"),
            ("Olivia Chen", "add"),
        ]
        assert (change.from_date[:10], change.to_date[:10]) == ("2026-08-03", "2026-09-16")

    def test_any_prose_version_falls_back_to_every_version(self) -> None:
        versions = [_v("08-03", "Emma Johnson"), _v("08-31", "I'd love to be with Emma Johnson if possible")]
        change = resolve_change(versions)
        assert change is not None
        assert change.kind == "prose"
        assert [v.text for v in change.versions] == [v.text for v in versions]

    def test_a_later_blank_refile_shows_the_requested_names_removed(self) -> None:
        # Review Focus 1, owner ruling 2026-09-24: the newer filing is current
        # even when blank; the previously requested people show as removed.
        change = resolve_change([_v("08-03", "Emma Johnson, Liam Garcia"), _v("08-31", "")])
        assert change is not None
        assert change.kind == "list"
        assert [(i.text, i.op) for i in change.items] == [("Emma Johnson", "remove"), ("Liam Garcia", "remove")]
        assert (change.from_date[:10], change.to_date[:10]) == ("2026-08-03", "2026-08-31")

    def test_a_blank_refile_after_prose_falls_back_to_versions(self) -> None:
        change = resolve_change([_v("08-03", "I'd love to be with Emma Johnson if possible"), _v("08-31", "")])
        assert change is not None
        assert change.kind == "prose"
        assert [v.text for v in change.versions] == ["I'd love to be with Emma Johnson if possible", ""]

    def test_a_reordered_filing_is_identical(self) -> None:
        # Controller ruling D4 (2026-09-24): "changed" means who was asked for;
        # order carries no ruled meaning.
        change = resolve_change([_v("08-03", "Emma Johnson, Liam Garcia"), _v("08-31", "Liam Garcia; emma johnson")])
        assert change is not None
        assert (change.kind, change.count) == ("identical", 2)

    def test_a_named_filing_after_a_blank_one_shows_every_name_added(self) -> None:
        # Controller ruling D5 (2026-09-24), the mirror of the blank re-file:
        # every change explains the dot.
        change = resolve_change([_v("08-03", "no request"), _v("08-31", "Emma Johnson, Liam Garcia")])
        assert change is not None
        assert change.kind == "list"
        assert [(i.text, i.op) for i in change.items] == [("Emma Johnson", "add"), ("Liam Garcia", "add")]
        assert (change.from_date[:10], change.to_date[:10]) == ("2026-08-03", "2026-08-31")

    def test_the_added_names_run_from_the_blank_filing_just_before_them(self) -> None:
        change = resolve_change([_v("08-03", ""), _v("08-20", "none"), _v("08-31", "Emma Johnson")])
        assert change is not None
        assert change.kind == "list"
        assert (change.from_date[:10], change.to_date[:10]) == ("2026-08-20", "2026-08-31")

    def test_prose_after_a_blank_filing_falls_back_to_versions(self) -> None:
        prose = "I'd love to be with Emma Johnson if possible"
        change = resolve_change([_v("08-03", "no request"), _v("08-31", prose)])
        assert change is not None
        assert change.kind == "prose"
        assert [v.text for v in change.versions] == ["", prose]
        assert (change.from_date[:10], change.to_date[:10]) == ("2026-08-03", "2026-08-31")

    def test_a_request_withdrawn_then_filed_again_names_both_dates(self) -> None:
        # kindred#2828, owner ruling 2026-12-23: the caption says what lit the
        # dot. `versions` holds the blank filing and the one that asked again.
        change = resolve_change([_v("06-01", "Emma Johnson"), _v("06-02", ""), _v("07-02", "Emma Johnson")])
        assert change is not None
        assert (change.kind, change.count) == ("identical", 2)
        assert [(v.submitted_at[:10], v.text) for v in change.versions] == [
            ("2026-06-02", ""),
            ("2026-07-02", "Emma Johnson"),
        ]
        assert (change.from_date[:10], change.to_date[:10]) == ("2026-06-02", "2026-07-02")

    def test_a_withdrawal_over_two_blank_filings_dates_from_the_first(self) -> None:
        change = resolve_change(
            [_v("06-01", "Emma Johnson"), _v("06-02", ""), _v("06-20", "none"), _v("07-02", "Emma Johnson")]
        )
        assert change is not None
        assert [v.submitted_at[:10] for v in change.versions] == ["2026-06-02", "2026-07-02"]
        assert (change.kind, change.from_date[:10], change.to_date[:10]) == ("identical", "2026-06-02", "2026-07-02")

    def test_the_latest_of_two_withdrawals_is_named_up_to_the_filing_that_asked_again(self) -> None:
        change = resolve_change(
            [
                _v("06-01", "Emma Johnson"),
                _v("06-02", ""),
                _v("06-10", "Emma Johnson"),
                _v("06-20", ""),
                _v("07-02", "Emma Johnson"),
                _v("07-09", "Emma Johnson"),
            ]
        )
        assert change is not None
        assert (change.kind, change.from_date[:10], change.to_date[:10]) == ("identical", "2026-06-20", "2026-07-02")

    def test_a_plain_refile_carries_no_withdrawal(self) -> None:
        change = resolve_change([_v("06-01", "Emma Johnson"), _v("07-02", "Emma Johnson")])
        assert change is not None
        assert (change.kind, change.count, change.versions) == ("identical", 2, [])
        assert (change.from_date[:10], change.to_date[:10]) == ("2026-06-01", "2026-07-02")

    def test_a_blank_before_the_first_request_is_not_a_withdrawal(self) -> None:
        change = resolve_change([_v("06-01", ""), _v("06-02", "Emma Johnson"), _v("07-02", "Emma Johnson")])
        assert change is not None
        assert (change.kind, change.count, change.versions) == ("identical", 2, [])

    def test_a_different_request_after_a_withdrawal_still_shows_its_names(self) -> None:
        change = resolve_change([_v("06-01", "Emma Johnson"), _v("06-02", ""), _v("07-02", "Liam Garcia")])
        assert change is not None
        assert change.kind == "list"
        assert sorted((i.text, i.op) for i in change.items) == [("Emma Johnson", "remove"), ("Liam Garcia", "add")]
        assert (change.from_date[:10], change.to_date[:10]) == ("2026-06-01", "2026-07-02")


class TestSharedSurnameAcrossFilings:
    """kindred#2828, owner ruling 2026-12-23: "Emma and Olivia Johnson" names
    Emma Johnson, however the next filing spells it."""

    SHARED = "Emma and Olivia Johnson"

    @pytest.mark.parametrize(
        "other",
        [
            pytest.param("Emma Johnson and Olivia Johnson", id="spelled-out"),
            pytest.param("Olivia Johnson, Emma Johnson", id="spelled-out-and-reordered"),
            # Read as the same request before the surname was shared, and still.
            pytest.param("Emma, Olivia Johnson", id="with-a-comma"),
            pytest.param("Olivia Johnson and Emma", id="reordered"),
        ],
    )
    def test_the_same_two_people_are_no_change(self, other: str) -> None:
        for versions in (
            [_v("08-03", self.SHARED), _v("08-31", other)],
            [_v("08-03", other), _v("08-31", self.SHARED)],
        ):
            assert request_changed(versions) is False
            change = resolve_change(versions)
            assert change is not None
            assert change.kind == "identical"

    def test_the_dot_and_the_caption_agree_over_three_spellings(self) -> None:
        versions = [
            _v("08-03", "Emma, Olivia Johnson"),
            _v("08-20", self.SHARED),
            _v("08-31", "Emma Johnson, Olivia Johnson"),
        ]
        assert request_changed(versions) is False
        change = resolve_change(versions)
        assert change is not None
        assert (change.kind, change.count) == ("identical", 3)

    def test_an_added_name_leaves_the_pair_kept(self) -> None:
        change = resolve_change([_v("08-03", "Emma, Olivia Johnson"), _v("08-31", f"{self.SHARED}, Liam Garcia")])
        assert change is not None
        assert [(i.text, i.op) for i in change.items] == [
            ("Emma", "keep"),
            ("Olivia Johnson", "keep"),
            ("Liam Garcia", "add"),
        ]

    @pytest.mark.parametrize(
        "later",
        [
            pytest.param("Emily and Olivia Johnson", id="both-share"),
            pytest.param("Emily Johnson, Olivia Johnson", id="spelled-out"),
        ],
    )
    def test_another_first_name_is_another_person_not_a_respelling(self, later: str) -> None:
        # The surname the split added must not make two people look alike.
        for before, after, gone, new in (
            (self.SHARED, later, "Emma Johnson", "Emily Johnson"),
            (later, self.SHARED, "Emily Johnson", "Emma Johnson"),
        ):
            change = resolve_change([_v("08-03", before), _v("08-31", after)])
            assert change is not None
            assert sorted((i.text, i.op) for i in change.items) == sorted(
                [(gone, "remove"), (new, "add"), ("Olivia Johnson", "keep")]
            )

    def test_a_typo_beside_a_shared_surname_is_still_a_respelling(self) -> None:
        for later, was in (("Ema and Olivia Johnson", "Emma"), ("Emma and Olivia Johnston", "Johnson")):
            change = resolve_change([_v("08-03", self.SHARED), _v("08-31", later)])
            assert change is not None
            assert (change.items[0].op, change.items[0].was) == ("respell", was)

    def test_a_dropped_name_shows_its_surname(self) -> None:
        change = resolve_change([_v("08-03", self.SHARED), _v("08-31", "Olivia Johnson")])
        assert change is not None
        assert [(i.text, i.op) for i in change.items] == [("Emma Johnson", "remove"), ("Olivia Johnson", "keep")]

    def test_the_guests_own_words_are_kept(self) -> None:
        filings = [JotformFiling(submission_id="1", submitted_at="2026-08-03 09:00:00", bunking_request=self.SHARED)]
        summary = build_bunking_request(filings)
        assert summary.current_text == self.SHARED
        assert [v.text for v in summary.versions] == [self.SHARED]


class TestComingWith:
    def test_checkbox_json_is_read_in_the_ruled_order(self) -> None:
        assert coming_with_tokens("", ["With Friends", "With Family"]) == ["family", "friends"]

    def test_text_fallback_and_every_option(self) -> None:
        assert coming_with_tokens("Solo, With Friends", None) == ["solo", "friends"]
        assert coming_with_tokens("With a Partner", None) == ["partner"]
        assert coming_with_tokens("", None) == []


class TestChanged:
    """P15 (owner, 2026-09-24): the card's amber dot reads `changed`, true when
    ANY two consecutive filings differ; the panel markup stays the NET change
    between the first and latest filings."""

    def test_a_request_that_moves_and_moves_back_is_changed_with_no_net_markup(self) -> None:
        versions = [
            _v("08-03", "Emma Johnson"),
            _v("08-20", "Emma Johnson, Liam Garcia"),
            _v("09-16", "Emma Johnson"),
        ]
        assert request_changed(versions) is True
        change = resolve_change(versions)
        assert change is not None
        assert change.kind == "list"
        assert [(i.text, i.op) for i in change.items] == [("Emma Johnson", "keep")]
        assert (change.from_date[:10], change.to_date[:10]) == ("2026-08-03", "2026-09-16")

    def test_identical_filings_are_not_changed(self) -> None:
        versions = [_v("08-03", "Emma Johnson, Liam Garcia"), _v("08-31", "emma johnson / Liam Garcia")]
        assert request_changed(versions) is False

    def test_one_filing_is_not_changed(self) -> None:
        assert request_changed([_v("08-03", "Emma Johnson")]) is False
        assert request_changed([]) is False

    def test_a_blank_refile_is_changed(self) -> None:
        assert request_changed([_v("08-03", "Emma Johnson"), _v("08-31", "no request")]) is True

    def test_a_request_withdrawn_then_refiled_is_changed(self) -> None:
        # Controller ruling D2: a blank filing is a real withdrawal, so
        # re-requesting after it is a change, though the net markup is none.
        versions = [_v("08-03", "Emma Johnson"), _v("08-20", ""), _v("09-16", "Emma Johnson")]
        assert request_changed(versions) is True
        change = resolve_change(versions)
        assert change is not None
        assert (change.kind, change.count) == ("identical", 2)

    def test_a_reordered_filing_is_not_changed(self) -> None:
        # Controller ruling D4.
        assert (
            request_changed([_v("08-03", "Emma Johnson, Liam Garcia"), _v("08-31", "Liam Garcia, Emma Johnson")])
            is False
        )

    def test_a_named_filing_after_a_blank_one_is_changed(self) -> None:
        # Controller ruling D5.
        assert request_changed([_v("08-03", "no request"), _v("08-31", "Emma Johnson")]) is True

    def test_two_blank_filings_are_not_changed(self) -> None:
        assert request_changed([_v("08-03", "none"), _v("08-31", "")]) is False


SESSION = 1000002
FIELD_MAP = {
    "bunking_request": "21",
    "coming_with": "16",
    "housing_accommodation": "22",
    "accommodation_details": "23",
    "cpap": "29",
    "director_notes": "48",
}


def _sub(record_id: str, submission_id: str, person: int, date: str, **kw: Any) -> SimpleNamespace:
    return SimpleNamespace(
        id=record_id,
        submission_id=submission_id,
        form="form_ww",
        session_cm_id=kw.get("session_cm_id", SESSION),
        person_cm_id=person,
        submitted_at=f"2026-{date} 09:00:00",
        match_status=kw.get("match_status", "auto"),
        jotform_status=kw.get("jotform_status", "ACTIVE"),
    )


def _ans(record_id: str, qid: str, text: str, answer_json: Any = None) -> SimpleNamespace:
    return SimpleNamespace(submission=record_id, question_id=qid, answer_text=text, answer_json=answer_json)


def _rows(subs: list[SimpleNamespace], answers: list[SimpleNamespace]) -> JotformBunkingRows:
    return JotformBunkingRows(
        forms=[SimpleNamespace(id="form_ww", session_cm_id=SESSION, field_map=FIELD_MAP)],
        submissions=subs,
        answers=answers,
    )


class TestFilingsByPerson:
    def test_groups_live_matched_filings_by_guest_oldest_first(self) -> None:
        rows = _rows(
            [
                _sub("r2", "6600000000000000002", 1000004, "08-31", match_status="staff"),
                _sub("r1", "6600000000000000001", 1000004, "08-03"),
                _sub("r3", "6600000000000000003", 1000005, "08-05", jotform_status="DELETED"),
                _sub("r4", "6600000000000000004", 1000006, "08-06", session_cm_id=1000099),
                _sub("r5", "6600000000000000005", 0, "08-07", match_status="unmatched"),
            ],
            [
                _ans("r1", "21", "Emma Johnson"),
                _ans("r2", "21", "Emma Johnson, Liam Garcia"),
                _ans("r2", "16", "With Family; With Friends", ["With Family", "With Friends"]),
                _ans("r2", "22", "Yes"),
                _ans("r2", "99", "an unmapped answer"),
            ],
        )
        filings = filings_by_person(rows, session_cm_id=SESSION)
        assert list(filings) == [1000004]
        olivia = filings[1000004]
        assert [f.submission_id for f in olivia] == ["6600000000000000001", "6600000000000000002"]
        assert olivia[1].coming_with == ("family", "friends")
        assert olivia[1].housing_accommodation == "Yes"
        assert olivia[1].staff_linked is True

    def test_reads_the_accommodation_comment_and_the_note_to_directors(self) -> None:
        rows = _rows(
            [_sub("r1", "6600000000000000001", 1000004, "09-10")],
            [
                _ans("r1", "22", "No"),
                _ans("r1", "23", "  Light sleeper, a quiet cabin please  "),
                _ans("r1", "48", "  Happy to help with the campfire.  "),
            ],
        )
        [filing] = filings_by_person(rows, session_cm_id=SESSION)[1000004]
        assert filing.accommodation_details == "Light sleeper, a quiet cabin please"
        assert filing.director_notes == "Happy to help with the campfire."


def test_the_roster_reads_the_note_to_directors_role() -> None:
    """The repository narrows answers to ROSTER_ROLES' question ids, so a role
    missing here never reaches the board even when the form maps it."""
    assert "director_notes" in ROSTER_ROLES


class TestBuildBunkingRequest:
    def _f(self, date: str, text: str, **kw: Any) -> JotformFiling:
        return JotformFiling(
            submission_id=f"66{date}", submitted_at=f"2026-{date} 09:00:00", bunking_request=text, **kw
        )

    def test_no_filings_is_no_form(self) -> None:
        assert build_bunking_request([]).state == "no_form"

    def test_a_typed_no_request_is_none(self) -> None:
        summary = build_bunking_request([self._f("08-03", "no request")])
        assert (summary.state, summary.current_text) == ("none", "")

    def test_request_with_history_and_coming_with(self) -> None:
        summary = build_bunking_request(
            [
                self._f("08-03", "Emma Johnson"),
                self._f("08-31", "Emma Johnson, Liam Garcia", coming_with=("solo", "friends")),
            ]
        )
        assert summary.state == "request"
        assert summary.current_text == "Emma Johnson, Liam Garcia"
        assert summary.change is not None
        assert summary.change.kind == "list"
        assert summary.coming_with == ["solo", "friends"]
        assert [s[:10] for s in summary.submitted] == ["2026-08-03", "2026-08-31"]

    def test_blank_latest_filing_is_current_and_muted(self) -> None:
        # Owner ruling 2026-09-24: a newer blank filing is current; the earlier
        # requestees show as removed.
        summary = build_bunking_request([self._f("08-03", "Emma Johnson"), self._f("08-31", "")])
        assert (summary.state, summary.current_text) == ("none", "")
        assert summary.change is not None
        assert summary.change.kind == "list"
        assert [(i.text, i.op) for i in summary.change.items] == [("Emma Johnson", "remove")]

    def test_a_request_that_moved_and_moved_back_is_changed(self) -> None:
        # P15: the amber dot reads `changed`; the net markup is all keep.
        summary = build_bunking_request(
            [
                self._f("08-03", "Emma Johnson"),
                self._f("08-20", "Emma Johnson, Liam Garcia"),
                self._f("09-16", "Emma Johnson"),
            ]
        )
        assert summary.changed is True
        assert summary.change is not None
        assert summary.change.kind == "list"
        assert [(i.text, i.op) for i in summary.change.items] == [("Emma Johnson", "keep")]

    def test_identical_refiles_are_not_changed(self) -> None:
        summary = build_bunking_request(
            [self._f("08-03", "Emma Johnson, Liam Garcia"), self._f("08-31", "emma johnson; Liam Garcia")]
        )
        assert summary.changed is False
        assert summary.change is not None
        assert summary.change.kind == "identical"

    def test_a_single_filing_is_not_changed(self) -> None:
        assert build_bunking_request([self._f("08-03", "Emma Johnson")]).changed is False

    def test_a_blank_refile_is_changed(self) -> None:
        assert build_bunking_request([self._f("08-03", "Emma Johnson"), self._f("08-31", "")]).changed is True

    @pytest.mark.parametrize("typed", ["N/A", "No preference."])
    def test_words_read_as_no_request_are_not_sent_to_the_panel(self, typed: str) -> None:
        # Owner ruling 2026-12-22: a no-request answer reads plain "No bunking
        # request", so the guest's words never leave the server.
        for filings in ([self._f("08-03", typed)], [self._f("08-03", "Emma Johnson"), self._f("08-31", typed)]):
            summary = build_bunking_request(filings)
            assert (summary.state, summary.current_text) == ("none", "")
            assert typed not in summary.model_dump_json()


class TestJotformAccommodation:
    """The Q25 comment reaches the board whatever Q24 says (Jotform has no
    conditional logic on it: guests answer No and still write a real need).
    It used to ride only the disagreement, so an agreeing No/No or Yes/Yes
    guest's words were dropped."""

    def _f(self, date: str, **kw: Any) -> JotformFiling:
        return JotformFiling(submission_id=f"66{date}", submitted_at=f"2026-{date} 09:00:00", **kw)

    def test_the_comment_shows_when_jotform_and_registration_both_say_no(self) -> None:
        summary = build_bunking_request(
            [self._f("09-10", housing_accommodation="No", accommodation_details="Light sleeper, a quiet cabin please")],
            {HOUSING_ACCOMODATION_FIELD_CM_ID: "No"},
        )
        assert summary.jotform_says == []
        assert summary.accommodation == JotformAccommodationAnswer(
            answer="No",
            registration="No",
            details="Light sleeper, a quiet cabin please",
            submitted_at="2026-09-10 09:00:00",
        )

    def test_the_comment_shows_when_both_say_yes(self) -> None:
        summary = build_bunking_request(
            [self._f("09-14", housing_accommodation="Yes", accommodation_details="Ground floor, please")],
            {HOUSING_ACCOMODATION_FIELD_CM_ID: "Yes"},
        )
        assert summary.jotform_says == []
        assert summary.accommodation is not None
        assert (summary.accommodation.answer, summary.accommodation.registration) == ("Yes", "Yes")
        assert summary.accommodation.details == "Ground floor, please"

    def test_the_latest_filing_is_current_even_when_its_comment_is_blank(self) -> None:
        # Owner ruling 2026-09-24: the latest filing is current even when blank.
        summary = build_bunking_request(
            [
                self._f("08-03", housing_accommodation="Yes", accommodation_details="Near the dining hall"),
                self._f("09-10", housing_accommodation="No"),
            ]
        )
        assert summary.accommodation is not None
        assert (summary.accommodation.answer, summary.accommodation.details) == ("No", "")

    def test_the_comment_is_verbatim_with_no_n_a_filter(self) -> None:
        summary = build_bunking_request([self._f("09-10", housing_accommodation="No", accommodation_details="N/A")])
        assert summary.accommodation is not None
        assert summary.accommodation.details == "N/A"

    def test_an_unanswered_question_has_no_answer_and_a_blank_registration_is_named(self) -> None:
        summary = build_bunking_request([self._f("09-10", accommodation_details="Bottom bunk")])
        assert summary.accommodation is not None
        assert (summary.accommodation.answer, summary.accommodation.registration) == ("", "blank")

    def test_no_form_carries_no_accommodation_and_no_note(self) -> None:
        summary = build_bunking_request([])
        assert summary.accommodation is None
        assert summary.director_notes == ""

    def test_the_comment_rides_its_own_field_never_the_disagreement(self) -> None:
        """Printed once (owner ruling 2026-10-07): the disagreement keeps its
        Yes/No pill and no longer carries the comment."""
        assert "detail" not in JotformNeedAnswer.model_fields
        summary = build_bunking_request(
            [self._f("09-12", housing_accommodation="Yes", accommodation_details="Bottom bunk please")],
            {HOUSING_ACCOMODATION_FIELD_CM_ID: "No"},
        )
        assert [(s.need, s.registration, s.jotform) for s in summary.jotform_says] == [("accommodation", "No", "Yes")]
        assert summary.accommodation is not None
        assert summary.accommodation.details == "Bottom bunk please"


class TestDirectorNotes:
    """Q48, "anything else you would like to share with the directors"."""

    def _f(self, date: str, notes: str) -> JotformFiling:
        return JotformFiling(submission_id=f"66{date}", submitted_at=f"2026-{date} 09:00:00", director_notes=notes)

    def test_the_latest_filings_note_is_carried(self) -> None:
        summary = build_bunking_request([self._f("08-03", "An older note"), self._f("09-08", "First time back")])
        assert summary.director_notes == "First time back"

    def test_a_blank_latest_note_is_current(self) -> None:
        assert build_bunking_request([self._f("08-03", "An older note"), self._f("09-08", "")]).director_notes == ""


class TestNeedDisagreements:
    def _latest(self, **kw: Any) -> JotformFiling:
        return JotformFiling(submission_id="66", submitted_at="2026-08-31 09:00:00", **kw)

    def test_accommodation_yes_on_jotform_no_at_registration(self) -> None:
        says = jotform_need_disagreements(
            self._latest(housing_accommodation="Yes", accommodation_details="Near a bathroom, please"),
            {HOUSING_ACCOMODATION_FIELD_CM_ID: "No"},
        )
        assert [(s.need, s.registration, s.jotform) for s in says] == [("accommodation", "No", "Yes")]

    def test_a_blank_registration_is_named_blank(self) -> None:
        says = jotform_need_disagreements(self._latest(housing_accommodation="Yes"), {})
        assert [(s.registration, s.jotform) for s in says] == [("blank", "Yes")]

    def test_cpap_power_need_the_registration_missed(self) -> None:
        says = jotform_need_disagreements(self._latest(cpap="Yes"), {ADULT_CPAP_FIELD_CM_ID: "No"})
        assert [(s.need, s.registration, s.jotform) for s in says] == [("cpap", "No", "Yes")]

    def test_agreement_and_unanswered_questions_say_nothing(self) -> None:
        assert jotform_need_disagreements(self._latest(housing_accommodation="No"), {}) == []
        assert (
            jotform_need_disagreements(
                self._latest(housing_accommodation="Yes"), {HOUSING_ACCOMODATION_FIELD_CM_ID: "Yes"}
            )
            == []
        )
        assert jotform_need_disagreements(self._latest(), {HOUSING_ACCOMODATION_FIELD_CM_ID: "Yes"}) == []


class TestOversizedRequestsStayCheap:
    """A filing with more items than any real request is not name-shaped, so it is
    never diffed item by item (the diff is quadratic in the item count)."""

    @staticmethod
    def _disjoint_filings(items: int) -> list[BunkingRequestVersion]:
        return [
            _v(date, ", ".join(f"{word}{i}" for i in range(items)))
            for date, word in (("08-03", "alpha"), ("08-04", "bravo"))
        ]

    def _calls_to_resolve(self, items: int) -> int:
        """The function calls made resolving two disjoint lists of `items` each:
        the work done, whatever else the machine is doing."""
        versions = self._disjoint_filings(items)
        calls = 0

        def count(_frame: object, event: str, _arg: object) -> None:
            nonlocal calls
            calls += event in ("call", "c_call")

        before = sys.getprofile()
        sys.setprofile(count)
        try:
            resolve_change(versions)
        finally:
            sys.setprofile(before)
        return calls

    def test_twice_the_items_is_about_twice_the_work(self) -> None:
        # Linear work doubles; diffing item by item at least quadruples it. Both sizes are over
        # MAX_NAME_ITEMS, and small enough that a lost guard fails in seconds.
        assert self._calls_to_resolve(100) < 3 * self._calls_to_resolve(50)

    def test_two_oversized_disjoint_lists_read_as_prose(self) -> None:
        change = resolve_change(self._disjoint_filings(100))
        assert change is not None
        assert change.kind == "prose"

    def test_a_real_sized_list_is_still_name_shaped(self) -> None:
        assert is_name_shaped(", ".join(["Emma Johnson", "Liam Smith", "Olivia Chen"]))


NAMED_FIELD_MAP = FIELD_MAP | {"first_name": "4", "last_name": "5"}
# record id, date, first, last, {question id: answer}
type Filed = tuple[str, str, str, str, dict[str, str]]


class TestWriteInPeople:
    """A write-in can stand for several people with a form each. Each one's request and
    housing answers travel with their name, instead of only the newest form's."""

    def _people(self, *filed: Filed, field_map: dict[str, str] | None = None) -> list[JotformWriteInPerson]:
        return self._summary(*filed, field_map=field_map).people

    def _summary(self, *filed: Filed, field_map: dict[str, str] | None = None) -> BunkingRequestSummary:
        subs, answers, names = [], [], []
        for record_id, date, first, last, given in filed:
            sub = _sub(record_id, f"66{record_id}", 0, date, match_status="write_in")
            sub.write_in_key = "k1"
            subs.append(sub)
            answers += [_ans(record_id, qid, text) for qid, text in given.items()]
            names += [_ans(record_id, "4", first), _ans(record_id, "5", last)]
        rows = JotformBunkingRows(
            forms=[SimpleNamespace(id="form_ww", session_cm_id=SESSION, field_map=field_map or NAMED_FIELD_MAP)],
            submissions=subs,
            answers=answers,
            names=names,
        )
        return build_write_in_request(filings_by_write_in(rows, session_cm_id=SESSION)["k1"])

    def test_each_person_has_their_own_answers_and_name_in_the_order_they_first_filed(self) -> None:
        people = self._people(
            ("r3", "09-02", "Bruno", "Rook", {"22": "No", "29": "No"}),
            ("r1", "08-03", "Naomi", "Trujillo", {"22": "Yes", "23": " A ground-floor room, please ", "29": "Yes"}),
            ("r2", "08-20", "Odette", "Ivanchuk", {"29": "Yes, I use a CPAP machine"}),
        )
        assert [(p.name, p.accommodation.answer, p.accommodation.details, p.cpap, p.submitted_at) for p in people] == [
            ("Naomi Trujillo", "Yes", "A ground-floor room, please", "Yes", "2026-08-03 09:00:00"),
            ("Odette Ivanchuk", "", "", "Yes", "2026-08-20 09:00:00"),
            ("Bruno Rook", "No", "", "No", "2026-09-02 09:00:00"),
        ]

    def test_one_form_lists_nobody_so_it_reads_as_before(self) -> None:
        assert self._people(("r1", "08-03", "Naomi", "Trujillo", {"22": "Yes"})) == []

    def test_one_person_who_filed_twice_is_one_person(self) -> None:
        # Folded as the admin queue folds a repeat filer: case, accents and spacing.
        assert (
            self._people(
                ("r1", "08-03", "Zoé", "Trujillo", {"22": "Yes"}),
                ("r2", "08-20", "zoe ", "TRUJILLO", {"22": "No"}),
            )
            == []
        )

    def test_a_repeat_filer_beside_another_person_is_read_from_their_latest_form(self) -> None:
        people = self._people(
            ("r1", "08-03", "Naomi", "Trujillo", {"22": "No"}),
            ("r2", "08-10", "Bruno", "Rook", {"22": "Yes"}),
            ("r3", "08-20", "Naomi", "Trujillo", {"22": "Yes", "23": "Bottom bunk please"}),
        )
        assert [(p.name, p.accommodation.details, p.submitted_at) for p in people] == [
            ("Naomi Trujillo", "Bottom bunk please", "2026-08-20 09:00:00"),
            ("Bruno Rook", "", "2026-08-10 09:00:00"),
        ]

    def test_forms_with_no_name_are_each_their_own_person(self) -> None:
        # Nobody's need is dropped because the form has no name question, or it was left blank.
        people = self._people(
            ("r1", "08-03", "", "", {"22": "Yes"}),
            ("r2", "08-20", "", "", {"29": "Yes"}),
        )
        assert [(p.name, p.accommodation.answer, p.cpap) for p in people] == [("", "Yes", ""), ("", "", "Yes")]

    def test_a_full_name_question_is_split_into_its_two_parts(self) -> None:
        def full(record_id: str, first: str, last: str) -> SimpleNamespace:
            name = _ans(record_id, "3", f"{first} {last}", {"first": first, "last": last})
            name.question_type = "control_fullname"
            return name

        subs = [_sub(r, f"66{r}", 0, d, match_status="write_in") for r, d in (("r1", "08-03"), ("r2", "08-20"))]
        for sub in subs:
            sub.write_in_key = "k1"
        rows = JotformBunkingRows(
            forms=[
                SimpleNamespace(
                    id="form_ww", session_cm_id=SESSION, field_map=FIELD_MAP | {"first_name": "3", "last_name": "3"}
                )
            ],
            submissions=subs,
            answers=[],
            names=[full("r1", "Naomi", "Trujillo"), full("r2", "Bruno", "Rook")],
        )
        summary = build_write_in_request(filings_by_write_in(rows, session_cm_id=SESSION)["k1"])
        assert [p.name for p in summary.people] == ["Naomi Trujillo", "Bruno Rook"]

    def test_forms_from_different_people_are_separate_requests_not_a_change(self) -> None:
        summary = self._summary(
            ("r1", "08-03", "Naomi", "Trujillo", {"21": "Pilar Birdsong"}),
            ("r2", "08-20", "Odette", "Ivanchuk", {"21": "no preference"}),
            ("r3", "09-02", "Bruno", "Rook", {"21": "Tobias Lindqvist"}),
        )
        assert [
            (p.name, p.request.state, p.request.current_text, p.request.changed, p.request.submitted)
            for p in summary.people
        ] == [
            ("Naomi Trujillo", "request", "Pilar Birdsong", False, ["2026-08-03 09:00:00"]),
            ("Odette Ivanchuk", "none", "", False, ["2026-08-20 09:00:00"]),
            ("Bruno Rook", "request", "Tobias Lindqvist", False, ["2026-09-02 09:00:00"]),
        ]
        assert all(p.request.change is None and p.request.people == [] for p in summary.people)
        # Nobody changed their mind, so the write-in as a whole has not changed either.
        assert (summary.state, summary.changed, summary.change, summary.versions) == ("request", False, None, [])
        assert summary.submitted == ["2026-08-03 09:00:00", "2026-08-20 09:00:00", "2026-09-02 09:00:00"]

    def test_the_write_in_asks_when_only_an_earlier_filer_did(self) -> None:
        summary = self._summary(
            ("r1", "08-03", "Naomi", "Trujillo", {"21": "Pilar Birdsong"}),
            ("r2", "08-20", "Bruno", "Rook", {"21": ""}),
        )
        assert summary.state == "request"

    def test_nobody_asking_is_no_request(self) -> None:
        summary = self._summary(
            ("r1", "08-03", "Naomi", "Trujillo", {"21": "none"}),
            ("r2", "08-20", "Bruno", "Rook", {}),
        )
        assert (summary.state, summary.changed) == ("none", False)

    def test_a_repeat_filer_beside_another_person_has_their_own_change(self) -> None:
        summary = self._summary(
            ("r1", "08-03", "Naomi", "Trujillo", {"21": "Pilar Birdsong"}),
            ("r2", "08-10", "Bruno", "Rook", {"21": "Tobias Lindqvist"}),
            ("r3", "08-20", "Naomi", "Trujillo", {"21": "Pilar Birdsong, Odette Ivanchuk"}),
        )
        naomi, bruno = (p.request for p in summary.people)
        assert naomi.change is not None
        assert [(i.text, i.op) for i in naomi.change.items] == [("Pilar Birdsong", "keep"), ("Odette Ivanchuk", "add")]
        assert (naomi.changed, len(naomi.versions)) == (True, 2)
        assert (bruno.changed, bruno.change) == (False, None)
        assert summary.changed is True

    def test_one_person_who_filed_twice_still_reads_as_a_change(self) -> None:
        summary = self._summary(
            ("r1", "08-03", "Naomi", "Trujillo", {"21": "Pilar Birdsong"}),
            ("r2", "08-20", "naomi", "Trujillo", {"21": "Odette Ivanchuk"}),
        )
        assert summary.people == []
        assert (summary.current_text, summary.changed, len(summary.versions)) == ("Odette Ivanchuk", True, 2)
        assert summary.change is not None

    def test_each_person_keeps_who_they_come_with_and_their_note_to_the_directors(self) -> None:
        summary = self._summary(
            ("r1", "08-03", "Naomi", "Trujillo", {"16": "With friends", "48": "First time back"}),
            ("r2", "08-20", "Bruno", "Rook", {"16": "Solo"}),
        )
        assert [(p.request.coming_with, p.request.director_notes) for p in summary.people] == [
            (["friends"], "First time back"),
            (["solo"], ""),
        ]
        # The card's one capsule stands for everybody, in the usual order; the note is one person's.
        assert summary.coming_with == ["solo", "friends"]
        assert summary.director_notes == ""

    def test_nobodys_housing_answers_stand_for_the_whole_write_in(self) -> None:
        summary = self._summary(
            ("r1", "08-03", "Naomi", "Trujillo", {"22": "No", "29": "No"}),
            ("r2", "08-20", "Bruno", "Rook", {"22": "Yes", "29": "Yes"}),
        )
        assert [(p.accommodation.answer, p.cpap) for p in summary.people] == [("No", "No"), ("Yes", "Yes")]
        assert (summary.accommodation, summary.jotform_says) == (None, [])

    def test_a_guests_own_forms_never_list_people(self) -> None:
        filings = [
            JotformFiling(submission_id="1", submitted_at="2026-08-03 09:00:00", first_name="Naomi", last_name="Rook"),
            JotformFiling(submission_id="2", submitted_at="2026-08-20 09:00:00", first_name="Bruno", last_name="Rook"),
        ]
        assert build_bunking_request(filings).people == []
