// Kit capture 02a (tiles): the figures on the summer and Family Camp lander bands, under the page tests'
// mocks. Fixtures generated on the unmigrated code (commit A).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import SessionList from '../../components/SessionList'
import WeekendSessionList from '../../pages/WeekendSessionList'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { CAPTURE_WAIT } from './wait'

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
const ATTENDEES = ['p1', 'p2', 'p3'].map((person) => ({
  id: `a-${person}`,
  person,
  status: 'enrolled',
  expand: { person: { id: person, gender: 'F', age: 11, years_at_camp: 2 } },
}))

const COLLECTIONS: Record<string, unknown[]> = {
  camp_sessions: SESSIONS,
  attendees: ATTENDEES,
  bunk_assignments: [{ id: 'x1', person: 'p1' }],
}

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: (options?: { filter?: string }) =>
        Promise.resolve(
          name === 'camp_sessions' && options?.filter?.includes('parent_id')
            ? []
            : (COLLECTIONS[name] ?? [])
        ),
      getList: () => Promise.resolve({ totalItems: 0, items: [] }),
    }),
  },
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({
  useYear: () => 2026,
  useCurrentYear: () => ({ currentYear: 2026, setCurrentYear: vi.fn() }),
}))
vi.mock('../../config/branding', () => ({ getCampNameShort: () => 'Camp' }))

const summaryQuery = { data: undefined as unknown, isLoading: false, error: null as Error | null }
vi.mock('../../hooks/useWeekendRoster', () => ({
  useWeekendSummary: () => summaryQuery,
}))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-06-10T12:00:00Z'))
})
afterEach(() => {
  vi.useRealTimers()
})

function wrap(node: React.ReactNode) {
  return (
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>{node}</MemoryRouter>
    </QueryClientProvider>
  )
}

describe('lander band capture', () => {
  it('band-summer', async () => {
    const { container } = render(wrap(<SessionList />))
    await waitFor(() => {
      expect(container.querySelectorAll('div.text-right').length).toBe(2)
    }, CAPTURE_WAIT)
    const band = container.querySelector('div.text-right')?.parentElement
    if (!band) throw new Error('band figures not found')
    expectFixture('tile', 'band-summer', normalisedOuterHtml(band))
  })

  it('band-weekend', () => {
    summaryQuery.data = {
      year: 2026,
      weekends: [
        {
          session: {
            session_id: 'sess_1',
            session_cm_id: 1000001,
            name: 'Family Camp 1',
            session_type: 'family',
            start_date: '2026-05-22 07:00:00.000Z',
            end_date: '2026-05-25 07:00:00.000Z',
          },
          counts: {
            parties_total: 62,
            parties_assigned: 56,
            parties_unassigned: 6,
            units_family_available: 79,
          },
        },
        {
          session: {
            session_id: 'sess_2',
            session_cm_id: 1000002,
            name: "Women's Weekend",
            session_type: 'adult',
            start_date: '2026-10-15 07:00:00.000Z',
            end_date: '2026-10-18 07:00:00.000Z',
          },
          counts: {
            parties_total: 123,
            parties_assigned: 0,
            parties_unassigned: 123,
            units_family_available: 79,
          },
        },
      ],
    }
    const { container } = render(wrap(<WeekendSessionList />))
    expect(screen.getByText('Camp Weekends')).toBeTruthy()
    const band = container.querySelector('div.text-right')?.parentElement
    if (!band) throw new Error('band figures not found')
    expectFixture('tile', 'band-weekend', normalisedOuterHtml(band))
  })
})
