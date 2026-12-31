/**
 * Tests for bunk graph style helpers.
 *
 * These helpers were extracted from BunkSocialGraphModal so their behavior
 * (binary connection coloring, light/dark grade pairing, first-year badge)
 * can be exercised without standing up cytoscape.
 */
import cytoscape from 'cytoscape'
import { describe, expect, it } from 'vitest'
import {
  buildBunkFcoseLayoutOptions,
  buildBunkGraphElements,
  countWithoutConnections,
  BUNK_NODE_COLORS,
  FIRST_YEAR_RING_COLOR,
  FIRST_YEAR_RING_WIDTH,
  getBunkCytoscapeStyles,
  getBunkGradeColors,
  getNodeColor,
} from './bunkGraphStyles'
import { EDGE_COLORS } from './graph/constants'

function fakeEle(data: Record<string, unknown>): { data: (key: string) => unknown } {
  return { data: (key: string) => data[key] }
}

function findEdgeStyle(
  styles: ReturnType<typeof getBunkCytoscapeStyles>,
  selector: string
): Record<string, unknown> | undefined {
  const entry = styles.find((s) => s.selector === selector)
  return entry?.style as Record<string, unknown> | undefined
}

describe('getNodeColor', () => {
  it('returns the no-connections red for an isolated node', () => {
    expect(getNodeColor(0)).toBe(BUNK_NODE_COLORS.noConnections)
  })

  it('returns the connected green for any positive degree', () => {
    expect(getNodeColor(1)).toBe(BUNK_NODE_COLORS.hasConnections)
    expect(getNodeColor(2)).toBe(BUNK_NODE_COLORS.hasConnections)
    expect(getNodeColor(7)).toBe(BUNK_NODE_COLORS.hasConnections)
  })

  it('uses only two colors — red and green, no yellow tier', () => {
    const palette = new Set<string>()
    for (let degree = 0; degree <= 10; degree++) {
      palette.add(getNodeColor(degree))
    }
    expect(palette.size).toBe(2)
    expect(palette.has(BUNK_NODE_COLORS.noConnections)).toBe(true)
    expect(palette.has(BUNK_NODE_COLORS.hasConnections)).toBe(true)
  })
})

describe('getBunkGradeColors', () => {
  it('returns an empty mapping when no grades are present', () => {
    expect(getBunkGradeColors([])).toEqual({})
  })

  it('uses the lighter end of the scale for a single grade', () => {
    const colors = getBunkGradeColors([4])
    expect(colors[4]).toBe(BUNK_NODE_COLORS.gradeLight)
  })

  it('maps youngest to light and oldest to dark for a 2-grade bunk', () => {
    const colors = getBunkGradeColors([3, 5])
    expect(colors[3]).toBe(BUNK_NODE_COLORS.gradeLight)
    expect(colors[5]).toBe(BUNK_NODE_COLORS.gradeDark)
  })

  it('walks light → mid → dark for a 3-grade bunk', () => {
    const colors = getBunkGradeColors([2, 3, 4])
    expect(colors[2]).toBe(BUNK_NODE_COLORS.gradeLight)
    expect(colors[3]).toBe(BUNK_NODE_COLORS.gradeMid)
    expect(colors[4]).toBe(BUNK_NODE_COLORS.gradeDark)
  })

  it('does not use raw blue (#3498db) or raw red (#e74c3c) for grade hues', () => {
    const colors = getBunkGradeColors([2, 3, 4])
    const values = Object.values(colors)
    expect(values).not.toContain('#3498db')
    expect(values).not.toContain('#e74c3c')
  })

  it('sorts grades before assigning so input order does not matter', () => {
    const ascending = getBunkGradeColors([3, 5])
    const descending = getBunkGradeColors([5, 3])
    expect(ascending).toEqual(descending)
  })
})

describe('buildBunkGraphElements grade coloring', () => {
  it('colors a grade-0 camper from the grade ramp, not the missing-grade gray', () => {
    // Grade 0 is a real (youngest) grade. A truthy `node.grade ? …` check would
    // misclassify it as "no grade" and fall back to gray (#666666).
    const elements = buildBunkGraphElements(
      { nodes: [{ id: 101, name: 'Emma Johnson', grade: 0 }], edges: [] },
      false,
      2027,
      () => 0.5
    )
    const node = elements.find((e) => e.data?.id === 'node-101')
    expect(node?.data?.['gradeColor']).toBe(getBunkGradeColors([0])[0])
    expect(node?.data?.['gradeColor']).not.toBe('#666666')
  })
})

