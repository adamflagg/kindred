import { cleanup, render, screen, waitFor, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest'

import { setSessionNames } from '../../../utils/sessionNameBook'
import { storeSessionNames } from '../../../test/sessionNames'

storeSessionNames()

// Mock fetch for API call
const mockFetch = vi.fn()
globalThis.fetch = mockFetch

// Mock useCurrentYear
vi.mock('../../../hooks/useCurrentYear', () => ({
  useCurrentYear: () => ({ currentYear: 2026 }),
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

// Mock useApiWithAuth (useSessionAvailability uses fetchWithAuth which calls fetch internally)
vi.mock('../../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: mockFetch,
    isAuthenticated: true,
  }),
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

// Sample API response
const mockAvailabilityResponse = {
  sessions: [
    {
      session_cm_id: 1001,
      session_name: 'Starter Camp',
      session_type: 'main',
      sort_order: 0,
      min_grade: 2,
      max_grade: 6,
      enrolled: 38,
      max: 72,
      status: 'open',
      girls: {
        enrolled: 20,
        waitlisted: 0,
        waitlisted_by_grade: {},
        waitlisted_persons: [],
      },
      boys: {
        enrolled: 18,
        waitlisted: 0,
        waitlisted_by_grade: {},
        waitlisted_persons: [],
      },
    },
    {
      session_cm_id: 1002,
      session_name: 'Session 2',
      session_type: 'main',
      sort_order: 1,
      min_grade: 2,
      max_grade: 10,
      enrolled: 98,
      max: 98,
      status: 'full',
      girls: {
        enrolled: 50,
        waitlisted: 3,
        waitlisted_by_grade: {},
        waitlisted_persons: [],
      },
      boys: {
        enrolled: 48,
        waitlisted: 0,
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
      max: 24,
      status: 'open',
      waitlisted_by_grade: {},
      waitlisted_persons: [],
    },
  ],
  teen_sessions: [],
  limited_threshold: 80,
}

// Lazy-load the component after mocks are set up
const { default: SessionAvailability } = await import('./SessionAvailability')

describe('SessionAvailability', () => {
  afterEach(() => storeSessionNames())

  beforeEach(() => {
    vi.clearAllMocks()
    // Default mock: all sessions view
    mockUseMetricsSession.mockReturnValue({
      selectedSessionCmId: null,
      pickedSessions: null,
      sessionTypesParam: 'main,embedded,ag,quest',
      activeSessionTypes: ['main', 'embedded', 'ag', 'quest'],
      durationParam: undefined,
    })
  })

  it('renders loading state initially', () => {
    mockFetch.mockReturnValue(new Promise(() => {}))
    renderWithProviders(<SessionAvailability />)
    expect(screen.getByText(/loading/i)).toBeInTheDocument()
  })

  it('lists a camp session by the name staff gave it', async () => {
    mockFetch.mockResolvedValueOnce({ ok: true, json: async () => mockAvailabilityResponse })
    setSessionNames([
      {
        year: 2026,
        cm_id: 1001,
        name: 'Starter Camp',
        session_type: 'main',
        parent_id: 0,
        short_name: 'First Week',
        tiny_name: '',
      },
    ])
    renderWithProviders(<SessionAvailability />)
    expect(await screen.findByText('First Week')).toBeInTheDocument()
    expect(screen.queryByText('Starter Camp')).toBeNull()
  })

  it('sorts by the name it shows, and the file keeps that order', async () => {
    mockFetch.mockResolvedValueOnce({ ok: true, json: async () => mockAvailabilityResponse })
    const named = (cm_id: number, name: string, short_name: string) => ({
      year: 2026,
      cm_id,
      name,
      session_type: 'main',
      parent_id: 0,
      short_name,
      tiny_name: '',
    })
    setSessionNames([named(1001, 'Starter Camp', 'First Week'), named(1002, 'Session 2', 'Second')])
    renderWithProviders(<SessionAvailability />)
    await screen.findByText('First Week')
    fireEvent.click(screen.getByRole('button', { name: /^Session/ }))
    const shown = [
      ...document.querySelectorAll('[data-tour="reg-availability-heatmap"] tbody tr'),
    ].map((tr) => tr.querySelector('td')?.textContent)
    expect(shown.indexOf('First Week')).toBeLessThan(shown.indexOf('Second'))
  })

  it('renders session names from API data', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => mockAvailabilityResponse,
    })

    renderWithProviders(<SessionAvailability />)

    await waitFor(() => {
      expect(screen.getByText('Starter Camp')).toBeInTheDocument()
      expect(screen.getByText('Session 2')).toBeInTheDocument()
    })
  })

  it('sorts the matrix by session name or waitlist, and offers Copy and Download CSV', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => mockAvailabilityResponse,
    })

    renderWithProviders(<SessionAvailability />)

    await waitFor(() => expect(screen.getByText('Starter Camp')).toBeInTheDocument())
    expect(screen.getByRole('button', { name: /download csv/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^copy/i })).toBeInTheDocument()
    const first = () =>
      document.querySelector('[data-tour="reg-availability-heatmap"] tbody tr td')?.textContent
    expect(first()).toBe('Starter Camp')
    fireEvent.click(screen.getByRole('button', { name: /^Session/ }))
    expect(first()).toBe('Session 2')
  })

  it('renders grade columns', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => mockAvailabilityResponse,
    })

    renderWithProviders(<SessionAvailability />)

    await waitFor(() => {
      expect(screen.getByText('Starter Camp')).toBeInTheDocument()
    })

    // Grade headers appear twice (girls + boys columns)
    expect(screen.getAllByText('2nd').length).toBeGreaterThanOrEqual(2)
    expect(screen.getAllByText('10th').length).toBeGreaterThanOrEqual(2)
  })

  it('renders gender section headers', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => mockAvailabilityResponse,
    })

    renderWithProviders(<SessionAvailability />)

    await waitFor(() => {
      expect(screen.getByText('Starter Camp')).toBeInTheDocument()
    })

    // Should have Girls and Boys headers
    expect(screen.getByText("Girls' Availability")).toBeInTheDocument()
    expect(screen.getByText("Boys' Availability")).toBeInTheDocument()
  })

  it('renders AG sessions section', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => mockAvailabilityResponse,
    })

    renderWithProviders(<SessionAvailability />)

    await waitFor(() => {
      expect(screen.getByText('AG 2')).toBeInTheDocument()
    })

    expect(screen.getByText(/ag sessions/i)).toBeInTheDocument()
  })

  it('shortens raw AG cabin names to the short form, as Forecast does', async () => {
    const resp = {
      sessions: [],
      ag_sessions: [
        {
          session_cm_id: 2001,
          session_name: 'All-Gender Cabin-Session 2 (7th & 8th grades)',
          parent_session_name: 'Session 2',
          min_grade: 7,
          max_grade: 8,
          enrolled: 10,
          waitlisted: 0,
          max: 24,
          status: 'open',
          waitlisted_by_grade: {},
          waitlisted_persons: [],
        },
      ],
      teen_sessions: [],
      limited_threshold: 80,
    }

    mockFetch.mockResolvedValueOnce({ ok: true, json: async () => resp })
    renderWithProviders(<SessionAvailability />)

    await waitFor(() => {
      expect(screen.getByText('AG 2 (7-8)')).toBeInTheDocument()
    })
    expect(
      screen.queryByText('All-Gender Cabin-Session 2 (7th & 8th grades)')
    ).not.toBeInTheDocument()
  })

  it('renders a full cell with the full-status colour, not text', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => mockAvailabilityResponse,
    })

    const { container } = renderWithProviders(<SessionAvailability />)

    await waitFor(() => {
      expect(screen.getByText('Session 2')).toBeInTheDocument()
    })

    // The grid is a VISUAL encoding: a cell's status is its background colour
    // and nothing else (kindred#2348 removed the sr-only labels). This asserts
    // the colour, because asserting text here is what made the previous
    // version of this test vacuous -- `getAllByText('Full')` matched the
    // LEGEND, so it passed identically whether or not any cell rendered.
    const fullCells = container.querySelectorAll('td.bg-red-200')
    expect(fullCells.length).toBeGreaterThan(0)
  })

  it('renders page title', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => mockAvailabilityResponse,
    })

    renderWithProviders(<SessionAvailability />)

    await waitFor(() => {
      expect(screen.getByText(/session availability/i)).toBeInTheDocument()
    })
  })

  it('renders color key/legend', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => mockAvailabilityResponse,
    })

    renderWithProviders(<SessionAvailability />)

    await waitFor(() => {
      expect(screen.getByText('Starter Camp')).toBeInTheDocument()
    })

    // Legend items — use exact text unique to the legend
    expect(screen.getByText('Open Space')).toBeInTheDocument()
    expect(screen.getByText('Limited Space')).toBeInTheDocument()
    expect(screen.getAllByText('Full').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('N/A').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('Max not set')).toBeInTheDocument()
  })

  it('passes session_types from metrics session context to API', async () => {
    mockUseMetricsSession.mockReturnValue({
      selectedSessionCmId: null,
      pickedSessions: null,
      sessionTypesParam: 'main,embedded,ag',
      activeSessionTypes: ['main', 'embedded', 'ag'],
      durationParam: undefined,
    })

    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => mockAvailabilityResponse,
    })

    renderWithProviders(<SessionAvailability />)

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalled()
    })

    const fetchUrl = mockFetch.mock.calls[0]![0] as string
    expect(fetchUrl).toContain('session_types=main%2Cembedded%2Cag')
  })

  it('passes session_cm_id from metrics session context to API', async () => {
    mockUseMetricsSession.mockReturnValue({
      selectedSessionCmId: 1001,
      pickedSessions: 1001,
      sessionTypesParam: 'main,embedded,ag,quest',
      activeSessionTypes: ['main', 'embedded', 'ag', 'quest'],
      durationParam: undefined,
    })

    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => mockAvailabilityResponse,
    })

    renderWithProviders(<SessionAvailability />)

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalled()
    })

    const fetchUrl = mockFetch.mock.calls[0]![0] as string
    expect(fetchUrl).toContain('session_cm_id=1001')
  })

  it('does not include session_cm_id when null', async () => {
    mockUseMetricsSession.mockReturnValue({
      selectedSessionCmId: null,
      pickedSessions: null,
      sessionTypesParam: 'main,embedded,ag,quest',
      activeSessionTypes: ['main', 'embedded', 'ag', 'quest'],
      durationParam: undefined,
    })

    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => mockAvailabilityResponse,
    })

    renderWithProviders(<SessionAvailability />)

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalled()
    })

    const fetchUrl = mockFetch.mock.calls[0]![0] as string
    expect(fetchUrl).not.toContain('session_cm_id')
  })

  it('renders per-grade waitlist counts inside cells', async () => {
    const response = {
      sessions: [
        {
          session_cm_id: 1001,
          session_name: 'Session 1',
          session_type: 'main',
          sort_order: 0,
          min_grade: 2,
          max_grade: 10,
          enrolled: 98,
          max: 98,
          status: 'full',
          girls: {
            enrolled: 50,
            waitlisted: 5,
            waitlisted_by_grade: { 4: 3, 6: 2 },
            waitlisted_persons: [],
          },
          boys: {
            enrolled: 48,
            waitlisted: 0,
            waitlisted_by_grade: {},
            waitlisted_persons: [],
          },
        },
      ],
      ag_sessions: [],
      teen_sessions: [],
      limited_threshold: 80,
    }

    mockFetch.mockResolvedValueOnce({ ok: true, json: async () => response })
    renderWithProviders(<SessionAvailability />)

    await waitFor(() => {
      expect(screen.getByText('Session 1')).toBeInTheDocument()
    })

    // Per-grade waitlist count should appear (the "3" for 4th grade girls)
    expect(screen.getByText('3')).toBeInTheDocument()
    // WL column total
    expect(screen.getByText('5')).toBeInTheDocument()
  })

  it('renders dash in WL column when no waitlist', async () => {
    const response = {
      sessions: [
        {
          session_cm_id: 1001,
          session_name: 'Session 1',
          session_type: 'main',
          sort_order: 0,
          min_grade: 2,
          max_grade: 10,
          enrolled: 38,
          max: 120,
          status: 'open',
          girls: {
            enrolled: 20,
            waitlisted: 0,
            waitlisted_by_grade: {},
            waitlisted_persons: [],
          },
          boys: {
            enrolled: 18,
            waitlisted: 0,
            waitlisted_by_grade: {},
            waitlisted_persons: [],
          },
        },
      ],
      ag_sessions: [],
      teen_sessions: [],
      limited_threshold: 80,
    }

    mockFetch.mockResolvedValueOnce({ ok: true, json: async () => response })
    renderWithProviders(<SessionAvailability />)

    await waitFor(() => {
      expect(screen.getByText('Session 1')).toBeInTheDocument()
    })

    // Should have dashes for empty WL columns
    const dashes = screen.getAllByText('—')
    expect(dashes.length).toBeGreaterThanOrEqual(2) // at least girls + boys WL columns
  })

  it('renders WL column headers in sessions table', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => mockAvailabilityResponse,
    })

    renderWithProviders(<SessionAvailability />)

    await waitFor(() => {
      expect(screen.getByText('Starter Camp')).toBeInTheDocument()
    })

    // WL column headers should appear
    const wlHeaders = screen.getAllByText('WL')
    expect(wlHeaders.length).toBeGreaterThanOrEqual(2) // girls + boys
  })

  it('renders waitlist legend items', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => mockAvailabilityResponse,
    })

    renderWithProviders(<SessionAvailability />)

    await waitFor(() => {
      expect(screen.getByText('Starter Camp')).toBeInTheDocument()
    })

    expect(screen.getByText('Waitlisted (grade)')).toBeInTheDocument()
    expect(screen.getByText('Waitlisted (total)')).toBeInTheDocument()
  })

  it('shows tooltip on WL pill hover', async () => {
    const interactionResponse = {
      sessions: [
        {
          session_cm_id: 1001,
          session_name: 'Session 1',
          session_type: 'main',
          sort_order: 0,
          min_grade: 2,
          max_grade: 10,
          enrolled: 90,
          max: 90,
          status: 'full',
          girls: {
            enrolled: 50,
            waitlisted: 8,
            waitlisted_by_grade: { 3: 3, 4: 3, 6: 2 },
            waitlisted_persons: [
              { person_id: 1, first_name: 'Emma', last_name: 'Johnson', position: 1, grade: 3 },
              { person_id: 2, first_name: 'Olivia', last_name: 'Chen', position: 2, grade: 4 },
              { person_id: 3, first_name: 'Sophia', last_name: 'Garcia', position: 3, grade: 4 },
              { person_id: 4, first_name: 'Mia', last_name: 'Williams', position: 4, grade: 6 },
              { person_id: 5, first_name: 'Ava', last_name: 'Davis', position: 5, grade: 4 },
            ],
          },
          boys: {
            enrolled: 40,
            waitlisted: 0,
            waitlisted_by_grade: {},
            waitlisted_persons: [],
          },
        },
      ],
      ag_sessions: [],
      teen_sessions: [],
      limited_threshold: 80,
    }

    mockFetch.mockResolvedValueOnce({ ok: true, json: async () => interactionResponse })
    renderWithProviders(<SessionAvailability />)
    await waitFor(() => {
      expect(screen.getByText('Session 1')).toBeInTheDocument()
    })

    // Find the WL pill (shows "8")
    const pill = screen.getByText('8')
    fireEvent.mouseEnter(pill)

    await waitFor(() => {
      expect(screen.getByText(/8 girls waitlisted/)).toBeInTheDocument()
      expect(screen.getByText(/Emma J\./)).toBeInTheDocument()
      expect(screen.getByText(/\+ 3 more/)).toBeInTheDocument()
    })
  })

  it('hides tooltip on mouse leave from WL pill', async () => {
    const interactionResponse = {
      sessions: [
        {
          session_cm_id: 1001,
          session_name: 'Session 1',
          session_type: 'main',
          sort_order: 0,
          min_grade: 2,
          max_grade: 10,
          enrolled: 90,
          max: 90,
          status: 'full',
          girls: {
            enrolled: 50,
            waitlisted: 3,
            waitlisted_by_grade: { 4: 2, 6: 1 },
            waitlisted_persons: [
              { person_id: 1, first_name: 'Emma', last_name: 'Johnson', position: 1, grade: 4 },
              { person_id: 2, first_name: 'Olivia', last_name: 'Chen', position: 2, grade: 4 },
              { person_id: 3, first_name: 'Sophia', last_name: 'Garcia', position: 3, grade: 6 },
            ],
          },
          boys: {
            enrolled: 40,
            waitlisted: 0,
            waitlisted_by_grade: {},
            waitlisted_persons: [],
          },
        },
      ],
      ag_sessions: [],
      teen_sessions: [],
      limited_threshold: 80,
    }

    mockFetch.mockResolvedValueOnce({ ok: true, json: async () => interactionResponse })
    renderWithProviders(<SessionAvailability />)
    await waitFor(() => {
      expect(screen.getByText('Session 1')).toBeInTheDocument()
    })

    // Find the WL pill (shows "3" as the total count)
    const pill = screen.getByText('3', { selector: 'button.rounded-full' })
    fireEvent.mouseEnter(pill)

    await waitFor(() => {
      expect(screen.getByText(/3 girls waitlisted/)).toBeInTheDocument()
    })

    fireEvent.mouseLeave(pill)

    await waitFor(() => {
      expect(screen.queryByText(/3 girls waitlisted/)).not.toBeInTheDocument()
    })
  })

  // #2100-series a11y sweep: the WL pill was a <span onClick> with no keyboard
  // path at all. It is now a real <button>, so Tab reaches it and Enter/Space
  // fire the same drilldown as a mouse click — for free, from the browser.
  it('opens the drilldown via keyboard (Enter) on the WL pill', async () => {
    const interactionResponse = {
      sessions: [
        {
          session_cm_id: 1001,
          session_name: 'Session 1',
          session_type: 'main',
          sort_order: 0,
          min_grade: 2,
          max_grade: 10,
          enrolled: 90,
          max: 90,
          status: 'full',
          girls: {
            enrolled: 50,
            waitlisted: 5,
            waitlisted_by_grade: { 4: 3, 6: 2 },
            waitlisted_persons: [],
          },
          boys: {
            enrolled: 40,
            waitlisted: 0,
            waitlisted_by_grade: {},
            waitlisted_persons: [],
          },
        },
      ],
      ag_sessions: [],
      teen_sessions: [],
      limited_threshold: 80,
    }

    // The DrillDownModal that opens on click/keypress fetches its own attendee
    // list — respond to that call distinctly so it doesn't choke on the
    // session-availability shape (`res.json()` there must resolve to an array).
    mockFetch.mockImplementation(async (url: string) => {
      if (String(url).includes('/api/metrics/drilldown')) {
        return { ok: true, json: async () => [] }
      }
      return { ok: true, json: async () => interactionResponse }
    })
    renderWithProviders(<SessionAvailability />)
    await waitFor(() => expect(screen.getByText('Session 1')).toBeInTheDocument())

    const pill = screen.getByRole('button', { name: '5' })
    pill.focus()
    await userEvent.keyboard('{Enter}')

    await waitFor(() => {
      const drilldownCall = mockFetch.mock.calls
        .map((c) => String(c[0]))
        .find((u) => u.includes('/api/metrics/drilldown'))
      expect(drilldownCall).toBeDefined()
    })
  })

  it('opens the drilldown via keyboard (Space) on the AG WL pill', async () => {
    const interactionResponse = {
      sessions: [],
      ag_sessions: [
        {
          session_cm_id: 2001,
          session_name: 'AG Session 2',
          parent_session_name: 'Session 2',
          min_grade: 4,
          max_grade: 10,
          enrolled: 10,
          waitlisted: 6,
          max: 24,
          status: 'open',
          waitlisted_by_grade: {},
          waitlisted_persons: [],
        },
      ],
      teen_sessions: [],
      limited_threshold: 80,
    }

    mockFetch.mockImplementation(async (url: string) => {
      if (String(url).includes('/api/metrics/drilldown')) {
        return { ok: true, json: async () => [] }
      }
      return { ok: true, json: async () => interactionResponse }
    })
    renderWithProviders(<SessionAvailability />)
    await waitFor(() => expect(screen.getByText('AG 2')).toBeInTheDocument())

    const pill = screen.getByRole('button', { name: '6' })
    pill.focus()
    await userEvent.keyboard(' ')

    await waitFor(() => {
      const drilldownCall = mockFetch.mock.calls
        .map((c) => String(c[0]))
        .find((u) => u.includes('/api/metrics/drilldown'))
      expect(drilldownCall).toBeDefined()
    })
  })

  it('shows popover on grade cell click', async () => {
    const interactionResponse = {
      sessions: [
        {
          session_cm_id: 1001,
          session_name: 'Session 1',
          session_type: 'main',
          sort_order: 0,
          min_grade: 2,
          max_grade: 10,
          enrolled: 90,
          max: 90,
          status: 'full',
          girls: {
            enrolled: 50,
            waitlisted: 5,
            waitlisted_by_grade: { 4: 3, 6: 2 },
            waitlisted_persons: [
              { person_id: 1, first_name: 'Emma', last_name: 'Johnson', position: 1, grade: 4 },
              { person_id: 2, first_name: 'Olivia', last_name: 'Chen', position: 2, grade: 4 },
              { person_id: 3, first_name: 'Sophia', last_name: 'Garcia', position: 3, grade: 4 },
              { person_id: 4, first_name: 'Mia', last_name: 'Williams', position: 4, grade: 6 },
              { person_id: 5, first_name: 'Ava', last_name: 'Davis', position: 5, grade: 6 },
            ],
          },
          boys: {
            enrolled: 40,
            waitlisted: 0,
            waitlisted_by_grade: {},
            waitlisted_persons: [],
          },
        },
      ],
      ag_sessions: [],
      teen_sessions: [],
      limited_threshold: 80,
    }

    mockFetch.mockResolvedValueOnce({ ok: true, json: async () => interactionResponse })
    renderWithProviders(<SessionAvailability />)
    await waitFor(() => {
      expect(screen.getByText('Session 1')).toBeInTheDocument()
    })

    // The grade cell for 4th grade girls shows "3" (waitlisted count)
    // Click on the grade cell count - should open drilldown modal
    const gradeCount = screen.getByText('3')
    fireEvent.click(gradeCount)

    // Grade cell click opens drilldown (no popover)
    // The drilldown modal is rendered by useDrilldown which makes an API call
    // We verify the tooltip is dismissed (click clears tooltip state)
    expect(screen.queryByText(/girls waitlisted/)).not.toBeInTheDocument()
  })

  it('adds cursor-pointer to grade cells with waitlist count', async () => {
    const interactionResponse = {
      sessions: [
        {
          session_cm_id: 1001,
          session_name: 'Session 1',
          session_type: 'main',
          sort_order: 0,
          min_grade: 2,
          max_grade: 10,
          enrolled: 90,
          max: 90,
          status: 'full',
          girls: {
            enrolled: 50,
            waitlisted: 3,
            waitlisted_by_grade: { 4: 3 },
            waitlisted_persons: [
              { person_id: 1, first_name: 'Emma', last_name: 'Johnson', position: 1, grade: 4 },
              { person_id: 2, first_name: 'Olivia', last_name: 'Chen', position: 2, grade: 4 },
              { person_id: 3, first_name: 'Sophia', last_name: 'Garcia', position: 3, grade: 4 },
            ],
          },
          boys: {
            enrolled: 40,
            waitlisted: 0,
            waitlisted_by_grade: {},
            waitlisted_persons: [],
          },
        },
      ],
      ag_sessions: [],
      teen_sessions: [],
      limited_threshold: 80,
    }

    mockFetch.mockResolvedValueOnce({ ok: true, json: async () => interactionResponse })
    renderWithProviders(<SessionAvailability />)
    await waitFor(() => {
      expect(screen.getByText('Session 1')).toBeInTheDocument()
    })

    // WL pill always has cursor-pointer (always opens drilldown)
    const pill = screen.getByText('3', { selector: 'button.rounded-full' })
    expect(pill).toHaveClass('cursor-pointer')
  })

  it('renders Teen Programs section with SCIT and TLI rows', async () => {
    mockUseMetricsSession.mockReturnValue({
      selectedSessionCmId: null,
      pickedSessions: null,
      sessionTypesParam: 'main,embedded,ag,quest,scit,tli',
      activeSessionTypes: ['main', 'embedded', 'ag', 'quest', 'scit', 'tli'],
      durationParam: undefined,
    })

    const teenResponse = {
      sessions: [],
      ag_sessions: [],
      teen_sessions: [
        {
          session_cm_id: 0,
          session_name: 'SCIT',
          session_type: 'scit',
          min_grade: 12,
          max_grade: 12,
          enrolled: 45,
          waitlisted: 0,
          max: 50,
          status: 'open',
          waitlisted_by_grade: {},
          waitlisted_persons: [],
        },
        {
          session_cm_id: 0,
          session_name: 'TLI',
          session_type: 'tli',
          min_grade: 11,
          max_grade: 11,
          enrolled: 47,
          waitlisted: 0,
          max: 40,
          status: 'full',
          waitlisted_by_grade: {},
          waitlisted_persons: [],
        },
      ],
      limited_threshold: 80,
    }

    mockFetch.mockResolvedValueOnce({ ok: true, json: async () => teenResponse })
    renderWithProviders(<SessionAvailability />)

    await waitFor(() => {
      expect(screen.getByText(/teen programs/i)).toBeInTheDocument()
    })

    expect(screen.getByText('SCIT')).toBeInTheDocument()
    expect(screen.getByText('TLI')).toBeInTheDocument()
  })

  it('teen WL pill drilldown keys off teen type, not session_cm_id=0', async () => {
    mockUseMetricsSession.mockReturnValue({
      selectedSessionCmId: null,
      pickedSessions: null,
      sessionTypesParam: 'main,embedded,ag,quest,scit,tli',
      activeSessionTypes: ['main', 'embedded', 'ag', 'quest', 'scit', 'tli'],
      durationParam: undefined,
    })

    const teenResponse = {
      sessions: [],
      ag_sessions: [],
      teen_sessions: [
        {
          session_cm_id: 0,
          session_name: 'SCIT',
          session_type: 'scit',
          min_grade: 12,
          max_grade: 12,
          enrolled: 45,
          waitlisted: 4,
          max: 50,
          status: 'open',
          waitlisted_by_grade: {},
          waitlisted_persons: [],
        },
      ],
      limited_threshold: 80,
    }

    // First fetch = availability data; subsequent fetch = drilldown after click.
    mockFetch.mockResolvedValue({ ok: true, json: async () => teenResponse })
    renderWithProviders(<SessionAvailability />)

    await waitFor(() => expect(screen.getByText('SCIT')).toBeInTheDocument())

    fireEvent.click(screen.getByText('4', { selector: 'button.rounded-full' }))

    await waitFor(() => {
      const drilldownCall = mockFetch.mock.calls
        .map((c) => String(c[0]))
        .find((u) => u.includes('/api/metrics/drilldown'))
      expect(drilldownCall).toBeDefined()
      expect(drilldownCall).toContain('breakdown_type=waitlist_teen_program')
      // value carries the teen type (scit), not the ambiguous session_cm_id=0
      expect(drilldownCall).toContain('breakdown_value=scit')
    })
  })

  it('teen table shows only 11th and 12th grade columns (not 2nd–10th)', async () => {
    mockUseMetricsSession.mockReturnValue({
      selectedSessionCmId: null,
      pickedSessions: null,
      sessionTypesParam: 'scit,tli',
      activeSessionTypes: ['scit', 'tli'],
      durationParam: undefined,
    })

    const teenResponse = {
      sessions: [],
      ag_sessions: [],
      teen_sessions: [
        {
          session_cm_id: 0,
          session_name: 'SCIT',
          session_type: 'scit',
          min_grade: 12,
          max_grade: 12,
          enrolled: 45,
          waitlisted: 0,
          max: 50,
          status: 'open',
          waitlisted_by_grade: {},
          waitlisted_persons: [],
        },
        {
          session_cm_id: 0,
          session_name: 'TLI',
          session_type: 'tli',
          min_grade: 11,
          max_grade: 11,
          enrolled: 47,
          waitlisted: 0,
          max: 40,
          status: 'full',
          waitlisted_by_grade: {},
          waitlisted_persons: [],
        },
      ],
      limited_threshold: 80,
    }

    mockFetch.mockResolvedValueOnce({ ok: true, json: async () => teenResponse })
    renderWithProviders(<SessionAvailability />)

    await waitFor(() => expect(screen.getByText(/teen programs/i)).toBeInTheDocument())

    // Teen box is 11th/12th only — no elementary/middle-school columns
    expect(screen.getByText('11th')).toBeInTheDocument()
    expect(screen.getByText('12th')).toBeInTheDocument()
    expect(screen.queryByText('2nd')).not.toBeInTheDocument()
    expect(screen.queryByText('10th')).not.toBeInTheDocument()
  })

  it('renders AG (wider) and Teen (narrower) sections side-by-side', async () => {
    mockUseMetricsSession.mockReturnValue({
      selectedSessionCmId: null,
      pickedSessions: null,
      sessionTypesParam: 'main,embedded,ag,quest,scit,tli',
      activeSessionTypes: ['main', 'embedded', 'ag', 'quest', 'scit', 'tli'],
      durationParam: undefined,
    })

    const resp = {
      sessions: [],
      ag_sessions: [
        {
          session_cm_id: 2001,
          session_name: 'AG Session 2',
          parent_session_name: 'Session 2',
          min_grade: 4,
          max_grade: 10,
          enrolled: 10,
          waitlisted: 0,
          max: 24,
          status: 'open',
          waitlisted_by_grade: {},
          waitlisted_persons: [],
        },
      ],
      teen_sessions: [
        {
          session_cm_id: 0,
          session_name: 'SCIT',
          session_type: 'scit',
          min_grade: 12,
          max_grade: 12,
          enrolled: 45,
          waitlisted: 0,
          max: 50,
          status: 'open',
          waitlisted_by_grade: {},
          waitlisted_persons: [],
        },
      ],
      limited_threshold: 80,
    }

    mockFetch.mockResolvedValueOnce({ ok: true, json: async () => resp })
    renderWithProviders(<SessionAvailability />)

    await waitFor(() => expect(screen.getByText(/ag sessions/i)).toBeInTheDocument())

    const agWrapper = screen.getByText(/ag sessions/i).closest('[data-section="ag"]')
    const teenWrapper = screen.getByText(/teen programs/i).closest('[data-section="teen"]')
    expect(agWrapper).not.toBeNull()
    expect(teenWrapper).not.toBeNull()
    // AG is the wide 2/3 column, teen is the narrow 1/3 column
    expect(agWrapper).toHaveClass('lg:col-span-2')
    expect(teenWrapper).toHaveClass('lg:col-span-1')
    // ...and they live in the same grid row
    expect(agWrapper?.parentElement).toBe(teenWrapper?.parentElement)
  })

  it('one under the other in a narrow window, the shorter of AG and Teen leaves its last line to what follows', async () => {
    mockUseMetricsSession.mockReturnValue({
      selectedSessionCmId: null,
      pickedSessions: null,
      sessionTypesParam: 'main,embedded,ag,quest,scit,tli',
      activeSessionTypes: ['main', 'embedded', 'ag', 'quest', 'scit', 'tli'],
      durationParam: undefined,
    })
    const row = (session_cm_id: number, session_name: string) => ({
      session_cm_id,
      session_name,
      min_grade: 4,
      max_grade: 10,
      enrolled: 10,
      waitlisted: 0,
      max: 24,
      status: 'open',
      waitlisted_by_grade: {},
      waitlisted_persons: [],
    })
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        sessions: [],
        ag_sessions: [
          { ...row(2001, 'AG Session 2'), parent_session_name: 'Session 2' },
          { ...row(2002, 'AG Session 3'), parent_session_name: 'Session 3' },
        ],
        teen_sessions: [{ ...row(0, 'SCIT'), session_type: 'scit' }],
        limited_threshold: 80,
      }),
    })
    renderWithProviders(<SessionAvailability />)
    const teen = (await screen.findByText(/teen programs/i)).closest('[data-section="teen"]')
    const body = teen!.querySelector('tbody')
    expect(body).toHaveClass('max-lg:[&>tr:last-child>*]:border-b-0')
    // Side by side it ends above the longer table's foot, so there it keeps the line
    expect(body).not.toHaveClass('[&>tr:last-child>*]:border-b-0')
  })

  it('AG section spans full width when there are no teen programs', async () => {
    mockUseMetricsSession.mockReturnValue({
      selectedSessionCmId: null,
      pickedSessions: null,
      sessionTypesParam: 'main,embedded,ag,quest',
      activeSessionTypes: ['main', 'embedded', 'ag', 'quest'],
      durationParam: undefined,
    })

    const resp = {
      sessions: [],
      ag_sessions: [
        {
          session_cm_id: 2001,
          session_name: 'AG Session 2',
          parent_session_name: 'Session 2',
          min_grade: 4,
          max_grade: 10,
          enrolled: 10,
          waitlisted: 0,
          max: 24,
          status: 'open',
          waitlisted_by_grade: {},
          waitlisted_persons: [],
        },
      ],
      teen_sessions: [],
      limited_threshold: 80,
    }

    mockFetch.mockResolvedValueOnce({ ok: true, json: async () => resp })
    renderWithProviders(<SessionAvailability />)

    await waitFor(() => expect(screen.getByText(/ag sessions/i)).toBeInTheDocument())

    const agWrapper = screen.getByText(/ag sessions/i).closest('[data-section="ag"]')
    expect(agWrapper).not.toBeNull()
    // No teen section present -> AG takes the full grid width, not 2/3.
    expect(agWrapper).toHaveClass('lg:col-span-3')
    expect(screen.queryByText(/teen programs/i)).not.toBeInTheDocument()
  })

  it('separates large waitlist counts in the grade cell and the WL pill (decision 43)', async () => {
    const [first, second] = mockAvailabilityResponse.sessions
    mockFetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ...mockAvailabilityResponse,
        sessions: [
          first,
          {
            ...second,
            girls: { ...second!.girls, waitlisted: 1234, waitlisted_by_grade: { 5: 1234 } },
          },
        ],
      }),
    })

    renderWithProviders(<SessionAvailability />)

    await waitFor(() => {
      expect(screen.getAllByText('1,234')).toHaveLength(2)
    })
  })
})

