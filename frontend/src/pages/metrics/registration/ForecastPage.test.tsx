import { picked } from '../../../test/pickedContext'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SessionForecast, ForecastResponse, WeekOption } from '../../../types/forecast'
import { NO_PROGRAMS } from '../../../test/forecastPrograms'
import { sectionTotals } from '../../../test/forecastTotals'
import { storeSessionNames } from '../../../test/sessionNames'

storeSessionNames()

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

describe('ForecastPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockUseMetricsSession.mockReturnValue(defaultMetricsSession())
  })

  it('keeps the page and says in one line what could not be read, until Try again brings it', async () => {
    setupMockFetch(mockResponse([session()], {}, { not_loaded: ['prior'] }))
    renderWithProviders(<ForecastPage />)

    const line = await screen.findByText(
      /2025 could not be loaded, so nothing is compared with it\./
    )
    expect(screen.getByRole('heading', { name: 'Enrollment Forecast' })).toBeInTheDocument()

    setupMockFetch(mockResponse([session()]))
    fireEvent.click(within(line).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.queryByText(/could not be loaded/)).toBeNull())
  })

  it('says nothing about a part when every read worked', async () => {
    setupMockFetch(mockResponse([session()]))
    renderWithProviders(<ForecastPage />)

    await screen.findByRole('heading', { name: 'Enrollment Forecast' })
    expect(screen.queryByText(/could not be loaded|couldn't be read/)).toBeNull()
  })

  it('writes a revenue shortfall with the true minus sign (decision 43)', async () => {
    setupMockFetch(mockResponse([session({ revenue_delta: -100000 })]))

    renderWithProviders(<ForecastPage />)

    await waitFor(() => {
      expect(screen.getAllByText('\u2212$100,000').length).toBeGreaterThan(0)
    })
    expect(screen.queryByText('-$100,000')).toBeNull()
  })

  // ---------- section headings ----------

  it('shows section headings when both camp and quest sessions present', async () => {
    const campSession = session({
      session_cm_id: 1001,
      session_name: 'Session 1',
      session_type: 'main',
    })
    const questSession = session({
      session_cm_id: 2001,
      session_name: 'Teen Quests',
      session_type: 'quest',
    })
    setupMockFetch(mockResponse([campSession, questSession]))

    renderWithProviders(<ForecastPage />)

    await waitFor(() => {
      expect(screen.getByText('At Camp')).toBeInTheDocument()
      expect(screen.getByText('Quests')).toBeInTheDocument()
    })
  })

  it('hides section headings when only camp sessions present', async () => {
    const campSession = session({
      session_cm_id: 1001,
      session_name: 'Session 1',
      session_type: 'main',
    })
    setupMockFetch(mockResponse([campSession]))

    renderWithProviders(<ForecastPage />)

    await waitFor(() => {
      expect(screen.getByText('Session 1')).toBeInTheDocument()
    })

    expect(screen.queryByText('At Camp')).not.toBeInTheDocument()
    expect(screen.queryByText('Quests')).not.toBeInTheDocument()
  })

  it('hides section headings when only quest sessions present', async () => {
    const questSession = session({
      session_cm_id: 2001,
      session_name: 'Teen Quests',
      session_type: 'quest',
    })
    setupMockFetch(mockResponse([questSession]))

    renderWithProviders(<ForecastPage />)

    await waitFor(() => {
      expect(screen.getByText('Teen Quests')).toBeInTheDocument()
    })

    expect(screen.queryByText('At Camp')).not.toBeInTheDocument()
    // "Quests" as a heading should not appear when it's the only section
    // (check there's no heading element — the session name itself will exist in the row)
    const questHeadings = screen.queryAllByText('Quests')
    // With one section, no section heading should exist
    expect(questHeadings).toHaveLength(0)
  })

  // ---------- empty sections ----------

  it('does not render a table for an empty section', async () => {
    const campSession = session({
      session_cm_id: 1001,
      session_name: 'Session 1',
      session_type: 'main',
    })
    setupMockFetch(mockResponse([campSession]))

    renderWithProviders(<ForecastPage />)

    await waitFor(() => {
      expect(screen.getByText('Session 1')).toBeInTheDocument()
    })

    // Only one table should be rendered (camp)
    const tables = screen.getAllByRole('table')
    expect(tables).toHaveLength(1)
  })

  // ---------- section totals ----------

  it('shows section total when section has 2+ rows', async () => {
    const s1 = session({
      session_cm_id: 1001,
      session_name: 'Session 1',
      session_type: 'main',
      enrolled: 50,
    })
    const s2 = session({
      session_cm_id: 1002,
      session_name: 'Session 2',
      session_type: 'main',
      enrolled: 80,
    })
    setupMockFetch(mockResponse([s1, s2]))

    renderWithProviders(<ForecastPage />)

    await waitFor(() => {
      expect(screen.getByText('Session 1')).toBeInTheDocument()
      expect(screen.getByText('Session 2')).toBeInTheDocument()
    })

    // The section total label should appear
    expect(screen.getByText('At Camp')).toBeInTheDocument()
  })

  it('hides section total when section has only 1 row', async () => {
    const s1 = session({ session_cm_id: 1001, session_name: 'Session 1', session_type: 'main' })
    setupMockFetch(mockResponse([s1]))

    renderWithProviders(<ForecastPage />)

    await waitFor(() => {
      expect(screen.getByText('Session 1')).toBeInTheDocument()
    })

    // With a single section and single row, no total row should appear
    // tfoot should not be present
    const tables = screen.getAllByRole('table')
    for (const table of tables) {
      const tfoot = table.querySelector('tfoot')
      expect(tfoot).toBeNull()
    }
  })

  // ---------- single session selected ----------

  it('hides totals when single session selected returns 1 row', async () => {
    // Single session, no AG child → 1 row → no section total needed
    mockUseMetricsSession.mockReturnValue({
      ...defaultMetricsSession(),
      selectedSessionCmId: 1001,
    })

    const s1 = session({ session_cm_id: 1001, session_name: 'Session 1', session_type: 'main' })
    setupMockFetch(mockResponse([s1]))

    renderWithProviders(<ForecastPage />)

    await waitFor(() => {
      expect(screen.getByText('Session 1')).toBeInTheDocument()
    })

    // 1 row → no tfoot in any table
    const tables = screen.getAllByRole('table')
    for (const table of tables) {
      const tfoot = table.querySelector('tfoot')
      expect(tfoot).toBeNull()
    }
  })

  it('a picked session with an all-gender cabin needs no total: its own row counts the cabin', async () => {
    mockUseMetricsSession.mockReturnValue({
      ...defaultMetricsSession(),
      selectedSessionCmId: 1002,
    })

    const mainSession = session({
      session_cm_id: 1002,
      session_name: 'Session 2',
      session_type: 'main',
      enrolled: 95,
    })
    const agSession = session({
      session_cm_id: 2002,
      session_name: 'AG Session 2',
      session_type: 'ag',
      parent_cm_id: 1002,
      enrolled: 15,
    })
    setupMockFetch(mockResponse([mainSession, agSession], { enrolled: 95 }))

    renderWithProviders(<ForecastPage />)

    await waitFor(() => {
      expect(screen.getByText('Session 2')).toBeInTheDocument()
      // sessionName("AG Session 2", undefined, 'short') → "AG 2"
      expect(screen.getByText('incl. AG 2')).toBeInTheDocument()
    })

    expect(document.querySelector('tfoot')).toBeNull()
  })

  // ---------- grand total ----------

  it('shows grand total when 2+ sections visible', async () => {
    const campSession = session({
      session_cm_id: 1001,
      session_name: 'Session 1',
      session_type: 'main',
      enrolled: 80,
    })
    const questSession = session({
      session_cm_id: 2001,
      session_name: 'Teen Quests',
      session_type: 'quest',
      enrolled: 20,
    })
    setupMockFetch(mockResponse([campSession, questSession], { enrolled: 100 }))

    renderWithProviders(<ForecastPage />)

    await waitFor(() => {
      expect(screen.getByText('Session 1')).toBeInTheDocument()
      expect(screen.getByText('Teen Quests')).toBeInTheDocument()
    })

    // The row the backend's grand_total fills
    expect(screen.getByText('Summer total')).toBeInTheDocument()
  })

  it('several picked: a total is named for what it adds up, never for a group picked in part (#3513)', async () => {
    const row = (session_cm_id: number, session_name: string, session_type: string) =>
      session({ session_cm_id, session_name, session_type, enrolled: 40 })
    const rows = [
      row(1001, 'Session 1', 'main'),
      row(1002, 'Session 2', 'main'),
      row(2001, 'River Quest', 'quest'),
      row(2002, 'Ridge Quest', 'quest'),
    ]
    mockUseMetricsSession.mockReturnValue({
      ...defaultMetricsSession(),
      ...picked('?session=quests,1001,1002'),
    })
    setupMockFetch(mockResponse(rows, { enrolled: 160 }))
    renderWithProviders(<ForecastPage />)
    await screen.findByText('River Quest')
    const names = screen
      .getAllByRole('row')
      .map((tr) => tr.firstElementChild?.textContent)
      .filter((name) => !name?.startsWith('Session'))
    expect(names).toEqual(['Total', 'Ridge Quest', 'River Quest', 'Quests', 'Everything picked'])
  })

  it('hides grand total when only 1 section visible', async () => {
    const s1 = session({
      session_cm_id: 1001,
      session_name: 'Session 1',
      session_type: 'main',
      enrolled: 50,
    })
    const s2 = session({
      session_cm_id: 1002,
      session_name: 'Session 2',
      session_type: 'main',
      enrolled: 80,
    })
    setupMockFetch(mockResponse([s1, s2], { enrolled: 130 }))

    renderWithProviders(<ForecastPage />)

    await waitFor(() => {
      expect(screen.getByText('Session 1')).toBeInTheDocument()
      expect(screen.getByText('Session 2')).toBeInTheDocument()
    })

    expect(screen.queryByText('Summer total')).not.toBeInTheDocument()
  })

  it('hides grand total when single session is selected even with 2 sections', async () => {
    mockUseMetricsSession.mockReturnValue({
      ...defaultMetricsSession(),
      selectedSessionCmId: 1001,
    })

    const campSession = session({
      session_cm_id: 1001,
      session_name: 'Session 1',
      session_type: 'main',
    })
    const questSession = session({
      session_cm_id: 2001,
      session_name: 'Teen Quests',
      session_type: 'quest',
    })
    setupMockFetch(mockResponse([campSession, questSession]))

    renderWithProviders(<ForecastPage />)

    await waitFor(() => {
      expect(screen.getByText('Session 1')).toBeInTheDocument()
    })

    expect(screen.queryByText('Summer total')).not.toBeInTheDocument()
  })

  // ---------- fee column removed ----------

  it('does not render a Fee column header', async () => {
    const s1 = session({ session_cm_id: 1001, session_name: 'Session 1', session_type: 'main' })
    setupMockFetch(mockResponse([s1]))

    renderWithProviders(<ForecastPage />)

    await waitFor(() => {
      expect(screen.getByText('Session 1')).toBeInTheDocument()
    })

    expect(screen.queryByText('Fee')).not.toBeInTheDocument()
  })

  it('does not render the price in rows (no price column)', async () => {
    const s1 = session({
      session_cm_id: 1001,
      session_name: 'Session 1',
      session_type: 'main',
      price: 5000,
    })
    setupMockFetch(mockResponse([s1]))

    renderWithProviders(<ForecastPage />)

    await waitFor(() => {
      expect(screen.getByText('Session 1')).toBeInTheDocument()
    })

    // $5,000 should not appear as a standalone cell (no price column)
    expect(screen.queryByText('$5,000')).not.toBeInTheDocument()
  })

  // ---------- gender (B / G) column ----------

  it('renders B / G column header', async () => {
    const s1 = session({ session_cm_id: 1001, session_name: 'Session 1', session_type: 'main' })
    setupMockFetch(mockResponse([s1]))

    renderWithProviders(<ForecastPage />)

    await waitFor(() => {
      expect(screen.getByText('B / G')).toBeInTheDocument()
    })
  })

  it('renders gender counts with colors when data is present', async () => {
    const s1 = session({
      session_cm_id: 1001,
      session_name: 'Session 1',
      session_type: 'main',
      enrolled_boys: 45,
      enrolled_girls: 35,
    })
    setupMockFetch(mockResponse([s1]))

    renderWithProviders(<ForecastPage />)

    await waitFor(() => {
      expect(screen.getByText('45')).toBeInTheDocument()
      expect(screen.getByText('35')).toBeInTheDocument()
    })

    // Boys in blue, girls in pink
    const boysEl = screen.getByText('45')
    const girlsEl = screen.getByText('35')
    expect(boysEl.className).toContain('text-blue')
    expect(girlsEl.className).toContain('text-pink')
  })

  it('renders dash when gender data is null', async () => {
    const s1 = session({
      session_cm_id: 1001,
      session_name: 'Session 1',
      session_type: 'main',
      enrolled_boys: null,
      enrolled_girls: null,
    })
    setupMockFetch(mockResponse([s1]))

    renderWithProviders(<ForecastPage />)

    await waitFor(() => {
      expect(screen.getByText('Session 1')).toBeInTheDocument()
    })

    expect(screen.getByText('--')).toBeInTheDocument()
  })

  // ---------- summary cards ----------

  it('renders header with enrolled/goal summary', async () => {
    const s1 = session({ session_cm_id: 1001, session_name: 'Session 1', session_type: 'main' })
    setupMockFetch(
      mockResponse([s1], {
        enrolled: 80,
        participant_goal: 100,
        pct_of_goal: 80.0,
      })
    )

    renderWithProviders(<ForecastPage />)

    await waitFor(() => {
      expect(screen.getByText('Enrollment Forecast')).toBeInTheDocument()
      expect(screen.getByText(/80\/100/)).toBeInTheDocument()
      expect(screen.getByText(/80\.0% of goal/)).toBeInTheDocument()
    })
  })
})

