// The names on a session's graph, on a first visit (the data arrives after the page) and on a return visit (it is
// already loaded), and the All / Boys / Girls / AG switch when the picked choice has nothing to draw. Cytoscape is the
// real one, headless with its styles on, so a label here is the label staff would see drawn.
import { screen, act, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Core, CytoscapeOptions } from 'cytoscape'
import { useReducer } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import SocialNetworkGraph from './SocialNetworkGraph'
import { renderCapture } from '../test/captureStateHarness'

const h = vi.hoisted(() => ({
  graphs: [] as unknown[],
  query: vi.fn(),
  agSessionCmIds: [] as number[],
  /** What the two small reads say beside their data: an error, and what Try again asks. */
  names: {} as Record<string, unknown>,
  groups: {} as Record<string, unknown>,
  agBunks: undefined as Record<number, string> | undefined,
  bunks: { 901: '', 902: '' },
}))

vi.mock('../hooks/useScopedGraphData', () => ({
  useScopedGraphData: (...args: unknown[]) => h.query(...args) as unknown,
}))
vi.mock('../hooks/useBunkNames', () => ({
  useBunkNames: (sessionCmIds: readonly number[]) => ({
    data: sessionCmIds.includes(1000002) ? h.agBunks : h.bunks,
    ...h.names,
  }),
}))
vi.mock('../hooks/useLinkedAgSessions', () => ({
  useLinkedAgSessions: () => ({ data: h.agSessionCmIds, ...h.groups }),
}))
vi.mock('./CamperDetailsPanel', () => ({
  default: ({ openedFromSessionCmId }: { openedFromSessionCmId?: number }) => (
    <div data-testid="camper-panel">{openedFromSessionCmId}</div>
  ),
}))
// The coloured cabin labels are page elements placed by measuring the screen, which jsdom cannot do.
vi.mock('./graph/bubbleRenderer', () => ({ drawBunkBubbles: vi.fn(), clearBubbles: vi.fn() }))
vi.mock('cytoscape', async (importOriginal) => {
  const real = (await importOriginal<{ default: (o: CytoscapeOptions) => Core }>()).default
  function cytoscape(options: CytoscapeOptions) {
    const offScreen = { ...options, headless: true, styleEnabled: true }
    delete offScreen.container
    const cy = real(offScreen)
    h.graphs.push(cy)
    return cy
  }
  cytoscape.use = () => {}
  cytoscape.prototype = { fcose: true, bubbleSets: true, svg: true }
  return { default: cytoscape }
})

/** Answers every layout job at once: each node in its own spot. */
class InstantWorker {
  private listeners = new Set<(event: MessageEvent) => void>()
  addEventListener(_type: string, fn: (event: MessageEvent) => void) {
    this.listeners.add(fn)
  }
  removeEventListener(_type: string, fn: (event: MessageEvent) => void) {
    this.listeners.delete(fn)
  }
  postMessage(job: { nodes: Array<{ data: { id: string } }>; token: number }) {
    const positions = Object.fromEntries(
      job.nodes.map((n, i) => [n.data.id, { x: i * 100, y: (i % 3) * 100 }])
    )
    const event = { data: { type: 'positions', positions, token: job.token } } as MessageEvent
    this.listeners.forEach((fn) => fn(event))
  }
  terminate() {}
}

// Pilar is joined to eight others: the crowded camper whose name used to go once staff zoomed in.
const NAMES = [
  'Pilar Birdsong',
  'Tariq Castellanos',
  'Quiana Voss',
  'Jasper Delacroix',
  'Shiloh Achterberg',
  'Bianca Quesada',
  'Cedric Lomax',
  'Katya Popescu',
  'Vikram Igwe',
]
const GRAPH = {
  nodes: NAMES.map((name, i) => ({
    id: i + 1,
    name,
    grade: 6,
    bunk_cm_id: i % 2 ? 901 : 902,
    centrality: 0,
    clustering: 0,
    community: null,
  })),
  edges: NAMES.slice(1).map((_, i) => ({
    source: 1,
    target: i + 2,
    weight: 1,
    edge_type: 'request',
    request_type: 'bunk_with',
    reciprocal: false,
  })),
  metrics: {},
}
const EMPTY_NOTE = 'No bunk requests found for this session.'
const EMPTY = { nodes: [], edges: [], metrics: {}, warnings: [EMPTY_NOTE] }

const loaded = (data: unknown) => ({ data, isLoading: false, error: null, isFetching: false })
const loading = { data: undefined, isLoading: true, error: null, isFetching: true }

