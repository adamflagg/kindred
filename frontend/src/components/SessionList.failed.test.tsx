import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { beforeEach, expect, it, vi } from 'vitest'

const SESSIONS = [
  {
    id: 's2',
    cm_id: 1000002,
    name: 'Session 2',
    session_type: 'main',
    year: 2026,
    start_date: '2026-06-20 00:00:00.000Z',
    end_date: '2026-07-10 00:00:00.000Z',
    retired_at: '',
  },
  {
    id: 's3',
    cm_id: 1000003,
    name: 'Session 3',
    session_type: 'main',
    year: 2026,
    start_date: '2026-07-12 00:00:00.000Z',
    end_date: '2026-07-30 00:00:00.000Z',
    retired_at: '',
  },
]
const enrolled = (id: string) => ({
  id,
  person: id,
  expand: { person: { gender: 'F', age: 10, years_at_camp: 1 } },
})
const CAMPERS: Record<string, unknown[]> = {
  s2: [enrolled('p1'), enrolled('p2')],
  s3: [enrolled('p3'), enrolled('p4'), enrolled('p5')],
}
/** `figures`: the session whose campers can't be read, or 'both'. `today` is what the page takes for today. */
const reads = vi.hoisted(() => ({ failing: false, figures: '', today: '2026-12-01' }))
vi.mock('../kit/dates', async (actual) => ({
  ...(await actual<typeof import('../kit/dates')>()),
  campToday: () => reads.today,
}))
vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: async (options?: { filter?: string }) => {
        if (name === 'attendees') {
          const session = options?.filter?.includes('"s2"') ? 's2' : 's3'
          if (reads.figures === session || reads.figures === 'both') throw new Error('offline')
          return CAMPERS[session]
        }
        if (name !== 'camp_sessions' || options?.filter?.includes('parent_id')) return []
        if (reads.failing) throw new Error('offline')
        return SESSIONS
      },
    }),
  },
}))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))

import SessionList from './SessionList'

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <SessionList />
      </MemoryRouter>
    </QueryClientProvider>
  )
  return client
}
const cards = () => screen.queryAllByText(/Session 2/)

beforeEach(() => {
  reads.failing = false
  reads.figures = ''
  reads.today = '2026-12-01'
})

it('says the sessions failed to load, and Try again reads them', async () => {
  reads.failing = true
  show()
  expect(await screen.findByText('Failed to load sessions.')).toBeInTheDocument()

  reads.failing = false
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect((await screen.findAllByText(/Session 2/)).length).toBeGreaterThan(0)
})

it('keeps the sessions under one line when a later refresh fails, until Try again works', async () => {
  const client = show()
  await screen.findAllByText(/Session 2/)
  reads.failing = true
  await act(() => client.refetchQueries({ queryKey: ['sessions', 2026] }))
  expect(await screen.findByText(/The last refresh failed/)).toBeInTheDocument()
  expect(cards().length).toBeGreaterThan(0)
  expect(screen.queryByText('Failed to load sessions.')).toBeNull()

  reads.failing = false
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Try again' })))
  await waitFor(() => expect(screen.queryByText(/The last refresh failed/)).toBeNull())
})

const band = (label: RegExp) => screen.queryByText(label)?.parentElement?.textContent

it("shows a dash, never a total that is short, when one session's figures fail, until Try again works", async () => {
  reads.figures = 's3'
  show()
  expect(await screen.findByText(/Couldn.t load the figures for Session 3\./)).toBeInTheDocument()
  expect(band(/campers$/)).toBe('—total campers')

  reads.figures = ''
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(band(/campers$/)).toBe('5total campers'))
  expect(screen.queryByText(/Couldn.t load the figures/)).toBeNull()
})

it('names every session that failed, on one line', async () => {
  reads.figures = 'both'
  show()
  expect(
    await screen.findByText(/Couldn.t load the figures for Session 2 and Session 3\./)
  ).toBeInTheDocument()
  expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(1)
})

it('shows a dash for who needs bunking too, when the session that failed is still to come', async () => {
  reads.today = '2026-06-01'
  reads.figures = 's3'
  show()
  await screen.findByText(/for Session 3\./)
  expect(band(/^bunking$/)).toBe('—need bunking')
})

it("keeps the figures under one line when only a later refresh of one session's figures fails", async () => {
  const client = show()
  await waitFor(() => expect(band(/campers$/)).toBe('5total campers'))
  reads.figures = 's3'
  await act(() => client.refetchQueries({ queryKey: ['session-stats'] }))
  expect(await screen.findByText(/The last refresh failed/)).toBeInTheDocument()
  expect(band(/campers$/)).toBe('5total campers')

  reads.figures = ''
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Try again' })))
  await waitFor(() => expect(screen.queryByText(/The last refresh failed/)).toBeNull())
})

it('says a refresh failed too, when another session never loaded', async () => {
  reads.figures = 's3'
  const client = show()
  await screen.findByText(/for Session 3\./)
  reads.figures = 'both'
  await act(() => client.refetchQueries({ queryKey: ['session-stats'] }))
  expect(
    await screen.findByText(/for Session 3\. The last refresh failed, so this may be out of date\./)
  ).toBeInTheDocument()
})
