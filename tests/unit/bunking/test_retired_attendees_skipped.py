"""Owner ruling NG-02 = D: the Saturday all-seasons pass keeps a closed season's attendee row CampMinder stopped
returning and stamps its `retired_at` instead of deleting it, and every enrollment count skips a retired row. The
bunking side reads enrollment for the bunk-request pipeline (session mappings, name caches, target reconcile) and the
social graphs; each must read a retired row as the deleted row it used to be.

Each case drives one reader against a PocketBase double that, like PocketBase itself, returns the retired row too unless
the read narrows to live rows (tests/unit/retired_attendees_pb.py). Fictional: Emma Johnson is enrolled and live; Liam
Garcia's enrollment in the same season was retired.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any

import pytest

from bunking.graph.optimized_graph_builder import OptimizedSocialGraphBuilder
from bunking.graph.social_graph_builder import SocialGraphBuilder
from bunking.sync.bunk_request_processor.data.cache.temporal_name_cache import TemporalNameCache
from bunking.sync.bunk_request_processor.data.repositories.attendee_repository import AttendeeRepository
from bunking.sync.bunk_request_processor.data.repositories.person_repository import PersonRepository
from bunking.sync.bunk_request_processor.integration.original_requests_loader import OriginalRequestsLoader
from bunking.sync.bunk_request_processor.orchestrator.target_enrollment_reconcile import run_target_reconcile_phase
from tests.unit.retired_attendees_pb import (
    LIVE_PERSON,
    RETIRED_PERSON,
    SESSION_CM_ID,
    YEAR,
    RetiredAttendeesPB,
)


def _person_repository(pb: Any) -> PersonRepository:
    PersonRepository._from_factory = True
    try:
        return PersonRepository(pb)
    finally:
        PersonRepository._from_factory = False


def _temporal_cache(pb: Any) -> Any:
    cache = TemporalNameCache(pb, YEAR)
    return cache._load_attendees_with_sessions()


def _original_requests(pb: Any) -> Any:
    loader = OriginalRequestsLoader(pb, YEAR)
    return loader.load_persons_cache()


READERS: list[Any] = [
    pytest.param(lambda pb: AttendeeRepository(pb).get_by_person_and_year(RETIRED_PERSON, YEAR), id="by_person"),
    pytest.param(lambda pb: AttendeeRepository(pb).get_session_attendees(SESSION_CM_ID, YEAR), id="session_attendees"),
    pytest.param(
        lambda pb: AttendeeRepository(pb).bulk_get_sessions_for_persons([LIVE_PERSON, RETIRED_PERSON], YEAR),
        id="bulk_sessions",
    ),
    pytest.param(
        lambda pb: AttendeeRepository(pb).bulk_get_all_sessions_for_persons([LIVE_PERSON, RETIRED_PERSON], YEAR),
        id="bulk_all_sessions",
    ),
    pytest.param(
        lambda pb: AttendeeRepository(pb).bulk_get_enrollment_for_persons([LIVE_PERSON, RETIRED_PERSON], YEAR),
        id="bulk_enrollment",
    ),
    pytest.param(
        lambda pb: AttendeeRepository(pb).build_person_session_mappings(YEAR, {SESSION_CM_ID}),
        id="person_session_mappings",
    ),
    pytest.param(lambda pb: _person_repository(pb).find_by_session(SESSION_CM_ID, YEAR), id="persons_in_session"),
    pytest.param(_temporal_cache, id="temporal_name_cache"),
    pytest.param(_original_requests, id="original_requests_loader"),
    pytest.param(lambda pb: run_target_reconcile_phase(pb, YEAR), id="target_reconcile"),
    pytest.param(
        lambda pb: SocialGraphBuilder(pb)._enrolled_member_cm_ids([LIVE_PERSON, RETIRED_PERSON], YEAR),
        id="graph.enrolled_members",
    ),
    pytest.param(lambda pb: SocialGraphBuilder(pb)._add_camper_nodes(YEAR, SESSION_CM_ID), id="graph.camper_nodes"),
    pytest.param(
        lambda pb: OptimizedSocialGraphBuilder(pb).build_social_network(YEAR, SESSION_CM_ID), id="graph.optimized"
    ),
]


@pytest.mark.parametrize("reader", READERS)
def test_every_enrollment_reader_skips_a_retired_attendee_row(reader: Callable[[Any], Any]) -> None:
    pb: Any = RetiredAttendeesPB()
    try:
        reader(pb)
    except Exception:
        pass
    pb.assert_every_attendee_read_is_live()


def test_a_retired_enrollment_gives_no_session_to_the_request_pipeline() -> None:
    pb: Any = RetiredAttendeesPB()
    sessions = AttendeeRepository(pb).bulk_get_sessions_for_persons([LIVE_PERSON, RETIRED_PERSON], YEAR)
    assert sessions == {LIVE_PERSON: SESSION_CM_ID}


@pytest.mark.asyncio
async def test_the_bunking_social_graph_skips_a_retired_attendee_row() -> None:
    import networkx as nx

    from bunking.sync.bunk_request_processor.social.social_graph import SocialGraph

    pb: Any = RetiredAttendeesPB()
    graph = SocialGraph(pb, YEAR, [SESSION_CM_ID])
    try:
        await graph._add_informational_relationships(nx.Graph(), SESSION_CM_ID)
    except Exception:
        pass
    pb.assert_every_attendee_read_is_live()
