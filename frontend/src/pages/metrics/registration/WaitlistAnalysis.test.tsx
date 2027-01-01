/**
 * Tests for WaitlistAnalysis component
 *
 * TDD: Tests written first to define expected rendering behavior
 * for the waitlist analysis tab before implementation.
 */
import { render, screen, fireEvent, within } from '@testing-library/react'
import { afterEach, describe, it, expect, vi, beforeEach } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import WaitlistAnalysis from './WaitlistAnalysis'
import { useDrilldown } from '../../../hooks/useDrilldown'
import { useMetricsSession } from '../../../hooks/useMetricsSession'
import { useSessionLineages } from '../../../hooks/useSessionLineages'
import type { WaitlistSessionBreakdown } from '../../../types/metrics'
import { lineageMap, loadedLineages, type LineageSpec } from '../../../test/lineageFixtures'
import { SESSION_LABEL_WIDTH } from '../../../kit/charts/chartUtils'
import { nothingCancelled } from '../../../test/nothingCancelled'

// Mock data matching the WaitlistMetrics interface
const mockWaitlistData = {
  year: 2026,
  total_waitlisted: 5,
  waitlisted_no_enrollment: 2,
  waitlisted_has_enrollment: 3,
  total_accepted: 4,
  total_declined: 1,
  by_session: [
    {
      session_cm_id: 9100001,
      session_name: 'Session 1',
      session_type: 'main',
      waitlisted: 3,
      no_enrollment: 1,
      has_enrollment: 2,
      accepted: 2,
      declined: 0,
      enrolled_in: [
        { session_cm_id: 9100002, session_name: 'Session 2', session_type: 'main', count: 2 },
      ],
    },
    {
      session_cm_id: 9100002,
      session_name: 'Session 2',
      session_type: 'main',
      waitlisted: 2,
      no_enrollment: 1,
      has_enrollment: 1,
      accepted: 2,
      declined: 1,
      enrolled_in: [
        { session_cm_id: 9100001, session_name: 'Session 1', session_type: 'main', count: 1 },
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

// Mock hooks
const mockUseWaitlistMetrics = vi.fn()
vi.mock('../../../hooks/useNotCompared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../hooks/useNotCompared')>()),
  useNotCompared: () => nothingCancelled,
}))

vi.mock('../../../hooks/useMetrics', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../hooks/useMetrics')>()
  return {
    ...actual,
    useRegistrationMetrics: vi.fn(() => ({ data: null, isLoading: false, error: null })),
    useRetentionMetrics: vi.fn(() => ({ data: null, isLoading: false, error: null })),
    useHistoricalTrends: vi.fn(() => ({ data: null, isLoading: false, error: null })),
    useWaitlistMetrics: (...args: unknown[]) => mockUseWaitlistMetrics(...args),
  }
})

// Sessions pair across seasons through the lineage map
vi.mock('../../../hooks/useSessionLineages', async () => {
  const { loadedLineages } = await import('../../../test/lineageFixtures')
  return { useSessionLineages: vi.fn(() => loadedLineages()) }
})

vi.mock('../../../hooks/useCurrentYear', () => ({
  useCurrentYear: vi.fn(() => ({ currentYear: 2026 })),
  CurrentYearContext: { Provider: ({ children }: { children: React.ReactNode }) => children },
}))

vi.mock('../../../hooks/useMetricsSession', () => ({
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
    filterOptions: {},
  })),
}))

// Mock useDrilldown hook
const mockSetFilter = vi.fn()
vi.mock('../../../hooks/useDrilldown', () => ({
  useDrilldown: vi.fn(() => ({
    filter: null,
    setFilter: mockSetFilter,
    clearFilter: vi.fn(),
    drilldownModal: null,
  })),
}))

const renderWithClient = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })

  return render(
    <QueryClientProvider client={queryClient}>
      <WaitlistAnalysis />
    </QueryClientProvider>
  )
}

