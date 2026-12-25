"""The lines a graph edge stands for.

Both graphs are simple directed graphs, because density, degree and clustering count neighbours and NetworkX's
clustering does not take a multigraph. So an edge says only that one camper asked about another, and carries every
request behind it in ``request_rows``: a family's "bunk with" and a staff "not bunk with" about the same friend are
one edge and two lines. The session graph, the cabin graph and the cross-scope edges all draw from here.
"""

from dataclasses import dataclass
from typing import Any

import networkx as nx


@dataclass(frozen=True)
class RequestLine:
    """One line to draw: every request of one type along one edge."""

    request_type: str | None
    weight: float
    confidence: float | None
    reciprocal: bool


def edge_request_rows(edge: dict[str, Any]) -> list[dict[str, Any]]:
    """The requests an edge carries, each with its own type, source and requester. An edge without the list is one."""
    return edge.get("request_rows") or [edge]


def request_lines(graph: nx.DiGraph, source: int, target: int) -> list[RequestLine]:
    """One line per request type on the edge, as sure as its surest request."""
    by_type: dict[str | None, list[dict[str, Any]]] = {}
    for row in edge_request_rows(graph.edges[source, target]):
        by_type.setdefault(row.get("request_type"), []).append(row)

    lines = []
    for request_type, rows in by_type.items():
        surest = max(rows, key=lambda row: row.get("confidence") or 0.0)
        lines.append(
            RequestLine(
                request_type=request_type,
                weight=surest.get("weight", 1.0),
                confidence=surest.get("confidence"),
                reciprocal=_is_mutual(graph, source, target, request_type, rows),
            )
        )
    return lines


def _is_mutual(
    graph: nx.DiGraph, source: int, target: int, request_type: str | None, rows: list[dict[str, Any]]
) -> bool:
    """Whether the target asks the same of the source: a keep-apart does not answer a wish.

    The cabin graph folds both halves of a mutual pair onto one edge; the session graph keeps an edge each way.
    """
    if any(row.get("requester_id") == target for row in rows):
        return True
    if not graph.has_edge(target, source):
        return False
    return any(row.get("request_type") == request_type for row in edge_request_rows(graph.edges[target, source]))
