"""Native V2 Social Graph Service - Direct implementation without adapter pattern

Provides social network analysis for bunk request processing with support for
family and school relationships. All edges are informational only - used for
confidence scoring and name disambiguation, not for creating new requests."""

from collections.abc import Collection
from enum import Enum
from itertools import batched
from typing import Any

import networkx as nx

from api.utils.pb_filters import pb_escape
from api.utils.retired import LIVE_FILTER
from api.utils.session_metrics import get_person_from_expand, get_session_from_expand
from bunking.logging_config import get_logger
from pocketbase import PocketBase

from ..core.models import Person, RequestType
from ..data.repositories.session_repository import SessionRepository
from ..resolution.interfaces import ResolutionResult

logger = get_logger(__name__)

# How many candidates for one name go on to the AI. Rank first, then cut.
MAX_CANDIDATES = 10


class RelationshipType(Enum):
    """Types of relationships in the social graph"""

    BUNK_REQUEST = "bunk_request"  # Explicit request from CSV
    SIBLING = "sibling"  # Same family_id
    CLASSMATE = "classmate"  # Same school and grade
    BUNKMATE = "bunkmate"  # Currently in same bunk


# Relationship weights for distance calculations
RELATIONSHIP_WEIGHTS = {
    RelationshipType.SIBLING: 3.0,  # Strongest connection
    RelationshipType.BUNKMATE: 2.0,  # Strong connection
    RelationshipType.CLASSMATE: 1.5,  # Medium connection
    RelationshipType.BUNK_REQUEST: 1.0,  # Base connection
}


