// Capture proof for family `chip` (03b, commit A): the "new" pill on VelocityPage's By Session table.
// Mocks copied from VelocityPage.test.tsx (the page's own harness).
import { afterEach, describe, it, vi } from 'vitest'
import type {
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
  paceFold: false,
  setPaceFold: vi.fn(),
}

vi.mock('../../hooks/useVelocityControls', () => ({
  useVelocityControls: () => ({
    splitByGender: mockControls.splitByGender,
    selectedPriorYears: mockControls.selectedPriorYears,
    paceFold: mockControls.paceFold,
    setPaceFold: mockControls.setPaceFold,
    toggleGender: vi.fn(),
    togglePriorYear: vi.fn(),
    availablePriorYears: [],
  }),
}))

const mockState = { data: mockVelocityData }

// PR 5b: the sync the live point is dated by. No sync known by default: no live point.
const mockLiveSync = {
  sync: { at: null as string | null, failed: false, nightly: false },
  now: Date.parse('2026-12-14T22:40:00Z'),
}
vi.mock('../../hooks/useLiveSync', () => ({
  useLiveSync: () => mockLiveSync,
}))

vi.mock('../../hooks/useVelocity', () => ({
  useVelocity: () => ({
    data: mockState.data,
    isLoading: false,
    error: null,
  }),
}))

const mockChart = {
  comparisonYear: null as number | null,
  sortedBySession: [] as VelocityCurve[],
  priorSessionMap: new Map<number | string, PriorYearSessionSummary>(),
  priorWeekMap: null as Map<number, WeeklyDataPoint> | null,
}

vi.mock('../../hooks/useVelocityChartData', () => ({
  useVelocityChartData: () => ({
    weeklyChartData: [{ week_number: 1, label: 'Jan 5' }],
    dailyChartData: [{ day_offset: 0, date: '2026-01-01' }],
    sortedBySession: mockChart.sortedBySession,
    weekLabelMap: new Map([[1, 'Jan 5']]),
    phaseLines: [],
    phaseDayOffsets: [],
    dailyTickFormatter: () => '',
    dailyZoomMilestones: [],
    priorSessionMap: mockChart.priorSessionMap,
    priorWeekMap: mockChart.priorWeekMap,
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
  Line: ({ name }: { name?: string }) => <div data-testid="chart-line" data-name={name} />,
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
  ReferenceDot: () => <div data-testid="reference-dot" />,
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
import VelocityPage from '../../pages/metrics/trends/VelocityPage'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'

function wk(overrides: Partial<WeeklyDataPoint> = {}): WeeklyDataPoint {
  return { ...mockWeeklyPoint, ...overrides }
}

function sessionCurve(cmId: number, name: string, enrolled: number): VelocityCurve {
  return {
    year: 2026,
    session_cm_id: cmId,
    session_name: name,
    gender: null,
    daily: [],
    weekly: [wk({ enrolled })],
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
    ...overrides,
  }
}

/** Current 2026 at Wk 1: net 100, gross 110. 2025 ends at net 130 / gross 150. */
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
    },
  ],
}

function useComparison(selected: number[], comparisonYear: number | null) {
  mockControls.selectedPriorYears = selected
  mockChart.comparisonYear = comparisonYear
  mockState.data = comparedData
}

describe('chip capture 03b: VelocityPage', () => {
  afterEach(() => {
    mockControls.selectedPriorYears = []
    mockChart.comparisonYear = null
    mockChart.sortedBySession = []
    mockChart.priorSessionMap = new Map()
    mockState.data = mockVelocityData
  })

  it('pages/metrics/trends/VelocityPage.tsx:455 a session with no prior match', () => {
    useComparison([2025], 2025)
    mockChart.sortedBySession = [sessionCurve(1, 'Session 1', 30), sessionCurve(2, 'Session 2', 12)]
    mockChart.priorSessionMap = new Map([[1, priorSummary({})]])
    render(<VelocityPage />)
    const table = screen.getByText('Session 2').closest('table')!
    expectFixture('chip', 'velocity-page-new-session', normalisedHtml(table.parentElement!))
  })
})
