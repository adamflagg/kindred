"""One staff edit of a session's lineage, planned as row changes (fictional sessions, ids 9100001-9100099).

Every plan is checked by applying its ops to the stored rows and asking the one resolver, never by restating the read
rule here.
"""

from __future__ import annotations

from collections.abc import Sequence
from types import SimpleNamespace
from typing import Any

import pytest

from bunking.session_lineage import SessionLineages
from bunking.session_lineage_edits import (
    EditPlan,
    EditRefused,
    EditRequest,
    Move,
    PriceMove,
    StoredRow,
    _difference,
    _Table,
    holder_ids,
    plan_edit,
    stored_rows_from_records,
    table_revision,
)
from scripts.check_session_lineages import check


def s(
    year: int, cm_id: int, name: str, type: str = "main", start: str = "06-20", nights: int = 13, **extra: Any
) -> Any:
    end = f"{start[:3]}{int(start[3:]) + min(nights, 8):02d}"
    return SimpleNamespace(
        year=year,
        cm_id=cm_id,
        name=name,
        session_type=type,
        start_date=f"{year}-{start}",
        end_date=f"{year}-{end}",
        **{"retired_at": "", **extra},
    )


def r(year: int, cm_id: int, key: str, role: str = "member", **extra: Any) -> StoredRow:
    return StoredRow(
        year=year,
        session_cm_id=cm_id,
        lineage_key=key,
        role=role,
        **{"updated": f"{year}-01-01 00:00:00.000Z", **extra},
    )


def after(rows: Sequence[StoredRow], plan: EditPlan) -> list[StoredRow]:
    table = {(row.year, row.session_cm_id): row for row in rows}
    for op in plan.ops:
        ref = (op.year, op.session_cm_id)
        stored = table.get(ref)
        assert op.expect == (stored.updated if stored else None)
        if op.op == "delete":
            del table[ref]
        else:
            table[ref] = StoredRow(
                op.year, op.session_cm_id, op.lineage_key, op.role, op.lineage_season, op.note, op.reviewed_name, "new"
            )
    return list(table.values())


def keys(plan: EditPlan) -> list[tuple[str, int, int, str, str]]:
    return [(op.op, op.year, op.session_cm_id, op.lineage_key, op.role) for op in plan.ops]


def moved(plan: EditPlan) -> set[tuple[int, int]]:
    return {m.ref for m in plan.also_moves}


def refusal(rows: Sequence[StoredRow], sessions: Sequence[Any], edit: EditRequest) -> str:
    with pytest.raises(EditRefused) as caught:
        plan_edit(rows, sessions, edit)
    return caught.value.rule


A26, B27 = s(2026, 9100001, "Session A"), s(2027, 9100002, "Session B")
C27 = s(2027, 9100005, "Session C")

NOT_LIVE = "This session is not in CampMinder any more, or its type has no history."
BAD_TARGET = "That session can't be linked to: it is a placeholder, a duplicate, or gone from CampMinder."
NOT_EARLIER = "A session can only continue one from an earlier season."
BY_RULE = 'This link comes from the CampMinder id, not from a person. Use "Not the same session".'
NOT_NEW = "This session is not marked as new."
NO_LINK = "This session has no link to keep."

# -- links ------------------------------------------------------------------------------------------------------------


def test_a_link_gives_the_session_its_targets_key() -> None:
    plan = plan_edit([], [A26, B27], EditRequest("link", 2027, 9100002, target=(2026, 9100001)))
    assert keys(plan) == [("upsert", 2027, 9100002, "ID:9100001", "member")]
    assert (plan.ops[0].reviewed_name, plan.ops[0].expect) == ("Session B", None)
    assert SessionLineages(after([], plan), [A26, B27]).prior(2027, 9100002) == [A26]
    assert (plan.also_moves, plan.price_moves, plan.also_reviewed, plan.pairs) == ((), (), (), ((2026, 2027),))


def test_a_link_runs_on_over_a_cancelled_session_that_the_page_does_not_show() -> None:
    """Refusing it would point at a session staff can't pick (api/services/session_lineage_explorer.py hides it)."""
    a25, a26 = s(2025, 9100001, "Session A"), s(2026, 9100001, "Session A2")
    edit = EditRequest("link", 2027, 9100002, target=(2025, 9100001))
    assert refusal([], [a25, a26, B27], edit).startswith("Session A2 (2026)")
    a26.cancelled_at = "2026-05-01 12:00:00.000Z"
    plan = plan_edit([], [a25, a26, B27], edit)
    # The same row as a link to the cancelled one itself would write: with the mark off it follows that one.
    assert keys(plan) == [("upsert", 2027, 9100002, "ID:9100001", "member")]
    assert SessionLineages(after([], plan), [a25, a26, B27]).prior(2027, 9100002) == [a26]


def test_changing_a_link_keeps_the_note_and_the_lineage_season_and_expects_the_stored_version() -> None:
    rows = [r(2027, 9100002, "SUM:old", note="kept", updated="U1")]
    op = plan_edit(rows, [A26, B27], EditRequest("link", 2027, 9100002, target=(2026, 9100001))).ops[0]
    assert (op.lineage_key, op.note, op.expect, op.lineage_season) == ("ID:9100001", "kept", "U1", None)

    retreat = s(2028, 9100006, "Retreat", "teen", "01-14", 2)
    earlier = s(2026, 9100003, "Retreat A", "teen", "01-14", 2)
    rows = [r(2028, 9100006, "TEEN:old", lineage_season=2027)]
    plan = plan_edit(rows, [earlier, retreat], EditRequest("link", 2028, 9100006, target=(2026, 9100003)))
    assert plan.ops[0].lineage_season == 2027
    assert plan.pairs == ((2026, 2027),)


def test_a_link_to_another_type_by_id_mints_a_name_on_the_start_of_the_targets_run() -> None:
    sessions = [
        s(2025, 9100003, "Quest North", "quest"),
        s(2026, 9100003, "Quest North", "quest"),
        s(2027, 9100004, "Teen North", "teen"),
    ]
    plan = plan_edit([], sessions, EditRequest("link", 2027, 9100004, target=(2026, 9100003)))
    assert keys(plan) == [
        ("upsert", 2025, 9100003, "QST:quest-north", "member"),
        ("upsert", 2027, 9100004, "QST:quest-north", "member"),
    ]
    assert plan.also_reviewed == ((2025, 9100003),)
    assert plan.also_moves == ()


def test_a_minted_name_moves_every_row_of_the_lineage_and_keeps_its_links() -> None:
    sessions = [
        s(2024, 9100003, "Quest North", "quest"),  # an earlier run of the id, before a gap
        s(2026, 9100003, "Quest North", "quest"),
        s(2027, 9100007, "Quest Far North", "quest"),
        s(2028, 9100004, "Teen North", "teen"),
    ]
    rows = [r(2027, 9100007, "ID:9100003", note="kept", reviewed_name="Quest Far")]
    plan = plan_edit(rows, sessions, EditRequest("link", 2028, 9100004, target=(2027, 9100007)))
    assert keys(plan) == [
        ("upsert", 2024, 9100003, "QST:quest-north", "member"),
        ("upsert", 2026, 9100003, "QST:quest-north", "member"),
        ("upsert", 2027, 9100007, "QST:quest-north", "member"),
        ("upsert", 2028, 9100004, "QST:quest-north", "member"),
    ]
    assert (plan.ops[2].note, plan.ops[2].reviewed_name) == ("kept", "Quest Far")
    assert plan.also_moves == ()
    done = SessionLineages(after(rows, plan), sessions)
    assert done.same_session_in(2027, 9100007, 2024) == [sessions[0]]


