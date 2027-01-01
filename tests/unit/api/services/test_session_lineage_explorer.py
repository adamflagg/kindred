"""What the session lineage explorer is served (fictional sessions, ids 9100001-9100099).

The read rule has its own tests (tests/unit/test_session_lineage.py); these check what the page is told about it."""

from __future__ import annotations

import random
from typing import Any

import pytest

from api.schemas.session_lineages import ExplorerSession
from api.services import session_lineage_explorer
from api.services.financial_aid_program_labels import BMITZVAH_FALLBACK, FAMILY_WORDS
from api.services.session_lineage_explorer import EXPLORER_FIRST_SEASON, explorer_payload
from bunking.session_lineage import SCOPE_TYPES
from bunking.session_lineage_edits import Action, EditRefused, EditRequest, plan_edit
from tests.unit.test_session_lineage_edits import after, r
from tests.unit.test_session_lineage_edits import s as plain

CANCELLED = "2026-05-01 12:00:00.000Z"


def s(year: int, cm_id: int, name: str, type: str = "main", start: str = "06-20", **extra: Any) -> Any:
    session = plain(year, cm_id, name, type, start)
    vars(session).update({"parent_id": None, **extra})
    return session


def by_id(rows: list[Any], sessions: list[Any]) -> dict[str, ExplorerSession]:
    return {session.id: session for session in explorer_payload(rows, sessions).sessions}


def test_each_state() -> None:
    sessions = [
        s(2022, 9100001, "Session A"),
        s(2023, 9100001, "Session A"),
        s(2023, 9100002, "Session B"),
        s(2023, 9100003, "Session C"),
        s(2023, 9100004, "Session D"),
        s(2024, 9100004, "Session D"),
        s(2023, 9100005, "Session E"),
    ]
    rows = [
        r(2023, 9100003, "SUM:session-c"),
        r(2023, 9100004, "ID:9100004", "placeholder"),
        r(2023, 9100005, "ID:9100001", "duplicate"),
    ]
    found = by_id(rows, sessions)
    assert {key: (session.state, session.marker) for key, session in found.items()} == {
        "2022:9100001": ("first", None),
        "2023:9100001": ("linked", None),
        "2023:9100002": ("to_link", None),
        "2023:9100003": ("new", None),
        "2023:9100004": ("marker", "placeholder"),
        "2024:9100004": ("marker", "placeholder"),  # carried: no row of its own
        "2023:9100005": ("marker", "duplicate"),
    }


def test_a_session_that_is_not_linked_has_no_link_to_show() -> None:
    sessions = [s(2021, 9100001, "Session A"), s(2022, 9100001, "Session A"), s(2023, 9100002, "Session B")]
    found = by_id([], sessions)
    for key in ("2022:9100001", "2023:9100002"):
        assert (found[key].prev, found[key].gap, found[key].link, found[key].via) == ([], False, "none", None)


def test_a_link_past_the_first_season_is_linked_not_new() -> None:
    rows = [r(2023, 9100002, "ID:9100001")]
    found = by_id(rows, [s(2021, 9100001, "Session A"), s(2023, 9100002, "Session B")])
    assert list(found) == ["2023:9100002"]
    session = found["2023:9100002"]
    assert (session.state, session.prev, session.gap, session.link) == ("linked", [], True, "hand")


def test_link_kind_and_via() -> None:
    sessions = [
        s(2025, 9100001, "Session A"),
        s(2026, 9100001, "Session A"),
        s(2026, 9100002, "Session B"),
        # A kept id inside a named history whose last season was another session: its own 2026 copy was a duplicate.
        s(2026, 9100003, "Winter A", "teen"),
        s(2026, 9100004, "Winter B", "teen"),
        s(2027, 9100004, "Winter B", "teen"),
        s(2027, 9100002, "Session B"),
    ]
    rows = [
        r(2026, 9100002, "ID:9100001"),
        r(2026, 9100003, "TEEN:winter"),
        r(2026, 9100004, "TEEN:winter", "duplicate"),
        r(2026, 9100001, "ID:9100001"),
    ]
    found = by_id(rows, sessions)
    assert (found["2026:9100002"].link, found["2026:9100002"].via) == ("hand", None)
    # The key is another id's, and the link is still to the same id's own last season.
    assert (found["2027:9100002"].link, found["2027:9100002"].via) == ("rule", "same_id")
    assert (found["2027:9100004"].prev, found["2027:9100004"].link) == (["2026:9100003"], "rule")
    assert found["2027:9100004"].via == "id_lineage"


