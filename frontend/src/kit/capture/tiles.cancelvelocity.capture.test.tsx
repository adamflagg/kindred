// Kit capture 02a (tiles, chart frames): CancellationVelocityPage's summary tiles and chart frame, under
// the page test's hook mocks. Fixtures generated on the unmigrated code (commit A).
import { render, screen } from '@testing-library/react'
import { afterEach, describe, it, vi } from 'vitest'

import CancellationVelocityPage from '../../pages/metrics/trends/CancellationVelocityPage'
import type {
  PriorYearCancelledSummary,
  PriorYearSessionSummary,
  VelocityCurve,
  VelocityResponse,
  WeeklyDataPoint,
} from '../../types/velocity'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

// Mock data that passes the component's loading/empty guards
const mockWeeklyPoint = {
  week_start: '2026-01-05',
  week_end: '2026-01-11',
  week_label: 'Jan 5',
  week_number: 1,
  enrolled: 100,
  delta: 10,
  data_source: 'snapshot' as const,
  gross_enrolled: 110,
  weekly_new: 15,
  weekly_cancelled: 5,
  is_partial: false,
  days_in_week: 7,
  enrolled_boys: null,
  enrolled_girls: null,
  gross_enrolled_boys: null,
  gross_enrolled_girls: null,
  weekly_new_boys: null,
  weekly_new_girls: null,
  weekly_cancelled_boys: null,
  weekly_cancelled_girls: null,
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

vi.mock('../../hooks/useCurrentYear', () => ({
  useCurrentYear: () => mockCurrentYear,
}))

vi.mock('../../hooks/useMetricsSession', () => ({
  useMetricsSession: () => ({
    selectedSessionCmId: null,
    selectedSession: undefined,
    sessions: [],
    isLoading: false,
    setSelectedSessionCmId: vi.fn(),
    clearSession: vi.fn(),
    viewMode: 'sessions' as const,
    setViewMode: vi.fn(),
    sessionTypesParam: 'camp',
    durationParam: null,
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
  dropDefaultPrior: vi.fn((year: number) => {
    mockControls.selectedPriorYears = []
    mockControls.implicitDefaultPrior = null
    mockControls.droppedDefaultPrior = year
  }),
}

vi.mock('../../hooks/useVelocityControls', () => ({
  useVelocityControls: () => ({
    splitByGender: mockControls.splitByGender,
    selectedPriorYears: mockControls.selectedPriorYears,
    implicitDefaultPrior: mockControls.implicitDefaultPrior,
    droppedDefaultPrior: mockControls.droppedDefaultPrior,
    dropDefaultPrior: mockControls.dropDefaultPrior,
    toggleGender: vi.fn(),
    togglePriorYear: vi.fn(),
    availablePriorYears: [],
  }),
}))

const mockState = { data: mockVelocityData }

vi.mock('../../hooks/useVelocity', () => ({
  useVelocity: () => ({
    data: mockState.data,
    isLoading: false,
    error: null,
  }),
}))

const mockChart = {
  comparisonYear: null as number | null,
  dailyChartData: [{ day_offset: 0, date: '2026-01-01' }] as Array<Record<string, unknown>>,
  sortedBySession: [] as VelocityCurve[],
  priorSessionMap: new Map<number | string, PriorYearSessionSummary>(),
}

vi.mock('../../hooks/useVelocityChartData', () => ({
  useVelocityChartData: () => ({
    weeklyChartData: [{ week_number: 1, label: 'Jan 5' }],
    dailyChartData: mockChart.dailyChartData,
    sortedBySession: mockChart.sortedBySession,
    weekLabelMap: new Map([[1, 'Jan 5']]),
    phaseLines: [],
    phaseDayOffsets: [],
    dailyTickFormatter: () => '',
    dailyZoomMilestones: [],
    priorSessionMap: mockChart.priorSessionMap,
    priorWeekMap: null,
    comparisonYear: mockChart.comparisonYear,
  }),
}))

vi.mock('../../hooks/useChartZoom', () => ({
  useChartZoom: () => ({
    zoomRange: null,
    handleBrushChange: vi.fn(),
    resetZoom: vi.fn(),
    setZoomRange: vi.fn(),
    isZoomedIn: false,
  }),
}))

// The real tables render, so the column headers and cells the page builds are visible.
vi.mock('../../components/velocity', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../components/velocity')>()),
  VelocityControls: () => <div data-testid="velocity-controls" />,
}))

vi.mock('recharts', () => ({
  LineChart: ({ children, ...props }: Record<string, unknown>) => (
    <div data-testid="line-chart" {...props}>
      {children as React.ReactNode}
    </div>
  ),
  Line: () => <div />,
  XAxis: () => <div />,
  YAxis: () => <div />,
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

vi.mock('../../pages/metrics/trends/PartialWeekDot', () => ({
  default: () => <div />,
}))

vi.mock('../../pages/metrics/trends/phaseColors', () => ({
  PHASE_COLORS: {} as Record<string, string>,
}))

vi.mock('../../utils/chartFormatters', () => ({
  formatDateShort: (s: string) => s,
  priorYearDailyDateLabel: () => null,
}))

const wk = (over: Partial<WeeklyDataPoint> = {}): WeeklyDataPoint => ({
  ...mockWeeklyPoint,
  ...over,
})

const summary = (over: Partial<PriorYearCancelledSummary> = {}): PriorYearCancelledSummary => ({
  year: 2025,
  cancelled_at_current_week: 60,
  cancelled_final: 140,
  has_cancellation_data: true,
  ...over,
})

const compared: VelocityResponse = {
  ...mockVelocityData,
  today_day_offset: 20,
  status_history_start: '2026-02-11',
  prior_years: [
    { year: 2025, daily: [], weekly: [wk({ enrolled: 3 }), wk({ week_number: 2, enrolled: 7 })] },
  ],
  prior_year_cancelled_to_date: [summary()],
}

afterEach(() => {
  mockControls.selectedPriorYears = []
  mockChart.comparisonYear = null
  mockChart.sortedBySession = []
  mockState.data = mockVelocityData
})

function useComparison(data: VelocityResponse = compared) {
  mockControls.selectedPriorYears = [2025]
  mockChart.comparisonYear = 2025
  mockState.data = data
}

function summaryGrid(): Element {
  const grid = screen.getByText(/Final Cancelled/).parentElement?.parentElement
  if (!grid) throw new Error('summary grid not found')
  return grid
}

describe('cancellation velocity capture', () => {
  it('cancel-velocity-summary', () => {
    useComparison({
      ...compared,
      prior_year_cancelled_to_date: [
        summary({ cancelled_final: null, has_cancellation_data: false }),
      ],
    })
    render(<CancellationVelocityPage />)
    expectFixture('tile', 'cancel-velocity-summary', normalisedOuterHtml(summaryGrid()))
  })

  it('cancel-velocity-summary-data', () => {
    useComparison()
    render(<CancellationVelocityPage />)
    expectFixture('tile', 'cancel-velocity-summary-data', normalisedOuterHtml(summaryGrid()))
  })

  it('cancel-velocity-chart', () => {
    useComparison()
    const { container } = render(<CancellationVelocityPage />)
    const frame = container.querySelector('[data-tour="cancel-velocity-chart"]')
    if (!frame) throw new Error('cancellation velocity chart frame not found')
    expectFixture('chart-frame', 'cancel-velocity-chart', normalisedOuterHtml(frame))
  })

  // Card surfaces (kit capture 02b): the two card-lodge surfaces of the page.
  describe('card surfaces', () => {
    const card = (heading: string): Element => {
      const found = screen.getByText(heading).closest('.card-lodge')
      if (!found) throw new Error(`card holding ${heading} not found`)
      return found
    }

    it('cancel-velocity-page-by-session', () => {
      useComparison()
      mockChart.sortedBySession = [
        {
          year: 2026,
          session_cm_id: 1,
          session_name: 'Session 1',
          gender: null,
          daily: [],
          weekly: [wk({ enrolled: 30 })],
        },
        {
          year: 2026,
          session_cm_id: 2,
          session_name: 'Session 2',
          gender: null,
          daily: [],
          weekly: [wk({ enrolled: 12 })],
        },
      ]
      render(<CancellationVelocityPage />)
      expectFixture(
        'card',
        'cancel-velocity-page-1034',
        normalisedOuterHtml(card('Cancellations by Session'))
      )
    })

    it('cancel-velocity-page-weekly-delta', () => {
      useComparison()
      render(<CancellationVelocityPage />)
      expectFixture(
        'card',
        'cancel-velocity-page-1048',
        normalisedOuterHtml(card('Week-over-Week Cancellation Changes'))
      )
    })
  })
})
