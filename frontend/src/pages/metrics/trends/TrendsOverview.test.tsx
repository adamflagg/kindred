/**
 * TDD Tests for TrendsOverview — "Camp → Teen" checkbox on RetentionRateLine.
 *
 * Tests are written FIRST before implementation (TDD).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, within, fireEvent } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

// --- module mocks ---

// Control mock state for useMetricsSession
const mockMetricsSession = {
  activeSessionTypes: ['main', 'embedded'] as readonly string[],
  get scopeHasTeens() {
    return this.activeSessionTypes.some((t) => t === 'scit' || t === 'tli')
  },
  includeTeenPipeline: false,
  setIncludeTeenPipeline: vi.fn(),
  expandedRetention: false,
  filterOptions: { sessionTypes: 'main,embedded' },
  selectedSessionCmId: null,
}

vi.mock('../../../hooks/useMetricsSession', () => ({
  useMetricsSession: () => mockMetricsSession,
}))

vi.mock('../../../hooks/useCurrentYear', () => ({
  useCurrentYear: () => ({
    currentYear: 2026,
    availableYears: [2024, 2025, 2026],
    isTransitioning: false,
    isYearReady: true,
  }),
}))

const mockRetentionTrends = {
  data: {
    years: [
      {
        from_year: 2025,
        to_year: 2026,
        retention_rate: 0.65,
        base_count: 100,
        returned_count: 65,
        by_gender: [],
        by_grade: [],
      },
    ],
    enrollment_by_year: [],
  },
  isLoading: false,
  error: null,
}

vi.mock('../../../hooks/useRetentionTrends', () => ({
  useRetentionTrends: vi.fn(() => mockRetentionTrends),
}))

const mockHistoricalYear = {
  year: 2026,
  total_enrolled: 100,
  new_campers: 40,
  returning_campers: 60,
  total_cancelled: 0,
  cancellation_rate: 0,
  new_vs_returning: {
    new_count: 40,
    returning_count: 60,
    new_percentage: 40,
    returning_percentage: 60,
  },
  by_gender: [],
  by_grade: [],
  by_summer_years: [],
  by_first_summer_year: [],
  by_city: [],
  by_school: [],
  by_synagogue: [],
}

vi.mock('../../../hooks/useMetrics', () => ({
  useHistoricalTrends: vi.fn(() => ({
    data: { years: [mockHistoricalYear] },
    isLoading: false,
    error: null,
  })),
  // The previous season read at this season's registration day (decision 7).
  useRegistrationMetrics: vi.fn(() => ({ data: undefined })),
}))

// A picked session's pairing through the session lineage map; `pairingError` set = the map failed
const compareFilterState = vi.hoisted(() => ({
  pairingError: null as Error | null,
  retryPairing: vi.fn(),
}))
vi.mock('../../../hooks/useCompareYearFilter', () => ({
  useCompareYearFilter: (_p: number, _c: number | null, options: unknown) => ({
    options,
    ready: compareFilterState.pairingError === null,
    pairingError: compareFilterState.pairingError,
    retryPairing: compareFilterState.retryPairing,
  }),
}))

// Stub out recharts to avoid ResizeObserver issues in jsdom
vi.mock('recharts', () => ({
  LineChart: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Line: () => null,
  XAxis: () => null,
  YAxis: () => null,
  CartesianGrid: () => null,
  Tooltip: () => null,
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  ReferenceLine: () => null,
  LabelList: () => null,
}))

// --- helpers ---

function renderWithClient() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <TrendsOverview />
    </QueryClientProvider>
  )
}

// Import after mocks are set up
import TrendsOverview from './TrendsOverview'
import { useRetentionTrends } from '../../../hooks/useRetentionTrends'
import { useHistoricalTrends, useRegistrationMetrics } from '../../../hooks/useMetrics'

describe('TrendsOverview — Camp → Teen checkbox', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockMetricsSession.includeTeenPipeline = false
    mockMetricsSession.setIncludeTeenPipeline = vi.fn()
    vi.mocked(useRetentionTrends).mockReturnValue(
      mockRetentionTrends as unknown as ReturnType<typeof useRetentionTrends>
    )
  })

  it('shows "Camp → Teen" checkbox when activeSessionTypes includes scit', () => {
    mockMetricsSession.activeSessionTypes = ['scit']
    renderWithClient()
    expect(screen.getByLabelText(/Camp → Teen/i)).toBeInTheDocument()
  })

  it('shows "Camp → Teen" checkbox when activeSessionTypes includes tli', () => {
    mockMetricsSession.activeSessionTypes = ['tli']
    renderWithClient()
    expect(screen.getByLabelText(/Camp → Teen/i)).toBeInTheDocument()
  })

  it('hides checkbox when scope is [main, quest] (no teens)', () => {
    mockMetricsSession.activeSessionTypes = ['main', 'quest']
    renderWithClient()
    expect(screen.queryByLabelText(/Camp → Teen/i)).not.toBeInTheDocument()
  })

  it('calls setIncludeTeenPipeline(true) when checkbox is clicked', () => {
    mockMetricsSession.activeSessionTypes = ['scit', 'tli']
    renderWithClient()
    const checkbox = screen.getByLabelText(/Camp → Teen/i)
    fireEvent.click(checkbox)
    expect(mockMetricsSession.setIncludeTeenPipeline).toHaveBeenCalledWith(true)
  })
})

describe('TrendsOverview — teen-pipeline flag gating', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(useRetentionTrends).mockReturnValue(
      mockRetentionTrends as unknown as ReturnType<typeof useRetentionTrends>
    )
  })

  it('forwards includeTeenPipeline to useRetentionTrends in a teen scope', () => {
    mockMetricsSession.activeSessionTypes = ['scit', 'tli']
    mockMetricsSession.includeTeenPipeline = true
    renderWithClient()
    expect(useRetentionTrends).toHaveBeenLastCalledWith(
      2026,
      expect.objectContaining({ includeTeenPipeline: true })
    )
  })

  it('does NOT forward includeTeenPipeline when the scope has no teens', () => {
    mockMetricsSession.activeSessionTypes = ['main', 'embedded']
    mockMetricsSession.includeTeenPipeline = true
    renderWithClient()
    // Hidden flag must not leak into the hook call / cache key in a non-teen scope.
    expect(useRetentionTrends).toHaveBeenLastCalledWith(
      2026,
      expect.objectContaining({ includeTeenPipeline: false })
    )
  })
})

describe('TrendsOverview — no-coverage years render em-dash, not fabricated zero (#2443)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockMetricsSession.includeTeenPipeline = false
    vi.mocked(useRetentionTrends).mockReturnValue(
      mockRetentionTrends as unknown as ReturnType<typeof useRetentionTrends>
    )
  })

  it('renders an em-dash for Cancelled/Cancel % when has_cancellation_data is false', () => {
    vi.mocked(useHistoricalTrends).mockReturnValue({
      data: {
        years: [
          {
            ...mockHistoricalYear,
            year: 2022,
            total_cancelled: 0,
            cancellation_rate: 0,
            has_cancellation_data: false,
          },
        ],
      },
      isLoading: false,
      error: null,
    } as unknown as ReturnType<typeof useHistoricalTrends>)

    renderWithClient()

    const table = screen.getByRole('table')
    const row = within(table).getByText('2022').closest('tr')
    expect(row).not.toBeNull()
    const cells = row ? Array.from(row.querySelectorAll('td')).map((td) => td.textContent) : []
    // Cancelled and Cancel % are the last two columns.
    expect(cells.at(-2)).toBe('—')
    expect(cells.at(-1)).toBe('—')
  })

  it('renders the real numbers when has_cancellation_data is true', () => {
    vi.mocked(useHistoricalTrends).mockReturnValue({
      data: {
        years: [
          {
            ...mockHistoricalYear,
            year: 2026,
            total_cancelled: 276,
            cancellation_rate: 43.9,
            has_cancellation_data: true,
          },
        ],
      },
      isLoading: false,
      error: null,
    } as unknown as ReturnType<typeof useHistoricalTrends>)

    renderWithClient()

    const table = screen.getByRole('table')
    const row = within(table).getByText('2026').closest('tr')
    expect(row).not.toBeNull()
    const cells = row ? Array.from(row.querySelectorAll('td')).map((td) => td.textContent) : []
    // #3207 PR 11 (#90): Retention and Retention change follow Cancel %
    expect(cells.at(-4)).toBe('276')
    expect(cells.at(-3)).toBe('43.9%')
  })

  it('treats has_cancellation_data as true when the field is absent (backward compat)', () => {
    vi.mocked(useHistoricalTrends).mockReturnValue({
      data: {
        years: [{ ...mockHistoricalYear, year: 2026, total_cancelled: 5, cancellation_rate: 4.5 }],
      },
      isLoading: false,
      error: null,
    } as unknown as ReturnType<typeof useHistoricalTrends>)

    renderWithClient()

    const table = screen.getByRole('table')
    const row = within(table).getByText('2026').closest('tr')
    const cells = row ? Array.from(row.querySelectorAll('td')).map((td) => td.textContent) : []
    // #3207 PR 11 (#90): Retention and Retention change follow Cancel %
    expect(cells.at(-4)).toBe('5')
    expect(cells.at(-3)).toBe('4.5%')
  })
})

describe('TrendsOverview — First Summer Year earliest bucket (#3207 36b)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockMetricsSession.activeSessionTypes = ['main', 'embedded']
  })

  it('labels the 2017 bucket "2017 or earlier"', () => {
    const year = (y: number) => ({
      year: y,
      total: 10,
      by_gender: [],
      by_grade: [],
      by_city: [],
      by_school: [],
      by_synagogue: [],
      by_summer_years: [],
      by_first_summer_year: [
        { first_summer_year: 2017, count: 4 },
        { first_summer_year: 2019, count: 6 },
      ],
    })
    vi.mocked(useRetentionTrends).mockReturnValue({
      ...mockRetentionTrends,
      data: { ...mockRetentionTrends.data, enrollment_by_year: [year(2025), year(2026)] },
    } as unknown as ReturnType<typeof useRetentionTrends>)

    renderWithClient()

    expect(screen.getAllByText('2017 or earlier').length).toBeGreaterThan(0)
    expect(screen.queryByText(/^2017$/)).toBeNull()
  })
})

describe('TrendsOverview — numbered notes and number formatting (decisions 11, 43)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockMetricsSession.includeTeenPipeline = false
    vi.mocked(useRetentionTrends).mockReturnValue(
      mockRetentionTrends as unknown as ReturnType<typeof useRetentionTrends>
    )
    vi.mocked(useHistoricalTrends).mockReturnValue({
      data: {
        years: [
          { ...mockHistoricalYear, year: 2025, total_enrolled: 2390, total_cancelled: 1208 },
          { ...mockHistoricalYear, year: 2026, total_enrolled: 1134, total_cancelled: 172 },
        ],
      },
      isLoading: false,
      error: null,
    } as unknown as ReturnType<typeof useHistoricalTrends>)
  })

  it('marks Cancelled and Cancel % with numbered notes listed at the foot, no hover text', () => {
    renderWithClient()
    const table = screen.getByRole('table')
    const headers = Array.from(table.querySelectorAll('th'))
    const cancelled = headers.find((th) => th.textContent.startsWith('Count'))
    const rate = headers.find((th) => th.textContent.startsWith('%'))
    // "vs final" takes note 1 (#66), so the cancelled notes follow it as 2 and 3
    expect(cancelled?.querySelector('sup')?.textContent).toBe('2')
    expect(rate?.querySelector('sup')?.textContent).toBe('3')
    expect(table.querySelector('[title]')).toBeNull()
    expect(screen.getByText(/whose status in CampMinder is Cancelled now/)).toBeInTheDocument()
    expect(screen.getByText(/cancelled ÷ \(enrolled \+ cancelled\)/)).toBeInTheDocument()
  })

  it('writes the total change with the true minus and separators', () => {
    renderWithClient()
    // Total Change and Avg. Annual Growth both read it over two years.
    expect(screen.getAllByText('\u22121,256')).toHaveLength(2)
    expect(screen.getByText('1,208')).toBeInTheDocument()
  })
})

describe('TrendsOverview — live season compares at the same registration day (#66)', () => {
  it('reads the live row against last year at the same point, with the numbered note', () => {
    vi.mocked(useHistoricalTrends).mockReturnValue({
      data: {
        years: [
          { ...mockHistoricalYear, year: 2025, total_enrolled: 2079 },
          { ...mockHistoricalYear, year: 2026, total_enrolled: 1927 },
        ],
      },
      isLoading: false,
      error: null,
    } as unknown as ReturnType<typeof useHistoricalTrends>)
    vi.mocked(useRegistrationMetrics).mockReturnValue({
      data: {
        prior_basis: 'same_point',
        as_of_date: '2026-10-15',
        day_offset: 120,
        total_enrolled: 1965,
      },
    } as unknown as ReturnType<typeof useRegistrationMetrics>)
    renderWithClient()
    const row = screen.getByText('2026', { selector: 'td' }).closest('tr')!
    expect(within(row).getByText(/▼ −38/)).toBeInTheDocument()
    expect(
      screen.getByText(/compared with 2025 at the same registration day \(Oct 15\)/)
    ).toBeInTheDocument()
  })
})

describe('TrendsOverview — the same-day line counts every part of a picked session', () => {
  const original = { ...mockMetricsSession.filterOptions }
  const originalPick = mockMetricsSession.selectedSessionCmId as number | null
  afterEach(() => {
    mockMetricsSession.filterOptions = original
    mockMetricsSession.selectedSessionCmId = originalPick as null
  })
  const sameDayCall = () =>
    vi
      .mocked(useRegistrationMetrics)
      .mock.calls.map((c) => c[1])
      .find((o) => o?.samePointOf !== undefined)

  it("asks for every part when a session is picked, so a merge reads both of last year's halves", () => {
    mockMetricsSession.filterOptions = { sessionTypes: 'main', sessionCmId: 1000060 } as never
    mockMetricsSession.selectedSessionCmId = 1000060 as never
    vi.mocked(useRegistrationMetrics).mockClear()
    renderWithClient()
    expect(sameDayCall()).toMatchObject({ samePointOf: 2026, sessionCmId: 1000060, allParts: true })
  })

  it('asks for nothing new with no session picked', () => {
    vi.mocked(useRegistrationMetrics).mockClear()
    renderWithClient()
    expect(sameDayCall()).not.toHaveProperty('allParts')
  })
})

describe('TrendsOverview — a year with nobody enrolled: "No camp" only on the default At Camp view', () => {
  const emptyYear = {
    ...mockHistoricalYear,
    year: 2020,
    total_enrolled: 0,
    new_campers: 0,
    returning_campers: 0,
    total_cancelled: 0,
    cancellation_rate: null,
    has_cancellation_data: true,
  }
  const original = { ...mockMetricsSession.filterOptions }

  beforeEach(() => {
    vi.clearAllMocks()
    mockMetricsSession.includeTeenPipeline = false
    vi.mocked(useRetentionTrends).mockReturnValue(
      mockRetentionTrends as unknown as ReturnType<typeof useRetentionTrends>
    )
    vi.mocked(useHistoricalTrends).mockReturnValue({
      data: { years: [emptyYear, mockHistoricalYear] },
      isLoading: false,
      error: null,
    } as unknown as ReturnType<typeof useHistoricalTrends>)
  })
  afterEach(() => {
    mockMetricsSession.filterOptions = original
  })

  function row2020Text() {
    const table = screen.getByRole('table')
    return within(table).getByText('2020').closest('tr')?.textContent ?? ''
  }

  it('reads "No camp" on the default At Camp view', () => {
    mockMetricsSession.filterOptions = { sessionTypes: 'main,embedded,ag' }
    renderWithClient()
    expect(row2020Text()).toContain('No camp')
    expect(row2020Text()).not.toContain('None enrolled')
  })

  it.each([
    ['quests', { sessionTypes: 'quest' }],
    ['teens', { sessionTypes: 'scit,tli' }],
  ])('reads "None enrolled" in the %s view', (_label, options) => {
    mockMetricsSession.filterOptions = options
    renderWithClient()
    expect(row2020Text()).toContain('None enrolled')
    expect(row2020Text()).not.toContain('No camp')
  })

  it('reads "None enrolled" for a single session or a duration filter', () => {
    mockMetricsSession.filterOptions = {
      sessionTypes: 'main,embedded,ag',
      sessionCmId: 1001,
    } as typeof mockMetricsSession.filterOptions
    const { unmount } = renderWithClient()
    expect(row2020Text()).toContain('None enrolled')
    unmount()
    mockMetricsSession.filterOptions = {
      sessionTypes: 'main,embedded,ag',
      duration: '2wk',
    } as typeof mockMetricsSession.filterOptions
    renderWithClient()
    expect(row2020Text()).toContain('None enrolled')
  })
})

describe('TrendsOverview — session pairing failure', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockMetricsSession.activeSessionTypes = ['main', 'embedded']
    vi.mocked(useRetentionTrends).mockReturnValue(
      mockRetentionTrends as unknown as ReturnType<typeof useRetentionTrends>
    )
  })
  afterEach(() => {
    compareFilterState.pairingError = null
  })

  it('shows the session pairing error with Try again, which retries the lineage map', () => {
    compareFilterState.pairingError = new Error('lineage request failed')
    renderWithClient()
    expect(screen.getByText(/Failed to load session pairing data/)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(compareFilterState.retryPairing).toHaveBeenCalledTimes(1)
  })

  it('shows no pairing error when the map loaded', () => {
    renderWithClient()
    expect(screen.queryByText(/Failed to load session pairing data/)).not.toBeInTheDocument()
  })
})

describe('TrendsOverview — summary cards for a length that did not run in every season', () => {
  const original = { ...mockMetricsSession.filterOptions }
  const seasons = (...totals: number[]) =>
    totals.map((total, i) => ({
      ...mockHistoricalYear,
      year: 2023 + i,
      total_enrolled: total,
      new_campers: 0,
      returning_campers: total,
    }))
  const show = (totals: number[], duration?: string) => {
    mockMetricsSession.filterOptions = (
      duration
        ? { sessionTypes: 'main,embedded,ag', duration }
        : { sessionTypes: 'main,embedded,ag' }
    ) as typeof mockMetricsSession.filterOptions
    vi.mocked(useHistoricalTrends).mockReturnValue({
      data: { years: seasons(...totals) },
      isLoading: false,
      error: null,
    } as unknown as ReturnType<typeof useHistoricalTrends>)
    renderWithClient()
  }
  // The card: the label's widest ancestor that does not also hold the first card
  const card = (title: string) => {
    let el = screen.getByText(title)
    while (el.parentElement && !el.parentElement.textContent.includes('Years Analyzed')) {
      el = el.parentElement
    }
    return el
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mockMetricsSession.includeTeenPipeline = false
    vi.mocked(useRetentionTrends).mockReturnValue(
      mockRetentionTrends as unknown as ReturnType<typeof useRetentionTrends>
    )
  })
  afterEach(() => {
    mockMetricsSession.filterOptions = original
  })

  it('a length first run in the newest season has no change and no growth, and says why', () => {
    show([0, 0, 0, 76], '3-week')
    expect(card('Total Change')).toHaveTextContent('—')
    expect(card('Total Change')).toHaveTextContent('First season of this length')
    expect(card('Avg. Annual Growth')).toHaveTextContent('—')
    expect(card('Avg. Annual Growth')).toHaveTextContent('First season of this length')
    expect(screen.queryByText('+76')).toBeNull()
  })

  it('reads the change from the first season that ran the length', () => {
    show([0, 0, 70, 90], '3-week')
    expect(card('Total Change')).toHaveTextContent('+20')
    expect(card('Total Change')).toHaveTextContent('since 2025')
    expect(card('Avg. Annual Growth')).toHaveTextContent('+20')
  })

  it('a middle season that ran none does not move the ends', () => {
    show([50, 0, 60, 80], '3-week')
    expect(card('Total Change')).toHaveTextContent('+30')
    expect(card('Avg. Annual Growth')).toHaveTextContent('+10')
  })

  it('with no length picked the cards read the first season shown, as before', () => {
    show([0, 0, 0, 76])
    expect(card('Total Change')).toHaveTextContent('+76')
    expect(card('Total Change')).toHaveTextContent('over 4 years')
    expect(card('Avg. Annual Growth')).toHaveTextContent('+25')
  })
})
