"""The bunk social graph reads its campers in a fixed number of requests (kindred#3198).

It used to do two lookups per camper (a person, then last year's assignment):
a 30-camper bunk made 60 requests. The reads are now batched, and the answer is
the same: only eligible session types count, the lowest record id wins among
several eligible rows, and a camper with no eligible row gets no history.
"""

from typing import Any

import pytest

from bunking.graph.social_graph_builder import SocialGraphBuilder
from tests.unit.bunking.graph.bunk_graph_fake_pb import (
    BUNK_CM_ID,
    SESSION_CM_ID,
    YEAR,
    history_row,
    make_pb,
    person_row,
)


def _build(pb: Any) -> Any:
    return SocialGraphBuilder(pb=pb).build_bunk_graph(year=YEAR, bunk_cm_id=BUNK_CM_ID, session_cm_id=SESSION_CM_ID)


def _reads(pb: Any, collection: str) -> int:
    return sum(n for (name, _m), n in pb.calls.items() if name == collection)


def test_read_count_does_not_grow_with_the_camper_count() -> None:
    small_ids = [1001, 1002]
    large_ids = list(range(2001, 2031))
    small = make_pb(small_ids, [])
    large = make_pb(large_ids, [])

    _build(small)
    _build(large)

    for pb in (small, large):
        assert pb.calls[("persons", "get_first_list_item")] == 0
        assert pb.calls[("bunk_assignments", "get_first_list_item")] == 0
    assert _reads(large, "persons") == _reads(small, "persons")
    # the membership read plus one prior-year read
    assert _reads(large, "bunk_assignments") == _reads(small, "bunk_assignments") == 2


def test_every_camper_gets_a_node_with_person_fields_and_history() -> None:
    ids = [1001, 1002, 1003]
    rows = [
        history_row(1001, "main", "Session 1", "Cabin A-1", "aaa00000000001"),
        history_row(1003, "taste", "Starter", "Cabin T-2", "aaa00000000002"),
    ]
    graph = _build(make_pb(ids, rows))

    assert graph.nodes[1001]["name"] == "Emma Example"
    assert (graph.nodes[1001]["last_year_session"], graph.nodes[1001]["last_year_bunk"]) == ("Session 1", "Cabin A-1")
    assert graph.nodes[1002]["last_year_session"] is None
    assert graph.nodes[1002]["last_year_bunk"] is None
    assert graph.nodes[1003]["last_year_bunk"] == "Cabin T-2"


def test_main_row_beats_family_row_and_lowest_id_wins_per_camper() -> None:
    rows = [
        history_row(1001, "family", "Family Weekend", "Cabin F", "aaa00000000001"),
        history_row(1001, "main", "Session 2", "Cabin B-3", "bbb00000000002"),
        history_row(1002, "main", "Session B", "Cabin B-2", "zzz00000000009"),
        history_row(1002, "main", "Session A", "Cabin A-1", "aaa00000000003"),
    ]
    graph = _build(make_pb([1001, 1002], rows))

    assert graph.nodes[1001]["last_year_bunk"] == "Cabin B-3"
    assert graph.nodes[1002]["last_year_bunk"] == "Cabin A-1"


def test_a_camper_with_no_person_row_gets_a_minimal_node() -> None:
    persons = [person_row(1001, YEAR), person_row(1001, YEAR - 1)]
    graph = _build(make_pb([1001, 1002], [], persons=persons))

    assert graph.nodes[1001]["name"] == "Emma Example"
    assert "name" not in graph.nodes[1002]
    assert graph.nodes[1002]["bunk_cm_id"] == BUNK_CM_ID


def test_a_failed_read_of_the_members_raises() -> None:
    """A member without a row is one camper; a failed read is the whole cabin without names and grades."""
    pb = make_pb([1001, 1002], [])
    real_collection = pb.collection.side_effect

    def collection(name: str) -> Any:
        col = real_collection(name)
        if name == "persons":
            col.get_full_list.side_effect = RuntimeError("PocketBase unavailable")
        return col

    pb.collection.side_effect = collection
    with pytest.raises(RuntimeError, match="PocketBase unavailable"):
        _build(pb)


def test_a_failed_history_read_still_builds_the_graph_and_warns() -> None:
    """A batched read failing is a real error, not "no history": with one read per
    100 campers it blanks a whole bunk's history, so it must not hide at debug level."""
    from unittest.mock import patch

    pb = make_pb([1001, 1002], [history_row(1001, "main", "Session 1", "Cabin A-1", "aaa00000000001")])
    real_collection = pb.collection.side_effect

    def collection(name: str) -> Any:
        col = real_collection(name)
        if name == "bunk_assignments":
            members = col.get_full_list.side_effect

            def read(*a: Any, **kw: Any) -> Any:
                if "bunk.cm_id" in kw["query_params"]["filter"]:
                    return members(*a, **kw)
                raise RuntimeError("PocketBase unavailable")

            col.get_full_list.side_effect = read
        return col

    pb.collection.side_effect = collection
    with patch("bunking.graph.social_graph_builder.logger") as logger:
        graph = _build(pb)

    assert graph.nodes[1001]["name"] == "Emma Example"
    assert graph.nodes[1001]["last_year_session"] is None
    assert any("PocketBase unavailable" in str(c.args[0]) for c in logger.warning.call_args_list)