def test_a_session_that_continues_two_parts_names_both() -> None:
    sessions = [s(2026, 9100001, "Session A"), s(2026, 9100002, "Session B"), s(2027, 9100003, "Session C")]
    rows = [
        r(2026, 9100001, "SUM:a", "part"),
        r(2026, 9100002, "SUM:a", "part"),
        r(2027, 9100003, "SUM:a", note="Two became one"),
    ]
    found = by_id(rows, sessions)
    assert found["2027:9100003"].prev == ["2026:9100001", "2026:9100002"]
    assert (found["2026:9100001"].role, found["2027:9100003"].role) == ("part", "member")
    assert (found["2027:9100003"].key, found["2027:9100003"].note) == ("SUM:a", "Two became one")


def test_a_skipped_season_sets_gap_and_points_at_the_newest_earlier_one() -> None:
    sessions = [s(2023, 9100001, "Session A"), s(2024, 9100001, "Session A"), s(2026, 9100002, "Session B")]
    session = by_id([r(2026, 9100002, "ID:9100001")], sessions)["2026:9100002"]
    assert (session.state, session.prev, session.gap) == ("linked", ["2024:9100001"], True)


def test_a_placeholder_carried_from_last_season_is_not_a_link() -> None:
    """2024 is marked, 2025 carries it, and the marker was cleared in 2026."""
    sessions = [s(y, 9100001, "Session A") for y in (2024, 2025, 2026)]
    rows = [r(2024, 9100001, "ID:9100001", "placeholder"), r(2026, 9100001, "ID:9100001")]
    found = by_id(rows, sessions)
    assert (found["2025:9100001"].state, found["2025:9100001"].marker) == ("marker", "placeholder")
    session = found["2026:9100001"]
    assert (session.state, session.prev, session.gap, session.link, session.kept) == ("new", [], False, "none", False)
    assert session.not_same is None
    assert plan_edit(rows, sessions, EditRequest("undo_new", 2026, 9100001)).ops


@pytest.mark.parametrize("written_down", [False, True])
def test_a_link_past_a_carried_placeholder_reaches_the_real_session(written_down: bool) -> None:
    sessions = [s(y, 9100001, "Session A") for y in (2023, 2024, 2025, 2026)]
    rows = [r(2024, 9100001, "ID:9100001", "placeholder"), r(2026, 9100001, "ID:9100001")]
    rows += [r(2025, 9100001, "ID:9100001", "placeholder")] if written_down else []
    session = by_id(rows, sessions)["2026:9100001"]
    assert (session.state, session.prev, session.gap, session.kept) == ("linked", ["2023:9100001"], True, False)


def test_the_hint_is_the_same_id_after_a_gap_and_only_when_to_link() -> None:
    sessions = [
        s(2023, 9100001, "Session A"),
        s(2024, 9100001, "Session A"),
        s(2026, 9100001, "Session A"),
        s(2027, 9100001, "Session A"),
    ]
    found = by_id([], sessions)
    assert (found["2026:9100001"].state, found["2026:9100001"].hint) == ("to_link", "2024:9100001")
    assert (found["2027:9100001"].state, found["2027:9100001"].hint) == ("linked", None)
    # The earlier run may have a named history of its own.
    assert by_id([r(2023, 9100001, "SUM:a")], sessions)["2026:9100001"].hint == "2024:9100001"
    # A person has looked: no hint.
    assert by_id([r(2026, 9100001, "SUM:new-a")], sessions)["2026:9100001"].hint is None


def test_the_hint_is_never_a_session_that_cannot_be_linked_to() -> None:
    back = s(2026, 9100001, "Session A")
    earlier = s(2024, 9100001, "Session A")
    assert by_id([r(2024, 9100001, "ID:9100001", "placeholder")], [earlier, back])["2026:9100001"].hint is None
    another_type = s(2024, 9100001, "Weekend 1", "family")
    assert by_id([], [another_type, back])["2026:9100001"].hint is None
    not_shown = s(2021, 9100001, "Session A")
    assert by_id([], [not_shown, back])["2026:9100001"].hint is None