describe('buildBunkGraphElements multi (mixed-type conflict pairs)', () => {
  const nodes = [
    { id: 1, name: 'Emma Johnson', grade: 4 },
    { id: 2, name: 'Liam Garcia', grade: 4 },
  ]

  it('flags both edges of a mixed-type opposing pair so the stylesheet curves them', () => {
    // Backend buckets by (pair, request_type), so an A→B bunk_with paired with
    // B→A not_bunk_with ships as TWO directed edges. As straight edges they'd
    // overlap on one line; multi splays them onto opposing beziers.
    const elements = buildBunkGraphElements(
      {
        nodes,
        edges: [
          {
            source: 1,
            target: 2,
            weight: 1,
            edge_type: 'request',
            reciprocal: false,
            request_type: 'bunk_with',
          },
          {
            source: 2,
            target: 1,
            weight: 1,
            edge_type: 'request',
            reciprocal: false,
            request_type: 'not_bunk_with',
          },
        ],
      },
      false,
      2027,
      () => 0.5
    )
    const edges = elements.filter((e) => e.group === 'edges')
    expect(edges).toHaveLength(2)
    expect(edges.every((e) => e.data?.['multi'] === true)).toBe(true)
  })

  it('does not flag a single one-way edge as multi', () => {
    const elements = buildBunkGraphElements(
      {
        nodes,
        edges: [
          {
            source: 1,
            target: 2,
            weight: 1,
            edge_type: 'request',
            reciprocal: false,
            request_type: 'bunk_with',
          },
        ],
      },
      false,
      2027,
      () => 0.5
    )
    const edge = elements.find((e) => e.group === 'edges')
    expect(edge?.data?.['multi']).toBeUndefined()
  })

  it('does not flag a backend-collapsed reciprocal edge as multi', () => {
    // Same-type mutual pairs are collapsed to one reciprocal edge upstream —
    // that single edge must stay straight/solid, not curved.
    const elements = buildBunkGraphElements(
      {
        nodes,
        edges: [
          {
            source: 1,
            target: 2,
            weight: 1,
            edge_type: 'request',
            reciprocal: true,
            request_type: 'bunk_with',
          },
        ],
      },
      false,
      2027,
      () => 0.5
    )
    const edge = elements.find((e) => e.group === 'edges')
    expect(edge?.data?.['multi']).toBeUndefined()
  })

  it('does not flag a same-type pair as multi (curving is only for bunk_with vs not_bunk_with)', () => {
    // multi must be type-aware: two edges between a pair only splay onto beziers
    // when they're a genuine bunk_with-vs-not_bunk_with conflict. Two same-type
    // edges (or a request edge sitting next to a non-request edge) must NOT
    // curve — that's what produced the spurious bezier on sibling pairs.
    const elements = buildBunkGraphElements(
      {
        nodes,
        edges: [
          {
            source: 1,
            target: 2,
            weight: 1,
            edge_type: 'request',
            reciprocal: false,
            request_type: 'bunk_with',
          },
          {
            source: 2,
            target: 1,
            weight: 1,
            edge_type: 'request',
            reciprocal: false,
            request_type: 'bunk_with',
          },
        ],
      },
      false,
      2027,
      () => 0.5
    )
    const edges = elements.filter((e) => e.group === 'edges')
    expect(edges.every((e) => e.data?.['multi'] === undefined)).toBe(true)
  })

  it('flags mixed-type cross-scope pairs as multi too', () => {
    const elements = buildBunkGraphElements(
      {
        nodes: [{ id: 1, name: 'Emma Johnson', grade: 4 }],
        edges: [],
        cross_scope_nodes: [{ id: 9, name: 'Olivia Chen', grade: 4, bunk_name: 'Cabin 3' }],
        cross_scope_edges: [
          {
            source: 1,
            target: 9,
            weight: 1,
            edge_type: 'request',
            request_type: 'bunk_with',
            confidence: 0.8,
            reciprocal: false,
            cross_scope: true,
          },
          {
            source: 9,
            target: 1,
            weight: 1,
            edge_type: 'request',
            request_type: 'not_bunk_with',
            confidence: 0.8,
            reciprocal: false,
            cross_scope: true,
          },
        ],
      },
      true,
      2027,
      () => 0.5
    )
    const crossEdges = elements.filter(
      (e) => e.group === 'edges' && e.data?.['cross_scope'] === true
    )
    expect(crossEdges).toHaveLength(2)
    expect(crossEdges.every((e) => e.data?.['multi'] === true)).toBe(true)
  })
})