describe('WaitlistAnalysis', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  describe('loading state', () => {
    it('shows loading spinner when data is loading', () => {
      mockUseWaitlistMetrics.mockReturnValue({
        data: null,
        isLoading: true,
        error: null,
      })

      renderWithClient()

      expect(screen.getByText(/loading waitlist/i)).toBeInTheDocument()
    })
  })

  describe('error state', () => {
    it('shows error message on fetch failure', () => {
      mockUseWaitlistMetrics.mockReturnValue({
        data: null,
        isLoading: false,
        error: new Error('Failed to fetch'),
      })

      renderWithClient()

      expect(screen.getByText(/failed to load/i)).toBeInTheDocument()
    })
  })

  describe('empty state', () => {
    it('shows no data message when data is null', () => {
      mockUseWaitlistMetrics.mockReturnValue({
        data: null,
        isLoading: false,
        error: null,
      })

      renderWithClient()

      expect(screen.getByText(/no data/i)).toBeInTheDocument()
    })
  })

  describe('with data', () => {
    beforeEach(() => {
      mockUseWaitlistMetrics.mockReturnValue({
        data: mockWaitlistData,
        isLoading: false,
        error: null,
      })
    })

    it('renders summary cards with correct counts', () => {
      renderWithClient()

      // Each summary value appears within a MetricCard (text-2xl font-bold).
      // Values may also appear in the session table, so use getAllByText.
      // Total Waitlisted = 5 (unique to summary card)
      expect(screen.getByText('5')).toBeInTheDocument()

      // Accepted = 4 (unique to summary card; table shows per-session accepted)
      expect(screen.getByText('4')).toBeInTheDocument()

      // Values 1, 2, 3 appear in both summary cards and session table.
      // Verify they render at all (at least once).
      expect(screen.getAllByText('2').length).toBeGreaterThanOrEqual(1)
      expect(screen.getAllByText('3').length).toBeGreaterThanOrEqual(1)
      expect(screen.getAllByText('1').length).toBeGreaterThanOrEqual(1)
    })

    it('renders summary card labels', () => {
      renderWithClient()

      expect(screen.getByText(/total waitlisted/i)).toBeInTheDocument()
      // "No Other Sessions" / "Has Other Sessions" appear in both summary cards and chart legends
      expect(screen.getAllByText(/no other sessions/i).length).toBeGreaterThanOrEqual(1)
      // "Accepted" and "Declined" appear in both summary cards and table headers
      expect(screen.getAllByText(/accepted/i).length).toBeGreaterThanOrEqual(1)
      expect(screen.getAllByText(/declined/i).length).toBeGreaterThanOrEqual(1)
    })

    it('renders session details table', () => {
      renderWithClient()

      // Session names appear in both the stacked chart legend and the table
      expect(screen.getAllByText('Session 1').length).toBeGreaterThanOrEqual(1)
      expect(screen.getAllByText('Session 2').length).toBeGreaterThanOrEqual(1)
    })

    it('gives Waitlist by Session the shared label width, so a long quest name is not cut', () => {
      mockUseWaitlistMetrics.mockReturnValue({
        data: {
          ...mockWaitlistData,
          by_session: [
            ...mockWaitlistData.by_session,
            {
              session_cm_id: 9100003,
              session_name: 'Northwest Trail Quest',
              session_type: 'quest',
              waitlisted: 1,
              no_enrollment: 1,
              has_enrollment: 0,
              accepted: 0,
              declined: 0,
              enrolled_in: [],
            },
          ],
        },
        isLoading: false,
        error: null,
      })
      renderWithClient()

      const labels = screen
        .getAllByText('Northwest Trail Quest')
        .filter((el) => el.classList.contains('truncate'))
      expect(labels.length).toBeGreaterThanOrEqual(1)
      labels.forEach((el) => expect(el.style.width).toBe(`${SESSION_LABEL_WIDTH}px`))
    })

    it('renders grade breakdown', () => {
      renderWithClient()

      // Should show grade distribution section header
      expect(screen.getAllByText(/grade distribution/i).length).toBeGreaterThanOrEqual(1)
    })

    it('renders gender distribution chart', () => {
      renderWithClient()

      expect(screen.getByText('Gender Distribution')).toBeInTheDocument()
    })
  })

  describe('with zero waitlisted', () => {
    it('shows appropriate messaging when no one is waitlisted', () => {
      mockUseWaitlistMetrics.mockReturnValue({
        data: {
          ...mockWaitlistData,
          total_waitlisted: 0,
          waitlisted_no_enrollment: 0,
          waitlisted_has_enrollment: 0,
          total_accepted: 0,
          total_declined: 0,
          by_session: [],
          by_grade: [],
          by_gender: [],
        },
        isLoading: false,
        error: null,
      })

      renderWithClient()

      // Should render without errors even with zeros (multiple cards show 0)
      expect(screen.getAllByText('0').length).toBeGreaterThanOrEqual(1)
    })
  })

  describe('drilldown interactions', () => {
    beforeEach(() => {
      mockUseWaitlistMetrics.mockReturnValue({
        data: mockWaitlistData,
        isLoading: false,
        error: null,
      })
    })

    it('calls setFilter when Total Waitlisted card is clicked', () => {
      renderWithClient()

      // Find and click the Total Waitlisted card (it has role="button")
      const card = screen.getByText(/total waitlisted/i).closest('[role="button"]')
      expect(card).toBeTruthy()
      if (card) fireEvent.click(card)

      expect(mockSetFilter).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'waitlist_total',
          value: 'all',
        })
      )
    })

    it('calls setFilter when No Other Sessions card is clicked', () => {
      renderWithClient()

      // "No Other Sessions" appears in both summary card and chart legend — find the card one
      const matches = screen.getAllByText(/no other sessions/i)
      const cardTitle = matches.find((el) => el.closest('[role="button"]'))
      expect(cardTitle).toBeTruthy()
      if (cardTitle) {
        const card = cardTitle.closest('[role="button"]')!
        fireEvent.click(card)
      }

      expect(mockSetFilter).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'waitlist_no_enrollment',
          value: 'true',
        })
      )
    })

    it('calls setFilter when Has Other Sessions card is clicked', () => {
      renderWithClient()

      // "Has Other Sessions" appears in both summary card and chart legend — find the card one
      const matches = screen.getAllByText(/has other sessions/i)
      const cardTitle = matches.find((el) => el.closest('[role="button"]'))
      expect(cardTitle).toBeTruthy()
      if (cardTitle) {
        const card = cardTitle.closest('[role="button"]')!
        fireEvent.click(card)
      }

      expect(mockSetFilter).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'waitlist_has_enrollment',
          value: 'true',
        })
      )
    })

    it('calls setFilter when Accepted card is clicked', () => {
      renderWithClient()

      // Find the Accepted card - match by text within card title area
      const acceptedCards = screen.getAllByText(/accepted/i)
      // Find the one that's a card title (in MetricCard)
      const cardTitle = acceptedCards.find((el) => el.closest('[role="button"]'))
      expect(cardTitle).toBeTruthy()
      if (cardTitle) {
        const card = cardTitle.closest('[role="button"]')!
        fireEvent.click(card)
      }

      expect(mockSetFilter).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'waitlist_accepted',
          value: 'true',
        })
      )
    })

    describe('wait times', () => {
      const card = (title: string) =>
        screen
          .getAllByText(title)
          .map((el) => el.closest<HTMLElement>('[role="button"]'))
          .find((el) => el !== null)!
      const withTimes = (times: Partial<typeof mockWaitlistData> & Record<string, unknown>) => {
        mockUseWaitlistMetrics.mockReturnValue({
          data: { ...mockWaitlistData, ...times },
          isLoading: false,
          error: null,
        })
        renderWithClient()
      }

      it('sit on the Accepted and Declined cards, and the boxes are gone', () => {
        withTimes({
          avg_days_to_acceptance: 57.6,
          median_days_to_acceptance: 51,
          avg_days_to_decline: 1204.2,
          median_days_to_decline: 8.5,
        })
        expect(card('Accepted')).toHaveTextContent('Wait: average 58 days, median 51')
        expect(card('Declined')).toHaveTextContent('Wait: average 1,204 days, median 9')
        expect(screen.queryByText(/Avg Wait|Median Wait|Time to Decline/)).not.toBeInTheDocument()
      })

      it('says "1 day", and leaves a card with no times as it was', () => {
        withTimes({
          avg_days_to_acceptance: 1,
          median_days_to_acceptance: 1,
          avg_days_to_decline: null,
          median_days_to_decline: null,
        })
        expect(card('Accepted')).toHaveTextContent('Wait: average 1 day, median 1')
        expect(card('Declined')).not.toHaveTextContent('Wait:')
      })
    })

    it('calls setFilter when Declined card is clicked', () => {
      renderWithClient()

      const declinedCards = screen.getAllByText(/declined/i)
      const cardTitle = declinedCards.find((el) => el.closest('[role="button"]'))
      expect(cardTitle).toBeTruthy()
      if (cardTitle) {
        const card = cardTitle.closest('[role="button"]')!
        fireEvent.click(card)
      }

      expect(mockSetFilter).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'waitlist_declined',
          value: 'true',
        })
      )
    })

    it('renders stacked session chart instead of simple bar chart', () => {
      renderWithClient()

      // The session chart renders the "Waitlist by Session" heading
      expect(screen.getAllByText(/waitlist by session/i).length).toBeGreaterThanOrEqual(1)
    })
  })
})

