/**
 * Forecast's last choice, Final (ruling 227, owner, 2026-12-27), and the pick in the link: it outlives the page, which goes
 * away the first time a season is opened, while the layout asks whether that season has anyone in it.
 */
import { render, screen, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, useLocation } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ForecastResponse, SessionForecast, WeekOption } from '../../../types/forecast'
import { sectionTotals } from '../../../test/forecastTotals'
import { pickedWeek as picked, pickWeek as pick } from '../../../test/forecastWeekMenu'

const mockFetch = vi.fn()
const season = { year: 2026 }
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
/** A season left out has not loaded its weeks yet. */
const weeks: Record<number, WeekOption[] | undefined> = {}
vi.mock('../../../hooks/useWeekOptions', () => ({
  useWeekOptions: (year: number) => ({ data: weeks[year], isPending: !weeks[year] }),
}))

const { default: ForecastPage } = await import('./ForecastPage')

const week = (n: number, over: Partial<WeekOption> = {}): WeekOption => ({
  week_number: n,
  day_offset: n * 7 - 1,
  label: `Week ${String(n)}`,
  is_today: false,
  ...over,
})
const today = week(5, { day_offset: 30, label: 'Week 5 (Today)', is_today: true })
const final = week(41, { day_offset: 410, label: 'Final', is_final: true })
const early = week(2, { day_offset: 8, label: 'Early Day 1', opening: 'early' })
const week0 = week(0, { day_offset: -1 })

const total: SessionForecast = {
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
}

/** The page at `link`, with the layout's gate around it. */
function show(link = '/') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const at = { search: '' }
  function Search() {
    at.search = useLocation().search
    return null
  }
  const page = (open: boolean) => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[link]}>
        <Search />
        {open ? <ForecastPage /> : <p>Loading...</p>}
      </MemoryRouter>
    </QueryClientProvider>
  )
  const view = render(page(true))
  return {
    at,
    /** Another season, opened for the first time. */
    goTo: (year: number) => {
      season.year = year
      view.rerender(page(false))
      view.rerender(page(true))
    },
  }
}

/** What the season's table was asked for, newest last. */
const asked = (year: number) =>
  mockFetch.mock.calls
    .map(([url]) => new URL(String(url), 'http://localhost').searchParams)
    .filter((q) => q.get('year') === String(year))
    .map((q) => q.get('opening') ?? q.get('day_offset') ?? 'now')

beforeEach(() => {
  vi.clearAllMocks()
  season.year = 2026
  weeks[2025] = [week(41), week(35), week(5), early, week(1), final]
  weeks[2026] = [week(41), week(35), week(5), early, week(1), week0, final]
  weeks[2027] = [today, early, week(4), week(1)]
  mockFetch.mockImplementation((url: string) => {
    const year = Number(new URL(url, 'http://localhost').searchParams.get('year'))
    const response: ForecastResponse = {
      year,
      sessions: [total],
      grand_total: {
        ...total,
        session_cm_id: 0,
        session_name: 'Grand Total',
        session_type: 'total',
      },
      week_number: null,
      day_offset: null,
      prior_basis: 'final',
      section_totals: sectionTotals([total]),
    }
    return Promise.resolve({ ok: true, json: () => Promise.resolve(response) })
  })
})

describe('Final', () => {
  it('reads the season as it is now, and says so', async () => {
    show()
    await pick('Final')
    expect(await screen.findByText(/^Final counts for 2026/)).toBeInTheDocument()
    expect(asked(2026).at(-1)).toBe('now')
    expect(await picked()).toBe('Final')
  })

  it('stays picked in another season that is over, and is Today in the live one', async () => {
    const { goTo } = show()
    await pick('Final')
    goTo(2025)
    expect(await screen.findByText(/^Final counts for 2025/)).toBeInTheDocument()
    expect(asked(2025)).toEqual(['now'])

    goTo(2027)
    expect(await screen.findByText(/^Budget goals and revenue projections/)).toBeInTheDocument()
    expect(await picked()).toBe('Week 5 (Today)')
  })

  it('is what a season reads with nothing picked, once no season has a Today', async () => {
    // From late August until the next season's sign-ups open
    weeks[2027] = [week(41), week(5), final]
    season.year = 2027
    const { at } = show()
    expect(await screen.findByText(/^Final counts for 2027/)).toBeInTheDocument()
    expect(await picked()).toBe('Final')
    expect(asked(2027)).toEqual(['now'])
    expect(at.search).toBe('')
  })
})

