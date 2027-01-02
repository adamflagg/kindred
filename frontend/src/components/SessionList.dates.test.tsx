import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { everyReadIn } from '../test/everyReadIn'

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
describe('SessionList rows', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.useRealTimers()
  })

  const renderList = async (path = '/summer/sessions') => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>
          <SessionList />
        </MemoryRouter>
      </QueryClientProvider>
    )
    await everyReadIn(client)
  }

  it.each(['America/Los_Angeles', 'America/New_York'])(
    'shows the stored days themselves in %s',
    async (tz) => {
      vi.stubEnv('TZ', tz)
      await renderList()
      expect(screen.getByText('Jun 14 - Jun 28')).toBeInTheDocument()
    }
  )

  it.each([
    ['2099-06-29T06:59:00Z', 'In Progress'], // 11:59pm Pacific on the last day; 2:59am in New York
    ['2099-06-29T07:00:00Z', 'Completed'], // midnight Pacific
  ])('at %s a session ending Jun 28 is %s, in a New York browser', async (now, heading) => {
    vi.stubEnv('TZ', 'America/New_York')
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(now))
    await renderList()
    expect(screen.getByText(heading)).toBeInTheDocument()
  })

  it('keeps the linked season when a session is opened', async () => {
    await renderList('/summer/sessions?year=2026')
    expect(screen.getByRole('link', { name: /Session 2/ })).toHaveAttribute(
      'href',
      '/summer/session/2?year=2026'
    )
  })
})
