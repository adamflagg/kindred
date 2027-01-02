"""Pre-Check's list of requests that go against each other: who is on it, what each side says, what Optimize does."""

import json
from collections.abc import Mapping
from types import SimpleNamespace
from typing import Any

import pytest

from api.services.opposed_requests import (
    OpposedRequests,
    answers_to_read,
    find_opposed_requests,
    typed_in_to_read,
)
from bunking.models_v2 import DirectPerson
from bunking.solver.impossibility import ImpossibilityReport, ImpossibleItem

FORM = "bunk_request_form"
FIELD = "staff_not_bunk_with"
NOTE = "bunking_notes"
INTERNAL = "internal_notes"
DROPDOWN = "socialize_with"
TYPED = "manual"

TOBIAS, WALTER, STELLAN, PILAR, BIANCA = 11, 12, 13, 14, 15


def _camper(cm_id: int, first: str, last: str, grade: int = 6, gender: str = "M") -> DirectPerson:
    return DirectPerson(
        campminder_person_id=cm_id,
        first_name=first,
        last_name=last,
        grade=grade,
        birthdate="2015-03-04",
        gender=gender,
        session_cm_id=1000001,
    )


CAMPERS = [
    _camper(TOBIAS, "Tobias", "Jaramillo"),
    _camper(WALTER, "Walter", "Ravenscroft"),
    _camper(STELLAN, "Stellan", "Huckaby"),
    _camper(PILAR, "Pilar", "Birdsong", 5, "F"),
    _camper(BIANCA, "Bianca", "Quesada", 5, "F"),
]


def _request(rid: str, who: int, kind: str, about: int | None, source: str = FORM, **more: Any) -> SimpleNamespace:
    row: dict[str, Any] = {
        "id": rid,
        "requester_id": who,
        "requestee_id": about,
        "request_type": {"with": "bunk_with", "apart": "not_bunk_with", "age": "age_preference"}[kind],
        "source_field": source,
        "source_fields": None,
        "source_fragment": "",
        "original_text": f"words of {rid}",
        "age_preference_target": "",
        "status": "resolved",
        "merged_into": "",
        "created": "2026-04-21 18:00:00.000Z",
        "staff_touched": False,
    }
    return SimpleNamespace(**(row | more))


def _impossible(rid: str, reason: str) -> ImpossibleItem:
    return ImpossibleItem(rid, reason, "", "bunk_with", {"cm_id": 1}, None, {})


def _report(*items: ImpossibleItem) -> ImpossibilityReport:
    return ImpossibilityReport(total_impossible=len(items), flat=list(items))


def _find(
    *requests: SimpleNamespace,
    report: ImpossibilityReport | None = None,
    answers: Mapping[tuple[int, str], str] | None = None,
    **more: Any,
) -> OpposedRequests:
    return find_opposed_requests(list(requests), CAMPERS, report or _report(), answers=answers or {}, **more)


def _only(found: OpposedRequests) -> Any:
    assert len(found.pairs) == 1, found.pairs
    return found.pairs[0]


def _ids(pair: Any) -> list[str]:
    return [side.request_id for side in pair.sides]


