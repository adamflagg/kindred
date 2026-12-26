/**
 * Forecast at Day 1 of a registration opening (owner, 2026-12-22): each season is read at the end of the day after its own opening, never at the same count of days since the first.
 */
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ForecastResponse, SessionForecast, WeekOption } from '../../../types/forecast'
import { sectionTotals } from '../../../test/forecastTotals'

const mockFetch = vi.fn()
const season = { year: 2027 }
vi.mock('../../../hooks/useCurrentYear', () => ({
  useCurrentYear: () => ({ currentYear: season.year, availableYears: [2025, 2026, 2027] }),
}))
vi.mock('../../../hooks/useMetricsSession', () => ({
  useMetricsSession: () => ({
    selectedSessionCmId: null,
    selectedDuration: null,
    sessionTypesParam: 'main,embedded,ag,quest',
    sessions: [],
  }),
}))
vi.mock('../../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: mockFetch, isAuthenticated: true }),
}))
interface Weeks {
  data?: WeekOption[]
  isPending: boolean
}
const weeks: Record<number, Weeks> = {}
vi.mock('../../../hooks/useWeekOptions', () => ({ useWeekOptions: (year: number) => weeks[year] }))

const { default: ForecastPage } = await import('./ForecastPage')

const loaded = (data: WeekOption[]): Weeks => ({ data, isPending: false })
const today: WeekOption = {
  week_number: 5,
  day_offset: 30,
  label: 'Week 5 (Today)',
  is_today: true,
}
const week = (n: number): WeekOption => ({
  week_number: n,
  day_offset: n * 7 - 1,
  label: `Week ${String(n)}`,
  is_today: false,
})
const early: WeekOption = {
  week_number: 2,
  day_offset: 8,
  label: 'Early Day 1 · Mar 9',
  is_today: false,
  opening: 'early',
}

const row = (over: Partial<SessionForecast>): SessionForecast => ({
  session_cm_id: 9100002,
  session_name: 'Session 2',
  session_type: 'main',
  participant_goal: null,
  price: null,
  enrolled: 90,
  waitlisted: null,
  pct_of_goal: null,
  prior_year_count: 80,
  two_year_prior_count: 70,
  participants_vs_budget: null,
  participants_vs_prior_year: 10,
  budget_revenue: null,
  actual_revenue: null,
  revenue_delta: null,
  revenue_pct: null,
  enrolled_boys: 40,
  enrolled_girls: 50,
  ...over,
})
const SESSIONS = [
  row({}),
  row({ session_cm_id: 9100500, session_name: 'Quest 1', session_type: 'quest', enrolled: 12 }),
]
function serve(over: Partial<ForecastResponse> = {}) {
  const response: ForecastResponse = {
    year: season.year,
    sessions: SESSIONS,
    grand_total: row({ session_cm_id: 0, session_name: 'Grand Total', session_type: 'total' }),
    week_number: null,
    day_offset: null,
    prior_basis: 'same_point',
    section_totals: sectionTotals(SESSIONS),
    ...over,
  }
  mockFetch.mockResolvedValue({ ok: true, json: () => Promise.resolve(response) })
}
const AT_EARLY: Partial<ForecastResponse> = {
  opening: 'early',
  week_number: 2,
  day_offset: 8,
  as_of_date: '2027-03-10',
  prior_as_of_date: '2026-03-16',
}

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  // A new element each time: the same one would let React skip the page when only a mock changed
  const page = () => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ForecastPage />
      </MemoryRouter>
    </QueryClientProvider>
  )
  const view = render(page())
  return { again: () => view.rerender(page()) }
}

const asked = () =>
  mockFetch.mock.calls.map(([url]) => new URL(String(url), 'http://localhost').searchParams)
const picker = () => screen.findByRole<HTMLSelectElement>('combobox', { name: 'Forecast week' })
const pickEarly = async () => userEvent.selectOptions(await picker(), early.label)

beforeEach(() => {
  vi.clearAllMocks()
  season.year = 2027
  weeks[2025] = loaded([week(4), week(3)])
  weeks[2026] = loaded([{ ...early, day_offset: 14 }, week(5), week(4)])
  weeks[2027] = loaded([today, early, week(4), week(3)])
})