def test_the_hint_is_never_a_session_something_in_between_already_continues() -> None:
    """The planner refuses that link, so the page must not offer it."""
    sessions = [s(2024, 9100001, "Session A"), s(2025, 9100002, "Session B"), s(2026, 9100001, "Session A")]
    link = EditRequest("link", 2026, 9100001, target=(2024, 9100001))
    continued = [r(2025, 9100002, "ID:9100001")]
    with pytest.raises(EditRefused):
        plan_edit(continued, sessions, link)
    # An id key gives 2026 a history of its own only while nothing holds the season between.
    named = [r(2024, 9100001, "SUM:a"), r(2025, 9100002, "SUM:a")]
    with pytest.raises(EditRefused):
        plan_edit(named, sessions, link)
    assert by_id(named, sessions)["2026:9100001"].hint is None
    # A placeholder in between holds nothing.
    marked = [named[0], r(2025, 9100002, "SUM:a", "placeholder")]
    assert plan_edit(marked, sessions, link).ops
    assert by_id(marked, sessions)["2026:9100001"].hint == "2024:9100001"


def test_not_same_names_last_seasons_session_with_the_same_id() -> None:
    sessions = [s(2026, 9100001, "Session A"), s(2027, 9100001, "Session B"), s(2027, 9100002, "Session C")]
    rows = [r(2027, 9100001, "SUM:session-b"), r(2027, 9100002, "SUM:session-c")]
    found = by_id(rows, sessions)
    assert (found["2027:9100001"].state, found["2027:9100001"].not_same) == ("new", "Session A")
    assert (found["2027:9100002"].state, found["2027:9100002"].not_same) == ("new", None)
    # Without the row the rule would not link these, so "not the same session" says nothing.
    other_type = [s(2026, 9100001, "Weekend 1", "family"), sessions[1]]
    assert by_id(rows[:1], other_type)["2027:9100001"].not_same is None
    was_marker = [r(2026, 9100001, "ID:9100001", "placeholder"), rows[0]]
    assert by_id(was_marker, sessions)["2027:9100001"].not_same is None


def test_kept_is_a_row_that_confirms_the_same_id() -> None:
    sessions = [
        s(2025, 9100003, "Session C"),
        s(2026, 9100001, "Session A"),
        s(2027, 9100001, "Session A2"),
        s(2027, 9100002, "Session B"),
        s(2027, 9100003, "Session C"),
    ]
    rows = [
        r(2027, 9100001, "ID:9100001", reviewed_name="Session A2"),
        r(2027, 9100003, "ID:9100003"),  # the same id, past a season: a person's link, not a kept one
    ]
    found = by_id(rows, sessions)
    assert (found["2027:9100001"].link, found["2027:9100001"].kept) == ("hand", True)
    assert (found["2027:9100003"].link, found["2027:9100003"].kept) == ("hand", False)
    assert found["2027:9100002"].kept is False
    by_hand = by_id([r(2027, 9100002, "ID:9100001")], sessions)
    assert (by_hand["2027:9100002"].kept, by_hand["2027:9100001"].kept) == (False, False)


def test_a_kept_link_breaks_with_new_and_never_with_unlink() -> None:
    """The page's buttons read `kept` for this (cardFacts.ts actionsFor)."""
    sessions = [s(2026, 9100001, "Session A"), s(2027, 9100001, "Session A2")]
    rows = after([], plan_edit([], sessions, EditRequest("keep", 2027, 9100001)))
    assert by_id(rows, sessions)["2027:9100001"].kept is True
    with pytest.raises(EditRefused, match='Use "Not the same session"'):
        plan_edit(rows, sessions, EditRequest("unlink", 2027, 9100001))
    apart = after(rows, plan_edit(rows, sessions, EditRequest("new", 2027, 9100001)))
    assert by_id(apart, sessions)["2027:9100001"].state == "new"


def refuses_unlink(rows: list[Any], sessions: list[Any], session: ExplorerSession) -> bool:
    try:
        plan_edit(rows, sessions, EditRequest("unlink", session.year, session.cm_id))
    except EditRefused:
        return True
    return False


