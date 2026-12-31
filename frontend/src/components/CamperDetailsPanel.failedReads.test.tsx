/** The camper popout's reads usually fail together: one press of Try again brings all of them back. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'

import CamperDetailsPanel from './CamperDetailsPanel'

const reads = vi.hoisted(() => ({ down: new Set<string>() }))
vi.mock('../lib/pocketbase', () => {
  const person = {
    id: 'p1',
    cm_id: 1000001,
    first_name: 'Pilar',
    last_name: 'Birdsong',
    household_id: 5,
    year: 2026,
  }
  const session = { id: 's1', cm_id: 1001, name: 'Session 2', session_type: 'main', year: 2026 }
  const rows: Record<string, unknown[]> = {
    persons: [person],
    attendees: [{ id: 'a1', person_id: 1000001, status: 'enrolled', expand: { person, session } }],
  }
  const read = (name: string) =>
    reads.down.has(name)
      ? Promise.reject(new Error('read timed out'))
      : Promise.resolve(rows[name] ?? [])
  return {
    pb: {
      collection: (name: string) => ({
        getFullList: () => read(name),
        getList: async () => ({ items: await read(name), totalItems: 0 }),
      }),
    },
  }
})
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))
vi.mock('../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: (url: string) =>
      reads.down.has('journey') && url.includes('/journey')
        ? Promise.reject(new Error('read timed out'))
        : Promise.resolve(new Response('{}')),
  }),
}))
vi.mock('../hooks', async (original) => ({
  ...(await original<object>()),
  useBunkRequestContext: () => ({
    getSatisfiedRequestInfo: () => ({ per_request: [], flags: {} }),
  }),
}))
vi.mock('../contexts/LockGroupContext', () => ({
  useLockGroupContext: () => ({
    isActionBarVisible: false,
    getCamperLockState: () => 'none',
    getCamperLockGroup: () => null,
  }),
}))

beforeEach(() => reads.down.clear())

function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <CamperDetailsPanel camperId="1000001" onClose={vi.fn()} />
      </MemoryRouter>
    </QueryClientProvider>
  )
  return client
}

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)))

it.each([
  ["the person's own record", ['persons']],
  ['the enrollments, the siblings and this season of the journey', ['attendees']],
  ['the past years of the journey', ['attendees', 'journey']],
])('reads %s again too, when they failed with the camper', async (_what, down) => {
  down.forEach((name) => reads.down.add(name))
  open()
  expect(await screen.findByText('Failed to load camper data: read timed out')).toBeInTheDocument()
  await settle()

  reads.down.clear()
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('Camp Journey')).toBeInTheDocument()
  await settle()
  expect(screen.queryAllByText(/^Couldn't load/).map((el) => el.textContent)).toEqual([])
})

it.each(['attendees', 'persons', 'bunk_requests', 'original_bunk_requests', 'journey'])(
  'keeps the camper under one line when a later refresh of %s fails, until Try again works',
  async (table) => {
    const client = open()
    expect(await screen.findByText('Camp Journey')).toBeInTheDocument()
    await waitFor(() => expect(client.isFetching()).toBe(0))

    reads.down.add(table)
    await act(() => client.refetchQueries({ type: 'active' }))
    expect(await screen.findByText(/The last refresh failed/)).toBeInTheDocument()
    expect(screen.getByText('Camp Journey')).toBeInTheDocument()
    expect(screen.queryByText(/^Couldn't load/)).not.toBeInTheDocument()

    reads.down.clear()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.queryByText(/The last refresh failed/)).toBeNull())
  }
)

it.each([
  ['bunk_requests', "Couldn't load bunk requests."],
  ['original_bunk_requests', "Couldn't load parent input."],
])('says when %s could not be read, until Try again has read it', async (table, words) => {
  reads.down.add(table)
  open()
  expect(await screen.findByText(words)).toBeInTheDocument()

  reads.down.clear()
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(screen.queryByText(words)).not.toBeInTheDocument())
})
