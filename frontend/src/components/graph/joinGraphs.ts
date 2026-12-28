import type { GraphData, GraphNode } from '../../types/graph'

/** What the session graph draws: a graph without the figures that belong to one session alone. */
export type DrawnGraph = Pick<
  GraphData,
  'nodes' | 'edges' | 'warnings' | 'cross_scope_nodes' | 'cross_scope_edges'
>

const lineKey = (edge: {
  source: number
  target: number
  edge_type: string
  request_type?: string | null
}) => [edge.source, edge.target, edge.edge_type, edge.request_type ?? ''].join('|')

const once = <T>(items: readonly T[], key: (item: T) => string | number): T[] =>
  [...new Map(items.toReversed().map((item) => [key(item), item])).values()].toReversed()

/**
 * The graphs of several sessions, drawn as one. A session's all-gender cabins can belong to more than one session of
 * CampMinder's (one per grade range), and the server answers for one session at a time. Who is joined to whom is left as
 * the server said it. A camper of two sessions is one dot, in the cabin they have.
 */
export function joinGraphs(
  parts: ReadonlyArray<{ sessionCmId: number; graph: GraphData }>
): DrawnGraph {
  const [first, second] = parts
  if (first && !second) return first.graph

  const nodes = new Map<number, GraphNode>()
  for (const { sessionCmId, graph } of parts) {
    for (const node of graph.nodes) {
      if (nodes.get(node.id)?.bunk_cm_id || (nodes.has(node.id) && !node.bunk_cm_id)) continue
      nodes.set(node.id, { ...node, session_cm_id: sessionCmId })
    }
  }
  const graphs = parts.map((part) => part.graph)
  return {
    nodes: [...nodes.values()],
    edges: once(
      graphs.flatMap((graph) => graph.edges),
      lineKey
    ),
    cross_scope_nodes: once(
      graphs.flatMap((graph) => graph.cross_scope_nodes ?? []).filter((n) => !nodes.has(n.id)),
      (n) => n.id
    ),
    cross_scope_edges: once(
      graphs.flatMap((graph) => graph.cross_scope_edges ?? []),
      lineKey
    ),
    warnings: once(
      graphs.flatMap((graph) => graph.warnings ?? []),
      (words) => words
    ),
  }
}