def test_a_link_by_rule_to_another_id_that_was_kept_cannot_be_unlinked() -> None:
    """Last season's session with the same id is a duplicate, so the rule links to the one it copies. Keep the link
    writes a row, and without that row the rule makes the same link again."""
    sessions = [s(2026, 9100003, "Winter A"), s(2026, 9100004, "Winter B"), s(2027, 9100004, "Winter C")]
    rows = [r(2026, 9100003, "SUM:winter"), r(2026, 9100004, "SUM:winter", "duplicate")]
    by_rule = by_id(rows, sessions)["2027:9100004"]
    assert (by_rule.link, by_rule.via, by_rule.can_unlink) == ("rule", "id_lineage", False)
    rows = after(rows, plan_edit(rows, sessions, EditRequest("keep", 2027, 9100004)))
    found = by_id(rows, sessions)["2027:9100004"]
    assert (found.prev, found.link, found.kept) == (["2026:9100003"], "hand", False)
    assert refuses_unlink(rows, sessions, found)
    assert found.can_unlink is False
    apart = after(rows, plan_edit(rows, sessions, EditRequest("new", 2027, 9100004)))
    assert by_id(apart, sessions)["2027:9100004"].state == "new"


def test_a_link_to_another_id_can_be_unlinked_and_a_kept_or_missing_link_cannot() -> None:
    sessions = [
        s(2026, 9100001, "Session A"),
        s(2026, 9100002, "Session B"),
        s(2027, 9100001, "Session A"),
        s(2027, 9100003, "Session C"),
        s(2027, 9100004, "Session D"),
        s(2027, 9100005, "Session E"),
    ]
    rows: list[Any] = []
    for edit in (
        EditRequest("link", 2027, 9100003, (2026, 9100002)),
        EditRequest("keep", 2027, 9100001),
        EditRequest("new", 2027, 9100004),
    ):
        rows = after(rows, plan_edit(rows, sessions, edit))
    found = by_id(rows, sessions)
    assert {key for key, session in found.items() if session.can_unlink} == {"2027:9100003"}
    assert not refuses_unlink(rows, sessions, found["2027:9100003"])


def test_a_link_whose_place_in_its_old_history_is_taken_cannot_be_unlinked() -> None:
    """The planner refuses this unlink for another reason: what follows the session would land on a taken place."""
    sessions = [
        s(2025, 9100001, "Session A"),
        s(2026, 9100002, "Session B"),
        s(2027, 9100002, "Session B"),
        s(2027, 9100003, "Session C"),
    ]
    rows = [
        r(2026, 9100002, "SUM:a"),
        r(2025, 9100001, "SUM:a"),
        r(2027, 9100003, "SUM:a"),
        r(2027, 9100002, "ID:9100002"),
    ]
    found = by_id(rows, sessions)["2026:9100002"]
    assert (found.link, found.kept) == ("hand", False)
    with pytest.raises(EditRefused, match="Change one of them first"):
        plan_edit(rows, sessions, EditRequest("unlink", 2026, 9100002))
    assert found.can_unlink is False


def test_can_unlink_is_what_the_planner_answers_in_any_table_edits_can_make() -> None:
    """The page tries each link with only the ids joined to it; the planner reads the whole table."""
    rng = random.Random(7)
    actions: list[Action] = ["link", "link", "link", "keep", "new", "mark_duplicate", "set_season"]
    seen = {True: 0, False: 0}
    for _ in range(200):
        sessions = [
            s(year, cm_id, f"Session {cm_id % 10}{rng.choice(['', ' Plus'])}", start=start)
            for year in range(2022, 2027)
            for cm_id, start in ((9100001, "06-20"), (9100002, "06-20"), (9100003, "01-10"), (9100004, "06-20"))
            if rng.random() < 0.8
        ]
        rows: list[Any] = []
        for _ in range(6):
            action = rng.choice(actions)
            subject, target = rng.choice(sessions), rng.choice(sessions)
            edit = EditRequest(
                action,
                subject.year,
                subject.cm_id,
                target=(target.year, target.cm_id) if action == "link" else None,
                lineage_season=subject.year - 1 if action == "set_season" else None,
            )
            try:
                rows = after(rows, plan_edit(rows, sessions, edit))
            except EditRefused:
                continue
        for session in by_id(rows, sessions).values():
            if session.link == "hand" and not session.kept:
                assert session.can_unlink is not refuses_unlink(rows, sessions, session), session.id
                seen[session.can_unlink] += 1
    assert min(seen.values()) > 10


