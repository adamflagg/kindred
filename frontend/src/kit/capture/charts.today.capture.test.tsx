// Kit capture 11 (charts, legends): Analytics Today. TodayPage and PaceCard under the page test's hook
// mocks. Fixtures generated on the unmigrated code (commit A).
import { render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import { RecentSignupsCard } from '../../pages/metrics/today/RecentSignupsCard'
import { PaceCard } from '../../pages/metrics/today/PaceCard'
import TodayPage from '../../pages/metrics/today/TodayPage'
import { useComparisonRegistrationData } from '../../hooks/useComparisonRegistrationData'
import { useRegistrationMetrics } from '../../hooks/useMetrics'
import { useMetricsSession } from '../../hooks/useMetricsSession'
import { useTodayRecent, useTodaySessions } from '../../hooks/useToday'
import { useVelocity } from '../../hooks/useVelocity'
import type { LivePoint } from '../../components/velocity/velocityLive'
import type { RegistrationMetrics } from '../../types/metrics'
import type { ApiTodaySessions } from '../../types/api-types'
import type { VelocityResponse } from '../../types/velocity'
import { normalisedHtml, normalisedOuterHtml } from './renderSnapshot'
import { expectFixture } from './fixture'

process.env['TZ'] = 'UTC'

vi.mock('../../hooks/useComparisonRegistrationData', () => ({
  useComparisonRegistrationData: vi.fn(),
}))
vi.mock('../../hooks/useMetrics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../hooks/useMetrics')>()),
  useRegistrationMetrics: vi.fn(),
}))
vi.mock('../../hooks/useToday', () => ({ useTodaySessions: vi.fn(), useTodayRecent: vi.fn() }))
vi.mock('../../hooks/useVelocity', () => ({ useVelocity: vi.fn() }))
vi.mock('../../hooks/useCurrentYear', () => ({
  useCurrentYear: vi.fn(() => ({ currentYear: 2027 })),
}))
vi.mock('../../hooks/useRegistrationDates', () => ({
  usePriorityRegDate: vi.fn(() => '2026-11-11'),
}))
vi.mock('../../hooks/useDrilldown', () => ({
  useDrilldown: vi.fn(() => ({ setFilter: vi.fn(), DrilldownModal: () => null })),
}))
vi.mock('../../hooks/useMetricsSession', () => ({ useMetricsSession: vi.fn() }))
vi.mock('../../hooks/useLiveSync', () => ({
  useLiveSync: () => ({
    sync: { at: null, failed: false, nightly: false },
    now: new Date(2027, 1, 9, 14, 40).getTime(),
  }),
}))

function q<T>(data: T | undefined) {
  return { data, isLoading: false, error: null, refetch: vi.fn(), isPlaceholderData: false }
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

const PRIOR = reg(2026, {
  total_enrolled: 902,
  total_waitlisted: null,
  total_cancelled: 122,
  prior_basis: 'same_point',
  day_offset: 90,
  prior_day_offset: 90,
  as_of_date: '2026-02-09',
})

const SESSIONS: ApiTodaySessions = {
  year: 2027,
  prior_year: 2026,
  limited_threshold: 95,
  prior_basis: 'same_point',
  day_offset: 90,
  prior_day_offset: 90,
  as_of_date: '2026-02-09',
  rows: [
    {
      session_cm_id: 1000901,
      session_name: 'Starter Camp',
      session_type: 'embedded',
      enrolled: 109,
      waitlisted: 6,
      beds: 120,
      goal: 115,
      prior: 104,
      parts: [
        { label: 'Girls', enrolled: 51, waitlisted: 2, beds: 54, prior: 50 },
        { label: 'Boys', enrolled: 47, waitlisted: 4, beds: 54, prior: 54 },
        { label: 'AG', enrolled: 11, waitlisted: 0, beds: 12, prior: 0 },
      ],
    },
    {
      session_cm_id: 1000200,
      session_name: 'Session 2',
      session_type: 'main',
      enrolled: 300,
      waitlisted: 28,
      beds: 288,
      goal: null,
      prior: 268,
      parts: [
        { label: 'Girls', enrolled: 150, waitlisted: 10, beds: 138, prior: 130 },
        { label: 'Boys', enrolled: 138, waitlisted: 16, beds: 138, prior: 126 },
        { label: 'AG', enrolled: 12, waitlisted: 2, beds: 12, prior: 12 },
      ],
    },
    {
      session_cm_id: 1000300,
      session_name: 'Session 3',
      session_type: 'main',
      enrolled: 96,
      waitlisted: 0,
      beds: null,
      goal: null,
      prior: 90,
      parts: [],
    },
  ],
} as unknown as ApiTodaySessions

function velocity(stored: number, priorFinal: number): VelocityResponse {
  return {
    year: 2027,
    season_start: '2026-11-11',
    combined: {
      year: 2027,
      weekly: [],
      daily: [
        { date: '2026-11-11', day_offset: 0, gross_enrolled: 200, enrolled: 200, cancelled: 0 },
        {
          date: '2027-02-09',
          day_offset: 90,
          gross_enrolled: stored,
          enrolled: stored,
          cancelled: 0,
        },
      ],
    },
    by_session: [],
    prior_years: [
      {
        year: 2026,
        daily: [
          { date: '2025-11-12', day_offset: 0, gross_enrolled: 100, enrolled: 100, cancelled: 0 },
          { date: '2026-02-09', day_offset: 90, gross_enrolled: 700, enrolled: 700, cancelled: 0 },
          {
            date: '2026-08-01',
            day_offset: 262,
            gross_enrolled: priorFinal,
            enrolled: priorFinal,
            cancelled: 0,
          },
        ],
        weekly: [],
      },
    ],
    phase_markers: [],
    current_day_offset: 90,
    prior_day_offset: 90,
    today_day_offset: 90,
  } as unknown as VelocityResponse
}

const LIVE: LivePoint = {
  enrolled: 960,
  stored: 951,
  added: 9,
  storedDay: 90,
  x: 90.4,
  at: '2027-02-09T22:05:00Z',
  storedDate: null,
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-02-09T12:00:00Z'))
  vi.mocked(useMetricsSession).mockReturnValue({
    selectedSessionCmId: null,
    selectedSession: undefined,
    sessions: [],
    activeSessionTypes: ['main', 'embedded', 'ag'],
    sessionTypesParam: 'main,embedded,ag',
    durationParam: undefined,
    filterOptions: { sessionTypes: 'main,embedded,ag' },
  } as unknown as ReturnType<typeof useMetricsSession>)
  vi.mocked(useComparisonRegistrationData).mockReturnValue({
    primary: q(reg(2027)),
    comparison: q(PRIOR),
    isComparing: true,
  } as unknown as ReturnType<typeof useComparisonRegistrationData>)
  vi.mocked(useRegistrationMetrics).mockImplementation(
    (_year, options) =>
      q(
        reg(2027, { total_enrolled: options?.statuses === 'applied' ? 3 : 2 })
      ) as unknown as ReturnType<typeof useRegistrationMetrics>
  )
  vi.mocked(useTodaySessions).mockReturnValue(
    q(SESSIONS) as unknown as ReturnType<typeof useTodaySessions>
  )
  vi.mocked(useTodayRecent).mockReturnValue(
    q(undefined) as unknown as ReturnType<typeof useTodayRecent>
  )
  vi.mocked(useVelocity).mockReturnValue(
    q(velocity(951, 1211)) as unknown as ReturnType<typeof useVelocity>
  )
})
afterEach(() => {
  vi.useRealTimers()
})

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/analytics/today']}>
      <Routes>
        <Route path="/analytics/today" element={<TodayPage />} />
      </Routes>
    </MemoryRouter>
  )
}

