/**
 * Analytics › Today (#3207 PR 8): the page to the approved mock (round 4) and the owner's rulings.
 * Each card loads on its own and fails on its own, with "Try again" (D-UNCOVERED).
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import userEvent from '@testing-library/user-event'
import TodayPage from './TodayPage'
import { useComparisonRegistrationData } from '../../../hooks/useComparisonRegistrationData'
import { useRegistrationMetrics } from '../../../hooks/useMetrics'
import { useDrilldown } from '../../../hooks/useDrilldown'
import { useTodayRecent, useTodaySessions } from '../../../hooks/useToday'
import { useVelocity } from '../../../hooks/useVelocity'
import { useMetricsSession } from '../../../hooks/useMetricsSession'
import { DELTA_INK } from '../../../utils/deltaTokens'
import { picked } from '../../../test/pickedContext'
import type { MetricsSession } from '../../../hooks/useMetricsSessions'
import { setSessionNames } from '../../../utils/sessionNameBook'
import type { RegistrationMetrics } from '../../../types/metrics'
import type { ApiRecentSignups, ApiTodaySessions } from '../../../types/api-types'
import { storeSessionNames } from '../../../test/sessionNames'

storeSessionNames()

const setFilter = vi.fn()

vi.mock('../../../hooks/useComparisonRegistrationData', () => ({
  useComparisonRegistrationData: vi.fn(),
}))
vi.mock('../../../hooks/useMetrics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../hooks/useMetrics')>()),
  useRegistrationMetrics: vi.fn(),
}))
vi.mock('../../../hooks/useToday', () => ({
  useTodaySessions: vi.fn(),
  useTodayRecent: vi.fn(),
}))
vi.mock('../../../hooks/useVelocity', () => ({ useVelocity: vi.fn() }))
vi.mock('../../../hooks/useCurrentYear', () => ({
  useCurrentYear: vi.fn(() => ({ currentYear: 2027 })),
}))
vi.mock('../../../hooks/useRegistrationDates', () => ({
  usePriorityRegDate: vi.fn(() => '2026-11-11'),
}))
vi.mock('../../../hooks/useDrilldown', () => ({
  useDrilldown: vi.fn(() => ({ setFilter, drilldownModal: null })),
}))
vi.mock('../../../hooks/useDrilldownAttendees', () => ({
  useDrilldownAttendees: () => ({
    data: ['Pilar Birdsong', 'Tariq Castellanos'].map((name, i) => ({
      person_id: 1000001 + i,
      first_name: name.split(' ')[0],
      last_name: name.split(' ')[1],
      status: 'enrolled',
      is_returning: true,
      session_name: 'Session 2',
      session_cm_id: 1000200,
      enrollment_date: '2027-02-09 20:00:00.000Z',
    })),
    isLoading: false,
    error: null,
  }),
}))
vi.mock('../../../hooks/useMetricsSession', () => ({ useMetricsSession: vi.fn() }))
// Session 3 runs in two parts this season (a split)
vi.mock('../../../hooks/useSessionLineages', async () => {
  const { lineageMap, loadedLineages } = await import('../../../test/lineageFixtures')
  const split = lineageMap(
    [1000301, 1000302].map((cm_id) => ({ year: 2027, cm_id, key: 'SUM:three', role: 'part' }))
  )
  return { useSessionLineages: () => loadedLineages(split) }
})

function session(over: Record<string, unknown> = {}) {
  return {
    selectedSessionCmId: null,
    selectedSession: undefined,
    sessions: [],
    activeSessionTypes: ['main', 'embedded', 'ag'],
    sessionTypesParam: 'main,embedded,ag',
    durationParam: undefined,
    filterOptions: { sessionTypes: 'main,embedded,ag' },
    ...over,
  } as unknown as ReturnType<typeof useMetricsSession>
}

function reg(year: number, over: Partial<RegistrationMetrics> = {}): RegistrationMetrics {
  return {
    year,
    total_enrolled: 880,
    total_waitlisted: 64,
    total_cancelled: 131,
    by_gender: [],
    by_grade: [],
    by_session: [],
    by_years_at_camp: [],
    new_vs_returning: {
      new_count: 188,
      returning_count: 692,
      new_percentage: 21,
      returning_percentage: 79,
    },
    ...over,
  }
}

const PRIOR_SAME_POINT = reg(2026, {
  total_enrolled: 902,
  total_waitlisted: null,
  total_cancelled: 122,
  prior_basis: 'same_point',
  day_offset: 90,
  as_of_date: '2026-02-09',
})

function q<T>(data: T | undefined, over: Record<string, unknown> = {}) {
  return {
    data,
    isLoading: false,
    error: null,
    refetch: vi.fn(),
    isPlaceholderData: false,
    ...over,
  }
}

function withHero({
  primary = reg(2027),
  prior = PRIOR_SAME_POINT,
  applied = 0,
  incomplete = 0,
  error = null as Error | null,
} = {}) {
  vi.mocked(useComparisonRegistrationData).mockReturnValue({
    primary: q(primary, { error }),
    comparison: q(prior),
    isComparing: true,
  } as unknown as ReturnType<typeof useComparisonRegistrationData>)
  vi.mocked(useRegistrationMetrics).mockImplementation(
    (_year, options) =>
      q(
        reg(2027, {
          total_enrolled: options?.statuses === 'applied' ? applied : incomplete,
        })
      ) as unknown as ReturnType<typeof useRegistrationMetrics>
  )
}

const SESSIONS: ApiTodaySessions = {
  year: 2027,
  prior_year: 2026,
  limited_threshold: 95,
  season_has_goals: true,
  prior_basis: 'same_point',
  day_offset: 90,
  as_of_date: '2026-02-09',
  total: { prior: 104 + 268, compared_enrolled: 109 + 277, outside_rows: {} },
  rows: [
    {
      session_cm_id: 1000901,
      session_name: 'Starter Camp',
      session_type: 'embedded',
      enrolled: 109,
      waitlisted: 6,
      max: 120,
      goal: 115,
      prior: 104,
      parts: [
        { label: 'Girls', enrolled: 51, waitlisted: 2, prior: 50 },
        { label: 'Boys', enrolled: 47, waitlisted: 4, prior: 54 },
        { label: 'AG', enrolled: 11, waitlisted: 0, prior: 0 },
      ],
    },
    {
      session_cm_id: 1000200,
      session_name: 'Session 2',
      session_type: 'main',
      enrolled: 277,
      waitlisted: 28,
      max: 288,
      goal: null,
      prior: 268,
      parts: [
        { label: 'Girls', enrolled: 134, waitlisted: 10, prior: 130 },
        { label: 'Boys', enrolled: 131, waitlisted: 16, prior: 126 },
        { label: 'AG', enrolled: 12, waitlisted: 2, prior: 12 },
      ],
    },
  ],
}

const RECENT: ApiRecentSignups = {
  year: 2027,
  since: '2027-02-03',
  today: '2027-02-09',
  enrollments: 9,
  waitlist_joins: 3,
  lines: [
    {
      person_id: 1000002,
      first_name: 'Liam',
      last_name: 'Garcia',
      day: '2027-02-09',
      sessions: ['Starter Camp', 'Session 4'],
      is_new: true,
      is_second: false,
    },
    {
      person_id: 1000003,
      first_name: 'Olivia',
      last_name: 'Chen',
      day: '2027-02-08',
      sessions: ['Session 2'],
      is_new: false,
      is_second: true,
    },
  ],
}

const VELOCITY = {
  year: 2027,
  prior_basis: 'same_point' as const,
  season_start: '2026-11-11',
  combined: {
    year: 2027,
    weekly: [],
    daily: [
      { date: '2026-11-11', day_offset: 0, gross_enrolled: 500, enrolled: 500, cancelled: 0 },
      { date: '2027-02-09', day_offset: 90, gross_enrolled: 1010, enrolled: 951, cancelled: 0 },
    ],
  },
  by_session: [],
  prior_years: [
    {
      year: 2026,
      at_current_point: 1109,
      daily: [
        { date: '2025-11-12', day_offset: 0, gross_enrolled: 480, enrolled: 480, cancelled: 0 },
        { date: '2026-02-09', day_offset: 90, gross_enrolled: 1180, enrolled: 1109, cancelled: 0 },
        { date: '2026-08-01', day_offset: 262, gross_enrolled: 1290, enrolled: 1211, cancelled: 0 },
      ],
      weekly: [],
    },
  ],
  phase_markers: [],
  current_day_offset: 90,
  today_day_offset: 90,
}

function Where() {
  const loc = useLocation()
  return <span data-testid="where">{loc.search}</span>
}

function renderPage(path = '/analytics/today') {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route
          path="/analytics/today"
          element={
            <>
              <TodayPage />
              <Where />
            </>
          }
        />
      </Routes>
    </MemoryRouter>
  )
}

beforeEach(() => {
  setFilter.mockReset()
  vi.mocked(useMetricsSession).mockReturnValue(session())
  withHero()
  vi.mocked(useTodaySessions).mockReturnValue(
    q(SESSIONS) as unknown as ReturnType<typeof useTodaySessions>
  )
  vi.mocked(useTodayRecent).mockReturnValue(
    q(RECENT) as unknown as ReturnType<typeof useTodayRecent>
  )
  vi.mocked(useVelocity).mockReturnValue(q(VELOCITY) as unknown as ReturnType<typeof useVelocity>)
})

const hero = () => screen.getByTestId('today-hero')
const fill = () => screen.getByTestId('today-fill')
const recent = () => screen.getByTestId('today-recent')

describe('Today › hero (enrolled campers)', () => {
  it('shows this summer, the registration day and the enrolled campers', () => {
    renderPage()
    expect(within(hero()).getByRole('heading', { name: 'Summer 2027' })).toBeInTheDocument()
    expect(hero()).toHaveTextContent('Registration day 91')
    expect(within(hero()).getByTestId('hero-figure')).toHaveTextContent('880')
  })

  it.each([
    ['season_dates_unreadable', 2027],
    ['registration_dates_unreadable', 2026],
  ] as const)(
    'says whose registration dates could not be read, and asks again: %s',
    (reason, whose) => {
      withHero({
        prior: reg(2026, { prior_basis: 'unavailable', prior_unavailable_reason: reason }),
      })
      renderPage()
      const words = `No comparison: ${String(whose)}'s registration dates couldn't be read`
      expect(hero()).toHaveTextContent(`${words}.`)
      // The numbered note gives the same reason, never that they are not set (its first words are bold: read whole)
      expect(document.body).toHaveTextContent(`${words}, so there is no same registration day`)
      expect(document.body).not.toHaveTextContent("aren't set")
      expect(within(hero()).getByTestId('hero-figure')).toHaveTextContent('880')
      expect(within(hero()).getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    }
  )

  it.each([
    ['season_dates_unreadable', "No comparison: 2027's registration dates couldn't be read."],
    ['registration_dates_unreadable', "No comparison: 2026's registration dates couldn't be read."],
  ] as const)(
    'Session fill keeps its rows and says why they have no comparison: %s',
    (reason, words) => {
      const refetch = vi.fn()
      vi.mocked(useTodaySessions).mockReturnValue(
        q(
          { ...SESSIONS, prior_basis: null, prior_unavailable_reason: reason },
          { refetch }
        ) as unknown as ReturnType<typeof useTodaySessions>
      )
      renderPage()
      expect(fill()).toHaveTextContent(words)
      expect(within(fill()).getAllByRole('table').length).toBeGreaterThan(0)
      fireEvent.click(within(fill()).getByRole('button', { name: 'Try again' }))
      expect(refetch).toHaveBeenCalledOnce()
    }
  )

  it('says nothing more when no registration dates are set', () => {
    vi.mocked(useTodaySessions).mockReturnValue(
      q({
        ...SESSIONS,
        prior_basis: null,
        prior_unavailable_reason: 'no_registration_anchor',
      }) as unknown as ReturnType<typeof useTodaySessions>
    )
    renderPage()
    expect(fill()).not.toHaveTextContent('No comparison:')
  })

  it('compares with the same day last year, red when behind', () => {
    renderPage()
    const change = within(hero()).getByTestId('hero-change')
    expect(change).toHaveTextContent('▼ 22')
    expect(change.className).toContain(DELTA_INK.bad)
    expect(hero()).toHaveTextContent('vs same day 2026')
  })

  it('splits enrolled campers into Returning and New to camp, with last year marked', () => {
    renderPage()
    expect(hero()).toHaveTextContent('Returning 692')
    expect(hero()).toHaveTextContent('New to camp 188')
    expect(hero()).toHaveTextContent('2026 same day: 902')
  })

  it('names one session in the title when the scope picks it', () => {
    vi.mocked(useMetricsSession).mockReturnValue(
      session({
        selectedSessionCmId: 1000200,
        selectedSession: { cm_id: 1000200, name: 'Session 2' },
      })
    )
    renderPage()
    expect(within(hero()).getByRole('heading', { name: 'Session 2, 2027' })).toBeInTheDocument()
  })

  describe('a picked session staff gave a short name', () => {
    const given = (cm_id: number, name: string, short_name: string) => ({
      ...{ year: 2027, cm_id, name, session_type: 'main', parent_id: 0, short_name, tiny_name: '' },
    })
    afterEach(() => storeSessionNames())

    it('is called by it in the title and in Session fill', () => {
      setSessionNames([given(1000200, 'Session 2', 'Second Session')])
      vi.mocked(useMetricsSession).mockReturnValue(
        session({
          selectedSessionCmId: 1000200,
          selectedSession: { cm_id: 1000200, name: 'Session 2', year: 2027 },
        })
      )
      vi.mocked(useTodaySessions).mockReturnValue(
        q({
          ...SESSIONS,
          rows: SESSIONS.rows.filter((r) => r.session_name === 'Session 2'),
        }) as unknown as ReturnType<typeof useTodaySessions>
      )
      renderPage()
      expect(
        within(hero()).getByRole('heading', { name: 'Second Session, 2027' })
      ).toBeInTheDocument()
      const fill = within(screen.getByTestId('today-fill'))
      expect(fill.getByText(/^Second Session by cabin group/)).toBeInTheDocument()
      expect(fill.queryByText('Session 2')).toBeNull()
    })

    it('part by part when it runs in parts', () => {
      setSessionNames([given(1000302, 'Session 3 South', 'South Three')])
      vi.mocked(useMetricsSession).mockReturnValue(
        session({
          selectedSessionCmId: 1000301,
          selectedSession: { cm_id: 1000301, name: 'Session 3 North', year: 2027 },
        })
      )
      vi.mocked(useTodaySessions).mockReturnValue(
        q({
          ...SESSIONS,
          picked_parts: ['Session 3 North', 'Session 3 South'],
        }) as unknown as ReturnType<typeof useTodaySessions>
      )
      renderPage()
      expect(screen.getByText('Session 3 North and South Three, 2027')).toBeInTheDocument()
      expect(vi.mocked(useDrilldown).mock.lastCall?.[0]).toMatchObject({
        countedTogether: 'Session 3 North and South Three',
      })
    })

    it('with every part of a split beside the others when several are picked (#3513)', () => {
      const season = [
        { cm_id: 1000200, name: 'Session 2', year: 2027, session_type: 'main' },
        { cm_id: 1000301, name: 'Session 3 North', year: 2027, session_type: 'main' },
        { cm_id: 1000302, name: 'Session 3 South', year: 2027, session_type: 'main' },
      ] as MetricsSession[]
      vi.mocked(useMetricsSession).mockReturnValue(
        session({ ...picked('?session=1000200,1000301', season), sessions: season })
      )
      renderPage()
      const names = 'Session 2 + Session 3 North + Session 3 South'
      expect(screen.getByText(`${names}, 2027`)).toBeInTheDocument()
      expect(vi.mocked(useDrilldown).mock.lastCall?.[0]).toMatchObject({ countedTogether: names })
    })
  })

  it('never shows a "started" pill (owner, 2026-10-14)', () => {
    renderPage()
    expect(screen.queryByText(/started/i)).toBeNull()
  })
})

describe('Today › other statuses', () => {
  it('Cancelled turns red when it rises; Waitlisted has no comparison at the same point', () => {
    renderPage()
    const cancelled = within(hero()).getByTestId('status-Cancelled')
    expect(cancelled).toHaveTextContent('131')
    const change = within(cancelled).getByTestId('status-change')
    expect(change).toHaveTextContent('▲ 9')
    expect(change.className).toContain(DELTA_INK.bad)
    expect(within(hero()).getByTestId('status-Waitlisted')).toHaveTextContent('—')
  })

  it('shows Waiting for approval and Incomplete only when non-zero (decision 14)', () => {
    renderPage()
    expect(within(hero()).queryByTestId('status-Waiting for approval')).toBeNull()
    expect(within(hero()).queryByTestId('status-Incomplete')).toBeNull()
  })

  describe('a count that could not be loaded', () => {
    const failing = (failed: string[]) => {
      const reads = new Map<string, ReturnType<typeof q>>()
      vi.mocked(useRegistrationMetrics).mockImplementation((_year, options) => {
        const status = String(options?.statuses)
        const read =
          reads.get(status) ??
          (failed.includes(status)
            ? q(undefined, { error: new Error('no answer'), isFetched: true })
            : q(reg(2027, { total_enrolled: 0 }), { isFetched: true }))
        reads.set(status, read)
        return read as unknown as ReturnType<typeof useRegistrationMetrics>
      })
      renderPage()
      return reads
    }

    it('keeps its row with a dash, and says so with Try again', () => {
      const reads = failing(['applied'])
      const row = within(hero()).getByTestId('status-Waiting for approval')
      expect(row).toHaveTextContent('Waiting for approval ›—')
      expect(row).not.toHaveTextContent('0')
      expect(within(hero()).queryByTestId('status-Incomplete')).toBeNull()
      expect(hero()).toHaveTextContent('Waiting for approval could not be loaded.')
      fireEvent.click(within(hero()).getByRole('button', { name: 'Try again' }))
      expect(reads.get('applied')?.refetch).toHaveBeenCalledOnce()
      expect(reads.get('incomplete')?.refetch).not.toHaveBeenCalled()
    })

    it('names both when both failed', () => {
      failing(['applied', 'incomplete'])
      expect(within(hero()).getByTestId('status-Incomplete')).toHaveTextContent('—')
      expect(hero()).toHaveTextContent('Waiting for approval and Incomplete could not be loaded.')
    })

    // A read with no data loses its error while it is asked again, and is handed the last scope's figure meanwhile
    it.each([
      ['nothing', undefined, false],
      ["another filter's count", reg(2027, { total_enrolled: 9 }), true],
    ])('keeps the dash while Try again waits, with %s to draw', (_, data, isPlaceholderData) => {
      vi.mocked(useRegistrationMetrics).mockImplementation(
        (_year, options) =>
          (options?.statuses === 'applied'
            ? q(data, { isFetched: true, isPlaceholderData })
            : q(reg(2027, { total_enrolled: 0 }), {
                isFetched: true,
              })) as unknown as ReturnType<typeof useRegistrationMetrics>
      )
      renderPage()
      expect(within(hero()).getByTestId('status-Waiting for approval')).toHaveTextContent(
        'Waiting for approval ›—'
      )
      expect(hero()).toHaveTextContent('Waiting for approval could not be loaded.')
    })

    it('has no row while the first read is on its way', () => {
      vi.mocked(useRegistrationMetrics).mockImplementation(
        () =>
          q(undefined, { isLoading: true, isFetched: false }) as unknown as ReturnType<
            typeof useRegistrationMetrics
          >
      )
      renderPage()
      expect(within(hero()).queryByTestId('status-Waiting for approval')).toBeNull()
      expect(hero()).not.toHaveTextContent('could not be loaded')
    })
  })

  it('its links keep what is picked, and the season (#3513)', () => {
    withHero({ applied: 3, incomplete: 2 })
    renderPage('/analytics/today?year=2027&session=quests%2C1002&fill=max')
    const analytics = screen
      .getAllByRole('link')
      .map((link) => link.getAttribute('href') ?? '')
      .filter((href) => href.startsWith('/analytics/'))
    expect(new Set(analytics.map((href) => href.split('?')[0]))).toEqual(
      new Set([
        '/analytics/registration/waitlist',
        '/analytics/registration/cancellations',
        '/analytics/registration/overview',
        '/analytics/registration/availability',
        '/analytics/trends/velocity',
      ])
    )
    for (const href of analytics) {
      expect(href.split('?')[1]).toBe('year=2027&session=quests%2C1002')
    }
  })

  it('Waiting for approval and Incomplete link to Overview like Waitlisted and Cancelled (OQ-122)', () => {
    withHero({ applied: 3, incomplete: 2 })
    renderPage()
    for (const label of ['Waiting for approval', 'Incomplete']) {
      expect(
        within(within(hero()).getByTestId(`status-${label}`)).getByRole('link')
      ).toHaveAttribute('href', '/analytics/registration/overview')
    }
  })

  it('shows who waits for approval as its own row, never added into Enrolled', () => {
    withHero({ applied: 3 })
    renderPage()
    expect(within(hero()).getByTestId('status-Waiting for approval')).toHaveTextContent('3')
    expect(within(hero()).getByTestId('hero-figure')).toHaveTextContent('880')
    expect(hero()).not.toHaveTextContent('Applied')
  })
})

describe('Today › while the office catches up with an opening', () => {
  const line = () => within(hero()).queryByTestId('waiting-line')
  const sessionChanges = () =>
    within(fill())
      .getAllByText(/^[▲▼] /)
      .map((e) => e.className)

  it('says how many are waiting in place of the shortfall, and turns the changes grey', () => {
    withHero({ applied: 140 })
    renderPage()
    expect(line()).toHaveTextContent('140 waiting for approval, so this will rise')
    expect(hero()).not.toHaveTextContent('Short of')
    expect(hero()).toHaveTextContent('2026 same day: 902')
    const change = within(hero()).getByTestId('hero-change')
    expect(change).toHaveTextContent('▼ 22')
    expect(change.className).toContain(DELTA_INK.neutral)
    expect(sessionChanges().every((c) => c.includes(DELTA_INK.neutral))).toBe(true)
  })

  it('keeps the colour of Cancelled, which approvals do not move', () => {
    withHero({ applied: 140 })
    renderPage()
    const cancelled = within(hero()).getByTestId('status-Cancelled')
    expect(within(cancelled).getByTestId('status-change').className).toContain(DELTA_INK.bad)
  })

  it('is an ordinary page with 25 or fewer waiting', () => {
    withHero({ applied: 25 })
    renderPage()
    expect(line()).toBeNull()
    expect(hero()).toHaveTextContent('Short of')
    expect(within(hero()).getByTestId('hero-change').className).toContain(DELTA_INK.bad)
    expect(sessionChanges().some((c) => c.includes(DELTA_INK.good))).toBe(true)
  })

  it('says nothing once the season is over, or with no comparison beside it', () => {
    withHero({ applied: 140 })
    vi.mocked(useVelocity).mockReturnValue(
      q({ ...VELOCITY, prior_basis: 'final' }) as unknown as ReturnType<typeof useVelocity>
    )
    const { unmount } = renderPage()
    expect(line()).toBeNull()
    unmount()

    vi.mocked(useVelocity).mockReturnValue(q(VELOCITY) as unknown as ReturnType<typeof useVelocity>)
    withHero({ applied: 140, prior: reg(2026, { prior_basis: 'unavailable' }) })
    renderPage()
    expect(line()).toBeNull()
  })
})

describe('Today › Session fill', () => {
  it("lists this year's sessions in session order, each against its own match", () => {
    renderPage()
    const rows = within(fill()).getAllByRole('row')
    const names = rows.map((r) => within(r).queryAllByRole('cell')[0]?.textContent ?? '')
    expect(names).toEqual(['', 'Starter Camp', 'Session 2', '2 sessions'])
    expect(within(rows[1]!).getAllByRole('cell').at(-1)).toHaveTextContent('▲ 5 · 104')
  })

  it('totals every session in both years, with no grey row when each has a match', () => {
    renderPage()
    const total = within(fill()).getAllByRole('row').at(-1)!
    expect(total).toHaveTextContent('386') // 109 + 277
    expect(total).toHaveTextContent('▲ 14 · 372') // vs 104 + 268
    expect(fill()).not.toHaveTextContent(/Not offered|Second place|compared/)
  })

  it("a grey row says what the total counts and no session shows, in Forecast's words", () => {
    vi.mocked(useTodaySessions).mockReturnValue(
      q({
        ...SESSIONS,
        total: {
          prior: 104 + 268 + 22 + 1,
          compared_enrolled: 109 + 277,
          outside_rows: {
            camp: [
              {
                kind: 'not_offered',
                prior_year_count: 22,
                prior_parts: [{ name: 'Session 7', prior: 22, folded: false }],
              },
              { kind: 'repeats', prior_year_count: 1 },
            ],
          },
        },
      }) as unknown as ReturnType<typeof useTodaySessions>
    )
    renderPage()
    const [gone, twice, total] = within(fill()).getAllByRole('row').slice(-3)
    const texts = (r: HTMLElement) =>
      within(r)
        .getAllByRole('cell')
        .map((c) => c.textContent)
    expect(texts(gone!)).toEqual(['Not offered in 2027 · Session 7', '▼ 22 · 22'])
    expect(texts(twice!)).toEqual(['Second place, same camper', '▼ 1 · 1'])
    expect(texts(total!).at(-1)).toBe('▼ 9 · 395') // the rows' +14, less 22 and 1
    expect(within(gone!).getByText('▼ 22').className).not.toContain('red')
  })

  describe('a session split in two this year', () => {
    const part = (over: Partial<ApiTodaySessions['rows'][number]>) => ({
      session_cm_id: 1000301,
      session_name: 'Session 3 North',
      session_type: 'main',
      enrolled: 60,
      waitlisted: 0,
      max: 72,
      goal: 70,
      prior: null,
      parts: [
        { label: 'Girls' as const, enrolled: 30, waitlisted: 0, prior: null },
        { label: 'Boys' as const, enrolled: 30, waitlisted: 0, prior: null },
      ],
      ...over,
    })
    const SPLIT = [
      part({ prior: 100, compared_enrolled: 106, split_with: ['Session 3 South'] }),
      part({
        session_cm_id: 1000302,
        session_name: 'Session 3 South',
        enrolled: 50,
        split_with: ['Session 3 North'],
      }),
    ]
    const lastCell = (name: string) => {
      const row = within(screen.getByTestId('today-fill')).getByText(name).closest('tr')
      return within(row!).getAllByRole('cell').at(-1)
    }

    it('compares both parts together, and neither reads as new', () => {
      vi.mocked(useTodaySessions).mockReturnValue(
        q({
          ...SESSIONS,
          rows: [...SESSIONS.rows, ...SPLIT],
          total: {
            prior: 104 + 268 + 100,
            compared_enrolled: 109 + 277 + 60 + 50,
            outside_rows: { camp: [{ kind: 'repeats', enrolled: 4 }] },
          },
        }) as unknown as ReturnType<typeof useTodaySessions>
      )
      renderPage()
      expect(lastCell('Session 3 North')).toHaveTextContent(
        '▲ 6 · 100106 together with Session 3 South'
      )
      expect(lastCell('Session 3 South')).toHaveTextContent(/^counted with Session 3 North$/)
      expect(screen.queryByText(/new this year/)).toBeNull()
      // The four in both parts count twice in the total: 109 + 277 + 60 + 50 against 104 + 268 + 100
      expect(lastCell('Second place, same camper')).toHaveTextContent('▲ 4 · 0')
      expect(lastCell('4 sessions')).toHaveTextContent(/^▲ 24 · 472$/)
      expect(screen.getByText(/they compare with it together/)).toBeInTheDocument()
    })

    it('a pick of one part lists both parts as sessions, not as cabin groups', () => {
      vi.mocked(useMetricsSession).mockReturnValue(
        session({
          selectedSessionCmId: 1000301,
          selectedSession: { cm_id: 1000301, name: 'Session 3 North' },
        })
      )
      vi.mocked(useTodaySessions).mockReturnValue(
        q({
          ...SESSIONS,
          total: null,
          rows: SPLIT,
          picked_parts: ['Session 3 North', 'Session 3 South'],
        }) as unknown as ReturnType<typeof useTodaySessions>
      )
      renderPage('/analytics/today?fill=goal')
      const fill = within(screen.getByTestId('today-fill'))
      expect(fill.getByText(/^2 sessions · counted/)).toBeInTheDocument()
      expect(fill.queryByText(/by cabin group/)).toBeNull()
      expect(fill.getByRole('columnheader', { name: 'Session' })).toBeInTheDocument()
      const total = fill.getByText('2 sessions').closest('tr')
      expect(within(total!).getAllByRole('cell')[2]).toHaveTextContent('140') // both goals
      // The summer card names what it counts: both parts
      expect(screen.getByText('Session 3 North and Session 3 South, 2027')).toBeInTheDocument()
    })

    it('a pick counts every part in the summer card and lists them in its drill-downs', () => {
      const filterOptions = { sessionTypes: 'main,embedded,ag', sessionCmId: 1000301 }
      vi.mocked(useMetricsSession).mockReturnValue(
        session({
          selectedSessionCmId: 1000301,
          selectedSession: { cm_id: 1000301, name: 'Session 3 North' },
          filterOptions,
        })
      )
      renderPage()
      const card = expect.objectContaining({ ...filterOptions, allParts: true })
      expect(vi.mocked(useComparisonRegistrationData).mock.lastCall?.[2]).toEqual(card)
      for (const call of vi.mocked(useRegistrationMetrics).mock.calls) expect(call[1]).toEqual(card)
      expect(vi.mocked(useDrilldown).mock.lastCall?.[0]).toMatchObject({ allParts: true })
      expect(vi.mocked(useDrilldown).mock.lastCall?.[0].countedTogether).toBeUndefined()
    })

    it("a picked split's lists name the sessions they count", () => {
      vi.mocked(useMetricsSession).mockReturnValue(
        session({
          selectedSessionCmId: 1000301,
          selectedSession: { cm_id: 1000301, name: 'Session 3 North' },
        })
      )
      vi.mocked(useTodaySessions).mockReturnValue(
        q({
          ...SESSIONS,
          total: null,
          rows: SPLIT,
          picked_parts: ['Session 3 North', 'Session 3 South'],
        }) as unknown as ReturnType<typeof useTodaySessions>
      )
      renderPage()
      expect(vi.mocked(useDrilldown).mock.lastCall?.[0]).toMatchObject({
        countedTogether: 'Session 3 North and Session 3 South',
      })
    })

    it('with no session picked it asks for nothing new', () => {
      renderPage()
      expect(vi.mocked(useComparisonRegistrationData).mock.lastCall?.[2]).not.toHaveProperty(
        'allParts'
      )
    })
  })

  it("a merge's tooltip takes off the campers who held both halves, and the note says so", async () => {
    const merged = {
      session_cm_id: 1000601,
      session_name: 'Session 6',
      session_type: 'main',
      enrolled: 50,
      waitlisted: 0,
      max: 60,
      goal: null,
      prior: 50,
      merged: true,
      prior_parts: [
        { name: 'Session 6 East', prior: 50, folded: false },
        { name: 'Session 6 West', prior: 50, folded: false },
        { name: 'in more than one', prior: -50, folded: false },
      ],
      parts: [{ label: '', enrolled: 50, waitlisted: 0, prior: null }],
    }
    vi.mocked(useTodaySessions).mockReturnValue(
      q({ ...SESSIONS, rows: [...SESSIONS.rows, merged] }) as unknown as ReturnType<
        typeof useTodaySessions
      >
    )
    renderPage()
    const cell = within(screen.getByText('Session 6').closest('tr')!).getAllByRole('cell').at(-1)!
    expect(cell).toHaveTextContent('level · 50')
    await userEvent.hover(within(cell).getByRole('button'))
    expect((await screen.findByText('2026:')).parentElement).toHaveTextContent(
      '2026: Session 6 East 50 · Session 6 West 50 · in more than one −50'
    )
    expect(screen.getByText(/a camper in more than one of them counts once/)).toBeInTheDocument()
  })

  it('a session new this year reads "new this year" and counts in the total\'s change', () => {
    vi.mocked(useTodaySessions).mockReturnValue(
      q({
        ...SESSIONS,
        total: { prior: 104 + 268, compared_enrolled: 109 + 277 + 20, outside_rows: {} },
        rows: [
          ...SESSIONS.rows,
          {
            session_cm_id: 1000950,
            session_name: 'Session 5',
            session_type: 'main',
            enrolled: 20,
            waitlisted: 0,
            max: 40,
            goal: null,
            prior: null,
            parts: [
              { label: 'Girls', enrolled: 10, waitlisted: 0, prior: null },
              { label: 'Boys', enrolled: 10, waitlisted: 0, prior: null },
            ],
          },
        ],
      }) as unknown as ReturnType<typeof useTodaySessions>
    )
    renderPage()
    const rows = within(fill()).getAllByRole('row')
    const s5 = rows.find((r) => within(r).queryAllByRole('cell')[0]?.textContent === 'Session 5')
    expect(within(s5!).getAllByRole('cell').at(-1)).toHaveTextContent('— new this year')
    const cells = within(rows.at(-1)!).getAllByRole('cell')
    expect(cells[0]).toHaveTextContent('3 sessions')
    expect(cells[1]).toHaveTextContent('406') // every session's enrolled: 109 + 277 + 20
    expect(cells.at(-1)).toHaveTextContent('▲ 34 · 372') // 406 vs 104 + 268
  })

  describe('the Fill switch (owner, 2026-12-23: the budget goal by default)', () => {
    const pressed = (name: string) =>
      expect(within(fill()).getByRole('button', { name })).toHaveAttribute('aria-pressed', 'true')
    const answer = (data: ApiTodaySessions | undefined, over: Record<string, unknown> = {}) =>
      vi
        .mocked(useTodaySessions)
        .mockReturnValue(q(data, over) as unknown as ReturnType<typeof useTodaySessions>)
    const NO_GOALS: ApiTodaySessions = {
      ...SESSIONS,
      season_has_goals: false,
      rows: SESSIONS.rows.map((r) => ({ ...r, goal: null })),
    }
    // A note's words span its bolded term and the rest, so read the whole line after its number
    const note = (words: RegExp) =>
      screen
        .queryAllByRole('listitem')
        .find((line) => words.test(line.textContent.replace(/^\d+\.\s*/, ''))) ?? null

    it('keeps its order: Capacity, then Budget goal', () => {
      renderPage()
      const names = within(fill())
        .getAllByRole('button')
        .map((button) => button.textContent)
        .filter((name) => name === 'Budget goal' || name === 'Capacity')
      expect(names).toEqual(['Capacity', 'Budget goal'])
    })

    it('defaults to Budget goal, with goals and no open places', () => {
      renderPage()
      pressed('Budget goal')
      expect(within(fill()).getByRole('columnheader', { name: /Goal/ })).toBeInTheDocument()
      expect(within(fill()).queryByRole('columnheader', { name: /Open places/ })).toBeNull()
      expect(fill()).not.toHaveTextContent('11 available')
      expect(within(fill()).getByRole('link', { name: /Forecast/ })).toHaveAttribute(
        'href',
        '/analytics/registration/forecast'
      )
      expect(note(/^Fill: Goal is the participant goal/)).toBeInTheDocument()
    })

    it('a season with no goal entered opens on Capacity, with open places for the whole session', () => {
      answer(NO_GOALS)
      renderPage()
      pressed('Capacity')
      expect(within(fill()).getByRole('columnheader', { name: /^Max/ })).toBeInTheDocument()
      expect(within(fill()).getAllByRole('row')[2]!).toHaveTextContent('11 available')
      expect(fill()).not.toHaveTextContent(/Girls|Boys|AG/)
      expect(within(fill()).getByRole('link', { name: /Availability/ })).toHaveAttribute(
        'href',
        '/analytics/registration/availability'
      )
      expect(note(/^Fill: Capacity is the most campers/)).toBeInTheDocument()
    })

    it("a pick that shows no goal stays on Budget goal: the season's goals decide", () => {
      answer({ ...NO_GOALS, season_has_goals: true })
      renderPage()
      pressed('Budget goal')
      expect(fill()).toHaveTextContent('goal not set yet')
    })

    it('an explicit fill in the address wins, either way', () => {
      renderPage('/analytics/today?fill=max')
      pressed('Capacity')
      cleanup()
      answer(NO_GOALS)
      renderPage('/analytics/today?fill=goal')
      pressed('Budget goal')
    })

    it('a link kept from when it read Bunk plan opens on Capacity', () => {
      renderPage('/analytics/today?fill=plan')
      pressed('Capacity')
    })

    it('a choice is written to the address, Capacity and Budget goal both', () => {
      renderPage()
      expect(screen.getByTestId('where')).not.toHaveTextContent('fill=')
      fireEvent.click(within(fill()).getByRole('button', { name: 'Capacity' }))
      expect(screen.getByTestId('where')).toHaveTextContent('fill=max')
      pressed('Capacity')
      fireEvent.click(within(fill()).getByRole('button', { name: 'Budget goal' }))
      expect(screen.getByTestId('where')).toHaveTextContent('fill=goal')
      pressed('Budget goal')
    })

    it('while Session fill loads, neither basis is described; later notes keep their numbers', () => {
      answer(undefined, { isLoading: true })
      renderPage()
      expect(note(/^Fill: /)).toBeNull()
      const pace = note(/^Pace: /)!.textContent
      cleanup()
      answer(SESSIONS)
      renderPage()
      expect(note(/^Fill: Goal/)).toBeInTheDocument()
      expect(note(/^Pace: /)!.textContent).toBe(pace)
    })

    it('a failed Session fill has no basis to describe, and the notes skip no number', () => {
      answer(undefined, { error: new Error('boom') })
      renderPage()
      expect(note(/^Fill: /)).toBeNull()
      const numbers = screen
        .getAllByRole('listitem')
        .map((line) => /^(\d+)\./.exec(line.textContent)?.[1])
        .filter((n) => n !== undefined)
        .map(Number)
      expect(numbers).toEqual(numbers.map((_, i) => i + 1))
    })

    it('while Session fill loads, an explicit fill is described at once', () => {
      answer(undefined, { isLoading: true })
      renderPage('/analytics/today?fill=max')
      expect(note(/^Fill: Capacity is the most campers/)).toBeInTheDocument()
    })
  })

  it('a session with no Max reads "Max not set", with no pill, and stays out of the total', () => {
    const rows = SESSIONS.rows.map((r) => (r.session_cm_id === 1000200 ? { ...r, max: null } : r))
    vi.mocked(useTodaySessions).mockReturnValue(
      q({ ...SESSIONS, rows }) as unknown as ReturnType<typeof useTodaySessions>
    )
    renderPage('/analytics/today?fill=max')
    const [, , s2, total] = within(fill()).getAllByRole('row')
    expect(s2!).toHaveTextContent('Max not set')
    expect(s2!).not.toHaveTextContent(/left|full/)
    expect(total!).toHaveTextContent('38612091%')
  })

  it("one session picked: its cabin groups have no Max, and its total is the session's", () => {
    vi.mocked(useMetricsSession).mockReturnValue(
      session({
        selectedSessionCmId: 1000200,
        selectedSession: { cm_id: 1000200, name: 'Session 2' },
      })
    )
    vi.mocked(useTodaySessions).mockReturnValue(
      q({ ...SESSIONS, total: null, rows: [SESSIONS.rows[1]!] }) as unknown as ReturnType<
        typeof useTodaySessions
      >
    )
    renderPage('/analytics/today?fill=max')
    const [, girls, , , total] = within(fill()).getAllByRole('row')
    expect(girls!).toHaveTextContent('Girls134Max is set per session')
    expect(total!).toHaveTextContent('Session 227728896%11 available')
  })

  it('a season with no Max typed says so once, in the head', () => {
    const rows = SESSIONS.rows.map((r) => ({ ...r, max: null }))
    vi.mocked(useTodaySessions).mockReturnValue(
      q({ ...SESSIONS, rows }) as unknown as ReturnType<typeof useTodaySessions>
    )
    renderPage('/analytics/today?fill=max')
    expect(screen.getAllByText(/· Max not set/)).toHaveLength(1)
    expect(within(fill()).queryByRole('columnheader', { name: /^Max/ })).toBeNull()
  })

  it('a session with no goal reads "goal not set yet"', () => {
    renderPage('/analytics/today?fill=goal')
    const s2 = within(fill()).getAllByRole('row')[2]!
    expect(s2).toHaveTextContent('goal not set yet')
  })

  it("names the all-gender cabin a session's goal waits on", () => {
    const missing = ['All-Gender Cabin-Session 2 (7th & 8th grades)']
    const rows = SESSIONS.rows.map((r) =>
      r.session_cm_id === 1000200 ? { ...r, goal_missing: missing } : r
    )
    vi.mocked(useTodaySessions).mockReturnValue(
      q({
        ...SESSIONS,
        rows,
        session_types: { 'All-Gender Cabin-Session 2 (7th & 8th grades)': 'ag' },
      }) as unknown as ReturnType<typeof useTodaySessions>
    )
    renderPage('/analytics/today?fill=goal')
    expect(within(fill()).getAllByRole('row')[2]!).toHaveTextContent(
      'goal not set yet for AG 2 (7-8)'
    )
  })

  it('a failed load offers "Try again" in this card only (per-card isolation)', () => {
    const refetch = vi.fn()
    vi.mocked(useTodaySessions).mockReturnValue(
      q(undefined, { error: new Error('boom'), refetch }) as unknown as ReturnType<
        typeof useTodaySessions
      >
    )
    renderPage()
    fireEvent.click(within(fill()).getByRole('button', { name: 'Try again' }))
    expect(refetch).toHaveBeenCalled()
    expect(within(hero()).getByTestId('hero-figure')).toHaveTextContent('880')
    expect(recent()).toHaveTextContent('Liam Garcia')
  })
})

