// Kit capture 02a (tiles): WaitlistAnalysis's duration tiles, under the page test's hook mocks.
// Fixtures generated on the unmigrated code (commit A).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import WaitlistAnalysis from '../../pages/metrics/registration/WaitlistAnalysis'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

const mockWaitlistData = {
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
      waitlisted: 3,
      no_enrollment: 1,
      has_enrollment: 2,
      accepted: 2,
      declined: 0,
      enrolled_in: [{ session_cm_id: 1002, session_name: 'Session 2', count: 2 }],
    },
    {
      session_cm_id: 1002,
      session_name: 'Session 2',
      waitlisted: 2,
      no_enrollment: 1,
      has_enrollment: 1,
      accepted: 2,
      declined: 1,
      enrolled_in: [{ session_cm_id: 1001, session_name: 'Session 1', count: 1 }],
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

// Mock hooks
const mockUseWaitlistMetrics = vi.fn()
// The pages wait for the session lineage map; no comparison is drawn here, so an empty map does.
vi.mock('../../hooks/useSessionLineages', async () => {
  const { loadedLineages } = await import('../../test/lineageFixtures')
  return { useSessionLineages: vi.fn(() => loadedLineages()) }
})
vi.mock('../../hooks/useMetrics', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks/useMetrics')>()
  return {
    ...actual,
    useRegistrationMetrics: vi.fn(() => ({ data: null, isLoading: false, error: null })),
    useRetentionMetrics: vi.fn(() => ({ data: null, isLoading: false, error: null })),
    useHistoricalTrends: vi.fn(() => ({ data: null, isLoading: false, error: null })),
    useWaitlistMetrics: (...args: unknown[]) => mockUseWaitlistMetrics(...args),
  }
})

// The compare hook maps the picked session through each year's session list
vi.mock('../../hooks/useMetricsSessions', () => ({
  useMetricsSessions: vi.fn(() => ({ data: [] })),
}))

vi.mock('../../hooks/useCurrentYear', () => ({
  useCurrentYear: vi.fn(() => ({ currentYear: 2026 })),
  CurrentYearContext: { Provider: ({ children }: { children: React.ReactNode }) => children },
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
  })),
}))

// Mock useDrilldown hook
const mockSetFilter = vi.fn()
const MockDrilldownModal = () => null
vi.mock('../../hooks/useDrilldown', () => ({
  useDrilldown: vi.fn(() => ({
    filter: null,
    setFilter: mockSetFilter,
    clearFilter: vi.fn(),
    DrilldownModal: MockDrilldownModal,
  })),
}))

describe('waitlist analysis capture', () => {
  it('waitlist-duration', () => {
    mockUseWaitlistMetrics.mockReturnValue({
      data: {
        ...mockWaitlistData,
        avg_days_to_acceptance: 12.4,
        median_days_to_acceptance: 9,
        avg_days_to_decline: 20.2,
        median_days_to_decline: 18,
      },
      isLoading: false,
      error: null,
    })
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <WaitlistAnalysis />
      </QueryClientProvider>
    )
    const grid = screen.getByText('Avg Wait to Accept').parentElement?.parentElement
    if (!grid) throw new Error('duration tiles not found')
    expectFixture('tile', 'waitlist-duration', normalisedOuterHtml(grid))
  })

  it('card surfaces: waitlist analysis session details', () => {
    mockUseWaitlistMetrics.mockReturnValue({
      data: mockWaitlistData,
      isLoading: false,
      error: null,
    })
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <WaitlistAnalysis />
      </QueryClientProvider>
    )
    const card = screen.getByText('Session Details').closest('.card-lodge')
    if (!card) throw new Error('session details card not found')
    expectFixture('card', 'waitlist-analysis-535', normalisedOuterHtml(card))
  })
})