@pytest.mark.parametrize("marked", [False, True])
def test_a_link_by_id_mints_a_name_when_another_program_took_the_id_that_season(marked: bool) -> None:
    """The id is a quest in 2026 and a weekend in 2027. Sharing `ID:` would make the renamed quest and the weekend two
    parts of one program."""
    sessions = [
        s(2026, 9100003, "Quest North", "quest"),
        s(2027, 9100003, "Weekend 1", "family"),
        s(2027, 9100004, "Quest South", "quest"),
    ]
    rows = [r(2027, 9100004, "ID:9100004", "placeholder")] if marked else []
    plan = plan_edit(rows, sessions, EditRequest("link", 2027, 9100004, target=(2026, 9100003)))
    assert keys(plan) == [
        ("upsert", 2026, 9100003, "QST:quest-north", "member"),
        ("upsert", 2027, 9100004, "QST:quest-north", "member"),
    ]
    done = SessionLineages(after(rows, plan), sessions)
    assert done.prior(2027, 9100004) == [sessions[0]]
    assert done.prior(2027, 9100003) == []


def test_a_later_row_that_follows_and_runs_on_into_another_programs_season_mints_a_name_too() -> None:
    sessions = [
        s(2025, 9100003, "Quest North", "quest"),
        *(s(y, 9100004, "Quest South", "quest") for y in (2026, 2027, 2028)),
        s(2028, 9100003, "Weekend 1", "family"),
    ]
    rows = [r(2027, 9100004, "ID:9100004")]
    plan = plan_edit(rows, sessions, EditRequest("link", 2026, 9100004, target=(2025, 9100003)))
    assert [(op.year, op.session_cm_id) for op in plan.ops] == [(2025, 9100003), (2026, 9100004), (2027, 9100004)]
    assert {op.lineage_key for op in plan.ops} == {"QST:quest-north"}


@pytest.mark.parametrize("role", ["member", "duplicate"])
def test_a_link_by_id_mints_a_name_when_another_program_has_the_id_in_a_later_season(role: str) -> None:
    """The linked session's own id runs on into that season with no row, whatever the session was before."""
    sessions = [
        s(2025, 9100003, "Quest North", "quest"),
        s(2026, 9100004, "Quest South", "quest"),
        s(2027, 9100003, "Weekend 1", "family"),
        s(2027, 9100004, "Quest South", "quest"),
    ]
    rows = [r(2026, 9100004, "SUM:old", role)]
    plan = plan_edit(rows, sessions, EditRequest("link", 2026, 9100004, target=(2025, 9100003)))
    assert keys(plan) == [
        ("upsert", 2025, 9100003, "QST:quest-north", "member"),
        ("upsert", 2026, 9100004, "QST:quest-north", "member"),
    ]


def test_a_second_link_to_one_prior_is_a_split_and_both_become_parts() -> None:
    rows = [r(2027, 9100002, "ID:9100001", reviewed_name="Session B, old name", updated="U1")]
    plan = plan_edit(rows, [A26, B27, C27], EditRequest("link", 2027, 9100005, target=(2026, 9100001)))
    assert keys(plan) == [
        ("upsert", 2027, 9100002, "ID:9100001", "part"),
        ("upsert", 2027, 9100005, "ID:9100001", "part"),
    ]
    assert (plan.ops[0].expect, plan.ops[0].reviewed_name) == ("U1", "Session B, old name")
    assert plan.also_reviewed == ()


def test_a_link_may_skip_a_season_nothing_ran_in() -> None:
    sessions = [s(2025, 9100001, "Session A"), B27]
    plan = plan_edit([], sessions, EditRequest("link", 2027, 9100002, target=(2025, 9100001)))
    assert keys(plan) == [("upsert", 2027, 9100002, "ID:9100001", "member")]
    assert plan.ops[0].lineage_season is None
    assert SessionLineages(after([], plan), sessions).same_session_in(2027, 9100002, 2025) == [sessions[0]]


@pytest.mark.parametrize("role", ["member", "part"])
def test_linking_the_current_target_again_has_no_ops(role: str) -> None:
    rows = [r(2027, 9100002, "ID:9100001", role, reviewed_name="Session B")]
    if role == "part":
        rows.append(r(2027, 9100005, "ID:9100001", role, reviewed_name="Session C"))
    plan = plan_edit(rows, [A26, B27, C27], EditRequest("link", 2027, 9100002, target=(2026, 9100001)))
    assert plan.ops == ()


@pytest.mark.parametrize(
    ("rows", "sessions", "edit", "rule"),
    [
        ([], [A26], EditRequest("link", 2027, 9100002, target=(2026, 9100001)), NOT_LIVE),
        (
            [],
            [A26, s(2027, 9100002, "Session B", retired_at="2026-12-01")],
            EditRequest("link", 2027, 9100002, target=(2026, 9100001)),
            NOT_LIVE,
        ),
        (
            [],
            [A26, s(2027, 9100002, "Session B", "other")],
            EditRequest("link", 2027, 9100002, target=(2026, 9100001)),
            NOT_LIVE,
        ),
        ([], [s(2027, 9100002, "Session B", "other")], EditRequest("new", 2027, 9100002), NOT_LIVE),
        ([], [B27], EditRequest("mark_placeholder", 2027, 9100009), NOT_LIVE),
        ([], [B27], EditRequest("link", 2027, 9100002, target=(2026, 9100001)), BAD_TARGET),
        ([], [B27], EditRequest("link", 2027, 9100002), BAD_TARGET),
        (
            [],
            [s(2026, 9100001, "Session A", retired_at="2026-12-01"), B27],
            EditRequest("link", 2027, 9100002, target=(2026, 9100001)),
            BAD_TARGET,
        ),
        (
            [r(2026, 9100001, "ID:9100001", "placeholder")],
            [A26, B27],
            EditRequest("link", 2027, 9100002, target=(2026, 9100001)),
            BAD_TARGET,
        ),
        ([], [B27], EditRequest("link", 2027, 9100002, target=(2027, 9100002)), NOT_EARLIER),
        ([], [B27, C27], EditRequest("link", 2027, 9100002, target=(2027, 9100005)), NOT_EARLIER),
        (
            [],
            [s(2025, 9100001, "Session A"), s(2026, 9100001, "Session A2"), B27],
            EditRequest("link", 2027, 9100002, target=(2025, 9100001)),
            "Session A2 (2026) already continues it. Link to that one instead.",
        ),
    ],
)
def test_a_link_that_cannot_be_made_is_refused_in_words(
    rows: list[StoredRow], sessions: list[Any], edit: EditRequest, rule: str
) -> None:
    assert refusal(rows, sessions, edit) == rule


def test_a_placeholder_carried_from_last_season_cannot_be_linked_to() -> None:
    """It has no row, so the read rule alone calls it a member."""
    sessions = [s(2025, 9100001, "Session A"), A26, B27]
    rows = [r(2025, 9100001, "ID:9100001", "placeholder")]
    assert refusal(rows, sessions, EditRequest("link", 2027, 9100002, target=(2026, 9100001))) == BAD_TARGET


def test_a_link_past_a_carried_placeholder_reaches_its_target() -> None:
    """2026 is a placeholder by row and 2027 by carry-forward. Neither continues 2025, so 2028 may, and the carried one
    is written down as the placeholder it is or 2028 would pair with an empty shell."""
    sessions = [s(y, 9100001, "Session A") for y in (2025, 2026, 2027)] + [s(2028, 9100002, "Session B")]
    rows = [r(2026, 9100001, "ID:9100001", "placeholder")]
    plan = plan_edit(rows, sessions, EditRequest("link", 2028, 9100002, target=(2025, 9100001)))
    assert keys(plan) == [
        ("upsert", 2027, 9100001, "ID:9100001", "placeholder"),
        ("upsert", 2028, 9100002, "ID:9100001", "member"),
    ]
    assert plan.price_moves == ()
    done = SessionLineages(after(rows, plan), sessions)
    assert done.prior(2028, 9100002) == []
    assert done.same_session_in(2028, 9100002, 2025) == [sessions[0]]


def test_a_carried_placeholder_beside_a_link_stays_a_placeholder() -> None:
    sessions = [s(y, 9100001, "Session A") for y in (2025, 2026, 2027)] + [B27]
    rows = [r(2026, 9100001, "ID:9100001", "placeholder")]
    plan = plan_edit(rows, sessions, EditRequest("link", 2027, 9100002, target=(2025, 9100001)))
    assert keys(plan) == [
        ("upsert", 2027, 9100001, "ID:9100001", "placeholder"),
        ("upsert", 2027, 9100002, "ID:9100001", "member"),
    ]
    assert plan.price_moves == ()