describe('WaitlistAnalysis number format', () => {
  const bigSession = {
    session_cm_id: 9100001,
    session_name: 'Session 1',
    session_type: 'main',
    waitlisted: 1500,
    no_enrollment: 1000,
    has_enrollment: 500,
    accepted: 1234,
    declined: 266,
    enrolled_in: [],
  }

  it('separates the session table counts and writes a fall with a true minus', () => {
    mockUseWaitlistMetrics.mockImplementation((year: number) => ({
      data: {
        ...mockWaitlistData,
        year,
        by_session: [{ ...bigSession, waitlisted: year === 2026 ? 1500 : 2750 }],
      },
      isLoading: false,
      error: null,
    }))
    vi.mocked(useMetricsSession).mockReturnValue({
      selectedSessionCmId: null,
      selectedSession: undefined,
      sessions: [],
      activeSessionTypes: ['main', 'embedded', 'ag'],
      compareYear: 2025,
      isComparing: true,
      durationParam: undefined,
      filterOptions: {},
    } as unknown as ReturnType<typeof useMetricsSession>)
    // The session kept its id: the id lineage pairs it with last year's.
    vi.mocked(useSessionLineages).mockReturnValue(
      loadedLineages(
        lineageMap([
          { year: 2026, cm_id: 9100001 },
          { year: 2025, cm_id: 9100001 },
        ])
      ) as unknown as ReturnType<typeof useSessionLineages>
    )

    renderWithClient()
    const table = screen.getByText('Session Details').closest('.card-lodge') as HTMLElement
    const row = within(table)
      .getByText('Session 1', { selector: 'td' })
      .closest('tr') as HTMLElement
    expect(
      within(row)
        .getAllByRole('cell')
        .map((c) => c.textContent)
    ).toEqual(['Session 1', '1,000', '500', '1,234', '266', '1,500', '2,750', '\u22121,250'])
  })

  it('separates the average wait days', () => {
    mockUseWaitlistMetrics.mockReturnValue({
      data: { ...mockWaitlistData, avg_days_to_acceptance: 1234.4 },
      isLoading: false,
      error: null,
    })
    renderWithClient()
    expect(screen.getByText('Wait: average 1,234 days')).toBeInTheDocument()
  })
  it('dims the page under "Loading 2024…" while a newly picked compare year loads', () => {
    // The compare query (2024) keeps 2025's result on screen while it loads
    mockUseWaitlistMetrics.mockImplementation((year: number) => ({
      data: { ...mockWaitlistData, year: year === 2026 ? 2026 : 2025 },
      isLoading: false,
      error: null,
      isPlaceholderData: year !== 2026,
      refetch: vi.fn(),
    }))
    vi.mocked(useMetricsSession).mockReturnValue({
      selectedSessionCmId: null,
      selectedSession: undefined,
      sessions: [],
      activeSessionTypes: ['main', 'embedded', 'ag'],
      compareYear: 2024,
      isComparing: true,
      durationParam: undefined,
      filterOptions: {},
    } as unknown as ReturnType<typeof useMetricsSession>)
    renderWithClient()
    expect(screen.getByText('Loading 2024…')).toBeInTheDocument()
    expect(screen.getByText('Session Details').closest('[inert]')).not.toBeNull()
  })
})

