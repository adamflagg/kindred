/**
 * Tests for VelocityPage chart remount behavior.
 *
 * Verifies that the component renders correctly and that year changes
 * trigger a full remount via the key prop, preventing duplicate <Line>
 * components from accumulating across year transitions (#752).
 */

import { afterEach, describe, it, expect, vi } from 'vitest'
import type {
  PriorYearSessionSummary,
  VelocityCurve,
  VelocityResponse,
  WeeklyDataPoint,
} from '../../../types/velocity'

// Mock data that passes the component's loading/empty guards
const mockWeeklyPoint = {
  week_start: '2026-01-05',
  week_end: '2026-01-11',
  week_label: 'Jan 5',
  week_number: 1,
  enrolled: 100,
  delta: 10,
  gross_enrolled: 110,
  weekly_new: 15,
  weekly_enrolled: 15,
  weekly_cancelled: 5,
  is_partial: false,
  days_in_week: 7,
}

const mockVelocityData: VelocityResponse = {
  year: 2026,
  season_start: '2026-01-01',
  combined: {
    year: 2026,
    session_cm_id: null,
    session_name: null,
    gender: null,
    daily: [],
    weekly: [mockWeeklyPoint],
  },
  by_session: [],
  by_gender: [],
  prior_years: [],
  prior_year_by_gender: [],
  phase_markers: [],
  session_gender_breakdown: [],
  cancelled_to_date: null,
  prior_year_cancelled_to_date: [],
  prior_year_session_summaries: [],
  prior_year_season_starts: {},
  daily: [],
  weekly: [mockWeeklyPoint],
  warnings: [],
}

// Mutable state for controlling mocks between tests
const mockCurrentYear = {
  currentYear: 2026,
  setCurrentYear: vi.fn(),
  availableYears: [2025, 2026],
  isTransitioning: false,
  isYearReady: true,
}

vi.mock('../../../hooks/useCurrentYear', () => ({
  useCurrentYear: () => mockCurrentYear,
}))

const mockSession = {
  durationParam: undefined as string | undefined,
  selectedSessionCmId: null as number | null,
  sessions: [] as Array<{ cm_id: number; name: string }>,
}

vi.mock('../../../hooks/useMetricsSession', () => ({
  useMetricsSession: () => ({
    selectedSessionCmId: mockSession.selectedSessionCmId,
    selectedSession: undefined,
    sessions: mockSession.sessions,
    isLoading: false,
    setSelectedSessionCmId: vi.fn(),
    clearSession: vi.fn(),
    viewMode: 'sessions' as const,
    setViewMode: vi.fn(),
    sessionTypesParam: 'camp',
    durationParam: mockSession.durationParam,
    selectedDuration: null,
    setSelectedDuration: vi.fn(),
    filterOptions: { sessionTypes: ['camp'], durations: [] },
  }),
}))

const mockControls = {
  splitByGender: false,
  selectedPriorYears: [] as number[],
}

vi.mock('../../../hooks/useVelocityControls', () => ({
  useVelocityControls: () => ({
    splitByGender: mockControls.splitByGender,
    selectedPriorYears: mockControls.selectedPriorYears,
    toggleGender: vi.fn(),
    togglePriorYear: vi.fn(),
    availablePriorYears: [],
  }),
}))

const mockState = { data: mockVelocityData }

const refresh = vi.hoisted(() => ({ error: null as Error | null, refetch: vi.fn() }))
vi.mock('../../../hooks/useVelocity', () => ({
  useVelocity: () => ({
    data: mockState.data,
    isLoading: false,
    error: refresh.error,
    refetch: refresh.refetch,
  }),
}))

const mockChart = {
  comparisonYear: null as number | null,
  sortedBySession: [] as VelocityCurve[],
  priorSessionMap: new Map<number, PriorYearSessionSummary>(),
  priorWeekMap: null as Map<number, WeeklyDataPoint> | null,
  phaseLines: [] as Array<{ phase: string; label: string; weekNumber: number }>,
}

vi.mock('../../../hooks/useVelocityChartData', () => ({
  useVelocityChartData: () => ({
    weeklyChartData: [{ week_number: 1, label: 'Jan 5' }],
    dailyChartData: [{ day_offset: 0, date: '2026-01-01' }],
    sortedBySession: mockChart.sortedBySession,
    weekLabelMap: new Map([[1, 'Jan 5']]),
    phaseLines: mockChart.phaseLines,
    phaseDayOffsets: [],
    dailyTickFormatter: () => '',
    dailyZoomMilestones: [],
    priorSessionMap: mockChart.priorSessionMap,
    priorWeekMap: mockChart.priorWeekMap,
    comparisonYear: mockChart.comparisonYear,
  }),
}))

vi.mock('../../../hooks/useChartZoom', () => ({
  useChartZoom: () => ({
    zoomRange: null,
    handleBrushChange: vi.fn(),
    resetZoom: vi.fn(),
    setZoomRange: vi.fn(),
    isZoomedIn: false,
  }),
}))

// The real tables render, so the column headers and cells the page builds are visible.
vi.mock('../../../components/velocity', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../components/velocity')>()),
  VelocityControls: ({ extraControls }: { extraControls?: React.ReactNode }) => (
    <div data-testid="velocity-controls">{extraControls}</div>
  ),
}))

