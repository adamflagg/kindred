// Commit A for plan 13 (summer session lander): the list box, pinned on the unmigrated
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
  {
    id: 's3',
    cm_id: 1000003,
    name: 'Session 3',
    session_type: 'main',
    year: 2026,
    start_date: '2026-07-12 00:00:00.000Z',
    end_date: '2026-08-01 00:00:00.000Z',
    retired_at: '',
  },
  {
    id: 's3a',
    cm_id: 1000004,
    name: 'Session 3a',
    session_type: 'embedded',
    year: 2026,
    start_date: '2026-07-12 00:00:00.000Z',
    end_date: '2026-07-22 00:00:00.000Z',
    retired_at: '',
  },
]

const ATTENDEES = [
  { id: 'a1', person: 'p1', expand: { person: { gender: 'F', age: 9 } } },
  { id: 'a2', person: 'p2', expand: { person: { gender: 'M', age: 11 } } },
  { id: 'a3', person: 'p3', expand: { person: { gender: 'F', age: 14 } } },
]

const mockGetFullList = vi.fn((collection: string, options?: { filter?: string }) => {
  if (collection === 'camp_sessions') {
    return Promise.resolve(options?.filter?.includes('parent_id') ? [] : SESSIONS)
  }
  if (collection === 'attendees') return Promise.resolve(ATTENDEES)
  if (collection === 'bunk_plans') {
    return Promise.resolve([{ id: 'bp1', session: 's2', expand: { bunk: { gender: 'F' } } }])
  }
  // Fails, so every card stays on its blank placeholder: the figures satellite pins the rest.
  if (collection === 'bunk_assignments') return Promise.reject(new Error('no figures'))
  return Promise.resolve([])
})
vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: (options?: { filter?: string }) => mockGetFullList(name, options),
    }),
  },
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))

const { default: SessionList } = await import('../../components/SessionList')

beforeAll(() => {
  vi.useFakeTimers({ now: new Date('2026-07-01T12:00:00Z'), toFake: ['Date'] })
})
afterAll(() => {
  vi.useRealTimers()
})

describe('plan 13 capture: summer list', () => {
  it('lander: the session list box', async () => {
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
      () => expect(screen.getAllByText(/Session 3a/).length).toBeGreaterThan(0),
      CAPTURE_WAIT
    )
    // Every card's statistics have landed once its attendee read is done.
    await waitFor(
      () =>
        expect(mockGetFullList.mock.calls.filter(([c]) => c === 'bunk_assignments').length).toBe(4),
      CAPTURE_WAIT
    )
    await waitFor(() => expect(screen.queryAllByText(/Loading/).length).toBe(0), CAPTURE_WAIT)
    const box = view.container.querySelector('div.overflow-hidden.rounded-xl.border-stone-200')
    if (!box) throw new Error('lander box not found')
    expectFixture('lander', 'session-list', normalisedOuterHtml(box))
    // Kit capture 02b: the same element is also the stone-xl card surface.
    expectFixture('card', 'session-list-691', normalisedOuterHtml(box))
  })
})