def test_check_covers_a_rename_with_no_row_a_drifted_row_and_an_inherited_offset() -> None:
    sessions = [
        s(2026, 9100001, "Session A"),
        s(2027, 9100001, "Session A2"),
        s(2026, 9100002, "Session B"),
        s(2027, 9100002, "Session B2"),
        s(2025, 9100004, "Winter", "teen", "12-12"),
        s(2026, 9100003, "Winter", "teen", "01-14"),
        s(2027, 9100003, "Winter", "teen", "01-14"),
        s(2026, 9100005, "Winter D", "teen", "12-12"),
        s(2026, 9100006, "Session F"),
        s(2027, 9100006, "Session F2"),
        s(2026, 9100007, "Session G"),
        s(2027, 9100007, "Session G2"),
    ]
    rows = [
        r(2027, 9100002, "ID:9100002", reviewed_name="Session B"),
        r(2024, 9100004, "TEEN:none"),
        r(2026, 9100003, "TEEN:winter", lineage_season=2025),
        r(2026, 9100005, "TEEN:winter"),
        r(2027, 9100006, "ID:9100006", reviewed_name="Session F2"),
        r(2027, 9100007, "ID:9100007"),  # a blank reviewed name says nothing about a rename
    ]
    found = by_id(rows, sessions)
    checks = {key: session.check for key, session in found.items() if session.year == 2027}
    assert checks == {
        "2027:9100001": "renamed",
        "2027:9100002": "renamed",
        "2027:9100003": "inherited_offset",
        "2027:9100006": None,
        "2027:9100007": None,
    }
    assert all(found[key].state == "linked" for key in checks)


def test_a_type_change_is_to_link_and_never_to_check() -> None:
    sessions = [s(2026, 9100001, "Session A"), s(2027, 9100001, "Quest North", "quest")]
    session = by_id([], sessions)["2027:9100001"]
    assert (session.state, session.check, session.hint) == ("to_link", None, None)


def test_an_old_rename_is_not_to_check() -> None:
    names = {2024: "Session A", 2025: "Session A2", 2026: "Session A3", 2027: "Session A4"}
    found = by_id([], [s(year, 9100001, name) for year, name in names.items()])
    assert {session.season: session.check for session in found.values()} == {
        2024: None,
        2025: None,
        2026: "renamed",
        2027: "renamed",
    }


def test_a_retreat_filed_late_sits_in_the_season_it_counts_toward() -> None:
    rows = [r(2028, 9100006, "TEEN:retreat", lineage_season=2027)]
    payload = explorer_payload(rows, [s(2028, 9100006, "Retreat", "teen", "01-14")])
    session = payload.sessions[0]
    assert (session.id, session.year, session.season) == ("2028:9100006", 2028, 2027)
    assert payload.newest_season == 2027


def test_seasons_run_from_the_first_shown_to_the_newest_with_none_left_out() -> None:
    payload = explorer_payload([], [s(2020, 9100001, "Session A"), s(2025, 9100002, "Session B")])
    assert (payload.first_season, payload.newest_season) == (EXPLORER_FIRST_SEASON, 2025)
    assert payload.seasons == [2022, 2023, 2024, 2025]
    empty = explorer_payload([], [])
    assert (empty.seasons, empty.newest_season, empty.sessions, empty.tabs) == ([2022], 2022, [], [])


def test_riders_come_from_parent_id_and_are_not_sessions() -> None:
    sessions = [
        s(2027, 9100001, "Session A"),
        s(2027, 9100011, "Session A cabin 2", "ag", parent_id=9100001),
        s(2027, 9100010, "Session A cabin 1", "ag", parent_id=9100001),
        s(2027, 9100012, "Gone cabin", "ag", parent_id=9100001, retired_at="2026-12-01"),
        s(2026, 9100013, "Last year's cabin", "ag", parent_id=9100001),
        s(2027, 9100002, "Weekend 1", "family"),
        s(2027, 9100014, "Weekend 1 adults", "family_adult", parent_id=9100002),
    ]
    payload = explorer_payload([], sessions)
    riders = {session.id: [(q.name, q.session_type) for q in session.riders] for session in payload.sessions}
    assert riders == {
        "2027:9100001": [("Session A cabin 1", "ag"), ("Session A cabin 2", "ag")],
        "2027:9100002": [("Weekend 1 adults", "family_adult")],
    }
    assert payload.untracked[2027] == {}


def names_and_groups(rows: list[Any], sessions: list[Any]) -> list[tuple[str, str | None]]:
    found = explorer_payload(rows, sessions).sessions
    assert [session.order for session in found] == list(range(len(found)))
    return [(session.name, session.group) for session in found]