vi.mock('recharts', () => ({
  LineChart: ({ children, ...props }: Record<string, unknown>) => (
    <div data-testid="line-chart" {...props}>
      {children as React.ReactNode}
    </div>
  ),
  Line: ({ name, dataKey }: { name?: string; dataKey?: string }) => (
    <div data-testid="chart-line" data-name={name} data-series={dataKey} />
  ),
  XAxis: () => <div />,
  YAxis: ({ label }: { label?: { value?: string; style?: { textAnchor?: string } } }) => (
    <div data-testid="y-axis" data-anchor={label?.style?.textAnchor}>
      {label?.value}
    </div>
  ),
  CartesianGrid: () => <div />,
  Tooltip: () => <div />,
  // Renders what the page's formatter makes of the combined series names.
  Legend: ({ formatter }: { formatter?: (name: string) => React.ReactNode }) => (
    <div data-testid="legend">
      {formatter && ['2026', '2025'].map((name) => <span key={name}>{formatter(name)}</span>)}
    </div>
  ),
  ResponsiveContainer: ({ children }: Record<string, unknown>) => (
    <div data-testid="responsive-container">{children as React.ReactNode}</div>
  ),
  ReferenceLine: ({ x, label }: { x?: number; label?: { value?: string } }) => (
    <div data-testid="reference-line" data-x={x}>
      {label?.value}
    </div>
  ),
  ReferenceArea: () => <div />,
  Brush: () => <div />,
}))

vi.mock('./PartialWeekDot', () => ({
  default: () => <div />,
}))

vi.mock('./phaseColors', () => ({
  PHASE_COLORS: { priority: 'hsl(270, 70%, 60%)', early: 'hsl(200, 70%, 50%)' } as Record<
    string,
    string
  >,
}))

vi.mock('../../../utils/chartFormatters', () => ({
  formatDateShort: (s: string) => s,
  priorYearDailyDateLabel: () => null,
}))

import { fireEvent, render, screen, within } from '@testing-library/react'
import VelocityPage from './VelocityPage'

describe('VelocityPage chart remount on year change (#752)', () => {
  it('renders chart containers successfully', () => {
    render(<VelocityPage />)

    const containers = screen.getAllByTestId('responsive-container')
    expect(containers.length).toBeGreaterThan(0)
  })

  it('remounts chart container when year changes (key-prop mechanism)', () => {
    // Render at year 2026 and capture the container DOM node
    const { rerender } = render(<VelocityPage />)
    const containerBefore = screen.getAllByTestId('responsive-container')[0]

    // Change year and rerender in-place — React reconciliation will see the
    // key change from "velocity-chart-2026" to "velocity-chart-2025" and
    // fully remount the ResponsiveContainer, preventing stale Line components
    mockCurrentYear.currentYear = 2025
    rerender(<VelocityPage />)
    const containerAfter = screen.getAllByTestId('responsive-container')[0]

    // A new DOM node confirms React remounted rather than reconciled in-place
    expect(containerAfter).not.toBe(containerBefore)

    // Reset for other tests
    mockCurrentYear.currentYear = 2026
  })
})

const ENROLLED = 'Enrolled'

function openView(name: string): void {
  fireEvent.click(within(screen.getByTestId('velocity-controls')).getByRole('button', { name }))
}

/** The page opens on Applications; these tests read the Enrolled view. */
function renderEnrolled() {
  const view = render(<VelocityPage />)
  openView(ENROLLED)
  return view
}

describe('VelocityPage cards when the prior year has no matching session', () => {
  it('labels the cards with the ticked prior year and shows dashes, never "null"', () => {
    mockControls.selectedPriorYears = [2025]
    try {
      render(<VelocityPage />)
      expect(screen.getByText('2025 at Wk 1')).toBeInTheDocument()
      expect(screen.getByText('vs 2025')).toBeInTheDocument()
      expect(screen.getByText('2025 Final')).toBeInTheDocument()
      expect(screen.getByText('2025 Cancelled at Wk 1')).toBeInTheDocument()
      expect(document.body.textContent).not.toMatch(/null/)
    } finally {
      mockControls.selectedPriorYears = []
    }
  })
})

// ---------------------------------------------------------------------------
// #3209: one comparison year, same-point comparisons, TODAY line, legend totals
// ---------------------------------------------------------------------------

function wk(overrides: Partial<WeeklyDataPoint> = {}): WeeklyDataPoint {
  return { ...mockWeeklyPoint, ...overrides }
}

/** `enrolled` in it now, of two more who applied. */
function sessionCurve(cmId: number, name: string, enrolled: number): VelocityCurve {
  return {
    year: 2026,
    session_cm_id: cmId,
    session_name: name,
    gender: null,
    daily: [],
    weekly: [wk({ enrolled, gross_enrolled: enrolled + 2 })],
  }
}

function priorSummary(overrides: Partial<PriorYearSessionSummary>): PriorYearSessionSummary {
  return {
    year: 2025,
    session_name: 'Session 1',
    session_cm_id: 500,
    current_session_cm_id: 1,
    enrolled_at_current_week: 25,
    final_enrolled: 40,
    applications_at_current_week: 26,
    final_applications: 44,
    ...overrides,
  }
}

/** Current 2026 at Wk 1: enrolled 100, applied 110. 2025 ends at enrolled 130, applied 150. */
const comparedData: VelocityResponse = {
  ...mockVelocityData,
  today_day_offset: 80,
  current_day_offset: 6,
  prior_years: [
    {
      year: 2024,
      daily: [],
      weekly: [wk({ enrolled: 60 }), wk({ week_number: 2, enrolled: 70 })],
      at_current_point: 55,
    },
    {
      year: 2025,
      daily: [],
      weekly: [
        wk({ enrolled: 90, gross_enrolled: 95 }),
        wk({ week_number: 2, enrolled: 130, gross_enrolled: 150 }),
      ],
      at_current_point: 95,
      applications_at_current_point: 97,
    },
  ],
}

function compareWith(selected: number[], comparisonYear: number | null) {
  mockControls.selectedPriorYears = selected
  mockChart.comparisonYear = comparisonYear
  mockState.data = comparedData
}

function cardValue(label: string | RegExp): string | null | undefined {
  // The cards come first; a table below heads its columns with the same words
  return screen.getAllByText(label)[0]?.nextElementSibling?.textContent
}

