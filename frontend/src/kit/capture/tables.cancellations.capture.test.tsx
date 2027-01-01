// Commit A for plan 04 (tables): the Cancellations and Waitlist session-details tables.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import type { CancellationSessionBreakdown } from '../../types/metrics'
import { expectFixture } from './fixture'
import { tablesOf } from './tablesOf'
import { nothingCancelled } from '../../test/nothingCancelled'

const mockData = {
  year: 2026,
  total_cancelled: 1160,
  was_enrolled: 1120,
  was_waitlisted: 40,
  was_applied: 0,
  other_prior_status: 0,
  has_other_sessions: 85,
  no_other_sessions: 1075,
  total_re_enrolled: 7,
  session_swap_count: 85,
  true_departure_count: 1075,
  avg_days_to_cancellation: 59.5,
  median_days_to_cancellation: 64,
  time_to_cancellation_buckets: [],
  by_registration_month: [],
  by_session: [] as CancellationSessionBreakdown[],
  by_grade: [],
  by_gender: [],
}

function sessionRow(
  overrides: Partial<CancellationSessionBreakdown>
): CancellationSessionBreakdown {
  return {
    session_cm_id: 1,
    session_name: 'Session 1',
    session_type: 'main',
    total_cancelled: 1500,
    was_enrolled: 1000,
    was_waitlisted: 400,
    was_applied: 50,
    other_prior_status: 25,
    has_other_sessions: 1234,
    no_other_sessions: 266,
    ...overrides,
  }
}

const waitlistData = {
  year: 2026,
  total_waitlisted: 5,
  waitlisted_no_enrollment: 2,
  waitlisted_has_enrollment: 3,
  total_accepted: 4,
  total_declined: 1,
  by_session: [
    {
      session_cm_id: 1001,
      session_name: 'Session 1',
      session_type: 'main',
      waitlisted: 3,
      no_enrollment: 1,
      has_enrollment: 2,
      accepted: 2,
      declined: 0,
      enrolled_in: [
        { session_cm_id: 1002, session_name: 'Session 2', session_type: 'main', count: 2 },
      ],
    },
    {
      session_cm_id: 1002,
      session_name: 'Session 2',
      session_type: 'main',
      waitlisted: 2,
      no_enrollment: 1,
      has_enrollment: 1,
      accepted: 2,
      declined: 1,
      enrolled_in: [
        { session_cm_id: 1001, session_name: 'Session 1', session_type: 'main', count: 1 },
      ],
    },
  ],
  by_grade: [
    { grade: 5, count: 2, percentage: 40.0, no_enrollment: 1, has_enrollment: 1 },
    { grade: 6, count: 3, percentage: 60.0, no_enrollment: 1, has_enrollment: 2 },
  ],
  by_gender: [
    { gender: 'F', count: 3, percentage: 60.0, no_enrollment: 2, has_enrollment: 1 },
    { gender: 'M', count: 2, percentage: 40.0, no_enrollment: 0, has_enrollment: 2 },
  ],
}

// The pages wait for the session lineage map; no comparison is drawn here, so an empty map does.
vi.mock('../../hooks/useSessionLineages', async () => {
  const { loadedLineages } = await import('../../test/lineageFixtures')
  return { useSessionLineages: vi.fn(() => loadedLineages()) }
})
vi.mock('../../hooks/useComparisonCancellationData', () => ({
  useComparisonCancellationData: vi.fn(() => ({
    primary: {
      data: {
        ...mockData,
        by_session: [
          sessionRow({}),
          sessionRow({
            session_cm_id: 2,
            session_name: 'Session 2',
            session_type: 'main',
            total_cancelled: 300,
          }),
        ],
      },
      isLoading: false,
      error: null,
    },
    comparison: null,
  })),
}))
vi.mock('../../hooks/useCurrentYear', () => ({
  useCurrentYear: vi.fn(() => ({ currentYear: 2026 })),
  CurrentYearContext: { Provider: ({ children }: { children: React.ReactNode }) => children },
}))
vi.mock('../../hooks/useDrilldown', () => ({
  useDrilldown: vi.fn(() => ({
    filter: null,
    setFilter: vi.fn(),
    clearFilter: vi.fn(),
    drilldownModal: null,
  })),
}))
vi.mock('../../hooks/useMetricsSession', () => ({
  useMetricsSession: vi.fn(() => ({
    selectedSessionCmId: null,
    selectedSession: undefined,
    sessions: [],
    isLoading: false,
    setSelectedSessionCmId: vi.fn(),
    clearSession: vi.fn(),
    viewMode: 'sessions',
    setViewMode: vi.fn(),
    activeSessionTypes: ['main', 'embedded', 'ag'],
    sessionTypesParam: 'main,embedded,ag',
    campSessions: [],
    questSessions: [],
    compareYear: null,
    isComparing: false,
    durationParam: undefined,
    filterOptions: {},
  })),
}))
vi.mock('../../hooks/useNotCompared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../hooks/useNotCompared')>()),
  useNotCompared: () => nothingCancelled,
}))

vi.mock('../../hooks/useMetrics', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks/useMetrics')>()
  return {
    ...actual,
    useRegistrationMetrics: vi.fn(() => ({ data: null, isLoading: false, error: null })),
    useRetentionMetrics: vi.fn(() => ({ data: null, isLoading: false, error: null })),
    useHistoricalTrends: vi.fn(() => ({ data: null, isLoading: false, error: null })),
    useWaitlistMetrics: () => ({ data: waitlistData, isLoading: false, error: null }),
  }
})
vi.mock('../../hooks/useMetricsSessions', () => ({
  useMetricsSessions: vi.fn(() => ({ data: [] })),
}))

const { default: CancellationAnalysis } =
  await import('../../pages/metrics/registration/CancellationAnalysis')
const { default: WaitlistAnalysis } =
  await import('../../pages/metrics/registration/WaitlistAnalysis')

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-06-15T12:00:00Z'))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('Registration analysis tables', () => {
  it('cancellation-analysis', () => {
    const { container } = render(<CancellationAnalysis />)
    expectFixture('table', 'cancellation-analysis', tablesOf(container, 'table', 2))
  })

  it('waitlist-analysis', () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <WaitlistAnalysis />
      </QueryClientProvider>
    )
    expectFixture('table', 'waitlist-analysis', tablesOf(container))
    // The Session Details card (head bar + scroll wrap + table); the chart-legend tables sit elsewhere.
    expectFixture(
      'table',
      'waitlist-analysis-card',
      tablesOf(container, '.card-lodge:has(> .overflow-x-auto > table)')
    )
  })
})