describe('the picked week', () => {
  it.each([
    ['Week 35', '244', '?week=35'],
    ['Week 1', '6', '?week=1'],
    ['Early Day 1', 'early', '?week=early'],
    ['Final', 'now', '?week=final'],
  ])('is kept the first time another season is opened: %s', async (label, read, link) => {
    const { at, goTo } = show()
    await pick(label)
    expect(at.search).toBe(link)
    goTo(2025)
    await waitFor(() => expect(asked(2025)).toEqual([read]))
    expect(await picked()).toBe(label)
  })

  it.each([
    ['?week=35', '244', 'Week 35'],
    ['?week=0', '-1', 'Week 0'],
    ['?week=final', 'now', 'Final'],
    ['?week=soon', '34', 'Week 5'],
  ])('opens from a link: %s', async (link, read, label) => {
    show(`/${link}`)
    expect(await picked()).toBe(label)
    expect(asked(2026)).toEqual([read])
  })

  it("leaves the page's own choice out of the link", async () => {
    const { at } = show('/?view=all')
    expect(await picked()).toBe('Week 5')
    expect(at.search).toBe('?view=all')
  })

  it('leaves the link with a week the live season has not reached, and with Today', async () => {
    const { at, goTo } = show('/?view=all')
    await pick('Week 35')
    goTo(2027)
    await waitFor(() => expect(asked(2027)).toEqual(['now']))
    expect(at.search).toBe('?view=all')

    await pick('Week 4')
    expect(at.search).toBe('?view=all&week=4')
    await pick('Week 5 (Today)')
    expect(at.search).toBe('?view=all')
  })

  it("leaves the link with an opening the season doesn't have: today's week was not picked", async () => {
    weeks[2025] = [week(41), week(5), week(1), final]
    const { at, goTo } = show('/?view=all')
    await pick('Early Day 1')
    goTo(2025)
    await waitFor(() => expect(asked(2025)).toEqual(['34']))
    expect(await picked()).toBe('Week 5')
    expect(at.search).toBe('?view=all')
  })

  it('says it is loading while a link waits for the weeks of its season', () => {
    weeks[2026] = undefined
    show('/?week=final')
    expect(screen.getByText('Loading forecast data...')).toBeInTheDocument()
    expect(asked(2026)).toEqual([])
  })
})

// From a season's sign-ups in November until the last program of the season before, in December (question 260)
describe('a season still running while the next one signs up', () => {
  beforeEach(() => {
    season.year = 2026
    weeks[2026] = [
      week(54, { day_offset: 376, label: 'Week 54 (Today)', is_today: true }),
      week(53),
      week(41),
      week(5),
      early,
      week(1),
    ]
  })

  it("opens on the newest season's week, as a finished one does, and can be read as of today", async () => {
    const { at } = show('/?view=all')
    expect(await picked()).toBe('Week 5')
    expect(asked(2026)).toEqual(['34'])

    await pick('Week 54 (Today)')
    expect(await screen.findByText(/^Budget goals and revenue projections/)).toBeInTheDocument()
    expect(asked(2026).at(-1)).toBe('now')
    expect(await picked()).toBe('Week 54 (Today)')
    expect(at.search).toBe('?view=all&week=today')
  })

  it('leaves the link in the newest season, where nothing picked is Today', async () => {
    const { at, goTo } = show('/?view=all&week=today')
    expect(await picked()).toBe('Week 54 (Today)')
    goTo(2027)
    await waitFor(() => expect(asked(2027)).toEqual(['now']))
    expect(await picked()).toBe('Week 5 (Today)')
    expect(at.search).toBe('?view=all')
  })

  it("is on the newest season's week again in a season that is over: its Today is not a week there", async () => {
    const { at, goTo } = show('/?week=today')
    await picked()
    goTo(2025)
    await waitFor(() => expect(asked(2025)).toEqual(['34']))
    expect(at.search).toBe('')
  })

  it('reads Final, picked in a finished season, as of today', async () => {
    season.year = 2025
    const { at, goTo } = show('/?week=final')
    expect(await picked()).toBe('Final')
    goTo(2026)
    await waitFor(() => expect(asked(2026)).toEqual(['now']))
    expect(await picked()).toBe('Week 54 (Today)')
    expect(at.search).toBe('?week=today')
  })

  it.each([2025, 2026])("waits for %s's own weeks with nothing picked", (year) => {
    season.year = year
    weeks[year] = undefined
    show()
    expect(screen.getByText('Loading forecast data...')).toBeInTheDocument()
    expect(asked(year)).toEqual([])
  })

  it.each(['', '?week=priority'])(
    "waits for the newest season's week before it reads anything: '%s'",
    async (link) => {
      const newest = weeks[2027]
      weeks[2027] = undefined
      const { goTo } = show(`/${link}`)
      expect(screen.getByText('Loading forecast data...')).toBeInTheDocument()
      expect(asked(2026)).toEqual([])

      weeks[2027] = newest
      goTo(2026)
      expect(await picked()).toBe('Week 5')
      expect(asked(2026)).toEqual(['34'])
    }
  )

  it("reads its own Today, or a week, without waiting for the newest season's", async () => {
    weeks[2027] = undefined
    show('/?week=today')
    await waitFor(() => expect(asked(2026)).toEqual(['now']))
    show('/?week=5')
    await waitFor(() => expect(asked(2026)).toEqual(['now', '34']))
  })

  it('waits for its weeks before it reads a link to Today', () => {
    weeks[2026] = undefined
    show('/?week=today')
    expect(screen.getByText('Loading forecast data...')).toBeInTheDocument()
    expect(asked(2026)).toEqual([])
  })
})