class TestWhoIsAPair:
    def test_one_campers_own_form_against_staffs_field_on_the_same_camper(self) -> None:
        pair = _only(
            _find(_request("wish", TOBIAS, "with", WALTER), _request("field", TOBIAS, "apart", WALTER, source=FIELD))
        )
        assert [c.name for c in pair.campers] == ["Tobias Jaramillo", "Walter Ravenscroft"]
        assert [(s.request_id, s.requester_cm_id, s.request_type) for s in pair.sides] == [
            ("wish", TOBIAS, "bunk_with"),
            ("field", TOBIAS, "not_bunk_with"),
        ]
        assert (pair.code, pair.to_settle) == ("hard_apart", True)

    def test_two_families_the_field_stands_on_the_other_camper(self) -> None:
        pair = _only(
            _find(_request("field", WALTER, "apart", TOBIAS, source=FIELD), _request("wish", TOBIAS, "with", WALTER))
        )
        assert [(s.request_id, s.requester_cm_id) for s in pair.sides] == [("wish", TOBIAS), ("field", WALTER)]
        assert (pair.code, pair.to_settle) == ("hard_apart", True)

    def test_both_at_once_is_one_pair_with_three_sides(self) -> None:
        pair = _only(
            _find(
                _request("wish", TOBIAS, "with", WALTER),
                _request("own field", TOBIAS, "apart", WALTER, source=FIELD),
                _request("other field", WALTER, "apart", TOBIAS, source=FIELD),
            )
        )
        assert sorted(_ids(pair)) == ["other field", "own field", "wish"]
        assert pair.campers[0].cm_id == TOBIAS  # most of it stands on his record

    def test_one_campers_field_against_the_same_campers_note(self) -> None:
        pair = _only(
            _find(
                _request("note", TOBIAS, "with", WALTER, source=NOTE),
                _request("field", TOBIAS, "apart", WALTER, source=FIELD),
            )
        )
        assert (_ids(pair), pair.code, pair.to_settle) == (["note", "field"], "hard_apart", True)

    def test_both_friends_ask_and_a_note_says_apart(self) -> None:
        pair = _only(
            _find(
                _request("a", TOBIAS, "with", WALTER),
                _request("b", WALTER, "with", TOBIAS),
                _request("n", WALTER, "apart", TOBIAS, source=NOTE),
            )
        )
        assert len(pair.sides) == 3

    def test_the_same_request_twice_is_no_pair(self) -> None:
        assert _find(_request("a", TOBIAS, "with", WALTER), _request("b", WALTER, "with", TOBIAS)).pairs == []

    def test_different_friends_are_no_pair(self) -> None:
        assert _find(_request("a", TOBIAS, "with", WALTER), _request("b", TOBIAS, "apart", STELLAN)).pairs == []

    @pytest.mark.parametrize(
        "change", [{"status": "pending"}, {"status": "declined"}, {"merged_into": "another"}], ids=str
    )
    def test_a_side_that_is_not_in_force_is_left_out(self, change: dict[str, str]) -> None:
        field = _request("field", TOBIAS, "apart", WALTER, source=FIELD, **change)
        assert _find(_request("wish", TOBIAS, "with", WALTER), field).pairs == []

    def test_an_impossible_side_is_left_out_unless_the_clash_itself_is_why(self) -> None:
        rows = [_request("wish", TOBIAS, "with", WALTER), _request("no", TOBIAS, "apart", WALTER)]
        assert _find(*rows, report=_report(_impossible("wish", "grade_compatibility"))).pairs == []
        both = _report(_impossible("wish", "self_conflict"), _impossible("no", "self_conflict"))
        assert len(_find(*rows, report=both).pairs) == 1

    def test_a_camper_who_is_not_on_the_roster_makes_no_pair(self) -> None:
        assert _find(_request("wish", TOBIAS, "with", 99), _request("no", TOBIAS, "apart", 99)).pairs == []