/** Owner, 2026-12-26: today's page as it is, with only its colours read from each session's one Max (#2942). */
describe("SessionAvailability: today's layout, coloured by each session's one Max", () => {
  const wait = (waitlisted = 0, byGrade: Record<number, number> = {}) => ({
    waitlisted,
    waitlisted_by_grade: byGrade,
    waitlisted_persons: [],
  })
  const group = (name: string, status: string, over: object = {}) => ({
    session_cm_id: 1001,
    session_name: name,
    session_type: 'main',
    sort_order: 0,
    min_grade: 4,
    max_grade: 6,
    enrolled: 40,
    max: status === 'not_set' ? null : 72,
    status,
    girls: { enrolled: 22, ...wait() },
    boys: { enrolled: 18, ...wait() },
    ...over,
  })
  const cabin = (name: string, status: string, over: object = {}) => ({
    ...group(name, status),
    session_cm_id: 2001,
    enrolled: 10,
    max: status === 'not_set' ? null : 12,
    ...wait(),
    ...over,
  })

  async function show(over: object) {
    mockUseMetricsSession.mockReturnValue({
      selectedSessionCmId: null,
      pickedSessions: null,
      sessionTypesParam: 'main,embedded,ag,quest,scit,tli',
      activeSessionTypes: ['main', 'embedded', 'ag', 'quest', 'scit', 'tli'],
      durationParam: undefined,
    })
    const answer = { sessions: [], ag_sessions: [], teen_sessions: [], limited_threshold: 80 }
    mockFetch.mockResolvedValue({ ok: true, json: async () => ({ ...answer, ...over }) })
    renderWithProviders(<SessionAvailability />)
    await screen.findByText('Open Space')
  }
  const rowOf = (name: string) => screen.getByRole('cell', { name }).closest('tr')!
  const TONES = {
    'bg-emerald-100': 'open',
    'bg-amber-200': 'limited',
    'bg-red-200': 'full',
    'bg-transparent': 'not set',
    'bg-neutral-200': 'n/a',
  }
  /** Each grade cell's colour, in the row's order. */
  const tones = (name: string) =>
    [...rowOf(name).querySelectorAll('td')].flatMap((td) =>
      Object.entries(TONES).flatMap(([look, word]) => (td.classList.contains(look) ? [word] : []))
    )
  const halves = (name: string) => {
    const all = tones(name)
    return [all.slice(0, all.length / 2), all.slice(all.length / 2)]
  }
  const camp = (word: string) => [
    ...['n/a', 'n/a'],
    ...[word, word, word],
    ...['n/a', 'n/a', 'n/a', 'n/a'],
  ]

  beforeEach(() => vi.clearAllMocks())

  it.each([
    ['open', 'open'],
    ['limited', 'limited'],
    ['full', 'full'],
    ['not_set', 'not set'],
  ])('a %s session has that one colour in the girls’ half and the boys’', async (status, word) => {
    await show({ sessions: [group('Session 2', status)] })
    expect(halves('Session 2')).toEqual([camp(word), camp(word)])
  })

  it('colours all-gender cabins, quests and teen programs the same way', async () => {
    await show({
      sessions: [group('Quest A', 'full', { session_type: 'quest' })],
      ag_sessions: [cabin('AG Session 2', 'limited'), cabin('AG Session 3', 'not_set')],
      teen_sessions: [
        cabin('SCIT', 'open', { session_type: 'scit', min_grade: 12, max_grade: 12 }),
      ],
    })
    expect(halves('Quest A')).toEqual([camp('full'), camp('full')])
    expect(tones('AG 2')).toEqual(camp('limited'))
    expect(tones('AG 3')).toEqual(camp('not set'))
    expect(tones('SCIT')).toEqual(['n/a', 'open'])
  })

  it('adds no column and no word: only who waits is a number on the page', async () => {
    const girls = { enrolled: 22, ...wait(3, { 5: 3 }) }
    await show({ sessions: [group('Session 2', 'limited', { girls })] })
    const heads = screen.getAllByRole('columnheader').map((h) => h.textContent)
    const grades = ['2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th', 'WL']
    expect(heads.filter(Boolean)).toEqual([
      'Session',
      "Girls' Availability",
      "Boys' Availability",
      ...grades,
      ...grades,
    ])
    expect([...rowOf('Session 2').querySelectorAll('td')].map((c) => c.textContent)).toEqual([
      ...['Session 2', '', '', '', '3', '', '', '', '', '', '3'],
      ...['', '', '', '', '', '', '', '', '', '', '—'],
    ])
  })

  it("sorts by the places available under the Max, from either half's heading, those with none last", async () => {
    await show({
      sessions: [
        group('Session 2', 'open', { enrolled: 40, max: 72 }),
        group('Session 3', 'not_set', { session_cm_id: 1003 }),
        group('Session 4', 'full', { session_cm_id: 1004, enrolled: 75, max: 72 }),
      ],
    })
    const order = () =>
      [...document.querySelectorAll('tbody tr td:first-child')].map((c) => c.textContent)
    for (const half of [/Girls' Availability/, /Boys' Availability/]) {
      fireEvent.click(screen.getByRole('button', { name: half }))
      const once = order()
      fireEvent.click(screen.getByRole('button', { name: half }))
      expect([once, order()]).toEqual(
        expect.arrayContaining([
          ['Session 4', 'Session 2', 'Session 3'],
          ['Session 2', 'Session 4', 'Session 3'],
        ])
      )
    }
  })

  /** The table as Copy puts it on the clipboard: the headings, then the rows. */
  async function copied(over: object) {
    const writeText = vi.fn(async (_text: string) => {})
    await show(over)
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    fireEvent.click(screen.getByRole('button', { name: /^copy/i }))
    await waitFor(() => expect(writeText).toHaveBeenCalled())
    vi.unstubAllGlobals()
    const lines = writeText.mock.calls[0]![0].trim().split('\n')
    return lines.map((line) => line.split('\t'))
  }

  it("the file adds the session's enrolled, its Max and the places available to today's rows", async () => {
    const [heads, ...rows] = await copied({
      sessions: [group('Session 2', 'open', { enrolled: 45 })],
      ag_sessions: [cabin('AG Session 2', 'not_set')],
    })
    expect(heads!.slice(0, 9)).toEqual([
      ...['Session', 'Group', 'Gender', 'Enrolled', 'Session enrolled', 'Max', 'Available'],
      ...['Status', 'Waitlisted'],
    ])
    expect(rows.map((r) => r.slice(0, 9))).toEqual([
      ['Session 2', 'Sessions', 'Girls', '22', '45', '72', '27', 'open', '0'],
      ['Session 2', 'Sessions', 'Boys', '18', '45', '72', '27', 'open', '0'],
      ['AG Session 2', 'AG Sessions', 'All', '10', '10', '', '', 'Max not set', '0'],
    ])
    expect(rows[2]!.slice(9, 15)).toEqual(['na', '0', 'na', '0', 'Max not set', '0'])
  })

  describe('the file and the teen programs', () => {
    const scit = cabin('SCIT', 'full', {
      ...{ session_type: 'scit', min_grade: 12, max_grade: 12 },
      ...wait(3, { 12: 2, 10: 1 }),
    })
    const tli = cabin('TLI', 'open', { session_type: 'tli', min_grade: 11, max_grade: 11 })
    /** A row's grade columns by their heading. */
    const grades = ([heads, ...rows]: string[][], name: string) => {
      const row = rows.find((r) => r[0] === name)!
      return Object.fromEntries(heads!.slice(9).map((head, i) => [head, row[9 + i]]))
    }

    it('gives 11th and 12th the status the page shows', async () => {
      const file = await copied({
        sessions: [group('Session 2', 'open')],
        teen_sessions: [scit, tli],
      })
      expect(grades(file, 'SCIT')).toMatchObject({
        '10th status': 'na',
        '11th status': 'na',
        '11th waitlisted': '0',
        '12th status': 'full',
        '12th waitlisted': '2',
      })
      expect(grades(file, 'TLI')).toMatchObject({ '11th status': 'open', '12th status': 'na' })
    })

    it('counts a waitlisted camper of a grade the program is not for, so the grades add up', async () => {
      const file = await copied({ sessions: [group('Session 2', 'open')], teen_sessions: [scit] })
      expect(grades(file, 'SCIT')).toMatchObject({ '10th status': 'na', '10th waitlisted': '1' })
    })

    it('says na for a camp session in 11th and 12th, also with no grades typed for it', async () => {
      const open = group('Session 2', 'open', { min_grade: null, max_grade: null })
      const file = await copied({ sessions: [open], teen_sessions: [tli] })
      expect(grades(file, 'Session 2')).toMatchObject({
        '2nd status': 'open',
        '10th status': 'open',
        '11th status': 'na',
        '12th status': 'na',
      })
    })

    it('has the grade columns the page has', async () => {
      const heads = (file: string[][]) => file[0]!.slice(9).filter((h) => h.endsWith('status'))
      const camps = ['2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th']
      const statuses = (list: string[]) => list.map((g) => `${g} status`)
      expect(heads(await copied({ sessions: [group('Session 2', 'open')] }))).toEqual(
        statuses(camps)
      )
      cleanup()
      expect(heads(await copied({ teen_sessions: [tli] }))).toEqual(statuses(['11th', '12th']))
      cleanup()
      const both = { ag_sessions: [cabin('AG Session 2', 'open')], teen_sessions: [tli] }
      expect(heads(await copied(both))).toEqual(statuses([...camps, '11th', '12th']))
    })
  })
})