describe('ForecastPage — Teen Programs section', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockUseMetricsSession.mockReturnValue({
      ...defaultMetricsSession(),
      sessionTypesParam: 'main,embedded,ag,quest,scit,tli',
    })
  })

  it('renders SCIT and TLI rows under a Teen Programs heading without key collisions', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    setupMockFetch(
      mockResponse(
        [
          session({
            session_cm_id: 1001,
            session_name: 'Session 2',
            session_type: 'main',
            enrolled: 120,
          }),
          session({
            session_cm_id: 0,
            session_name: 'SCIT',
            session_type: 'scit',
            enrolled: 30,
            participant_goal: 50,
          }),
          session({
            session_cm_id: 0,
            session_name: 'TLI',
            session_type: 'tli',
            enrolled: 40,
            participant_goal: 40,
          }),
        ],
        // Grand total reflects displayed teens: main 120 + SCIT 30 + TLI 40 = 190.
        { enrolled: 190 }
      )
    )

    renderWithProviders(<ForecastPage />)

    await waitFor(() => {
      expect(screen.getAllByText('Teen Programs').length).toBeGreaterThanOrEqual(1)
    })
    expect(screen.getByRole('heading', { name: 'Teen Programs' })).toBeInTheDocument()
    expect(screen.getByText('SCIT')).toBeInTheDocument()
    expect(screen.getByText('TLI')).toBeInTheDocument()

    // Teens are a displayed cohort, so the grand total must include them (190),
    // not just the camp sessions (120).
    const grandTotalRow = screen.getByText('Summer total').closest('tr')
    expect(grandTotalRow).not.toBeNull()
    expect(grandTotalRow).toHaveTextContent('190')

    const dupKeyWarning = errorSpy.mock.calls.some((c) => String(c[0]).includes('same key'))
    expect(dupKeyWarning).toBe(false)
    errorSpy.mockRestore()
  })
})

