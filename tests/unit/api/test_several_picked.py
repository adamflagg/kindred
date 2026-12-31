"""Several sessions, kinds or lengths picked together on an Analytics page (#3513): one total, each camper once.

A mix is the same one value as a single pick (``Picked``). Its sessions are the sessions of each part put together: a
session by its lineage, with what was added to it, and a whole kind by everything it ran that season.
"""

from collections.abc import Callable
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from api.services.season_pairing import picked_in_its_season, scope_across_seasons
from api.utils.session_metrics import Picked
from api.utils.validators import read_picked
from bunking.session_lineage import LineageRow, SessionLineages
from tests.unit.api.test_one_picked_value import ANSWERS, IDS, asked, client

__all__ = ["asked", "client"]  # fixtures

type Answer = tuple[str, dict[str, Any], type, str]


@pytest.mark.parametrize("answer", ANSWERS, ids=IDS)
def test_every_answer_takes_several_sessions_kinds_and_lengths(
    answer: Answer, asked: Callable[..., dict[str, Any]]
) -> None:
    assert asked(answer, session_cm_id=[1002, 1004])["picked"] == Picked((1002, 1004))
    assert asked(answer, session_cm_id=1002, whole_types="quest,scit")["picked"] == Picked(
        1002, kinds=("quest", "scit")
    )
    assert asked(answer, duration=["2-week", "3-week"])["picked"] == Picked(lengths=("2-week", "3-week"))


@pytest.mark.parametrize("answer", ANSWERS, ids=IDS)
@pytest.mark.parametrize(
    "mistyped",
    [
        {"session_cm_id": "1002,1004"},
        {"session_cm_id": ["1002", "second"]},
        {"duration": "2 weeks"},
        {"duration": ["2-week", "5-week"]},
        {"session_cm_id": 1002, "whole_types": "family"},
        {"whole_types": "quest"},
        {"duration": "2-week", "whole_types": "quest"},
    ],
    ids=str,
)
def test_every_answer_refuses_a_mistyped_pick_the_same_way(
    answer: Answer, mistyped: dict[str, Any], client: TestClient
) -> None:
    path, needs, _service, _method = answer
    assert client.get(path, params={**needs, **mistyped}).status_code == 422


def test_the_order_of_ticking_and_a_repeat_make_no_difference() -> None:
    assert Picked((1004, 1002, 1004)) == Picked((1002, 1004))
    assert repr(Picked((1004, 1002))) == repr(Picked((1002, 1004)))  # the answers' cache goes by it
    assert Picked(lengths=("3-week", "1-week")) == Picked(lengths=("1-week", "3-week"))
    assert Picked(1002, kinds=("scit", "quest")) == Picked(1002, kinds=("quest", "scit"))
    assert Picked((1002,)) == Picked(1002)


def test_a_session_and_a_length_together_are_no_pick() -> None:
    with pytest.raises(HTTPException) as refused:
        read_picked([1002, 1004], ["2-week"], None)
    assert refused.value.status_code == 422


# ---------------------------------------------------------------------------
# What a mix counts. 2026: Second (1002) with a cabin and Second A (1012) inside its dates, Third (1003) with Third A
# (1013) inside its own, River (1101) and Island (1102), a quest 2027 does not run. 2027: Second, Third, Fourth (1004,
# new) and River.
# ---------------------------------------------------------------------------


def _session(cm_id: int, kind: str, start: str, end: str, parent: int = 0) -> Any:
    return SimpleNamespace(
        cm_id=cm_id, name=str(cm_id), session_type=kind, start_date=start, end_date=end, parent_id=parent, retired_at=""
    )


