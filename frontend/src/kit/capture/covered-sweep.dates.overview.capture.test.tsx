// Kit capture 12c (date): Trends > Overview's same-registration-day sentence in two time zones (commit A).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import TrendsOverview from '../../pages/metrics/trends/TrendsOverview'
import { useZone, ZONES } from './dateZones'
import { normalisedOuterHtml } from './renderSnapshot'
import { expectFixture } from './fixture'

vi.mock('../../hooks/useMetricsSession', () => ({
  useMetricsSession: () => ({
    activeSessionTypes: ['main', 'embedded'],
    scopeHasTeens: false,
    includeTeenPipeline: false,
    setIncludeTeenPipeline: vi.fn(),
    expandedRetention: false,
    filterOptions: { sessionTypes: 'main,embedded' },
    selectedSessionCmId: null,
  }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({
  useCurrentYear: () => ({
    currentYear: 2026,
    availableYears: [2024, 2025, 2026],
    isTransitioning: false,
    isYearReady: true,
  }),
}))

const asOf = vi.hoisted(() => ({ value: '2026-10-15' }))

const enrollment = (year: number, scale: number) => ({
  year,
  total: 100 * scale,
  by_gender: [],
  by_grade: [
    { grade: 5, count: 20 * scale },
    { grade: 6, count: 30 * scale },
    { grade: 7, count: 25 * scale },
  ],
  by_summer_years: [
    { summer_years: 1, count: 40 * scale },
    { summer_years: 2, count: 30 * scale },
    { summer_years: 3, count: 20 * scale },
  ],
})

vi.mock('../../hooks/useRetentionTrends', () => ({
  useRetentionTrends: vi.fn(() => ({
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
      prior_basis: 'same_point',
      as_of_date: asOf.value,
      day_offset: 5,
      enrollment_by_year: [enrollment(2024, 1), enrollment(2025, 2), enrollment(2026, 3)],
    },
    isLoading: false,
    error: null,
  })),
}))
vi.mock('../../hooks/useMetrics', () => ({
  useHistoricalTrends: vi.fn(() => ({
    data: {
      years: [
        {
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
        },
      ],
    },
    isLoading: false,
    error: null,
  })),
  // Still on its way: a query's error is null until it fails, and a failed one changes the sentence
  useRegistrationMetrics: vi.fn(() => ({ data: undefined, error: null })),
}))
vi.mock('../../hooks/useSessionLineages', () => ({
  useSessionLineages: () => ({ data: undefined }),
}))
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

describe.each(ZONES)('trends overview dates in %s', (zone, tag) => {
  useZone(zone)

  it.each(['2026-01-01', '2026-10-15', '2026-12-31'])('same registration day %s', (day) => {
    asOf.value = day
    const { container } = render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <TrendsOverview />
      </QueryClientProvider>
    )
    const line = Array.from(container.querySelectorAll('p')).find((p) =>
      p.textContent.includes('at the same registration day')
    )
    if (!line) throw new Error('same-point sentence not rendered')
    expectFixture('date', `trends-overview-417-${day}-${tag}`, normalisedOuterHtml(line))
  })
})
