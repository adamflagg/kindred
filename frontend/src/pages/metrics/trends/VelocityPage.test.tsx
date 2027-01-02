/**
 * Trends > Velocity as owner's pick A draws it (2026-12-26): one chart with the seasons beside it in a table that is its
 * key, its picker and its figures, then By session with the change as a bar, then week by week. The charts are stubs
 * here (`SeasonCharts.test.tsx` draws them): what they are given is the page's part.
 */

import { afterEach, describe, it, expect, vi } from 'vitest'
import type {
  PriorYearSessionSummary,
  VelocityCurve,
  VelocityResponse,
  WeeklyDataPoint,
} from '../../../types/velocity'
import type { SeasonChartRow } from '../../../kit/charts/seasonChartTypes'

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
  /** Several picked; with none, the one above. */
  several: null as number[] | null,
  sessions: [] as Array<{ cm_id: number; name: string }>,
}

vi.mock('../../../hooks/useMetricsSession', () => ({
  useMetricsSession: () => ({
    selectedSessionCmId: mockSession.selectedSessionCmId,
    pickedSessions: mockSession.several ?? mockSession.selectedSessionCmId,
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
  togglePriorYear: vi.fn(),
  handleGenderToggle: vi.fn(),
}

vi.mock('../../../hooks/useVelocityControls', () => ({
  useVelocityControls: () => ({
    splitByGender: mockControls.splitByGender,
    selectedPriorYears: mockControls.selectedPriorYears,
    genderBasis: 'field',
    setGenderBasis: vi.fn(),
    togglePriorYear: mockControls.togglePriorYear,
    handleGenderToggle: mockControls.handleGenderToggle,
    priorYearOptions: [2025, 2024, 2023],
  }),
}))

const mockState = { data: mockVelocityData, isPlaceholderData: false }

const refresh = vi.hoisted(() => ({ error: null as Error | null, refetch: vi.fn() }))
vi.mock('../../../hooks/useVelocity', () => ({
  useVelocity: () => ({
    data: mockState.data,
    isLoading: false,
    error: refresh.error,
    refetch: refresh.refetch,
    isPlaceholderData: mockState.isPlaceholderData,
  }),
}))

const mockChart = {
  comparisonYear: null as number | null,
  sortedBySession: [] as VelocityCurve[],
  priorSessionMap: new Map<number, PriorYearSessionSummary>(),
  priorWeekMap: null as Map<number, WeeklyDataPoint> | null,
  phaseLines: [] as Array<{ phase: string; label: string; weekNumber: number }>,
  daily: [{ day_offset: 0 }, { day_offset: 6 }] as SeasonChartRow[],
  weekly: [{ week_number: 1 }] as SeasonChartRow[],
}

vi.mock('../../../hooks/useVelocityChartData', () => ({
  useVelocityChartData: () => ({
    weeklyChartData: mockChart.weekly,
    dailyChartData: mockChart.daily,
    sortedBySession: mockChart.sortedBySession,
    phaseLines: mockChart.phaseLines,
    priorSessionMap: mockChart.priorSessionMap,
    priorWeekMap: mockChart.priorWeekMap,
    comparisonYear: mockChart.comparisonYear,
  }),
}))

vi.mock('../../../kit/charts/SeasonCharts', () => import('../../../test/seasonChartsStub'))

vi.mock('./phaseColors', () => ({
  PHASE_COLORS: { priority: 'hsl(270, 70%, 60%)', early: 'hsl(200, 70%, 50%)' } as Record<
    string,
    string
  >,
}))

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import VelocityPage from './VelocityPage'
import { setSessionNames } from '../../../utils/sessionNameBook'

const chart = () => screen.getByTestId('season-chart')
const controls = () =>
  within(document.querySelector<HTMLElement>('[data-tour="velocity-controls"]')!)
const seasons = () => within(document.querySelector<HTMLElement>('[data-tour="velocity-seasons"]')!)
const saysFirst = () =>
  document.querySelector('[data-tour="velocity-chart"] h3')?.firstChild?.textContent

/** A figure of the table beside the chart: the season's row, the column's heading. */
function figure(season: string, column: string): string | undefined {
  const table = seasons().getByRole('table')
  const at = within(table)
    .getAllByRole('columnheader')
    .findIndex((h) => h.textContent.replace(/\d$/, '') === column || h.textContent === column)
  const row = within(table).getByText(season).closest('tr')!
  return within(row).getAllByRole('cell')[at]?.textContent
}

const bySession = () => screen.getByRole('heading', { name: /^By session/ })
const ENROLLED = 'Enrolled'

function openView(name: string): void {
  fireEvent.click(controls().getByRole('button', { name }))
}

/** The page opens on Applications; these tests read the Enrolled view. */
function renderEnrolled() {
  const view = render(<VelocityPage />)
  openView(ENROLLED)
  return view
}

describe('VelocityPage chart remount on year change (#752)', () => {
  it('draws another season on a new chart, so no line of the last one stays', () => {
    const { rerender } = render(<VelocityPage />)
    const before = chart()
    mockCurrentYear.currentYear = 2025
    mockState.data = { ...mockVelocityData, year: 2025 }
    try {
      rerender(<VelocityPage />)
      expect(chart()).not.toBe(before)
    } finally {
      mockCurrentYear.currentYear = 2026
      mockState.data = mockVelocityData
    }
  })
})

describe('VelocityPage while another answer loads', () => {
  afterEach(() => {
    mockState.isPlaceholderData = false
  })

  it('keeps the chart and the zoom staff picked: its own controls start the wait', () => {
    const { rerender } = render(<VelocityPage />)
    fireEvent.click(controls().getByRole('button', { name: 'Week by week' }))
    fireEvent.click(within(chart()).getByRole('button', { name: 'drag 1 to 5' }))
    for (const loading of [true, false]) {
      mockState.isPlaceholderData = loading
      rerender(<VelocityPage />)
      expect(chart()).toHaveAttribute('data-kind', 'weekly')
      expect(chart()).toHaveAttribute('data-range', '1 5')
    }
  })
})

describe('VelocityPage when the prior year has no matching session', () => {
  it('keeps the ticked season in the table with dashes, never "null"', () => {
    mockControls.selectedPriorYears = [2025]
    try {
      render(<VelocityPage />)
      for (const column of ['That day', '2026 vs it', 'Cancelled', 'Final'])
        expect(figure('2025', column)).toBe('—')
      expect(seasons().getByRole('checkbox', { name: '2025' })).toBeChecked()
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

describe('VelocityPage compares with one year at the same point (#3209)', () => {
  afterEach(() => {
    mockControls.selectedPriorYears = []
    mockChart.comparisonYear = null
    mockChart.sortedBySession = []
    mockChart.priorSessionMap = new Map()
    mockState.data = mockVelocityData
  })

  it('every ticked season has the figures the boxes had for one, at the same registration day', () => {
    // Ticked 2024 and 2025; the response lists 2024 first.
    compareWith([2024, 2025], 2025)
    mockState.data = {
      ...comparedData,
      cancelled_to_date: 7,
      prior_year_cancelled_to_date: [
        { year: 2024, cancelled_at_current_week: 3, cancelled_final: 20 },
        { year: 2025, cancelled_at_current_week: 9, cancelled_final: 31 },
      ],
    }
    renderEnrolled()
    const row = (season: string) =>
      ['That day', '2026 vs it', 'Cancelled', 'Final'].map((column) => figure(season, column))
    expect(row('2026')).toEqual(['100', '', '7', ''])
    expect(row('2025')).toEqual(['95', '+5', '9', '130'])
    expect(row('2024')).toEqual(['55', '+45', '3', '70'])
  })

  it('says first how many, and against the one year every other "vs" compares with', () => {
    compareWith([2024, 2025], 2025)
    render(<VelocityPage />)
    expect(saysFirst()).toBe(
      '110 campers have applied, 13 more than 2025 on the same registration day'
    )
    openView(ENROLLED)
    expect(saysFirst()).toBe(
      '100 camper-sessions enrolled, 5 more than 2025 on the same registration day'
    )
  })

  it('each view says what it counts: campers once, or camper-sessions', () => {
    compareWith([2025], 2025)
    render(<VelocityPage />)
    const caption = () => seasons().getByRole('table').previousElementSibling?.textContent
    expect(caption()).toBe(
      'Campers who had applied by that day of each season. Cancelled is camper-sessions.'
    )
    openView('Week by week')
    expect(caption()).toBe('Campers who first applied in that week of each season')
    openView(ENROLLED)
    expect(caption()).toBe('Camper-sessions enrolled and cancelled in that week of each season')
    openView('Running total')
    expect(caption()).toBe('Camper-sessions enrolled on that day of each season')
  })

  it('By Session calls a camp session by the name staff gave it', () => {
    compareWith([2025], 2025)
    setSessionNames([
      {
        year: 2026,
        cm_id: 1,
        name: 'Session 1',
        session_type: 'main',
        parent_id: 0,
        short_name: 'First Session',
        tiny_name: '',
      },
    ])
    mockChart.sortedBySession = [sessionCurve(1, 'Session 1', 30), sessionCurve(2, 'Session 2', 30)]
    renderEnrolled()
    setSessionNames([])
    expect(screen.getAllByText('First Session').some((el) => el.closest('tr'))).toBe(true)
    expect(screen.queryByText('Session 1')).not.toBeInTheDocument()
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

  it('marks today on the chart while live: its day, or its week', () => {
    compareWith([2025], 2025)
    renderEnrolled()
    expect(chart()).toHaveAttribute('data-marks', 'Today 80')
    openView('Week by week')
    expect(chart()).toHaveAttribute('data-marks', 'Today 12')
  })

  it('marks no today once the season is over', () => {
    compareWith([2025], 2025)
    mockState.data = { ...comparedData, today_day_offset: null }
    renderEnrolled()
    expect(chart()).toHaveAttribute('data-marks', '')
  })

  it('calls this season final only once it is over, never before it opens (bug 192)', () => {
    compareWith([2025], 2025)
    mockState.data = { ...comparedData, today_day_offset: null, prior_basis: 'same_point' }
    const { unmount } = renderEnrolled()
    expect(figure('2026', 'Final')).toBe('')
    unmount()
    mockState.data = { ...comparedData, today_day_offset: null, prior_basis: 'final' }
    renderEnrolled()
    expect(figure('2026', 'Final')).toBe('100')
  })
})

describe('VelocityPage: the seasons beside the chart', () => {
  afterEach(() => {
    mockControls.selectedPriorYears = []
    mockControls.splitByGender = false
    mockControls.togglePriorYear.mockClear()
    mockControls.handleGenderToggle.mockClear()
    mockChart.comparisonYear = null
    mockChart.daily = [{ day_offset: 0 }, { day_offset: 6 }]
    mockChart.weekly = [{ week_number: 1 }]
    mockState.data = mockVelocityData
  })
  function show(over: Partial<VelocityResponse> = {}) {
    compareWith([2025], 2025)
    mockChart.daily = [
      { day_offset: 0, gross_enrolled: 40, gross_enrolled_2025: 30 },
      { day_offset: 6, gross_enrolled: 110, gross_enrolled_2025: 97 },
      { day_offset: 7, gross_enrolled: null, gross_enrolled_2025: 99 },
      { day_offset: 286, gross_enrolled: null, gross_enrolled_2025: 150 },
    ]
    mockState.data = {
      ...comparedData,
      today_day_offset: 6,
      prior_year_season_starts: { 2025: '2025-01-03' },
      ...over,
    }
    return render(<VelocityPage />)
  }

  it('reads the day the pointer is on, and today again when it leaves', () => {
    show()
    const title = () => seasons().getByRole('table').previousElementSibling?.previousElementSibling
    expect(title()).toHaveTextContent(/^Day 7, week 1, today$/)
    fireEvent.click(within(chart()).getByRole('button', { name: 'point at 0' }))
    expect(title()).toHaveTextContent(/^Day 1, week 1$/)
    expect(figure('2026', 'That day')).toBe('40')
    expect(figure('2025', '2026 vs it')).toBe('+10')
    expect(seasons().getByText('Jan 3')).toBeInTheDocument()
    fireEvent.click(within(chart()).getByRole('button', { name: 'point away' }))
    expect(figure('2026', 'That day')).toBe('110')
  })

  it('is where seasons are ticked: on by the row under them, off by their own box', () => {
    show()
    fireEvent.click(seasons().getByRole('checkbox', { name: '2024' }))
    expect(mockControls.togglePriorYear).toHaveBeenLastCalledWith(2024)
    fireEvent.click(seasons().getByRole('checkbox', { name: '2025' }))
    expect(mockControls.togglePriorYear).toHaveBeenLastCalledWith(2025)
  })

  it('by gender one other season is the most, and it says so', () => {
    mockControls.splitByGender = true
    show()
    expect(seasons().getByRole('checkbox', { name: '2024' })).toBeDisabled()
    expect(seasons().getByText(/Limited to 1 prior year/)).toBeInTheDocument()
  })

  it('shows this season alone with nothing ticked, and a way to add one', () => {
    show()
    mockControls.selectedPriorYears = []
    mockChart.comparisonYear = null
    openView(ENROLLED)
    expect(figure('2026', 'That day')).toBe('100')
    expect(seasons().getAllByRole('checkbox')).toHaveLength(3)
  })

  it('says when the two seasons opened on different days, and rings it on the line', () => {
    mockChart.daily = []
    show({
      phase_markers: [
        { phase: 'open', date: '2026-01-15', label: 'Open Registration', week_number: 3 },
      ],
      prior_year_phase_markers: {
        2025: [{ phase: 'open', date: '2025-01-10', label: 'Open Registration', week_number: 2 }],
      },
    })
    expect(chart()).toHaveAttribute('data-marks', 'Open to all 14, Today 6')
    expect(chart()).toHaveAttribute('data-rings', '2025 opens to all, day 8')
    expect(seasons().getByText('Different calendars.').parentElement).toHaveTextContent(
      '2026 opened to all 7 days later than 2025'
    )
    // The ring is explained where the calendars are, on the view that has rings
    const note = () => seasons().queryByText(/marks the day an earlier season opened to all/)
    expect(note()).toBeVisible()
    openView('Ahead or behind')
    expect(seasons().getByText('Different calendars.')).toBeVisible()
    expect(note()).toBeNull()
    openView('Week by week')
    expect(seasons().queryByText('Different calendars.')).toBeNull()
  })

  it('explains the rings of the other seasons when the compared one opened on the same day', () => {
    const open = (date: string) => ({ phase: 'open', date, label: 'Open', week_number: 1 })
    show({
      phase_markers: [open('2026-01-15')],
      prior_year_season_starts: { 2025: '2025-01-03', 2024: '2024-01-03' },
      prior_year_phase_markers: { 2025: [open('2025-01-17')], 2024: [open('2024-01-10')] },
    })
    // The page's own chart rows are mocked: the older season is on its line
    mockChart.daily = mockChart.daily.map((row) => ({ ...row, gross_enrolled_2024: 50 }))
    mockControls.selectedPriorYears = [2025, 2024]
    mockState.data = {
      ...mockState.data,
      prior_years: [
        ...mockState.data.prior_years,
        { ...mockState.data.prior_years[0]!, year: 2024 },
      ],
    }
    openView(ENROLLED)
    openView('Applications')
    expect(chart()).toHaveAttribute('data-rings', '2024 opens to all, day 8')
    expect(seasons().getByText('Different calendars.').parentElement).toHaveTextContent(
      /^Different calendars\. marks the day an earlier season opened to all/
    )
  })

  it('split by gender, keeps the room at the lines’ ends when there is no gender to draw', () => {
    // Nobody has applied yet: the answer has no identity to draw
    mockControls.splitByGender = true
    show({ gender_basis: 'identity', by_gender: [], prior_year_by_gender: [] })
    expect(chart()).toHaveAttribute('data-lines', '')
    expect(chart()).toHaveAttribute('data-end-room', '32')
  })

  it('"Ahead or behind" is there while a season is compared', () => {
    show()
    openView('Ahead or behind')
    expect(chart()).toHaveAttribute('data-kind', 'gap')
    expect(screen.getByText(/The line at 0 is 2025 on the same registration day/)).toBeVisible()
    expect(figure('2025', '2026 vs it')).toBe('+13')
    // Its season taken off: back to the running total
    mockControls.selectedPriorYears = []
    mockChart.comparisonYear = null
    openView(ENROLLED)
    expect(chart()).toHaveAttribute('data-kind', 'total')
    expect(controls().queryByRole('button', { name: 'Ahead or behind' })).toBeNull()
  })

  describe('"Ahead or behind" with nothing to compare with', () => {
    const opened = (date: string) => ({ phase: 'open', date, label: 'Open', week_number: 2 })
    function showNone(season: Partial<VelocityResponse['prior_years'][number]> = {}) {
      const page = show({
        phase_markers: [opened('2026-01-15')],
        prior_year_phase_markers: { 2025: [opened('2025-01-10')] },
        prior_years: [{ year: 2025, daily: [], weekly: [], ...season }],
      })
      openView('Ahead or behind')
      return page
    }
    const card = () => document.querySelector<HTMLElement>('[data-tour="velocity-chart"]')!
    const says = () => card().querySelector('[data-kit-state="empty"]')?.textContent

    afterEach(() => {
      mockSession.durationParam = undefined
    })

    it('says that the compared season ran none of the picked length, in place of an empty chart', () => {
      mockSession.durationParam = '2-week'
      showNone({ length_not_run: true })
      expect(says()).toBe('No 2-week program in 2025.')
      expect(screen.queryByTestId('season-chart')).toBeNull()
      expect(card()).not.toHaveTextContent(/The line at 0|not like for like/)
      expect(controls().queryByText('Drag across to zoom')).toBeNull()
      // The other views have this season to draw
      openView('Running total')
      expect(chart()).toHaveAttribute('data-kind', 'total')
      expect(says()).toBeUndefined()
      expect(controls().getByText('Drag across to zoom')).toBeVisible()
    })

    it('says so in the same words when only a teen program ran that length', () => {
      mockSession.durationParam = '2-week'
      showNone({ length_not_run: true, length_teens_only: true })
      expect(says()).toBe('No camp session of 2 weeks in 2025.')
    })

    it('says so when that season has no records at all', () => {
      showNone()
      expect(says()).toBe('No historical data available for 2025.')
      expect(screen.queryByTestId('season-chart')).toBeNull()
    })

    it('shows no zoom over it, and has it again on the running total', () => {
      mockSession.durationParam = '2-week'
      showNone({ length_not_run: true })
      openView('Running total')
      fireEvent.click(within(chart()).getByRole('button', { name: 'drag 1 to 5' }))
      openView('Ahead or behind')
      expect(says()).toBe('No 2-week program in 2025.')
      expect(controls().queryByRole('button', { name: 'Undo zoom' })).toBeNull()
      expect(controls().queryByText(/Jan 2 to Jan 6/)).toBeNull()
      openView('Running total')
      expect(controls().getByRole('button', { name: 'Undo zoom' })).toBeVisible()
    })

    it('keeps the words of the length the answer is for while the next length loads', () => {
      mockSession.durationParam = '2-week'
      const { rerender } = showNone({ length_not_run: true })
      const pick = (length: string | undefined, loading: boolean) => {
        mockSession.durationParam = length
        mockState.isPlaceholderData = loading
        rerender(<VelocityPage />)
      }
      try {
        pick('3-week', true)
        expect(says()).toBe('No 2-week program in 2025.')
        pick(undefined, true)
        expect(says()).toBe('No 2-week program in 2025.')
        pick('3-week', false)
        expect(says()).toBe('No 3-week program in 2025.')
      } finally {
        mockState.isPlaceholderData = false
      }
    })

    it('gives the tour no "Ahead or behind" to tell of', () => {
      const stop = () => document.querySelector('[data-tour="velocity-chart-gap"]')
      show()
      expect(stop()).not.toBeNull()
      cleanup()
      showNone()
      expect(stop()).toBeNull()
    })
  })

  it('opens on the weeks so far; a drag says what it shows and is undone', () => {
    show()
    expect(chart()).toHaveAttribute('data-range', '0 20')
    fireEvent.click(within(chart()).getByRole('button', { name: 'drag 1 to 5' }))
    expect(chart()).toHaveAttribute('data-range', '1 5')
    expect(controls().getByText('Jan 2 to Jan 6, axis not from 0')).toBeInTheDocument()
    fireEvent.click(controls().getByRole('button', { name: 'Undo zoom' }))
    expect(chart()).toHaveAttribute('data-range', '0 20')
    fireEvent.click(controls().getByRole('button', { name: 'Whole season' }))
    expect(chart()).toHaveAttribute('data-range', '0 286')
  })

  it('a zoom goes when the count or the chart changes', () => {
    show()
    fireEvent.click(within(chart()).getByRole('button', { name: 'drag 1 to 5' }))
    openView(ENROLLED)
    expect(chart()).toHaveAttribute('data-range', '0 20')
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

  it('the week in progress compares at the same day, as the seasons table does', () => {
    showWeeks()
    expect(cells('Wk 2').slice(-2)).toEqual(['105', '▲ +15'])
    expect(figure('2025', '2026 vs it')).toBe('+15')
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
          enrolled: 1350,
          gross_enrolled: 1400,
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
        weekly: [wk({ enrolled: 1600, gross_enrolled: 1650, delta: -56 })],
        at_current_point: 1600,
      },
    ],
  }

  afterEach(() => {
    mockControls.selectedPriorYears = []
    mockChart.comparisonYear = null
    mockChart.priorWeekMap = null
    mockState.data = mockVelocityData
  })

  it('separates the counts and writes the change with a true minus', () => {
    mockControls.selectedPriorYears = [2025]
    mockChart.comparisonYear = 2025
    mockState.data = bigData
    renderEnrolled()
    expect(figure('2026', 'That day')).toBe('1,350')
    expect(figure('2025', 'That day')).toBe('1,600')
    expect(figure('2025', '2026 vs it')).toBe('−250')
    expect(figure('2025', 'Final')).toBe('1,600')
    expect(saysFirst()).toMatch(/^1,350 camper-sessions enrolled, 250 fewer than 2025/)
  })

  it('writes the weekly delta table counts with separators and true minus signs', () => {
    mockControls.selectedPriorYears = [2025]
    mockChart.comparisonYear = 2025
    mockChart.priorWeekMap = new Map([
      [1, wk({ enrolled: 1600, gross_enrolled: 1650, delta: -56 })],
    ])
    mockState.data = bigData
    renderEnrolled()
    const row = screen.getByText('+1,234').closest('tr')!
    expect(
      within(row)
        .getAllByRole('cell')
        .map((c) => c.textContent)
    ).toEqual(expect.arrayContaining(['+1,234', '2,345', '−1,200', '1,350', '1,600', '▼ −250']))
  })
})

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

  it('opens on everyone who applied', () => {
    show()
    expect(figure('2026', 'That day')).toBe('110')
    expect(figure('2025', 'That day')).toBe('97')
    expect(figure('2025', '2026 vs it')).toBe('+13')
    expect(figure('2025', 'Final')).toBe('150')
    // By session: now, at the same day, final, vs
    expect(rowOf('Session 1').slice(1, 5)).toEqual(['32', '26', '44', '+6'])
    expect(rowOf('Jan 5').slice(-2)).toEqual(['97', '▲ +13'])
  })

  it('Enrolled moves every one of them', () => {
    show()
    openView(ENROLLED)
    expect(figure('2026', 'That day')).toBe('100')
    expect(figure('2025', 'That day')).toBe('95')
    expect(figure('2025', 'Final')).toBe('130')
    expect(rowOf('Session 1').slice(1, 5)).toEqual(['30', '25', '40', '+5'])
    expect(rowOf('Jan 5').slice(-2)).toEqual(['95', '▲ +5'])
  })

  it('the tables under the chart do not change with how it is drawn', () => {
    show()
    openView('Week by week')
    expect(rowOf('Session 1').slice(1, 5)).toEqual(['32', '26', '44', '+6'])
    expect(saysFirst()).toMatch(/^110 campers have applied, 13 more/)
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
    const mark = () => document.querySelector('[data-tour="velocity-chart"] h3 sup')
    expect(
      screen.getByText(/^Applications: everyone who applied, each camper once/)
    ).toHaveTextContent(/waitlisted.*not approved yet/)
    expect(screen.getByText(/^Enrolled: camper-sessions with a confirmed spot/)).toHaveTextContent(
      /A camper in two sessions counts twice/
    )
    expect(mark()).toHaveTextContent('1')
    expect(seasons().getByRole('columnheader', { name: /^Cancelled/ })).toHaveTextContent(
      'Cancelled2'
    )
    openView(ENROLLED)
    expect(mark()).toHaveTextContent('2')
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
      within(
        screen.getByRole('heading', { name: 'Week by week' }).closest<HTMLElement>('.card-lodge')!
      )
        .getAllByRole('columnheader')
        .map((h) => h.textContent)
    const drawn = () => chart().getAttribute('data-lines')?.split(' ')

    it("Week by week's title stands on the edge of the page's other cards, 16px in", () => {
      weeks()
      render(<VelocityPage />)
      const title = screen.getByRole('heading', { name: 'Week by week' })
      expect(title.parentElement).toHaveClass('px-4')
    })

    it('Applications: new is applications, and nothing is taken off', () => {
      weeks()
      render(<VelocityPage />)
      openView('Week by week')
      expect(heads()).toEqual([
        'Week',
        'New',
        'Applications',
        '2025 applications, same week',
        'vs 2025',
      ])
      expect(rowOf('Jan 5').slice(1, 3)).toEqual(['+60', '60'])
      expect(drawn()).toEqual(['weekly_new', 'weekly_new_2025'])
      expect(chart()).toHaveAttribute('data-cancelled', '')
    })

    it('Enrolled: new is newly enrolled, with cancellations taken off', () => {
      weeks()
      renderEnrolled()
      openView('Week by week')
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
      expect(drawn()).toEqual(['weekly_enrolled', 'weekly_enrolled_2025'])
      expect(chart()).toHaveAttribute('data-cancelled', 'weekly_cancelled weekly_cancelled_2025')
    })

    it.each([
      ['Applications', () => render(<VelocityPage />), 1],
      ['Enrolled', renderEnrolled, 3],
    ] as const)(
      'Week by week in %s is black; only the change against last year has a colour (451 a)',
      (_, open, figures) => {
        weeks()
        open()
        openView('Week by week')
        const row = screen.getByText('Jan 5').closest('tr')!
        const cells = [...row.querySelectorAll('td')]
        for (const cell of cells.slice(1, 1 + figures))
          expect(cell.innerHTML).not.toMatch(/text-(red|emerald|green|forest|destructive|success)/)
        expect(cells.at(-1)!.innerHTML).toMatch(/text-(forest|red|muted)/)
      }
    )
  })

  it('an opening date compares with the same day like any other', () => {
    compareWith([2025], 2025)
    mockState.data = { ...comparedData, today_day_offset: 0, current_day_offset: 0 }
    render(<VelocityPage />)
    expect(figure('2025', '2026 vs it')).toBe('+13')
  })
})

describe('VelocityPage: By session shows who is ahead (PR 12, rulings #92 to #102)', () => {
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

  const card = () => bySession().closest('.card-lodge') as HTMLElement
  const cellOf = (name: string) =>
    within(within(card()).getByText(name).closest('tr')!).getAllByRole('cell')[4]!
  const bars = () =>
    [...card().querySelectorAll<HTMLElement>('[data-pace-bar]')].map((bar) => [
      bar.closest('tr')?.firstElementChild?.textContent,
      bar.style.width,
    ])

  it('draws each change as a bar to one scale, and none for a level session (#93, #94)', () => {
    usePace('same_point')
    renderEnrolled()
    // Session 2 is 8 behind, the largest, so half the track; Session 3 is 1 behind, level; Session 4 is new
    expect(bars()).toEqual([
      ['Session 1', '31.25%'],
      ['Session 2', '50%'],
    ])
    expect(cellOf('Session 2')).toHaveTextContent('−8')
    expect(cellOf('Session 3')).toHaveTextContent('−1')
    expect(cellOf('Session 4')).toHaveTextContent('new')
  })

  it('a click on "vs 2025" puts the most behind first, a second one the most ahead', () => {
    usePace('same_point')
    renderEnrolled()
    const order = () =>
      within(card())
        .getAllByRole('row')
        .slice(1)
        .map((row) => row.firstElementChild?.textContent)
    const heading = within(card()).getByRole('button', { name: /^vs 2025/ })
    fireEvent.click(heading)
    expect(order()).toEqual(['Session 2', 'Session 3', 'Session 1', 'Session 4'])
    fireEvent.click(heading)
    // A new session has no change, so it stays last
    expect(order()).toEqual(['Session 1', 'Session 3', 'Session 2', 'Session 4'])
  })

  it('counts them beside its heading, and says what level and new are', () => {
    usePace('same_point')
    renderEnrolled()
    expect(bySession()).toHaveTextContent('By session, against 2025')
    expect(bySession().nextElementSibling).toHaveTextContent('1 behind1 level1 ahead1 new')
    expect(within(card()).getByText(/^Both on the same registration day\./)).toHaveTextContent(
      'Both on the same registration day. Level: within 2 campers of 2025, no bar. New: didn’t run in 2025. Bars share one scale: the largest change here, at least 5.'
    )
  })

  it('a season that is over compares final with final (#98)', () => {
    usePace('final')
    renderEnrolled()
    expect(within(card()).getByText(/^Both seasons’ final counts\./)).toBeInTheDocument()
    // 12 now against the 15 it ended on, not the 20 of the same day
    expect(cellOf('Session 2')).toHaveTextContent('−3')
  })

  it('the copy has the change the page shows', async () => {
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } })
    usePace('final')
    renderEnrolled()
    fireEvent.click(within(card()).getByRole('button', { name: /^copy/i }))
    await vi.waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalled())
    const rows = vi
      .mocked(navigator.clipboard.writeText)
      .mock.calls[0]![0].split(/\r?\n/)
      .map((l) => l.split('\t')[4])
    expect(rows.slice(0, 3)).toEqual(['vs 2025', '-10', '-3'])
  })

  it("draws no bars and says why when the season's dates could not be read (MG-8)", () => {
    usePace('unavailable', 'season_dates_unreadable')
    renderEnrolled()
    expect(bars()).toEqual([])
    expect(card()).toHaveTextContent("No comparison: 2026's registration dates couldn't be read.")
    expect(card()).not.toHaveTextContent(/behind|Level:/)
  })

  it('says when the season has no registration dates set (MG-8)', () => {
    usePace('unavailable', 'no_registration_anchor')
    renderEnrolled()
    expect(card()).toHaveTextContent('No comparison: 2026 has no registration dates set.')
  })

  it('says no such thing while the season is live', () => {
    usePace('same_point')
    renderEnrolled()
    expect(screen.queryByText(/No comparison/)).not.toBeInTheDocument()
  })

  it('lists only a session with nothing to be added to as not offered (#96)', () => {
    usePace('same_point')
    renderEnrolled()
    expect(screen.getByText(/^Not offered in 2026/)).toHaveTextContent(
      'Not offered in 2026, so not compared: Session 5 (9 in 2025).'
    )
  })

  it('compares nothing without a comparison year', () => {
    usePace('same_point')
    mockChart.comparisonYear = null
    mockControls.selectedPriorYears = []
    renderEnrolled()
    expect(bySession().textContent).toBe('By session')
    expect(bars()).toEqual([])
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
    mockSession.several = null
    mockSession.sessions = []
    mockChart.comparisonYear = null
    mockChart.sortedBySession = []
    mockChart.priorSessionMap = new Map()
    mockState.data = mockVelocityData
  })

  const table = () => within(bySession().closest('.card-lodge') as HTMLElement)
  const headers = () =>
    table()
      .getAllByRole('columnheader')
      .map((th) => th.textContent)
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
    ])
    expect(cells(1)).toEqual(['Session 2', '32', '44', '74', '−12', '30'])
  })

  it('Enrolled: the first figure is already Enrolled, so there is one', () => {
    show()
    openView(ENROLLED)
    expect(headers().filter((h) => h === ENROLLED)).toHaveLength(1)
    expect(headers().indexOf(ENROLLED)).toBe(1)
    expect(cells(1)).toEqual(['Session 2', '30', '33', '48', '−3'])
  })

  it('split by gender, Enrolled is one total after the comparison', () => {
    mockControls.splitByGender = true
    show()
    expect(headers().slice(-3)).toEqual(['2025 Final', 'vs 2025', 'Enrolled'])
    expect(headers().filter((h) => h === ENROLLED)).toHaveLength(1)
  })

  it('with no year to compare with, Enrolled still shows', () => {
    show()
    mockControls.selectedPriorYears = []
    mockChart.comparisonYear = null
    openView(ENROLLED)
    openView('Applications')
    expect(headers()).toEqual(['Session', 'Applications', 'Enrolled'])
  })

  it('the copy carries Enrolled, the summed figures and the weeks tracked, which the page leaves out', async () => {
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

  it('names the sessions added in under the table, once, in the view’s count', () => {
    show()
    const lines = () => screen.getAllByText(/^To compare fairly,/).map((p) => p.textContent)
    const applied =
      'To compare fairly, 2025’s Session 2 also counts Session 2a (14) and Starter Camp 2 (10). They ran during the same dates and aren’t offered in 2026.'
    expect(lines()).toEqual([applied])
    openView(ENROLLED)
    expect(lines()[0]).toBe(
      'To compare fairly, 2025’s Session 2 also counts Session 2a (10) and Starter Camp 2 (5). They ran during the same dates and aren’t offered in 2026.'
    )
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

  it('one session picked has no By session, so the seasons table says what last year adds in', () => {
    show({}, 1)
    expect(screen.queryByRole('heading', { name: /^By session/ })).toBeNull()
    expect(screen.getByText(/^Applications: everyone who applied/).textContent).not.toMatch(
      /Enrolled there/
    )
    expect(seasons().getByText(/^To compare fairly,/)).toHaveTextContent('Session 2a (14)')
  })

  it('a picked session nobody has applied to yet still says what last year adds in', () => {
    mockSession.selectedSessionCmId = 2
    mockSession.sessions = [{ cm_id: 2, name: 'Session 2' }]
    show({ prior_year_session_summaries: [two] }, 0)
    expect(screen.getByText(/^To compare fairly,/)).toHaveTextContent(
      'To compare fairly, 2025’s Session 2 also counts Session 2a (14) and Starter Camp 2 (10). They ran during the same dates and aren’t offered in 2026.'
    )
  })

  it('says it too of one of several picked that nobody has applied to yet (#3513)', () => {
    mockSession.several = [1, 2]
    mockSession.sessions = [
      { cm_id: 1, name: 'Session 1' },
      { cm_id: 2, name: 'Session 2' },
    ]
    show()
    mockChart.sortedBySession = [sessionCurve(1, 'Session 1', 20)]
    cleanup()
    render(<VelocityPage />)
    expect(screen.getByText(/^To compare fairly,/)).toHaveTextContent('Session 2a (14)')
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

    it('shows each session with no last year, and one total that compares as the seasons do', () => {
      mockChart.priorSessionMap = new Map()
      showLength()
      expect(headers()).toEqual(['Session', 'Applications', 'Enrolled'])
      expect(cells(1)).toEqual(['Session 2', '32', '30'])
      expect(cells(2)).toEqual([
        'All 2-week sessions110 vs 97 in 2025 at Wk 1 · +13 · 2025 Final 150',
        '110',
        '100',
      ])
      expect(figure('2025', 'That day')).toBe('97')
      expect(figure('2025', '2026 vs it')).toBe('+13')
      expect(figure('2025', 'Final')).toBe('150')
    })

    it('names last year’s sessions of the length, and never one as not offered or new', () => {
      showLength({}, 2)
      const lines = screen.getAllByText(/only the total compares/).map((p) => p.textContent)
      expect(lines).toEqual([
        'A session can change length from one year to the next, so only the total compares. 2025’s 2-week sessions: 2a (40), 4 (60).',
      ])
      expect(document.body.textContent).not.toMatch(/Not offered|New:/)
      // No session compares, so the heading names no year and counts nobody ahead
      expect(bySession().textContent).toBe('By session')
      expect(bySession().nextElementSibling).toBeNull()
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
      expect(screen.getAllByText(/only the total compares/)).toHaveLength(1)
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

    it('says so when last year ran no session that long, with no gain from nothing', () => {
      showLength({
        prior_year_session_summaries: [],
        prior_years: [{ year: 2025, daily: [], weekly: [], length_not_run: true }],
      })
      expect(screen.getByText('No 2-week program in 2025.')).toBeInTheDocument()
      expect(cells(2)[0]).toBe('All 2-week sessions')
      expect(figure('2025', '2026 vs it')).toBe('—')
    })
  })
})

describe('VelocityPage: a refresh that fails after the page is up', () => {
  it('keeps the chart under one line, and Try again refetches', () => {
    refresh.error = new Error('boom')
    try {
      render(<VelocityPage />)
      expect(screen.getByText(/The last refresh failed/)).toBeInTheDocument()
      expect(screen.queryByText(/Failed to load/)).toBeNull()
      expect(chart()).toBeInTheDocument()
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
      expect(refresh.refetch).toHaveBeenCalledTimes(1)
    } finally {
      refresh.error = null
    }
  })
})
