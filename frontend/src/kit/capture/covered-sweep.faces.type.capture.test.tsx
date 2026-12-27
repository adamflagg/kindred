// Capture proof for family `type` (12b, commit A): the money text of the Forecast page and the
// Camperships Today heroes, drawn from the UNMIGRATED code. Goldens are exact strings (no whitespace
// folding), through the rendered page so they survive the helpers moving into the kit. Harnesses
// follow ForecastPage.test.tsx and TodayHeroes.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import { BUDGET, SOURCES } from '../../components/camperships/today/todayFixtures'
import { DevelopmentHero, FinanceHero } from '../../components/camperships/today/TodayHeroes'
import type { ForecastResponse, SessionForecast } from '../../types/forecast'
import { NO_PROGRAMS } from '../../test/forecastPrograms'
import { sectionTotals } from '../../test/forecastTotals'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'
import { CAPTURE_WAIT } from './wait'

const mockFetch = vi.fn()
globalThis.fetch = mockFetch

vi.mock('../../hooks/useCurrentYear', () => ({
  useCurrentYear: () => ({ currentYear: 2026, availableYears: [2024, 2025, 2026] }),
}))
vi.mock('../../hooks/useMetricsSession', () => ({
  useMetricsSession: () => ({
    selectedSessionCmId: null,
    selectedSession: undefined,
    sessions: [],
    isLoading: false,
    setSelectedSessionCmId: vi.fn(),
    clearSession: vi.fn(),
    viewMode: 'all' as const,
    setViewMode: vi.fn(),
    activeSessionTypes: ['main', 'embedded', 'ag', 'quest'],
    sessionTypesParam: 'main,embedded,ag,quest',
    campSessions: [],
    questSessions: [],
    expandedRetention: false,
    setExpandedRetention: vi.fn(),
    compareYear: null,
    setCompareYear: vi.fn(),
    isComparing: false,
  }),
}))
vi.mock('../../lib/pocketbase', () => ({ pb: { authStore: { token: 'test-token' } } }))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: mockFetch, isAuthenticated: true }),
}))
vi.mock('../../hooks/useWeekOptions', () => ({ useWeekOptions: () => ({ data: [] }) }))

const VALUES = [null, 0, 1800, 941978.5, -1200]

function session(i: number, value: number | null): SessionForecast {
  return {
    session_cm_id: 1001 + i,
    session_name: `Session ${String(i + 1)}`,
    session_type: 'main',
    participant_goal: 100,
    price: 5000,
    enrolled: 80,
    waitlisted: 3,
    pct_of_goal: 80,
    prior_year_count: 75,
    two_year_prior_count: 70,
    participants_vs_budget: -20,
    participants_vs_prior_year: 5,
    budget_revenue: value,
    actual_revenue: value,
    revenue_delta: value,
    revenue_pct: 80,
    enrolled_boys: null,
    enrolled_girls: null,
  }
}

const VIEW = { year: 2027, asOf: { kind: 'live' } } as const

describe('type capture 12b: money text', () => {
  it('ForecastPage.tsx:251,:254,:259 revenue cells over null, 0, 1800, 941978.5 and -1200', async () => {
    const response: ForecastResponse = {
      year: 2026,
      sessions: VALUES.map((v, i) => session(i, v)),
      grand_total: {
        ...session(9, 1800),
        session_cm_id: 0,
        session_name: 'Grand Total',
        session_type: 'total',
        price: null,
      },
      week_number: null,
      day_offset: null,
      prior_basis: 'final',
      section_totals: sectionTotals(VALUES.map((v, i) => session(i, v))),
    }
    mockFetch.mockImplementation(async (url: string) => ({
      ok: true,
      json: async () => (url.includes('/forecast/programs') ? NO_PROGRAMS : response),
    }))
    const { default: ForecastPage } = await import('../../pages/metrics/registration/ForecastPage')
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter>
          <ForecastPage />
        </MemoryRouter>
      </QueryClientProvider>
    )
    await waitFor(() => expect(screen.getByText('Session 5')).toBeInTheDocument(), CAPTURE_WAIT)
    const out: Record<string, string[]> = {}
    for (const [i, v] of VALUES.entries()) {
      const row = screen.getByText(`Session ${String(i + 1)}`).closest('tr')!
      out[String(v)] = Array.from(row.querySelectorAll('td.lg\\:table-cell'))
        .slice(-4)
        .slice(0, 3)
        .map((td) => td.textContent)
    }
    expectFixture('type', 'forecast-page-money', JSON.stringify(out, null, 2))
  })

  it('TodayHeroes.tsx:126-259 finance and development heroes (money in every title and caption)', () => {
    const wrap = (ui: React.ReactElement) => render(<MemoryRouter>{ui}</MemoryRouter>)
    const finance = wrap(<FinanceHero budget={BUDGET} view={VIEW} />)
    const financeHtml = normalisedHtml(finance.container)
    finance.unmount()
    const dev = wrap(
      <DevelopmentHero sources={SOURCES} helped={521} families={0} fold={null} view={VIEW} />
    )
    expectFixture(
      'type',
      'today-model-money',
      JSON.stringify({ finance: financeHtml, development: normalisedHtml(dev.container) }, null, 2)
    )
  })
})