describe('VelocityPage compares with one year at the same point (#3209)', () => {
  afterEach(() => {
    mockControls.selectedPriorYears = []
    mockChart.comparisonYear = null
    mockChart.sortedBySession = []
    mockChart.priorSessionMap = new Map()
    mockState.data = mockVelocityData
  })

  it('cards read the comparison year, at the same registration day', () => {
    // Ticked 2024 and 2025; the response lists 2024 first. Cards must follow 2025.
    compareWith([2024, 2025], 2025)
    renderEnrolled()
    expect(cardValue('2025 at Wk 1')).toBe('95')
    expect(cardValue('vs 2025')).toBe('+5')
    expect(cardValue('2025 Final')).toBe('130')
  })

  it('each view says what it counts: applications each camper once, enrolled in camper-sessions', () => {
    compareWith([2025], 2025)
    render(<VelocityPage />)
    const applications = screen.getByText(/^Applications \(2026, Wk 1\)/).parentElement
    expect(applications?.lastChild).toHaveTextContent(/^campers$/)
    openView(ENROLLED)
    const enrolled = screen.getByText(/^Enrolled \(2026, Wk 1\)/).parentElement
    expect(enrolled?.lastChild).toHaveTextContent(/^camper-sessions$/)
  })

  it('the chart names its unit with no year to compare with', () => {
    render(<VelocityPage />)
    const axis = () => screen.getByTestId('y-axis').textContent
    expect(axis()).toBe('Applications (campers)')
    openView('Weekly Delta')
    expect(axis()).toBe('New applications (campers)')
    openView(ENROLLED)
    expect(axis()).toBe('Weekly change (camper-sessions)')
    openView('Running total')
    expect(axis()).toBe('Enrolled (camper-sessions)')
  })

  it('centres the axis title, so the longer Enrolled one is not cut off at the top', () => {
    render(<VelocityPage />)
    const anchor = () => screen.getByTestId('y-axis').getAttribute('data-anchor')
    expect(anchor()).toBe('middle')
    openView('Weekly Delta')
    expect(anchor()).toBe('middle')
  })

  it('cancelled is camper-sessions in both views', () => {
    compareWith([2025], 2025)
    render(<VelocityPage />)
    const unit = () => screen.getByText('Cancelled to Date').parentElement?.lastChild
    expect(unit()).toHaveTextContent(/^camper-sessions$/)
    openView(ENROLLED)
    expect(unit()).toHaveTextContent(/^camper-sessions$/)
  })

  it('By Session names the year and compares with the prior same point', () => {
    compareWith([2025], 2025)
    mockChart.sortedBySession = [sessionCurve(1, 'Session 1', 30), sessionCurve(2, 'Session 2', 12)]
    mockChart.priorSessionMap = new Map([[1, priorSummary({})]])
    renderEnrolled()

    expect(screen.getByRole('columnheader', { name: '2025 (Wk 1)' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: '2025 Final' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'vs 2025' })).toBeInTheDocument()

    const matched = screen
      .getAllByText('Session 1')
      .find((el) => el.closest('tr'))!
      .closest('tr')!
    // 30 now vs 25 at the same point last year — not 30 vs the 40 final.
    expect(within(matched).getByText('+5')).toBeInTheDocument()
    expect(within(matched).getByText('40')).toBeInTheDocument()
  })

  it('marks a session with no prior match "new"', () => {
    compareWith([2025], 2025)
    mockChart.sortedBySession = [sessionCurve(1, 'Session 1', 30), sessionCurve(2, 'Session 2', 12)]
    mockChart.priorSessionMap = new Map([[1, priorSummary({})]])
    renderEnrolled()

    const unmatched = screen.getByText('Session 2').closest('tr')!
    expect(within(unmatched).getByText('new')).toBeInTheDocument()
    expect(within(unmatched).getAllByText('—')).toHaveLength(2)
  })

  it('draws a TODAY line at the day offset on the daily chart while live', () => {
    compareWith([2025], 2025)
    renderEnrolled()
    expect(screen.getByText('TODAY')).toHaveAttribute('data-x', '80')
  })

  it('draws the TODAY line at the week number on the Weekly Delta chart', () => {
    compareWith([2025], 2025)
    renderEnrolled()
    openView('Weekly Delta')
    expect(screen.getByText('TODAY')).toHaveAttribute('data-x', '12')
  })

  it('draws no TODAY line once the season is over', () => {
    compareWith([2025], 2025)
    mockState.data = { ...comparedData, today_day_offset: null }
    renderEnrolled()
    expect(screen.queryByText('TODAY')).not.toBeInTheDocument()
  })

  it('legend totals follow the line mode, "at Wk N" while live', () => {
    compareWith([2025], 2025)
    renderEnrolled()
    const legend = screen.getByTestId('legend')
    expect(legend).toHaveTextContent('2026 (100 at Wk 1)')
    expect(legend).toHaveTextContent('2025 (130 final)')

    openView('Applications')
    expect(screen.getByTestId('legend')).toHaveTextContent('2026 (110 at Wk 1)')
    expect(screen.getByTestId('legend')).toHaveTextContent('2025 (150 final)')
  })

  it('legend reads "final" for the current year once the season is over', () => {
    compareWith([2025], 2025)
    mockState.data = { ...comparedData, today_day_offset: null }
    renderEnrolled()
    expect(screen.getByTestId('legend')).toHaveTextContent('2026 (100 final)')
  })
})