SEASONS: dict[int, dict[int, Any]] = {
    2026: {
        1002: _session(1002, "main", "2026-06-15", "2026-07-04"),
        1902: _session(1902, "ag", "2026-06-15", "2026-07-04", parent=1002),
        1012: _session(1012, "embedded", "2026-06-15", "2026-06-20"),
        1003: _session(1003, "main", "2026-07-06", "2026-07-25"),
        1013: _session(1013, "embedded", "2026-07-06", "2026-07-18"),
        1101: _session(1101, "quest", "2026-07-06", "2026-07-18"),
        1102: _session(1102, "quest", "2026-07-06", "2026-07-18"),
        1201: _session(1201, "scit", "2026-06-15", "2026-07-11"),
    },
    2027: {
        1002: _session(1002, "main", "2027-06-14", "2027-07-03"),
        1902: _session(1902, "ag", "2027-06-14", "2027-07-03", parent=1002),
        1003: _session(1003, "main", "2027-07-05", "2027-07-24"),
        1004: _session(1004, "main", "2027-07-26", "2027-08-08"),
        1101: _session(1101, "quest", "2027-07-05", "2027-07-17"),
        1202: _session(1202, "scit", "2027-06-14", "2027-07-10"),
    },
}
SUMMER = ["main", "embedded", "ag", "quest"]


def _lineages() -> SessionLineages:
    sessions = [
        SimpleNamespace(year=year, cm_id=s.cm_id, name=s.name, session_type=s.session_type)
        for year, season in SEASONS.items()
        for s in season.values()
    ]
    rows: list[LineageRow] = []
    return SessionLineages(rows, sessions)


def _scope(year: int, picked: Picked, types: list[str] = SUMMER) -> set[int]:
    return scope_across_seasons(SEASONS, year, types, picked, _lineages())[0]


def test_two_sessions_count_what_each_counts_alone() -> None:
    both = Picked((1002, 1003), picked_in=2027)
    assert _scope(2027, both) == {1002, 1902, 1003}
    scope, compared = scope_across_seasons(SEASONS, 2026, SUMMER, both, _lineages())
    assert scope == {1002, 1902, 1012, 1003, 1013}
    assert compared is not None
    assert compared.added_in == (1012, 1013)
    assert compared.row_of == {1012: 1002, 1013: 1003}
    # Each added session says which picked one it was added to, so the page can name both
    campers = [
        SimpleNamespace(person_id=n, session_cm_id=sid, expand={}) for n, sid in ((1, 1012), (2, 1013), (3, 1013))
    ]
    named = compared.named(SEASONS[2026], campers)
    assert [(p.name, p.prior, p.added_to) for p in named] == [("1012", 1, 1002), ("1013", 2, 1003)]


def test_a_session_with_no_match_adds_nothing_to_last_year() -> None:
    assert _scope(2026, Picked((1002, 1004), picked_in=2027)) == {1002, 1902, 1012}


def test_a_whole_kind_compares_with_all_it_ran_and_a_session_with_its_match() -> None:
    pick = Picked(1002, picked_in=2027, kinds=("quest",))
    assert _scope(2027, pick) == {1002, 1902, 1101}
    scope, compared = scope_across_seasons(SEASONS, 2026, SUMMER, pick, _lineages())
    assert scope == {1002, 1902, 1012, 1101, 1102}  # Island too: 2027 does not run it
    assert compared is not None
    assert compared.added_in == (1012,)
    # The one quest of this year picked by itself follows its match alone
    assert _scope(2026, Picked((1002, 1101), picked_in=2027)) == {1002, 1902, 1012, 1101}


def test_a_teen_program_beside_a_session_counts_by_its_kind_in_every_season() -> None:
    pick = Picked(1002, picked_in=2027, kinds=("scit",))
    types = [*SUMMER, "scit"]
    assert _scope(2027, pick, types) == {1002, 1902, 1202}
    assert _scope(2026, pick, types) == {1002, 1902, 1012, 1201}


def test_several_lengths_count_the_camp_sessions_of_each() -> None:
    camp = ["main", "embedded", "ag"]
    assert _scope(2027, Picked(lengths=("2-week", "3-week")), camp) == {1002, 1902, 1003, 1004}
    assert _scope(2026, Picked(lengths=("1-week", "2-week")), camp) == {1012, 1013}


def test_the_picked_sessions_themselves_with_the_whole_kinds_beside_them() -> None:
    season = SEASONS[2027]
    assert picked_in_its_season(season, 2027, SUMMER, Picked((1002, 1004))) == {1002, 1902, 1004}
    assert picked_in_its_season(season, 2027, SUMMER, Picked(1002, kinds=("quest",))) == {1002, 1902, 1101}
    assert picked_in_its_season(season, 2027, SUMMER, Picked(lengths=("2-week",))) is None
