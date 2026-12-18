// Kit capture 09a (checkbox): the Camp -> Teen box on Trends. Harness follows
// TrendsOverview.retention.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import TrendsOverview from '../../pages/metrics/trends/TrendsOverview'
import { expectFixture } from './fixture'
import { boxSites } from './formsSites'

const mockMetricsSession = vi.hoisted(() => ({
  activeSessionTypes: ['main', 'embedded', 'scit'] as readonly string[],
  scopeHasTeens: true,
  includeTeenPipeline: false,
  setIncludeTeenPipeline: vi.fn(),
  expandedRetention: false,
  filterOptions: { sessionTypes: 'main,embedded,scit' },
  selectedSessionCmId: null,
}))
const HISTORICAL_YEAR = vi.hoisted(() => ({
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
}))
const RETENTION = vi.hoisted(() => ({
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
}))
const HISTORICAL = vi.hoisted(() => ({
  data: { years: [HISTORICAL_YEAR] },
  isLoading: false,
  error: null,
}))

vi.mock('../../hooks/useMetricsSession', () => ({ useMetricsSession: () => mockMetricsSession }))
vi.mock('../../hooks/useRetentionTrends', () => ({ useRetentionTrends: () => RETENTION }))
vi.mock('../../hooks/useMetrics', () => ({
  useHistoricalTrends: () => HISTORICAL,
  useRegistrationMetrics: () => ({ data: undefined }),
}))
vi.mock('../../hooks/useCompareYearFilter', () => ({
  useCompareYearFilter: (_p: number, _c: number | null, options: unknown) => options,
}))
vi.mock('../../hooks/useCurrentYear', () => ({
  useCurrentYear: () => ({
    currentYear: 2026,
    availableYears: [2024, 2025, 2026],
    isTransitioning: false,
    isYearReady: true,
  }),
}))
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })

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

describe('checkbox capture: trends', () => {
  it('TrendsOverview.controls', () => {
    const { container } = render(
      <QueryClientProvider client={client()}>
        <TrendsOverview />
      </QueryClientProvider>
    )
    expectFixture('checkbox', 'trends-overview-controls', boxSites(container))
  })
})
