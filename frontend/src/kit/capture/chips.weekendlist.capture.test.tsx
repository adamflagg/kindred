// Capture proof for family `chip` (03b, commit A): the Adult / Family, LIVE and CANCELLED chips on
// the weekend lander. Mocks follow pages/WeekendSessionList.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterAll, beforeAll, describe, it, vi } from 'vitest'

import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'

const summaryQuery = { data: undefined as unknown, isLoading: false, error: null as Error | null }

vi.mock('../../hooks/useWeekendRoster', () => ({
  useWeekendSummary: () => summaryQuery,
}))
vi.mock('../../hooks/useCurrentYear', () => ({
  useCurrentYear: () => ({ currentYear: 2026, setCurrentYear: vi.fn() }),
}))
vi.mock('../../config/branding', () => ({ getCampNameShort: () => 'Camp' }))

const { default: WeekendSessionList } = await import('../../pages/WeekendSessionList')

const COUNTS = {
  parties_total: 62,
  parties_assigned: 56,
  parties_unassigned: 6,
  units_family_available: 79,
}

function weekend(over: {
  id: number
  name: string
  type: string
  start: string
  end: string
  status?: string
}) {
  return {
    session: {
      session_id: `sess_${String(over.id)}`,
      session_cm_id: over.id,
      name: over.name,
      session_type: over.type,
      start_date: over.start,
      end_date: over.end,
      ...(over.status ? { status: over.status } : {}),
    },
    counts: COUNTS,
  }
}

function renderList(): string {
  const { container } = render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <WeekendSessionList />
      </MemoryRouter>
    </QueryClientProvider>
  )
  return normalisedHtml(container)
}

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-05-23T12:00:00Z'))
})
afterAll(() => {
  vi.useRealTimers()
})

describe('chip capture 03b: weekend session list', () => {
  it('pages/WeekendSessionList.tsx:239 adult live', () => {
    summaryQuery.data = {
      year: 2026,
      weekends: [
        weekend({
          id: 1000001,
          name: 'Family Camp 1',
          type: 'family',
          start: '2026-05-22 07:00:00.000Z',
          end: '2026-05-25 07:00:00.000Z',
        }),
        weekend({
          id: 1000003,
          name: 'Men Weekend',
          type: 'adult',
          start: '2026-05-22 07:00:00.000Z',
          end: '2026-05-25 07:00:00.000Z',
        }),
      ],
    }
    expectFixture('chip', 'weekend-session-list-live', renderList())
  })

  it('pages/WeekendSessionList.tsx:256 family cancelled', () => {
    summaryQuery.data = {
      year: 2026,
      weekends: [
        weekend({
          id: 1000004,
          name: 'Family Camp 4',
          type: 'family',
          start: '2026-08-07 07:00:00.000Z',
          end: '2026-08-10 07:00:00.000Z',
          status: 'cancelled',
        }),
      ],
    }
    expectFixture('chip', 'weekend-session-list-cancelled', renderList())
  })
})