describe('a camper with two requests about the same other camper', () => {
  const line = (
    source: number,
    target: number,
    request_type: 'bunk_with' | 'not_bunk_with',
    reciprocal = false
  ) => ({
    source,
    target,
    weight: 1,
    edge_type: 'request' as const,
    reciprocal,
    request_type,
    confidence: 0.9,
  })
  const bows = (elements: ReturnType<typeof buildBunkGraphElements>) =>
    elements
      .filter((e) => e.group === 'edges')
      .map((e) => [e.data['source'], e.data['request_type'], e.data['bow_left'] ?? false])
  const nodes = [
    { id: 1, name: 'Priya Greenhalgh', grade: 4 },
    { id: 2, name: 'Greta Nakagawa', grade: 4 },
  ]

  it('bows two lines the same way to opposite sides, so neither hides the other', () => {
    const elements = buildBunkGraphElements(
      { nodes, edges: [line(1, 2, 'bunk_with', true), line(1, 2, 'not_bunk_with')] },
      false,
      2027,
      () => 0.5
    )
    expect(bows(elements)).toEqual([
      ['node-1', 'bunk_with', false],
      ['node-1', 'not_bunk_with', true],
    ])
  })

  it('keeps both halves of a mutual wish on one side of a keep-apart, across cabins', () => {
    const cross = [
      line(1, 9, 'bunk_with', true),
      line(1, 9, 'not_bunk_with'),
      line(9, 1, 'bunk_with', true),
    ].map((e) => ({ ...e, cross_scope: true as const }))
    const elements = buildBunkGraphElements(
      {
        nodes: [nodes[0]!],
        edges: [],
        cross_scope_nodes: [{ id: 9, name: 'Tamsin Kobayashi', grade: 4 }],
        cross_scope_edges: cross,
      },
      true,
      2027,
      () => 0.5
    )
    // The way back is measured from the other end, so bowing it left puts it on the same side.
    expect(bows(elements)).toEqual([
      ['node-1', 'bunk_with', false],
      ['node-1', 'not_bunk_with', true],
      ['node-9', 'bunk_with', true],
    ])
  })

  it('has a style for a line marked bow_left', () => {
    const style = findEdgeStyle(getBunkCytoscapeStyles(), 'edge[?bow_left]')
    expect(style?.['control-point-distances']).toEqual([-40])
  })
})

describe('getBunkCytoscapeStyles edge[?multi]', () => {
  it('splays multi-flagged edges onto unbundled-bezier curves (parity with session graph)', () => {
    const multiStyle = findEdgeStyle(getBunkCytoscapeStyles(), 'edge[?multi]')
    expect(multiStyle).toBeDefined()
    expect(multiStyle?.['curve-style']).toBe('unbundled-bezier')
    expect(multiStyle?.['control-point-distances']).toEqual([40])
    expect(multiStyle?.['control-point-weights']).toEqual([0.5])
  })
})

describe('buildBunkFcoseLayoutOptions', () => {
  it('lays out with fcose, animation off and self-fit off so the component frames once', () => {
    // fcose spreads a single bunk into a cleaner 2D arrangement than cola (which
    // tended to collapse sparse bunks toward a line). animate:false → the layout
    // paints once, already settled (no settle animation). fit:false → cy.fit() in
    // the modal's layoutstop is the sole framing authority.
    const opts = buildBunkFcoseLayoutOptions()
    expect(opts['name']).toBe('fcose')
    expect(opts['animate']).toBe(false)
    expect(opts['fit']).toBe(false)
  })

  it('packs disconnected components so unrelated sub-clusters do not look linked (#1640)', () => {
    // fcose's packComponents replaces cola's handleDisconnected/landscape-box
    // approach to keeping disconnected campers visually separate.
    expect(buildBunkFcoseLayoutOptions()['packComponents']).toBe(true)
  })

  it('defines positive node-separation, edge-length and repulsion knobs', () => {
    const opts = buildBunkFcoseLayoutOptions()
    expect(opts['nodeSeparation']).toBeGreaterThan(0)
    expect(opts['idealEdgeLength']).toBeGreaterThan(0)
    expect(opts['nodeRepulsion']).toBeGreaterThan(0)
  })

  // Room for the names was tried and turned down: it kept them apart, but spread the cabin out and opened it smaller.
  it('gives a camper the room of the dot only, so the names open at a readable size', () => {
    const opts = buildBunkFcoseLayoutOptions()
    expect(opts['nodeDimensionsIncludeLabels']).toBeUndefined()
    expect(opts['nodeRepulsion']).toBe(4500)
  })
})

describe('FIRST_YEAR_RING_COLOR', () => {
  it('is not the legacy purple ring (#9b59b6)', () => {
    expect(FIRST_YEAR_RING_COLOR.toLowerCase()).not.toBe('#9b59b6')
  })

  it('is a yellow/orange/amber hue (warm, high luminance)', () => {
    // Loosely: warm hue means R component meaningfully above B component.
    const hex = FIRST_YEAR_RING_COLOR.replace('#', '')
    const r = parseInt(hex.slice(0, 2), 16)
    const b = parseInt(hex.slice(4, 6), 16)
    expect(r).toBeGreaterThan(b + 80)
  })
})