describe('VelocityPage week-by-week table says who is ahead', () => {
  const WEEKS = [
    wk({ week_label: 'Wk 1', enrolled: 100, delta: 10 }),
    wk({
      week_label: 'Wk 2',
      week_start: '2026-01-12',
      week_number: 2,
      enrolled: 120,
      delta: 20,
      is_partial: true,
      days_in_week: 3,
    }),
  ]

  function showWeeks(overrides: Partial<VelocityResponse> = {}) {
    mockControls.selectedPriorYears = [2025]
    mockChart.comparisonYear = 2025
    mockChart.priorWeekMap = new Map([
      [1, wk({ enrolled: 110, delta: 77 })],
      [2, wk({ week_number: 2, enrolled: 150, delta: 40 })],
    ])
    mockState.data = {
      ...comparedData,
      // Same day last year: 105, where the whole second week ended at 150
      prior_years: [{ ...comparedData.prior_years[1]!, at_current_point: 105 }],
      combined: { ...comparedData.combined, weekly: WEEKS },
      ...overrides,
    }
    renderEnrolled()
  }
  const cells = (label: string) =>
    within(screen.getByText(label).closest('tr')!)
      .getAllByRole('cell')
      .map((c) => c.textContent)

  afterEach(() => {
    mockControls.selectedPriorYears = []
    mockChart.comparisonYear = null
    mockChart.priorWeekMap = null
    mockChart.phaseLines = []
    mockState.data = mockVelocityData
  })

  it('heads the columns with the count they compare', () => {
    showWeeks()
    const heads = screen.getAllByRole('columnheader').map((h) => h.textContent)
    expect(heads.slice(-2)).toEqual(['2025 enrolled, same week', 'vs 2025'])
    openView('Applications')
    const applications = screen.getAllByRole('columnheader').map((h) => h.textContent)
    expect(applications.slice(-2)).toEqual(['2025 applications, same week', 'vs 2025'])
  })

  it('a finished week compares with the whole week last year', () => {
    showWeeks()
    expect(cells('Wk 1').slice(-2)).toEqual(['110', '▼ −10'])
  })

  it('the week in progress compares at the same day, as the top card does', () => {
    showWeeks()
    expect(cells('Wk 2').slice(-2)).toEqual(['105', '▲ +15'])
    // The first "vs 2025" is the card's
    expect(screen.getAllByText('vs 2025')[0]?.nextElementSibling?.textContent).toBe('+15')
  })

  it('copies the comparison as numbers', async () => {
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } })
    showWeeks()
    fireEvent.click(screen.getByRole('button', { name: /^copy/i }))
    await vi.waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalled())
    const tsv = vi.mocked(navigator.clipboard.writeText).mock.calls[0]![0]
    const rows = tsv.split('\n').map((l) => l.split('\t').slice(-2))
    expect(rows.slice(0, 3)).toEqual([
      ['2025 enrolled, same week', 'vs 2025'],
      ['110', '-10'],
      ['105', '15'],
    ])
  })

  it('tags a week with both openings when two fell in it', () => {
    mockChart.phaseLines = [
      { phase: 'priority', label: 'Priority Registration', weekNumber: 1 },
      { phase: 'early', label: 'Early Registration', weekNumber: 1 },
    ]
    showWeeks()
    expect(cells('Wk 1')[0]).toBe('Wk 1PriorityEarly')
  })
})

// ---------------------------------------------------------------------------
// Decision 43 (#3207): one number format
// ---------------------------------------------------------------------------
describe('VelocityPage number format', () => {
  const bigData: VelocityResponse = {
    ...comparedData,
    combined: {
      ...comparedData.combined,
      weekly: [
        wk({
          enrolled: 1293,
          gross_enrolled: 1300,
          delta: -1200,
          weekly_new: 4321,
          weekly_enrolled: 1234,
          weekly_cancelled: 2345,
        }),
      ],
    },
    prior_years: [
      {
        year: 2025,
        daily: [],
        weekly: [wk({ enrolled: 1543, gross_enrolled: 1600, delta: -56 })],
        at_current_point: 1543,
      },
    ],
  }

  afterEach(() => {
    mockControls.selectedPriorYears = []
    mockChart.comparisonYear = null
    mockChart.priorWeekMap = null
    mockState.data = mockVelocityData
  })

  it('separates the card counts and writes the delta with a true minus', () => {
    mockControls.selectedPriorYears = [2025]
    mockChart.comparisonYear = 2025
    mockState.data = bigData
    renderEnrolled()
    expect(cardValue(/^Enrolled \(2026, Wk 1\)/)).toBe('1,293')
    expect(cardValue('2025 at Wk 1')).toBe('1,543')
    expect(cardValue('vs 2025')).toBe('−250')
  })

  it('separates the legend totals', () => {
    mockControls.selectedPriorYears = [2025]
    mockChart.comparisonYear = 2025
    mockState.data = bigData
    renderEnrolled()
    expect(screen.getByTestId('legend')).toHaveTextContent('2026 (1,293 at Wk 1)')
    expect(screen.getByTestId('legend')).toHaveTextContent('2025 (1,543 final)')
  })

  it('writes the weekly delta table counts with separators and true minus signs', () => {
    mockControls.selectedPriorYears = [2025]
    mockChart.comparisonYear = 2025
    mockChart.priorWeekMap = new Map([
      [1, wk({ enrolled: 1543, gross_enrolled: 1600, delta: -56 })],
    ])
    mockState.data = bigData
    renderEnrolled()
    const row = screen.getByText('+1,234').closest('tr')!
    expect(
      within(row)
        .getAllByRole('cell')
        .map((c) => c.textContent)
    ).toEqual(expect.arrayContaining(['+1,234', '2,345', '−1,200', '1,293', '1,543', '▼ −250']))
  })
})

// ---------------------------------------------------------------------------
// #3207 PR 12: the pace card (rulings #92–#102)
// ---------------------------------------------------------------------------