# -- older seasons, roles and undoing ---------------------------------------------------------------------------------


def test_splitting_an_older_season_keeps_later_seasons_consistent() -> None:
    # A 2025; B and C in 2026, 2027 and 2028 with the SAME ids and no rows. B already continues A by a 2026 row.
    sessions = [
        s(2025, 9100001, "Session A"),
        *(s(y, c, n) for y in (2026, 2027, 2028) for c, n in ((9100002, "Session B"), (9100005, "Session C"))),
    ]
    rows = [r(2026, 9100002, "ID:9100001")]
    plan = plan_edit(rows, sessions, EditRequest("link", 2026, 9100005, target=(2025, 9100001)))
    done = SessionLineages(after(rows, plan), sessions)
    for year in (2026, 2027, 2028):
        for cm_id in (9100002, 9100005):
            lineage = done.lineage_of(year, cm_id)
            assert lineage is not None
            assert lineage.role == "part"
    assert check(list(after(rows, plan)), sessions) == []
    assert (2027, 9100005) in moved(plan)
    assert (2026, 2027) in plan.pairs


def test_a_sibling_row_does_not_hide_a_rename_nobody_checked() -> None:
    sessions = [A26, s(2026, 9100002, "Session B"), s(2027, 9100002, "Session B2"), C27]
    plan = plan_edit([], sessions, EditRequest("link", 2027, 9100005, target=(2026, 9100002)))
    assert [(op.session_cm_id, op.reviewed_name) for op in plan.ops] == [(9100002, "Session B"), (9100005, "Session C")]


def test_a_sibling_whose_id_was_another_program_last_season_gets_its_own_name() -> None:
    sessions = [
        s(2025, 9100002, "Session B"),
        s(2026, 9100002, "Weekend 1", "family"),
        s(2027, 9100002, "Session B2"),
        C27,
    ]
    plan = plan_edit([], sessions, EditRequest("link", 2027, 9100005, target=(2025, 9100002)))
    assert [(op.session_cm_id, op.role, op.reviewed_name) for op in plan.ops] == [
        (9100002, "part", "Session B2"),
        (9100005, "part", "Session C"),
    ]


def test_unlinking_one_of_two_parts_makes_the_other_a_member() -> None:
    rows = [r(2027, 9100002, "ID:9100001", "part"), r(2027, 9100005, "ID:9100001", "part")]
    plan = plan_edit(rows, [A26, B27, C27], EditRequest("unlink", 2027, 9100005))
    assert keys(plan) == [
        ("upsert", 2027, 9100002, "ID:9100001", "member"),
        ("delete", 2027, 9100005, "ID:9100001", "part"),
    ]


def test_unlink_deletes_the_row_and_expects_its_version() -> None:
    rows = [r(2027, 9100002, "ID:9100001", updated="U1")]
    plan = plan_edit(rows, [A26, B27], EditRequest("unlink", 2027, 9100002))
    assert keys(plan) == [("delete", 2027, 9100002, "ID:9100001", "member")]
    assert plan.ops[0].expect == "U1"
    assert plan.pairs == ((2026, 2027),)


def test_unlink_of_a_kept_id_falls_back_to_the_rule() -> None:
    kept = s(2026, 9100002, "Session B")
    rows = [r(2027, 9100002, "ID:9100001")]
    plan = plan_edit(rows, [A26, kept, B27], EditRequest("unlink", 2027, 9100002))
    assert SessionLineages(after(rows, plan), [A26, kept, B27]).prior(2027, 9100002) == [kept]


def test_a_link_past_a_season_can_be_unlinked() -> None:
    """Its `prior` is empty, but it is still a link a person made."""
    sessions = [s(2025, 9100001, "Session A"), B27]
    rows = [r(2027, 9100002, "ID:9100001")]
    assert keys(plan_edit(rows, sessions, EditRequest("unlink", 2027, 9100002)))[0][0] == "delete"
    assert refusal(rows, sessions, EditRequest("undo_new", 2027, 9100002)) == NOT_NEW


def test_a_link_to_the_same_id_after_a_gap_can_be_unlinked() -> None:
    sessions = [s(2025, 9100002, "Session B"), B27]
    rows = [r(2027, 9100002, "ID:9100002")]
    assert keys(plan_edit(rows, sessions, EditRequest("unlink", 2027, 9100002))) == [
        ("delete", 2027, 9100002, "ID:9100002", "member")
    ]


@pytest.mark.parametrize(
    ("rows", "sessions"),
    [
        ([], [s(2026, 9100002, "Session B"), B27]),
        ([r(2027, 9100002, "SUM:session-b")], [B27]),
        # A kept id beside its other part: without its row it is the same part of the same program.
        (
            [r(2027, 9100002, "ID:9100002", "part"), r(2027, 9100005, "ID:9100002", "part")],
            [s(2026, 9100002, "Session B"), B27, C27],
        ),
        # The same beside a part, with the id back after a gap.
        (
            [r(2027, 9100002, "ID:9100002", "part"), r(2027, 9100005, "ID:9100002", "part")],
            [s(2025, 9100002, "Session B"), B27, C27],
        ),
        # A link by id that a person confirmed: without the row the rule makes the same link.
        ([r(2027, 9100002, "ID:9100002")], [s(2026, 9100002, "Session B"), B27]),
        ([r(2027, 9100002, "ID:9100002", "placeholder")], [s(2026, 9100002, "Session B"), B27]),
    ],
)
def test_a_link_no_person_made_cannot_be_unlinked(rows: list[StoredRow], sessions: list[Any]) -> None:
    assert refusal(rows, sessions, EditRequest("unlink", 2027, 9100002)) == BY_RULE


def test_new_on_a_kept_id_breaks_the_link_with_a_minted_name() -> None:
    sessions = [s(2025, 9100002, "Session B"), s(2026, 9100002, "Session B"), B27]
    plan = plan_edit([], sessions, EditRequest("new", 2027, 9100002))
    assert keys(plan) == [("upsert", 2027, 9100002, "SUM:session-b", "member")]
    done = SessionLineages(after([], plan), sessions)
    assert done.prior(2027, 9100002) == []
    assert [done.same_session_in(2027, 9100002, y) for y in (2025, 2026)] == [[], []]


def test_new_on_an_id_back_after_a_gap_finds_nothing_earlier() -> None:
    sessions = [s(2025, 9100002, "Session B"), B27]
    done = SessionLineages(after([], plan_edit([], sessions, EditRequest("new", 2027, 9100002))), sessions)
    assert done.same_session_in(2027, 9100002, 2025) == []


def test_new_on_a_session_already_new_changes_nothing() -> None:
    """A second name would cut off whatever continues it."""
    rows = [r(2027, 9100002, "SUM:session-b", reviewed_name="Session B"), r(2028, 9100006, "SUM:session-b")]
    sessions = [B27, s(2028, 9100006, "Session D")]
    assert plan_edit(rows, sessions, EditRequest("new", 2027, 9100002)).ops == ()


def test_undoing_new_deletes_the_row() -> None:
    kept = s(2026, 9100002, "Session B")
    rows = [r(2027, 9100002, "SUM:session-b")]
    plan = plan_edit(rows, [kept, B27], EditRequest("undo_new", 2027, 9100002))
    assert keys(plan) == [("delete", 2027, 9100002, "SUM:session-b", "member")]
    assert SessionLineages(after(rows, plan), [kept, B27]).prior(2027, 9100002) == [kept]


@pytest.mark.parametrize(
    "rows",
    [
        [],
        [r(2027, 9100002, "ID:9100001")],
        [r(2027, 9100002, "SUM:session-b", "duplicate")],
        # Another session joined it as a part of its own id lineage: with or without its row it is that part.
        [r(2027, 9100002, "ID:9100002", "part"), r(2027, 9100005, "ID:9100002", "part")],
    ],
)
def test_only_a_session_marked_new_can_have_that_undone(rows: list[StoredRow]) -> None:
    assert refusal(rows, [A26, B27, C27], EditRequest("undo_new", 2027, 9100002)) == NOT_NEW