describe('FIRST_YEAR_RING_WIDTH', () => {
  it('is thicker than the default node border so the ring reads as a marker', () => {
    expect(FIRST_YEAR_RING_WIDTH).toBeGreaterThanOrEqual(5)
  })
})

describe('getBunkCytoscapeStyles', () => {
  it('returns an array of style definitions including an edge selector', () => {
    const styles = getBunkCytoscapeStyles()
    expect(Array.isArray(styles)).toBe(true)
    expect(styles.find((s) => s.selector === 'edge')).toBeDefined()
  })

  it('renders not_bunk_with edges with the red line-color (parity with session graph)', () => {
    const edgeStyle = findEdgeStyle(getBunkCytoscapeStyles(), 'edge')
    expect(edgeStyle).toBeDefined()
    const lineColor = edgeStyle?.['line-color'] as (ele: ReturnType<typeof fakeEle>) => string
    expect(typeof lineColor).toBe('function')
    const ele = fakeEle({ edge_type: 'request', request_type: 'not_bunk_with' })
    expect(lineColor(ele)).toBe(EDGE_COLORS['not_bunk_with'])
  })

  it('renders not_bunk_with edges with the red target-arrow-color (parity with session graph)', () => {
    const edgeStyle = findEdgeStyle(getBunkCytoscapeStyles(), 'edge')
    const arrowColor = edgeStyle?.['target-arrow-color'] as (
      ele: ReturnType<typeof fakeEle>
    ) => string
    expect(typeof arrowColor).toBe('function')
    const ele = fakeEle({ edge_type: 'request', request_type: 'not_bunk_with' })
    expect(arrowColor(ele)).toBe(EDGE_COLORS['not_bunk_with'])
  })

  it('renders reciprocal not_bunk_with edges with the red source-arrow-color', () => {
    const reciprocalStyle = findEdgeStyle(getBunkCytoscapeStyles(), 'edge[?reciprocal]')
    expect(reciprocalStyle).toBeDefined()
    const sourceArrowColor = reciprocalStyle?.['source-arrow-color'] as (
      ele: ReturnType<typeof fakeEle>
    ) => string
    expect(typeof sourceArrowColor).toBe('function')
    const ele = fakeEle({ edge_type: 'request', request_type: 'not_bunk_with' })
    expect(sourceArrowColor(ele)).toBe(EDGE_COLORS['not_bunk_with'])
  })

  it('keeps bunk_with edges blue (line-color unchanged for positive requests)', () => {
    const edgeStyle = findEdgeStyle(getBunkCytoscapeStyles(), 'edge')
    const lineColor = edgeStyle?.['line-color'] as (ele: ReturnType<typeof fakeEle>) => string
    const ele = fakeEle({ edge_type: 'request', request_type: 'bunk_with' })
    expect(lineColor(ele)).toBe(EDGE_COLORS['request'])
  })
})

describe('countWithoutConnections', () => {
  const camper = (id: number) => ({ id, name: `Camper ${id}`, grade: 5 })
  const line = (source: number, target: number) => ({
    source,
    target,
    weight: 1,
    edge_type: 'request' as const,
    request_type: 'bunk_with',
    confidence: null,
    reciprocal: false,
  })
  // 1 and 2 are joined in the cabin, 3 only to camper 9 of another cabin, 4 to nobody.
  const data = {
    nodes: [1, 2, 3, 4].map(camper),
    edges: [{ ...line(1, 2), confidence: 0.9 }],
    cross_scope_nodes: [camper(9)],
    cross_scope_edges: [{ ...line(3, 9), cross_scope: true as const }],
  }
  const drawnRed = (showOthers: boolean) =>
    cytoscape({
      headless: true,
      styleEnabled: true,
      style: getBunkCytoscapeStyles(),
      elements: buildBunkGraphElements(data, showOthers, 2027),
    })
      .nodes()
      .filter((n) => n.style('background-color') === 'rgb(239,68,68)').length

  it.each([
    [true, 1],
    [false, 2],
  ])('counts the campers drawn red (other bunks shown: %s)', (showOthers, count) => {
    expect(drawnRed(showOthers)).toBe(count)
    expect(countWithoutConnections(data, showOthers)).toBe(count)
  })

  it('counts everybody in the cabin when there is no line at all', () => {
    expect(countWithoutConnections({ nodes: data.nodes, edges: [] }, true)).toBe(4)
  })
})