describe('WaitlistAnalysis — no comparison while registration is live (PM-8 A)', () => {
  const comparing = (pick: object = {}) =>
    vi.mocked(useMetricsSession).mockReturnValue({
      selectedSessionCmId: null,
      selectedSession: undefined,
      sessions: [],
      activeSessionTypes: ['main', 'embedded', 'ag'],
      compareYear: 2025,
      isComparing: true,
      durationParam: undefined,
      filterOptions: {},
      ...pick,
    } as unknown as ReturnType<typeof useMetricsSession>)

  it('drops every compare figure, column and delta and says why once', () => {
    mockUseWaitlistMetrics.mockImplementation((year: number) => ({
      data: {
        ...mockWaitlistData,
        year,
        ...(year === 2025 ? { prior_basis: 'unavailable' } : {}),
      },
      isLoading: false,
      error: null,
    }))
    comparing()
    renderWithClient()
    expect(
      screen.getAllByText("No comparison: a past waitlist can't be rebuilt for a day.")
    ).toHaveLength(1)
    expect(screen.queryByText(/vs 2025/)).toBeNull()
    expect(screen.queryByText(/2025/)).toBeNull()
  })

  it.each([
    ['final', 1],
    ['unavailable', 0],
  ])(
    'names what was added in to a picked session only beside a comparison (%s)',
    (basis, lines) => {
      mockUseWaitlistMetrics.mockImplementation((year: number) => ({
        data: {
          ...mockWaitlistData,
          year,
          ...(year === 2025
            ? { prior_basis: basis, added_in: [{ name: 'Session 2a', prior: 4, folded: true }] }
            : {}),
        },
        isLoading: false,
        error: null,
      }))
      comparing({
        selectedSessionCmId: 9100002,
        sessions: [{ cm_id: 9100002, name: 'Session 2' }],
        filterOptions: { sessionCmId: 9100002 },
      })
      renderWithClient()
      const named = screen.queryAllByText(/^To compare fairly,/)
      expect(named.map((el) => el.textContent)).toEqual(
        lines === 0
          ? []
          : [
              'To compare fairly, 2025’s Session 2 also counts Session 2a (4), which ran during the same dates and isn’t offered in 2026.',
            ]
      )
    }
  )

  it("says the season's dates could not be read, not that a waitlist can't be rebuilt (MG-8)", () => {
    mockUseWaitlistMetrics.mockImplementation((year: number) => ({
      data: {
        ...mockWaitlistData,
        year,
        ...(year === 2025
          ? { prior_basis: 'unavailable', prior_unavailable_reason: 'season_dates_unreadable' }
          : {}),
      },
      isLoading: false,
      error: null,
    }))
    comparing()
    renderWithClient()
    expect(
      screen.getAllByText("No comparison: 2026's registration dates couldn't be read.")
    ).toHaveLength(1)
    expect(screen.queryByText(/past waitlist/)).toBeNull()
    expect(screen.queryByText(/vs 2025/)).toBeNull()
  })

  it.each([
    [false, 0],
    [true, 2],
  ])('compares the two offer cards only when 2025 recorded them (%s)', (recorded, shown) => {
    mockUseWaitlistMetrics.mockImplementation((year: number) => ({
      data:
        year === 2025
          ? {
              ...mockWaitlistData,
              year: 2025,
              total_waitlisted: 3,
              total_accepted: 0,
              total_declined: 0,
              prior_basis: 'final',
              offers_recorded: recorded,
            }
          : mockWaitlistData,
      isLoading: false,
      error: null,
    }))
    comparing()
    renderWithClient()
    const compared = screen
      .getAllByRole('button')
      .filter(
        (el) => /^(Accepted|Declined)/.test(el.textContent) && el.textContent.includes('vs 2025')
      )
    expect(compared).toHaveLength(shown)
    // The waitlist itself still compares
    expect(screen.getByText('+2 vs 2025')).toBeInTheDocument()
  })

  it("compares with the compare year's final once the season is over", () => {
    mockUseWaitlistMetrics.mockImplementation((year: number) => ({
      data: { ...mockWaitlistData, year, ...(year === 2025 ? { prior_basis: 'final' } : {}) },
      isLoading: false,
      error: null,
    }))
    comparing()
    renderWithClient()
    expect(screen.queryByText(/No comparison/)).toBeNull()
    expect(screen.getAllByText(/2025/).length).toBeGreaterThan(0)
  })
})