describe('chart and legend capture: Analytics Today', () => {
  it('today-status-rows', () => {
    renderPage()
    const rows = screen.getByTestId('status-Cancelled').parentElement!
    expectFixture('chart', 'today-status-rows', normalisedOuterHtml(rows))
  })

  it('today-hero-keys', () => {
    renderPage()
    const keys = within(screen.getByTestId('today-hero')).getByRole('button', {
      name: /Returning/,
    }).parentElement!
    expectFixture('legend', 'today-hero-keys', normalisedOuterHtml(keys))
  })

  it('session-fill-card', () => {
    renderPage()
    expectFixture(
      'chart',
      'session-fill-card',
      normalisedOuterHtml(screen.getByTestId('today-fill'))
    )
  })

  it('pace-card', () => {
    const { container } = render(
      <PaceCard data={velocity(951, 1211)} year={2027} fold={null} live={null} />
    )
    expectFixture('chart', 'pace-card', normalisedHtml(container))
  })

  it('pace-card-live', () => {
    const { container } = render(
      <PaceCard data={velocity(951, 1211)} year={2027} fold={null} live={LIVE} />
    )
    expectFixture('chart', 'pace-card-live', normalisedHtml(container))
  })

  it('pace-card-key', () => {
    const { container } = render(
      <PaceCard data={velocity(951, 1211)} year={2027} fold={null} live={null} />
    )
    const key = container.querySelector('i.inline-block')!.parentElement!.parentElement!
    expectFixture('legend', 'pace-card-key', normalisedOuterHtml(key))
  })
})

describe('card surfaces: Analytics Today', () => {
  it('card-today-page-pace', () => {
    renderPage()
    expectFixture('card', 'today-page-476', normalisedOuterHtml(screen.getByTestId('today-pace')))
  })

  it('card-today-page-recent-error', () => {
    vi.mocked(useTodayRecent).mockReturnValue({
      data: undefined,
      isLoading: false,
      error: new Error('timeout'),
      refetch: vi.fn(),
      isPlaceholderData: false,
    } as unknown as ReturnType<typeof useTodayRecent>)
    const { container } = renderPage()
    const card = Array.from(container.querySelectorAll('section')).find(
      (s) => !s.hasAttribute('data-testid') && /recent sign-ups/i.test(s.textContent)
    )
    if (!card) throw new Error('recent sign-ups error card not found')
    expectFixture('card', 'today-page-511', normalisedOuterHtml(card))
  })

  it('card-recent-signups', () => {
    const { container } = render(
      <MemoryRouter>
        <RecentSignupsCard
          data={{
            year: 2027,
            since: '2027-02-03',
            today: '2027-02-09',
            enrollments: 2,
            waitlist_joins: 1,
            lines: [
              {
                person_id: 1,
                first_name: 'Avery',
                last_name: 'Stone',
                preferred_name: null,
                day: '2027-02-09',
                sessions: ['Session 2', 'Session 3'],
                is_new: true,
                is_second: false,
              },
              {
                person_id: 2,
                first_name: 'Blake',
                last_name: 'Reed',
                preferred_name: 'Bee',
                day: '2027-02-07',
                sessions: ['Session 2'],
                is_new: false,
                is_second: true,
              },
            ],
          }}
          note={3}
          onViewAll={() => undefined}
        />
      </MemoryRouter>
    )
    expectFixture(
      'card',
      'recent-signups-card-44',
      normalisedOuterHtml(container.firstElementChild!)
    )
  })
})
