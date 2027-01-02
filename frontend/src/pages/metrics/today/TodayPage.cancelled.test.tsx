/** Today beside a season that cancelled a session (owner, Jan 1, 2027): his three seasons, Taste of Camp 90, cancelled, 100. */
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import TodayPage from './TodayPage'
import { useComparisonRegistrationData } from '../../../hooks/useComparisonRegistrationData'
import { useRegistrationMetrics } from '../../../hooks/useMetrics'
import { useTodaySessions } from '../../../hooks/useToday'
import { useVelocity } from '../../../hooks/useVelocity'
import type { ApiTodaySessions } from '../../../types/api-types'

vi.mock('../../../hooks/useComparisonRegistrationData', () => ({
  useComparisonRegistrationData: vi.fn(),
}))
vi.mock('../../../hooks/useMetrics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../hooks/useMetrics')>()),
  useRegistrationMetrics: vi.fn(),
}))
vi.mock('../../../hooks/useToday', () => ({
  useTodaySessions: vi.fn(),
  useTodayRecent: () => ({ data: undefined, isLoading: false, error: null }),
}))
vi.mock('../../../hooks/useVelocity', () => ({ useVelocity: vi.fn() }))
vi.mock('../../../hooks/useCurrentYear', () => ({ useCurrentYear: () => ({ currentYear: 2025 }) }))
vi.mock('../../../hooks/useRegistrationDates', () => ({ usePriorityRegDate: () => undefined }))
vi.mock('../../../hooks/useDrilldown', () => ({
  useDrilldown: () => ({ setFilter: vi.fn(), drilldownModal: null }),
}))
vi.mock('../../../hooks/useMetricsSession', () => ({
  useMetricsSession: () => ({
    selectedSessionCmId: null,
    selectedSession: undefined,
    sessions: [],
    activeSessionTypes: ['main', 'embedded', 'ag'],
    sessionTypesParam: 'main,embedded,ag',
    durationParam: undefined,
    filterOptions: { sessionTypes: 'main,embedded,ag' },
  }),
}))
vi.mock('../../../hooks/useSessionLineages', async () => {
  const { loadedLineages } = await import('../../../test/lineageFixtures')
  return { useSessionLineages: () => loadedLineages() }
})

const q = (data: unknown, over = {}) =>
  ({
    data,
    isLoading: false,
    error: null,
    refetch: vi.fn(),
    isPlaceholderData: false,
    ...over,
  }) as never
const reg = (year: number, total_enrolled: number, total_cancelled: number) => ({
  year,
  total_enrolled,
  total_waitlisted: null,
  total_cancelled,
  by_gender: [],
  by_grade: [],
  by_session: [],
  by_years_at_camp: [],
  new_vs_returning: {
    new_count: 0,
    returning_count: 0,
    new_percentage: 0,
    returning_percentage: 0,
  },
  prior_basis: 'same_point',
  day_offset: 60,
})
const TASTE = { cm_id: 1000401, name: 'Taste of Camp', session_type: 'embedded', campers: 100 }
const row = (over: object) => ({
  waitlisted: 0,
  max: null,
  goal: null,
  prior: null,
  parts: [],
  ...over,
})
const SESSIONS = {
  year: 2025,
  prior_year: 2024,
  limited_threshold: 95,
  prior_basis: 'same_point',
  day_offset: 60,
  total: { prior: 950, compared_enrolled: 1000, outside_rows: {} },
  headline_compared: 1000,
  not_compared: {
    this_year: [TASTE],
    prior: [],
    two_year: [],
    cancelled_seasons: [],
    nothing_left: false,
  },
  rows: [
    row({
      session_cm_id: 1000401,
      session_name: 'Taste of Camp',
      session_type: 'embedded',
      enrolled: 100,
    }),
    row({
      session_cm_id: 1000402,
      session_name: 'Session 1',
      session_type: 'main',
      enrolled: 1000,
      prior: 950,
    }),
  ],
  lengths: {
    rows: [
      { length: '1-week', session_cm_ids: [1000401], prior: null, prior_sessions: [] },
      {
        length: '3-week',
        session_cm_ids: [1000402],
        prior: 950,
        prior_sessions: [{ name: 'Session 1', prior: 950, folded: false }],
      },
    ],
  },
} as unknown as ApiTodaySessions

const daily = (enrolled: number) => [{ date: '2025-01-01', day_offset: 60, enrolled, cancelled: 0 }]

const show = (sessions: unknown = q(SESSIONS)) => {
  vi.mocked(useTodaySessions).mockReturnValue(sessions as never)
  return render(
    <MemoryRouter>
      <TodayPage />
    </MemoryRouter>
  )
}

beforeEach(() => {
  vi.mocked(useComparisonRegistrationData).mockReturnValue({
    primary: q(reg(2025, 1100, 12)),
    comparison: q(reg(2024, 950, 8)),
    isComparing: true,
  } as never)
  vi.mocked(useRegistrationMetrics).mockImplementation((year, options) =>
    q(year > 0 && options?.beside === 2024 ? reg(2025, 1000, 8) : reg(2025, 0, 0))
  )
  vi.mocked(useVelocity).mockReturnValue(
    q({
      year: 2025,
      season_start: '2024-11-01',
      combined: { daily: daily(1100), weekly: [] },
      prior_years: [{ year: 2024, at_current_point: 950, daily: daily(950), weekly: [] }],
      current_day_offset: 60,
    })
  )
})

