import { render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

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
    end_date: '2026-08-01 00:00:00.000Z',
    retired_at: '2026-11-30 00:00:00.000Z',
  },
]

const mockGetFullList = vi.fn((collection: string, _options?: { filter?: string }) =>
  Promise.resolve(
    collection === 'camp_sessions' && !_options?.filter?.includes('parent_id') ? SESSIONS : []
  )
)
vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: (options?: { filter?: string }) => mockGetFullList(name, options),
    }),
  },
}))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))

import SessionList from './SessionList'

// PERSON-RETIRE (OD-08 "the mix"): the sessions dashboard is where staff choose a session to open, so one
// CampMinder no longer returns is not drawn. The READ stays unfiltered: its cache key ['sessions', year] is shared
// with Post-check, Scenario Comparison and Process Requests, which resolve sessions from it (scan on #3431).
describe('SessionList retired sessions', () => {
  // Each case reads its own render's calls, not the previous case's.
  beforeEach(() => mockGetFullList.mockClear())

  it('reads every session but draws only the live ones', async () => {
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter>
          <SessionList />
        </MemoryRouter>
      </QueryClientProvider>
    )
    await waitFor(() => expect(screen.getAllByText(/Session 2/).length).toBeGreaterThan(0))
    const [, options] = mockGetFullList.mock.calls.find(([c]) => c === 'camp_sessions') ?? []
    expect(options?.filter).toContain('year = 2026')
    expect(options?.filter).not.toContain('retired_at')
    expect(screen.queryByText(/Session 3/)).not.toBeInTheDocument()
  })

  // NG-02: an attendee row the sync retired reads as deleted, so the card's enrolled count skips it.
  it('counts only live attendee rows on a session card', async () => {
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter>
          <SessionList />
        </MemoryRouter>
      </QueryClientProvider>
    )
    await waitFor(() =>
      expect(mockGetFullList.mock.calls.some(([c]) => c === 'attendees')).toBe(true)
    )
    const [, options] = mockGetFullList.mock.calls.find(([c]) => c === 'attendees') ?? []
    expect(options?.filter).toContain('retired_at = ""')
  })
})