describe('ForecastPage like-with-like (#3209 rows 23, 24, 26)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockUseMetricsSession.mockReturnValue(defaultMetricsSession())
  })

  it('shows --- in the WL cell when waitlisted is null', async () => {
    setupMockFetch(
      mockResponse([session({ session_cm_id: 1, session_name: 'Session 2', waitlisted: null })], {
        waitlisted: null,
      })
    )
    renderWithProviders(<ForecastPage />)
    await waitFor(() => expect(screen.getByText('Session 2')).toBeInTheDocument())
    const row = screen.getByText('Session 2').closest('tr')!
    expect(row.textContent).toContain('---')
    expect(within(row).queryByText('3')).not.toBeInTheDocument()
  })

  it('labels the vs-prior column by the prior basis', async () => {
    setupMockFetch(mockResponse([session()], {}, { prior_basis: 'same_point' }))
    renderWithProviders(<ForecastPage />)
    await waitFor(() => expect(screen.getByText('vs same point')).toBeInTheDocument())
    expect(screen.getByText('Prior Yr')).toBeInTheDocument()
    expect(screen.getByText('2yr Prior')).toBeInTheDocument()
  })

  it('labels the vs-prior column "vs final" for the final basis', async () => {
    setupMockFetch(mockResponse([session()], {}, { prior_basis: 'final' }))
    renderWithProviders(<ForecastPage />)
    await waitFor(() => expect(screen.getByText('vs final')).toBeInTheDocument())
  })

  it("drops the prior columns when the season's dates could not be read, and says why (MG-8)", async () => {
    setupMockFetch(
      mockResponse(
        [session()],
        {},
        { prior_basis: 'unavailable', prior_unavailable_reason: 'season_dates_unreadable' }
      )
    )
    renderWithProviders(<ForecastPage />)
    await waitFor(() => expect(screen.getByText('Session 1')).toBeInTheDocument())
    expect(
      screen.getByText(/No comparison: 2026's registration dates couldn't be read\./)
    ).toBeInTheDocument()
    expect(screen.queryByText('Prior Yr')).not.toBeInTheDocument()
    expect(screen.queryByText('vs final')).not.toBeInTheDocument()
    expect(screen.queryByText('vs same point')).not.toBeInTheDocument()
    expect(screen.queryByText('2yr Prior')).not.toBeInTheDocument()
    // The row's own figures stay: only the comparison goes
    expect(screen.getByText('Session 1')).toBeInTheDocument()
    expect(screen.getByText('% Goal')).toBeInTheDocument()
  })

  it('drops the prior cells from the grand total row too (MG-8)', async () => {
    const campSession = session({
      session_cm_id: 1001,
      session_name: 'Session 1',
      session_type: 'main',
    })
    const questSession = session({
      session_cm_id: 2001,
      session_name: 'Teen Quests',
      session_type: 'quest',
    })
    setupMockFetch(
      mockResponse(
        [campSession, questSession],
        { prior_year_count: 4321, participants_vs_prior_year: -1234, two_year_prior_count: 3210 },
        { prior_basis: 'unavailable', prior_unavailable_reason: 'season_dates_unreadable' }
      )
    )
    renderWithProviders(<ForecastPage />)
    const row = (await screen.findByText('Summer total')).closest('tr')!
    // The section rows drop three cells; the grand total row lines up with them and shows no final
    expect(row.textContent).not.toContain('4,321')
    expect(row.textContent).not.toContain('3,210')
    const sectionRow = screen.getByText('Session 1').closest('tr')!
    expect(row.querySelectorAll('td')).toHaveLength(sectionRow.querySelectorAll('td').length)
  })

  it('a sort on a prior column leaves the rows in order once those columns are gone (MG-8)', async () => {
    const three = [
      session({ session_cm_id: 1, session_name: 'Session 2', participants_vs_prior_year: 1 }),
      session({ session_cm_id: 2, session_name: 'Session 3', participants_vs_prior_year: 20 }),
      session({ session_cm_id: 3, session_name: 'Session 4', participants_vs_prior_year: -3 }),
    ]
    const order = () =>
      screen
        .getAllByRole('row')
        .map((r) => r.querySelector('td')?.textContent ?? '')
        .filter((t) => /^Session \d/.test(t))
    setupMockFetch(mockResponse(three, {}, { prior_basis: 'final' }))
    const { rerender } = renderWithProviders(<ForecastPage />)
    fireEvent.click(await screen.findByRole('button', { name: /^vs final/ }))
    expect(order()).toEqual(['Session 3', 'Session 2', 'Session 4'])

    // A new read (another filter) comes back with the season's dates unusable: the sorted column is gone
    setupMockFetch(
      mockResponse(
        three,
        {},
        { prior_basis: 'unavailable', prior_unavailable_reason: 'season_dates_unreadable' }
      )
    )
    mockUseMetricsSession.mockReturnValue({
      ...defaultMetricsSession(),
      sessionTypesParam: 'main,embedded,ag',
    })
    rerender(
      <QueryClientProvider client={createTestQueryClient()}>
        <MemoryRouter>
          <ForecastPage />
        </MemoryRouter>
      </QueryClientProvider>
    )
    await waitFor(() => expect(screen.queryByRole('button', { name: /^vs final/ })).toBeNull())
    expect(order()).toEqual(['Session 2', 'Session 3', 'Session 4'])
  })

  it('drops the prior columns without a line when the season has no registration dates set (MG-8)', async () => {
    setupMockFetch(
      mockResponse(
        [session()],
        {},
        { prior_basis: 'unavailable', prior_unavailable_reason: 'no_registration_anchor' }
      )
    )
    renderWithProviders(<ForecastPage />)
    await waitFor(() => expect(screen.getByText('Session 1')).toBeInTheDocument())
    expect(screen.queryByText(/No comparison/)).not.toBeInTheDocument()
    expect(screen.queryByText('Prior Yr')).not.toBeInTheDocument()
  })

  it('shows no line on a real comparison', async () => {
    setupMockFetch(mockResponse([session()], {}, { prior_basis: 'final' }))
    renderWithProviders(<ForecastPage />)
    await waitFor(() => expect(screen.getByText('vs final')).toBeInTheDocument())
    expect(screen.queryByText(/No comparison/)).not.toBeInTheDocument()
  })

  it("shows the server's section total, which counts last year's whole scope", async () => {
    const ROWS = [
      session({
        session_cm_id: 1,
        session_name: 'Session 2',
        enrolled: 50,
        prior_year_count: 1,
      }),
      session({
        session_cm_id: 2,
        session_name: 'Session 3',
        enrolled: 30,
        prior_year_count: 1,
      }),
    ]
    setupMockFetch(
      mockResponse(
        ROWS,
        {},
        {
          section_totals: sectionTotals(ROWS, {
            camp: { prior_year_count: 777, two_year_prior_count: 555 },
          }),
        }
      )
    )
    renderWithProviders(<ForecastPage />)
    await waitFor(() => expect(screen.getByText('777')).toBeInTheDocument())
    expect(screen.getByText('555')).toBeInTheDocument()
    expect(screen.getByText('\u2212697')).toBeInTheDocument()
  })
})

