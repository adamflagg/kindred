import { render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SessionForecast, ForecastResponse, WeekOption } from '../../../types/forecast'
import { NO_PROGRAMS } from '../../../test/forecastPrograms'
import { sectionTotals } from '../../../test/forecastTotals'
import { forecastCsvHeaders, forecastCsvRows, forecastSortValue } from './forecastRows'

// Mock fetch for API call
const mockFetch = vi.fn()
globalThis.fetch = mockFetch

// Mock useCurrentYear
vi.mock('../../../hooks/useCurrentYear', () => ({
  useCurrentYear: () => ({ currentYear: 2026, availableYears: [2024, 2025, 2026] }),
}))

// Mock useMetricsSession
const mockUseMetricsSession = vi.fn()
vi.mock('../../../hooks/useMetricsSession', () => ({
  useMetricsSession: () => mockUseMetricsSession(),
}))

// Mock pocketbase
vi.mock('../../../lib/pocketbase', () => ({
  pb: { authStore: { token: 'test-token' } },
}))

// Mock useApiWithAuth
vi.mock('../../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: mockFetch,
    isAuthenticated: true,
  }),
}))

// Mock useWeekOptions — returns empty array by default (no Today option) so the
// useEffect inside ForecastPage doesn't change dayOffset during tests
const mockWeekOptions: { data: WeekOption[] } = { data: [] }
vi.mock('../../../hooks/useWeekOptions', () => ({
  useWeekOptions: () => mockWeekOptions,
}))

function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  })
}

function renderWithProviders(ui: React.ReactElement) {
  const queryClient = createTestQueryClient()
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>
  )
}

// ---------- helpers ----------

function session(overrides: Partial<SessionForecast> = {}): SessionForecast {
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

function grandTotal(overrides: Partial<SessionForecast> = {}): SessionForecast {
  return session({
    session_cm_id: 0,
    session_name: 'Grand Total',
    session_type: 'total',
    price: null,
    ...overrides,
  })
}

function mockResponse(
  sessions: SessionForecast[],
  grand_total_overrides: Partial<SessionForecast> = {},
  extra: Partial<ForecastResponse> = {}
): ForecastResponse {
  return {
    year: 2026,
    sessions,
    grand_total: grandTotal(grand_total_overrides),
    week_number: null,
    day_offset: null,
    prior_basis: 'final',
    section_totals: sectionTotals(sessions),
    ...extra,
  }
}

function setupMockFetch(response: ForecastResponse) {
  mockFetch.mockImplementation(async (url: string) => ({
    ok: true,
    json: async () => (url.includes('/forecast/programs') ? NO_PROGRAMS : response),
  }))
}

// Default metrics session state: all sessions view
function defaultMetricsSession() {
  return {
    selectedSessionCmId: null,
    selectedSession: undefined,
    sessions: [],
    isLoading: false,
    setSelectedSessionCmId: vi.fn(),
    clearSession: vi.fn(),
    viewMode: 'all' as const,
    setViewMode: vi.fn(),
    activeSessionTypes: ['main', 'embedded', 'ag', 'quest'],
    sessionTypesParam: 'main,embedded,ag,quest',
    campSessions: [],
    questSessions: [],
    expandedRetention: false,
    setExpandedRetention: vi.fn(),
    compareYear: null,
    setCompareYear: vi.fn(),
    isComparing: false,
  }
}

// Lazy-load the component after mocks are set up
const { default: ForecastPage } = await import('./ForecastPage')

const S1 = session({
  session_cm_id: 1001,
  session_name: 'Session 1',
  enrolled: 60,
  participant_goal: 100,
  pct_of_goal: 60,
  participants_vs_budget: -40,
})
const S2 = session({
  session_cm_id: 1002,
  session_name: 'Session 2',
  enrolled: 30,
  participant_goal: null,
  pct_of_goal: null,
  participants_vs_budget: null,
  budget_revenue: null,
  actual_revenue: null,
  revenue_delta: null,
  revenue_pct: null,
})
/** What the server sends: Enrolled is everyone, the goal and the % count only Session 1. */
const CAMP_TOTAL = grandTotal({
  session_name: 'Total',
  enrolled: 90,
  goal_enrolled: 60,
  participant_goal: 100,
  pct_of_goal: 60,
  participants_vs_budget: -40,
  waitlisted: null,
  budget_revenue: null,
  actual_revenue: null,
  revenue_delta: null,
  revenue_pct: null,
})

describe('ForecastPage: a total counts only the sessions whose goal is set', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockUseMetricsSession.mockReturnValue(defaultMetricsSession())
  })

  it('says how many campers the headline and the total compare, and who is left out', async () => {
    setupMockFetch(mockResponse([S1, S2], CAMP_TOTAL, { section_totals: { camp: CAMP_TOTAL } }))
    renderWithProviders(<ForecastPage />)

    const headline = await screen.findByText(/enrolled in sessions with a goal/)
    expect(headline.parentElement).toHaveTextContent('60/100 enrolled in sessions with a goal')
    expect(headline.parentElement).toHaveTextContent('60.0% of goal')
    const notes = await screen.findByTestId('forecast-session-notes')
    expect(notes).toHaveTextContent(
      "Total's Goal, % Goal, vs Budget and revenue count only sessions whose goal is set: 60 of 90 campers. Left out: Session 2 30."
    )
    // The Enrolled total stays everyone
    const total = screen.getByText('At Camp').closest('tr')!
    expect(within(total).getByText('90')).toBeInTheDocument()
  })

  it('writes nothing new when every session has a goal', async () => {
    const all = grandTotal({
      session_name: 'Total',
      enrolled: 60,
      goal_enrolled: 60,
      participant_goal: 100,
      pct_of_goal: 60,
    })
    setupMockFetch(
      mockResponse(
        [
          S1,
          session({
            session_cm_id: 1003,
            session_name: 'Session 3',
            enrolled: 0,
            participant_goal: 0,
          }),
        ],
        all,
        {
          section_totals: { camp: all },
        }
      )
    )
    renderWithProviders(<ForecastPage />)
    await screen.findByText('Enrollment Forecast')
    expect(screen.getByText(/60\/100/).parentElement).toHaveTextContent(
      '60/100 enrolled(60.0% of goal)'
    )
    expect(screen.queryByText(/with a goal/)).toBeNull()
    expect(screen.queryByText(/Left out/)).toBeNull()
  })

  it('exports the same figures the total row shows', () => {
    const rows = forecastCsvRows(
      [
        {
          key: 'camp',
          label: 'At Camp',
          groups: [
            { session: S1, cabins: [] },
            { session: S2, cabins: [] },
          ],
          outside: [],
          total: CAMP_TOTAL,
          withTotal: true,
        },
      ],
      { year: 2026, withSection: false, grandTotal: null, showPrior: false }
    )
    expect(rows.at(-1)).toEqual([
      'Total',
      100,
      null,
      90,
      null,
      null,
      null,
      60,
      -40,
      null,
      null,
      null,
      null,
      null,
    ])
  })
})