def test_keep_writes_the_resolved_key_and_moves_nothing() -> None:
    sessions = [A26, s(2026, 9100002, "Session B, old name"), B27]
    rows = [r(2026, 9100002, "SUM:beta")]
    plan = plan_edit(rows, sessions, EditRequest("keep", 2027, 9100002))
    assert keys(plan) == [("upsert", 2027, 9100002, "SUM:beta", "member")]
    assert plan.ops[0].reviewed_name == "Session B"
    assert plan.also_moves == ()


def test_keep_needs_a_link() -> None:
    assert refusal([], [B27], EditRequest("keep", 2027, 9100002)) == NO_LINK


def test_keep_does_not_unmark_a_carried_placeholder() -> None:
    """2027 pairs with 2026 by the read rule, but both are the 2025 placeholder carried on."""
    sessions = [s(y, 9100002, "Session B") for y in (2025, 2026, 2027)]
    rows = [r(2025, 9100002, "ID:9100002", "placeholder")]
    assert refusal(rows, sessions, EditRequest("keep", 2027, 9100002)) == NO_LINK


# -- later sessions follow --------------------------------------------------------------------------------------------

X25, X26 = s(2025, 9100001, "Session X"), s(2026, 9100001, "Session X")
Y26 = s(2026, 9100002, "Session Y")
Z27, Z28 = s(2027, 9100003, "Session Z"), s(2028, 9100004, "Session Z2")
Y27, Y28 = s(2027, 9100002, "Session Y"), s(2028, 9100002, "Session Y")
LINK_Y_TO_X = EditRequest("link", 2026, 9100002, target=(2025, 9100001))


def priors(rows: Sequence[StoredRow], sessions: Sequence[Any]) -> dict[tuple[int, int], list[Any]]:
    lineages = SessionLineages(rows, sessions)
    return {(x.year, x.cm_id): lineages.prior(x.year, x.cm_id) for x in sessions}


@pytest.mark.parametrize(
    ("y_row", "edit", "new_key"),
    [
        (None, LINK_Y_TO_X, "ID:9100001"),
        (None, EditRequest("new", 2026, 9100002), "SUM:session-y"),
        ("SUM:old", EditRequest("unlink", 2026, 9100002), "ID:9100002"),
        ("SUM:new", EditRequest("undo_new", 2026, 9100002), "ID:9100002"),
    ],
)
@pytest.mark.parametrize("successors", ["hand", "kept", "no row"])
def test_later_sessions_follow_a_rekeyed_session(
    y_row: str | None, edit: EditRequest, new_key: str, successors: str
) -> None:
    """A chain of two later seasons, linked by hand, kept by hand, or following their own id."""
    old_key = y_row or "ID:9100002"
    later = [Z27, Z28] if successors == "hand" else [Y27, Y28]
    sessions = [X25, Y26, *later]
    rows = [r(2025, 9100001, "SUM:old")] if y_row == "SUM:old" else []
    if y_row:
        rows.append(r(2026, 9100002, y_row))
    if successors != "no row":
        rows += [r(x.year, x.cm_id, old_key, note="why", reviewed_name="seen", updated=f"U{x.year}") for x in later]
    if successors == "no row" and y_row is None and edit.action == "new":
        sessions.insert(0, s(2025, 9100002, "Session Y"))  # "Not the same session": a link by rule

    plan = plan_edit(rows, sessions, edit)

    was, now = priors(rows, sessions), priors(after(rows, plan), sessions)
    assert {ref for ref in was if was[ref] != now[ref]} <= {(2026, 9100002)}
    assert now[(2027, later[0].cm_id)] == [Y26]
    assert plan.also_moves == ()
    followers = [op for op in plan.ops if op.year > 2026]
    if successors == "no row":
        assert followers == []
    else:
        assert [(op.lineage_key, op.note, op.reviewed_name, op.expect) for op in followers] == [
            (new_key, "why", "seen", "U2027"),
            (new_key, "why", "seen", "U2028"),
        ]


def test_a_later_session_linked_past_a_season_follows() -> None:
    rows = [r(2028, 9100004, "ID:9100002")]
    sessions = [X25, Y26, Z28]
    plan = plan_edit(rows, sessions, LINK_Y_TO_X)
    assert SessionLineages(after(rows, plan), sessions).same_session_in(2028, 9100004, 2026) == [Y26]


def test_a_later_season_that_inherits_through_a_marker_follows() -> None:
    rows = [r(2027, 9100002, "ID:9100002", "duplicate")]
    sessions = [X25, Y26, Y27, Y28]
    plan = plan_edit(rows, sessions, LINK_Y_TO_X)
    assert ("upsert", 2027, 9100002, "ID:9100001", "duplicate") in keys(plan)
    assert SessionLineages(after(rows, plan), sessions).same_session_in(2028, 9100002, 2026) == [Y26]


def test_later_rows_stay_with_a_sibling_part_and_are_reported() -> None:
    d26 = s(2026, 9100005, "Session D")
    rows = [r(2026, 9100002, "SUM:k", "part"), r(2026, 9100005, "SUM:k", "part"), r(2027, 9100003, "SUM:k")]
    plan = plan_edit(rows, [X25, Y26, d26, Z27], LINK_Y_TO_X)
    assert [(op.year, op.session_cm_id) for op in plan.ops] == [(2026, 9100002), (2026, 9100005)]
    assert plan.also_moves == (
        Move((2027, 9100003), before=((2026, 9100002), (2026, 9100005)), after=((2026, 9100005),)),
    )


def test_beside_a_sibling_part_a_session_with_no_row_follows_its_own_id() -> None:
    """Ruled 2026-12-21: the planner never writes a link nobody made."""
    d26 = s(2026, 9100005, "Session D")
    rows = [r(2026, 9100002, "SUM:k", "part"), r(2026, 9100005, "SUM:k", "part")]
    plan = plan_edit(rows, [X25, Y26, d26, Y27], LINK_Y_TO_X)
    assert [(op.year, op.session_cm_id) for op in plan.ops] == [(2026, 9100002), (2026, 9100005)]
    assert plan.also_moves == (
        Move((2027, 9100002), before=((2026, 9100002), (2026, 9100005)), after=((2026, 9100002),)),
    )


def test_a_session_with_no_row_left_behind_gets_none_and_keeps_what_continues_it() -> None:
    """X's id comes back in 2027 after a gap, so the rule pairs it with Y. When Y becomes new, X 2027 stays on its own
    id, and Z 2028 stays with X 2027."""
    x27 = s(2027, 9100001, "Session X")
    sessions = [X25, Y26, x27, Z28]
    rows = [r(2026, 9100002, "ID:9100001"), r(2028, 9100004, "ID:9100001")]
    plan = plan_edit(rows, sessions, EditRequest("new", 2026, 9100002))
    assert keys(plan) == [("upsert", 2026, 9100002, "SUM:session-y", "member")]
    assert plan.also_moves == (Move((2027, 9100001), before=((2026, 9100002),), after=()),)
    assert plan.also_moves[0].words == ""


def test_a_retired_later_session_is_left_alone() -> None:
    gone = s(2027, 9100003, "Session Z", retired_at="2026-12-01")
    rows = [r(2027, 9100003, "ID:9100002"), r(2028, 9100004, "ID:9100002")]
    plan = plan_edit(rows, [X25, Y26, gone, Z28], LINK_Y_TO_X)
    assert [(op.year, op.session_cm_id) for op in plan.ops] == [(2026, 9100002), (2028, 9100004)]


def test_a_later_row_that_would_land_on_another_session_is_refused() -> None:
    w27 = s(2027, 9100005, "Session W")
    rows = [r(2027, 9100003, "ID:9100002"), r(2027, 9100005, "ID:9100001")]
    assert refusal(rows, [X25, Y26, Z27, w27], LINK_Y_TO_X) == (
        "Session Z (2027) continues this session, but that history already has Session W in 2027. "
        "Change one of them first."
    )