def test_groups_and_order() -> None:
    # By parent: the parent first, then its children by date, before a session that starts between them.
    sessions = [
        s(2027, 9100003, "Session B", start="06-22"),
        s(2027, 9100002, "Short A", "embedded", "06-25", parent_id=9100001),
        s(2027, 9100004, "Early A", "embedded", "06-20", parent_id=9100001),
        s(2027, 9100001, "Session A", start="06-20"),
    ]
    assert names_and_groups([], sessions) == [
        ("Session A", "Session A"),
        ("Early A", "Session A"),
        ("Short A", "Session A"),
        ("Session B", None),
    ]
    # By parts: the common start of their names.
    parts = [s(2027, 9100005, "Quest North (east)", "quest"), s(2027, 9100006, "Quest North (west)", "quest")]
    rows = [r(2027, 9100005, "QST:north", "part"), r(2027, 9100006, "QST:north", "part")]
    assert names_and_groups(rows, parts) == [
        ("Quest North (east)", "Quest North"),
        ("Quest North (west)", "Quest North"),
    ]
    # Under 8 characters in common: the lowest id's name.
    short = [s(2027, 9100005, "Trail East", "quest"), s(2027, 9100006, "Trail West", "quest")]
    assert {group for _, group in names_and_groups(rows, short)} == {"Trail East"}


def test_a_marker_is_never_one_of_the_parts() -> None:
    sessions = [
        s(2026, 9100005, "Quest North 1", "quest"),
        s(2027, 9100005, "Quest North 1", "quest"),
        s(2027, 9100006, "Quest North 2", "quest"),
    ]
    rows = [r(2026, 9100005, "QST:north", "placeholder"), r(2027, 9100006, "QST:north")]
    assert {session.group for session in by_id(rows, sessions).values()} == {None}


def test_two_groups_in_one_season_never_share_a_name() -> None:
    names = {9100001: "Quest North 1", 9100002: "Quest North 2", 9100003: "Quest North 3", 9100004: "Quest North 4"}
    sessions = [s(2027, cm_id, name, "quest") for cm_id, name in names.items()]
    rows = [r(2027, cm_id, "QST:a" if cm_id < 9100003 else "QST:b", "part") for cm_id in names]
    assert names_and_groups(rows, sessions) == [
        ("Quest North 1", "Quest North"),
        ("Quest North 2", "Quest North"),
        ("Quest North 3", "Quest North 3"),
        ("Quest North 4", "Quest North 3"),
    ]


def test_parts_share_a_frame_when_one_has_a_session_filed_under_it() -> None:
    sessions = [
        s(2027, 9100001, "Session A"),
        s(2027, 9100002, "Session B"),
        s(2027, 9100003, "Short A", "embedded", parent_id=9100001),
        s(2027, 9100004, "Session C"),
    ]
    rows = [r(2027, 9100001, "SUM:x", "part"), r(2027, 9100002, "SUM:x", "part")]
    expected = {"Session A": "Session A", "Short A": "Session A", "Session B": "Session A", "Session C": None}
    assert dict(names_and_groups(rows, sessions)) == expected
    # Both have one filed under them: still one frame.
    both = [*sessions, s(2027, 9100005, "Short B", "embedded", parent_id=9100002)]
    assert dict(names_and_groups(rows, both)) == {**expected, "Short B": "Session A"}


@pytest.mark.parametrize(
    ("first", "second", "name"),
    [
        ("Winter Retreat January", "Winter Retreat June", "Winter Retreat"),
        ("Quest North 2a", "Quest North 2b", "Quest North 2"),
        ("Quest North", "Quest North West", "Quest North"),
        ("Trail Eastern", "Trail Easel", "Trail Eastern"),  # one whole word in common is too short to be a name
    ],
)
def test_a_frame_name_never_stops_inside_a_word(first: str, second: str, name: str) -> None:
    sessions = [s(2027, 9100005, first, "quest"), s(2027, 9100006, second, "quest")]
    rows = [r(2027, 9100005, "QST:north", "part"), r(2027, 9100006, "QST:north", "part")]
    assert {group for _, group in names_and_groups(rows, sessions)} == {name}


