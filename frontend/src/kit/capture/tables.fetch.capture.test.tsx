// Commit A for plan 04 (tables, fetch-driven Analytics pages): ForecastPage and SessionAvailability.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import type { ForecastResponse, SessionForecast, WeekOption } from '../../types/forecast'
import { NO_PROGRAMS } from '../../test/forecastPrograms'
import { sectionTotals } from '../../test/forecastTotals'
import { expectFixture } from './fixture'
import { tablesOf } from './tablesOf'
import { CAPTURE_WAIT } from './wait'

const mockFetch = vi.fn()
globalThis.fetch = mockFetch

vi.mock('../../hooks/useCurrentYear', () => ({
  useCurrentYear: () => ({ currentYear: 2026, availableYears: [2024, 2025, 2026] }),
}))

const mockUseMetricsSession = vi.fn()
vi.mock('../../hooks/useMetricsSession', () => ({
  useMetricsSession: () => mockUseMetricsSession(),
}))

vi.mock('../../lib/pocketbase', () => ({
  pb: { authStore: { token: 'test-token' } },
}))

vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: mockFetch, isAuthenticated: true }),
}))

const mockWeekOptions: { data: WeekOption[] } = { data: [] }
vi.mock('../../hooks/useWeekOptions', () => ({
  useWeekOptions: () => mockWeekOptions,
}))

const { default: ForecastPage } = await import('../../pages/metrics/registration/ForecastPage')
const { default: SessionAvailability } =
  await import('../../pages/metrics/registration/SessionAvailability')

function renderWithProviders(ui: React.ReactElement) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>
  )
}

function forecastSession(overrides: Partial<SessionForecast> = {}): SessionForecast {
  return {
    session_cm_id: 1001,
    session_name: 'Session 1',
    session_type: 'main',
    participant_goal: 100,
    price: 5000,
    enrolled: 80,
    waitlisted: 3,
    pct_of_goal: 80.0,
    prior_year_count: 75,
    two_year_prior_count: 70,
    participants_vs_budget: -20,
    participants_vs_prior_year: 5,
    budget_revenue: 500000,
    actual_revenue: 400000,
    revenue_delta: -100000,
    revenue_pct: 80.0,
    enrolled_boys: null,
    enrolled_girls: null,
    ...overrides,
  }
}

const AVAILABILITY = {
  sessions: [
    {
      session_cm_id: 1001,
      session_name: 'Starter Camp',
      session_type: 'main',
      sort_order: 0,
      girls: {
        min_grade: 2,
        max_grade: 6,
        enrolled: 20,
        waitlisted: 0,
        capacity: 36,
        status: 'open',
        waitlisted_by_grade: {},
        waitlisted_persons: [],
      },
      boys: {
        min_grade: 2,
        max_grade: 6,
        enrolled: 18,
        waitlisted: 0,
        capacity: 36,
        status: 'open',
        waitlisted_by_grade: {},
        waitlisted_persons: [],
      },
    },
    {
      session_cm_id: 1002,
      session_name: 'Session 2',
      session_type: 'main',
      sort_order: 1,
      girls: {
        min_grade: 2,
        max_grade: 10,
        enrolled: 50,
        waitlisted: 3,
        capacity: 60,
        status: 'full',
        waitlisted_by_grade: {},
        waitlisted_persons: [],
      },
      boys: {
        min_grade: 2,
        max_grade: 10,
        enrolled: 48,
        waitlisted: 0,
        capacity: 60,
        status: 'limited',
        waitlisted_by_grade: {},
        waitlisted_persons: [],
      },
    },
  ],
  ag_sessions: [
    {
      session_cm_id: 2001,
      session_name: 'AG Session 2',
      parent_session_name: 'Session 2',
      min_grade: 4,
      max_grade: 10,
      enrolled: 10,
      waitlisted: 0,
      capacity: 24,
      status: 'open',
      waitlisted_by_grade: {},
      waitlisted_persons: [],
    },
  ],
  teen_sessions: [
    {
      session_cm_id: 3001,
      session_name: 'Teen Leaders',
      session_type: 'tli',
      min_grade: 11,
      max_grade: 12,
      enrolled: 8,
      waitlisted: 1,
      capacity: 12,
      status: 'limited',
      waitlisted_by_grade: {},
      waitlisted_persons: [],
    },
  ],
  limited_threshold: 80,
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-06-15T12:00:00Z'))
  vi.clearAllMocks()
  mockUseMetricsSession.mockReturnValue({
    selectedSessionCmId: null,
    selectedSession: undefined,
    sessions: [],
    isLoading: false,
    setSelectedSessionCmId: vi.fn(),
    clearSession: vi.fn(),
    viewMode: 'all' as const,
    setViewMode: vi.fn(),
    sessionTypesParam: 'main,embedded,ag,quest',
    activeSessionTypes: ['main', 'embedded', 'ag', 'quest'],
    durationParam: undefined,
    campSessions: [],
    questSessions: [],
    expandedRetention: false,
    setExpandedRetention: vi.fn(),
    compareYear: null,
    setCompareYear: vi.fn(),
    isComparing: false,
  })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('Analytics pages (fetch)', () => {
  it('forecast-page', async () => {
    const sessions = [
      forecastSession(),
      forecastSession({
        session_cm_id: 1002,
        session_name: 'Session 2',
        revenue_delta: 25000,
        participants_vs_budget: 4,
      }),
      forecastSession({
        session_cm_id: 2001,
        session_name: 'Teen Quests',
        session_type: 'quest',
        price: null,
      }),
    ]
    const response: ForecastResponse = {
      year: 2026,
      sessions,
      grand_total: forecastSession({
        session_cm_id: 0,
        session_name: 'Grand Total',
        session_type: 'total',
        price: null,
      }),
      week_number: null,
      day_offset: null,
      prior_basis: 'final',
      section_totals: sectionTotals(sessions),
    }
    mockFetch.mockImplementation(async (url: string) => ({
      ok: true,
      json: async () => (url.includes('/forecast/programs') ? NO_PROGRAMS : response),
    }))
    const { container } = renderWithProviders(<ForecastPage />)
    await vi.waitFor(() => screen.getAllByText('Teen Quests'), { timeout: 3000 })
    expectFixture('table', 'forecast-page', tablesOf(container, 'table', 1))
  })

  it('session-availability', async () => {
    mockFetch.mockResolvedValue({ ok: true, json: async () => AVAILABILITY })
    const { container } = renderWithProviders(<SessionAvailability />)
    await waitFor(() => screen.getByText('Starter Camp'), CAPTURE_WAIT)
    expectFixture('table', 'session-availability', tablesOf(container))
  })
})
