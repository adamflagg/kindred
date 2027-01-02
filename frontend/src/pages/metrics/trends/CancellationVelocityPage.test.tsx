/**
 * Trends > Cancellations in Velocity's shape (owner, 2026-12-26, 204): one chart with the seasons beside it, then
 * Cancellations by session with the change as a bar, then the weeks. The charts are stubs here: what they are given is
 * the page's part. The figures are the ones the page always read.
 */

import { afterEach, describe, it, expect, vi } from 'vitest'
import type {
  PriorYearCancelledSummary,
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
  several: null as number[] | null,
  sessions: [] as Array<{ cm_id: number; name: string }>,
}

vi.mock('../../../hooks/useMetricsSession', () => ({
  useMetricsSession: () => ({
    selectedSessionCmId: null,
    pickedSessions: mockSession.several,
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
  implicitDefaultPrior: null as number | null,
  droppedDefaultPrior: null as number | null,
  togglePriorYear: vi.fn(),
  handleGenderToggle: vi.fn(),
  dropDefaultPrior: vi.fn((year: number) => {
    mockControls.selectedPriorYears = []
    mockControls.implicitDefaultPrior = null
    mockControls.droppedDefaultPrior = year
  }),
}

vi.mock('../../../hooks/useVelocityControls', () => ({
  useVelocityControls: () => ({
    splitByGender: mockControls.splitByGender,
    selectedPriorYears: mockControls.selectedPriorYears,
    implicitDefaultPrior: mockControls.implicitDefaultPrior,
    droppedDefaultPrior: mockControls.droppedDefaultPrior,
    dropDefaultPrior: mockControls.dropDefaultPrior,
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
  daily: [{ day_offset: 0 }, { day_offset: 20 }] as SeasonChartRow[],
  weekly: [{ week_number: 1 }, { week_number: 2 }] as SeasonChartRow[],
  sortedBySession: [] as VelocityCurve[],
  priorSessionMap: new Map<number, PriorYearSessionSummary>(),
  priorWeekMap: null as Map<number, WeeklyDataPoint> | null,
}

vi.mock('../../../hooks/useVelocityChartData', () => ({
  useVelocityChartData: () => ({
    weeklyChartData: mockChart.weekly,
    dailyChartData: mockChart.daily,
    sortedBySession: mockChart.sortedBySession,
    priorSessionMap: mockChart.priorSessionMap,
    priorWeekMap: mockChart.priorWeekMap,
    comparisonYear: mockChart.comparisonYear,
  }),
}))

vi.mock('../../../kit/charts/SeasonCharts', () => import('../../../test/seasonChartsStub'))

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import CancellationVelocityPage from './CancellationVelocityPage'
import { setSessionNames } from '../../../utils/sessionNameBook'

const part = (tour: string) =>
  document.querySelector<HTMLElement>(`[data-tour="cancel-velocity-${tour}"]`)!
const chart = () => screen.getByTestId('season-chart')
const controls = () => within(part('controls'))
const seasons = () => within(part('seasons'))
const saysFirst = () => part('chart').querySelector('h3')?.firstChild?.textContent

/** A figure of the table beside the chart: the season's row, the column's heading. */
function figure(season: string, column: string): string | undefined {
  const table = seasons().getByRole('table')
  const heads = within(table).getAllByRole('columnheader')
  const at = heads.findIndex((h) => h.textContent === column)
  const row = within(table).getByText(season).closest('tr')!
  return within(row).getAllByRole('cell')[at]?.textContent
}

describe('CancellationVelocityPage when the prior year has no matching session', () => {
  it('keeps the ticked season in the table with dashes, never "null"', () => {
    mockControls.selectedPriorYears = [2025]
    try {
      render(<CancellationVelocityPage />)
      for (const column of ['That day', '2026 vs it', 'Final'])
        expect(figure('2025', column)).toBe('—')
      expect(seasons().getByRole('checkbox', { name: '2025' })).toBeChecked()
      expect(document.body.textContent).not.toMatch(/null/)
    } finally {
      mockControls.selectedPriorYears = []
    }
  })
})

describe('CancellationVelocityPage with nothing to draw', () => {
  afterEach(() => {
    mockState.isPlaceholderData = false
  })

  it("does not say it of the new season while the last one's answer is still on screen", () => {
    mockState.data = { ...nothing, prior_unavailable_reason: 'no_registration_anchor' }
    mockState.isPlaceholderData = true
    render(<CancellationVelocityPage />)
    expect(screen.queryByText(/no cancellations to show/i)).toBeNull()
    expect(screen.getByText('Loading cancellation data...')).toBeInTheDocument()
  })

  const nothing = {
    ...mockVelocityData,
    combined: { ...mockVelocityData.combined, weekly: [] },
  }
  afterEach(() => {
    mockState.data = mockVelocityData
  })

  it('says there is nothing to show without claiming nobody has registered', () => {
    mockState.data = nothing
    render(<CancellationVelocityPage />)
    expect(screen.getByText('No cancellations to show for 2026 yet.')).toBeInTheDocument()
  })

  it('says so when the season has no registration dates', () => {
    mockState.data = { ...nothing, prior_unavailable_reason: 'no_registration_anchor' }
    render(<CancellationVelocityPage />)
    expect(
      screen.getByText('2026 has no registration dates set, so there are no cancellations to show.')
    ).toBeInTheDocument()
  })
})

describe('CancellationVelocityPage zoom', () => {
  it('keeps the zoom when the split by gender redraws the same days', () => {
    const { rerender } = render(<CancellationVelocityPage />)
    fireEvent.click(within(chart()).getByRole('button', { name: 'drag 1 to 5' }))
    mockControls.splitByGender = true
    try {
      rerender(<CancellationVelocityPage />)
      expect(chart()).toHaveAttribute('data-range', '1 5')
    } finally {
      mockControls.splitByGender = false
    }
  })
})

// ---------------------------------------------------------------------------
// #3209: one comparison year, no curve fallback, coverage pill, TODAY, legend
// ---------------------------------------------------------------------------

function wk(overrides: Partial<WeeklyDataPoint> = {}): WeeklyDataPoint {
  return { ...mockWeeklyPoint, ...overrides }
}

function cancelledSummary(
  overrides: Partial<PriorYearCancelledSummary>
): PriorYearCancelledSummary {
  return {
    year: 2025,
    cancelled_at_current_week: 60,
    cancelled_final: 140,
    has_cancellation_data: true,
    ...overrides,
  }
}

/** 2026 has 100 cancelled at Wk 1; the 2025 curve ends at 7 (a stand-in the table must not use at rest). */
const comparedData: VelocityResponse = {
  ...mockVelocityData,
  today_day_offset: 20,
  prior_years: [
    { year: 2025, daily: [], weekly: [wk({ enrolled: 3 }), wk({ week_number: 2, enrolled: 7 })] },
  ],
  prior_year_cancelled_to_date: [cancelledSummary({})],
}

function serveComparison(data: VelocityResponse = comparedData) {
  mockControls.selectedPriorYears = [2025]
  mockChart.comparisonYear = data.prior_years.some((py) => py.year === 2025) ? 2025 : null
  mockState.data = data
}

describe('CancellationVelocityPage compares with one year at the same point (#3209)', () => {
  afterEach(() => {
    mockControls.selectedPriorYears = []
    mockChart.comparisonYear = null
    mockChart.sortedBySession = []
    mockChart.priorSessionMap = new Map()
    mockState.data = mockVelocityData
  })

  it('the season reads the cancelled summary for the comparison year', () => {
    serveComparison()
    render(<CancellationVelocityPage />)
    expect(figure('2025', 'That day')).toBe('60')
    expect(figure('2025', '2026 vs it')).toBe('+40')
    expect(figure('2025', 'Final')).toBe('140')
  })

  it('shows "—" rather than falling back to the curve when the summary has no value', () => {
    serveComparison({
      ...comparedData,
      prior_year_cancelled_to_date: [
        cancelledSummary({ cancelled_at_current_week: null, cancelled_final: null }),
      ],
    })
    render(<CancellationVelocityPage />)
    expect(figure('2025', 'That day')).toBe('—')
    expect(figure('2025', '2026 vs it')).toBe('—')
    expect(figure('2025', 'Final')).toMatch(/^—/)
  })

  it('marks a year with no records at all, where its date would be', () => {
    // Its curve is empty, so the response may omit it from prior_years.
    serveComparison({
      ...comparedData,
      prior_years: [],
      prior_year_cancelled_to_date: [
        cancelledSummary({
          cancelled_at_current_week: null,
          cancelled_final: null,
          has_cancellation_data: false,
        }),
      ],
    })
    render(<CancellationVelocityPage />)
    expect(figure('2025', 'Final')).toBe('—')
    const row = seasons().getByText('2025').closest('tr')!
    expect(within(row).getByText('no history')).toBeInTheDocument()
  })

  it('does not name a source for each week: every week is counted the same way', () => {
    serveComparison()
    render(<CancellationVelocityPage />)
    expect(screen.queryByRole('columnheader', { name: 'Source' })).toBeNull()
  })

  it('By Session calls a camp session by the name staff gave it', () => {
    serveComparison()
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
    mockChart.sortedBySession = [
      {
        year: 2026,
        session_cm_id: 1,
        session_name: 'Session 1',
        gender: null,
        daily: [],
        weekly: [wk({ enrolled: 9 })],
      },
      {
        year: 2026,
        session_cm_id: 2,
        session_name: 'Session 2',
        gender: null,
        daily: [],
        weekly: [wk({ enrolled: 9 })],
      },
    ]
    render(<CancellationVelocityPage />)
    setSessionNames([])
    expect(screen.getAllByText('First Session').some((el) => el.closest('tr'))).toBe(true)
    expect(screen.queryByText('Session 1')).not.toBeInTheDocument()
  })

  it('By Session names the year and compares with the prior same point', () => {
    serveComparison()
    mockChart.sortedBySession = [
      {
        year: 2026,
        session_cm_id: 1,
        session_name: 'Session 1',
        gender: null,
        daily: [],
        weekly: [wk({ enrolled: 9 })],
      },
      {
        year: 2026,
        session_cm_id: 2,
        session_name: 'Session 2',
        gender: null,
        daily: [],
        weekly: [wk({ enrolled: 4 })],
      },
    ]
    mockChart.priorSessionMap = new Map([
      [
        1,
        {
          year: 2025,
          session_name: 'Session 1',
          session_cm_id: 500,
          current_session_cm_id: 1,
          enrolled_at_current_week: 6,
          final_enrolled: 15,
        },
      ],
    ])
    render(<CancellationVelocityPage />)

    expect(screen.getByRole('columnheader', { name: '2025 (Wk 1)' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: '2025 Final' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'vs 2025' })).toBeInTheDocument()

    const matched = screen.getByText('Session 1').closest('tr')!
    expect(within(matched).getByText('+3')).toBeInTheDocument()
    const unmatched = screen.getByText('Session 2').closest('tr')!
    expect(within(unmatched).getByText('new')).toBeInTheDocument()
  })

  it('flags today at its day, and week by week at its week', () => {
    serveComparison()
    render(<CancellationVelocityPage />)
    expect(chart()).toHaveAttribute('data-marks', 'Today 20')
    fireEvent.click(controls().getByRole('button', { name: 'Week by week' }))
    expect(chart()).toHaveAttribute('data-marks', 'Today 3')
  })

  it('shows this season so far, and its final once it is over', () => {
    serveComparison()
    const { unmount } = render(<CancellationVelocityPage />)
    expect(figure('2026', 'That day')).toBe('100')
    expect(figure('2026', 'Final')).toBe('')
    unmount()
    serveComparison({ ...comparedData, prior_basis: 'final' })
    render(<CancellationVelocityPage />)
    expect(figure('2026', 'Final')).toBe('100')
  })
})

describe('CancellationVelocityPage on an opening date', () => {
  const NOTE =
    'Counts the opening day and the next day: in 2023 and 2025 CampMinder dated most opening-day sign-ups the following day.'

  afterEach(() => {
    mockControls.selectedPriorYears = []
    mockChart.comparisonYear = null
    mockChart.sortedBySession = []
    mockChart.priorSessionMap = new Map()
    mockState.data = mockVelocityData
  })

  it.each([0, 7, 21])(
    'compares day with day on an opening date (day %i): no note, no wait',
    (day) => {
      serveComparison({
        ...comparedData,
        today_day_offset: day,
        current_day_offset: day,
      })
      render(<CancellationVelocityPage />)
      expect(screen.queryByText(NOTE)).not.toBeInTheDocument()
      expect(screen.queryByText('updates tomorrow')).not.toBeInTheDocument()
      expect(figure('2025', '2026 vs it')).toMatch(/^[+-]?\d+$/)
    }
  )

  it('shows no note on any later day', () => {
    serveComparison({ ...comparedData, current_day_offset: 20 })
    render(<CancellationVelocityPage />)
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument()
  })

  it('shows the By Session change on the priority date itself', () => {
    serveComparison({
      ...comparedData,
      today_day_offset: 0,
      current_day_offset: 0,
    })
    mockChart.sortedBySession = [byCurve(1, 'Session 1', 9), byCurve(3, 'Session 3', 2)]
    mockChart.priorSessionMap = new Map([[1, priorSession({ enrolled_at_current_week: 6 })]])
    render(<CancellationVelocityPage />)
    const row = screen.getByText('Session 1').closest('tr')!
    expect(within(row).getByText('+3')).toBeInTheDocument()
  })
})

describe('CancellationVelocityPage week-over-week table', () => {
  afterEach(() => {
    mockControls.selectedPriorYears = []
    mockChart.comparisonYear = null
    mockChart.priorWeekMap = null
    mockState.data = mockVelocityData
  })

  it('stops last year at the same day in the week still running, as the card above does', () => {
    const weeks = [
      wk({ week_number: 1, week_label: 'Wk 1', enrolled: 30, delta: 30 }),
      wk({
        week_start: '2026-01-12',
        week_number: 2,
        week_label: 'Wk 2',
        enrolled: 42,
        delta: 12,
        is_partial: true,
      }),
    ]
    serveComparison({
      ...comparedData,
      combined: { ...comparedData.combined, weekly: weeks },
      weekly: weeks,
      prior_years: [{ ...comparedData.prior_years[0]!, year: 2025, at_current_point: 12 }],
    })
    mockChart.priorWeekMap = new Map([
      [1, wk({ week_number: 1, enrolled: 10, delta: 10 })],
      [2, wk({ week_number: 2, enrolled: 18, delta: 8 })],
    ])
    render(<CancellationVelocityPage />)
    const cells = (label: string) =>
      [...screen.getByText(label).closest('tr')!.querySelectorAll('td')]
        .slice(1)
        .map((td) => td.textContent)
    expect(cells('Wk 1')).toEqual(['+30', '30', '10', '+10'])
    expect(cells('Wk 2')).toEqual(['+12', '42', '12', '+2'])
  })
})

function byCurve(cmId: number, name: string, cancelled: number): VelocityCurve {
  return {
    year: 2026,
    session_cm_id: cmId,
    session_name: name,
    gender: null,
    daily: [],
    weekly: [wk({ enrolled: cancelled })],
  }
}

function priorSession(overrides: Partial<PriorYearSessionSummary>): PriorYearSessionSummary {
  return {
    year: 2025,
    session_name: 'Session 1',
    session_cm_id: 500,
    current_session_cm_id: 1,
    enrolled_at_current_week: 6,
    final_enrolled: 15,
    ...overrides,
  }
}

describe('CancellationVelocityPage By Session with a comparison year that has no history', () => {
  afterEach(() => {
    mockControls.selectedPriorYears = []
    mockChart.comparisonYear = null
    mockChart.sortedBySession = []
    mockChart.priorSessionMap = new Map()
    mockState.data = mockVelocityData
  })

  it('reads "—" rather than "new" when the comparison year has no records (ruling 6)', () => {
    serveComparison({
      ...comparedData,
      prior_years: [{ year: 2025, daily: [], weekly: [] }],
      prior_year_cancelled_to_date: [
        cancelledSummary({
          cancelled_at_current_week: null,
          cancelled_final: null,
          has_cancellation_data: false,
        }),
      ],
    })
    mockChart.sortedBySession = [byCurve(2, 'Session 2', 4), byCurve(3, 'Session 3', 2)]
    render(<CancellationVelocityPage />)

    const row = screen.getByText('Session 2').closest('tr')!
    expect(within(row).queryByText('new')).not.toBeInTheDocument()
    expect(within(row).getAllByText('—')).toHaveLength(3)
  })

  it('reads "—" for a matched session before the comparison year\'s history starts (ruling 8)', () => {
    serveComparison({
      ...comparedData,
      prior_year_cancelled_to_date: [cancelledSummary({ cancelled_at_current_week: null })],
    })
    mockChart.sortedBySession = [byCurve(1, 'Session 1', 9), byCurve(3, 'Session 3', 2)]
    mockChart.priorSessionMap = new Map([[1, priorSession({ enrolled_at_current_week: null })]])
    render(<CancellationVelocityPage />)

    expect(figure('2025', 'That day')).toBe('—')
    expect(figure('2025', '2026 vs it')).toBe('—')
    const row = screen.getByText('Session 1').closest('tr')!
    expect(within(row).getAllByText('—')).toHaveLength(2)
    expect(within(row).getByText('15')).toBeInTheDocument()
  })
})

// ---------------------------------------------------------------------------
// Decision 43 (#3207): one number format
// ---------------------------------------------------------------------------
describe('CancellationVelocityPage number format', () => {
  const bigData: VelocityResponse = {
    ...comparedData,
    cancelled_to_date: 2345,
    session_swap_count: 1234,
    combined: {
      ...comparedData.combined,
      weekly: [wk({ enrolled: 1350, delta: -1200 })],
    },
    prior_year_cancelled_to_date: [
      cancelledSummary({ cancelled_at_current_week: 1600, cancelled_final: 2600 }),
    ],
  }

  afterEach(() => {
    mockControls.selectedPriorYears = []
    mockChart.comparisonYear = null
    mockState.data = mockVelocityData
  })

  it('separates the counts and writes the delta with a true minus', () => {
    serveComparison(bigData)
    render(<CancellationVelocityPage />)
    expect(figure('2025', 'That day')).toBe('1,600')
    expect(figure('2025', 'Final')).toBe('2,600')
    expect(figure('2025', '2026 vs it')).toBe('−250')
  })

  const swapNote = (over: Partial<VelocityResponse>) => {
    serveComparison({ ...bigData, ...over })
    render(<CancellationVelocityPage />)
    return screen.queryByTestId('swap-note')?.textContent ?? null
  }

  it('says how many cancellations were swaps, and how many campers the rest were', () => {
    expect(
      swapNote({ cancelled_to_date: 2345, session_swap_count: 1234, departed_camper_count: 1100 })
    ).toBe(
      'Of 2,345 cancellations, 1,234 were swaps: the camper moved to another session and is still coming. The other 1,111 cancellations were 1,100 campers who are no longer in any session shown here.'
    )
  })

  it('reads right for one', () => {
    expect(
      swapNote({ cancelled_to_date: 2, session_swap_count: 1, departed_camper_count: 1 })
    ).toBe(
      'Of 2 cancellations, 1 was a swap: the camper moved to another session and is still coming. The other cancellation was 1 camper who is no longer in any session shown here.'
    )
  })

  it('stops at the swaps when every cancellation was one', () => {
    expect(
      swapNote({ cancelled_to_date: 3, session_swap_count: 3, departed_camper_count: 0 })
    ).toBe(
      'All 3 cancellations were swaps: the camper moved to another session and is still coming.'
    )
  })

  it('is not there with no swaps', () => {
    expect(
      swapNote({ cancelled_to_date: 3, session_swap_count: 0, departed_camper_count: 3 })
    ).toBeNull()
  })

  it('writes the weekly change with separators and a true minus', () => {
    serveComparison(bigData)
    render(<CancellationVelocityPage />)
    expect(screen.getByText('−1,200')).toBeInTheDocument()
    expect(screen.getAllByText('1,350').length).toBeGreaterThan(0)
  })
})

describe('CancellationVelocityPage default comparison year with no history (MR-VIS-04)', () => {
  const noHistory: VelocityResponse = {
    ...comparedData,
    prior_years: [],
    prior_year_cancelled_to_date: [
      cancelledSummary({
        cancelled_at_current_week: null,
        cancelled_final: null,
        has_cancellation_data: false,
      }),
    ],
  }

  afterEach(() => {
    mockControls.selectedPriorYears = []
    mockControls.implicitDefaultPrior = null
    mockControls.droppedDefaultPrior = null
    mockControls.dropDefaultPrior.mockClear()
    mockChart.comparisonYear = null
    mockState.data = mockVelocityData
  })

  it('drops a default comparison year that has no history and says so once, with the year', () => {
    serveComparison(noHistory)
    mockControls.implicitDefaultPrior = 2025
    const { rerender } = render(<CancellationVelocityPage />)
    // the real hook re-renders the page when it drops the year
    rerender(<CancellationVelocityPage />)
    expect(mockControls.dropDefaultPrior).toHaveBeenCalledTimes(1)
    expect(mockControls.dropDefaultPrior).toHaveBeenCalledWith(2025)
    expect(screen.getAllByText('2025 has no cancellation history.')).toHaveLength(1)
    // no row of dashes for a year nobody asked for
    expect(within(seasons().getByRole('table')).queryByText('2025')).not.toBeInTheDocument()
  })

  it('honours a comparison year staff picked themselves', () => {
    serveComparison(noHistory)
    mockControls.implicitDefaultPrior = null
    render(<CancellationVelocityPage />)
    expect(mockControls.dropDefaultPrior).not.toHaveBeenCalled()
    expect(screen.queryByText('2025 has no cancellation history.')).not.toBeInTheDocument()
    expect(figure('2025', 'Final')).toBe('—')
  })

  it('keeps a default comparison year that has history', () => {
    serveComparison()
    mockControls.implicitDefaultPrior = 2025
    render(<CancellationVelocityPage />)
    expect(mockControls.dropDefaultPrior).not.toHaveBeenCalled()
    expect(screen.queryByText(/has no cancellation history/)).not.toBeInTheDocument()
  })
})

describe('CancellationVelocityPage: what a session compares with (owner, 2026-12-22)', () => {
  const row = (id: number, name: string, cancelled: number) => ({
    year: 2026,
    session_cm_id: id,
    session_name: name,
    gender: null,
    daily: [],
    weekly: [wk({ enrolled: cancelled })],
  })
  const two = {
    year: 2025,
    session_name: 'Session 2',
    session_cm_id: 502,
    current_session_cm_id: 2,
    enrolled_at_current_week: 9,
    final_enrolled: 21,
    parts: [
      { name: 'Session 2', folded: false, enrolled_at_current_week: 4, final_enrolled: 12 },
      { name: 'Session 2a', folded: true, enrolled_at_current_week: 5, final_enrolled: 9 },
    ],
  }

  afterEach(() => {
    mockControls.selectedPriorYears = []
    mockControls.implicitDefaultPrior = null
    mockControls.dropDefaultPrior.mockClear()
    mockSession.durationParam = undefined
    mockChart.comparisonYear = null
    mockChart.sortedBySession = []
    mockChart.priorSessionMap = new Map()
    mockState.data = mockVelocityData
  })

  function show(over: Partial<VelocityResponse> = {}, rows = 2) {
    serveComparison({ ...comparedData, prior_basis: 'same_point', ...over })
    mockChart.sortedBySession = [row(2, 'Session 2', 6), row(1, 'Session 1', 3)].slice(0, rows)
    mockChart.priorSessionMap = new Map([[2, two]])
    render(<CancellationVelocityPage />)
  }
  const cells = (name: string) =>
    within(screen.getAllByText(name)[0]!.closest('tr')!)
      .getAllByRole('cell')
      .map((td) => td.textContent)

  it('adds in the sessions that ran inside it, as a dotted figure, and names them', () => {
    show()
    expect(cells('Session 2')).toEqual(['Session 2', '6', '9', '21', '−3'])
    expect(screen.getByRole('button', { name: '21' })).toBeInTheDocument()
    expect(screen.getByText(/^To compare fairly,/)).toHaveTextContent(
      'To compare fairly, 2025’s Session 2 also counts Session 2a (5), which ran during the same dates and isn’t offered in 2026.'
    )
  })

  it('names what is added to one of several picked that nobody has left (#3513)', () => {
    Object.assign(mockSession, { several: [1, 2], sessions: [{ cm_id: 2, name: 'Session 2' }] })
    show()
    mockChart.sortedBySession = [row(1, 'Session 1', 3)]
    cleanup()
    render(<CancellationVelocityPage />)
    expect(screen.getByText(/^To compare fairly,/)).toHaveTextContent('Session 2a (5)')
    Object.assign(mockSession, { several: null, sessions: [] })
  })

  it('one session picked: the line stands with the seasons', () => {
    show({}, 1)
    expect(screen.queryByRole('heading', { name: /^Cancellations by session/ })).toBeNull()
    expect(seasons().getByText(/^To compare fairly,/)).toBeInTheDocument()
  })

  it('a length compares as one total', () => {
    mockSession.durationParam = '2-week'
    show(
      {
        prior_year_session_summaries: [
          { ...two, current_session_cm_id: null, parts: [], enrolled_at_current_week: 4 },
        ],
      },
      1
    )
    expect(cells('Session 2')).toEqual(['Session 2', '6'])
    expect(cells('All 2-week sessions')).toEqual([
      'All 2-week sessions100 vs 60 in 2025 at Wk 1 · +40 · 2025 Final 140',
      '100',
    ])
    expect(screen.getByText(/only the total compares/)).toHaveTextContent(
      '2025’s 2-week sessions: 2 (4).'
    )
  })

  it('the copy has the comparison of a length too', async () => {
    Object.assign(navigator, { clipboard: { writeText: vi.fn().mockResolvedValue(undefined) } })
    mockSession.durationParam = '2-week'
    show({}, 1)
    const table = screen.getByText('All 2-week sessions').closest('.card-lodge') as HTMLElement
    fireEvent.click(within(table).getByRole('button', { name: /^copy/i }))
    await vi.waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalled())
    const tsv = vi.mocked(navigator.clipboard.writeText).mock.calls[0]![0]
    expect(tsv.split(/\r?\n/)).toEqual([
      'Session\tTotal Cancelled\t2025 (Wk 1)\t2025 Final\tvs 2025\tWeeks Tracked',
      'Session 2\t6\t\t\t\t1',
      'All 2-week sessions\t100\t60\t140\t40\t',
    ])
  })

  it('a length last year did not run is said, and does not untick the year as having no history', () => {
    mockSession.durationParam = '2-week'
    mockControls.implicitDefaultPrior = 2025
    show(
      {
        prior_years: [{ year: 2025, daily: [], weekly: [], length_not_run: true }],
        prior_year_cancelled_to_date: [
          cancelledSummary({
            cancelled_at_current_week: null,
            cancelled_final: null,
            has_cancellation_data: false,
          }),
        ],
        prior_year_session_summaries: [],
      },
      1
    )
    expect(screen.getByText('No 2-week program in 2025.')).toBeInTheDocument()
    expect(mockControls.dropDefaultPrior).not.toHaveBeenCalled()
    expect(screen.queryByText('no history')).toBeNull()
  })
})

describe('CancellationVelocityPage: a refresh that fails after the page is up', () => {
  it('keeps the charts under one line, and Try again refetches', () => {
    refresh.error = new Error('boom')
    try {
      render(<CancellationVelocityPage />)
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

describe('CancellationVelocityPage in the shape of Velocity (owner, 2026-12-26, 204)', () => {
  afterEach(() => {
    mockControls.selectedPriorYears = []
    mockControls.splitByGender = false
    mockChart.comparisonYear = null
    mockChart.sortedBySession = []
    mockChart.priorSessionMap = new Map()
    mockState.data = mockVelocityData
    vi.clearAllMocks()
  })
  const openChart = (name: string) => fireEvent.click(controls().getByRole('button', { name }))

  it('says first how many, and against last season', () => {
    serveComparison()
    render(<CancellationVelocityPage />)
    expect(saysFirst()).toBe('100 cancelled so far, 40 more than 2025 on the same registration day')
  })

  it('puts the swaps right under it, inside the same card', () => {
    serveComparison({ ...comparedData, cancelled_to_date: 100, session_swap_count: 30 })
    render(<CancellationVelocityPage />)
    expect(part('chart')).toContainElement(screen.getByTestId('swap-note'))
  })

  it('has one count, so no choice of it, and three charts', () => {
    serveComparison()
    render(<CancellationVelocityPage />)
    expect(screen.queryByRole('group', { name: 'Count' })).toBeNull()
    const charts = within(screen.getByRole('group', { name: 'Chart' })).getAllByRole('button')
    expect(charts.map((b) => b.textContent)).toEqual([
      'Running total',
      'More or fewer',
      'Week by week',
    ])
  })

  it('draws the running total of each season', () => {
    serveComparison()
    render(<CancellationVelocityPage />)
    expect(chart()).toHaveAttribute('data-kind', 'total')
    expect(chart()).toHaveAttribute('data-lines', 'cancelled cancelled_2025')
    expect(
      seasons().getByText('Camper-sessions cancelled by that day of each season')
    ).toBeVisible()
  })

  it('numbers the days as Velocity does: the first is day 1 (bug 194)', () => {
    serveComparison()
    render(<CancellationVelocityPage />)
    expect(seasons().getByText('Day 21, week 3, today')).toBeInTheDocument()
    fireEvent.click(within(chart()).getByRole('button', { name: 'point at 0' }))
    expect(seasons().getByText('Day 1, week 1')).toBeInTheDocument()
  })

  it('"More or fewer": up is more cancelled, and more is bad', () => {
    serveComparison()
    render(<CancellationVelocityPage />)
    openChart('More or fewer')
    expect(chart()).toHaveAttribute('data-kind', 'gap, up is bad')
    expect(part('chart')).toHaveTextContent(
      'The line at 0 is 2025 on the same registration day. Up: more have cancelled in 2026.'
    )
  })

  it('has nothing to be more or fewer than where the compared season has no history', () => {
    serveComparison({
      ...comparedData,
      prior_years: [{ year: 2025, daily: [], weekly: [] }],
      prior_year_cancelled_to_date: [cancelledSummary({ has_cancellation_data: false })],
    })
    render(<CancellationVelocityPage />)
    expect(controls().queryByRole('button', { name: 'More or fewer' })).toBeNull()
  })

  it('has nothing to be more or fewer than where the compared season ran none of the picked length', () => {
    serveComparison({
      ...comparedData,
      prior_years: [{ year: 2025, daily: [], weekly: [], length_not_run: true }],
      prior_year_cancelled_to_date: [cancelledSummary({ has_cancellation_data: false })],
    })
    render(<CancellationVelocityPage />)
    expect(controls().queryByRole('button', { name: 'More or fewer' })).toBeNull()
  })

  it('warns of different calendars only where there is something to compare', () => {
    const opened = {
      ...comparedData,
      season_start: '2025-11-04',
      phase_markers: [{ phase: 'open', date: '2025-11-18', label: 'Open', week_number: 3 }],
      prior_year_season_starts: { 2025: '2024-11-05' },
      prior_year_phase_markers: {
        2025: [{ phase: 'open', date: '2024-11-26', label: 'Open', week_number: 4 }],
      },
    } satisfies VelocityResponse
    serveComparison(opened)
    const { unmount } = render(<CancellationVelocityPage />)
    expect(screen.getByText(/not like for like/)).toBeInTheDocument()
    unmount()
    serveComparison({
      ...opened,
      prior_years: [{ year: 2025, daily: [], weekly: [] }],
      prior_year_cancelled_to_date: [cancelledSummary({ has_cancellation_data: false })],
    })
    render(<CancellationVelocityPage />)
    expect(screen.queryByText(/not like for like/)).toBeNull()
  })

  it('"Week by week" draws how many cancelled in each week, up from the line', () => {
    mockChart.weekly = [{ week_number: 1, newly_cancelled: 30, newly_cancelled_2025: 1200 }]
    serveComparison()
    render(<CancellationVelocityPage />)
    openChart('Week by week')
    expect(chart()).toHaveAttribute('data-lines', 'newly_cancelled newly_cancelled_2025')
    expect(chart()).toHaveAttribute('data-cancelled', '')
    expect(figure('2026', 'Cancelled')).toBe('30')
    expect(figure('2025', 'Cancelled')).toBe('1,200')
    expect(part('chart')).toHaveTextContent('Columns: 2026. Short lines: the seasons compared')
  })

  it('ticks a season on and off in the table', () => {
    serveComparison()
    render(<CancellationVelocityPage />)
    fireEvent.click(seasons().getByRole('checkbox', { name: '2024' }))
    expect(mockControls.togglePriorYear).toHaveBeenCalledWith(2024)
    fireEvent.click(seasons().getByRole('checkbox', { name: '2025' }))
    expect(mockControls.togglePriorYear).toHaveBeenCalledWith(2025)
  })

  function withSessions(over: Partial<VelocityResponse> = {}) {
    serveComparison({
      ...comparedData,
      prior_year_session_summaries: [
        priorSession({}),
        priorSession({ session_cm_id: 502, current_session_cm_id: 2, session_name: 'Session 2' }),
        priorSession({
          session_cm_id: 503,
          current_session_cm_id: null,
          session_name: 'Session 9',
        }),
      ],
      ...over,
    })
    mockChart.sortedBySession = [
      byCurve(1, 'Session 1', 5),
      byCurve(2, 'Session 2', 9),
      byCurve(3, 'Session 3', 2),
    ]
    mockChart.priorSessionMap = new Map([
      [1, priorSession({})],
      [2, priorSession({ session_cm_id: 502, current_session_cm_id: 2 })],
    ])
    render(<CancellationVelocityPage />)
    return screen
      .getByRole('heading', { name: 'Cancellations by session, against 2025' })
      .closest<HTMLElement>('.card-lodge')!
  }

  it('By session: the change is a bar, red where more cancelled, with the counts beside the heading', () => {
    const card = withSessions()
    const bar = (name: string) =>
      within(card).getByText(name).closest('tr')!.querySelector('[data-pace-bar]')!
    expect(bar('Session 2').className).toContain('left-1/2')
    expect(bar('Session 2').className).toContain('red')
    expect(bar('Session 1').className).toContain('right-1/2')
    expect(bar('Session 1').className).not.toContain('red')
    expect(card).toHaveTextContent('1 more1 fewer1 new')
    expect(card).toHaveTextContent(
      'Both on the same registration day. Level: as many as in 2025, no bar. New: didn’t run in 2025. Bars share one scale: the largest change here, at least 5.'
    )
    expect(card).toHaveTextContent('Not offered in 2026, so not compared: Session 9 (6 in 2025).')
  })

  it('By session: the first click on the change puts the most cancelled first', () => {
    const card = withSessions()
    fireEvent.click(within(card).getByRole('button', { name: 'vs 2025' }))
    const names = within(card)
      .getAllByRole('row')
      .map((row) => within(row).queryAllByRole('cell')[0]?.textContent)
      .filter(Boolean)
    expect(names.slice(0, 2)).toEqual(['Session 2', 'Session 1'])
  })

  it('By session stays on the same day when the season is over: the change means what it always did', () => {
    const card = withSessions({ prior_basis: 'final' })
    // 9 now, 6 on the same day, 15 at the end
    expect(within(card).getByText('Session 2').closest('tr')).toHaveTextContent('+3')
    expect(card).toHaveTextContent('Both on the same registration day.')
  })

  it("Week by week's title stands on the edge of the page's other cards, 16px in", () => {
    render(<CancellationVelocityPage />)
    const title = screen.getByRole('heading', { name: 'Cancellations week by week' })
    expect(title.parentElement).toHaveClass('px-4')
  })

  it('Total Cancelled, Change and Cumulative are black, as Applications is on Velocity', () => {
    // owner, 2027-01-01 (451 a)
    const bySession = withSessions()
    const byWeek = screen
      .getByRole('heading', { name: 'Cancellations week by week' })
      .closest<HTMLElement>('.card-lodge')!
    for (const [card, names] of [
      [bySession, ['Total Cancelled']],
      [byWeek, ['Change', 'Cumulative']],
    ] as const) {
      const heads = within(card).getAllByRole('columnheader')
      for (const name of names) {
        const at = heads.findIndex((head) => head.textContent.startsWith(name))
        expect(at, name).toBeGreaterThan(0)
        const cells = [...card.querySelectorAll(`tbody tr > :nth-child(${String(at + 1)})`)]
        expect(cells.length).toBeGreaterThan(0)
        for (const cell of cells) expect(cell.outerHTML, name).not.toMatch(/text-(red|emerald)-/)
      }
    }
  })

  it('shows twelve weeks, the rest behind a button', () => {
    const weeks = Array.from({ length: 14 }, (_, i) =>
      wk({ week_start: `w${String(i)}`, week_number: i + 1, week_label: `Wk ${String(i + 1)}` })
    )
    serveComparison({ ...comparedData, combined: { ...comparedData.combined, weekly: weeks } })
    render(<CancellationVelocityPage />)
    const card = screen
      .getByRole('heading', { name: 'Cancellations week by week' })
      .closest<HTMLElement>('.card-lodge')!
    expect(within(card).queryByText('Wk 13')).toBeNull()
    fireEvent.click(within(card).getByRole('button', { name: 'Show all 14 weeks' }))
    expect(within(card).getByText('Wk 13')).toBeInTheDocument()
  })
})