def test_two_parents_with_one_name_keep_their_own_frames() -> None:
    sessions = [
        s(2027, 9100001, "Session A"),
        s(2027, 9100002, "Session A"),
        s(2027, 9100003, "Short A", "embedded", parent_id=9100001),
        s(2027, 9100004, "Short A", "embedded", parent_id=9100002),
    ]
    rows = [r(2027, 9100002, "ID:9100002", "duplicate")]
    found = by_id(rows, sessions)
    assert {key: session.group for key, session in found.items()} == {
        "2027:9100001": "Session A",
        "2027:9100003": "Session A",
        "2027:9100002": "Session A (2)",
        "2027:9100004": "Session A (2)",
    }


def test_a_parent_loop_or_a_parent_on_another_tab_makes_no_group_and_loses_no_session() -> None:
    sessions = [
        s(2027, 9100001, "Session A", parent_id=9100001),
        s(2027, 9100002, "Quest North", "quest", parent_id=9100001),
        s(2027, 9100003, "Session C", parent_id=9100004),
        s(2027, 9100004, "Session D", parent_id=9100003),
    ]
    found = by_id([], sessions)
    assert set(found) == {"2027:9100001", "2027:9100002", "2027:9100003", "2027:9100004"}
    assert (found["2027:9100001"].group, found["2027:9100002"].group) == (None, None)


def test_untracked_counts_other_types_and_skips_retired_sessions() -> None:
    sessions = [
        s(2026, 9100001, "Session A"),
        s(2027, 9100001, "Session A"),
        s(2027, 9100020, "Class 1", "hebrew"),
        s(2027, 9100021, "Class 2", "hebrew"),
        s(2027, 9100022, "School 1", "school"),
        s(2027, 9100023, "Gone", "other", retired_at="2026-12-01"),
        s(2020, 9100024, "Before the first season", "other"),
    ]
    payload = explorer_payload([], sessions)
    assert payload.untracked == {2022: {}, 2023: {}, 2024: {}, 2025: {}, 2026: {}, 2027: {"hebrew": 2, "school": 1}}
    assert {session.cm_id for session in payload.sessions} == {9100001}


def test_a_rider_with_no_parent_on_the_page_is_counted_as_untracked() -> None:
    sessions = [
        s(2027, 9100001, "Session A"),
        s(2027, 9100002, "Session B", retired_at="2026-12-01"),
        s(2027, 9100010, "Rides along", "ag", parent_id=9100001),
        s(2027, 9100011, "Its parent is gone", "ag", parent_id=9100002),
        s(2027, 9100012, "Filed under nothing", "family_adult"),
    ]
    payload = explorer_payload([], sessions)
    assert [rider.name for rider in payload.sessions[0].riders] == ["Rides along"]
    assert payload.untracked[2027] == {"ag": 1, "family_adult": 1}


def test_retired_sessions_are_not_served() -> None:
    sessions = [s(2026, 9100001, "Session A"), s(2027, 9100001, "Session A", retired_at="2026-12-01")]
    assert list(by_id([r(2027, 9100001, "ID:9100001")], sessions)) == ["2026:9100001"]


def test_a_cancelled_session_is_hidden_and_the_link_runs_on_over_it() -> None:
    sessions = [
        s(2024, 9100001, "Session A"),
        s(2025, 9100001, "Session A", cancelled_at=CANCELLED),
        s(2025, 9100011, "Session A cabin", "ag", parent_id=9100001, cancelled_at=CANCELLED),
        s(2026, 9100001, "Session A"),
        s(2025, 9100002, "Session B", cancelled_at=CANCELLED),
        s(2026, 9100002, "Session B"),
        s(2025, 9100012, "School weekend", "school", cancelled_at=CANCELLED),
    ]
    payload = explorer_payload([], sessions)
    found = {session.id: session for session in payload.sessions}
    assert list(found) == ["2024:9100001", "2026:9100001", "2026:9100002"]
    a, b = found["2026:9100001"], found["2026:9100002"]
    assert (a.state, a.prev, a.gap) == ("linked", ["2024:9100001"], True)
    # Nothing came before the cancelled one: still linked, so nobody is asked to link it.
    assert (b.state, b.prev, b.gap) == ("linked", [], False)
    assert payload.untracked == {2022: {}, 2023: {}, 2024: {}, 2025: {}, 2026: {}}
    # Not marked, each is shown and linked as ever.
    for session in sessions:
        session.cancelled_at = ""
    back = by_id([], sessions)
    assert back["2026:9100001"].prev == ["2025:9100001"]
    assert back["2026:9100002"].prev == ["2025:9100002"]