// Session lineages PR3: a session pairs with last year's through the lineage map, never by name.
describe('WaitlistAnalysis — sessions paired through the lineage map', () => {
  afterEach(() => {
    vi.mocked(useSessionLineages).mockReturnValue(
      loadedLineages() as unknown as ReturnType<typeof useSessionLineages>
    )
  })
  const session = (
    session_cm_id: number,
    session_name: string,
    waitlisted: number
  ): WaitlistSessionBreakdown => ({
    session_cm_id,
    session_name,
    session_type: 'main',
    waitlisted,
    no_enrollment: waitlisted,
    has_enrollment: 0,
    accepted: 0,
    declined: 0,
    enrolled_in: [],
  })
  const comparingWith = (
    current: WaitlistSessionBreakdown[],
    prior: WaitlistSessionBreakdown[],
    specs: LineageSpec[]
  ) => {
    mockUseWaitlistMetrics.mockImplementation((year: number) => ({
      data: {
        ...mockWaitlistData,
        year,
        ...(year === 2025 ? { prior_basis: 'final' } : {}),
        by_session: year === 2026 ? current : prior,
      },
      isLoading: false,
      error: null,
      refetch: vi.fn(),
    }))
    vi.mocked(useMetricsSession).mockReturnValue({
      selectedSessionCmId: null,
      selectedSession: undefined,
      sessions: [],
      activeSessionTypes: ['main', 'embedded', 'ag'],
      compareYear: 2025,
      isComparing: true,
      durationParam: undefined,
      filterOptions: {},
    } as unknown as ReturnType<typeof useMetricsSession>)
    vi.mocked(useSessionLineages).mockReturnValue(
      loadedLineages(lineageMap(specs)) as unknown as ReturnType<typeof useSessionLineages>
    )
  }
  const detailRow = (name: string) => {
    const table = screen.getByText('Session Details').closest('.card-lodge') as HTMLElement
    // This season's rows come first; a session it does not offer follows them, and can share the name
    const [cell] = within(table).getAllByText(name, { exact: false, selector: 'td' })
    return within(cell?.closest('tr') as HTMLElement)
      .getAllByRole('cell')
      .map((c) => c.textContent)
  }
  const summaryRows = () => {
    const table = screen
      .getByText('Waitlist by Session Comparison')
      .closest('.card-lodge') as HTMLElement
    return within(table)
      .getAllByRole('row')
      .slice(1)
      .map((r) => within(r).getAllByRole('cell')[0]?.textContent)
  }

  it('pairs a renamed session through its lineage and says what it was called', () => {
    comparingWith(
      [session(9100001, 'Session A', 10)],
      [session(9100002, 'Session B', 4)],
      [
        { year: 2026, cm_id: 9100001, key: 'SUM:A' },
        { year: 2025, cm_id: 9100002, key: 'SUM:A' },
      ]
    )
    renderWithClient()
    const cells = detailRow('Session A')
    expect(cells[0]).toBe('Session A(was: Session B)')
    expect(cells.slice(-2)).toEqual(['4', '+6'])
    expect(summaryRows()).toEqual(['Session A(was: Session B)'])
  })

  it('does not pair a new id with last year by name', () => {
    comparingWith(
      [session(9100001, 'Session A', 10)],
      [session(9100002, 'Session A', 4)],
      [
        { year: 2026, cm_id: 9100001 },
        { year: 2025, cm_id: 9100002 },
      ]
    )
    renderWithClient()
    expect(detailRow('Session A').slice(-2)).toEqual(['\u2014', '\u2014'])
    expect(summaryRows()).toEqual(['Session A', 'Session A'])
  })

  it("compares with one row of last year's program and never adds a second part", () => {
    comparingWith(
      [session(9100001, 'Session A', 10)],
      [session(9100002, 'Session A1', 3), session(9100003, 'Session A2', 4)],
      [
        { year: 2026, cm_id: 9100001, key: 'SUM:A', role: 'part' },
        { year: 2025, cm_id: 9100002, key: 'SUM:A', role: 'part' },
        { year: 2025, cm_id: 9100003, key: 'SUM:A', role: 'part' },
      ]
    )
    renderWithClient()
    const cells = detailRow('Session A')
    expect(cells[0]).toBe('Session A(was: Session A1)')
    expect(cells.slice(-2)).toEqual(['3', '+7'])
    expect([...summaryRows()].sort()).toEqual(['Session A(was: Session A1)', 'Session A2'])
  })

  it('shows the loading state while the lineage map loads for a comparison', () => {
    comparingWith([session(9100001, 'Session A', 10)], [session(9100001, 'Session A', 4)], [])
    vi.mocked(useSessionLineages).mockReturnValue({
      data: undefined,
      isLoading: true,
      error: null,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useSessionLineages>)
    renderWithClient()
    expect(screen.getByText('Loading waitlist data...')).toBeInTheDocument()
    expect(screen.queryByText('Session Details')).not.toBeInTheDocument()
  })

  it('offers Try again when the lineage map fails, which refetches it', () => {
    comparingWith([session(9100001, 'Session A', 10)], [session(9100001, 'Session A', 4)], [])
    const refetch = vi.fn()
    vi.mocked(useSessionLineages).mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new Error('timeout'),
      refetch,
    } as unknown as ReturnType<typeof useSessionLineages>)
    renderWithClient()
    expect(screen.getByText(/Failed to load session pairing data/)).toBeInTheDocument()
    screen.getByRole('button', { name: 'Try again' }).click()
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it('keeps the comparison under one line when only a later refresh of the lineage map fails', () => {
    comparingWith([session(9100001, 'Session A', 10)], [session(9100001, 'Session A', 4)], [])
    const refetch = vi.fn()
    vi.mocked(useSessionLineages).mockReturnValue({
      ...loadedLineages(lineageMap([])),
      error: new Error('timeout'),
      refetch,
    } as unknown as ReturnType<typeof useSessionLineages>)
    renderWithClient()
    expect(screen.queryByText(/Failed to load/)).toBeNull()
    expect(screen.getByText('Session Details')).toBeInTheDocument()
    expect(screen.getByText(/The last refresh failed/)).toBeInTheDocument()
    screen.getByRole('button', { name: 'Try again' }).click()
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it("says so when only the compare year's own later refresh fails", () => {
    comparingWith([session(9100001, 'Session A', 10)], [session(9100001, 'Session A', 4)], [])
    const refetch = vi.fn()
    const answer = mockUseWaitlistMetrics.getMockImplementation() as (year: number) => object
    mockUseWaitlistMetrics.mockImplementation((year: number) => ({
      ...answer(year),
      ...(year === 2025 ? { error: new Error('timeout'), refetch } : {}),
    }))
    renderWithClient()
    expect(screen.getByText('Session Details')).toBeInTheDocument()
    expect(screen.getByText(/The last refresh failed/)).toBeInTheDocument()
    screen.getByRole('button', { name: 'Try again' }).click()
    expect(refetch).toHaveBeenCalledTimes(1)
  })

  it.each([false, true])(
    'keeps this season as one season when the compare year was never read (pairing failed too: %s)',
    (pairingFailed) => {
      comparingWith([session(9100001, 'Session A', 10)], [session(9100001, 'Session A', 4)], [])
      const [refetch, primaryRefetch] = [vi.fn(), vi.fn()]
      const answer = mockUseWaitlistMetrics.getMockImplementation() as (year: number) => object
      mockUseWaitlistMetrics.mockImplementation((year: number) => ({
        ...answer(year),
        ...(year === 2025
          ? { data: undefined, error: new Error('down'), refetch }
          : { refetch: primaryRefetch }),
      }))
      const mapRefetch = vi.fn()
      if (pairingFailed) {
        vi.mocked(useSessionLineages).mockReturnValue({
          data: undefined,
          isLoading: false,
          error: new Error('down'),
          refetch: mapRefetch,
        } as unknown as ReturnType<typeof useSessionLineages>)
      }
      renderWithClient()
      expect(screen.queryByText(/Failed to load/)).toBeNull()
      expect(screen.getAllByText("Couldn't load 2025, so nothing is compared.")).toHaveLength(1)
      expect(screen.getByText('Waitlist by Session')).toBeInTheDocument()
      expect(screen.getByText('Session Details')).toBeInTheDocument()
      screen.getByRole('button', { name: 'Try again' }).click()
      expect(refetch).toHaveBeenCalledTimes(1)
      expect(primaryRefetch).not.toHaveBeenCalled()
      expect(mapRefetch).toHaveBeenCalledTimes(pairingFailed ? 1 : 0)
    }
  )

  it('keeps this season, waiting, while Try again asks for the compare year and the lineage map', () => {
    comparingWith([session(9100001, 'Session A', 10)], [session(9100001, 'Session A', 4)], [])
    const answer = mockUseWaitlistMetrics.getMockImplementation() as (year: number) => object
    mockUseWaitlistMetrics.mockImplementation((year: number) => ({
      ...answer(year),
      ...(year === 2025
        ? { data: undefined, isLoading: true, isFetched: true, error: null, refetch: vi.fn() }
        : {}),
    }))
    vi.mocked(useSessionLineages).mockReturnValue({
      data: undefined,
      isLoading: true,
      error: null,
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useSessionLineages>)
    renderWithClient()
    expect(screen.getByText('Waitlist by Session')).toBeInTheDocument()
    expect(screen.getByText('Loading 2025…')).toBeInTheDocument()
  })

  it('asks for the session lists that failed, not only for a lineage map that is already here', () => {
    comparingWith([session(9100001, 'Session A', 10)], [session(9100001, 'Session A', 4)], [])
    const retrySessionsRun = vi.fn()
    const picked = vi.mocked(useMetricsSession).getMockImplementation()?.()
    vi.mocked(useMetricsSession).mockReturnValue({
      ...picked,
      sessionsRunError: new Error('timeout'),
      retrySessionsRun,
    } as unknown as ReturnType<typeof useMetricsSession>)
    vi.mocked(useSessionLineages).mockReturnValue({
      ...loadedLineages(lineageMap([])),
      error: new Error('timeout'),
    } as unknown as ReturnType<typeof useSessionLineages>)
    renderWithClient()
    expect(screen.getByText(/Failed to load session pairing data/)).toBeInTheDocument()
    screen.getByRole('button', { name: 'Try again' }).click()
    expect(retrySessionsRun).toHaveBeenCalledTimes(1)
  })

  it('shows the session pairing error, not endless loading, for a picked session when the map fails', () => {
    comparingWith([session(9100001, 'Session A', 10)], [session(9100001, 'Session A', 4)], [])
    vi.mocked(useMetricsSession).mockReturnValue({
      selectedSessionCmId: 9100001,
      selectedSession: undefined,
      sessions: [],
      activeSessionTypes: ['main', 'embedded', 'ag'],
      compareYear: 2025,
      isComparing: true,
      durationParam: undefined,
      filterOptions: { sessionCmId: 9100001 },
    } as unknown as ReturnType<typeof useMetricsSession>)
    vi.mocked(useSessionLineages).mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: true,
      error: new Error('timeout'),
      refetch: vi.fn(),
    } as unknown as ReturnType<typeof useSessionLineages>)
    renderWithClient()
    expect(screen.getByText(/Failed to load session pairing data/)).toBeInTheDocument()
    expect(screen.queryByText('Loading waitlist data...')).not.toBeInTheDocument()
    // 2025 is never asked for the bare id: the pick goes with its own season, and the server finds the session
    const asked = mockUseWaitlistMetrics.mock.calls.filter((c) => c[0] === 2025).map((c) => c[1])
    expect(asked.length).toBeGreaterThan(0)
    for (const options of asked)
      expect(options).toMatchObject({ sessionCmId: 9100001, pickedIn: 2026 })
  })
})

describe('WaitlistAnalysis: a list holds the campers its card counts', () => {
  const pick = (selectedSessionCmId: number | null) =>
    vi.mocked(useMetricsSession).mockReturnValue({
      selectedSessionCmId,
      selectedSession: undefined,
      sessions: [],
      activeSessionTypes: ['main', 'embedded', 'ag'],
      compareYear: null,
      isComparing: false,
      durationParam: undefined,
      filterOptions: selectedSessionCmId === null ? {} : { sessionCmId: selectedSessionCmId },
    } as unknown as ReturnType<typeof useMetricsSession>)

  it('asks for every part of the picked program, as its cards count them', () => {
    pick(9100020)
    renderWithClient()
    expect(vi.mocked(useDrilldown).mock.lastCall?.[0]).toMatchObject({
      sessionCmId: 9100020,
      allParts: true,
    })
  })

  it('asks for no parts when no session is picked', () => {
    pick(null)
    renderWithClient()
    expect(vi.mocked(useDrilldown).mock.lastCall?.[0]).not.toHaveProperty('allParts', true)
  })
})