describe('ForecastPage on an opening date', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockWeekOptions.data = []
    mockUseMetricsSession.mockReturnValue(defaultMetricsSession())
  })

  // Same day with same day (owner, 2026-12-22): until then the change waited a day and a note explained why
  it.each([0, 7])('compares on day %i as on any other day, with nothing marked', async (day) => {
    setupMockFetch(
      mockResponse(
        [session({ session_name: 'Session 2', participants_vs_prior_year: 5 })],
        {},
        { prior_basis: 'same_point', day_offset: day }
      )
    )
    renderWithProviders(<ForecastPage />)
    await waitFor(() => expect(screen.getByText('Session 2')).toBeInTheDocument())
    const row = screen.getByText('Session 2').closest('tr')!
    expect(within(row).getByText('+5')).toBeInTheDocument()
    expect(screen.getByText('Prior Yr').querySelector('sup')).toBeNull()
    expect(document.body).not.toHaveTextContent(/updates tomorrow|next day/)
  })
})

describe('ForecastPage number format (decision 43)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockUseMetricsSession.mockReturnValue(defaultMetricsSession())
  })

  it('separates the counts, splits the gender pair and writes a negative with a true minus', async () => {
    setupMockFetch(
      mockResponse([
        session({
          session_cm_id: 1,
          session_name: 'Session 2',
          participant_goal: 2600,
          enrolled: 1350,
          enrolled_boys: 1000,
          enrolled_girls: 350,
          participants_vs_budget: -1250,
          participants_vs_prior_year: -56,
        }),
      ])
    )
    renderWithProviders(<ForecastPage />)
    await waitFor(() => expect(screen.getByText('Session 2')).toBeInTheDocument())
    const row = screen.getByText('Session 2').closest('tr')!
    const cells = within(row)
      .getAllByRole('cell')
      .map((c) => c.textContent)
    expect(cells).toEqual(
      expect.arrayContaining(['2,600', '1,350', '1,000 / 350', '\u22121,250', '\u221256'])
    )
  })
})

