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
]
const reads = vi.hoisted(() => ({ failing: false }))
vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: async (options?: { filter?: string }) => {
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
