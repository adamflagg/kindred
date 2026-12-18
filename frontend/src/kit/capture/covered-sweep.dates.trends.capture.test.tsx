// Kit capture 12c (date): the retention line and year-by-year table's registration-day text in two
// time zones (commit A). Both format a calendar day in UTC, so the zone must not move it.
import { render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, it, vi } from 'vitest'

import { RetentionRateLine } from '../../components/metrics/RetentionRateLine'
import { YearByYearTable } from '../../components/metrics/YearByYearTable'
import type { RetentionTrendYear, YearMetrics } from '../../types/metrics'
import { useZone, ZONES } from './dateZones'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'

vi.mock('recharts', () => {
  const Pass = ({ children }: { children?: ReactNode }) => <div>{children}</div>
  return {
    LineChart: Pass,
    ResponsiveContainer: Pass,
    Line: ({ dataKey }: { dataKey: string }) => <div data-line={dataKey} />,
    ReferenceLine: ({ y }: { y?: number }) => <div data-ref={y} />,
    LabelList: () => null,
    XAxis: () => null,
    YAxis: () => null,
    CartesianGrid: () => null,
    Tooltip: () => null,
  }
})

const t = (from: number, rate: number, samePoint: number | null = null): RetentionTrendYear => ({
  from_year: from,
  to_year: from + 1,
  retention_rate: rate,
  base_count: 1000,
  returned_count: Math.round(rate * 1000),
  by_gender: [],
  by_grade: [],
  same_point_rate: samePoint,
})
const RETENTION = [t(2023, 0.697, 0.619), t(2024, 0.706, 0.627), t(2025, 0.655, 0.655)]

function y(year: number, total: number): YearMetrics {
  return {
    year,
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
const YEARS = [y(2023, 2000), y(2024, 2040), y(2025, 2080), y(2026, 1927)]

describe.each(ZONES)('trends dates in %s', (zone, tag) => {
  useZone(zone)

  it.each(['2026-01-01', '2026-10-15', '2026-12-31'])('RetentionRateLine at %s', (asOf) => {
    const { container } = render(
      <RetentionRateLine
        data={RETENTION}
        samePoint={{ asOf, noteN: 6, throughNextDay: false, pending: false }}
      />
    )
    expectFixture('date', `retention-rate-line-141-${asOf}-${tag}`, normalisedHtml(container))
  })

  it.each(['2026-01-01', '2026-10-15', '2026-12-31'])('YearByYearTable at %s', (asOf) => {
    const { container } = render(
      <YearByYearTable
        years={YEARS}
        live={{ year: 2026, priorYear: 2025, priorTotal: 1965, asOf, pending: false }}
      />
    )
    expectFixture('date', `year-by-year-table-59-${asOf}-${tag}`, normalisedHtml(container))
  })
})