const graph = () => h.graphs.at(-1) as Core
const cabinNames = () =>
  graph()
    .nodes('[?isBunkParent]')
    .map((n) => String(n.style('label')))
const camperNames = () =>
  graph()
    .nodes('[!isBunkParent]')
    .map((n) => String(n.style('label')))
const EVERY_NAME = NAMES.map((name) => `${name} (6th)`)

/**
 * Laid out, and answering the mouse. The layout starts a frame after the graph is made, so "Computing layout..." is
 * missing before it as well as after it. Until it ends every camper sits in one spot; the page moves them apart and
 * starts listening for taps in the same step.
 */
async function settled() {
  await waitFor(() => {
    expect(h.graphs.length).toBeGreaterThan(0)
    const spots = graph()
      .nodes('[!isBunkParent]')
      .map((n) => `${n.position('x')},${n.position('y')}`)
    expect(new Set(spots).size).toBeGreaterThan(1)
  })
  expect(screen.queryByText('Computing layout...')).toBeNull()
  expect(graph().nodes('[?isBunkParent]')).toHaveLength(2)
}

let dataArrives: () => void
/** Draws the graph again in place, as the page does when its data arrives. */
function Page() {
  const [, again] = useReducer((n: number) => n + 1, 0)
  dataArrives = again
  return <SocialNetworkGraph sessionCmId={1000001} />
}

async function visit(kind: 'first' | 'return') {
  if (kind === 'first') h.query.mockReturnValue(loading)
  else h.query.mockReturnValue(loaded(GRAPH))
  renderCapture(<Page />)
  if (kind === 'first') {
    expect(h.graphs).toHaveLength(0)
    h.query.mockReturnValue(loaded(GRAPH))
    act(() => dataArrives())
  }
  await settled()
}