describe('Forecast at Day 1 of an opening', () => {
  it('asks for the opening, not for a day, and says the day each season is read at', async () => {
    serve()
    show()
    await picker()
    serve(AT_EARLY)
    await pickEarly()

    const line = await screen.findByText(/^Enrollment through/)
    expect(line).toHaveTextContent(
      'Enrollment through Mar 10, 2027, the day after early registration opened. Prior Yr is through Mar 16, 2026.'
    )
    expect(asked().at(-1)?.get('opening')).toBe('early')
    expect(asked().at(-1)?.has('day_offset')).toBe(false)
  })

  it("says only this season's day when last year had no such opening", async () => {
    serve({ ...AT_EARLY, prior_as_of_date: null })
    show()
    await pickEarly()
    const line = await screen.findByText(/^Enrollment through/)
    expect(line).toHaveTextContent(/early registration opened\.$/)
  })

  it('a week still asks for its day', async () => {
    serve()
    show()
    await userEvent.selectOptions(await picker(), 'Week 3')
    await waitFor(() => expect(asked().at(-1)?.get('day_offset')).toBe('20'))
    expect(asked().at(-1)?.has('opening')).toBe(false)
  })

  it('stays on the opening in another season that has it', async () => {
    serve(AT_EARLY)
    const { again } = show()
    await pickEarly()
    season.year = 2026
    again()
    await waitFor(() => expect(asked().at(-1)?.get('year')).toBe('2026'))
    expect(asked().at(-1)?.get('opening')).toBe('early')
    expect((await picker()).selectedOptions[0]).toHaveTextContent('Early Day 1')
  })

  it("never asks a season for an opening it doesn't have", async () => {
    serve(AT_EARLY)
    const { again } = show()
    await pickEarly()
    await waitFor(() => expect(asked().at(-1)?.get('opening')).toBe('early'))

    // Its dates are not in yet, so whether it has that opening is not known
    const options = weeks[2025]!
    weeks[2025] = { isPending: true }
    season.year = 2025
    again()
    expect(asked().some((q) => q.get('year') === '2025')).toBe(false)

    weeks[2025] = options
    again()
    await waitFor(() => expect(asked().at(-1)?.get('year')).toBe('2025'))
    await waitFor(() => expect(asked().at(-1)?.get('day_offset')).toBe('27'))
    expect(asked().some((q) => q.get('year') === '2025' && q.has('opening'))).toBe(false)
  })

  it('reads a season with no dates to pick from as it is now', async () => {
    serve(AT_EARLY)
    const { again } = show()
    await pickEarly()
    weeks[2025] = loaded([])
    season.year = 2025
    again()
    await waitFor(() => expect(asked().at(-1)?.get('year')).toBe('2025'))
    expect(asked().at(-1)?.has('opening')).toBe(false)
  })
})

describe('Forecast, changing seasons with a week in force', () => {
  const goTo = async (year: number, again: () => void) => {
    season.year = year
    again()
    await waitFor(() => expect(asked().at(-1)?.get('year')).toBe(String(year)))
  }
  const liveRead = (year: number) =>
    waitFor(() =>
      expect(
        screen.getByText(`Budget goals and revenue projections for ${String(year)}`)
      ).toBeInTheDocument()
    )
  /** The days the table was asked for in that season; null is the live read. */
  const daysAsked = (year: number) =>
    mockFetch.mock.calls
      .map(([url]) => new URL(String(url), 'http://localhost'))
      .filter((u) => u.pathname === '/api/metrics/forecast')
      .filter((u) => u.searchParams.get('year') === String(year))
      .map((u) => u.searchParams.get('day_offset'))

  it.each([
    ['mid-week', today],
    ["on a week's last day", { ...today, day_offset: 34 }],
  ])('comes back from a past season to Today, %s', async (_when, liveToday) => {
    weeks[2027] = loaded([liveToday, week(4), week(3)])
    serve()
    const { again } = show()
    await picker()
    await goTo(2026, again)
    await waitFor(() => expect(daysAsked(2026)).toContain('34'))

    season.year = 2027
    again()
    await liveRead(2027)
    expect((await picker()).selectedOptions[0]).toHaveTextContent('Week 5 (Today)')
    // The live read, never this week as it stood on a day
    expect(daysAsked(2027)).toEqual([null])
  })

  it('drops the week in a season whose registration has not opened', async () => {
    season.year = 2026
    weeks[2027] = loaded([])
    serve()
    const { again } = show()
    await userEvent.selectOptions(await picker(), 'Week 4')
    await waitFor(() => expect(daysAsked(2026)).toContain('27'))

    await goTo(2027, again)
    expect(daysAsked(2027)).toEqual([null])
    await liveRead(2027)

    // Gone for good, not waiting behind the season
    season.year = 2026
    again()
    await liveRead(2026)
  })

  it.each([
    ['while its weeks load', { isPending: true }],
    ['when its weeks fail to load', { isPending: false }],
  ])('keeps the week %s', async (_when, notLoaded) => {
    season.year = 2026
    weeks[2027] = notLoaded
    serve()
    const { again } = show()
    await userEvent.selectOptions(await picker(), 'Week 4')
    await goTo(2027, again)
    expect(daysAsked(2027)).toEqual(['27'])

    weeks[2027] = loaded([today, week(4), week(3)])
    again()
    expect((await picker()).selectedOptions[0]).toHaveTextContent('Week 4')
  })
})