describe('VelocityPage opens on Applications, and the page follows the view', () => {
  afterEach(() => {
    mockControls.selectedPriorYears = []
    mockControls.splitByGender = false
    mockChart.comparisonYear = null
    mockChart.sortedBySession = []
    mockChart.priorSessionMap = new Map()
    mockChart.priorWeekMap = null
    mockState.data = mockVelocityData
  })

  function setUp() {
    compareWith([2025], 2025)
    mockChart.sortedBySession = [sessionCurve(1, 'Session 1', 30), sessionCurve(2, 'Session 2', 12)]
    mockChart.priorSessionMap = new Map([[1, priorSummary({})]])
    mockChart.priorWeekMap = new Map([[1, wk({ enrolled: 90, gross_enrolled: 99 })]])
    mockState.data = {
      ...comparedData,
      prior_year_session_summaries: [priorSummary({})],
      session_gender_breakdown: [
        {
          session_cm_id: 1,
          session_name: 'Session 1',
          boys_enrolled: 14,
          girls_enrolled: 16,
          applications: { M: 15, F: 17 },
        },
      ],
    }
  }
  function show() {
    setUp()
    render(<VelocityPage />)
  }
  const rowOf = (name: string) =>
    within(
      screen
        .getAllByText(name)
        .find((el) => el.closest('tr'))!
        .closest('tr')!
    )
      .getAllByRole('cell')
      .map((c) => c.textContent)

  it.each(['Running total', 'Weekly Delta'])('%s opens on everyone who applied', (chart) => {
    show()
    openView(chart)
    expect(cardValue(/^Applications \(2026, Wk 1\)/)).toBe('110')
    expect(cardValue('2025 at Wk 1')).toBe('97')
    expect(cardValue('vs 2025')).toBe('+13')
    expect(cardValue('2025 Final')).toBe('150')
    // By Session: now, at the same day, final, vs
    expect(rowOf('Session 1').slice(1, 5)).toEqual(['32', '26', '44', '+6'])
    // The pace card reads the table's numbers
    expect(document.querySelector('[data-pace-row] small')).toHaveTextContent('32 vs 26')
    expect(rowOf('Jan 5').slice(-2)).toEqual(['97', '▲ +13'])
  })

  it.each(['Running total', 'Weekly Delta'])('Enrolled moves every one of them, on %s', (chart) => {
    show()
    openView(chart)
    openView(ENROLLED)
    expect(cardValue(/^Enrolled \(2026, Wk 1\)/)).toBe('100')
    expect(cardValue('2025 at Wk 1')).toBe('95')
    expect(rowOf('Session 1').slice(1, 5)).toEqual(['30', '25', '40', '+5'])
    expect(document.querySelector('[data-pace-row] small')).toHaveTextContent('30 vs 25')
    expect(rowOf('Jan 5').slice(-2)).toEqual(['95', '▲ +5'])
  })

  it('the gender columns follow it too', () => {
    mockControls.splitByGender = true
    show()
    expect(rowOf('Session 1').slice(1, 4)).toEqual(['15', '17', '32'])
    openView(ENROLLED)
    expect(rowOf('Session 1').slice(1, 4)).toEqual(['14', '16', '30'])
  })

  it('a note for each count, and the open view is marked with its own', () => {
    show()
    const mark = (card: RegExp) => screen.getByText(card).querySelector('sup')
    expect(
      screen.getByText(/^Applications: everyone who applied, each camper once/)
    ).toHaveTextContent(/waitlisted.*not approved yet/)
    expect(screen.getByText(/^Enrolled: camper-sessions with a confirmed spot/)).toHaveTextContent(
      /A camper in two sessions counts twice/
    )
    expect(mark(/^Applications \(2026, Wk 1\)/)).toHaveTextContent('1')
    expect(mark(/^Cancelled to Date/)).toHaveTextContent('2')
    openView(ENROLLED)
    expect(mark(/^Enrolled \(2026, Wk 1\)/)).toHaveTextContent('2')
    expect(document.body.textContent).not.toMatch(
      /updates tomorrow|3 a\.m\.|rebuilt|each night|net of cancellations/i
    )
  })

  describe('week by week', () => {
    function weeks() {
      setUp()
      mockState.data = {
        ...comparedData,
        combined: {
          ...comparedData.combined,
          weekly: [
            wk({
              gross_enrolled: 60,
              weekly_new: 60,
              enrolled: 41,
              weekly_enrolled: 44,
              weekly_cancelled: 3,
              delta: 41,
            }),
          ],
        },
      }
    }
    const heads = () =>
      within(screen.getByText('Week-over-Week Changes').closest<HTMLElement>('.card-lodge')!)
        .getAllByRole('columnheader')
        .map((h) => h.textContent)
    const drawn = () =>
      [...document.querySelectorAll('[data-series]')].map((el) => el.getAttribute('data-series'))

    it('Applications: new is applications, and nothing is taken off', () => {
      weeks()
      render(<VelocityPage />)
      openView('Weekly Delta')
      expect(heads()).toEqual([
        'Week',
        'New',
        'Applications',
        '2025 applications, same week',
        'vs 2025',
      ])
      expect(rowOf('Jan 5').slice(1, 3)).toEqual(['+60', '60'])
      expect(drawn()).toEqual(['weekly_new', 'weekly_new_2024', 'weekly_new_2025'])
    })

    it('Enrolled: new is newly enrolled, with cancellations taken off', () => {
      weeks()
      renderEnrolled()
      openView('Weekly Delta')
      expect(heads()).toEqual([
        'Week',
        'New',
        'Cancelled',
        'Net Change',
        'Enrolled',
        '2025 enrolled, same week',
        'vs 2025',
      ])
      expect(rowOf('Jan 5').slice(1, 5)).toEqual(['+44', '3', '+41', '41'])
      expect(drawn()).toEqual([
        'weekly_enrolled',
        'weekly_cancelled',
        'weekly_enrolled_2024',
        'weekly_cancelled_2024',
        'weekly_enrolled_2025',
        'weekly_cancelled_2025',
      ])
    })
  })

  it('an opening date compares with the same day like any other', () => {
    compareWith([2025], 2025)
    mockState.data = { ...comparedData, today_day_offset: 0, current_day_offset: 0 }
    render(<VelocityPage />)
    expect(cardValue('vs 2025')).toBe('+13')
  })
})

