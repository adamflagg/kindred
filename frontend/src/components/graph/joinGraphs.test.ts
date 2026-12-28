import { describe, expect, it } from 'vitest'

import type { GraphData, GraphNode } from '../../types/graph'
import { joinGraphs } from './joinGraphs'

const camper = (id: number, bunk_cm_id: number | null = 903): GraphNode => ({
  id,
  name: `Camper ${id}`,
  grade: 6,
  bunk_cm_id,
  centrality: 0,
  clustering: 0,
  community: null,
})
const asks = (source: number, target: number, request_type = 'bunk_with') => ({
  source,
  target,
  weight: 1,
  edge_type: 'request',
  reciprocal: false,
  request_type,
})
const ghostLine = (source: number, target: number) => ({
  source,
  target,
  weight: 1,
  edge_type: 'request' as const,
  request_type: 'bunk_with',
  confidence: null,
  reciprocal: false,
  cross_scope: true as const,
})
const graph = (
  nodes: GraphNode[],
  edges: GraphData['edges'] = [],
  rest: Partial<GraphData> = {}
): GraphData => ({
  nodes,
  edges,
  metrics: { density: 0, average_clustering: 0, number_of_components: 1, average_degree: 0 },
  ...rest,
})

describe('joinGraphs', () => {
  it('hands a single graph on as it is', () => {
    const only = graph([camper(1)])
    expect(joinGraphs([{ sessionCmId: 2000001, graph: only }])).toBe(only)
  })

  it("draws every session's campers and lines, and adds no line between them", () => {
    const joined = joinGraphs([
      { sessionCmId: 2000001, graph: graph([camper(1), camper(2)], [asks(1, 2)]) },
      { sessionCmId: 2000002, graph: graph([camper(3, 904), camper(4, 904)], [asks(4, 3)]) },
    ])
    expect(joined.nodes.map((n) => [n.id, n.bunk_cm_id, n.session_cm_id])).toEqual([
      [1, 903, 2000001],
      [2, 903, 2000001],
      [3, 904, 2000002],
      [4, 904, 2000002],
    ])
    expect(joined.edges).toEqual([asks(1, 2), asks(4, 3)])
  })

  it('draws a camper of both sessions once, in the cabin they have, and a line of both once', () => {
    const joined = joinGraphs([
      { sessionCmId: 2000001, graph: graph([camper(1, null), camper(2)], [asks(1, 2)]) },
      {
        sessionCmId: 2000002,
        graph: graph([camper(1, 904), camper(2, 904)], [asks(1, 2), asks(1, 2, 'not_bunk_with')]),
      },
    ])
    expect(joined.nodes.map((n) => [n.id, n.bunk_cm_id])).toEqual([
      [1, 904],
      [2, 903],
    ])
    expect(joined.edges).toEqual([asks(1, 2), asks(1, 2, 'not_bunk_with')])
  })

  it('keeps the ghosts of both, except one who is drawn in full', () => {
    const joined = joinGraphs([
      {
        sessionCmId: 2000001,
        graph: graph([camper(1)], [], {
          cross_scope_nodes: [camper(3, 905), camper(5, 905)],
          cross_scope_edges: [ghostLine(1, 3), ghostLine(1, 5)],
        }),
      },
      { sessionCmId: 2000002, graph: graph([camper(3, 904)]) },
    ])
    expect(joined.cross_scope_nodes?.map((n) => [n.id, n.session_cm_id])).toEqual([[5, 2000001]])
    expect(joined.cross_scope_edges).toEqual([ghostLine(1, 3), ghostLine(1, 5)])
  })

  it('passes on what the server says about an empty session', () => {
    const joined = joinGraphs([
      { sessionCmId: 2000001, graph: graph([], [], { warnings: ['No bunk requests found.'] }) },
      { sessionCmId: 2000002, graph: graph([], [], { warnings: ['No bunk requests found.'] }) },
    ])
    expect(joined.warnings).toEqual(['No bunk requests found.'])
  })

  it.each([
    ['one session has no requests', ['No bunk requests found.'], [camper(3)], true],
    ["one session's cabins are not chosen", [], [camper(3)], false],
    ['no session has requests', ['No bunk requests found.'], [], false],
  ])('marks a graph with a session left out when %s', (_when, warnings, others, leftOut) => {
    const joined = joinGraphs([
      { sessionCmId: 2000001, graph: graph([], [], { warnings }) },
      { sessionCmId: 2000002, graph: graph(others) },
    ])
    expect(joined.session_left_out).toBe(leftOut)
  })
})