describe('ForecastPage sort headers (#3207 PR 10 scan)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockWeekOptions.data = []
    mockUseMetricsSession.mockReturnValue(defaultMetricsSession())
  })

  const three = [
    session({ session_cm_id: 1, session_name: 'Session 2', participants_vs_prior_year: 1 }),
    session({ session_cm_id: 2, session_name: 'Session 3', participants_vs_prior_year: 20 }),
    session({ session_cm_id: 3, session_name: 'Session 4', participants_vs_prior_year: -3 }),
  ]
  const order = () =>
    screen
      .getAllByRole('row')
      .map((r) => r.querySelector('td')?.textContent ?? '')
      .filter((t) => /^Session \d/.test(t))

  it('keeps the revenue columns hidden only below lg, with their own padding', async () => {
    setupMockFetch(mockResponse([session()]))
    renderWithProviders(<ForecastPage />)
    const header = (await screen.findByText('Budget Rev')).closest('th')!
    const classes = header.className.split(/\s+/)
    // 6px a side: with a line between columns, 14 of them fit a 1280px screen only so
    expect(classes).toEqual(expect.arrayContaining(['hidden', 'lg:table-cell', 'px-1.5']))
  })

  it('right-aligns a number header over its right-aligned column', async () => {
    setupMockFetch(mockResponse([session()]))
    renderWithProviders(<ForecastPage />)
    const button = (await screen.findByText('Enrolled')).closest('button')!
    expect(button.className).toContain('justify-end')
    expect(screen.getByText('Session').closest('button')!.className).not.toContain('justify-center')
  })

  it('sorts the vs-prior column on a later day', async () => {
    setupMockFetch(mockResponse(three, {}, { prior_basis: 'same_point', day_offset: 3 }))
    renderWithProviders(<ForecastPage />)
    fireEvent.click(await screen.findByRole('button', { name: /^vs same point/ }))
    expect(order()).toEqual(['Session 3', 'Session 2', 'Session 4'])
  })

  it('sorts the vs-prior column on the priority date too', async () => {
    setupMockFetch(mockResponse(three, {}, { prior_basis: 'same_point', day_offset: 0 }))
    renderWithProviders(<ForecastPage />)
    fireEvent.click(await screen.findByRole('button', { name: /^vs same point/ }))
    expect(order()).toEqual(['Session 3', 'Session 2', 'Session 4'])
  })
})

describe('ForecastPage: a refresh that fails after the page is up', () => {
  it('keeps the table under one line until Try again works', async () => {
    mockUseMetricsSession.mockReturnValue(defaultMetricsSession())
    setupMockFetch(mockResponse([session({ session_name: 'Session 2' })]))
    const client = createTestQueryClient()
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <ForecastPage />
        </MemoryRouter>
      </QueryClientProvider>
    )
    await screen.findByText('Session 2')
    mockFetch.mockRejectedValue(new Error('offline'))
    await act(() => client.refetchQueries())
    expect(await screen.findByText(/The last refresh failed/)).toBeInTheDocument()
    expect(screen.getByText('Session 2')).toBeInTheDocument()

    setupMockFetch(mockResponse([session({ session_name: 'Session 2' })]))
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.queryByText(/The last refresh failed/)).toBeNull())
  })
})