class TestWhatOptimizeWillDo:
    @pytest.mark.parametrize(
        ("together", "apart", "code", "to_settle"),
        [
            (FORM, FIELD, "hard_apart", True),
            (FORM, TYPED, "hard_apart", True),
            (FORM, NOTE, "likely_together", False),
            (FORM, INTERNAL, "likely_together", False),
            (NOTE, FORM, "likely_apart", True),
            (FORM, FORM, "one_of_two", True),
            (NOTE, INTERNAL, "one_of_two", False),
            # typed in by hand is what the family told us: a line of the form, but its "not with" is a ban
            (TYPED, FIELD, "hard_apart", True),
            (TYPED, NOTE, "likely_together", False),
            (TYPED, FORM, "one_of_two", True),
            (TYPED, TYPED, "hard_apart", True),
            (NOTE, TYPED, "hard_apart", True),
        ],
    )
    def test_code_by_source(self, together: str, apart: str, code: str, to_settle: bool) -> None:
        pair = _only(
            _find(
                _request("w", TOBIAS, "with", WALTER, source=together),
                _request("a", WALTER, "apart", TOBIAS, source=apart),
            )
        )
        assert (pair.code, pair.to_settle) == (code, to_settle)

    def test_one_form_against_itself_is_used_neither_way(self) -> None:
        pair = _only(
            _find(
                _request("w", TOBIAS, "with", WALTER),
                _request("a", TOBIAS, "apart", WALTER),
                _request("friend", WALTER, "with", TOBIAS),
                report=_report(_impossible("w", "self_conflict"), _impossible("a", "self_conflict")),
            )
        )
        assert pair.code == "neither"
        assert {s.request_id: s.unused for s in pair.sides} == {"w": True, "a": True, "friend": False}

    def test_a_typed_not_with_holds_against_the_same_familys_form(self) -> None:
        pair = _only(
            _find(
                _request("w", TOBIAS, "with", WALTER),
                _request("a", TOBIAS, "apart", WALTER, source=TYPED),
                report=_report(_impossible("w", "self_conflict")),
            )
        )
        assert (pair.code, pair.to_settle) == ("hard_apart", True)
        assert {s.request_id: s.unused for s in pair.sides} == {"w": True, "a": False}

    def test_the_field_decides_before_a_form_that_contradicts_itself(self) -> None:
        pair = _only(
            _find(
                _request("w", TOBIAS, "with", WALTER),
                _request("a", TOBIAS, "apart", WALTER),
                _request("f", WALTER, "apart", TOBIAS, source=FIELD),
                report=_report(_impossible("w", "self_conflict"), _impossible("a", "self_conflict")),
            )
        )
        assert pair.code == "hard_apart"

    @pytest.mark.parametrize("locked", [{TOBIAS}, {WALTER}, {TOBIAS, WALTER}], ids=str)
    def test_a_camper_in_a_locked_cabin_is_left_there_whatever_is_asked(self, locked: set[int]) -> None:
        rows = [_request("w", TOBIAS, "with", WALTER), _request("f", TOBIAS, "apart", WALTER, source=FIELD)]
        pair = _only(_find(*rows, locked=locked))
        assert (pair.code, pair.to_settle) == ("locked", True)
        assert _only(_find(*rows, locked={STELLAN})).code == "hard_apart"

    def test_says_how_big_the_friend_group_is_that_holds_both(self) -> None:
        rows = [_request("w", TOBIAS, "with", WALTER), _request("f", TOBIAS, "apart", WALTER, source=FIELD)]
        assert _only(_find(*rows, friend_groups=[[TOBIAS, WALTER, STELLAN]])).friend_group == 3
        assert _only(_find(*rows, friend_groups=[[TOBIAS, STELLAN], [WALTER, BIANCA]])).friend_group is None

    def test_says_where_each_camper_is_now(self) -> None:
        rows = [_request("w", TOBIAS, "with", WALTER), _request("f", TOBIAS, "apart", WALTER, source=FIELD)]
        pair = _only(_find(*rows, cabin_of={TOBIAS: "B-5"}))
        assert [c.cabin for c in pair.campers] == ["B-5", None]