def test_a_hidden_session_is_neither_a_rename_to_check_nor_named_on_a_card() -> None:
    sessions = [
        s(2024, 9100001, "Session A"),
        s(2025, 9100001, "Session A online", cancelled_at=CANCELLED),
        s(2026, 9100001, "Session A"),
        s(2024, 9100002, "Session B"),
        s(2025, 9100002, "Session B online", cancelled_at=CANCELLED),
        s(2026, 9100002, "Session B online"),
        s(2025, 9100003, "Session C online", cancelled_at=CANCELLED),
        s(2026, 9100003, "Session C"),
        s(2025, 9100004, "Session D online", cancelled_at=CANCELLED),
        s(2026, 9100004, "Session D"),
    ]
    rows = [r(2026, 9100004, "SUM:session-d")]
    found = by_id(rows, sessions)
    # Compared with the session the card shows it linked to, and with none when there is none.
    assert {key: session.check for key, session in found.items() if session.season == 2026} == {
        "2026:9100001": None,
        "2026:9100002": "renamed",
        "2026:9100003": None,
        "2026:9100004": None,
    }
    assert (found["2026:9100004"].state, found["2026:9100004"].not_same) == ("new", None)
    for session in sessions:
        session.cancelled_at = ""
    back = by_id(rows, sessions)
    assert [back[f"2026:910000{n}"].check for n in (1, 2, 3)] == ["renamed", None, "renamed"]
    assert back["2026:9100004"].not_same == "Session D online"


@pytest.mark.parametrize(("key", "prev"), [("SUM:session-y", []), ("ID:9100009", ["2024:9100009"])])
def test_a_rename_is_not_looked_for_past_a_cancelled_session_that_did_not_follow_its_id(
    key: str, prev: list[str]
) -> None:
    """Staff said the cancelled one was new, or continued another session: the id's older name is not this history's."""
    sessions = [
        s(2024, 9100001, "Session X"),
        s(2024, 9100009, "Session Y"),
        s(2025, 9100001, "Session Y", cancelled_at=CANCELLED),
        s(2026, 9100001, "Session Y"),
    ]
    found = by_id([r(2025, 9100001, key)], sessions)["2026:9100001"]
    assert (found.state, found.prev, found.check) == ("linked", prev, None)


def test_a_tab_with_no_session_in_any_season_is_left_out() -> None:
    sessions = [s(2024, 9100001, "Weekend 1", "adult"), s(2027, 9100002, "Session A", "embedded")]
    assert [tab.key for tab in explorer_payload([], sessions).tabs] == ["summer", "adult"]


def test_tab_labels_are_the_shared_program_words() -> None:
    sessions = [s(2027, 9100001 + i, f"Session {i}", type_) for i, type_ in enumerate(sorted(SCOPE_TYPES))]
    payload = explorer_payload([], sessions)
    assert [(tab.key, tab.label) for tab in payload.tabs] == [
        ("summer", FAMILY_WORDS["summer"]),
        ("quest", FAMILY_WORDS["quest"]),
        ("teen", FAMILY_WORDS["teen"]),
        ("family", FAMILY_WORDS["family_camp"]),
        ("adult", FAMILY_WORDS["adult_weekend"]),
        ("bmitzvah", BMITZVAH_FALLBACK),
    ]
    assert {session.session_type: session.tab for session in payload.sessions} == {
        "main": "summer",
        "embedded": "summer",
        "quest": "quest",
        "tli": "teen",
        "scit": "teen",
        "teen": "teen",
        "family": "family",
        "adult": "adult",
        "bmitzvah": "bmitzvah",
    }
    assert vars(session_lineage_explorer)["FAMILY_WORDS"] is FAMILY_WORDS  # imported, never retyped


def test_dates_may_be_blank() -> None:
    dated = s(2027, 9100001, "Session Z", start_date="2027-06-20 00:00:00.000Z", end_date="2027-07-03 00:00:00.000Z")
    undated = s(2027, 9100002, "Session A", start_date="", end_date="")
    first, last = explorer_payload([], [undated, dated]).sessions
    assert (first.name, first.start_date, first.end_date, first.nights) == ("Session Z", "2027-06-20", "2027-07-03", 13)
    assert (last.name, last.start_date, last.end_date, last.nights) == ("Session A", None, None, None)
