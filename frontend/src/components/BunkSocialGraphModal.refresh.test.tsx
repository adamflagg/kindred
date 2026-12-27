/** A cabin's graph window asks the server again once the board's data has changed, however recently it was opened. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, expect, it, vi } from 'vitest'

import { invalidateBunkingQueries } from '../utils/queryInvalidation'
import { invalidateRequestQueries } from '../utils/queryKeys'
import BunkSocialGraphModal from './BunkSocialGraphModal'

const api = vi.hoisted(() => ({ fetchWithAuth: vi.fn() }))

vi.mock('cytoscape', () => ({ default: Object.assign(() => ({}), { use: () => {} }) }))
vi.mock('cytoscape-fcose', () => ({ default: {} }))
vi.mock('../hooks/useApiWithAuth', () => ({ useApiWithAuth: () => api }))
vi.mock('../hooks/useScenario', () => ({ useScenario: () => ({ currentScenario: null }) }))
vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: () => ({
      getList: () => Promise.resolve({ items: [] }),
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
