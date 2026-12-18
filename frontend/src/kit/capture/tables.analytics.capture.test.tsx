// Commit A for plan 04 (tables, Analytics components): rendered DOM of every hand-drawn table,
// pinned on the unmigrated code. Later commits migrate and these must still pass unchanged.
import { render } from '@testing-library/react'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import { ChartSideTable } from '../../components/metrics/ChartSideTable'
import { ComparisonSummaryTable } from '../../components/metrics/ComparisonSummaryTable'
import { ComparisonTable } from '../../components/metrics/ComparisonTable'
import { GeoComparisonDetailList } from '../../components/metrics/geo/GeoComparisonDetailList'
import { GeoDetailList } from '../../components/metrics/geo/GeoDetailList'
import { RetentionGenderTable } from '../../components/metrics/RetentionGenderTable'
import { SessionBunkHeatmap } from '../../components/metrics/SessionBunkHeatmap'
import { SessionDetailsTable } from '../../components/metrics/SessionDetailsTable'
import { YearByYearTable } from '../../components/metrics/YearByYearTable'
import { SessionBreakdownTable } from '../../components/velocity/SessionBreakdownTable'
import { WeeklyDeltaTable } from '../../components/velocity/WeeklyDeltaTable'
import type {
  RetentionBySessionBunk,
  RetentionMetrics,
  SessionBreakdown,
  YearMetrics,
} from '../../types/metrics'
import type { PriorYearSessionSummary, VelocityCurve, WeeklyDataPoint } from '../../types/velocity'
import { lineageMap } from '../../test/lineageFixtures'
import { expectFixture } from './fixture'
import { tablesOf } from './tablesOf'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-06-15T12:00:00Z'))
})
afterEach(() => {
  vi.useRealTimers()
})

// Each session keeps one id across both seasons, so the lineage map pairs it by its kept id.
const SESSION_IDS: Record<string, number> = {
  'Session A': 1001,
  'Session B': 1002,
  'Session C': 1003,
}
const LINEAGES = lineageMap([
  { year: 2025, cm_id: 1001 },
  { year: 2025, cm_id: 1002 },
  { year: 2026, cm_id: 1001 },
  { year: 2026, cm_id: 1003 },
])

function session(session_name: string, count: number): SessionBreakdown {
  return {
    session_cm_id: SESSION_IDS[session_name] ?? 0,
    session_name,
    count,
    capacity: 40,
    utilization: (count / 40) * 100,
  }
}

function year(y: number, total: number): YearMetrics {
  return {
    year: y,
    total_enrolled: total,
    by_gender: [
      { gender: 'M', count: 40, percentage: 40 },
      { gender: 'F', count: total - 40, percentage: 60 },
    ],
    new_vs_returning: { new_count: 10, returning_count: total - 10, new_percentage: 10 },
    total_cancelled: 5,
    cancellation_rate: 1.2,
    has_cancellation_data: true,
  } as YearMetrics
}

function week(overrides: Partial<WeeklyDataPoint> = {}): WeeklyDataPoint {
  return {
    week_start: '2026-01-05',
    week_end: '2026-01-11',
    week_label: 'Jan 5 - Jan 11',
    week_number: 1,
    enrolled: 50,
    delta: 5,
    data_source: 'snapshot',
    gross_enrolled: 55,
    weekly_new: 10,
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
    ...overrides,
  }
}

function curve(overrides: Partial<VelocityCurve> = {}): VelocityCurve {
  return {
    year: 2026,
    session_cm_id: 1000001,
    session_name: 'Session 1',
    gender: null,
    daily: [],
    weekly: [week()],
    ...overrides,
  }
}

const SIDE_ROWS = [
  { label: 'Emma Johnson', color: '#112233', value: 12, percentage: 60 },
  { label: 'Liam Garcia', color: '#445566', value: 8, percentage: 40 },
]