class SocialGraph:
    """Native V2 implementation of social graph analysis.

    Builds session-specific graphs with multiple relationship types.
    All relationships are informational only and used for confidence
    scoring and name disambiguation, not for creating new requests.
    """

    def __init__(self, pb: PocketBase, year: int, session_cm_ids: list[int] | None = None):
        """Initialize the social graph service.

        Args:
            pb: PocketBase client
            year: Current year for analysis
            session_cm_ids: List of session CM IDs to analyze
        """
        self.pb = pb
        self.year = year
        self.session_cm_ids = session_cm_ids or []

        # Session repository for DB-based session queries
        self._session_repo = SessionRepository(pb)

        # Session-specific graphs to ensure isolation
        self.graphs: dict[int, nx.Graph] = {}  # session_cm_id -> graph
        self.session_types: dict[int, str] = {}  # session_cm_id -> "main"/"ag"/"embedded"
        self._initialized = False

        # Cache for performance
        self._ego_networks: dict[int, nx.Graph] = {}
        self._shortest_paths: dict[tuple[int, int], int | None] = {}
        # Statistics per session
        self._stats: dict[int, dict[str, Any]] = {}

    async def initialize(self) -> None:
        """Build session-specific social graphs from database"""
        if self._initialized:
            return

        logger.info(f"Building social graphs for year {self.year}, sessions {self.session_cm_ids}")

        # If no sessions specified, use all valid bunking sessions from DB
        if not self.session_cm_ids:
            valid_sessions = self._session_repo.get_valid_bunking_session_ids(self.year)
            self.session_cm_ids = list(valid_sessions)
            logger.info(f"No sessions specified, using all valid sessions: {self.session_cm_ids}")

        # Look up session types for gender-aware filtering
        for session_cm_id in self.session_cm_ids:
            session_data = self._session_repo.find_by_cm_id(session_cm_id)
            if session_data:
                self.session_types[session_cm_id] = session_data.get("session_type", "main")

        # Build a separate graph for each session
        for session_cm_id in self.session_cm_ids:
            try:
                self.graphs[session_cm_id] = await self._build_session_graph(session_cm_id)
                self._calculate_metrics(session_cm_id)

                stats = self._stats[session_cm_id]
                logger.info(
                    f"Session {session_cm_id} graph: {stats['node_count']} nodes, "
                    f"{stats['edge_count']} edges, density={stats['density']:.3f}"
                )
            except Exception as e:
                logger.error(f"Failed to build social graph for session {session_cm_id}: {e}")
                # Initialize empty graph and stats to allow processing to continue
                self.graphs[session_cm_id] = nx.Graph()
                self._stats[session_cm_id] = {
                    "node_count": 0,
                    "edge_count": 0,
                    "density": 0.0,
                    "connected_components": 0,
                    "avg_degree": 0.0,
                    "avg_clustering": 0.0,
                }

        self._initialized = True

    async def _build_session_graph(self, session_cm_id: int) -> nx.Graph:
        """Build NetworkX graph for a specific session"""
        graph = nx.Graph()

        try:
            # Build graph from legitimate data sources only
            # NO loading from bunk_requests table - that would be circular dependency

            # Add family, school, bunkmate relationships from attendees
            await self._add_informational_relationships(graph, session_cm_id)

            # Add historical bunking relationships from previous years
            await self._add_historical_bunking_relationships(graph, session_cm_id)

        except Exception as e:
            logger.error(f"Error building social graph for session {session_cm_id}: {e}")

        return graph

    def _calculate_edge_weight(self, request: Any) -> float:
        """Calculate edge weight based on request properties"""
        base_weight = 1.0

        # Normalize request_type to string for comparison (handles both enum and raw string)
        rt = request.request_type.value if isinstance(request.request_type, RequestType) else request.request_type

        # Adjust by request type — ADR 8: use RequestType enum values
        if rt == RequestType.BUNK_WITH.value:
            base_weight = 1.0
        elif rt == RequestType.NOT_BUNK_WITH.value:
            base_weight = -0.5  # Negative relationships
        elif rt == RequestType.AGE_PREFERENCE.value:
            base_weight = 0.3  # Weak connection

        # Adjust by confidence
        confidence = getattr(request, "confidence_score", 0.5)
        base_weight *= confidence

        # Boost for reciprocal requests (checked later)
        if hasattr(request, "is_reciprocal") and request.is_reciprocal:
            base_weight *= 1.5

        return base_weight

    async def _add_informational_relationships(self, graph: nx.Graph, session_cm_id: int) -> None:
        """Add family and school relationships from expanded person data (informational only).

        Fields like household_id, school, and grade live on the persons table,
        not on attendees. We read them from the expanded person record.

        Current bunk grouping is intentionally skipped -- we are solving bunking
        assignments, so using existing bunk placement would be circular.
        Historical bunking is handled separately by _add_historical_bunking_relationships.
        """
        try:
            # Get all attendees for this year with person and session expanded
            filter_str = f"year = {self.year} && status = 'enrolled' && {LIVE_FILTER}"

            attendees = self.pb.collection("attendees").get_full_list(
                query_params={"filter": filter_str, "expand": "person,session"}
            )

            # Create lookup structures
            attendee_data: dict[int, Any] = {}
            families: dict[int, list[int]] = {}  # household_id -> [person_cm_ids]
            schools: dict[tuple[str, int | None], list[int]] = {}  # (school, grade) -> [person_cm_ids]

            for attendee in attendees:
                # Filter by session CM ID (check expanded session)
                session = get_session_from_expand(attendee)
                if not session or session.cm_id != session_cm_id:
                    continue

                # Get person from expanded record -- school, grade, household_id live here
                person = get_person_from_expand(attendee)
                if not person:
                    continue
                person_cm_id = person.cm_id
                attendee_data[person_cm_id] = attendee

                # Every child of the session is a node, with or without ties: the ranking reads "in this session" from it
                graph.add_node(person_cm_id)
                # Store gender on graph node for gender-aware filtering
                gender = getattr(person, "gender", None)
                if gender:
                    graph.nodes[person_cm_id]["gender"] = gender

                # Group by household (from expanded person)
                household_id = getattr(person, "household_id", None)
                if household_id:
                    if household_id not in families:
                        families[household_id] = []
                    families[household_id].append(person_cm_id)

                # Group by school and grade (from expanded person)
                school = getattr(person, "school", None)
                grade = getattr(person, "grade", None)
                if school and grade:
                    school_key = (school, grade)
                    if school_key not in schools:
                        schools[school_key] = []
                    schools[school_key].append(person_cm_id)

                # NOTE: Current bunk grouping intentionally skipped.
                # We are solving bunking, so using current bunk would be circular.
                # Historical bunking is handled by _add_historical_bunking_relationships.

            # Add sibling edges (strongest informational connection)
            for members in families.values():
                if len(members) > 1:
                    for i in range(len(members)):
                        for j in range(i + 1, len(members)):
                            self._add_informational_edge(
                                graph,
                                members[i],
                                members[j],
                                RelationshipType.SIBLING,
                                RELATIONSHIP_WEIGHTS[RelationshipType.SIBLING],
                            )

            # Add classmate edges (medium informational connection)
            for members in schools.values():
                if len(members) > 1:
                    for i in range(len(members)):
                        for j in range(i + 1, len(members)):
                            self._add_informational_edge(
                                graph,
                                members[i],
                                members[j],
                                RelationshipType.CLASSMATE,
                                RELATIONSHIP_WEIGHTS[RelationshipType.CLASSMATE],
                            )

        except Exception as e:
            logger.debug(f"Could not add informational relationships: {e}")

    async def _add_historical_bunking_relationships(self, graph: nx.Graph, session_cm_id: int) -> None:
        """Add historical bunking relationships from previous years using bunk_assignments table"""
        # Imported at call time, not module scope: `bunking.graph` imports
        # `bunking.satisfaction`, which imports this package's `core.models`,
        # so a top-level import here is a genuine cycle (it fails with
        # "cannot import name 'BucketCount' from partially initialized module
        # bunking.satisfaction"). A call-time import keeps ONE definition of
        # the eligible-session-type set instead of adding a fourth copy of it.
        from bunking.graph.social_graph_builder import LAST_YEAR_HISTORY_SESSION_TYPES  # noqa: PLC0415

        try:
            # Get all people in this session's graph
            if graph.number_of_nodes() == 0:
                return

            person_cm_ids = list(graph.nodes())

            # Query bunk_assignments for these people in previous years
            # Build filter in chunks to avoid overly long filter strings
            chunk_size = 25
            all_assignments = []

            # Only sessions that actually put children in a cabin can produce a
            # prior-year bunkmate. Without this predicate a Family Camp DAY
            # GROUP -- which typically holds several cabins' worth of people and is not a cabin at
            # all -- was scored as summer bunkmate history (#2425). The same
            # predicate, from the same constant, already guards the equivalent
            # query in `bunking/graph/social_graph_builder.py`; it was never
            # swept sideways into this file, which is what produced #2425,
            # #2426 and #2427 at once.
            #
            # `session` is a single-select relation (maxSelect=1), so
            # dot-notation reaches the related row's `session_type` directly --
            # the same pattern social_graph_builder uses.
            type_clause = " || ".join(
                f'session.session_type = "{pb_escape(t)}"' for t in LAST_YEAR_HISTORY_SESSION_TYPES
            )

            for chunk in batched(person_cm_ids, chunk_size, strict=False):
                person_filter = " || ".join([f"person.cm_id = {int(pid)}" for pid in chunk])
                filter_str = f"year < {self.year} && ({type_clause}) && ({person_filter})"

                assignments = self.pb.collection("bunk_assignments").get_full_list(
                    query_params={"filter": filter_str, "expand": "person,bunk,session"}
                )
                all_assignments.extend(assignments)

            # Group assignments by (year, bunk, session) to find who bunked
            # together. The session belongs in the key: a bunk is a BUILDING,
            # reused by successive sessions -- most of the bunks carrying a
            # 2025 assignment served more than one session -- so keying on
            # (year, bunk) alone paired children who occupied the same cabin in
            # different weeks and never met (#2425).
            year_bunk_members: dict[tuple[int, str, str], set[int]] = {}
            for assignment in all_assignments:
                expand = getattr(assignment, "expand", {}) or {}
                person_data = get_person_from_expand(assignment)
                bunk_data = expand.get("bunk")
                session_data = get_session_from_expand(assignment)

                if not person_data or not bunk_data or not session_data:
                    continue

                person_cm_id = getattr(person_data, "cm_id", None)
                bunk_id = getattr(bunk_data, "id", None)
                session_id = getattr(session_data, "id", None)
                year = getattr(assignment, "year", None)

                # A row whose session cannot be resolved cannot be scoped to a
                # week, so it is dropped rather than merged into the building.
                if person_cm_id and bunk_id and session_id and year:
                    key = (year, bunk_id, session_id)
                    if key not in year_bunk_members:
                        year_bunk_members[key] = set()
                    year_bunk_members[key].add(person_cm_id)

            # Create edges for historical bunkmates
            historical_edges = 0
            processed_pairs: set[tuple[int, int]] = set()

            # Most recent year first. `processed_pairs` below keeps exactly ONE
            # edge per pair, so for a pair that bunked together in more than one
            # year the FIRST key visited is the one whose `recency_weight`
            # survives. Iterating in dict order made that whichever key the
            # unsorted query happened to insert first -- so a pair's weight
            # could differ between runs, and the older year could beat the newer
            # one, contradicting the "more recent = stronger" rule below.
            for (year, _bunk_id, _session_id), members in sorted(
                year_bunk_members.items(), key=lambda item: item[0][0], reverse=True
            ):
                # Only consider members who are in the current session's graph
                graph_members = [m for m in members if m in graph]

                # Create edges between all pairs of bunkmates
                for i, person_id in enumerate(graph_members):
                    for bunkmate_id in graph_members[i + 1 :]:
                        # Avoid duplicate edges
                        pair: tuple[int, int] = (min(person_id, bunkmate_id), max(person_id, bunkmate_id))
                        if pair in processed_pairs:
                            continue
                        processed_pairs.add(pair)

                        # Weight based on recency (more recent = stronger)
                        years_ago = self.year - year
                        recency_weight = 1.0 / (1 + years_ago * 0.2)  # Decay by 20% per year

                        self._add_informational_edge(
                            graph,
                            person_id,
                            bunkmate_id,
                            RelationshipType.BUNKMATE,  # Historical bunkmate
                            RELATIONSHIP_WEIGHTS[RelationshipType.BUNKMATE] * recency_weight,
                        )
                        historical_edges += 1

            if historical_edges > 0:
                logger.info(f"Added {historical_edges} historical bunking edges for session {session_cm_id}")

        except Exception as e:
            logger.debug(f"Could not add historical bunking relationships: {e}")

    def _add_informational_edge(
        self, graph: nx.Graph, u: int, v: int, rel_type: RelationshipType, weight: float
    ) -> None:
        """Add or update an informational edge"""
        if graph.has_edge(u, v):
            # Update existing edge
            edge_data = graph[u][v]
            edge_data["weight"] += weight * 0.5  # Reduce weight when combining
            if "relationship_types" not in edge_data:
                edge_data["relationship_types"] = []
            if rel_type not in edge_data["relationship_types"]:
                edge_data["relationship_types"].append(rel_type)
        else:
            # Add new edge
            graph.add_edge(
                u, v, weight=weight, relationship_types=[rel_type], informational_only=True
            )  # These edges are just for signals

    def _calculate_metrics(self, session_cm_id: int) -> None:
        """Calculate graph metrics for a specific session"""
        graph = self.graphs.get(session_cm_id)
        if not graph:
            # Set empty stats so callers don't get KeyError
            self._stats[session_cm_id] = {
                "node_count": 0,
                "edge_count": 0,
                "density": 0.0,
                "components": 0,
                "average_degree": 0.0,
                "clustering_coefficient": 0.0,
            }
            return

        stats = {
            "node_count": graph.number_of_nodes(),
            "edge_count": graph.number_of_edges(),
            "density": nx.density(graph) if graph.number_of_nodes() > 0 else 0.0,
            "components": nx.number_connected_components(graph),
            "average_degree": 0.0,
            "clustering_coefficient": 0.0,
        }

        if stats["node_count"] > 0:
            degrees = [d for _, d in graph.degree()]
            stats["average_degree"] = sum(degrees) / len(degrees)

            # Only calculate clustering for smaller graphs
            if stats["node_count"] < 1000:
                stats["clustering_coefficient"] = nx.average_clustering(graph)

        self._stats[session_cm_id] = stats

    async def enhance_resolution(
        self,
        resolution: ResolutionResult,
        requester_cm_id: int,
        session_cm_id: int,
        asked_back_cm_ids: Collection[int] = (),
    ) -> ResolutionResult:
        """Enhance an ambiguous resolution using social graph analysis.

        Every candidate is ranked, the children of this session in front, and then the first ten are kept.

        Args:
            resolution: The ambiguous resolution result
            requester_cm_id: The person making the request
            session_cm_id: The session context
            asked_back_cm_ids: Children whose own settled requests name the requester, ranked first in their session

        Returns:
            Enhanced resolution result with social signals
        """
        if not resolution.is_ambiguous or not resolution.candidates:
            return resolution

        # Ensure graph is initialized
        await self.initialize()

        # Get the session-specific graph
        graph = self.graphs.get(session_cm_id)
        if not graph or requester_cm_id not in graph:
            logger.warning(f"Requester {requester_cm_id} not in session {session_cm_id} graph")
            return resolution

        # Analyze each candidate
        enhanced_candidates = []

        for candidate in resolution.candidates:  # cross-session candidates included (#866)
            social_signals = self.get_social_signals(requester_cm_id, candidate.cm_id, session_cm_id)

            # Create enhanced person with social metadata
            enhanced_person = Person(
                cm_id=candidate.cm_id,
                first_name=candidate.first_name,
                last_name=candidate.last_name,
                preferred_name=candidate.preferred_name,
                birth_date=candidate.birth_date,
                grade=candidate.grade,
                school=candidate.school,
                session_cm_id=candidate.session_cm_id,
                gender=candidate.gender,
                parent_names=candidate.parent_names,  # for the last-name check on the AI's pick; not sent to the AI
            )

            # Add social signals to metadata
            if not hasattr(enhanced_person, "metadata"):
                enhanced_person.metadata = {}
            enhanced_person.metadata.update(social_signals)
            enhanced_candidates.append(enhanced_person)

        # Gender-aware sorting: in non-AG sessions, same-gender candidates rank first
        requester_gender = graph.nodes[requester_cm_id].get("gender") if requester_cm_id in graph.nodes else None
        is_ag = self.session_types.get(session_cm_id) == "ag"

        def _sort_key(p: Person) -> tuple[bool, bool, int, int, int, float]:
            gender_penalty = 0
            if requester_gender and not is_ag and p.gender:
                gender_penalty = 0 if p.gender == requester_gender else 1
            return (
                p.cm_id not in graph,
                p.cm_id not in asked_back_cm_ids,
                gender_penalty,
                p.metadata.get("social_distance", 999),
                -p.metadata.get("mutual_connections", 0),
                -p.metadata.get("relationship_strength", 0),
            )

        enhanced_candidates.sort(key=_sort_key)

        # Update resolution with enhanced candidates
        resolution.candidates = enhanced_candidates[:MAX_CANDIDATES]

        # Add enhancement metadata
        if not resolution.metadata:
            resolution.metadata = {}
        resolution.metadata["social_graph_enhanced"] = True
        resolution.metadata["graph_metrics"] = {
            "requester_degree": graph.degree(requester_cm_id),
            "requester_clustering": nx.clustering(graph, requester_cm_id),
            "component_size": len(nx.node_connected_component(graph, requester_cm_id)),
        }

        return resolution

    def get_social_signals(self, requester_cm_id: int, target_cm_id: int, session_cm_id: int) -> dict[str, Any]:
        """Get social signals between two people in a specific session.

        Args:
            requester_cm_id: The person making the request
            target_cm_id: The person being requested
            session_cm_id: The session context

        Returns:
            Dictionary with social signals
        """
        graph = self.graphs.get(session_cm_id)
        if not graph:
            return self._default_signals()

        signals = {
            "in_ego_network": False,
            "social_distance": 999,
            "mutual_connections": 0,
            "network_density": 0.0,
            "ego_network_size": 0,
            "relationship_strength": 0.0,
            "in_same_component": False,
            "found_by": "social_graph_analysis",
        }

        # Check if both nodes exist in this session's graph
        if requester_cm_id not in graph or target_cm_id not in graph:
            return signals

        # Get ego network
        ego_network = self._get_ego_network(requester_cm_id, session_cm_id)
        signals["ego_network_size"] = len(ego_network)
        signals["in_ego_network"] = target_cm_id in ego_network

        # Check component membership
        requester_component = nx.node_connected_component(graph, requester_cm_id)
        target_component = nx.node_connected_component(graph, target_cm_id)
        if requester_component == target_component:
            signals["in_same_component"] = True

        # Calculate shortest path (social distance)
        try:
            distance = self._get_shortest_path_length(requester_cm_id, target_cm_id, session_cm_id)
            signals["social_distance"] = distance
        except nx.NetworkXNoPath:
            pass

        # Count mutual connections
        requester_neighbors = set(graph.neighbors(requester_cm_id))
        target_neighbors = set(graph.neighbors(target_cm_id))
        mutual = requester_neighbors & target_neighbors
        signals["mutual_connections"] = len(mutual)

        # Calculate local network density
        if len(ego_network) > 1:
            ego_subgraph = graph.subgraph(ego_network | {requester_cm_id})
            signals["network_density"] = nx.density(ego_subgraph)

        # Direct connection strength and relationship types
        if graph.has_edge(requester_cm_id, target_cm_id):
            edge_data = graph[requester_cm_id][target_cm_id]
            signals["relationship_strength"] = edge_data.get("weight", 1.0)
            signals["social_distance"] = 1

            # Include relationship types for transparency
            rel_types = edge_data.get("relationship_types", [])
            signals["relationship_types"] = [rt.value if hasattr(rt, "value") else str(rt) for rt in rel_types]
            signals["informational_only"] = edge_data.get("informational_only", False)

        return signals

    def _get_ego_network(self, node: int, session_cm_id: int, radius: int = 1) -> set[int]:
        """Get cached ego network for a node in a specific session"""
        graph = self.graphs.get(session_cm_id)
        if not graph or node not in graph:
            return set()

        cache_key = node  # Simplified cache key using just node
        if cache_key not in self._ego_networks:
            ego_graph = nx.ego_graph(graph, node, radius=radius)
            self._ego_networks[cache_key] = ego_graph
        ego_nodes: set[int] = set(self._ego_networks[cache_key].nodes()) - {node}
        return ego_nodes

    def _get_shortest_path_length(self, source: int, target: int, session_cm_id: int) -> int:
        """Get cached shortest path length in a specific session"""
        graph = self.graphs.get(session_cm_id)
        if not graph:
            raise nx.NetworkXNoPath("No graph for session")

        cache_key: tuple[int, int] = (min(source, target), max(source, target))
        if cache_key not in self._shortest_paths:
            path_length: int = nx.shortest_path_length(graph, source, target)
            self._shortest_paths[cache_key] = path_length
        result = self._shortest_paths[cache_key]
        if result is None:
            raise nx.NetworkXNoPath("No path found")
        return result

    def _default_signals(self) -> dict[str, Any]:
        """Default signals when no graph is available"""
        return {
            "in_ego_network": False,
            "social_distance": 999,
            "mutual_connections": 0,
            "network_density": 0.0,
            "ego_network_size": 0,
            "relationship_strength": 0.0,
            "in_same_component": False,
            "found_by": "no_graph",
        }

    # =========================================================================
    # Phase 2.5 Smart Resolution Methods
    # =========================================================================

    def calculate_social_score(
        self,
        requester_cm_id: int,
        candidate_cm_id: int,
        session_cm_id: int,
        config: dict[str, Any],
        has_mutual_request: bool = False,
    ) -> float:
        """Calculate social connection score between requester and candidate.

        Scoring formula:
        - mutual_request_bonus: +10 if has mutual request
        - common_friends_weight: +1.0 per common friend
        - historical_bunking_weight: +0.8 if bunked together before

        Args:
            requester_cm_id: The person making the request
            candidate_cm_id: The candidate being evaluated
            session_cm_id: The session context
            config: Configuration with scoring weights
            has_mutual_request: Whether mutual request exists (hybrid detection)

        Returns:
            Social connection score (0.0 = no connection, higher = stronger)
        """
        score = 0.0

        # Mutual request bonus (hybrid: provided by caller, from the batch or a DB query)
        if has_mutual_request:
            score += config.get("mutual_request_bonus", 10)

        # Get graph for session
        graph = self.graphs.get(session_cm_id)
        if not graph:
            return score

        # Both must be in graph
        if requester_cm_id not in graph or candidate_cm_id not in graph:
            return score

        # Common friends bonus
        requester_neighbors = set(graph.neighbors(requester_cm_id))
        candidate_neighbors = set(graph.neighbors(candidate_cm_id))
        common_friends = requester_neighbors & candidate_neighbors
        common_friends_weight = config.get("common_friends_weight", 1.0)
        score += len(common_friends) * common_friends_weight

        # Historical bunking bonus (check for BUNKMATE relationship type)
        if graph.has_edge(requester_cm_id, candidate_cm_id):
            edge_data = graph[requester_cm_id][candidate_cm_id]
            relationship_types = edge_data.get("relationship_types", [])

            # Check if any relationship is BUNKMATE (historical)
            for rel_type in relationship_types:
                if rel_type == RelationshipType.BUNKMATE:
                    historical_weight = config.get("historical_bunking_weight", 0.8)
                    score += historical_weight
                    break

        final_social_score: float = score
        return final_social_score

    def calculate_confidence_from_score(
        self,
        score: float,
        config: dict[str, Any],
    ) -> float:
        """Convert social score to confidence value.

        Formula: 0.6 + (min(score/20, 1.0) * connection_score_weight * 0.4)
        - Base confidence: 0.6
        - Max additional: 0.4 * connection_score_weight
        - Max total (with default weight 0.7): 0.6 + 0.28 = 0.88

        Args:
            score: The social connection score
            config: Configuration with connection_score_weight

        Returns:
            Confidence value between 0.6 and ~0.88
        """
        connection_score_weight = config.get("connection_score_weight", 0.7)

        # Normalize score to 0-1 range (max out at score of 20)
        normalized = min(score / 20.0, 1.0)

        # Calculate confidence: base + (normalized * weight * max_additional)
        confidence: float = 0.6 + (normalized * connection_score_weight * 0.4)

        return confidence

    def smart_resolve_candidates(
        self,
        name: str,
        candidates: list[Person],
        requester_cm_id: int,
        session_cm_id: int,
        config: dict[str, Any],
        mutual_request_cm_ids: set[int],
        requester_gender: str | None = None,
        is_ag_session: bool = False,
        asked_back_cm_ids: Collection[int] = (),
    ) -> tuple[tuple[int, float, str] | None, list[Person]]:
        """Attempt to auto-resolve ambiguous candidates using social signals.

        Auto-resolves when:
        1. Best candidate has score_diff >= significant_connection_threshold (5)
        2. Best score >= min_connections_for_auto_resolve (3)
        3. Confidence >= min_confidence_for_auto_resolve (0.85)

        Architecture: Option 2 (Hybrid)
        - mutual_request_cm_ids provided by caller (from the batch + DB query)
        - Graph stays pure (informational relationships only)

        PARITY FIX: Always returns ranked candidates so Phase 3 gets TOP 5 by
        social score instead of arbitrary DB order. Fixes the "5-candidate limit"
        gap in MONOLITH_PARITY_TRACKER.md Section 4.

        Args:
            name: The name being resolved
            candidates: List of candidate Person objects
            requester_cm_id: The person making the request
            session_cm_id: The session context
            config: Smart resolution configuration
            mutual_request_cm_ids: Set of candidate cm_ids that have mutual requests
            requester_gender: Requester's gender ("M"/"F"/"Other") for gender-aware scoring
            is_ag_session: True if this is an all-gender session (skip gender filtering)
            asked_back_cm_ids: Children whose own settled requests name the requester. They go first in their
                session on the list; no score, so asking back never settles a name without review

        Returns:
            Tuple of:
            - auto_result: (resolved_cm_id, confidence, method) if auto-resolved, else None
            - ranked_candidates: All candidates, this session's first, then who asked back, then by social score
        """
        # Check if enabled
        if not config.get("enabled", True):
            return (None, candidates)

        # Need at least 1 candidate
        if not candidates:
            return (None, [])

        # Calculate scores for each candidate
        scores: dict[int, float] = {}
        for candidate in candidates:
            has_mutual = candidate.cm_id in mutual_request_cm_ids
            score = self.calculate_social_score(
                requester_cm_id=requester_cm_id,
                candidate_cm_id=candidate.cm_id,
                session_cm_id=session_cm_id,
                config=config,
                has_mutual_request=has_mutual,
            )
            # Gender-aware scoring: same-gender bonus / cross-gender penalty (non-AG only)
            if requester_gender and not is_ag_session and candidate.gender:
                if candidate.gender == requester_gender:
                    score += 2.0
                else:
                    score -= 5.0
            scores[candidate.cm_id] = score

        # Find best and second-best scores
        sorted_candidates = sorted(candidates, key=lambda c: scores.get(c.cm_id, 0), reverse=True)
        best_candidate = sorted_candidates[0]
        best_score = scores.get(best_candidate.cm_id, 0)

        # Get second-best score for comparison
        second_best_score = 0.0
        if len(sorted_candidates) > 1:
            second_best_score = scores.get(sorted_candidates[1].cm_id, 0)

        score_diff = best_score - second_best_score

        # Check thresholds
        threshold = config.get("significant_connection_threshold", 5)
        min_connections = config.get("min_connections_for_auto_resolve", 3)
        min_confidence = config.get("min_confidence_for_auto_resolve", 0.85)

        # Calculate confidence from score
        confidence = self.calculate_confidence_from_score(best_score, config)

        # Auto-resolve if all conditions met
        if score_diff >= threshold and best_score >= min_connections and confidence >= min_confidence:
            logger.info(
                f"Smart resolution auto-resolved a target named by requester {requester_cm_id} "
                f"to {best_candidate.cm_id} "
                f"(score={best_score:.1f}, diff={score_diff:.1f}, conf={confidence:.2f})"
            )
            return ((best_candidate.cm_id, confidence, "social_graph_auto"), sorted_candidates)

        # Can't auto-resolve - needs AI disambiguation
        # But still return ranked candidates so Phase 3 gets them by relevance, this session's in front
        logger.debug(
            f"Smart resolution skipped for '{name}': "
            f"score={best_score:.1f}, diff={score_diff:.1f}, conf={confidence:.2f} "
            f"(needs: diff>={threshold}, score>={min_connections}, conf>={min_confidence})"
        )
        graph = self.graphs.get(session_cm_id) or ()
        return (None, sorted(sorted_candidates, key=lambda c: (c.cm_id not in graph, c.cm_id not in asked_back_cm_ids)))
