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
  selectedSessionCmId: null as number | null,
  sessions: [{ cm_id: 1000060, name: 'Session 2' }],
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

vi.mock('../../../hooks/useSessionLineages', () => ({
  useSessionLineages: () => ({ data: undefined }),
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

let queryClient: QueryClient
const page = () => (
  <QueryClientProvider client={queryClient}>
    <TrendsOverview />
  </QueryClientProvider>
)
function renderWithClient() {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(page())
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

  it('says whose cancellations could not be loaded, and asks for them again', () => {
    const refetch = vi.fn()
    vi.mocked(useHistoricalTrends).mockReturnValue({
      data: {
        years: [2024, 2025, 2026].map((year) => ({
          ...mockHistoricalYear,
          year,
          has_cancellation_data: year === 2026,
        })),
      },
      isLoading: false,
      error: null,
      refetch,
    } as unknown as ReturnType<typeof useHistoricalTrends>)

    renderWithClient()

    const line = screen.getByText(/The cancellations of 2024 and 2025 could not be loaded\./)
    fireEvent.click(within(line).getByRole('button', { name: 'Try again' }))
    expect(refetch).toHaveBeenCalledOnce()
  })

  it('renders the real numbers when has_cancellation_data is true', () => {
    vi.mocked(useHistoricalTrends).mockReturnValue({
      data: {
        years: [
          {
            ...mockHistoricalYear,
            year: 2026,
            total_cancelled: 150,
            cancellation_rate: 60,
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
    expect(cells.at(-4)).toBe('150')
    expect(cells.at(-3)).toBe('60.0%')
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
          { ...mockHistoricalYear, year: 2025, total_enrolled: 2370, total_cancelled: 1190 },
          { ...mockHistoricalYear, year: 2026, total_enrolled: 1120, total_cancelled: 120 },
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
    expect(screen.getByText(/whose status in CampMinder is Cancelled now/)).toHaveTextContent(
      'A camper who only moved inside a session'
    )
    expect(screen.getByText(/cancelled ÷ \(enrolled \+ cancelled\)/)).toBeInTheDocument()
  })

  it('writes the total change with the true minus and separators', () => {
    renderWithClient()
    // Total Change and Avg. Annual Growth both read it over two years.
    expect(screen.getAllByText('\u22121,250')).toHaveLength(2)
    expect(screen.getByText('1,190')).toBeInTheDocument()
  })
})

describe('TrendsOverview — live season compares at the same registration day (#66)', () => {
  it('reads the live row against last year at the same point, with the numbered note', () => {
    vi.mocked(useHistoricalTrends).mockReturnValue({
      data: {
        years: [
          { ...mockHistoricalYear, year: 2025, total_enrolled: 1680 },
          { ...mockHistoricalYear, year: 2026, total_enrolled: 1530 },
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
        total_enrolled: 1550,
      },
    } as unknown as ReturnType<typeof useRegistrationMetrics>)
    renderWithClient()
    const row = screen.getByText('2026', { selector: 'td' }).closest('tr')!
    expect(within(row).getByText(/▼ −20/)).toBeInTheDocument()
    expect(
      screen.getByText(/compared with 2025 at the same registration day \(Oct 15\)/)
    ).toBeInTheDocument()
  })
})

describe('TrendsOverview — while a read is still on its way', () => {
  const two = [
    { ...mockHistoricalYear, year: 2025, total_enrolled: 1680 },
    { ...mockHistoricalYear, year: 2026, total_enrolled: 1530 },
  ]
  const show = (
    sameDay: Record<string, unknown>,
    retention: Record<string, unknown> = {},
    basis: string | undefined = 'same_point'
  ) => {
    vi.mocked(useHistoricalTrends).mockReturnValue({
      data: { years: two },
      isLoading: false,
      error: null,
    } as unknown as ReturnType<typeof useHistoricalTrends>)
    vi.mocked(useRegistrationMetrics).mockReturnValue(
      sameDay as unknown as ReturnType<typeof useRegistrationMetrics>
    )
    vi.mocked(useRetentionTrends).mockReturnValue({
      ...mockRetentionTrends,
      data: { ...mockRetentionTrends.data, prior_basis: basis, as_of_date: '2026-10-15' },
      ...retention,
    } as unknown as ReturnType<typeof useRetentionTrends>)
    return renderWithClient()
  }
  afterEach(() => {
    vi.mocked(useRegistrationMetrics).mockReturnValue({
      data: undefined,
    } as unknown as ReturnType<typeof useRegistrationMetrics>)
    vi.mocked(useRetentionTrends).mockReturnValue(
      mockRetentionTrends as unknown as ReturnType<typeof useRetentionTrends>
    )
  })
  const row = () => screen.getByText('2026', { selector: 'td' }).closest('tr')!
  const SAME_DAY = { prior_basis: 'same_point', as_of_date: '2026-10-15', total_enrolled: 1550 }

  it("leaves this season's change blank until last year's same day arrives, never against its final", () => {
    show({ data: undefined, isLoading: true })
    expect(row()).not.toHaveTextContent(/▼|▲/)
    expect(row()).toHaveTextContent('1,530')
  })

  it('leaves it blank when that read fails', () => {
    show({ data: undefined, error: new Error('timed out') })
    expect(row()).not.toHaveTextContent(/▼|▲/)
  })

  const FAILED =
    "Couldn't load 2025 at the same registration day, so 2026's enrollment change is not shown."

  const NO_RETENTION =
    /The registration dates of 2025 could not be loaded, so 2026's retention is not compared with it\./
  const datesUnread = (refetch = vi.fn()) => ({
    data: {
      ...mockRetentionTrends.data,
      prior_basis: 'same_point',
      as_of_date: '2026-10-15',
      dates_unread: [2025],
    },
    refetch,
  })

  it("keeps this season's change when only retention lacks an earlier season's dates, and asks for it again", () => {
    const refetch = vi.fn()
    show({ data: SAME_DAY, error: null }, datesUnread(refetch))
    expect(row()).toHaveTextContent('▼ −20')
    fireEvent.click(
      within(screen.getByText(NO_RETENTION)).getByRole('button', { name: 'Try again' })
    )
    expect(refetch).toHaveBeenCalledOnce()
  })

  it("says both when last year's same day could not be read either", () => {
    show({ data: undefined, error: new Error('timed out') }, datesUnread())
    expect(row()).not.toHaveTextContent(/▼|▲/)
    expect(screen.getByText(new RegExp(FAILED))).toBeInTheDocument()
    expect(screen.getByText(NO_RETENTION)).toBeInTheDocument()
  })

  it('says so when it fails, and Try again asks only for that read', () => {
    const [sameDay, retention] = [vi.fn(), vi.fn()]
    show(
      { data: undefined, error: new Error('timed out'), refetch: sameDay },
      { refetch: retention }
    )
    expect(screen.getByText(FAILED)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(sameDay).toHaveBeenCalledTimes(1)
    expect(retention).not.toHaveBeenCalled()
  })

  it('says both when the retention on the page is out of date too', () => {
    show({ data: undefined, error: new Error('timed out') }, { error: new Error('timed out') })
    expect(
      screen.getByText(`${FAILED} The last refresh failed, so this may be out of date.`)
    ).toBeInTheDocument()
  })

  it("does not say this season's row is compared at that day when it could not be", () => {
    const basis = () => screen.getByText('vs same point last year.').closest('p')!
    const { unmount } = show({ data: SAME_DAY })
    expect(basis()).toHaveTextContent('The 2026 retention point and the 2026 row are compared')
    unmount()
    show({ data: undefined, error: new Error('timed out') })
    expect(basis()).toHaveTextContent('The 2026 retention point is compared with each earlier year')
  })

  it('keeps the page, waiting, while Try again asks for it', () => {
    show({ data: undefined, error: null, isFetched: true })
    expect(screen.getByText('Loading 2025…')).toBeInTheDocument()
    expect(row()).toHaveTextContent('1,530')
  })

  it('does not dim the page the first time that read is on its way', () => {
    show({ data: undefined, error: null, isFetched: false })
    expect(screen.queryByText(/^Loading/)).toBeNull()
  })

  it.each(['final', 'unavailable'])(
    'has no such line when nothing waits for that read (%s)',
    (basis) => {
      show({ data: undefined, error: new Error('timed out') }, {}, basis)
      expect(screen.queryByText(/Couldn't load/)).not.toBeInTheDocument()
    }
  )

  it('says when only its refresh failed, and keeps the change', () => {
    show({ data: SAME_DAY, error: new Error('timed out') })
    expect(screen.getByText(/The last refresh failed/)).toBeInTheDocument()
    expect(row()).toHaveTextContent('▼ −20')
  })

  it("never uses the last pick's same day for this one", () => {
    show({ data: SAME_DAY, isPlaceholderData: true })
    expect(row()).not.toHaveTextContent(/▼|▲/)
  })

  it('keeps the seasons under one line when a later refresh fails', () => {
    const refetch = vi.fn()
    show({ data: SAME_DAY }, { error: new Error('timed out'), refetch })
    expect(screen.getByText(/The last refresh failed/)).toBeInTheDocument()
    expect(row()).toHaveTextContent('1,530')
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('shows it once the read is in', () => {
    show({ data: SAME_DAY })
    expect(row()).toHaveTextContent('▼ −20')
  })

  it('a finished season reads final to final without waiting', () => {
    show({ data: undefined, isLoading: true }, {}, 'final')
    expect(row()).toHaveTextContent('▼ −150')
  })

  it("does not take the last season's word that it is finished while Retention still shows that season", () => {
    show({ data: undefined, isLoading: true }, { isPlaceholderData: true }, 'final')
    expect(row()).not.toHaveTextContent(/▼|▲/)
  })

  it('keeps the table sorted as staff left it when the page dims and clears', () => {
    const { rerender } = show({ data: SAME_DAY })
    const years = () =>
      screen.getAllByText(/^202[56]$/, { selector: 'td' }).map((c) => c.textContent)
    const before = years()
    // The first click is oldest first, the order it opens in
    fireEvent.click(screen.getByRole('button', { name: /^Year/ }))
    fireEvent.click(screen.getByRole('button', { name: /^Year/ }))
    const sorted = years()
    expect(sorted).toEqual([...before].reverse())
    for (const isPlaceholderData of [true, false]) {
      vi.mocked(useRetentionTrends).mockReturnValue({
        ...mockRetentionTrends,
        data: { ...mockRetentionTrends.data, prior_basis: 'same_point', as_of_date: '2026-10-15' },
        isPlaceholderData,
      } as unknown as ReturnType<typeof useRetentionTrends>)
      rerender(page())
      expect(years()).toEqual(sorted)
    }
  })

  it('dims the page while the by-year charts and Retention still show the last pick', () => {
    const { container } = show({ data: SAME_DAY }, { isPlaceholderData: true })
    expect(screen.getByText('Loading 2026…')).toBeInTheDocument()
    expect(container.querySelector('[inert]')).toContainElement(row())
  })
})

describe('TrendsOverview — with one session picked', () => {
  const original = { ...mockMetricsSession.filterOptions }
  afterEach(() => {
    mockMetricsSession.filterOptions = original
    mockMetricsSession.selectedSessionCmId = null
    vi.mocked(useHistoricalTrends).mockReturnValue({
      data: { years: [mockHistoricalYear] },
      isLoading: false,
      error: null,
    } as unknown as ReturnType<typeof useHistoricalTrends>)
  })
  const pick = () => {
    mockMetricsSession.filterOptions = { sessionTypes: 'main', sessionCmId: 1000060 } as never
    mockMetricsSession.selectedSessionCmId = 1000060
  }
  const show = (...added: Array<Array<{ name: string; prior: number }>>) => {
    vi.mocked(useHistoricalTrends).mockReturnValue({
      data: {
        years: added.map((added_in, i) => ({ ...mockHistoricalYear, year: 2024 + i, added_in })),
      },
      isLoading: false,
      error: null,
    } as unknown as ReturnType<typeof useHistoricalTrends>)
    renderWithClient()
  }
  const sameDayCall = () =>
    vi
      .mocked(useRegistrationMetrics)
      .mock.calls.map((c) => c[1])
      .find((o) => o?.samePointOf !== undefined)

  it('sends the pick and its season for the same-day figure: the server finds last year’s sessions', () => {
    pick()
    vi.mocked(useRegistrationMetrics).mockClear()
    renderWithClient()
    expect(sameDayCall()).toMatchObject({ samePointOf: 2026, sessionCmId: 1000060, pickedIn: 2026 })
  })

  it('asks for nothing new with no session picked', () => {
    vi.mocked(useRegistrationMetrics).mockClear()
    renderWithClient()
    expect(sameDayCall()).not.toHaveProperty('pickedIn')
  })

  it('names what the earlier seasons added in', () => {
    pick()
    show([{ name: 'Session 2a', prior: 5 }], [{ name: 'Session 2a', prior: 14 }], [])
    expect(screen.getByText(/^To compare fairly,/)).toHaveTextContent(
      'To compare fairly, earlier seasons of Session 2 also count sessions that ran during the same dates and aren’t offered in 2026: Session 2a (14) in 2025, and Session 2a (5) in 2024.'
    )
  })

  describe("the season before the oldest row, which only that row's retention follows", () => {
    const season = (year: number, prior: number) => ({
      year,
      total: 0,
      by_gender: [],
      by_grade: [],
      added_in: prior === 0 ? [] : [{ name: 'Session 2a', prior }],
    })
    const showWith = (rateInto2024: number | null, read: Record<string, unknown> = {}) => {
      pick()
      const [into2026] = mockRetentionTrends.data.years
      vi.mocked(useRetentionTrends).mockReturnValue({
        ...mockRetentionTrends,
        data: {
          ...mockRetentionTrends.data,
          years: [
            { ...into2026, from_year: 2023, to_year: 2024, retention_rate: rateInto2024 },
            into2026,
          ],
          enrollment_by_year: [season(2023, 7), season(2024, 5), season(2025, 14), season(2026, 0)],
        },
        ...read,
      } as unknown as ReturnType<typeof useRetentionTrends>)
      show([{ name: 'Session 2a', prior: 5 }], [{ name: 'Session 2a', prior: 14 }], [])
      return screen.getByText(/^To compare fairly,/)
    }
    afterEach(() => {
      vi.mocked(useRetentionTrends).mockReturnValue(
        mockRetentionTrends as unknown as ReturnType<typeof useRetentionTrends>
      )
    })

    it('names what it added in', () => {
      expect(showWith(0.6)).toHaveTextContent(
        'Session 2a (14) in 2025, Session 2a (5) in 2024, and Session 2a (7) in 2023.'
      )
    })

    it('leaves it out when that row has no retention rate: nothing on the page follows it', () => {
      expect(showWith(null)).not.toHaveTextContent('2023')
    })

    it("never names the last pick's sessions under this one", () => {
      expect(showWith(0.6, { isPlaceholderData: true })).not.toHaveTextContent('2023')
    })
  })

  it('gives Retention no exception: its rate counts the added sessions too', () => {
    pick()
    show([{ name: 'Session 2a', prior: 5 }], [{ name: 'Session 2a', prior: 14 }], [])
    expect(screen.queryByText(/Retention follows/)).not.toBeInTheDocument()
  })

  it('has no such line when nothing was added', () => {
    pick()
    show([], [], [])
    expect(screen.queryByText(/To compare fairly/)).not.toBeInTheDocument()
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
  const show = (totals: number[], duration?: string, sessionCmId?: number) => {
    mockMetricsSession.filterOptions = (
      sessionCmId !== undefined
        ? { sessionTypes: 'main', sessionCmId }
        : duration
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

  it('a picked session reads from the first season it ran', () => {
    show([0, 0, 70, 90], undefined, 1000060)
    expect(card('Total Change')).toHaveTextContent('+20')
    expect(card('Total Change')).toHaveTextContent('since 2025')
    expect(card('Avg. Annual Growth')).toHaveTextContent('+20')
  })

  it("a session new this season has no change, in a session's words", () => {
    show([0, 0, 0, 76], undefined, 1000060)
    expect(card('Total Change')).toHaveTextContent('First season of this session')
    expect(screen.queryByText('+76')).toBeNull()
  })

  it('a session nobody has joined says so', () => {
    show([0, 0, 0, 0], undefined, 1000060)
    expect(card('Total Change')).toHaveTextContent('No campers in this session yet')
  })

  it('with no length picked the cards read the first season shown, as before', () => {
    show([0, 0, 0, 76])
    expect(card('Total Change')).toHaveTextContent('+76')
    expect(card('Total Change')).toHaveTextContent('over 4 years')
    expect(card('Avg. Annual Growth')).toHaveTextContent('+25')
  })

  it('gives no percent for a change from a season with nobody in it', () => {
    show([0, 0, 0, 76])
    expect(card('Total Change')).toHaveTextContent('over 4 years')
    expect(card('Total Change')).not.toHaveTextContent('%')
  })
})

describe('TrendsOverview with the newest season cancelled whole', () => {
  it('has no latest enrollment, never 0', () => {
    vi.mocked(useHistoricalTrends).mockReturnValue({
      data: {
        years: [
          { ...mockHistoricalYear, year: 2025 },
          { ...mockHistoricalYear, total_enrolled: 0, cancelled_in_view: true },
        ],
      },
      isLoading: false,
      error: null,
    } as unknown as ReturnType<typeof useHistoricalTrends>)
    renderWithClient()
    const card = screen.getByText('Latest Enrollment').parentElement!
    expect(within(card).getByText('—')).toBeInTheDocument()
    expect(within(card).queryByText('0')).not.toBeInTheDocument()
  })
})

describe('TrendsOverview, "Other answers" (ruling 219)', () => {
  it('is the last group of the synagogue chart, after the fifteen largest names', () => {
    const year = (y: number) => ({
      year: y,
      total: 90,
      by_gender: [],
      by_grade: [],
      by_city: [],
      by_school: [],
      by_summer_years: [],
      by_first_summer_year: [],
      by_synagogue: [
        { synagogue: 'Other answers', count: 40 },
        ...Array.from({ length: 17 }, (_, i) => ({
          synagogue: `Shul ${String(i + 1)}`,
          count: 30 - i,
        })),
      ],
    })
    vi.mocked(useRetentionTrends).mockReturnValue({
      ...mockRetentionTrends,
      data: { ...mockRetentionTrends.data, enrollment_by_year: [year(2025), year(2026)] },
    } as unknown as ReturnType<typeof useRetentionTrends>)

    renderWithClient()

    const names = screen.getAllByText(/^(Shul \d+|Other answers)$/).map((el) => el.textContent)
    expect(names).toHaveLength(16)
    expect(names.slice(-2)).toEqual(['Shul 15', 'Other answers'])
  })
})

describe('TrendsOverview — short synagogue names (as Retention writes them)', () => {
  it('writes them on the axis, and the full name where two would read the same', () => {
    const names = [
      'Congregation Beth Hatikvah',
      'Temple Shalom of Springfield',
      'Temple Emeth',
      'Congregation Emeth',
    ]
    const year = (y: number) => ({
      year: y,
      total: 90,
      by_gender: [],
      by_grade: [],
      by_synagogue: names.map((synagogue, i) => ({ synagogue, count: 30 - i })),
    })
    vi.mocked(useRetentionTrends).mockReturnValue({
      ...mockRetentionTrends,
      data: { ...mockRetentionTrends.data, enrollment_by_year: [year(2025), year(2026)] },
    } as unknown as ReturnType<typeof useRetentionTrends>)
    renderWithClient()

    expect(screen.getByText('Beth Hatikvah')).toBeInTheDocument()
    expect(screen.getByText('Shalom')).toBeInTheDocument()
    expect(screen.getByText('Temple Emeth')).toBeInTheDocument()
    expect(screen.getByText('Congregation Emeth')).toBeInTheDocument()
  })
})
