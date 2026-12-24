// Capture proof for family `chip` (03a, commit A): the summer and weekend session lists.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import SessionList from '../../components/SessionList'
import WeekendSessionList from '../../pages/WeekendSessionList'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'
import { CAPTURE_WAIT } from './wait'

const SESSIONS = vi.hoisted(() => [
  {
    id: 's1',
    cm_id: 1000001,
    name: 'Session 1',
    session_type: 'main',
    year: 2026,
    start_date: '2026-06-20 00:00:00.000Z',
    end_date: '2026-07-10 00:00:00.000Z',
    retired_at: '',
  },
  {
    id: 's2',
    cm_id: 1000002,
    name: 'Session 2',
    session_type: 'main',
    year: 2026,
    start_date: '2026-07-15 00:00:00.000Z',
    end_date: '2026-08-01 00:00:00.000Z',
    retired_at: '',
  },
])
const summaryQuery = vi.hoisted((): { data: unknown } => ({ data: undefined }))

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: (options?: { filter?: string }) => {
        if (name === 'camp_sessions') {
          return Promise.resolve(options?.filter?.includes('parent_id') ? [] : SESSIONS)
        }
        if (name === 'attendees') {
          return Promise.resolve(
            ['p1', 'p2', 'p3'].map((person) => ({
              id: `att-${person}`,
              person,
              session: 's2',
              expand: { person: { id: person, gender: 'F', age: 11, years_at_camp: 2 } },
            }))
          )
        }
        return Promise.resolve([])
      },
      getList: () => Promise.resolve({ items: [], totalItems: 2 }),
    }),
  },
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u1', cached_permissions: ['bunking.manage'] },
    isLoading: false,
  }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({
  useYear: () => 2026,
  useCurrentYear: () => ({ currentYear: 2026, setCurrentYear: vi.fn() }),
}))
vi.mock('../../hooks/useWeekendRoster', () => ({
  useWeekendSummary: () => ({ data: summaryQuery.data, isLoading: false, error: null }),
}))
vi.mock('../../config/branding', () => ({ getCampNameShort: () => 'Camp' }))

process.env['TZ'] = 'UTC'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-06-25T12:00:00Z'))
})
afterEach(() => {
  vi.useRealTimers()
})

function wrap({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>
  )
}

describe('chip capture 03a: session lists', () => {
  it('components/SessionList.tsx:354 LIVE, unassigned and review chips', async () => {
    const { container } = render(<SessionList />, { wrapper: wrap })
    await screen.findByText('LIVE', undefined, CAPTURE_WAIT)
    await screen.findByText('2 review', undefined, CAPTURE_WAIT)
    expectFixture('chip', 'session-list-live-unassigned-review', normalisedHtml(container))
  })

  it('pages/WeekendSessionList.tsx:213 a row with unplaced parties', () => {
    vi.setSystemTime(new Date('2026-04-01T12:00:00Z'))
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
    const { container } = render(<WeekendSessionList />, { wrapper: wrap })
    expectFixture('chip', 'weekend-session-list-unplaced', normalisedHtml(container))
  })
})
