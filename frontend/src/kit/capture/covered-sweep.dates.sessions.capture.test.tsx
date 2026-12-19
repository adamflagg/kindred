// Kit capture 12c (date): the session lists and the weekend status panel in two time zones (commit A).
// The session ranges sit on UTC-morning boundaries, so which side of "today" they fall on depends on the zone.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import { WeekendStatusPanel } from '../../components/admin/lodging/WeekendStatusPanel'
import SessionList from '../../components/SessionList'
import WeekendSessionList from '../../pages/WeekendSessionList'
import { useZone, ZONES } from './dateZones'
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
    start_date: '2026-06-20 07:00:00.000Z',
    end_date: '2026-07-04 07:00:00.000Z',
    retired_at: '',
  },
  {
    id: 's2',
    cm_id: 1000002,
    name: 'Session 2',
    session_type: 'main',
    year: 2026,
    start_date: '2026-07-05 07:00:00.000Z',
    end_date: '2026-08-01 07:00:00.000Z',
    retired_at: '',
  },
])
const WEEKENDS = vi.hoisted(() => [
  {
    session_id: 'sess_1',
    session_cm_id: 1000011,
    name: 'Family Camp 1',
    session_type: 'family',
    start_date: '2026-07-03 07:00:00.000Z',
    end_date: '2026-07-06 07:00:00.000Z',
    status: 'active',
  },
  {
    session_id: 'sess_2',
    session_cm_id: 1000012,
    name: "Women's Weekend",
    session_type: 'adult',
    start_date: '2026-12-30 07:00:00.000Z',
    end_date: '2027-01-02 07:00:00.000Z',
    status: 'cancelled',
  },
])

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: (options?: { filter?: string }) =>
        Promise.resolve(
          name === 'camp_sessions' && !options?.filter?.includes('parent_id') ? SESSIONS : []
        ),
      getList: () => Promise.resolve({ items: [], totalItems: 0 }),
    }),
  },
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))
vi.mock('../../hooks/useCurrentYear', async (importActual) => ({
  ...(await importActual<typeof import('../../hooks/useCurrentYear')>()),
  useYear: () => 2026,
  useCurrentYear: () => ({ currentYear: 2026, setCurrentYear: vi.fn(), isYearReady: true }),
}))
vi.mock('../../hooks/useWeekendRoster', () => ({
  useWeekendSummary: () => ({
    data: {
      year: 2026,
      weekends: WEEKENDS.map((session) => ({
        session,
        counts: {
          parties_total: 10,
          parties_assigned: 4,
          parties_unassigned: 6,
          units_family_available: 79,
        },
      })),
    },
    isLoading: false,
    error: null,
  }),
  useWeekendSessions: () => ({
    isLoading: false,
    error: null,
    data: { year: 2026, sessions: WEEKENDS },
  }),
}))
vi.mock('../../services/lodgingCrud', () => ({
  setWeekendSessionStatus: vi.fn(),
}))
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }))
vi.mock('../../config/branding', () => ({ getCampNameShort: () => 'Camp' }))

function wrap({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>
  )
}

describe.each(ZONES)('session list dates in %s', (zone, tag) => {
  useZone(zone)

  it('SessionList rows', async () => {
    const { container } = render(<SessionList />, { wrapper: wrap })
    await screen.findByText('Session 2', undefined, CAPTURE_WAIT)
    expectFixture('date', `session-list-371-${tag}`, normalisedHtml(container))
  })

  it('WeekendSessionList rows', () => {
    const { container } = render(<WeekendSessionList />, { wrapper: wrap })
    expectFixture('date', `weekend-session-list-172-${tag}`, normalisedHtml(container))
  })

  it('WeekendStatusPanel dates column', () => {
    const { container } = render(<WeekendStatusPanel />, { wrapper: wrap })
    expectFixture('date', `weekend-status-panel-146-${tag}`, normalisedHtml(container))
  })
})
