// Commit A for plan 10 (page chrome): the weekend lander band, pinned on the unmigrated
// WeekendSessionList. Mocks follow pages/WeekendSessionList.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterAll, beforeAll, describe, it, vi } from 'vitest'

import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

const summaryQuery = { data: undefined as unknown, isLoading: false, error: null as Error | null }

vi.mock('../../hooks/useWeekendRoster', () => ({
  useWeekendSummary: () => summaryQuery,
}))
vi.mock('../../hooks/useCurrentYear', () => ({
  useCurrentYear: () => ({ currentYear: 2026, setCurrentYear: vi.fn() }),
}))
vi.mock('../../config/branding', () => ({ getCampNameShort: () => 'Camp' }))

const { default: WeekendSessionList } = await import('../../pages/WeekendSessionList')

const SUMMARY = {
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

function band(): string {
  const view = render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>
        <WeekendSessionList />
      </MemoryRouter>
    </QueryClientProvider>
  )
  const el = view.container.querySelector('h1')?.closest('.rounded-xl')
  if (!el) throw new Error('no anchor')
  return normalisedOuterHtml(el)
}

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-07-01T12:00:00Z'))
})
afterAll(() => {
  vi.useRealTimers()
})

describe('plan 10 capture: weekend lander band', () => {
  it('weekend-lander-band', () => {
    summaryQuery.data = SUMMARY
    summaryQuery.isLoading = false
    expectFixture('page-head', 'weekend-lander-band', band())
  })

  it('weekend-lander-band-loading', () => {
    summaryQuery.data = undefined
    summaryQuery.isLoading = true
    expectFixture('page-head', 'weekend-lander-band-loading', band())
  })
})