describe('Analytics components', () => {
  it('session-details-table', () => {
    const { container } = render(
      <SessionDetailsTable
        current={[session('Session A', 10), session('Session C', 30)]}
        prior={[session('Session A', 8), session('Session B', 23)]}
        isComparing
        currentYear={2026}
        compareYear={2025}
        lineages={LINEAGES}
      />
    )
    expectFixture('table', 'session-details-table', tablesOf(container))
  })

  it('session-details-table-plain', () => {
    const { container } = render(
      <SessionDetailsTable
        current={[session('Session A', 10), session('Session C', 30)]}
        prior={[]}
        isComparing={false}
        currentYear={2026}
        compareYear={null}
        lineages={LINEAGES}
      />
    )
    expectFixture('table', 'session-details-table-plain', tablesOf(container))
  })

  it('comparison-summary-table', () => {
    const { container } = render(
      <ComparisonSummaryTable
        title="Gender Breakdown"
        primaryYear={2025}
        compareYear={2024}
        primaryData={[
          { name: 'Male', value: 50 },
          { name: 'Female', value: 60 },
          { name: 'New Grade', value: 10 },
        ]}
        compareData={[
          { name: 'Male', value: 45 },
          { name: 'Female', value: 70 },
          { name: 'Old Grade', value: 4 },
        ]}
      />
    )
    expectFixture('table', 'comparison-summary-table', tablesOf(container, 'table', 2))
  })

  it('comparison-summary-table-sortable', () => {
    const { container } = render(
      <ComparisonSummaryTable
        title="Grades"
        primaryYear={2025}
        compareYear={2024}
        sortable
        primaryData={[
          { name: 'Male', value: 50 },
          { name: 'Female', value: 60 },
        ]}
        compareData={[
          { name: 'Male', value: 45 },
          { name: 'Female', value: 70 },
        ]}
      />
    )
    expectFixture('table', 'comparison-summary-table-sortable', tablesOf(container, 'table', 2))
  })

  it('comparison-table', () => {
    const { container } = render(
      <ComparisonTable
        title="Enrolment"
        yearALabel="2026"
        yearBLabel="2025"
        rows={[
          { label: 'Session A', yearA: 40, yearB: 30, change: 10, changePercent: 33.3 },
          { label: 'Session B', yearA: 20, yearB: 30, change: -10, changePercent: -33.3 },
          { label: 'Session C', yearA: 20, yearB: 20, change: 0, changePercent: 0 },
        ]}
      />
    )
    expectFixture('table', 'comparison-table', tablesOf(container, 'table', 2))
  })

  it('session-breakdown-table', () => {
    const prior: PriorYearSessionSummary = {
      session_name: 'Session 1',
      final_enrolled: 48,
    } as PriorYearSessionSummary
    const { container } = render(
      <SessionBreakdownTable
        sortedBySession={[curve(), curve({ session_cm_id: 1000002, session_name: 'Session 2' })]}
        priorSessionMap={new Map([[1000001, prior]])}
        exportFile="session-breakdown.csv"
        columns={[
          {
            header: 'Session',
            accessor: (s) => s.session_name,
            className: 'text-left',
            value: (s) => s.session_name,
          },
          {
            header: 'Enrolled',
            accessor: (s) => s.weekly.at(-1)?.enrolled ?? 0,
            className: 'text-right',
            value: (s) => s.weekly.at(-1)?.enrolled ?? 0,
          },
        ]}
      />
    )
    expectFixture('table', 'session-breakdown-table', tablesOf(container))
  })

  it('weekly-delta-table', () => {
    const { container } = render(
      <WeeklyDeltaTable
        weeks={[week(), week({ week_number: 2, week_label: 'Jan 12 - Jan 18', is_partial: true })]}
        priorWeekMap={null}
        exportFile="weekly.csv"
        columns={[
          {
            header: 'Change',
            accessor: (w) => w.delta,
            className: 'text-right',
            value: (w) => w.delta,
          },
          {
            header: 'Total',
            accessor: (w) => w.enrolled,
            className: 'text-right',
            value: (w) => w.enrolled,
          },
        ]}
      />
    )
    expectFixture('table', 'weekly-delta-table', tablesOf(container))
  })

  it('year-by-year-table', () => {
    const years = [year(2023, 2000), year(2024, 2040), year(2025, 2080), year(2026, 1927)]
    const { container } = render(
      <YearByYearTable
        years={years}
        live={{ year: 2026, priorYear: 2025, priorTotal: 1965, asOf: '2026-10-15', pending: false }}
      />
    )
    expectFixture('table', 'year-by-year-table', tablesOf(container, 'table', 2))
  })

  it('geo-detail-list', () => {
    const { container } = render(
      <GeoDetailList
        data={[
          { name: 'San Francisco, CA', count: 25, percentage: 30 },
          { name: 'Portland, OR', count: 10, percentage: 12 },
          { name: 'Denver, CO', count: 5, percentage: 6 },
        ]}
        category="city"
        isOpen
        selectedItem="Portland, OR"
        onItemClick={() => {}}
      />
    )
    expectFixture('table', 'geo-detail-list', tablesOf(container))
  })

  it('geo-comparison-detail-list', () => {
    const { container } = render(
      <GeoComparisonDetailList
        category="city"
        primaryData={[
          { name: 'Oakland', count: 30, percentage: 25.0 },
          { name: 'San Francisco', count: 20, percentage: 16.7 },
          { name: 'Berkeley', count: 10, percentage: 8.3 },
        ]}
        compareData={[
          { name: 'Oakland', count: 25, percentage: 22.7 },
          { name: 'San Francisco', count: 22, percentage: 20.0 },
          { name: 'Los Angeles', count: 5, percentage: 4.5 },
        ]}
        primaryYear={2025}
        compareYear={2024}
        isOpen
      />
    )
    expectFixture('table', 'geo-comparison-detail-list', tablesOf(container))
  })

  it('retention-gender-table', () => {
    const data = {
      base_year: 2025,
      compare_year: 2026,
      base_year_total: 100,
      returned_count: 60,
      overall_retention_rate: 0.6,
      by_gender: [
        { gender: 'Girl', base_count: 50, returned_count: 33, retention_rate: 0.66 },
        { gender: 'Boy', base_count: 48, returned_count: 25, retention_rate: 0.52 },
      ],
      by_grade: [],
      by_session: [],
      by_years_at_camp: [],
    } as RetentionMetrics
    const { container } = render(
      <RetentionGenderTable data={data} baseYear={2025} compareYear={2026} noteN={undefined} />
    )
    expectFixture('table', 'retention-gender-table', tablesOf(container, 'table', 2))
  })

  it('chart-side-table', () => {
    const { container } = render(
      <ChartSideTable labelHeader="Grade" valueHeader="Campers" rows={SIDE_ROWS} />
    )
    expectFixture('table', 'chart-side-table', tablesOf(container))
  })

  it('chart-side-table-parts', () => {
    const { container } = render(
      <ChartSideTable
        labelHeader="Grade"
        valueHeader="Campers"
        parts={[
          { label: 'New', opacity: 1 },
          { label: 'Returning', opacity: 0.5 },
        ]}
        rows={[
          { label: 'Emma Johnson', color: '#112233', value: 12, parts: [5, 7] },
          { label: 'Liam Garcia', color: '#445566', value: 8, parts: [3, 5] },
        ]}
      />
    )
    expectFixture('table', 'chart-side-table-parts', tablesOf(container))
  })

  it('session-bunk-heatmap', () => {
    const data: RetentionBySessionBunk[] = [
      { session: 'Session 1', bunk: 'B-1', base_count: 10, returned_count: 8, retention_rate: 0.8 },
      {
        session: 'Session 1',
        bunk: 'B-2',
        base_count: 12,
        returned_count: 3,
        retention_rate: 0.25,
      },
      { session: 'Session 1', bunk: 'G-1', base_count: 10, returned_count: 5, retention_rate: 0.5 },
      { session: 'Session 2', bunk: 'B-1', base_count: 8, returned_count: 6, retention_rate: 0.75 },
      {
        session: 'Session 2',
        bunk: 'G-2',
        base_count: 9,
        returned_count: 1,
        retention_rate: 0.111,
      },
    ]
    const { container } = render(<SessionBunkHeatmap data={data} year={2026} />)
    expectFixture('table', 'session-bunk-heatmap', tablesOf(container))
  })
})
