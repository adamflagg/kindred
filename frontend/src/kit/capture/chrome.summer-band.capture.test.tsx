// Commit A for plan 10 (page chrome): the summer sessions lander band, pinned on the unmigrated
// SessionList. Mocks follow components/SessionList.retired.test.tsx; sessions are fictional.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { CAPTURE_WAIT } from './wait'

const SESSIONS = [
  {
    id: 's1',
    cm_id: 1000001,
    name: 'Session 1',
    session_type: 'main',
    year: 2026,
    start_date: '2026-06-01 00:00:00.000Z',
    end_date: '2026-06-15 00:00:00.000Z',
    retired_at: '',
  },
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

const ATTENDEES = [
  { id: 'a1', person: 'p1', expand: { person: { gender: 'F', age: 9 } } },
  { id: 'a2', person: 'p2', expand: { person: { gender: 'M', age: 11 } } },
]

const mockGetFullList = vi.fn((collection: string, options?: { filter?: string }) => {
  if (collection === 'camp_sessions') {
    return Promise.resolve(options?.filter?.includes('parent_id') ? [] : SESSIONS)
  }
  if (collection === 'attendees') return Promise.resolve(ATTENDEES)
  if (collection === 'bunk_plans') {
    return Promise.resolve([{ id: 'bp1', session: 's2', expand: { bunk: { gender: 'F' } } }])
  }
  if (collection === 'bunk_assignments') return Promise.resolve([{ id: 'ba1', person: 'p1' }])
  return Promise.resolve([])
})
vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: (options?: { filter?: string }) => mockGetFullList(name, options),
      getList: () => Promise.resolve({ items: [], totalItems: 0 }),
    }),
  },
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))

const { default: SessionList } = await import('../../components/SessionList')

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-05-01T12:00:00Z'))
})
afterAll(() => {
  vi.useRealTimers()
})

describe('plan 10 capture: summer lander band', () => {
  it('session-list-band', async () => {
    const view = render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter>
          <SessionList />
        </MemoryRouter>
      </QueryClientProvider>
    )
    await waitFor(
      () => expect(screen.getAllByText(/Session 2/).length).toBeGreaterThan(0),
      CAPTURE_WAIT
    )
    await waitFor(
      () =>
        expect(mockGetFullList.mock.calls.filter(([c]) => c === 'bunk_assignments').length).toBe(2),
      CAPTURE_WAIT
    )
    await waitFor(() => expect(screen.queryAllByText(/Loading/).length).toBe(0), CAPTURE_WAIT)
    await waitFor(() => expect(screen.getByText('bunking')).toBeInTheDocument(), CAPTURE_WAIT)
    const band = view.container.querySelector('h1')?.closest('.rounded-xl')
    if (!band) throw new Error('no anchor')
    expectFixture('page-head', 'session-list-band', normalisedOuterHtml(band))
  })
})