def test_a_session_carried_beside_another_says_they_count_together() -> None:
    """Its link changes too: Y 2027 continued Y alone, and now continues both parts of 2026."""
    w27 = s(2027, 9100005, "Session W")
    sessions = [X25, X26, Y26, Y27, w27]
    rows = [r(2027, 9100005, "ID:9100001")]
    plan = plan_edit(rows, sessions, LINK_Y_TO_X)
    move = next(m for m in plan.also_moves if m.ref == (2027, 9100002))
    assert move.before != move.after
    assert move.joins == ((2027, 9100005),)
    assert move.words == "Session Y (2027) will count together with Session W as parts of one session"


def test_a_session_carried_beside_another_is_reported_when_its_own_link_does_not_change() -> None:
    w27 = s(2027, 9100005, "Session W")
    rows = [r(2027, 9100005, "ID:9100001")]
    plan = plan_edit(rows, [X25, Y26, Y27, w27], LINK_Y_TO_X)
    move = next(m for m in plan.also_moves if m.ref == (2027, 9100002))
    assert move == Move(
        (2027, 9100002),
        before=((2026, 9100002),),
        after=((2026, 9100002),),
        joins=((2027, 9100005),),
        words="Session Y (2027) will count together with Session W as parts of one session",
    )
    assert (2027, 9100002) in {(op.year, op.session_cm_id) for op in plan.ops}


def joined(plan: EditPlan) -> dict[tuple[int, int], tuple[tuple[tuple[int, int], ...], str]]:
    return {m.ref: (m.joins, m.words) for m in plan.also_moves if m.joins or m.words}


@pytest.mark.parametrize("by_hand", [True, False])
def test_a_session_a_link_lands_beside_is_reported(by_hand: bool) -> None:
    """Owner, 2026-12-21: always ask before two sessions count as one, linked by hand or not."""
    rows = [r(2026, 9100001, "ID:9100001")] if by_hand else []
    plan = plan_edit(rows, [X25, X26, Y26], LINK_Y_TO_X)
    words = "Session X (2026) will count together with Session Y as parts of one session"
    assert joined(plan) == {(2026, 9100001): (((2026, 9100002),), words)}


@pytest.mark.parametrize("by_hand", [True, False])
def test_a_split_is_reported_for_the_other_part_and_its_later_seasons(by_hand: bool) -> None:
    """The other part has an id of its own that a person linked to the target, or kept the target's id with no row. Each
    later season the two still share is said too."""
    other = 9100002 if by_hand else 9100001
    sessions = [
        A26,
        *(s(y, other, "Session B") for y in (2027, 2028)),
        *(s(y, 9100005, "Session C") for y in (2027, 2028)),
    ]
    rows = [r(2027, other, "ID:9100001")] if by_hand else []
    plan = plan_edit(rows, sessions, EditRequest("link", 2027, 9100005, target=(2026, 9100001)))
    assert joined(plan) == {
        (2027, other): (
            ((2027, 9100005),),
            "Session B (2027) will count together with Session C as parts of one session",
        ),
        (2028, 9100005): (
            ((2028, other),),
            "Session C (2028) will count together with Session B as parts of one session",
        ),
    }


def test_joining_two_parts_names_only_the_new_one_for_each() -> None:
    d26 = s(2026, 9100005, "Session D")
    rows = [r(2026, 9100001, "ID:9100001", "part"), r(2026, 9100005, "ID:9100001", "part")]
    plan = plan_edit(rows, [X25, X26, d26, Y26], LINK_Y_TO_X)
    assert joined(plan) == {
        (2026, 9100001): (
            ((2026, 9100002),),
            "Session X (2026) will count together with Session Y as parts of one session",
        ),
        (2026, 9100005): (
            ((2026, 9100002),),
            "Session D (2026) will count together with Session Y as parts of one session",
        ),
    }


def test_clearing_a_marker_beside_another_session_is_reported() -> None:
    rows = [r(2027, 9100002, "ID:9100001", "duplicate"), r(2027, 9100005, "ID:9100001")]
    plan = plan_edit(rows, [A26, B27, C27], EditRequest("clear_marker", 2027, 9100002))
    words = "Session C (2027) will count together with Session B as parts of one session"
    assert joined(plan) == {(2027, 9100005): (((2027, 9100002),), words)}


def test_unlinking_onto_another_session_is_reported() -> None:
    """B's own id already has C in 2027, so without its row B is a part beside C."""
    rows = [r(2027, 9100002, "ID:9100001"), r(2027, 9100005, "ID:9100002")]
    plan = plan_edit(rows, [A26, s(2026, 9100002, "Session B"), B27, C27], EditRequest("unlink", 2027, 9100002))
    assert [(ref, joins) for ref, (joins, _) in joined(plan).items()] == [((2027, 9100005), ((2027, 9100002),))]


def test_a_carried_session_and_the_one_it_lands_beside_give_one_sentence() -> None:
    w27 = s(2027, 9100005, "Session W")
    plan = plan_edit([r(2027, 9100005, "ID:9100001")], [X25, Y26, Y27, w27], LINK_Y_TO_X)
    assert list(joined(plan)) == [(2027, 9100002)]


def test_a_lost_link_past_a_season_is_reported() -> None:
    """`prior` is empty on both sides of it, but a person made this link."""
    rows = [r(2028, 9100004, "ID:9100002")]
    plan = plan_edit(rows, [Y26, Z28], EditRequest("mark_duplicate", 2026, 9100002))
    assert plan.also_moves == (Move((2028, 9100004), before=((2026, 9100002),), after=()),)


def test_an_unlinked_id_back_after_a_gap_is_not_reported() -> None:
    plan = plan_edit([], [Y26, Y28], EditRequest("mark_duplicate", 2026, 9100002))
    assert plan.also_moves == ()


def test_putting_the_earlier_rows_back_undoes_every_moved_row() -> None:
    rows = [r(2027, 9100003, "ID:9100002", note="why"), r(2028, 9100004, "ID:9100002")]
    sessions = [X25, Y26, Z27, Z28]
    plan = plan_edit(rows, sessions, LINK_Y_TO_X)
    stored = {(row.year, row.session_cm_id): row for row in rows}
    table = {(row.year, row.session_cm_id): row for row in after(rows, plan)}
    for op in plan.ops:
        ref = (op.year, op.session_cm_id)
        if ref in stored:
            table[ref] = stored[ref]
        else:
            del table[ref]
    assert table == stored
    assert len(plan.ops) == 3


# -- markers and the winter retreat -----------------------------------------------------------------------------------


def test_a_placeholder_takes_its_links_with_it_and_reports_the_price_table() -> None:
    sessions = [s(2025, 9100001, "Session A"), s(2026, 9100001, "Session A"), s(2027, 9100001, "Session A")]
    plan = plan_edit([], sessions, EditRequest("mark_placeholder", 2026, 9100001))
    assert keys(plan) == [("upsert", 2026, 9100001, "ID:9100001", "placeholder")]
    assert plan.also_moves == (Move((2027, 9100001), before=((2026, 9100001),), after=()),)
    assert plan.price_moves == (PriceMove((2026, 9100001), listed=False), PriceMove((2027, 9100001), listed=False))


def test_a_duplicate_does_not_carry_forward() -> None:
    sessions = [s(y, 9100001, "Session A") for y in (2025, 2026, 2027)]
    plan = plan_edit([], sessions, EditRequest("mark_duplicate", 2026, 9100001))
    assert keys(plan) == [("upsert", 2026, 9100001, "ID:9100001", "duplicate")]
    assert plan.price_moves == (PriceMove((2026, 9100001), listed=False),)


def test_marking_one_of_two_parts_makes_the_other_a_member() -> None:
    rows = [r(2027, 9100002, "ID:9100001", "part"), r(2027, 9100005, "ID:9100001", "part")]
    plan = plan_edit(rows, [A26, B27, C27], EditRequest("mark_duplicate", 2027, 9100005))
    assert [op.role for op in plan.ops] == ["member", "duplicate"]


def test_a_marker_may_sit_on_a_session_of_any_type() -> None:
    sessions = [s(2027, 9100002, "Holder", "other")]
    plan = plan_edit([], sessions, EditRequest("mark_placeholder", 2027, 9100002))
    assert keys(plan) == [("upsert", 2027, 9100002, "ID:9100002", "placeholder")]
    assert plan.price_moves == (PriceMove((2027, 9100002), listed=False),)
    assert plan.pairs == ()


