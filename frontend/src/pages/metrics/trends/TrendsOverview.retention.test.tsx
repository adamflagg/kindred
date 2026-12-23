/**
 * Trends compares retention with the same point last year (#3207 PR 11, rulings #86, #87, #89, #90):
 * the live point and its change (PM-9 A replaced the dashed same-day line) and the Year-by-Year table's Retention columns, while live; finals after.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

// --- module mocks ---

// Control mock state for useMetricsSession
const mockMetricsSession = {
  activeSessionTypes: ['main', 'embedded'] as readonly string[],
  get scopeHasTeens() {
    return this.activeSessionTypes.some((t) => t === 'scit' || t === 'tli')
  },
  includeTeenPipeline: false,
  setIncludeTeenPipeline: vi.fn(),
  expandedRetention: false,
  filterOptions: { sessionTypes: 'main,embedded' },
  selectedSessionCmId: null,
}

vi.mock('../../../hooks/useMetricsSession', () => ({
  useMetricsSession: () => mockMetricsSession,
}))

vi.mock('../../../hooks/useCurrentYear', () => ({
  useCurrentYear: () => ({
    currentYear: 2026,
    availableYears: [2024, 2025, 2026],
    isTransitioning: false,
    isYearReady: true,
  }),
}))

const mockRetentionTrends = {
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
}

vi.mock('../../../hooks/useRetentionTrends', () => ({
  useRetentionTrends: vi.fn(() => mockRetentionTrends),
}))

const mockHistoricalYear = {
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
}

vi.mock('../../../hooks/useMetrics', () => ({
  useHistoricalTrends: vi.fn(() => ({
    data: { years: [mockHistoricalYear] },
    isLoading: false,
    error: null,
  })),
  // The previous season read at this season's registration day (decision 7).
  useRegistrationMetrics: vi.fn(() => ({ data: undefined })),
}))

vi.mock('../../../hooks/useCompareYearFilter', () => ({
  useCompareYearFilter: (_p: number, _c: number | null, options: unknown) => ({
    options,
    ready: true,
  }),
}))

// Stub out recharts to avoid ResizeObserver issues in jsdom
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

// --- helpers ---

function renderWithClient() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={queryClient}>
      <TrendsOverview />
    </QueryClientProvider>
  )
}

import TrendsOverview from './TrendsOverview'
import { useRetentionTrends } from '../../../hooks/useRetentionTrends'
import { useHistoricalTrends, useRegistrationMetrics } from '../../../hooks/useMetrics'

const t = (from: number, rate: number, samePoint: number | null = null) => ({
  from_year: from,
  to_year: from + 1,
  retention_rate: rate,
  base_count: 1000,
  returned_count: Math.round(rate * 1000),
  by_gender: [],
  by_grade: [],
  same_point_rate: samePoint,
})

function unavailableTrends(reason: 'season_dates_unreadable' | 'no_registration_anchor') {
  vi.mocked(useRetentionTrends).mockReturnValue({
    data: {
      years: [t(2023, 0.697), t(2024, 0.706), t(2025, 0.712)],
      prior_basis: 'unavailable',
      prior_unavailable_reason: reason,
      enrollment_by_year: [],
    },
    isLoading: false,
    error: null,
  } as unknown as ReturnType<typeof useRetentionTrends>)
  vi.mocked(useRegistrationMetrics).mockReturnValue({
    data: {
      prior_basis: 'unavailable',
      prior_unavailable_reason: reason,
      total_enrolled: 2079,
    },
  } as unknown as ReturnType<typeof useRegistrationMetrics>)
}

function trends(live: boolean) {
  vi.mocked(useRetentionTrends).mockReturnValue({
    data: live
      ? {
          years: [t(2023, 0.697, 0.619), t(2024, 0.706, 0.627), t(2025, 0.655, 0.655)],
          prior_basis: 'same_point',
          as_of_date: '2025-10-16',
          day_offset: -27,
          prior_day_offset: -27,
          enrollment_by_year: [],
        }
      : {
          years: [t(2023, 0.697), t(2024, 0.706), t(2025, 0.712)],
          prior_basis: 'final',
          enrollment_by_year: [],
        },
    isLoading: false,
    error: null,
  } as unknown as ReturnType<typeof useRetentionTrends>)
}

beforeEach(() => {
  vi.clearAllMocks()
  mockMetricsSession.activeSessionTypes = ['main', 'embedded']
  vi.mocked(useHistoricalTrends).mockReturnValue({
    data: {
      years: [
        { ...mockHistoricalYear, year: 2024, total_enrolled: 2052 },
        { ...mockHistoricalYear, year: 2025, total_enrolled: 2079 },
        { ...mockHistoricalYear, year: 2026, total_enrolled: 1927 },
      ],
    },
    isLoading: false,
    error: null,
  } as unknown as ReturnType<typeof useHistoricalTrends>)
})

describe('while registration is live', () => {
  beforeEach(() => {
    trends(true)
    vi.mocked(useRegistrationMetrics).mockReturnValue({
      data: {
        prior_basis: 'same_point',
        as_of_date: '2025-10-16',
        day_offset: -27,
        total_enrolled: 1965,
      },
    } as unknown as ReturnType<typeof useRegistrationMetrics>)
  })

  it('says the basis', () => {
    renderWithClient()
    expect(screen.getByText('vs same point last year.')).toBeInTheDocument()
    expect(
      screen.getByText(/compared with each earlier year at the same registration day \(Oct 16\)/)
    ).toBeInTheDocument()
  })

  it('adds Retention and Retention change to the table, the live row to date', () => {
    renderWithClient()
    const table = screen.getByRole('table')
    expect(within(table).getByRole('button', { name: /^%4/ })).toBeInTheDocument()
    const row = within(table).getByText('2026', { selector: 'td' }).closest('tr')!
    expect(within(row).getByText('to date')).toBeInTheDocument()
    expect(within(row).getByText('▲ +2.8 pts')).toBeInTheDocument()
  })

  // PM-9 = A (owner, 2026-12-08): no dashed same-day line; the live point carries its change and the note
  it("names the live point's change with its note after the table's", () => {
    const { container } = renderWithClient()
    expect(container).not.toHaveTextContent('dashed: each year')
    expect(container).toHaveTextContent(/2026 so far: .+ vs 2025 at Oct 16 of its registration6/)
    expect(screen.getByText(/2026 so far is today's count/).closest('li')).toHaveTextContent(/^6\./)
  })
})

describe('after registration', () => {
  beforeEach(() => {
    trends(false)
    vi.mocked(useRegistrationMetrics).mockReturnValue({
      data: { prior_basis: 'final', total_enrolled: 2079 },
    } as unknown as ReturnType<typeof useRegistrationMetrics>)
  })

  it('has no live point, and reads final to final', () => {
    renderWithClient()
    expect(screen.queryByText(/so far:/)).not.toBeInTheDocument()
    expect(screen.getByText("vs last year's final.")).toBeInTheDocument()
    const row = within(screen.getByRole('table'))
      .getByText('2026', { selector: 'td' })
      .closest('tr')!
    expect(within(row).queryByText('to date')).not.toBeInTheDocument()
    expect(within(row).getByText('71.2%')).toBeInTheDocument()
  })
})

// MG-8: a season whose registration dates can't be used has no comparison, never final-vs-final.
describe("when the season's registration dates can't be used", () => {
  it('says so in one line instead of "vs last year\'s final"', () => {
    unavailableTrends('season_dates_unreadable')
    renderWithClient()
    expect(
      screen.getByText("No comparison: 2026's registration dates couldn't be read.")
    ).toBeInTheDocument()
    expect(screen.queryByText("vs last year's final.")).not.toBeInTheDocument()
    expect(screen.queryByText('vs same point last year.')).not.toBeInTheDocument()
  })

  it('says when the season has no registration dates set', () => {
    unavailableTrends('no_registration_anchor')
    renderWithClient()
    expect(
      screen.getByText('No comparison: 2026 has no registration dates set.')
    ).toBeInTheDocument()
  })

  it("leaves the newest row's change and retention change blank, not read against last year's final", () => {
    unavailableTrends('season_dates_unreadable')
    renderWithClient()
    const row = within(screen.getByRole('table'))
      .getByText('2026', { selector: 'td' })
      .closest('tr')!
    expect(within(row).queryByText(/152/)).not.toBeInTheDocument()
    expect(within(row).queryByText(/pts/)).not.toBeInTheDocument()
    // Earlier rows still compare final to final
    const earlier = within(screen.getByRole('table'))
      .getByText('2025', { selector: 'td' })
      .closest('tr')!
    expect(within(earlier).getByText(/27/)).toBeInTheDocument()
  })
})

// A length last year ran no camp session of is no program, never a gain from nothing (Today's words)
describe('when last year ran none of the picked length', () => {
  const original = mockMetricsSession.filterOptions
  beforeEach(() => {
    mockMetricsSession.filterOptions = {
      sessionTypes: 'main,embedded,ag',
      duration: '2.5-week',
    } as typeof original
  })
  afterEach(() => {
    mockMetricsSession.filterOptions = original
  })

  it("says so in one line and leaves the newest row's change blank", () => {
    trends(true)
    vi.mocked(useRegistrationMetrics).mockReturnValue({
      data: {
        prior_basis: 'same_point',
        as_of_date: '2025-10-16',
        day_offset: 40,
        total_enrolled: 0,
        length_not_run: true,
      },
    } as unknown as ReturnType<typeof useRegistrationMetrics>)
    renderWithClient()
    expect(screen.getByText('No 2.5-week program in 2025')).toBeInTheDocument()
    expect(screen.queryByText('vs same point last year.')).not.toBeInTheDocument()
    const row = within(screen.getByRole('table'))
      .getByText('2026', { selector: 'td' })
      .closest('tr')!
    expect(within(row).queryByText(/pts/)).not.toBeInTheDocument()
  })
})
