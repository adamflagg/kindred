// Capture proof for family `chip` (03b, commit A): the muted pills on CancellationVelocityPage.
// Mocks copied from CancellationVelocityPage.test.tsx (the page's own harness).

import { afterEach, describe, it, vi } from 'vitest'
import type {
  PriorYearCancelledSummary,
  PriorYearSessionSummary,
  VelocityCurve,
  VelocityResponse,
  WeeklyDataPoint,
} from '../../types/velocity'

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

import { render, screen } from '@testing-library/react'
import CancellationVelocityPage from '../../pages/metrics/trends/CancellationVelocityPage'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'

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

/** 2026 has 100 cancelled at Wk 1; the 2025 curve ends at 7 (a stand-in the cards must not use). */
const comparedData: VelocityResponse = {
  ...mockVelocityData,
  today_day_offset: 20,
  status_history_start: '2026-02-11',
  prior_years: [
    { year: 2025, daily: [], weekly: [wk({ enrolled: 3 }), wk({ week_number: 2, enrolled: 7 })] },
  ],
  prior_year_cancelled_to_date: [cancelledSummary({})],
}

function useComparison(data: VelocityResponse = comparedData) {
  mockControls.selectedPriorYears = [2025]
  mockChart.comparisonYear = data.prior_years.some((py) => py.year === 2025) ? 2025 : null
  mockState.data = data
}

describe('chip capture 03b: CancellationVelocityPage', () => {
  afterEach(() => {
    mockControls.selectedPriorYears = []
    mockChart.comparisonYear = null
    mockChart.sortedBySession = []
    mockChart.priorSessionMap = new Map()
    mockState.data = mockVelocityData
  })

  it('pages/metrics/trends/CancellationVelocityPage.tsx:352 a session with no prior match', () => {
    useComparison()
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
    const table = screen.getByText('Session 2').closest('table')!
    expectFixture(
      'chip',
      'cancellation-velocity-page-new-session',
      normalisedHtml(table.parentElement!)
    )
  })

  it('pages/metrics/trends/CancellationVelocityPage.tsx:502 no history before a date', () => {
    useComparison({
      ...comparedData,
      prior_years: [],
      prior_year_history_starts: { 2025: '2026-02-11' },
      prior_year_cancelled_to_date: [
        cancelledSummary({
          cancelled_at_current_week: null,
          cancelled_final: null,
          has_cancellation_data: false,
        }),
      ],
    })
    render(<CancellationVelocityPage />)
    const card = screen.getByText('2025 Final Cancelled').parentElement!
    expectFixture('chip', 'cancellation-velocity-page-no-history-before', normalisedHtml(card))
  })

  it('pages/metrics/trends/CancellationVelocityPage.tsx:502 plain no history', () => {
    useComparison({
      ...comparedData,
      status_history_start: null,
      prior_year_cancelled_to_date: [
        cancelledSummary({ cancelled_final: null, has_cancellation_data: false }),
      ],
    })
    render(<CancellationVelocityPage />)
    const card = screen.getByText('2025 Final Cancelled').parentElement!
    expectFixture('chip', 'cancellation-velocity-page-no-history', normalisedHtml(card))
  })
})