def test_clear_marker_deletes_a_row_that_said_nothing_else() -> None:
    rows = [r(2027, 9100002, "ID:9100002", "duplicate")]
    plan = plan_edit(rows, [B27], EditRequest("clear_marker", 2027, 9100002))
    assert keys(plan) == [("delete", 2027, 9100002, "ID:9100002", "duplicate")]
    assert plan.price_moves == (PriceMove((2027, 9100002), listed=True),)


@pytest.mark.parametrize("extra", [{"note": "why"}, {"lineage_season": 2026}, {"lineage_key": "SUM:beta"}])
def test_clear_marker_keeps_a_row_with_a_note_as_a_member(extra: dict[str, Any]) -> None:
    """The same for a lineage season or a name of its own: the row says more than the marker."""
    fields = {"key": "ID:9100002", **{("key" if k == "lineage_key" else k): v for k, v in extra.items()}}
    rows = [r(2027, 9100002, role="duplicate", **fields)]
    plan = plan_edit(rows, [B27], EditRequest("clear_marker", 2027, 9100002))
    assert keys(plan) == [("upsert", 2027, 9100002, fields["key"], "member")]
    assert (plan.ops[0].note, plan.ops[0].lineage_season) == (fields.get("note", ""), fields.get("lineage_season"))


def test_clear_marker_on_a_carried_placeholder_writes_a_member_row() -> None:
    sessions = [s(2026, 9100002, "Session B"), B27]
    rows = [r(2026, 9100002, "ID:9100002", "placeholder")]
    plan = plan_edit(rows, sessions, EditRequest("clear_marker", 2027, 9100002))
    assert keys(plan) == [("upsert", 2027, 9100002, "ID:9100002", "member")]
    assert 9100002 not in holder_ids(after(rows, plan), sessions, 2027)


def test_clear_marker_writes_a_member_row_when_last_seasons_placeholder_would_carry() -> None:
    sessions = [s(2026, 9100002, "Session B"), B27]
    rows = [r(2026, 9100002, "ID:9100002", "placeholder"), r(2027, 9100002, "ID:9100002", "duplicate")]
    plan = plan_edit(rows, sessions, EditRequest("clear_marker", 2027, 9100002))
    assert keys(plan) == [("upsert", 2027, 9100002, "ID:9100002", "member")]


def test_clear_marker_on_a_type_with_no_history_never_writes_a_member() -> None:
    holder = s(2027, 9100002, "Holder", "other")
    rows = [r(2027, 9100002, "ID:9100002", "placeholder", note="why")]
    assert keys(plan_edit(rows, [holder], EditRequest("clear_marker", 2027, 9100002)))[0][0] == "delete"
    # Last season's placeholder would carry over the deleted row, and this type cannot hold a member row to stop it.
    earlier = s(2026, 9100002, "Holder", "other")
    rows.append(r(2026, 9100002, "ID:9100002", "placeholder"))
    assert refusal(rows, [earlier, holder], EditRequest("clear_marker", 2027, 9100002)) == NOT_LIVE


def test_clear_marker_on_a_session_without_one_changes_nothing() -> None:
    rows = [r(2027, 9100002, "SUM:beta")]
    assert plan_edit(rows, [B27], EditRequest("clear_marker", 2027, 9100002)).ops == ()


RETREAT = s(2028, 9100006, "Retreat", "teen", "01-14", 2)


def test_the_winter_retreat_counts_toward_the_season_before() -> None:
    earlier = s(2026, 9100006, "Retreat", "teen", "12-10", 2)
    rows = [r(2028, 9100006, "ID:9100006")]
    plan = plan_edit(rows, [earlier, RETREAT], EditRequest("set_season", 2028, 9100006, lineage_season=2027))
    assert plan.ops[0].lineage_season == 2027
    done = SessionLineages(after(rows, plan), [earlier, RETREAT])
    lineage = done.lineage_of(2028, 9100006)
    assert lineage is not None
    assert lineage.position == 2027
    assert done.prior(2028, 9100006) == [earlier]
    assert plan.pairs == ((2026, 2027), (2027, 2028))


def test_clearing_the_season_puts_it_back() -> None:
    rows = [r(2028, 9100006, "TEEN:retreat", lineage_season=2027)]
    plan = plan_edit(rows, [RETREAT], EditRequest("set_season", 2028, 9100006))
    assert (keys(plan), plan.ops[0].lineage_season) == ([("upsert", 2028, 9100006, "TEEN:retreat", "member")], None)


@pytest.mark.parametrize("season", [2026, 2028, 2029])
def test_a_session_counts_only_toward_the_season_before(season: int) -> None:
    edit = EditRequest("set_season", 2028, 9100006, lineage_season=season)
    assert refusal([], [RETREAT], edit) == "It can only count toward the season before."


def test_only_a_winter_session_counts_toward_the_season_before() -> None:
    words = "Only a January or February session can count toward the season before."
    assert refusal([], [B27], EditRequest("set_season", 2027, 9100002, lineage_season=2026)) == words
    undated = s(2027, 9100002, "Session B")
    undated.start_date = ""
    assert refusal([], [undated], EditRequest("set_season", 2027, 9100002, lineage_season=2026)) == words


def test_a_season_the_lineage_already_has_is_refused() -> None:
    kept = s(2027, 9100006, "Retreat", "teen", "12-10", 2)
    edit = EditRequest("set_season", 2028, 9100006, lineage_season=2027)
    assert refusal([], [kept, RETREAT], edit) == "Retreat already counts toward 2027. Change that one first."
    # Putting it back is refused the same way.
    rows = [r(2028, 9100006, "TEEN:x", lineage_season=2027), r(2028, 9100007, "TEEN:x")]
    sessions = [RETREAT, s(2028, 9100007, "Winter B", "teen")]
    words = "Winter B already counts toward 2028. Change that one first."
    assert refusal(rows, sessions, EditRequest("set_season", 2028, 9100006)) == words


WINTER_A = s(2028, 9100006, "Winter A", "teen", "01-14", 2)
WINTER_B = s(2029, 9100007, "Winter B", "teen", "01-14", 2)
WINTER_LINKED = [r(2028, 9100006, "TEEN:winter"), r(2029, 9100007, "TEEN:winter")]
NOT_COMPARED = (
    "Winter B (2029) stays linked to Winter A, but the two won't be compared year over year any more, "
    "because they'd be more than one season apart."
)


def test_a_season_change_that_drops_a_later_comparison_says_so() -> None:
    """Winter B keeps its hand link, now past a season, so its link does not move; but the numbers stop comparing it."""
    edit = EditRequest("set_season", 2028, 9100006, lineage_season=2027)
    plan = plan_edit(WINTER_LINKED, [WINTER_A, WINTER_B], edit)
    kept = ((2028, 9100006),)
    assert plan.also_moves == (Move((2029, 9100007), before=kept, after=kept, joins=(), words=NOT_COMPARED),)
    assert plan.pairs == ((2026, 2027), (2027, 2028), (2028, 2029))


def test_a_plain_move_and_an_untouched_comparison_have_no_words() -> None:
    # A move past the season before: Winter B's own link changes, which `before` and `after` already say.
    earlier = s(2027, 9100008, "Winter Z", "teen", "01-14", 2)
    rows = [r(2027, 9100008, "TEEN:winter"), *WINTER_LINKED]
    plan = plan_edit(rows, [earlier, WINTER_A, WINTER_B], EditRequest("mark_duplicate", 2028, 9100006))
    assert plan.also_moves == (Move((2029, 9100007), before=((2028, 9100006),), after=((2027, 9100008),)),)
    # Still compared: nothing to say.
    kept = plan_edit(WINTER_LINKED, [WINTER_A, WINTER_B], EditRequest("keep", 2029, 9100007))
    assert kept.also_moves == ()
    untouched = plan_edit(WINTER_LINKED, [WINTER_A, WINTER_B], EditRequest("mark_duplicate", 2029, 9100007))
    assert untouched.also_moves == ()


