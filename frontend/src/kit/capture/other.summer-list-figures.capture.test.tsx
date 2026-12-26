// Pre-migration capture for plan 13's lander figure columns (INDEX §5: a LanderRow slot). The
// commit-A summer capture renders no statistics (its pocketbase mock has no getList), so its
// fixture holds only the blank placeholder. This satellite pins the rest on the unmigrated
// SessionList: the desktop Campers / Cabins / New-ret columns, the badges column with both chips,
// the mobile stats row, and the pending placeholder of a card whose statistics never arrive.
// Mocks follow other.summer-list.capture.test.tsx; sessions are fictional.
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
    id: 's4',
    cm_id: 1000004,
    name: 'Session 4',
    session_type: 'main',
    year: 2026,
    start_date: '2026-08-03 00:00:00.000Z',
    end_date: '2026-08-20 00:00:00.000Z',
    retired_at: '',
  },
]

const ATTENDEES = [
  { id: 'a1', person: 'p1', expand: { person: { gender: 'F', age: 9, years_at_camp: 1 } } },
  { id: 'a2', person: 'p2', expand: { person: { gender: 'M', age: 11, years_at_camp: 3 } } },
  { id: 'a3', person: 'p3', expand: { person: { gender: 'F', age: 14, years_at_camp: 2 } } },
]

const mockGetFullList = vi.fn((collection: string, options?: { filter?: string }) => {
  const filter = options?.filter ?? ''
  if (collection === 'camp_sessions') {
    return Promise.resolve(filter.includes('parent_id') ? [] : SESSIONS)
  }
  // Session 4's card stays on its pending placeholder.
  if (filter.includes('"s4"')) return new Promise<never>(() => undefined)
  if (collection === 'attendees') return Promise.resolve(ATTENDEES)
  if (collection === 'bunk_plans') {
    return Promise.resolve([{ id: 'bp1', session: 's3', expand: { bunk: { gender: 'F' } } }])
  }
  if (collection === 'bunk_assignments') return Promise.resolve([{ id: 'ba1', person: 'p1' }])
  return Promise.resolve([])
})
const mockGetList = vi.fn(() => Promise.resolve({ totalItems: 2, items: [] }))
vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: (options?: { filter?: string }) => mockGetFullList(name, options),
      getList: () => mockGetList(),
    }),
  },
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u1', cached_permissions: ['bunking.manage'] },
    isLoading: false,
  }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))

const { default: SessionList } = await import('../../components/SessionList')

beforeAll(() => {
  vi.useFakeTimers({ now: new Date('2026-07-01T12:00:00Z'), toFake: ['Date'] })
})
afterAll(() => {
  vi.useRealTimers()
})

describe('plan 13 capture: summer lander figure columns', () => {
  it('lander: figure columns with statistics, chips, the mobile row and a pending card', async () => {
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
      () => expect(screen.getAllByText(/Session 4/).length).toBeGreaterThan(0),
      CAPTURE_WAIT
    )
    // Three cards finish (each ends on its cabin assignments); Session 4 never does.
    await waitFor(
      () =>
        expect(mockGetFullList.mock.calls.filter(([c]) => c === 'bunk_assignments').length).toBe(3),
      CAPTURE_WAIT
    )
    await waitFor(() => expect(screen.getAllByText('2 review').length).toBe(1), CAPTURE_WAIT)
    const box = view.container.querySelector('div.overflow-hidden.rounded-xl.border-stone-200')
    if (!box) throw new Error('lander box not found')
    const html = normalisedOuterHtml(box)
    // The fixture must hold every figure look the slot captures.
    for (const needle of ['w-[200px]', 'w-[160px]', 'sm:hidden', 'spinner-lodge h-4']) {
      expect(html.includes(needle) || html.includes(needle.split(' ').reverse().join(' '))).toBe(
        true
      )
    }
    expectFixture('lander', 'session-list-figures', html)
  })
})