describe('Today › a length picked: a plain filter (owner, 2026-12-23)', () => {
  const LONG = SESSIONS.rows[1]!
  const byLength = (over: Partial<ApiTodaySessions>): ApiTodaySessions => ({
    ...SESSIONS,
    durations: ['2-week'],
    rows: [LONG],
    length: {
      durations: ['2-week'],
      prior: 302,
      counted: [
        { name: 'Session 4', prior: 201, folded: false },
        { name: 'Session 2a', prior: 101, folded: false },
      ],
      missing_year: null,
    },
    lengths: {
      rows: [
        {
          length: '2-week',
          session_cm_ids: [LONG.session_cm_id],
          prior: 302,
          prior_sessions: [
            { name: 'Session 2a', prior: 101, folded: false },
            { name: 'Session 4', prior: 201, folded: false },
          ],
        },
      ],
    },
    ...over,
  })
  const pick = (duration: string, data: ApiTodaySessions) => {
    // The session filter's own scope for a length holds the teen programs too
    const sessionTypes = 'main,embedded,ag,scit,tli'
    vi.mocked(useMetricsSession).mockReturnValue(
      session({
        selectedDuration: duration,
        durationParam: duration,
        activeSessionTypes: sessionTypes.split(','),
        sessionTypesParam: sessionTypes,
        filterOptions: { sessionTypes, duration },
      })
    )
    vi.mocked(useTodaySessions).mockReturnValue(
      q(data) as unknown as ReturnType<typeof useTodaySessions>
    )
  }
  const tables = () => within(fill()).getAllByRole('table')
  const lengths = () => screen.getByTestId('today-lengths')
  const rowTexts = (table: HTMLElement) =>
    within(table)
      .getAllByRole('row')
      .slice(1)
      .map((r) =>
        within(r)
          .getAllByRole('cell')
          .map((c) => c.textContent)
      )
  const NONE = byLength({
    durations: ['2.5-week'],
    length: { durations: ['2.5-week'], prior: null, counted: [], missing_year: 2026 },
    lengths: {
      rows: [
        {
          length: '2.5-week',
          session_cm_ids: [LONG.session_cm_id],
          prior: null,
          prior_sessions: [],
        },
      ],
    },
  })

  it('a session keeps its own match and the length its own figure, one row each and no total', () => {
    pick('2-week', byLength({}))
    renderPage('/analytics/today?fill=max')
    const [sessions] = tables()
    expect(rowTexts(sessions!)).toHaveLength(1)
    expect(rowTexts(sessions!)[0]!.at(-1)).toBe('▲ 9 · 268')
    const [weeks, ...rest] = rowTexts(within(lengths()).getByRole('table'))
    expect(weeks!.slice(0, 2)).toEqual(['2 weeksSession 2', '277'])
    expect(weeks!.at(-1)).toBe('▼ 25 · 3022026: Session 2a · Session 4')
    expect(rest).toEqual([])
    expect(within(lengths()).queryByTestId('length-sum')).toBeNull()
    // Pace reads Velocity's own season before, counted from the day enrolled
    expect(screen.getByTestId('today-pace')).toHaveTextContent('2026 same day: 1,109')
  })

  it('the row is the one with nothing picked', () => {
    renderPage('/analytics/today?fill=max')
    const whole = rowTexts(tables()[0]!).find((r) => r[0] === 'Session 2')
    cleanup()
    pick('2-week', byLength({}))
    renderPage('/analytics/today?fill=max')
    expect(rowTexts(tables()[0]!)[0]).toEqual(whole)
  })

  it('two sessions add up to a total of their own matches', () => {
    pick('2-week', byLength({ rows: SESSIONS.rows }))
    renderPage()
    const total = rowTexts(tables()[0]!).at(-1)!
    expect(total[0]).toBe('2 sessions')
    expect(total.at(-1)).toBe('▲ 14 · 372')
  })

  it('so do one session and a grey row, and a split in two lengths says how many it compares', () => {
    const gone = { kind: 'not_offered' as const, prior_year_count: 30 }
    pick(
      '2-week',
      byLength({
        total: { prior: 268 + 30, compared_enrolled: 290, outside_rows: { camp: [gone] } },
      })
    )
    renderPage()
    const texts = rowTexts(tables()[0]!)
    expect(texts.map((r) => r[0])).toEqual(['Session 2', 'Not offered in 2027', '1 session'])
    expect(texts.at(-1)!.at(-1)).toBe('▼ 8 · 298290 compared')
  })

  it('each table says what it compares, only while a length is picked', () => {
    renderPage('/analytics/today?fill=max')
    expect(fill()).not.toHaveTextContent('beside')
    cleanup()
    pick('2-week', byLength({}))
    renderPage('/analytics/today?fill=max')
    expect(fill()).toHaveTextContent(
      /1 session · counted in camper-sessions\d · each beside its own match in 2026/
    )
    expect(lengths()).toHaveTextContent('every 2-week session in 2027 beside every one in 2026')
  })

  it('names the length in the summer card', () => {
    pick('2-week', byLength({}))
    renderPage()
    expect(within(hero()).getByRole('heading', { name: '2 Week, 2027' })).toBeInTheDocument()
    expect(within(hero()).getByTestId('hero-change')).toHaveTextContent('▼ 22')
  })

  it('a length last year did not run shows no gain or loss for the length', () => {
    // The registration read counts nobody last year, which must not read as a gain of everyone
    withHero({
      prior: reg(2026, { ...PRIOR_SAME_POINT, total_enrolled: 0, total_cancelled: 0 }),
      applied: 3,
    })
    pick('2.5-week', NONE)
    renderPage()
    expect(hero()).toHaveTextContent('No 2.5-week program in 2026')
    expect(within(hero()).queryByTestId('hero-change')).toBeNull()
    expect(hero()).not.toHaveTextContent(/▲|▼|same day/)
    expect(rowTexts(within(lengths()).getByRole('table'))[0]!.at(-1)).toBe(
      'no match2026: no 2.5-week program'
    )
    expect(lengths()).not.toHaveTextContent(/▲|▼/)
    // The session still compares with the one it continues
    expect(rowTexts(tables()[0]!)[0]!.at(-1)).toBe('▲ 9 · 268')
    const pace = screen.getByTestId('today-pace')
    expect(pace).toHaveTextContent('No 2.5-week program in 2026')
    // The axis still runs the whole season, as it does beside a year that ran one
    expect(pace).toHaveTextContent(/Dec.*Feb.*Apr.*Jun/)
    expect(fill()).toHaveTextContent('1 session · counted')
    expect(pace).not.toHaveTextContent(/2026:|2026 final/)
  })

  it('a length this year does not run says so, and keeps its length row', () => {
    pick(
      '3-week',
      byLength({
        durations: ['3-week'],
        rows: [],
        length: { durations: ['3-week'], prior: null, counted: [], missing_year: 2027 },
        lengths: {
          rows: [
            {
              length: '3-week',
              session_cm_ids: [],
              prior: 200,
              prior_sessions: [{ name: 'Session 2', prior: 200, folded: false }],
            },
          ],
        },
      })
    )
    renderPage()
    expect(rowTexts(tables()[0]!)).toEqual([['No 3-week program in 2027']])
    expect(rowTexts(within(lengths()).getByRole('table'))[0]!.at(-1)).toBe(
      'not run · 2002026: Session 2'
    )
  })

  it('with no registration dates it still filters, and claims no comparison', () => {
    const none = byLength({})
    pick('2-week', {
      ...none,
      prior_basis: null,
      prior_unavailable_reason: 'no_registration_anchor',
      length: null,
      rows: [{ ...LONG, prior: null }],
      lengths: {
        rows: [{ ...none.lengths!.rows[0]!, prior: null, prior_sessions: [] }],
      },
    })
    renderPage()
    expect(rowTexts(tables()[0]!)).toHaveLength(1)
    expect(fill()).not.toHaveTextContent(/2026|beside/)
  })

  it.each([
    ['1-week', 'counted with Session 3 North (1 week)'], // out of view
    ['2-week', 'counted with Session 3 North'], // a row of this table
  ] as const)('a part of a split counted with a %s session reads "%s"', (split_length, words) => {
    pick(
      '2-week',
      byLength({
        rows: [{ ...LONG, prior: null, split_with: ['Session 3 North'], split_length }],
      })
    )
    renderPage()
    expect(rowTexts(tables()[0]!)[0]!.at(-1)).toBe(words)
  })

  it('with no registration dates a length this year does not run still says so', () => {
    const none = {
      ...byLength({}),
      durations: ['3-week' as const],
      prior_basis: null,
      prior_unavailable_reason: 'no_registration_anchor' as const,
      length: null,
      rows: [],
      lengths: null,
    }
    pick('3-week', none)
    const { unmount } = renderPage()
    expect(rowTexts(tables()[0]!)).toEqual([['No 3-week program in 2027']])
    unmount()
    pick('3-week', { ...none, length_teens_only: true })
    renderPage()
    expect(rowTexts(tables()[0]!)).toEqual([['No camp session of 3 weeks in 2027']])
  })

  it('never says a new pick did not run while the last answer is still on screen', () => {
    pick('2-week', NONE) // 2.5 Week's answer, held while 2 Week loads
    renderPage()
    expect(document.body).not.toHaveTextContent('No 2-week program')
  })

  it("a link that names a teen program and a length shows the teen program, as the filter's label does", () => {
    vi.mocked(useMetricsSession).mockReturnValue(
      session({
        selectedTeenType: 'scit',
        selectedDuration: '3-week',
        durationParam: '3-week',
        activeSessionTypes: ['scit'],
        sessionTypesParam: 'scit',
        filterOptions: { sessionTypes: 'scit', duration: '3-week' },
      })
    )
    renderPage()
    expect(within(hero()).getByRole('heading', { name: 'Summer 2027' })).toBeInTheDocument()
    expect(useTodaySessions).toHaveBeenLastCalledWith(2027, { sessionTypes: 'scit' })
    expect(vi.mocked(useVelocity).mock.lastCall?.[1]).toMatchObject({ duration: undefined })
    expect(vi.mocked(useDrilldown).mock.lastCall?.[0]).toMatchObject({
      sessionTypes: ['scit'],
      duration: undefined,
    })
  })

  it('never counts a teen program in a camp length, on any card', () => {
    pick('3-week', byLength({}))
    renderPage()
    const camp = { sessionTypes: 'main,embedded,ag', duration: '3-week' }
    expect(useComparisonRegistrationData).toHaveBeenCalledWith(
      2027,
      2026,
      { ...camp, statuses: 'enrolled' },
      { samePoint: 'allYear' }
    )
    for (const statuses of ['applied', 'incomplete'])
      expect(useRegistrationMetrics).toHaveBeenCalledWith(2027, { ...camp, statuses })
    expect(useTodaySessions).toHaveBeenCalledWith(2027, camp)
    expect(useTodayRecent).toHaveBeenCalledWith(2027, camp)
    expect(vi.mocked(useVelocity).mock.lastCall?.[1]).toMatchObject(camp)
    expect(vi.mocked(useDrilldown).mock.lastCall?.[0]).toMatchObject({
      sessionTypes: ['main', 'embedded', 'ag'],
      duration: '3-week',
    })
  })

  it('with no length picked the scope and the rows are as they were', () => {
    vi.mocked(useMetricsSession).mockReturnValue(
      session({
        activeSessionTypes: ['scit', 'tli'],
        sessionTypesParam: 'scit,tli',
        filterOptions: { sessionTypes: 'scit,tli' },
      })
    )
    renderPage()
    expect(useTodaySessions).toHaveBeenLastCalledWith(2027, { sessionTypes: 'scit,tli' })
    expect(
      rowTexts(tables()[0]!)
        .find((r) => r[0] === 'Session 2')!
        .at(-1)
    ).toBe('▲ 9 · 268')
    expect(screen.getByText(/its own match in 2026/)).toBeInTheDocument()
  })

  it("the summer card waits for the length's answer, and fails with it", () => {
    pick('2.5-week', NONE)
    vi.mocked(useTodaySessions).mockReturnValue(
      q(undefined, { isLoading: true }) as unknown as ReturnType<typeof useTodaySessions>
    )
    renderPage()
    expect(hero()).toHaveTextContent('Loading enrollment…')
  })
})

