/**
 * Trends compares retention with the same point last year (#3207 PR 11, rulings #86, #87, #89, #90):
 * the live point and its change (PM-9 A replaced the dashed same-day line) and the Year-by-Year table's Retention columns, while live; finals after.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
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

vi.mock('../../../hooks/useSessionLineages', () => ({
  useSessionLineages: () => ({ data: undefined }),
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

vi.mock('../../../utils/csvExport', async (original) => ({
  ...(await original<typeof import('../../../utils/csvExport')>()),
  downloadCsv: vi.fn(),
}))

import TrendsOverview from './TrendsOverview'
import { downloadCsv } from '../../../utils/csvExport'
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
      years: [t(2023, 0.552), t(2024, 0.561), t(2025, 0.577)],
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
      total_enrolled: 1680,
    },
  } as unknown as ReturnType<typeof useRegistrationMetrics>)
}

function trends(live: boolean) {
  vi.mocked(useRetentionTrends).mockReturnValue({
    data: live
      ? {
          years: [t(2023, 0.552, 0.457), t(2024, 0.561, 0.468), t(2025, 0.502, 0.502)],
          prior_basis: 'same_point',
          as_of_date: '2025-10-16',
          day_offset: -27,
          enrollment_by_year: [],
        }
      : {
          years: [t(2023, 0.552), t(2024, 0.561), t(2025, 0.577)],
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
        { ...mockHistoricalYear, year: 2024, total_enrolled: 1653 },
        { ...mockHistoricalYear, year: 2025, total_enrolled: 1680 },
        { ...mockHistoricalYear, year: 2026, total_enrolled: 1530 },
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
        total_enrolled: 1550,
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
    expect(within(row).getByText('▲ +3.4 pts')).toBeInTheDocument()
  })

  // PM-9 = A (owner, 2026-12-08): no dashed same-day line; the live point carries its change and the note
  it("names the live point's change with its note after the table's", () => {
    const { container } = renderWithClient()
    expect(container).not.toHaveTextContent('dashed: each year')
    expect(container).toHaveTextContent(/2026 so far: .+ vs 2025 at Oct 16 of its registration6/)
    expect(screen.getByText(/2026 so far is today's count/).closest('li')).toHaveTextContent(/^6\./)
  })
})

describe("while registration is live, with an earlier season's registration dates not read", () => {
  const unread = (years: number[], as_of_date = '2025-10-16', blank = years) => {
    trends(true)
    const { data, ...rest } = vi.mocked(useRetentionTrends)(2026, {})
    vi.mocked(useRetentionTrends).mockReturnValue({
      ...rest,
      data: {
        ...data,
        as_of_date,
        dates_unread: years,
        years: data?.years.map((y) =>
          blank.includes(y.to_year) ? { ...y, same_point_rate: null } : y
        ),
      },
    } as unknown as ReturnType<typeof useRetentionTrends>)
    vi.mocked(useRegistrationMetrics).mockReturnValue({
      data: { prior_basis: 'same_point', as_of_date: '2025-10-16', total_enrolled: 1550 },
    } as unknown as ReturnType<typeof useRegistrationMetrics>)
    return renderWithClient()
  }
  const live = () =>
    within(screen.getByRole('table')).getByText('2026', { selector: 'td' }).closest('tr')!

  it('keeps this season to date, compared with last year, and names the season left out', () => {
    const { container } = unread([2024])
    expect(
      screen.getByText(
        /The registration dates of 2024 could not be loaded, so 2026's retention is not compared with it\./
      )
    ).toBeInTheDocument()
    expect(within(live()).getByText('to date')).toBeInTheDocument()
    expect(within(live()).getByText('▲ +3.4 pts')).toBeInTheDocument()
    expect(container).toHaveTextContent(/2026 so far: .+ vs 2025 at Oct 16 of its registration/)
    expect(
      screen.getByText(/compared with every other earlier year at the same registration day/)
    ).toBeInTheDocument()
  })

  it('says it in the file of the table too', () => {
    unread([2024])
    fireEvent.click(screen.getByRole('button', { name: /CSV/ }))
    expect(vi.mocked(downloadCsv).mock.calls.at(-1)![0]).toContain(
      "The registration dates of 2024 could not be loaded, so 2026's retention is not compared with it."
    )
  })

  it("keeps this season's point to date, with no change, when last year's are the ones missing", () => {
    const { container } = unread([2025], '2024-10-17')
    expect(within(live()).getByText('to date')).toBeInTheDocument()
    expect(within(live()).queryByText(/pts/)).toBeNull()
    expect(screen.queryByText('vs same point last year.')).toBeNull()
    expect(container).toHaveTextContent(/2026 so far6/)
    expect(screen.getByText(/2026 so far is today's count/)).not.toHaveTextContent(
      /Its change compares/
    )
  })

  it('claims no comparison with an earlier year when none could be read', () => {
    unread([2024, 2025], '2026-10-16')
    expect(
      screen.getByText(/dates of 2024 and 2025 .+ not compared with them\./)
    ).toBeInTheDocument()
    expect(screen.queryByText('vs same point last year.')).toBeNull()
    expect(screen.queryByText("vs last year's final.")).toBeNull()
  })

  it('claims no same-day comparison when last year has no registration dates set', () => {
    unread([], '2024-10-17', [2025])
    vi.mocked(useRegistrationMetrics).mockReturnValue({
      data: { prior_basis: 'final', total_enrolled: 1680 },
    } as unknown as ReturnType<typeof useRegistrationMetrics>)
    cleanup()
    renderWithClient()
    expect(within(live()).getByText('to date')).toBeInTheDocument()
    expect(screen.queryByText('vs same point last year.')).toBeNull()
    expect(screen.queryByText(/could not be loaded/)).toBeNull()
  })

  it('says nothing of a season that is not on the page', () => {
    unread([2021])
    expect(screen.queryByText(/could not be loaded/)).toBeNull()
  })
})

describe('after registration', () => {
  beforeEach(() => {
    trends(false)
    vi.mocked(useRegistrationMetrics).mockReturnValue({
      data: { prior_basis: 'final', total_enrolled: 1680 },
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
    expect(within(row).getByText('57.7%')).toBeInTheDocument()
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
    expect(within(row).queryByText(/150/)).not.toBeInTheDocument()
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
