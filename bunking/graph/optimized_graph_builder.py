"""
Optimized social graph builder with performance improvements.

Implements batch operations and efficient algorithms
while maintaining all data fields and readability.
"""

import time
from collections import defaultdict
from collections.abc import Sequence
from itertools import batched
from typing import Any

import networkx as nx

from api.constants.collections import (
    ATTENDEES,
    BUNK_REQUESTS,
    PERSONS,
)
from api.constants.filters import NOT_MERGED_AWAY_FILTER
from api.constants.paging import PB_PAGE_SIZE
from api.utils.retired import LIVE_FILTER
from bunking.logging_config import get_logger

from .social_graph_builder import (
    SocialGraphBuilder,
    _confidence_or_default,
    any_session,
    build_request_edge_attrs,
)

logger = get_logger(__name__)


class OptimizedSocialGraphBuilder(SocialGraphBuilder):
    """Performance-optimized social graph builder using batch operations."""

    def build_social_network(
        self,
        year: int,
        session_cm_id: int,
        scenario_id: str | None = None,
        related_session_cm_ids: Sequence[int] = (),
    ) -> nx.DiGraph:
        """Build social network with performance optimizations.

        Args:
            year: Camp year.
            session_cm_id: CampMinder session ID.
            scenario_id: Optional PocketBase ID of a saved scenario. When provided,
                bunk assignments are sourced from the ``bunk_assignments_draft``
                collection filtered by scenario. When absent, assignments come
                from the production ``bunk_assignments`` collection (CampMinder).
            related_session_cm_ids: As in ``build_bunk_graph``: read these sessions
                as one graph. Left out, the graph holds ``session_cm_id`` alone.

        Optimizations:
        - Batch node/edge operations
        - Pre-computed lookup dictionaries
        - Efficient edge deduplication
        - Rounded decimal values
        """
        logger.info(
            f"Building optimized social graph for session {session_cm_id}, year {year}"
            + (f", scenario {scenario_id}" if scenario_id else "")
        )
        start_time = time.perf_counter()
        session_cm_ids = related_session_cm_ids or (session_cm_id,)

        # Initialize graph
        self.graph = nx.DiGraph()

        # Get all attendees for the session (attendees uses session relation)
        try:
            attendees = self.pb.collection(ATTENDEES).get_full_list(
                batch=PB_PAGE_SIZE,
                query_params={
                    "filter": f"{any_session('session.cm_id', session_cm_ids)} && year = {year} && status_id = 2 && {LIVE_FILTER}"
                },
            )
            logger.info(f"Found {len(attendees)} active attendees for session {session_cm_id}")
        except Exception as e:
            logger.error(f"Error getting attendees: {e}")
            return self.graph

        if not attendees:
            logger.warning(f"No attendees found for session {session_cm_id}, year {year}")
            return self.graph

        # Pre-fetch all person records at once (attendees uses person_id field)
        # A camper enrolled in two of the sessions has a row in each: once is enough.
        person_cm_ids: list[int] = list(
            dict.fromkeys(pid for a in attendees if (pid := getattr(a, "person_id", None)) is not None)
        )
        persons_map = self._batch_fetch_persons(person_cm_ids, year)

        # Get all bunk requests for these people
        requests = self._batch_fetch_requests(person_cm_ids, session_cm_ids, year)

        # Group requests by person and target for efficient processing
        # bunk_requests uses requester_id and requestee_id fields
        requests_by_person = defaultdict(list)
        requests_by_target = defaultdict(list)

        for request in requests:
            requester = getattr(request, "requester_id", None)
            requestee = getattr(request, "requestee_id", None)
            if requester:
                requests_by_person[requester].append(request)
            if requestee:
                requests_by_target[requestee].append(request)

        logger.info(f"Processing {len(requests)} bunk requests")

        bunk_by_person = self._session_bunk_by_person(year, session_cm_ids, scenario_id)

        # Prepare batch node data
        node_data = []
        for attendee in attendees:
            person_id: int | None = getattr(attendee, "person_id", None)
            person = persons_map.get(person_id) if person_id is not None else None
            if not person:
                logger.warning(f"Person {person_id} not found, skipping")
                continue

            bunk_cm_id = bunk_by_person.get(person.cm_id)

            node_attrs = {
                "name": f"{person.first_name} {person.last_name}",
                "grade": person.grade,
                "age": getattr(person, "age", None),
                "gender": person.gender,
                "bunk_cm_id": bunk_cm_id,
                "division": getattr(attendee, "division", None),
                "centrality": 0.0,  # Will be calculated later
                "clustering": 0.0,  # Will be calculated later
                "years_at_camp": getattr(person, "years_at_camp", None),
            }

            node_data.append((person.cm_id, node_attrs))

        # Batch add all nodes at once
        self.graph.add_nodes_from(node_data)
        logger.debug(f"Added {len(node_data)} nodes to graph")

        # Prepare batch edge data.
        #
        # We intentionally do NOT collapse same-type mutuals into a single
        # edge with reciprocal=True. Cytoscape renders two opposite-direction
        # edges as two separate curves (one per direction), which makes per-
        # direction state visually obvious — e.g. when A requests B but B
        # requests _not_ with A, the asymmetry shows as two distinct curves.
        # Collapsing would force a double-headed arrow on a single line that
        # can't represent that asymmetry.
        #
        # Several requests one way (a family's wish and a staff keep-apart, or the
        # form and a note asking the same) share that one edge, in `request_rows`.
        rows_by_edge: dict[tuple[int, int], list[dict[str, Any]]] = defaultdict(list)

        # Process all requests (using requestee_id field for target person)
        for person_id, person_requests in requests_by_person.items():
            for request in person_requests:
                requestee = getattr(request, "requestee_id", None)
                if not requestee:
                    continue

                # Skip if target not in graph
                if requestee not in self.graph:
                    continue

                # Reciprocal stays as metadata (not used to dedup any more).
                # Treated as same-type mutual: A → B exists with the same
                # request_type as the reverse B → A.
                reciprocal = any(
                    getattr(r, "requester_id", None) == requestee
                    and getattr(r, "requestee_id", None) == person_id
                    and r.request_type == request.request_type
                    for r in requests_by_target.get(person_id, [])
                )

                edge_attrs = build_request_edge_attrs(
                    request,
                    reciprocal=reciprocal,
                    weight=self._calculate_edge_weight(request, reciprocal),
                    # Keep year and rounded confidence as overrides — the helper
                    # uses getattr(request, "confidence_score", 1.0) which may
                    # differ from the rounded form stored here.
                    year=getattr(request, "year", None),
                    confidence=round(request.confidence_score, 2) if request.confidence_score else None,
                )

                rows_by_edge[person_id, requestee].append(edge_attrs)

        # Batch add all edges at once
        self.graph.add_edges_from(
            (source, target, {**rows[-1], "request_rows": rows}) for (source, target), rows in rows_by_edge.items()
        )
        logger.debug(f"Added {len(rows_by_edge)} edges to graph")

        # Calculate metrics
        self._calculate_node_metrics()

        # Log performance
        build_time = time.perf_counter() - start_time
        logger.debug(
            f"Optimized graph built in {build_time:.2f}s with {self.graph.number_of_nodes()} nodes and {self.graph.number_of_edges()} edges"
        )

        return self.graph

    def _session_bunk_by_person(
        self, year: int, session_cm_ids: Sequence[int], scenario_id: str | None
    ) -> dict[int, int | None]:
        """person cm_id -> bunk cm_id for the sessions, from ONE assignments read.

        When scenario_id is provided, source from the bunk_assignments_draft
        collection (scenario data); otherwise use the production
        bunk_assignments collection (CampMinder sync data).

        Replaces a `get_first_list_item` per attendee. That returned the first
        matching row, so the first row with a cabin wins here too. A row whose
        bunk relation is empty (a camper parked in Unassigned) maps to None,
        and a person with no row is absent (the caller reads None). A failed
        read leaves every node unbunked, as each failed lookup did before.
        """
        assignment_collection, scenario_clause = self._assignment_source(scenario_id)
        try:
            assignments = self.pb.collection(assignment_collection).get_full_list(
                batch=PB_PAGE_SIZE,
                query_params={
                    "filter": f"{any_session('session.cm_id', session_cm_ids)} && year = {year}{scenario_clause}",
                    "expand": "person,bunk",
                    "fields": "expand.person.cm_id,expand.bunk.cm_id",
                },
            )
        except Exception as e:
            logger.error(f"Error fetching bunk assignments for sessions {list(session_cm_ids)}: {e}")
            return {}

        bunk_by_person: dict[int, int | None] = {}
        for assignment in assignments:
            expand = getattr(assignment, "expand", {}) or {}
            person_data = expand.get("person") if isinstance(expand, dict) else getattr(expand, "person", None)
            bunk_data = expand.get("bunk") if isinstance(expand, dict) else getattr(expand, "bunk", None)
            person_cm_id = getattr(person_data, "cm_id", None) if person_data else None
            if person_cm_id is None or bunk_by_person.get(person_cm_id) is not None:
                continue
            bunk_by_person[person_cm_id] = bunk_data.cm_id if bunk_data and hasattr(bunk_data, "cm_id") else None
        return bunk_by_person

    def _batch_fetch_persons(self, person_cm_ids: list[int], year: int) -> dict[int, Any]:
        """The ``year`` row of each person, in batches. Persons has a row per season, each with that season's grade."""
        persons_map = {}

        # PocketBase has a limit on filter size, so batch the requests
        batch_size = 100
        for batch_ids in batched(person_cm_ids, batch_size, strict=False):
            filter_str = " || ".join([f"cm_id = {int(pid)}" for pid in batch_ids])

            try:
                persons = self.pb.collection(PERSONS).get_full_list(
                    batch=PB_PAGE_SIZE, query_params={"filter": f"({filter_str}) && year = {year}"}
                )
                for person in persons:
                    cm_id = getattr(person, "cm_id", None)
                    if cm_id is not None:
                        persons_map[cm_id] = person
            except Exception as e:
                logger.error(f"Error fetching persons batch: {e}")

        return persons_map

    def _batch_fetch_requests(self, person_cm_ids: list[int], session_cm_ids: Sequence[int], year: int) -> list[Any]:
        """Fetch all bunk requests in batches.

        Note: bunk_requests uses requester_id and session_id fields (not person_cm_id/session_cm_id).
        """
        all_requests = []

        # Batch the person IDs
        batch_size = 100
        for batch_ids in batched(person_cm_ids, batch_size, strict=False):
            person_filter = " || ".join([f"requester_id = {int(pid)}" for pid in batch_ids])
            filter_str = f'({person_filter}) && {any_session("session_id", session_cm_ids)} && year = {year} && status = "resolved" && {NOT_MERGED_AWAY_FILTER}'

            try:
                requests = self.pb.collection(BUNK_REQUESTS).get_full_list(
                    batch=PB_PAGE_SIZE, query_params={"filter": filter_str}
                )
                all_requests.extend(requests)
            except Exception as e:
                logger.error(f"Error fetching requests batch: {e}")

        return all_requests

    def _calculate_edge_weight(self, request: Any, reciprocal: bool) -> float:
        """Calculate edge weight based on request properties.

        Confidence runs through the canonical None-safe helper so this stays
        in lockstep with `social_graph_builder`'s edge contract: missing or
        None confidence falls back to 1.0; an explicit 0.0 is preserved.
        """
        base_weight = 1.0

        if reciprocal:
            base_weight *= 2

        base_weight *= _confidence_or_default(request)

        return round(base_weight, 2)
