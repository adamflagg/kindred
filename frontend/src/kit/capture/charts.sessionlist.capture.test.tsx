// Kit capture 11 (charts, legends): the session list's Full/Embedded icon key.
// Fixtures generated on the unmigrated code (commit A).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import { normalisedOuterHtml } from './renderSnapshot'
import { expectFixture } from './fixture'

const SESSIONS = vi.hoisted(() => [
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
])

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: (options?: { filter?: string }) =>
        Promise.resolve(
          name === 'camp_sessions' && !options?.filter?.includes('parent_id') ? SESSIONS : []
        ),
    }),
  },
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))

import SessionList from '../../components/SessionList'
import { CAPTURE_WAIT } from './wait'

process.env['TZ'] = 'UTC'

describe('legend capture: session list key', () => {
  it('session-list-key', async () => {
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter>
          <SessionList />
        </MemoryRouter>
      </QueryClientProvider>
    )
    const key = (await screen.findByText('Full Session', undefined, CAPTURE_WAIT)).parentElement!
      .parentElement!
    expectFixture('legend', 'session-list-key', normalisedOuterHtml(key))
  })
})