def test_losing_a_comparison_and_joining_another_session_says_both() -> None:
    """No single edit is known to do both to one session, so this compares two tables directly: Winter A moves a season
    earlier while Winter C lands beside Winter B."""
    winter_c = s(2029, 9100009, "Winter C", "teen", "01-14", 2)
    sessions = [WINTER_A, WINTER_B, winter_c]
    old = [*WINTER_LINKED, r(2029, 9100009, "TEEN:other")]
    new = [
        r(2028, 9100006, "TEEN:winter", lineage_season=2027),
        r(2029, 9100007, "TEEN:winter", "part"),
        r(2029, 9100009, "TEEN:winter", "part"),
    ]
    plan = _difference(_Table(old, sessions), _Table(new, sessions), (2029, 9100009), "3:U")
    kept = ((2028, 9100006),)
    both = "Winter B (2029) will count together with Winter C as parts of one session. " + NOT_COMPARED
    assert plan.also_moves == (Move((2029, 9100007), before=kept, after=kept, joins=((2029, 9100009),), words=both),)


COMPARED_AGAIN = "Winter B (2029) will be compared with Winter A year over year again."


def test_a_season_change_that_brings_a_comparison_back_says_so() -> None:
    rows = [r(2028, 9100006, "TEEN:winter", lineage_season=2027), r(2029, 9100007, "TEEN:winter")]
    plan = plan_edit(rows, [WINTER_A, WINTER_B], EditRequest("set_season", 2028, 9100006))
    kept = ((2028, 9100006),)
    assert plan.also_moves == (Move((2029, 9100007), before=kept, after=kept, joins=(), words=COMPARED_AGAIN),)
    assert plan.pairs == ((2026, 2027), (2027, 2028), (2028, 2029))


@pytest.mark.parametrize("action", ["unlink", "undo_new"])
def test_taking_an_early_filed_link_or_new_away_brings_a_later_comparison_back(action: Any) -> None:
    """Winter A's row held the season it counted toward, so without the row it is back in its own season."""
    earlier = [s(2026, 9100008, "Winter Z", "teen", "01-14", 2)] if action == "unlink" else []
    rows = [r(2028, 9100006, "TEEN:winter", lineage_season=2027), r(2029, 9100007, "TEEN:winter")]
    rows += [r(2026, 9100008, "TEEN:winter")] if earlier else []
    plan = plan_edit(rows, [*earlier, WINTER_A, WINTER_B], EditRequest(action, 2028, 9100006))
    kept = ((2028, 9100006),)
    assert plan.also_moves == (Move((2029, 9100007), before=kept, after=kept, joins=(), words=COMPARED_AGAIN),)


def test_the_edited_session_is_not_listed_when_its_own_comparison_comes_back() -> None:
    rows = [r(2028, 9100006, "TEEN:winter", lineage_season=2027), r(2029, 9100007, "TEEN:winter")]
    edit = EditRequest("set_season", 2029, 9100007, lineage_season=2028)
    plan = plan_edit(rows, [WINTER_A, WINTER_B], edit)
    assert SessionLineages(after(rows, plan), [WINTER_A, WINTER_B]).prior(2029, 9100007) == [WINTER_A]
    assert plan.also_moves == ()


def test_getting_a_comparison_back_and_joining_another_session_says_both() -> None:
    """Two tables compared directly, as for the loss above."""
    winter_c = s(2029, 9100009, "Winter C", "teen", "01-14", 2)
    sessions = [WINTER_A, WINTER_B, winter_c]
    old = [
        r(2028, 9100006, "TEEN:winter", lineage_season=2027),
        r(2029, 9100007, "TEEN:winter"),
        r(2029, 9100009, "TEEN:other"),
    ]
    new = [
        r(2028, 9100006, "TEEN:winter"),
        r(2029, 9100007, "TEEN:winter", "part"),
        r(2029, 9100009, "TEEN:winter", "part"),
    ]
    plan = _difference(_Table(old, sessions), _Table(new, sessions), (2029, 9100009), "3:U")
    kept = ((2028, 9100006),)
    both = "Winter B (2029) will count together with Winter C as parts of one session. " + COMPARED_AGAIN
    assert plan.also_moves == (Move((2029, 9100007), before=kept, after=kept, joins=((2029, 9100009),), words=both),)


# -- a placeholder carried from last season is not a link ---------------------------------------------------------------

# 2025 is marked, 2026 carries it with no row, and a person cleared the marker in 2027.
CARRIED = [s(y, 9100001, "Session A") for y in (2025, 2026, 2027)]
CARRIED_ROWS = [r(2025, 9100001, "ID:9100001", "placeholder"), r(2027, 9100001, "ID:9100001")]


def test_a_carried_placeholder_is_not_a_link() -> None:
    assert SessionLineages(CARRIED_ROWS, CARRIED).prior(2027, 9100001) == [CARRIED[1]]  # the read rule is unchanged
    assert _Table(CARRIED_ROWS, CARRIED).continues((2027, 9100001)) == ()
    assert refusal(CARRIED_ROWS, CARRIED, EditRequest("unlink", 2027, 9100001)) == BY_RULE
    assert refusal(CARRIED_ROWS, CARRIED, EditRequest("keep", 2027, 9100001)) == NO_LINK


def test_undoing_new_after_a_carried_placeholder_carries_it_on() -> None:
    plan = plan_edit(CARRIED_ROWS, CARRIED, EditRequest("undo_new", 2027, 9100001))
    assert keys(plan) == [("delete", 2027, 9100001, "ID:9100001", "member")]
    assert plan.price_moves == (PriceMove((2027, 9100001), listed=False),)
    assert 9100001 in holder_ids(after(CARRIED_ROWS, plan), CARRIED, 2027)


@pytest.mark.parametrize("written_down", [False, True])
def test_a_link_looks_past_a_placeholder_whether_or_not_it_has_a_row(written_down: bool) -> None:
    earlier = s(2024, 9100001, "Session A")
    rows = [*CARRIED_ROWS, *([r(2026, 9100001, "ID:9100001", "placeholder")] if written_down else [])]
    assert _Table(rows, [earlier, *CARRIED]).continues((2027, 9100001)) == ((2024, 9100001),)
    # Another session on the key, with only the carried one in the season before it, and one more season of it skipped.
    late = [*CARRIED[:2], s(2028, 9100002, "Session B")]
    row = r(2028, 9100002, "ID:9100001")
    assert _Table([*rows[:1], *rows[2:], row], late).continues((2028, 9100002)) == ()
    assert _Table([*rows[:1], *rows[2:], row], [earlier, *late]).continues((2028, 9100002)) == ((2024, 9100001),)


def test_a_link_to_two_parts_leaves_out_the_one_that_is_a_carried_placeholder() -> None:
    sessions = [*CARRIED[:2], s(2026, 9100003, "Session D"), B27]
    rows = [CARRIED_ROWS[0], r(2026, 9100003, "ID:9100001"), r(2027, 9100002, "ID:9100001")]
    assert _Table(rows, sessions).continues((2027, 9100002)) == ((2026, 9100003),)


@pytest.mark.parametrize("earlier", [[], [s(2024, 9100001, "Session A")]])
def test_writing_down_a_carried_placeholder_moves_no_link_and_says_nothing(earlier: list[Any]) -> None:
    """Metrics did pair 2027 with the empty 2026, so `pairs` still names those seasons."""
    sessions = [*earlier, *CARRIED]
    plan = plan_edit(CARRIED_ROWS, sessions, EditRequest("mark_placeholder", 2026, 9100001))
    assert keys(plan) == [("upsert", 2026, 9100001, "ID:9100001", "placeholder")]
    assert (plan.also_moves, plan.price_moves) == ((), ())
    assert plan.pairs == ((2025, 2026), (2026, 2027))