describe('Today › by program length (owner, 2026-12-22)', () => {
  const [STARTER, TWO] = SESSIONS.rows
  const WITH_LENGTHS: ApiTodaySessions = {
    ...SESSIONS,
    total: { prior: 172 + 200, compared_enrolled: 109 + 277, outside_rows: {} },
    rows: [STARTER!, { ...TWO!, goal: 300 }],
    lengths: {
      rows: [
        {
          length: '1-week',
          session_cm_ids: [1000901],
          prior: 172,
          prior_sessions: [
            { name: 'Starter Camp', prior: 104, folded: false },
            { name: 'Session 2a', prior: 68, folded: false },
          ],
        },
        { length: '2.5-week', session_cm_ids: [1000200], prior: null, prior_sessions: [] },
        {
          length: '3-week',
          session_cm_ids: [],
          prior: 200,
          prior_sessions: [{ name: 'Session 2', prior: 200, folded: false }],
        },
      ],
    },
  }
  const show = (data: ApiTodaySessions, path?: string) => {
    vi.mocked(useTodaySessions).mockReturnValue(
      q(data) as unknown as ReturnType<typeof useTodaySessions>
    )
    renderPage(path)
  }
  const table = () => screen.getByTestId('today-lengths')
  const cells = (name: string) =>
    within(within(table()).getAllByText(name)[0]!.closest('tr')!)
      .getAllByRole('cell')
      .map((c) => c.textContent)

  it('sits under Session fill with the same columns and no waitlist', () => {
    show(WITH_LENGTHS, '/analytics/today?fill=goal')
    expect(within(table()).getByRole('heading')).toHaveTextContent('By program length')
    expect(table()).toHaveTextContent('3 lengths · the same sessions, grouped by how long they run')
    expect(
      within(table())
        .getAllByRole('columnheader')
        .map((h) => h.textContent.replace(/(Goal|2026)\d$/, '$1'))
    ).toEqual(['Length', 'Enrolled', 'Goal', 'Fill', '%', 'vs same day 2026'])
  })

  it('compares each length with every session of it, naming both sides', () => {
    show(WITH_LENGTHS, '/analytics/today?fill=goal')
    const week = cells('1 week')
    expect(week[0]).toBe('1 weekStarter Camp')
    expect(week[1]).toBe('109')
    expect(week[2]).toBe('115')
    expect(week.at(-1)).toBe('▼ 63 · 1722026: Starter Camp · Session 2a')
  })

  it('a length only one season ran is no gain and no loss', () => {
    show(WITH_LENGTHS)
    expect(cells('2.5 weeks').at(-1)).toBe('no match2026: no 2.5-week program')
    const gone = cells('3 weeks')
    expect(gone[0]).toBe('3 weeksno 3-week program')
    expect(gone[1]).toBe('—')
    expect(gone.at(-1)).toBe('not run · 2002026: Session 2')
    expect(table()).not.toHaveTextContent(/NEW|GONE/)
  })

  it('has no lines between columns, and room before the bars and the last column (465)', () => {
    show(WITH_LENGTHS, '/analytics/today?fill=goal')
    const lengths = within(table()).getByRole('table')
    expect(lengths.querySelectorAll('.border-l')).toHaveLength(0)
    for (const row of lengths.querySelectorAll('tr')) {
      expect(row.lastElementChild).toHaveClass('pl-6')
      expect(row.children[3]).toHaveClass('pl-6')
      expect(row.children[2]).not.toHaveClass('pl-6')
    }
  })

  it("follows the Fill switch, and its total is Session fill's", async () => {
    show(WITH_LENGTHS, '/analytics/today?fill=max')
    expect(within(table()).getByRole('columnheader', { name: /^Max/ })).toBeInTheDocument()
    const total = () => cells('At Camp')
    expect(total().slice(0, 3)).toEqual(['At Camp', '386', '408'])
    expect(total().at(-1)).toBe('▲ 14 · 372')
    await userEvent.click(screen.getByRole('button', { name: 'Budget goal' }))
    expect(within(table()).getByRole('columnheader', { name: /Goal/ })).toBeInTheDocument()
    expect(total()[2]).toBe('415')
  })

  it('several lengths picked: the total is theirs, not At Camp (#3513)', () => {
    show({ ...WITH_LENGTHS, durations: ['1-week', '2.5-week', '3-week'] })
    expect(cells('Total').slice(0, 2)).toEqual(['Total', '386'])
    expect(within(table()).queryByText('At Camp')).toBeNull()
  })

  it('one muted line makes the change add up', () => {
    show(WITH_LENGTHS)
    expect(within(table()).getByTestId('length-sum')).toHaveTextContent(
      "At Camp: −63, plus 2.5 weeks' 277 with no match, less 3 weeks' 200 that 2027 doesn't run, make +14."
    )
  })

  it('says it counts camp only when the page shows more', () => {
    show({
      ...WITH_LENGTHS,
      rows: [
        ...WITH_LENGTHS.rows,
        { ...TWO!, session_cm_id: 1000401, session_name: 'Quest 1', session_type: 'quest' },
      ],
    })
    expect(table()).toHaveTextContent(
      '3 lengths · camp sessions only, grouped by how long they run'
    )
    expect(cells('At Camp')[1]).toBe('386')
  })

  it('with no comparison it still groups the sessions, and claims no match or loss', () => {
    show({
      ...WITH_LENGTHS,
      prior_basis: null,
      total: null,
      rows: WITH_LENGTHS.rows.map((r) => ({ ...r, prior: null })),
      lengths: {
        rows: WITH_LENGTHS.lengths!.rows.slice(0, 2).map((r) => ({
          ...r,
          prior: null,
          prior_sessions: [],
        })),
      },
    })
    expect(cells('1 week')[1]).toBe('109')
    expect(table()).not.toHaveTextContent(/2026|no match|▲|▼/)
    expect(within(table()).queryByTestId('length-sum')).toBeNull()
  })

  it('is not there when the answer has no lengths: a session, Quests or Teens picked', () => {
    renderPage()
    expect(screen.queryByTestId('today-lengths')).toBeNull()
  })
})