class TestWords:
    def test_a_form_shows_its_whole_answer_the_part_meant_and_its_west_coast_day(self) -> None:
        wish = _request(
            "w",
            TOBIAS,
            "with",
            WALTER,
            original_text="Walter R. and Stellan",
            source_fragment="Walter R.",
            created="2026-04-22 05:30:00.000Z",
        )
        side = _only(_find(wish, _request("f", TOBIAS, "apart", WALTER, source=FIELD))).sides[0]
        assert side.fragment == "Walter R."
        assert [(a.source_field, a.day, a.text) for a in side.answers] == [
            (FORM, "2026-04-21", "Walter R. and Stellan")
        ]

    def test_without_the_whole_answer_the_part_stands_in(self) -> None:
        wish = _request("w", TOBIAS, "with", WALTER, original_text="", source_fragment="Walter R.")
        side = _only(_find(wish, _request("f", TOBIAS, "apart", WALTER, source=FIELD))).sides[0]
        assert side.answers[0].text == "Walter R."

    @pytest.mark.parametrize("turned", [False, True])
    def test_a_note_gives_every_line_newest_first_undated_last(self, turned: bool) -> None:
        lines = [
            "Should not be with Walter ROBIN THISTLEWOOD (Apr 7 2026  9:02AM)",
            "Ok to keep with Walter ROBIN THISTLEWOOD (Jun 12 2026  1:58PM)",
            "Ask again in June",
        ]
        note = _request("n", TOBIAS, "apart", WALTER, source=NOTE, created="2026-07-06 05:43:00.000Z")
        signed, unsigned = lines[:2], lines[2:]
        answers = {(TOBIAS, NOTE): "\n".join([*(reversed(signed) if turned else signed), *unsigned])}
        side = _only(_find(_request("w", TOBIAS, "with", WALTER), note, answers=answers)).sides[1]
        assert [(a.day, a.text) for a in side.answers] == [
            ("2026-06-12", "Ok to keep with Walter"),
            ("2026-04-07", "Should not be with Walter"),
            (None, "Ask again in June"),
        ]

    def test_the_lines_above_a_signature_have_its_day_and_keep_their_order(self) -> None:
        stored = (
            "They fought last year.\n\nKeep him from Walter if you can ROBIN THISTLEWOOD (Apr 7 2026  9:02AM)\n"
            "Spoke with the family.\nOk to keep with Walter\nROBIN THISTLEWOOD (Jun 12 2026  1:58PM)"
        )
        note = _request("n", TOBIAS, "apart", WALTER, source=NOTE)
        side = _only(_find(_request("w", TOBIAS, "with", WALTER), note, answers={(TOBIAS, NOTE): stored})).sides[1]
        assert [(a.day, a.text) for a in side.answers] == [
            ("2026-06-12", "Spoke with the family."),
            ("2026-06-12", "Ok to keep with Walter"),
            ("2026-04-07", "They fought last year."),
            ("2026-04-07", "Keep him from Walter if you can"),
        ]

    def test_two_notes_behind_one_request_stand_by_day_not_by_field(self) -> None:
        note = _request("n", TOBIAS, "apart", WALTER, source=NOTE, source_fields=[NOTE, INTERNAL])
        answers = {
            (TOBIAS, NOTE): "Not with Walter ROBIN THISTLEWOOD (Apr 7 2026 9:02AM)",
            (TOBIAS, INTERNAL): "Walter is fine now ROBIN THISTLEWOOD (Jun 12 2026 1:58PM)",
        }
        side = _only(_find(_request("w", TOBIAS, "with", WALTER), note, answers=answers)).sides[1]
        assert [(a.source_field, a.day) for a in side.answers] == [(INTERNAL, "2026-06-12"), (NOTE, "2026-04-07")]

    def test_a_note_whose_answer_is_gone_shows_the_requests_words_without_a_day(self) -> None:
        note = _request("n", TOBIAS, "apart", WALTER, source=NOTE, original_text="Not with Walter")
        side = _only(_find(_request("w", TOBIAS, "with", WALTER), note)).sides[1]
        assert [(a.source_field, a.day, a.text) for a in side.answers] == [(NOTE, None, "Not with Walter")]

    def test_a_request_that_stands_for_two_fields_shows_both_answers(self) -> None:
        wish = _request("w", TOBIAS, "with", WALTER, source_fields=[NOTE, FORM], original_text="Walter please")
        answers = {(TOBIAS, NOTE): "Wants Walter ROBIN THISTLEWOOD (Jun 1 2026 1:00PM)"}
        pair = _only(_find(wish, _request("f", TOBIAS, "apart", WALTER, source=FIELD), answers=answers))
        assert [(a.source_field, a.day, a.text) for a in pair.sides[0].answers] == [
            (FORM, "2026-04-21", "Walter please"),
            (NOTE, "2026-06-01", "Wants Walter"),
        ]

    def test_a_merged_request_never_shows_a_notes_words_as_the_form(self) -> None:
        # A merge gives the kept request the strongest field and leaves it its own words.
        wish = _request(
            "w", TOBIAS, "with", WALTER, source_fields=[NOTE, FORM], original_text="Mom called, wants Walter"
        )
        answers = {
            (TOBIAS, NOTE): "Mom called, wants Walter ROBIN THISTLEWOOD (Jun 1 2026 1:00PM)",
            (TOBIAS, FORM): "Walter please",
        }
        pair = _only(_find(wish, _request("f", TOBIAS, "apart", WALTER, source=FIELD), answers=answers))
        assert [(a.source_field, a.text) for a in pair.sides[0].answers] == [
            (FORM, "Walter please"),
            (NOTE, "Mom called, wants Walter"),
        ]

    def test_an_older_merged_request_holds_its_fields_as_text(self) -> None:
        note = _request("n", TOBIAS, "apart", WALTER, source=NOTE, source_fields=f'["{NOTE}", "{INTERNAL}"]')
        pair = _only(_find(_request("w", TOBIAS, "with", WALTER), note))
        assert (pair.sides[1].source_fields, pair.to_settle) == ([NOTE, INTERNAL], False)

    def test_notes_and_every_field_of_a_merged_request_are_read_for_a_pair_only(self) -> None:
        rows = [
            _request("w", TOBIAS, "with", WALTER, source_fields=[FORM, INTERNAL]),
            _request("n", WALTER, "apart", TOBIAS, source=NOTE),
            _request("alone", STELLAN, "apart", BIANCA, source=NOTE),
        ]
        assert answers_to_read(rows, CAMPERS, _report()) == {
            (TOBIAS, FORM),
            (TOBIAS, INTERNAL),
            (WALTER, NOTE),
        }

    def test_a_typed_in_request_shows_what_staff_wrote_down_not_the_apps_own_words(self) -> None:
        said = _request(
            "a",
            TOBIAS,
            "apart",
            WALTER,
            source=TYPED,
            original_text="Manually created Not Bunk With request",
            parse_notes="Dad called, they fell out",
        )
        side = _only(_find(_request("w", WALTER, "with", TOBIAS), said)).sides[1]
        assert [(a.source_field, a.day, a.text) for a in side.answers] == [
            (TYPED, "2026-04-21", "Dad called, they fell out")
        ]
        said.parse_notes = "Created through admin interface"
        side = _only(_find(_request("w", WALTER, "with", TOBIAS), said)).sides[1]
        assert [(a.source_field, a.day, a.text) for a in side.answers] == [(TYPED, "2026-04-21", "")]

    def test_a_typed_in_request_behind_the_form_has_its_own_words_and_not_the_forms_day(self) -> None:
        behind = [
            {"source_field": FORM, "parse_notes": "read by the job"},
            {"source_field": TYPED, "parse_notes": "Mom called"},
        ]
        wish = _request("w", TOBIAS, "with", WALTER, source_fields=[FORM, TYPED], metadata={"merged_sources": behind})
        pair = _only(_find(wish, _request("f", TOBIAS, "apart", WALTER, source=FIELD)))
        assert [(a.source_field, a.day, a.text) for a in pair.sides[0].answers] == [
            (FORM, "2026-04-21", "words of w"),
            (TYPED, None, "Mom called"),
        ]
        wish.metadata = None
        pair = _only(_find(wish, _request("f", TOBIAS, "apart", WALTER, source=FIELD)))
        assert (pair.sides[0].answers[1].day, pair.sides[0].answers[1].text) == (None, "")

    def test_an_older_request_holds_what_is_behind_it_as_text(self) -> None:
        behind = json.dumps({"merged_sources": [{"source_field": TYPED, "parse_notes": "Mom called"}]})
        wish = _request("w", TOBIAS, "with", WALTER, source_fields=json.dumps([FORM, TYPED]), metadata=behind)
        pair = _only(_find(wish, _request("f", TOBIAS, "apart", WALTER, source=FIELD)))
        assert [a.text for a in pair.sides[0].answers] == ["words of w", "Mom called"]

    def test_staffs_own_merge_leaves_the_typed_words_on_the_request_it_hid(self) -> None:
        wish = _request("w", TOBIAS, "with", WALTER, source_fields=[FORM, TYPED], metadata={"merged_from": ["t"]})
        field = _request("f", TOBIAS, "apart", WALTER, source=FIELD)
        assert typed_in_to_read([wish, field], CAMPERS, _report()) == {"w"}
        said = _only(_find(wish, field, typed_in={"w": "Mom called"})).sides[0].answers
        assert [(a.source_field, a.day, a.text) for a in said] == [
            (FORM, "2026-04-21", "words of w"),
            (TYPED, None, "Mom called"),
        ]

    def test_only_such_a_merge_needs_another_read(self) -> None:
        field = _request("f", TOBIAS, "apart", WALTER, source=FIELD)
        kept = {"merged_sources": [{"source_field": TYPED, "parse_notes": "Mom called"}]}
        by_sync = _request("w", TOBIAS, "with", WALTER, source_fields=[FORM, TYPED], metadata=kept)
        alone = _request("w", TOBIAS, "with", WALTER, source=TYPED)
        no_pair = _request("w", TOBIAS, "with", STELLAN, source_fields=[FORM, TYPED])
        for wish in (by_sync, alone, no_pair):
            assert typed_in_to_read([wish, field], CAMPERS, _report()) == set()


