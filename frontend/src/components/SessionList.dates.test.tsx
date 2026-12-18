import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

const SESSIONS = [
  {
    id: 's2',
    cm_id: 1000002,
    name: 'Session 2',
    session_type: 'main',
    year: 2099,
    // A calendar day stored as midnight UTC, the way a PocketBase date field comes back.
    start_date: '2099-06-14 00:00:00.000Z',
    end_date: '2099-06-28 00:00:00.000Z',
    retired_at: '',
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

// A session's stored start and end are calendar days. Read through `new Date(...)` they are midnight UTC,
// which a US browser shows as the evening before, so every card's date range read one day early.
describe('SessionList date range in a US browser', () => {
  afterEach(() => vi.unstubAllEnvs())

  const renderList = () =>
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter>
          <SessionList />
        </MemoryRouter>
      </QueryClientProvider>
    )

  it.each(['America/Los_Angeles', 'America/New_York'])(
    'shows the stored days themselves in %s',
    async (tz) => {
      vi.stubEnv('TZ', tz)
      renderList()
      expect(await screen.findByText('Jun 14 - Jun 28')).toBeInTheDocument()
    }
  )
})