beforeEach(() => {
  h.graphs.length = 0
  h.agSessionCmIds = []
  h.names = {}
  h.groups = {}
  h.agBunks = { 903: 'AG-8' }
  h.bunks = { 901: 'B-5', 902: 'B-6' }
  vi.stubGlobal('Worker', InstantWorker)
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe.each(['first', 'return'] as const)('names on the graph, %s visit', (kind) => {
  it('never writes a cabin name in plain text beside its coloured label', async () => {
    await visit(kind)
    expect(cabinNames()).toEqual(['', ''])
  })

  it.each([0.3, 0.6, 1, 4])('names every camper at zoom %s, crowded or not', async (zoom) => {
    await visit(kind)
    act(() => {
      graph().zoom(zoom)
    })
    expect(camperNames()).toEqual(EVERY_NAME)
  })

  it('keeps every name after a camper is pointed at and let go', async () => {
    await visit(kind)
    act(() => {
      graph().zoom(1)
      const pilar = graph().getElementById('1')
      pilar.emit('mouseover')
      expect(pilar.hasClass('highlighted')).toBe(true)
      pilar.emit('mouseout')
    })
    expect(camperNames()).toEqual(EVERY_NAME)
    expect(graph().getElementById('1').hasClass('highlighted')).toBe(false)
  })
})

it('keeps the graph under one line, with Try again, when a later refresh fails', async () => {
  const refetch = vi.fn()
  h.query.mockReturnValue({ ...loaded(GRAPH), error: new Error('server is down'), refetch })
  renderCapture(<SocialNetworkGraph sessionCmId={1000001} />)
  await settled()
  act(() => {
    graph().getElementById('1').emit('tap')
  })

  expect(screen.getAllByText(/The last refresh failed/)).toHaveLength(1)
  expect(screen.queryByText(/Failed to load social network/)).toBeNull()
  expect(await screen.findByTestId('camper-panel')).toBeTruthy()
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(refetch).toHaveBeenCalledOnce()
})

it("keeps its toolbar under the page's stuck tab row, except when it fills the window", async () => {
  await visit('return')
  const card = () => screen.getByText('Social Network Graph', { exact: false }).closest('.flex-col')
  expect(card()).toHaveClass('isolate')
  await userEvent.click(screen.getByTitle('Expand graph'))
  expect(card()?.parentElement).toHaveClass('fixed', 'inset-0', 'z-50')
  expect(card()).not.toHaveClass('isolate')
})

it('grows into a window and back with the same drawing in it, by the button or a click outside', async () => {
  await visit('return')
  const drawn = h.graphs.length
  const card = () => screen.getByText('Social Network Graph', { exact: false }).closest('.flex-col')
  const onPage = card()

  await userEvent.click(screen.getByTitle('Expand graph'))
  expect(screen.getByText('Social Network Graph - Expanded View')).toBeInTheDocument()
  expect(card()).toBe(onPage)

  const scrim = onPage?.previousElementSibling
  expect(scrim).toHaveClass('bg-black/50')
  await userEvent.click(scrim as HTMLElement)
  expect(screen.queryByText('Social Network Graph - Expanded View')).toBeNull()
  expect(card()).toBe(onPage)
  expect(onPage?.previousElementSibling).toBeNull()
  expect(h.graphs).toHaveLength(drawn)
})

describe('the switch when a choice has nothing to draw', () => {
  /** The main session answers `main`, the AG session `ag`. */
  function sessions(main: unknown, ag: unknown) {
    h.agSessionCmIds = [1000002]
    h.query.mockImplementation(([sessionCmId]: number[]) => (sessionCmId === 1000002 ? ag : main))
  }

  it('stays above the note when AG has no requests, and leads back to everyone', async () => {
    sessions(loaded(GRAPH), loaded(EMPTY))
    renderCapture(<SocialNetworkGraph sessionCmId={1000001} />)
    await settled()

    await userEvent.click(screen.getByRole('button', { name: 'AG' }))
    const note = await screen.findByText(EMPTY_NOTE)
    const all = screen.getByRole('button', { name: 'All' })
    expect(all.compareDocumentPosition(note)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    // Nobody is shown, so the line saying everyone is would be wrong.
    expect(screen.queryByText(/showing everyone/)).toBeNull()

    const before = h.graphs.length
    await userEvent.click(all)
    await waitFor(() => expect(h.graphs.length).toBeGreaterThan(before))
    await settled()
    expect(screen.queryByText(EMPTY_NOTE)).toBeNull()
    expect(camperNames()).toEqual(EVERY_NAME)
  })

  it.each([
    ['has no cabins', {}],
    ['is still loading its cabins', undefined],
  ])('stays when AG %s', async (_why, agBunks) => {
    h.agBunks = agBunks
    sessions(loaded(GRAPH), loaded(EMPTY))
    renderCapture(<SocialNetworkGraph sessionCmId={1000001} />)
    await settled()

    await userEvent.click(screen.getByRole('button', { name: 'AG' }))
    await screen.findByText(EMPTY_NOTE)
    expect(screen.getByRole('button', { name: 'All' })).toBeTruthy()
  })

  it('stays when AG fails to load', async () => {
    sessions(loaded(GRAPH), { ...loaded(undefined), error: new Error('server is down') })
    renderCapture(<SocialNetworkGraph sessionCmId={1000001} />)
    await settled()

    await userEvent.click(screen.getByRole('button', { name: 'AG' }))
    await screen.findByText(/server is down/)
    expect(screen.getByRole('button', { name: 'All' })).toBeTruthy()
  })

  // The empty AG answer stands in while the boys are fetched. It is not theirs, so it must not count as "no boys".
  it('goes from an empty AG to Boys without saying there are no boys', async () => {
    let boys: unknown = { ...loaded(EMPTY), isFetching: true, isPlaceholderData: true }
    h.agSessionCmIds = [1000002]
    h.bunks = { 901: 'B-5', 902: 'G-6' }
    h.query.mockImplementation(([sessionCmId]: number[], scope: { bunks: string[] }) => {
      if (sessionCmId === 1000002) return loaded(EMPTY)
      return scope.bunks.length > 0 ? boys : loaded(GRAPH)
    })
    renderCapture(<Page />)
    await settled()

    await userEvent.click(screen.getByRole('button', { name: 'AG' }))
    await screen.findByText(EMPTY_NOTE)
    await userEvent.click(screen.getByRole('button', { name: 'Boys' }))
    expect(screen.queryByText(/No boys bunked/)).toBeNull()
    expect(screen.getByText(/Loading social network/)).toBeTruthy()

    const justBoys = { ...GRAPH, nodes: GRAPH.nodes.filter((n) => n.bunk_cm_id === 901), edges: [] }
    boys = loaded(justBoys)
    act(() => dataArrives())
    await waitFor(() => expect(camperNames()).toHaveLength(justBoys.nodes.length))
    expect(screen.queryByText(/No boys bunked/)).toBeNull()
  })

  it('says it is loading, not that there are no requests, while the next choice is on its way', async () => {
    sessions({ ...loaded(EMPTY), isFetching: true, isPlaceholderData: true }, loaded(EMPTY))
    renderCapture(<SocialNetworkGraph sessionCmId={1000001} />)
    await screen.findByText(/Loading social network/)
    expect(screen.queryByText(EMPTY_NOTE)).toBeNull()
  })
})

describe("a session's all-gender cabins, when they are in two groups", () => {
  beforeEach(() => {
    h.agSessionCmIds = [1000002, 1000003]
    h.agBunks = { 901: 'AG-8', 902: 'AG-10' }
    const both = {
      ...GRAPH,
      nodes: GRAPH.nodes.map((n) => ({
        ...n,
        session_cm_id: n.bunk_cm_id === 901 ? 1000002 : 1000003,
      })),
    }
    h.query.mockReturnValue(loaded(both))
  })

  it('draws both groups under AG, and offers every one of their cabins', async () => {
    renderCapture(<SocialNetworkGraph sessionCmId={1000001} />)
    await settled()
    await userEvent.click(screen.getByRole('button', { name: 'AG' }))
    expect(h.query).toHaveBeenLastCalledWith(
      [1000002, 1000003],
      expect.objectContaining({ bunks: ['ag-8', 'ag-10'] })
    )

    await userEvent.click(screen.getByRole('button', { name: /^Cabins/ }))
    for (const unit of screen.getAllByRole('button', { name: /^Expand / })) {
      if (unit.title !== 'Expand graph') await userEvent.click(unit)
    }
    for (const cabin of ['AG-8', 'AG-10']) {
      expect(screen.getByLabelText(`Select ${cabin}`)).toBeChecked()
    }
    await userEvent.click(screen.getByLabelText('Select AG-8'))
    expect(h.query).toHaveBeenLastCalledWith(
      [1000002, 1000003],
      expect.objectContaining({ bunks: ['ag-10'] })
    )
  })

  it('says so when one of the groups has no requests, so its campers are not drawn', async () => {
    const words = /no bunk requests yet, so their campers are not drawn/
    renderCapture(<SocialNetworkGraph sessionCmId={1000001} />)
    await settled()
    await userEvent.click(screen.getByRole('button', { name: 'AG' }))
    expect(screen.queryByText(words)).toBeNull()

    h.query.mockReturnValue(loaded({ ...GRAPH, session_left_out: true }))
    await userEvent.click(screen.getByRole('button', { name: 'All' }))
    await userEvent.click(screen.getByRole('button', { name: 'AG' }))
    expect(await screen.findByText(words)).toBeTruthy()
  })

  /** One group has no requests, so choosing only its cabins (AG-8) draws nobody. AG-10 is in the other. */
  function onlyAg10Draws() {
    h.query.mockImplementation((_sessions: number[], scope: { bunks: string[] }) =>
      loaded(scope.bunks.join() === 'ag-8' ? EMPTY : { ...GRAPH, session_left_out: true })
    )
  }
  async function openCabins() {
    await userEvent.click(screen.getByRole('button', { name: /^Cabins/ }))
    for (const unit of screen.getAllByRole('button', { name: /^Expand / })) {
      if (unit.title !== 'Expand graph') await userEvent.click(unit)
    }
  }

  it('does not say nobody is bunked when the chosen cabins are of a group without requests', async () => {
    onlyAg10Draws()
    renderCapture(<SocialNetworkGraph sessionCmId={1000001} />)
    await settled()
    await userEvent.click(screen.getByRole('button', { name: 'AG' }))
    await openCabins()
    await userEvent.click(screen.getByLabelText('Select AG-10'))
    expect(
      await screen.findByText(/Nobody in the chosen cabins can be drawn, so the others are shown/)
    ).toHaveTextContent(/Some all-gender cabins have no bunk requests yet/)
    expect(screen.queryByText(/No AG campers bunked/)).toBeNull()
  })

  it('goes back to the chosen cabins when the choice changes after everyone was shown', async () => {
    onlyAg10Draws()
    renderCapture(<SocialNetworkGraph sessionCmId={1000001} />)
    await settled()
    await userEvent.click(screen.getByRole('button', { name: 'AG' }))
    await openCabins()
    await userEvent.click(screen.getByLabelText('Select AG-10'))
    await screen.findByText(/Nobody in the chosen cabins can be drawn/)

    await userEvent.click(screen.getByLabelText('Select AG-10'))
    await waitFor(() =>
      expect(h.query).toHaveBeenLastCalledWith(
        [1000002, 1000003],
        expect.objectContaining({ bunks: ['ag-8', 'ag-10'] })
      )
    )
    expect(screen.queryByText(/Nobody in the chosen cabins can be drawn/)).toBeNull()
  })

  it("opens a faded camper's panel for the group they are in", async () => {
    const [first, ...others] = GRAPH.nodes
    h.query.mockReturnValue(
      loaded({
        ...GRAPH,
        nodes: others.map((n) => ({ ...n, session_cm_id: 1000002 })),
        edges: [],
        cross_scope_nodes: [{ ...first, session_cm_id: 1000003 }],
        cross_scope_edges: [],
      })
    )
    renderCapture(<SocialNetworkGraph sessionCmId={1000001} />)
    await settled()
    await userEvent.click(screen.getByRole('button', { name: 'AG' }))
    await settled()
    act(() => {
      graph().getElementById('1').emit('tap')
    })
    expect(await screen.findByTestId('camper-panel')).toHaveTextContent('1000003')
  })

  it("opens a camper's panel for the group they are in", async () => {
    renderCapture(<SocialNetworkGraph sessionCmId={1000001} />)
    await settled()
    await userEvent.click(screen.getByRole('button', { name: 'AG' }))
    await settled()
    act(() => {
      graph().getElementById('1').emit('tap')
    })
    expect(await screen.findByTestId('camper-panel')).toHaveTextContent('1000003')
  })
})

describe('the small reads beside the graph', () => {
  const failed = (refetch: () => void) => ({
    data: undefined,
    error: new Error('server is down'),
    isFetched: true,
    refetch,
  })

  it.each([
    [
      'names',
      "Couldn't load this session's cabins, so they are not outlined or named here and can't be chosen.",
    ],
    ['groups', "Couldn't load the all-gender cabins, so AG can't be chosen."],
  ] as const)(
    'says so when the %s did not load, and Try again asks for them',
    async (what, words) => {
      const again = vi.fn()
      h[what] = failed(again)
      h.query.mockReturnValue(loaded(GRAPH))
      renderCapture(<SocialNetworkGraph sessionCmId={1000001} />)
      await settled()

      expect(screen.getByText(words, { exact: false })).toBeTruthy()
      await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
      expect(again).toHaveBeenCalledOnce()
    }
  )

  it('keeps to one line when all three failed after they had loaded', async () => {
    const again = vi.fn()
    const stale = { error: new Error('server is down'), isFetched: true, refetch: again }
    h.names = stale
    h.groups = stale
    h.query.mockReturnValue({ ...loaded(GRAPH), ...stale })
    renderCapture(<SocialNetworkGraph sessionCmId={1000001} />)
    await settled()

    expect(screen.getAllByText(/The last refresh failed/)).toHaveLength(1)
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(again).toHaveBeenCalledTimes(3)
  })

  it("does not say there are no boys when the boys' cabins could not be read", async () => {
    h.names = failed(vi.fn())
    h.query.mockReturnValue(loaded(EMPTY))
    renderCapture(<SocialNetworkGraph sessionCmId={1000001} />, { route: '/?gender=boys' })
    expect(await screen.findByRole('button', { name: 'Boys' })).toBeTruthy()
    expect(screen.queryByText(/No boys bunked/)).toBeNull()
    expect(screen.getByText(/Couldn't load this session's cabins/)).toBeTruthy()
    // Nothing more is on its way, so it is not "Loading".
    expect(screen.getByText(EMPTY_NOTE)).toBeTruthy()
  })

  // A cabin chosen by hand is asked for by its own name, which needs no read of the cabins.
  it('falls back to the whole session for an empty cabin in the link, cabins read or not', async () => {
    h.names = failed(vi.fn())
    h.query.mockImplementation((_sessions: number[], scope: { bunks: string[] }) =>
      loaded(scope.bunks.length > 0 ? EMPTY : GRAPH)
    )
    renderCapture(<SocialNetworkGraph sessionCmId={1000001} />, { route: '/?bunks=b-9' })
    await waitFor(() => expect(h.graphs.length).toBeGreaterThan(0))
    expect(screen.queryByText(EMPTY_NOTE)).toBeNull()
  })

  it('still falls back to everyone when only a later refresh of the cabins failed', async () => {
    h.names = { error: new Error('server is down'), isFetched: true, refetch: vi.fn() }
    h.query.mockImplementation((_sessions: number[], scope: { bunks: string[] }) =>
      loaded(scope.bunks.length > 0 ? EMPTY : GRAPH)
    )
    renderCapture(<SocialNetworkGraph sessionCmId={1000001} />, { route: '/?gender=boys' })
    expect(await screen.findByText(/No boys bunked/)).toBeTruthy()
  })
})
