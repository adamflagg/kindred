// The names in a cabin's graph, laid out by the real Cytoscape and its real layout. jsdom has no canvas to measure text
// with, so a stand-in calls every letter 7px wide; the rest of the drawing is swallowed.
import cytoscape from 'cytoscape'
// @ts-expect-error - No types available for cytoscape-fcose
import fcose from 'cytoscape-fcose'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import {
  buildBunkFcoseLayoutOptions,
  buildBunkGraphElements,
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