class TestOlderAgainstYounger:
    def _age(self, rid: str, way: str, source: str, **more: Any) -> SimpleNamespace:
        return _request(rid, TOBIAS, "age", None, source=source, age_preference_target=way, **more)

    def test_the_form_counts_when_it_is_all_the_family_asks(self) -> None:
        found = _find(self._age("f", "older", FORM), self._age("d", "younger", DROPDOWN))
        [clash] = found.ages
        assert (clash.camper.name, clash.code, clash.friend_first) == ("Tobias Jaramillo", "form_counts", False)
        assert [(s.request_id, s.direction, s.source_field) for s in clash.sides] == [
            ("f", "older", FORM),
            ("d", "younger", DROPDOWN),
        ]

    def test_a_form_friend_comes_first_and_neither_counts(self) -> None:
        found = _find(
            self._age("f", "older", FORM),
            self._age("n", "younger", NOTE),
            _request("w", TOBIAS, "with", WALTER),
        )
        assert [(c.code, c.friend_first) for c in found.ages] == [("none_counts", True)]

    def test_a_friend_in_a_locked_cabin_does_not_come_first(self) -> None:
        """A run drops the request about that friend, and then the form's age is what the family asks."""
        found = _find(
            self._age("f", "older", FORM),
            self._age("d", "younger", DROPDOWN),
            _request("w", TOBIAS, "with", WALTER),
            locked={WALTER},
        )
        assert [(c.code, c.friend_first) for c in found.ages] == [("form_counts", False)]

    def test_an_impossible_form_friend_does_not_come_first(self) -> None:
        found = _find(
            self._age("f", "older", FORM),
            self._age("n", "younger", NOTE),
            _request("w", TOBIAS, "with", WALTER),
            report=_report(_impossible("w", "cross_session")),
        )
        assert [(c.code, c.friend_first) for c in found.ages] == [("form_counts", False)]

    def test_what_a_family_told_us_counts_like_the_form(self) -> None:
        rows = [self._age("d", "younger", DROPDOWN), self._age("t", "older", TYPED)]
        [alone] = _find(*rows).ages
        assert (alone.code, alone.friend_first) == ("form_counts", False)
        assert [s.request_id for s in alone.sides] == ["t", "d"]
        [with_friend] = _find(*rows, _request("w", TOBIAS, "with", WALTER, source=TYPED)).ages
        assert (with_friend.code, with_friend.friend_first) == ("none_counts", True)
        [against_form] = _find(self._age("t", "older", TYPED), self._age("f", "younger", FORM)).ages
        assert (against_form.code, [s.request_id for s in against_form.sides]) == ("one_of_two", ["f", "t"])

    def test_without_the_form_neither_counts(self) -> None:
        found = _find(self._age("d", "older", DROPDOWN), self._age("n", "younger", INTERNAL))
        assert [(c.code, c.friend_first) for c in found.ages] == [("none_counts", False)]

    @pytest.mark.parametrize("where", ["locked", "all_gender"])
    def test_in_a_locked_cabin_or_an_all_gender_session_no_age_counts(self, where: str) -> None:
        """A run leaves a locked cabin as it is, and enrolment alone fills an all-gender one."""
        clash = (self._age("f", "older", FORM), self._age("d", "younger", DROPDOWN))
        friend = _request("w", TOBIAS, "with", WALTER)
        his: dict[str, Any] = {where: {TOBIAS}}
        another: dict[str, Any] = {where: {WALTER}}
        for rows in (clash, (*clash, friend)):
            [found] = _find(*rows, **his).ages
            assert (found.code, found.friend_first) == ("none_counts", False)
        assert [c.code for c in _find(*clash, **another).ages] == ["form_counts"]

    def test_the_same_way_twice_or_no_way_is_no_clash(self) -> None:
        assert _find(self._age("f", "older", FORM), self._age("d", "older", DROPDOWN)).ages == []
        assert _find(self._age("f", "older", FORM), self._age("d", "", DROPDOWN)).ages == []


def test_the_worst_comes_first_then_the_lower_grade() -> None:
    found = _find(
        _request("1", TOBIAS, "with", STELLAN),
        _request("2", STELLAN, "apart", TOBIAS),
        _request("3", PILAR, "with", BIANCA),
        _request("4", BIANCA, "apart", PILAR),
        _request("5", TOBIAS, "with", WALTER),
        _request("6", TOBIAS, "apart", WALTER, source=FIELD),
        _request("7", STELLAN, "with", WALTER),
        _request("8", STELLAN, "apart", WALTER, source=NOTE),
    )
    assert [(p.code, p.campers[0].grade) for p in found.pairs] == [
        ("hard_apart", 6),
        ("one_of_two", 5),
        ("one_of_two", 6),
        ("likely_together", 6),
    ]