describe('Today › Pace', () => {
  it('draws this year to today against last year at the same registration day', () => {
    renderPage()
    const pace = screen.getByTestId('today-pace')
    expect(pace).toHaveTextContent('951 today')
    expect(pace).toHaveTextContent('2026: 1,109')
    expect(pace).toHaveTextContent('2026 final 1,211')
    expect(pace).toHaveTextContent(/enrolled, counted in camper-sessions\d* · by registration day/)
    expect(pace).not.toHaveTextContent(/applied|3 a\.m\.|sync|these sessions/)
    const note = screen
      .getAllByRole('listitem')
      .find((li) => li.textContent.includes('Pace: camper-sessions enrolled on each day'))
    expect(note).toHaveTextContent(/today's point is Session fill's total/i)
    expect(within(pace).getByRole('link', { name: /Velocity/ })).toHaveAttribute(
      'href',
      '/analytics/trends/velocity'
    )
  })
})

describe('Today › Newly enrolled', () => {
  it('is named for what it lists: campers given a spot, not sign-ups', () => {
    renderPage()
    expect(recent()).toHaveTextContent(/^Newly enrolled/)
    expect(document.body).not.toHaveTextContent(/recent sign-ups/i)
  })

  it('lists one line per camper per day, newest first, with new and 2nd', () => {
    renderPage()
    const items = within(recent()).getAllByRole('listitem')
    expect(items[0]).toHaveTextContent('Liam Garcia · Starter Camp')
    expect(items[0]).toHaveTextContent('new')
    expect(items[0]).toHaveTextContent('today')
    expect(items[1]).toHaveTextContent('2nd')
    expect(items[1]).toHaveTextContent('Feb 8')
  })

  it('"+N more" opens the rest of the day on click', () => {
    renderPage()
    fireEvent.click(within(recent()).getByRole('button', { name: '+1 more' }))
    expect(within(recent()).getAllByRole('listitem')[0]).toHaveTextContent(
      'Starter Camp, Session 4'
    )
  })

  it("writes an all-gender cabin's short name, folded and open", () => {
    const cabin = 'All-Gender Cabin-Session 2 (7th & 8th grades)'
    vi.mocked(useTodayRecent).mockReturnValue(
      q({
        ...RECENT,
        session_types: { 'Starter Camp': 'embedded', [cabin]: 'ag' },
        lines: [
          { ...RECENT.lines[0], sessions: [cabin, 'Starter Camp'] },
          { ...RECENT.lines[1], sessions: ['Starter Camp', cabin] },
        ],
      }) as unknown as ReturnType<typeof useTodayRecent>
    )
    renderPage()
    const items = within(recent()).getAllByRole('listitem')
    expect(items[0]).toHaveTextContent('Liam Garcia · AG 2 (7-8)')
    fireEvent.click(within(items[1] as HTMLElement).getByRole('button', { name: '+1 more' }))
    expect(within(recent()).getAllByRole('listitem')[1]).toHaveTextContent(
      'Starter Camp, AG 2 (7-8)'
    )
    expect(recent()).not.toHaveTextContent('All-Gender Cabin')
  })

  it('keeps the full name of a cabin whose short name is a bare "AG", which names no session', () => {
    const cabin = 'Starter Camp (All-Gender Cabin)'
    vi.mocked(useTodayRecent).mockReturnValue(
      q({
        ...RECENT,
        session_types: { [cabin]: 'ag' },
        lines: [{ ...RECENT.lines[0], sessions: [cabin] }],
      }) as unknown as ReturnType<typeof useTodayRecent>
    )
    renderPage()
    expect(within(recent()).getAllByRole('listitem')[0]).toHaveTextContent(`Liam Garcia · ${cabin}`)
  })

  it('"View all" opens the drill-down at Enrollments for the window', () => {
    renderPage()
    fireEvent.click(within(recent()).getByRole('button', { name: /View all 9 enrollments/ }))
    expect(setFilter).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'status',
        value: 'enrolled',
        initialRows: 'enrollments',
        enrolledSince: '2027-02-03',
      })
    )
  })

  it('says how many campers joined waitlists, left of "View all" (OQ-122)', () => {
    renderPage()
    const line = within(recent()).getByText('+3 joined waitlists')
    const viewAll = within(recent()).getByRole('button', { name: /View all 9 enrollments/ })
    expect(line.parentElement).toBe(viewAll.parentElement)
    expect(line.compareDocumentPosition(viewAll) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('says "+1 joined a waitlist" for one camper', () => {
    vi.mocked(useTodayRecent).mockReturnValue(
      q({ ...RECENT, waitlist_joins: 1 }) as unknown as ReturnType<typeof useTodayRecent>
    )
    renderPage()
    expect(within(recent()).getByText('+1 joined a waitlist')).toBeInTheDocument()
  })

  it('stays when only waitlist joins happened: the line shows, View all does not', () => {
    vi.mocked(useTodayRecent).mockReturnValue(
      q({ ...RECENT, lines: [], enrollments: 0, waitlist_joins: 2 }) as unknown as ReturnType<
        typeof useTodayRecent
      >
    )
    renderPage()
    expect(within(recent()).getByText('+2 joined waitlists')).toBeInTheDocument()
    expect(within(recent()).queryByRole('button', { name: /View all/ })).toBeNull()
    expect(screen.getByText(/Waitlist joins are counted on the last line/)).toBeInTheDocument()
  })

  it('says so when waitlist joins are the only news: no empty list, no Enrolled on header', () => {
    vi.mocked(useTodayRecent).mockReturnValue(
      q({ ...RECENT, lines: [], enrollments: 0, waitlist_joins: 2 }) as unknown as ReturnType<
        typeof useTodayRecent
      >
    )
    renderPage()
    expect(within(recent()).getByText('No new enrollments in the last 7 days')).toBeInTheDocument()
    expect(within(recent()).queryByText('Enrolled on')).toBeNull()
    expect(within(recent()).queryByRole('list')).toBeNull()
  })

  it('keeps the list and the Enrolled on header when there are enrollments', () => {
    renderPage()
    expect(within(recent()).queryByText(/No new enrollments/)).toBeNull()
    expect(within(recent()).getByText('Enrolled on')).toBeInTheDocument()
  })

  it('hides the waitlist line when nobody joined one', () => {
    vi.mocked(useTodayRecent).mockReturnValue(
      q({ ...RECENT, waitlist_joins: 0 }) as unknown as ReturnType<typeof useTodayRecent>
    )
    renderPage()
    expect(within(recent()).queryByText(/joined waitlist/)).toBeNull()
    expect(screen.queryByText(/Waitlist joins are counted on the last line/)).toBeNull()
  })

  it('folds away when nobody enrolled in the last 7 days', () => {
    vi.mocked(useTodayRecent).mockReturnValue(
      q({ ...RECENT, lines: [], enrollments: 0, waitlist_joins: 0 }) as unknown as ReturnType<
        typeof useTodayRecent
      >
    )
    renderPage()
    expect(screen.queryByTestId('today-recent')).toBeNull()
  })
})

describe('Today › notes', () => {
  it('lists the numbered notes at the foot, never on hover', () => {
    const { container } = renderPage()
    expect(screen.getByText(/campers with a summer enrollment in this scope/)).toBeInTheDocument()
    expect(screen.getByText(/The total counts every session in both years\./)).toBeInTheDocument()
    expect(container.querySelector('sup[title]')).toBeNull()
  })
})

describe('Today › never "vs final" (PM-8 A)', () => {
  it('asks for last year at the same registration day all year, never its final', () => {
    withHero()
    renderPage()
    const calls = vi.mocked(useComparisonRegistrationData).mock.calls
    expect(calls.length).toBeGreaterThan(0)
    for (const call of calls) expect(call[3]?.samePoint).toBe('allYear')
  })

  it('after the last session started, every change still reads "vs same day 2026"', () => {
    // Late October: the season is over, and last year is still read at the same day
    const late = { day_offset: 347, as_of_date: '2026-10-24' }
    withHero({ prior: reg(2026, { ...PRIOR_SAME_POINT, ...late }) })
    vi.mocked(useTodaySessions).mockReturnValue(
      q({ ...SESSIONS, ...late }) as unknown as ReturnType<typeof useTodaySessions>
    )
    renderPage()
    expect(hero()).toHaveTextContent('vs same day 2026')
    expect(hero()).not.toHaveTextContent('final')
    expect(
      within(fill()).getByRole('columnheader', { name: /vs same day 2026/ })
    ).toBeInTheDocument()
  })

  it('with no anchor shows no comparison and says why, never a final in its place', () => {
    const none = {
      prior_basis: 'unavailable',
      prior_unavailable_reason: 'no_registration_anchor',
      day_offset: null,
      as_of_date: null,
      total_enrolled: 1211,
    }
    withHero({ prior: reg(2026, none as Partial<RegistrationMetrics>) })
    vi.mocked(useTodaySessions).mockReturnValue(
      q({
        ...SESSIONS,
        prior_basis: null,
        prior_unavailable_reason: 'no_registration_anchor',
        day_offset: null,
        as_of_date: null,
        rows: SESSIONS.rows.map((r) => ({ ...r, prior: null, prior_parts: null })),
      }) as unknown as ReturnType<typeof useTodaySessions>
    )
    renderPage()
    expect(screen.getByTestId('hero-change')).toHaveTextContent('—')
    expect(hero()).not.toHaveTextContent('1,211')
    expect(hero()).not.toHaveTextContent('same day')
    // Pace's curve keeps its end label ("2026 final N"): a line's end, not a comparison
    expect(screen.queryByText(/vs 2026 final/)).toBeNull()
    expect(screen.queryByText(/new this year/)).toBeNull()
    expect(
      screen.getByText(/there is no same registration day to read 2026 at/)
    ).toBeInTheDocument()
    // Owner call 2026-10-26 (item 6): no "vs" header over columns that compare with nothing
    expect(screen.queryByText(/^vs /)).toBeNull()
    expect(within(fill()).queryByRole('columnheader', { name: /^vs / })).toBeNull()
    expect(hero()).not.toHaveTextContent('vs 2026')
  })
})

describe('Today › the priority date itself', () => {
  it('compares same day with same day, as on any other day', () => {
    withHero({ prior: reg(2026, { ...PRIOR_SAME_POINT, day_offset: 0 }) })
    renderPage()
    expect(within(hero()).getByTestId('hero-change')).toHaveTextContent(/[▲▼] \d/)
    expect(hero()).toHaveTextContent('2026 same day')
    expect(document.body).not.toHaveTextContent(/updates tomorrow|next day/)
  })
})

// PR 8b (#15, #50, #51): 2026's Starter Camp 2 (58) and Session 2b (66) fold into 2026 Session 2 (268)
const S2_FOLDED = {
  ...SESSIONS.rows[1]!,
  prior: 392,
  prior_parts: [
    { name: 'Session 2', prior: 268, folded: false },
    { name: 'Starter Camp 2', prior: 58, folded: true },
    { name: 'Session 2b', prior: 66, folded: true },
  ],
  parts: [
    {
      label: 'Girls' as const,
      enrolled: 134,
      waitlisted: 10,
      prior: 193,
      prior_parts: [
        { name: 'Session 2', prior: 130, folded: false },
        { name: 'Starter Camp 2', prior: 30, folded: true },
        { name: 'Session 2b', prior: 33, folded: true },
      ],
    },
    {
      label: 'Boys' as const,
      enrolled: 131,
      waitlisted: 16,
      prior: 187,
      prior_parts: [
        { name: 'Session 2', prior: 126, folded: false },
        { name: 'Starter Camp 2', prior: 28, folded: true },
        { name: 'Session 2b', prior: 33, folded: true },
      ],
    },
    { label: 'AG' as const, enrolled: 12, waitlisted: 2, prior: 12 },
  ],
}
const FOLDED: ApiTodaySessions = {
  ...SESSIONS,
  total: { prior: 104 + 392, compared_enrolled: 109 + 277, outside_rows: {} },
  rows: [SESSIONS.rows[0]!, S2_FOLDED],
}
const FOOT = 'Sessions with no 2027 match are added to the session that contains them.'

function withSessions(data: ApiTodaySessions | undefined, over: Record<string, unknown> = {}) {
  vi.mocked(useTodaySessions).mockReturnValue(
    q(data, over) as unknown as ReturnType<typeof useTodaySessions>
  )
}

describe('Today › the embedded add (PR 8b)', () => {
  it('a folded figure is dotted and opens its breakdown, the main session first (#50, wording A)', () => {
    withSessions(FOLDED)
    renderPage()
    const s2 = within(fill()).getAllByRole('row')[2]!
    expect(within(s2).getAllByRole('cell').at(-1)).toHaveTextContent('▼ 115 · 392')
    const trigger = within(s2).getByRole('button', { name: '392' })
    expect(trigger.className).toContain('decoration-dotted')
    fireEvent.focus(trigger)
    const tip = screen.getByRole('tooltip')
    expect(tip).toHaveTextContent('2026: Session 2 268 · Starter Camp 2 58 · 2b 66')
    expect(tip).toHaveTextContent(FOOT)
    expect(tip).not.toHaveTextContent('Today only')
  })

  it('a row whose last year was two matched parts names both in full, with no folded-in note', () => {
    const parts = {
      ...SESSIONS.rows[1]!,
      prior: 289,
      prior_parts: [
        { name: 'Session 2', prior: 268, folded: false },
        { name: 'Session 4', prior: 21, folded: false },
      ],
    }
    withSessions({ ...FOLDED, rows: [SESSIONS.rows[0]!, parts] })
    renderPage()
    const s2 = within(fill()).getAllByRole('row')[2]!
    fireEvent.focus(within(s2).getByRole('button', { name: '289' }))
    const tip = screen.getByRole('tooltip')
    expect(tip).toHaveTextContent('2026: Session 2 268 · Session 4 21')
    expect(tip).not.toHaveTextContent(FOOT)
  })

  it('a row with nothing folded in shows a plain figure', () => {
    withSessions(FOLDED)
    renderPage()
    const toc = within(fill()).getAllByRole('row')[1]!
    expect(within(toc).queryByRole('button')).toBeNull()
  })

  it('the total of every session is a plain figure', () => {
    withSessions(FOLDED)
    renderPage()
    const total = within(fill()).getAllByRole('row').at(-1)!
    expect(total).toHaveTextContent('▼ 110 · 496') // 386 vs 104 + 392
    expect(within(total).queryByRole('button')).toBeNull()
  })

  it("one session's cabin groups and total carry their own breakdowns", () => {
    vi.mocked(useMetricsSession).mockReturnValue(
      session({
        selectedSessionCmId: 1000200,
        selectedSession: { cm_id: 1000200, name: 'Session 2' },
      })
    )
    withSessions({ ...FOLDED, total: null, rows: [S2_FOLDED], headline_prior: 380 })
    renderPage()
    const rows = within(fill()).getAllByRole('row')
    fireEvent.focus(within(rows[1]!).getByRole('button', { name: '193' }))
    expect(screen.getByRole('tooltip')).toHaveTextContent(
      '2026: Session 2 130 · Starter Camp 2 30 · 2b 33'
    )
    expect(within(rows[3]!).queryByRole('button')).toBeNull() // AG: nothing folded in
    fireEvent.focus(within(rows.at(-1)!).getByRole('button', { name: '392' }))
    expect(screen.getAllByRole('tooltip').at(-1)).toHaveTextContent(
      '2026: Session 2 268 · Starter Camp 2 58 · 2b 66'
    )
  })

  it('Pace draws without Session fill, whose comparison it does not read', () => {
    withSessions(undefined, { error: new Error('boom') })
    renderPage()
    expect(screen.getByTestId('today-pace')).toHaveTextContent('2026: 1,109')
  })

  it('with a length picked, Pace waits for Session fill to say whether each season ran it', () => {
    vi.mocked(useMetricsSession).mockReturnValue(
      session({ selectedDuration: '2-week', durationParam: '2-week' })
    )
    withSessions(undefined, { isLoading: true })
    const { unmount } = renderPage()
    expect(screen.getByTestId('today-pace')).toHaveTextContent('Loading pace')
    unmount()

    const refetch = vi.fn()
    withSessions(undefined, { error: new Error('boom'), refetch })
    renderPage()
    const pace = screen.getByTestId('today-pace')
    expect(pace).toHaveTextContent('Pace could not be loaded. Try again')
    expect(pace).not.toHaveTextContent('boom')
    // One line in the card, as everywhere else on the page, not the failed panel
    expect(pace.querySelector('[data-kit-state="error"]')).toBeNull()
    fireEvent.click(within(pace).getByRole('button', { name: 'Try again' }))
    expect(refetch).toHaveBeenCalled()
  })

  // "Today's one-session hero shows an error when Session fill fails": never last year's unfolded count.
  it('one session picked: the hero shows an error when Session fill failed to load', () => {
    vi.mocked(useMetricsSession).mockReturnValue(
      session({
        selectedSessionCmId: 1000200,
        selectedSession: { cm_id: 1000200, name: 'Session 2' },
      })
    )
    const refetch = vi.fn()
    withSessions(undefined, { error: new Error('boom'), refetch })
    renderPage()
    expect(hero()).toHaveTextContent(/Failed to load enrollment data: boom/)
    expect(hero()).not.toHaveTextContent('902')
    expect(within(hero()).queryByTestId('hero-figure')).toBeNull()
    fireEvent.click(within(hero()).getByRole('button', { name: 'Try again' }))
    expect(refetch).toHaveBeenCalled()
  })

  it('no session picked: the hero does not depend on Session fill, so its failure leaves it as is', () => {
    withSessions(undefined, { error: new Error('boom') })
    renderPage()
    expect(within(hero()).getByTestId('hero-figure')).toHaveTextContent('880')
    expect(hero()).toHaveTextContent('2026 same day: 902')
  })

  it('one session picked: the headline compares with its folded campers, each once (#51)', () => {
    vi.mocked(useMetricsSession).mockReturnValue(
      session({
        selectedSessionCmId: 1000200,
        selectedSession: { cm_id: 1000200, name: 'Session 2' },
      })
    )
    withSessions({ ...FOLDED, total: null, rows: [S2_FOLDED], headline_prior: 380 })
    renderPage()
    expect(hero()).toHaveTextContent('2026 same day: 380')
    expect(within(hero()).getByTestId('hero-change')).toHaveTextContent('▲ 500') // 880 vs 380
  })

  it("one session picked: the headline is busy while Session fill still holds another session's figure", () => {
    vi.mocked(useMetricsSession).mockReturnValue(
      session({
        selectedSessionCmId: 1000200,
        selectedSession: { cm_id: 1000200, name: 'Session 2' },
      })
    )
    withSessions(
      { ...FOLDED, total: null, rows: [S2_FOLDED], headline_prior: 380 },
      { isPlaceholderData: true }
    )
    renderPage()
    expect(hero()).toHaveTextContent('Loading 2027')
  })

  it('a whole-scope headline is unchanged (#51)', () => {
    withSessions({ ...FOLDED, headline_prior: null })
    renderPage()
    expect(hero()).toHaveTextContent('2026 same day: 902')
  })
})

// Owner, 2026-12-08 (#3455 calls 1 and 2, PM-9 = A): the hero bar and the Other statuses rows draw this year
// only. Last year is a number ("2026 same day: N"), and "Short of same day" stays as words, not a red segment.
describe('TodayPage draws this year only (PM-9 A)', () => {
  it('has no last-year tick or red shortfall segment on the hero bar, and says both in words', () => {
    renderPage()
    expect(within(hero()).queryByTestId('hero-marker')).toBeNull()
    expect(within(hero()).getAllByTestId('hero-seg')).toHaveLength(2) // Returning, New to camp
    expect(hero()).toHaveTextContent('Short of same day 2026 ▼ 22')
    expect(hero()).toHaveTextContent('2026 same day: 902')
    expect(hero().querySelector('.border-dashed')).toBeNull()
  })

  it('has no last-year tick on the Waitlisted and Cancelled rows', () => {
    renderPage()
    for (const row of ['status-Waitlisted', 'status-Cancelled']) {
      expect(within(hero()).getByTestId(row).querySelector('.border-dashed')).toBeNull()
    }
  })

  // Owner, 2026-12-08 (#3455 ruling "four wording items", item 3): with the tick gone, a bar's empty space has
  // no mark explaining it, so the bars scale to this year's larger row and the longer one fills the track.
  it("scales Other statuses to this year's larger row, not to last year's count", () => {
    withHero({
      prior: reg(2026, { ...PRIOR_SAME_POINT, total_waitlisted: 900, total_cancelled: 900 }),
    })
    renderPage()
    const grow = (row: string) =>
      Number(
        (within(hero()).getByTestId(row).querySelector('.bg-stone-300') as HTMLElement).style
          .flexGrow
      )
    expect(grow('status-Cancelled')).toBe(100)
    expect(grow('status-Waitlisted')).toBeCloseTo((64 / 131) * 100, 1)
  })
})

describe('Today › an open camper list', () => {
  it('keeps its search, sort and grouping when a late card brings its data', async () => {
    const { useDrilldown: real } = await vi.importActual<
      typeof import('../../../hooks/useDrilldown')
    >('../../../hooks/useDrilldown')
    const mocked = vi.mocked(useDrilldown).getMockImplementation()!
    vi.mocked(useDrilldown).mockImplementation(real)
    vi.mocked(useMetricsSession).mockReturnValue(
      session({
        selectedSessionCmId: 1000301,
        selectedSession: { cm_id: 1000301, name: 'Session 3 North' },
      })
    )
    const answer = (data: ApiTodaySessions | undefined) =>
      vi
        .mocked(useTodaySessions)
        .mockReturnValue(
          q(data, { isLoading: !data }) as unknown as ReturnType<typeof useTodaySessions>
        )
    answer(undefined)
    const page = () => (
      <MemoryRouter>
        <TodayPage />
      </MemoryRouter>
    )
    const { rerender } = render(page())
    fireEvent.click(within(recent()).getByText(/View all/))
    const search = () => screen.getByPlaceholderText<HTMLInputElement>(/search/i)
    const byName = () => screen.getByRole('columnheader', { name: /Name/ })
    fireEvent.change(search(), { target: { value: 'pilar' } })
    fireEvent.click(within(byName()).getByRole('button'))
    fireEvent.click(screen.getByRole('button', { name: 'Household' }))

    // The sessions answer: the page now knows the parts the list names under its title
    answer({ ...SESSIONS, picked_parts: ['Session 3 North', 'Session 3 South'] })
    rerender(page())

    expect(screen.getByText(/· Session 3 North and Session 3 South/)).toBeInTheDocument()
    expect(search().value).toBe('pilar')
    expect(byName()).toHaveAttribute('aria-sort', 'ascending')
    expect(screen.getByRole('button', { name: 'Household' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    vi.mocked(useDrilldown).mockImplementation(mocked)
  })
})

describe('Today › a refresh that fails after the page is up (owner, 2026-12-26)', () => {
  const oneSession = () =>
    vi.mocked(useMetricsSession).mockReturnValue(
      session({
        selectedSessionCmId: 1000200,
        selectedSession: { cm_id: 1000200, name: 'Session 2' },
      })
    )
  const sessions = (data: ApiTodaySessions | undefined, refetch = vi.fn()) =>
    vi
      .mocked(useTodaySessions)
      .mockReturnValue(
        q(data, { error: new Error('boom'), refetch }) as unknown as ReturnType<
          typeof useTodaySessions
        >
      )

  it('Session fill keeps its table under one line, and its note', () => {
    const refetch = vi.fn()
    sessions(SESSIONS, refetch)
    renderPage()
    expect(within(fill()).getByText(/The last refresh failed/)).toBeInTheDocument()
    expect(within(fill()).getAllByRole('row').length).toBeGreaterThan(2)
    expect(
      screen.getAllByRole('listitem').some((line) => line.textContent.includes('Fill: Goal'))
    ).toBe(true)
    fireEvent.click(within(fill()).getByRole('button', { name: 'Try again' }))
    expect(refetch).toHaveBeenCalled()
    expect(within(hero()).queryByText(/The last refresh failed/)).toBeNull()
  })

  it('one session picked: the hero keeps its figure, whose Session fill is only out of date', () => {
    oneSession()
    sessions(SESSIONS)
    renderPage()
    expect(within(hero()).getByText(/The last refresh failed/)).toBeInTheDocument()
    expect(within(hero()).getByTestId('hero-figure')).toBeInTheDocument()
  })

  it('Newly enrolled keeps its list under one line', () => {
    vi.mocked(useTodayRecent).mockReturnValue(
      q(RECENT, { error: new Error('boom') }) as unknown as ReturnType<typeof useTodayRecent>
    )
    renderPage()
    expect(recent()).toHaveTextContent('Liam Garcia')
    expect(screen.getByText(/The last refresh failed/)).toBeInTheDocument()
    expect(screen.queryByText(/Failed to load/)).toBeNull()
  })
})
