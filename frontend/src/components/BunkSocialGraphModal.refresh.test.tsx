/** A cabin's graph window: when it asks the server again, and what its line of figures and its notes say. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'

import { invalidateBunkingQueries } from '../utils/queryInvalidation'
import { invalidateRequestQueries } from '../utils/queryKeys'
import BunkSocialGraphModal from './BunkSocialGraphModal'
import { EDGE_COLORS } from './graph/constants'

const api = vi.hoisted(() => ({ fetchWithAuth: vi.fn(), session: vi.fn() }))
const drawn = vi.hoisted(() => ({ with: vi.fn(), fit: vi.fn() }))

// A stand-in for the drawing: it takes every call and answers with itself.
vi.mock('cytoscape', () => {
  const known: Record<PropertyKey, unknown> = { destroyed: () => false, fit: drawn.fit }
  const drawing: unknown = new Proxy(function () {}, {
    get: (_t, key) => known[key] ?? (() => drawing),
    apply: () => drawing,
  })
  const make = (options: unknown) => {
    drawn.with(options)
    return drawing
  }
  return { default: Object.assign(make, { use: () => {} }) }
})
vi.mock('cytoscape-fcose', () => ({ default: {} }))
vi.mock('../hooks/useApiWithAuth', () => ({ useApiWithAuth: () => api }))
vi.mock('../hooks/useScenario', () => ({ useScenario: () => ({ currentScenario: null }) }))
vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: () => ({
      getList: () => api.session(),
      getFullList: () => Promise.resolve([]),
    }),
  },
}))

let client: QueryClient
const HALF_HOUR = 30 * 60 * 1000

function openGraph(bunkCmId = 1001) {
  return render(
    <QueryClientProvider client={client}>
      <BunkSocialGraphModal
        bunkCmId={bunkCmId}
        bunkName="G-3"
        sessionCmId={1000001}
        year={2026}
        isOpen
        onClose={() => {}}
      />
    </QueryClientProvider>
  )
}
const graphReads = () => api.fetchWithAuth.mock.calls.length

beforeEach(() => {
  api.session.mockReset().mockResolvedValue({ items: [{ cm_id: 1000001 }] })
  // The app's own defaults: a graph stays fresh for half an hour unless something says otherwise.
  client = new QueryClient({ defaultOptions: { queries: { staleTime: HALF_HOUR, retry: false } } })
  api.fetchWithAuth
    .mockReset()
    .mockImplementation(() =>
      Promise.resolve(new Response(JSON.stringify({ nodes: [], edges: [], metrics: {} })))
    )
})

it.each([
  ['Refresh Bunking finishes', invalidateBunkingQueries],
  ['a request is approved', invalidateRequestQueries],
])('reads the graph again when it is reopened after %s', async (_change, invalidate) => {
  const first = openGraph()
  await screen.findByText('No Campers Found')
  first.unmount()
  expect(graphReads()).toBe(1)

  act(() => {
    invalidate(client)
  })
  openGraph()
  await waitFor(() => {
    expect(graphReads()).toBe(2)
  })
})

it('says the graph could not be loaded, not that there is none, and draws it once Try again works', async () => {
  api.fetchWithAuth.mockImplementationOnce(() =>
    Promise.resolve(new Response('{}', { status: 500 }))
  )
  openGraph()

  expect(await screen.findByText(/^Failed to load bunk graph data/)).toBeInTheDocument()
  expect(screen.queryByText('No social network data available')).not.toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('No Campers Found')).toBeInTheDocument()
})

it('keeps the graph it has when nothing changed', async () => {
  openGraph().unmount()
  await waitFor(() => {
    expect(client.isFetching()).toBe(0)
  })
  openGraph()
  expect(await screen.findByText('No Campers Found')).toBeInTheDocument()
  expect(graphReads()).toBe(1)
})

it('keeps the graph under one line when a later refresh fails, until Try again works', async () => {
  openGraph()
  await screen.findByText('No Campers Found')
  api.fetchWithAuth.mockImplementationOnce(() =>
    Promise.resolve(new Response('{}', { status: 500 }))
  )
  await act(() => client.invalidateQueries())
  expect(await screen.findByText(/The last refresh failed/)).toBeInTheDocument()
  expect(screen.getByText('No Campers Found')).toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(screen.queryByText(/The last refresh failed/)).toBeNull())
})

it("says last year's cabins could not be read, and Try again brings them", async () => {
  const cabin = (unread: boolean) =>
    new Response(
      JSON.stringify({
        nodes: [{ id: 1, name: 'Camper 1', grade: 5 }],
        edges: [],
        metrics: {},
        last_year_unread: unread,
      })
    )
  api.fetchWithAuth.mockImplementationOnce(() => Promise.resolve(cabin(true)))
  api.fetchWithAuth.mockImplementation(() => Promise.resolve(cabin(false)))
  openGraph()
  expect(await screen.findByText(/Couldn't load last year's cabins/)).toBeInTheDocument()
  expect(screen.getByText('Graph Legend')).toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(screen.queryByText(/Couldn't load last year's cabins/)).toBeNull())
  expect(screen.getByText('Graph Legend')).toBeInTheDocument()
  expect(graphReads()).toBe(2)
})

it('counts as "no connections" the campers drawn that way, with and without the other bunks', async () => {
  const camper = (id: number) => ({ id, name: `Camper ${id}`, grade: 5 })
  const line = { weight: 1, edge_type: 'request', request_type: 'bunk_with', reciprocal: false }
  api.fetchWithAuth.mockImplementation((url: string) =>
    Promise.resolve(
      new Response(
        JSON.stringify({
          nodes: [1, 2, 3, 4].map(camper),
          edges: [{ ...line, source: 1, target: 2 }],
          // The server counts lines inside the cabin only, whatever is on screen.
          metrics: { isolated_count: 2 },
          ...(url.includes('cross_scope=true') && {
            cross_scope_nodes: [camper(9)],
            cross_scope_edges: [{ ...line, source: 3, target: 9, cross_scope: true }],
          }),
        })
      )
    )
  )
  openGraph()
  const figure = () => screen.getByTitle('Campers with no connections').textContent
  await waitFor(() => expect(figure()).toBe('1no connections'))

  fireEvent.click(screen.getByLabelText('Show requests to campers outside this bunk'))
  await waitFor(() => expect(figure()).toBe('2no connections'))
})

it('says so when the other cabins did not load, and Try again asks for them', async () => {
  api.session.mockRejectedValueOnce(new Error('server is down'))
  openGraph()
  expect(
    await screen.findByText(/Couldn't load the other cabins, so there are no arrows to them/)
  ).toBeInTheDocument()

  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(screen.queryByText(/Couldn't load the other cabins/)).toBeNull())
  expect(graphReads()).toBe(1)
})

it("explains the red dashed line in the cabin graph's own legend", async () => {
  api.fetchWithAuth.mockImplementation(() =>
    Promise.resolve(
      new Response(
        JSON.stringify({ nodes: [{ id: 1, name: 'Camper 1', grade: 5 }], edges: [], metrics: {} })
      )
    )
  )
  openGraph()
  const words = await screen.findByText("Don't bunk with")
  expect(words.previousElementSibling?.querySelector('line')).toHaveAttribute(
    'stroke',
    EDGE_COLORS['not_bunk_with']
  )
})

it('fits the whole cabin in the window, and zooms out no further than half size', async () => {
  drawn.with.mockReset()
  drawn.fit.mockReset()
  api.fetchWithAuth.mockImplementation(() =>
    Promise.resolve(
      new Response(
        JSON.stringify({ nodes: [{ id: 1, name: 'Camper 1', grade: 5 }], edges: [], metrics: {} })
      )
    )
  )
  openGraph()
  await waitFor(() =>
    expect(drawn.with).toHaveBeenCalledWith(expect.objectContaining({ minZoom: 0.5, maxZoom: 3 }))
  )
  fireEvent.click(screen.getByTitle('Fit to screen'))
  expect(drawn.fit).toHaveBeenLastCalledWith()
})
