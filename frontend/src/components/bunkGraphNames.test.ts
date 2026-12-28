// The names in a cabin's graph, laid out by the real Cytoscape and its real layout. jsdom has no canvas to measure text
// with, so a stand-in calls every letter 7px wide; the rest of the drawing is swallowed.
import cytoscape from 'cytoscape'
// @ts-expect-error - No types available for cytoscape-fcose
import fcose from 'cytoscape-fcose'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import {
  BUNK_GRAPH_ZOOM,
  buildBunkFcoseLayoutOptions,
  buildBunkGraphElements,
  fitBesideLegend,
  getBunkCytoscapeStyles,
} from './bunkGraphStyles'

cytoscape.use(fcose)

const NAMES = [
  'Esperanza Palomino',
  'Santiago Bjornstad',
  'Lucinda Santangelo',
  'Walter Ravenscroft',
  'Quentin Wickersham',
  'Renata Fairweather',
  'Ursula Bellweather',
  'Giovanni Hovsepian',
  'Anneke Nightingale',
  'Rosalind Zabriskie',
  'Zaynab Stonecipher',
  'Imogen Chakraborty',
]
const camper = (name: string, i: number) => ({
  id: i + 1,
  name,
  grade: 5 + (i % 2),
  last_year_session: 'Session 2',
  last_year_session_type: 'main',
  last_year_bunk: 'B-1',
})
const asks = (source: number, target: number) => ({
  source,
  target,
  weight: 1,
  edge_type: 'request',
  reciprocal: false,
  request_type: 'bunk_with',
})

beforeEach(() => {
  const context: unknown = new Proxy(
    { measureText: (text: string) => ({ width: text.length * 7 }) },
    { get: (known, key) => Reflect.get(known, key) ?? (() => context), set: () => true }
  )
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as never)
})
afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

const NAME_ONLY = {
  includeNodes: false,
  includeEdges: false,
  includeOverlays: false,
  includeLabels: true,
}
const DOT_ONLY = { includeEdges: false, includeOverlays: false, includeLabels: false }

/** Every camper whose name lies over another's name or dot. */
function covered(edges: Array<ReturnType<typeof asks>>) {
  const container = document.createElement('div')
  const cy = cytoscape({ container, layout: { name: 'preset' }, style: getBunkCytoscapeStyles() })
  cy.add(buildBunkGraphElements({ nodes: NAMES.map(camper), edges }, true))
  cy.layout(buildBunkFcoseLayoutOptions() as unknown as cytoscape.LayoutOptions).run()
  const boxes = cy.nodes().map((n) => ({
    who: String(n.data('fullName')),
    name: n.boundingBox(NAME_ONLY),
    dot: n.boundingBox(DOT_ONLY),
  }))
  cy.destroy()
  const over = (a: cytoscape.BoundingBox12, b: cytoscape.BoundingBox12) =>
    Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1) > 1 &&
    Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1) > 1
  expect(boxes[0]?.name.w).toBeGreaterThan(80)
  return boxes.filter((a) =>
    boxes.some((b) => a !== b && (over(a.name, b.name) || over(a.name, b.dot)))
  )
}

it.each([
  ['nobody is joined to anybody', []],
  ['a few are joined', [asks(1, 2), asks(2, 3), asks(4, 5), asks(6, 7)]],
  ['one is joined to many', [2, 3, 4, 5, 6, 7].map((n) => asks(1, n))],
])('no name lies over another when %s', (_when, edges) => {
  // The layout starts from a random spot each time.
  for (let i = 0; i < 10; i++) expect(covered(edges).map((c) => c.who)).toEqual([])
})

/** The graph in a window of 900 by 600 or narrower, its legend in the bottom left corner. */
function fitted(places: Array<[number, number]>, legendWidth = 200, windowWidth = 900) {
  const sized = (sizes: Record<string, number>) => {
    const box = document.createElement('div')
    box.style.padding = '0px'
    document.body.append(box) // jsdom answers '' for the padding of a box that is on no page
    for (const [side, value] of Object.entries(sizes)) Object.defineProperty(box, side, { value })
    return box
  }
  const cy = cytoscape({
    container: sized({ clientWidth: windowWidth, clientHeight: 600 }),
    layout: { name: 'preset' },
    style: getBunkCytoscapeStyles(),
    ...BUNK_GRAPH_ZOOM,
  })
  cy.add(buildBunkGraphElements({ nodes: NAMES.slice(0, 4).map(camper), edges: [] }, true))
  cy.nodes().forEach((n, i) => {
    const [x = 0, y = 0] = places[i] ?? []
    n.position({ x, y })
  })
  const legend = sized({
    offsetLeft: 8,
    offsetTop: 340,
    offsetWidth: legendWidth,
    offsetHeight: legendWidth && 250,
  })
  fitBesideLegend(cy, legend)
  const boxes = cy.nodes().map((n) => n.renderedBoundingBox({ includeOverlays: false }))
  const view = { zoom: cy.zoom(), pan: { ...cy.pan() } }
  cy.fit(undefined, 30)
  const plain = { zoom: cy.zoom(), pan: { ...cy.pan() } }
  cy.destroy()
  return { boxes, view, plain }
}
const WIDE: Array<[number, number]> = [
  [0, 0],
  [900, 0],
  [0, 500],
  [900, 500],
]

it('keeps every camper and name clear of the legend, inside the window', () => {
  for (const box of fitted(WIDE).boxes) {
    expect(box.x1 >= 208 || box.y2 <= 340).toBe(true)
    expect(Math.min(box.x1, box.y1)).toBeGreaterThanOrEqual(0)
    expect(box.x2).toBeLessThanOrEqual(900)
    expect(box.y2).toBeLessThanOrEqual(600)
  }
})

it.each([
  ['nobody is under the legend', [...WIDE.slice(0, 2), WIDE[3] ?? [0, 0], [450, 500]], 200],
  ['the legend is closed', WIDE, 0],
] satisfies Array<[string, Array<[number, number]>, number]>)(
  'uses the whole window when %s',
  (_when, places, legendWidth) => {
    const { view, plain } = fitted(places, legendWidth)
    expect(view).toEqual(plain)
  }
)

it('leaves the graph as it is when there is no room for it beside the legend', () => {
  const { boxes, view, plain } = fitted(WIDE, 200, 380)
  expect(view).toEqual(plain)
  for (const box of boxes) expect(box.x2).toBeLessThanOrEqual(380)
})

it('can zoom out far enough to show a cabin with a friend in another cabin for every camper', () => {
  const friends = NAMES.map((name, i) => camper(name, 100 + i))
  const cy = cytoscape({
    container: document.createElement('div'),
    layout: { name: 'preset' },
    style: getBunkCytoscapeStyles(),
  })
  cy.add(
    buildBunkGraphElements(
      {
        nodes: NAMES.map(camper),
        edges: [asks(1, 2), asks(2, 3), asks(4, 5), asks(6, 7)],
        cross_scope_nodes: friends,
        cross_scope_edges: friends.map((friend, i) => ({
          ...asks(i + 1, friend.id),
          edge_type: 'request' as const,
          cross_scope: true as const,
          confidence: null,
        })),
      },
      true
    )
  )
  cy.layout(buildBunkFcoseLayoutOptions() as unknown as cytoscape.LayoutOptions).run()
  const graph = cy.elements().boundingBox()
  cy.destroy()
  // The graph's own room on a laptop: 70% of a window 800 high, less the margin above and below.
  expect(500 / graph.h).toBeGreaterThan(BUNK_GRAPH_ZOOM.minZoom)
})