def test_an_early_retreat_linked_past_a_carried_placeholder_can_be_unlinked() -> None:
    """The season before holds only the carried placeholder, so the id is not what makes this link."""
    sessions = [s(y, 9100006, "Retreat", "teen", "01-14", 2) for y in (2024, 2025, 2026, 2027, 2028)]
    rows = [r(2025, 9100006, "ID:9100006", "placeholder"), r(2028, 9100006, "ID:9100006", lineage_season=2027)]
    plan = plan_edit(rows, sessions, EditRequest("unlink", 2028, 9100006))
    assert keys(plan) == [("delete", 2028, 9100006, "ID:9100006", "member")]


def test_another_program_that_had_the_id_does_not_hold_the_season_before() -> None:
    weekend = s(2027, 9100006, "Weekend 1", "family")
    plan = plan_edit([], [weekend, RETREAT], EditRequest("set_season", 2028, 9100006, lineage_season=2027))
    assert keys(plan) == [("upsert", 2028, 9100006, "TEEN:retreat", "member")]
    assert plan.ops[0].lineage_season == 2027
    assert check(list(after([], plan)), [weekend, RETREAT]) == []


def test_clearing_a_season_that_is_not_set_changes_nothing() -> None:
    assert plan_edit([], [B27], EditRequest("set_season", 2027, 9100002)).ops == ()


def test_a_summer_row_with_another_season_still_cannot_count_toward_the_season_before() -> None:
    rows = [r(2027, 9100002, "SUM:b", lineage_season=2028)]
    words = "Only a January or February session can count toward the season before."
    assert refusal(rows, [B27], EditRequest("set_season", 2027, 9100002, lineage_season=2026)) == words
    assert plan_edit(rows, [B27], EditRequest("set_season", 2027, 9100002)).ops[0].lineage_season is None


def test_a_retreat_linked_by_its_kept_id_cannot_be_unlinked() -> None:
    """Without its row it would keep the same history and only lose the season it counts toward."""
    sessions = [s(y, 9100006, "Retreat", "teen", "01-14", 2) for y in (2026, 2027, 2028)]
    rows = [r(y, 9100006, "ID:9100006", lineage_season=y - 1) for y in (2026, 2027, 2028)]
    assert refusal(rows, sessions, EditRequest("unlink", 2028, 9100006)) == BY_RULE


def test_a_retreat_linked_by_hand_past_its_ids_gap_can_be_unlinked() -> None:
    earlier = s(2026, 9100006, "Retreat", "teen", "12-10", 2)
    rows = [r(2028, 9100006, "ID:9100006", lineage_season=2027)]
    assert keys(plan_edit(rows, [earlier, RETREAT], EditRequest("unlink", 2028, 9100006)))[0][0] == "delete"


def test_clearing_a_placeholder_settles_the_seasons_it_carried_to() -> None:
    """Rows from before the planner: nobody wrote 2027 down as a placeholder beside the link."""
    sessions = [A26, s(2027, 9100001, "Session A"), B27]
    rows = [r(2026, 9100001, "ID:9100001", "placeholder"), r(2027, 9100002, "ID:9100001")]
    plan = plan_edit(rows, sessions, EditRequest("clear_marker", 2026, 9100001))
    assert [(op.year, op.session_cm_id, op.role) for op in plan.ops if op.op == "upsert"] == [
        (2027, 9100001, "part"),
        (2027, 9100002, "part"),
    ]
    assert check(list(after(rows, plan)), sessions) == []


def test_a_session_unlinked_onto_another_keeps_the_name_a_person_checked() -> None:
    sessions = [A26, s(2026, 9100002, "Session B, old name"), B27, C27]
    rows = [r(2027, 9100002, "ID:9100001", reviewed_name="Session B"), r(2027, 9100005, "ID:9100002")]
    plan = plan_edit(rows, sessions, EditRequest("unlink", 2027, 9100002))
    assert [op.reviewed_name for op in plan.ops if op.session_cm_id == 9100002] == ["Session B"]


def test_new_leaves_the_id_of_a_session_that_is_gone() -> None:
    """It continues nothing today, but would again if CampMinder returned the session."""
    gone = s(2026, 9100001, "Session A", retired_at="2026-12-01")
    plan = plan_edit([r(2027, 9100002, "ID:9100001")], [gone, B27], EditRequest("new", 2027, 9100002))
    assert keys(plan) == [("upsert", 2027, 9100002, "SUM:session-b", "member")]


# -- names, revision, holders -----------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("name", "type_", "taken", "key"),
    [
        ("Session B", "main", (), "SUM:session-b"),
        ("Session B", "embedded", ("SUM:session-b",), "SUM:session-b-2027"),
        ("Session B", "main", ("SUM:session-b", "SUM:session-b-2027"), "SUM:session-b-2027-2"),
        ("Teen: North & South!", "tli", (), "TEEN:teen-north-south"),
        ("Weekend 1", "family", (), "FC:weekend-1"),
        ("Weekend 1", "adult", (), "AW:weekend-1"),
        ("Weekend 1", "bmitzvah", (), "BM:weekend-1"),
        ("★★", "quest", (), "QST:9100002"),
    ],
)
def test_minted_names(name: str, type_: str, taken: tuple[str, ...], key: str) -> None:
    rows = [r(2020, 9100010 + i, k) for i, k in enumerate(taken)]
    plan = plan_edit(rows, [s(2027, 9100002, name, type_)], EditRequest("new", 2027, 9100002))
    assert keys(plan) == [("upsert", 2027, 9100002, key, "member")]


def test_a_minted_name_fits_64_characters_with_its_suffix() -> None:
    session = s(2027, 9100002, "x" * 200)
    first = plan_edit([], [session], EditRequest("new", 2027, 9100002)).ops[0].lineage_key
    assert len(first) == 64
    second = plan_edit([r(2020, 9100010, first)], [session], EditRequest("new", 2027, 9100002)).ops[0].lineage_key
    assert len(second) == 64
    assert second.endswith("-2027")


def test_a_reviewed_name_fits_its_column() -> None:
    op = plan_edit([], [s(2027, 9100002, "x" * 300)], EditRequest("new", 2027, 9100002)).ops[0]
    assert len(op.reviewed_name) == 200


def test_revision_is_the_count_and_the_newest_version() -> None:
    assert table_revision([]) == "0:"
    assert table_revision([r(2026, 1, "SUM:a", updated="A"), r(2027, 1, "SUM:b", updated="B")]) == "2:B"


def test_the_plan_carries_the_revision_it_was_made_from() -> None:
    rows = [r(2026, 9100001, "SUM:a", updated="A")]
    assert plan_edit(rows, [A26, B27], EditRequest("new", 2027, 9100002)).revision == "1:A"


def test_stored_rows_read_blanks_as_unset_and_keep_the_version_whole() -> None:
    record = {
        "year": 2027,
        "session_cm_id": 9100002,
        "lineage_key": "SUM:b",
        "role": "part",
        "lineage_season": 0,
        "note": None,
        "reviewed_name": "Session B",
        "updated": "2026-12-20 10:00:00.123Z",
    }
    expected = StoredRow(2027, 9100002, "SUM:b", "part", None, "", "Session B", "2026-12-20 10:00:00.123Z")
    assert stored_rows_from_records([record, SimpleNamespace(**record)]) == [expected, expected]


def test_a_placeholder_row_of_a_later_season_does_not_reach_back() -> None:
    sessions = [s(y, 9100001, "Session A") for y in (2026, 2027)]
    assert holder_ids([r(2027, 9100001, "ID:9100001", "placeholder")], sessions, 2026) == frozenset()


@pytest.mark.asyncio
async def test_the_price_table_asks_the_same_holder_rule(monkeypatch: pytest.MonkeyPatch) -> None:
    from unittest.mock import MagicMock

    from api.services import season_facts_repository as module

    rows, asked = [SimpleNamespace(year=2027, session_cm_id=9100001, role="duplicate")], []

    def fake(rows: Any, sessions: Any, year: int) -> frozenset[int]:
        asked.append((list(rows), list(sessions), year))
        return frozenset({7})

    monkeypatch.setattr(module, "holder_ids", fake)
    pb = MagicMock()
    pb.collection.return_value.get_full_list.return_value = rows
    assert await module.SeasonFactsRepository(pb).fetch_holder_cm_ids(2027) == frozenset({7})
    assert asked == [(rows, [], 2027)]