describe('VelocityPage pace card (PR 12)', () => {
  afterEach(() => {
    mockControls.selectedPriorYears = []
    mockChart.comparisonYear = null
    mockChart.sortedBySession = []
    mockChart.priorSessionMap = new Map()
    mockState.data = mockVelocityData
  })

  const s1 = priorSummary({ session_cm_id: 501, current_session_cm_id: 1 })
  const s2 = priorSummary({
    session_name: 'Session 2',
    session_cm_id: 502,
    current_session_cm_id: 2,
    enrolled_at_current_week: 20,
    final_enrolled: 15,
  })
  const s3 = priorSummary({
    session_name: 'Session 3',
    session_cm_id: 503,
    current_session_cm_id: 3,
    enrolled_at_current_week: 61,
    final_enrolled: 70,
  })
  const retired = priorSummary({
    session_name: 'Session 5',
    session_cm_id: 513,
    current_session_cm_id: null,
    enrolled_at_current_week: 9,
    final_enrolled: 11,
  })

  function usePace(
    basis: 'same_point' | 'final' | 'unavailable',
    reason: 'season_dates_unreadable' | 'no_registration_anchor' | null = null
  ) {
    compareWith([2025], 2025)
    mockState.data = {
      ...comparedData,
      prior_basis: basis,
      prior_unavailable_reason: reason,
      prior_year_session_summaries: [s1, s2, s3, retired],
    }
    mockChart.sortedBySession = [
      sessionCurve(1, 'Session 1', 30),
      sessionCurve(2, 'Session 2', 12),
      sessionCurve(3, 'Session 3', 60),
      sessionCurve(4, 'Session 4', 7),
    ]
    // The page's map holds only summaries the server matched to a current session; `retired` is not one.
    mockChart.priorSessionMap = new Map<number, PriorYearSessionSummary>([
      [1, s1],
      [2, s2],
      [3, s3],
    ])
  }

  function byHeading(name: string): HTMLElement {
    return screen.getByRole('heading', { name }).closest('.card-lodge') as HTMLElement
  }

  /** The By Session table's own cells for a session, by column header. */
  function tableCells(name: string): Record<string, string> {
    const table = within(byHeading('By Session')).getByRole('table')
    const headers = within(table).getAllByRole('columnheader')
    const tr = within(table).getByText(name).closest('tr')!
    const cells = within(tr).getAllByRole('cell')
    const out: Record<string, string> = {}
    for (const header of [ENROLLED, '2025 (Wk 1)', '2025 Final', 'vs 2025']) {
      const at = headers.indexOf(within(table).getByRole('columnheader', { name: header }))
      out[header] = cells[at]?.textContent ?? ''
    }
    return out
  }

  function cardRows(): string[] {
    return [...byHeading('Pace vs last year').querySelectorAll('[data-pace-row]')].map(
      (row) => row.querySelector('b')?.textContent ?? ''
    )
  }

  function cardSub(name: string): string {
    const row = [...byHeading('Pace vs last year').querySelectorAll('[data-pace-row]')].find(
      (r) => r.querySelector('b')?.textContent === name
    )
    return row?.querySelector('small')?.textContent ?? ''
  }

  it('sits after the curves and before By Session (#92)', () => {
    usePace('same_point')
    renderEnrolled()
    const chart = screen.getByTestId('responsive-container')
    const pace = byHeading('Pace vs last year')
    const table = byHeading('By Session')
    expect(chart.compareDocumentPosition(pace) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(pace.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('agrees with By Session while live: its count vs the same-point column', () => {
    usePace('same_point')
    renderEnrolled()
    expect(cardRows()).toEqual(['Session 2', 'Session 3', 'Session 1'])
    for (const name of cardRows()) {
      const cells = tableCells(name)
      expect(cardSub(name)).toBe(`${cells[ENROLLED]} vs ${cells['2025 (Wk 1)']}`)
    }
    // The change the card ranks is the table's own "vs 2025".
    expect(tableCells('Session 1')['vs 2025']).toBe('+5')
    expect(screen.getByTestId('pace-legend')).toHaveTextContent('1 behind1 level1 ahead1 new')
  })

  it('agrees with By Session once the season is over: its count vs the final column', () => {
    usePace('final')
    renderEnrolled()
    for (const name of cardRows()) {
      const cells = tableCells(name)
      expect(cardSub(name)).toBe(`${cells[ENROLLED]} vs ${cells['2025 Final']}`)
    }
    expect(screen.getByText(/2026 final vs 2025 final/)).toBeInTheDocument()
  })

  it("drops the card and says why when the season's dates could not be read (MG-8)", () => {
    usePace('unavailable', 'season_dates_unreadable')
    renderEnrolled()
    expect(screen.queryByRole('heading', { name: 'Pace vs last year' })).not.toBeInTheDocument()
    expect(
      screen.getByText("No comparison: 2026's registration dates couldn't be read.")
    ).toBeInTheDocument()
  })

  it('says when the season has no registration dates set (MG-8)', () => {
    usePace('unavailable', 'no_registration_anchor')
    renderEnrolled()
    expect(screen.queryByRole('heading', { name: 'Pace vs last year' })).not.toBeInTheDocument()
    expect(
      screen.getByText('No comparison: 2026 has no registration dates set.')
    ).toBeInTheDocument()
  })

  it('shows no line while the season is live', () => {
    usePace('same_point')
    renderEnrolled()
    expect(screen.queryByText(/No comparison/)).not.toBeInTheDocument()
  })

  it('lists only a session with nothing to be added to as not offered', () => {
    usePace('same_point')
    renderEnrolled()
    expect(screen.getByText(/^Not offered this year/)).toHaveTextContent('Session 5 (9 last year).')
  })

  it('numbers its notes after the page notes', () => {
    usePace('same_point')
    renderEnrolled()
    const notes = within(byHeading('Pace vs last year'))
      .getAllByRole('listitem')
      .map((li) => li.textContent)
    expect(notes[0]).toMatch(/^3\. Level:/)
    expect(notes[1]).toMatch(/^4\. Same registration day:/)
  })

  it('is absent without a comparison year', () => {
    usePace('same_point')
    mockChart.comparisonYear = null
    mockControls.selectedPriorYears = []
    renderEnrolled()
    expect(screen.queryByRole('heading', { name: /^Pace vs/ })).toBeNull()
  })
})

describe('VelocityPage: what By Session compares with (owner, 2026-12-22)', () => {
  /** Session 2's 2025 figures are the server's sums: itself, Session 2a and Starter Camp 2. */
  const two = priorSummary({
    session_name: 'Session 2',
    session_cm_id: 502,
    current_session_cm_id: 2,
    applications_at_current_week: 44,
    final_applications: 74,
    enrolled_at_current_week: 33,
    final_enrolled: 48,
    parts: [
      {
        name: 'Session 2',
        folded: false,
        applications_at_current_week: 20,
        final_applications: 30,
        enrolled_at_current_week: 18,
        final_enrolled: 23,
      },
      {
        name: 'Session 2a',
        folded: true,
        applications_at_current_week: 14,
        final_applications: 24,
        enrolled_at_current_week: 10,
        final_enrolled: 15,
      },
      {
        name: 'Starter Camp 2',
        folded: true,
        applications_at_current_week: 10,
        final_applications: 20,
        enrolled_at_current_week: 5,
        final_enrolled: 10,
      },
    ],
  })
  const one = priorSummary({})

  function show(over: Partial<VelocityResponse> = {}, rows = 2) {
    compareWith([2025], 2025)
    mockState.data = {
      ...comparedData,
      prior_basis: 'same_point',
      prior_year_session_summaries: [one, two],
      ...over,
    }
    mockChart.sortedBySession = [
      sessionCurve(2, 'Session 2', 30),
      sessionCurve(1, 'Session 1', 20),
    ].slice(0, rows)
    mockChart.priorSessionMap = new Map([
      [1, one],
      [2, two],
    ])
    return render(<VelocityPage />)
  }

  afterEach(() => {
    mockControls.selectedPriorYears = []
    mockControls.splitByGender = false
    mockSession.durationParam = undefined
    mockSession.selectedSessionCmId = null
    mockSession.sessions = []
    mockChart.comparisonYear = null
    mockChart.sortedBySession = []
    mockChart.priorSessionMap = new Map()
    mockState.data = mockVelocityData
  })

  const table = () =>
    within(
      screen.getByRole('heading', { name: 'By Session' }).closest('.card-lodge') as HTMLElement
    )
  const headers = () =>
    table()
      .getAllByRole('columnheader')
      .map((th) => th.textContent.replace(/[↑↓↕]/, ''))
  const cells = (row: number) =>
    within(table().getAllByRole('row')[row]!)
      .getAllByRole('cell')
      .map((td) => td.textContent)

  it('Applications: Enrolled comes after the comparison it is no part of', () => {
    show()
    expect(headers()).toEqual([
      'Session',
      'Applications',
      '2025 (Wk 1)',
      '2025 Final',
      'vs 2025',
      'Enrolled',
      'Weeks Tracked',
    ])
    expect(cells(1)).toEqual(['Session 2', '32', '44', '74', '−12', '30', '1'])
  })

  it('Enrolled: the first figure is already Enrolled, so there is one', () => {
    show()
    openView(ENROLLED)
    expect(headers().filter((h) => h === ENROLLED)).toHaveLength(1)
    expect(headers().indexOf(ENROLLED)).toBe(1)
    expect(cells(1)).toEqual(['Session 2', '30', '33', '48', '−3', '1'])
  })

  it('split by gender, Enrolled is one total after the comparison', () => {
    mockControls.splitByGender = true
    show()
    expect(headers().slice(-4)).toEqual(['2025 Final', 'vs 2025', 'Enrolled', 'Weeks Tracked'])
    expect(headers().filter((h) => h === ENROLLED)).toHaveLength(1)
  })

  it('with no year to compare with, Enrolled still shows', () => {
    show()
    mockControls.selectedPriorYears = []
    mockChart.comparisonYear = null
    openView(ENROLLED)
    openView('Applications')
    expect(headers()).toEqual(['Session', 'Applications', 'Enrolled', 'Weeks Tracked'])
  })

  it('the copy carries Enrolled and the summed figures', async () => {
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } })
    show()
    fireEvent.click(table().getByRole('button', { name: /^copy/i }))
    await vi.waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalled())
    const tsv = vi.mocked(navigator.clipboard.writeText).mock.calls[0]![0]
    expect(tsv.split('\n')[1]?.trim()).toBe('Session 2\t32\t44\t74\t-12\t30\t1')
  })

  it('says what Enrolled is there: today while live, at the end once the season is over', () => {
    const { unmount } = show()
    expect(screen.getByText(/^Applications: everyone who applied/)).toHaveTextContent(
      /Enrolled there is who has a place in that session today\.$/
    )
    unmount()
    show({ prior_basis: 'final' })
    expect(screen.getByText(/^Applications: everyone who applied/)).toHaveTextContent(
      /Enrolled there is who had a place in that session at the end of the season\.$/
    )
  })

  it('names the sessions added in under the table and on the pace card, in the view’s count', () => {
    show()
    const lines = () => screen.getAllByText(/^To compare fairly,/).map((p) => p.textContent)
    const applied =
      'To compare fairly, 2025’s Session 2 also counts Session 2a (14) and Starter Camp 2 (10). They ran during the same dates and aren’t offered in 2026.'
    expect(lines()).toEqual([applied, applied])
    openView(ENROLLED)
    expect(lines()[0]).toBe(
      'To compare fairly, 2025’s Session 2 also counts Session 2a (10) and Starter Camp 2 (5). They ran during the same dates and aren’t offered in 2026.'
    )
    const subs = [...document.querySelectorAll('[data-pace-row] small')].map((e) => e.textContent)
    expect(subs).toEqual(['20 vs 25', '30 vs 33 · incl. added'])
  })

  it('a figure with sessions added in is the shared dotted one, day and final', () => {
    show()
    const row = within(table().getAllByRole('row')[1]!)
    fireEvent.click(row.getByRole('button', { name: '74' }))
    expect(screen.getByText('2025:').parentElement).toHaveTextContent(
      '2025: Session 2 30 · 2a 24 · Starter Camp 2 20'
    )
    expect(row.getByRole('button', { name: '44' })).toBeInTheDocument()
    expect(within(table().getAllByRole('row')[2]!).queryByRole('button')).toBeNull()
  })

  it('one session picked has no table, so the cards say what they add in', () => {
    show({}, 1)
    expect(screen.queryByRole('heading', { name: 'By Session' })).toBeNull()
    expect(screen.getByText(/^Applications: everyone who applied/).textContent).not.toMatch(
      /Enrolled there/
    )
    expect(screen.getByText(/^To compare fairly,/)).toHaveTextContent('Session 2a (14)')
  })

  it('a picked session nobody has applied to yet still says what last year adds in', () => {
    mockSession.selectedSessionCmId = 2
    mockSession.sessions = [{ cm_id: 2, name: 'Session 2' }]
    show({ prior_year_session_summaries: [two] }, 0)
    expect(screen.getByText(/^To compare fairly,/)).toHaveTextContent(
      'To compare fairly, 2025’s Session 2 also counts Session 2a (14) and Starter Camp 2 (10). They ran during the same dates and aren’t offered in 2026.'
    )
  })

  describe('with a length picked', () => {
    const ofLength = [
      priorSummary({
        session_name: 'Session 4',
        current_session_cm_id: null,
        applications_at_current_week: 60,
      }),
      priorSummary({
        session_name: 'Session 2a',
        current_session_cm_id: null,
        applications_at_current_week: 40,
      }),
    ]
    function showLength(over: Partial<VelocityResponse> = {}, rows = 1) {
      mockSession.durationParam = '2-week'
      const view = show({ prior_year_session_summaries: ofLength, ...over }, rows)
      return view
    }

    it('shows each session with no last year, and one total that compares as the cards do', () => {
      mockChart.priorSessionMap = new Map()
      showLength()
      expect(headers()).toEqual(['Session', 'Applications', 'Enrolled', 'Weeks Tracked'])
      expect(cells(1)).toEqual(['Session 2', '32', '30', '1'])
      expect(cells(2)).toEqual([
        'All 2-week sessions110 vs 97 in 2025 at Wk 1 · +13 · 2025 Final 150',
        '110',
        '100',
        '',
      ])
      expect(cardValue('2025 at Wk 1')).toBe('97')
      expect(cardValue('vs 2025')).toBe('+13')
      expect(cardValue('2025 Final')).toBe('150')
    })

    it('names last year’s sessions of the length, and never one as not offered or new', () => {
      showLength({}, 2)
      const lines = screen.getAllByText(/only the total compares/).map((p) => p.textContent)
      expect(lines).toHaveLength(2)
      expect(new Set(lines)).toEqual(
        new Set([
          'A session can change length from one year to the next, so only the total compares. 2025’s 2-week sessions: 2a (40), 4 (60).',
        ])
      )
      expect(document.body.textContent).not.toMatch(/Not offered|Added in|incl\. added/)
      expect(table().queryByText('new')).toBeNull()
    })

    it('the copy has the comparison the total row shows', async () => {
      Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } })
      showLength()
      fireEvent.click(table().getByRole('button', { name: /^copy/i }))
      await vi.waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalled())
      const tsv = vi.mocked(navigator.clipboard.writeText).mock.calls[0]![0]
      expect(tsv.split(/\r?\n/)).toEqual([
        'Session\tApplications\t2025 (Wk 1)\t2025 Final\tvs 2025\tEnrolled\tWeeks Tracked',
        'Session 2\t32\t\t\t\t30\t1',
        'All 2-week sessions\t110\t97\t150\t13\t100\t',
      ])
    })

    it('compares even when nobody has applied to a session of it yet', () => {
      showLength({}, 0)
      expect(cells(1)[0]).toMatch(/^All 2-week sessions110 vs 97 in 2025/)
      expect(screen.getAllByText(/only the total compares/)).toHaveLength(2)
    })

    it('names every compared year that ran none of it', () => {
      showLength({
        prior_years: [
          ...comparedData.prior_years.filter((py) => py.year !== 2024),
          { year: 2024, daily: [], weekly: [], length_not_run: true },
        ],
      })
      expect(table().getByText(/only the total compares/)).toHaveTextContent(
        /2a \(40\), 4 \(60\)\. No 2-week program in 2024\.$/
      )
    })

    it('the pace card is the one total', () => {
      showLength()
      const rows = [...document.querySelectorAll('[data-pace-row]')]
      expect(rows.map((r) => r.querySelector('b')?.textContent)).toEqual(['All 2-week sessions'])
      expect(rows[0]?.querySelector('small')?.textContent).toBe('110 vs 97')
    })

    it('a season that is over paces final against final', () => {
      showLength({ prior_basis: 'final' })
      expect(document.querySelector('[data-pace-row] small')?.textContent).toBe('110 vs 150')
    })

    it('says so when last year ran no session that long, with no gain from nothing', () => {
      showLength({
        prior_year_session_summaries: [],
        prior_years: [{ year: 2025, daily: [], weekly: [], length_not_run: true }],
      })
      expect(screen.getByText('No 2-week program in 2025.')).toBeInTheDocument()
      expect(cells(2)[0]).toBe('All 2-week sessions')
      expect(cardValue('vs 2025')).toBe('—')
      expect(document.querySelector('[data-pace-row]')).toBeNull()
    })
  })
})

describe('VelocityPage: a refresh that fails after the page is up', () => {
  it('keeps the charts under one line, and Try again refetches', () => {
    refresh.error = new Error('boom')
    try {
      render(<VelocityPage />)
      expect(screen.getByText(/The last refresh failed/)).toBeInTheDocument()
      expect(screen.queryByText(/Failed to load/)).toBeNull()
      expect(screen.getAllByTestId('responsive-container').length).toBeGreaterThan(0)
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
      expect(refresh.refetch).toHaveBeenCalledTimes(1)
    } finally {
      refresh.error = null
    }
  })
})