const hero = () => screen.getByTestId('today-hero')
const rowOf = (name: RegExp) => screen.getAllByRole('row').filter((r) => name.test(r.textContent))

describe('Today beside a season that cancelled a session', () => {
  it('keeps everyone in the figure, and compares the others', () => {
    show()
    expect(within(hero()).getByTestId('hero-figure')).toHaveTextContent('1,100')
    expect(within(hero()).getByTestId('hero-change')).toHaveTextContent('▲ 50')
    expect(hero()).toHaveTextContent(
      'Not compared: Taste of Camp was cancelled in 2024, so its 100 count in the 1,100 but not in the change.'
    )
  })

  it('compares the cancellations of the same sessions', () => {
    show()
    const cancelled = screen.getByTestId('status-Cancelled')
    expect(cancelled).toHaveTextContent('12')
    expect(within(cancelled).getByTestId('status-change')).toHaveTextContent('level')
  })

  it('shows a dash on its row and its length, never "new this year", "no match" or "no 1-week program"', () => {
    show()
    expect(rowOf(/^Taste of Camp/)[0]).toHaveTextContent('—')
    expect(rowOf(/^1 week/)[0]).toHaveTextContent('2024: Taste of Camp cancelled')
    expect(document.body).not.toHaveTextContent(/new this year|no match|no 1-week program/)
  })

  it('shows no change before it knows what was cancelled, nor when that could not be read', () => {
    const loading = show(q(undefined, { isLoading: true }))
    expect(screen.queryByTestId('hero-change')).not.toBeInTheDocument()
    loading.unmount()
    show(q(undefined, { error: new Error('boom') }))
    expect(within(hero()).getByTestId('hero-figure')).toHaveTextContent('1,100')
    expect(within(hero()).getByTestId('hero-change')).toHaveTextContent('—')
  })

  it('is busy while Session fill still says what the last view leaves out', () => {
    show(q(SESSIONS, { isPlaceholderData: true }))
    expect(hero()).toHaveTextContent('Loading 2025')
  })

  it('shows no loss in Session fill where last year cancelled all there is', () => {
    const gone = [{ name: 'Session 1', prior: 40, folded: false }]
    show(
      q({
        ...SESSIONS,
        rows: SESSIONS.rows.slice(0, 1),
        total: {
          prior: 40,
          compared_enrolled: null,
          outside_rows: {
            camp: [{ kind: 'not_offered', prior_year_count: 40, prior_parts: gone }],
          },
        },
        headline_compared: 0,
        lengths: {
          rows: [
            SESSIONS.lengths!.rows[0],
            { length: '3-week', session_cm_ids: [], prior: 40, prior_sessions: gone },
          ],
        },
        not_compared: { ...SESSIONS.not_compared, nothing_left: true },
      })
    )
    const fill = screen.getByTestId('today-fill')
    expect(fill).toHaveTextContent("nothing to compare, less 3 weeks' 40 with no match.")
    expect(fill).not.toHaveTextContent(/▼|compared\b/)
    for (const name of [/^1 session/, /^At Camp/, /^Not offered in 2025/])
      expect(rowOf(name)[0]).toHaveTextContent(/— · 40/)
  })

  const STARTER = [{ name: 'Starter Camp', prior: 40, folded: false }]
  /** Last year cancelled the only 1-week session of this year, and ran another 1-week one: 40. */
  const week = { ...SESSIONS.lengths!.rows[0], prior: 40, prior_sessions: STARTER }

  it('shows no loss on a length whose every session last year cancelled, whatever else of it ran', () => {
    const total = { prior: 40, compared_enrolled: null, outside_rows: {} }
    show(q({ ...SESSIONS, rows: SESSIONS.rows.slice(0, 1), total, lengths: { rows: [week] } }))
    expect(rowOf(/^1 week/)[0]).toHaveTextContent(
      /— · 402024: Starter Camp · Taste of Camp cancelled/
    )
    expect(screen.getByTestId('length-sum')).toHaveTextContent(
      "At Camp: nothing to compare, less 1 week's 40 with no match."
    )
  })

  it('says what such a length takes off a total that compares', () => {
    const total = { prior: 990, compared_enrolled: 1000, outside_rows: {} }
    show(q({ ...SESSIONS, total, lengths: { rows: [week, SESSIONS.lengths!.rows[1]] } }))
    expect(rowOf(/^1 week/)[0]).toHaveTextContent(/— · 40/)
    expect(screen.getByTestId('length-sum')).toHaveTextContent(
      "At Camp: +50, less 1 week's 40 with no match, make +10."
    )
  })

  it('compares with nothing when every session of last year was cancelled', () => {
    show(
      q({
        ...SESSIONS,
        total: { prior: null, compared_enrolled: 0, outside_rows: {} },
        headline_compared: 0,
        not_compared: { ...SESSIONS.not_compared, cancelled_seasons: [2024], nothing_left: true },
      })
    )
    expect(hero()).toHaveTextContent('2024 is not compared: all its sessions were cancelled.')
    expect(screen.queryByTestId('hero-change')).not.toBeInTheDocument()
    expect(hero()).not.toHaveTextContent(/Not compared:|same day/)
  })
})