describe("ForecastPage: a session's Max beside its goal (#2942, owner 2026-12-23)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockUseMetricsSession.mockReturnValue(defaultMetricsSession())
  })

  const WITH_MAX = { ...S1, max: 110, places_left: 50 }
  const FULL = { ...S2, session_cm_id: 1003, session_name: 'Session 3', max: 28, places_left: -2 }
  const cellsOf = async (name: string) => {
    const at = (await screen.findAllByRole('columnheader')).map((h) =>
      h.textContent.replace(/[↑↓↕]/g, '')
    )
    const row = within(screen.getByText(name, { selector: 'td' }).closest('tr')!).getAllByRole(
      'cell'
    )
    return (head: string) => row[at.indexOf(head)]?.textContent
  }
  const show = (sessions: SessionForecast[], total: SessionForecast = CAMP_TOTAL) => {
    setupMockFetch(mockResponse(sessions, total, { section_totals: { camp: total } }))
    renderWithProviders(<ForecastPage />)
  }

  it('shows the Max and the places left, or how far over it a session is', async () => {
    show([WITH_MAX, FULL])
    const one = await cellsOf('Session 1')
    expect([one('Goal'), one('Max'), one('Places left')]).toEqual(['100', '110', '50'])
    const three = await cellsOf('Session 3')
    expect([three('Max'), three('Places left')]).toEqual(['28', '2 over'])
  })

  it('says "Max not set" when none is typed, naming the cabin it waits on', async () => {
    show([S1, { ...S2, max: null, max_missing: ['Session 2a'] }])
    const one = await cellsOf('Session 1')
    expect([one('Max'), one('Places left')]).toEqual(['Max not set', '---'])
    expect((await cellsOf('Session 2'))('Max')).toBe('Max not set')
    // Said under the table, as a missing goal is: in the cell it pushed the last column off a 1440px screen
    expect(await screen.findByTestId('forecast-session-notes')).toHaveTextContent(
      "Session 2's Max is not set until Session 2a has one too."
    )
  })

  it("the total's Max counts only the sessions that have one, and names the rest", async () => {
    show([WITH_MAX, S2], { ...CAMP_TOTAL, max: 110, max_enrolled: 60, places_left: 50 })
    const total = await cellsOf('At Camp')
    expect([total('Max'), total('Enrolled'), total('Places left')]).toEqual(['110', '90', '50'])
    expect(await screen.findByTestId('forecast-session-notes')).toHaveTextContent(
      "Total's Max and Places left count only sessions whose Max is set: 60 of 90 campers. Left out: Session 2 30."
    )
  })

  it('sorts and exports both', async () => {
    expect(forecastSortValue(WITH_MAX, 'max')).toBe(110)
    expect(forecastSortValue(FULL, 'placesLeft')).toBe(-2)
    expect(forecastCsvHeaders('unavailable', false).slice(0, 9)).toEqual([
      'Session',
      'Goal',
      'Max',
      'Enrolled',
      'Boys',
      'Girls',
      'Waitlisted',
      '% Goal',
      'vs Budget',
    ])
    expect(forecastCsvHeaders('unavailable', false)[9]).toBe('Places left')
  })
})
