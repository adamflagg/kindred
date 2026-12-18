// Kit capture 12c (date): Velocity and Cancellation Velocity axis ticks and prior-year tooltip dates in two
// time zones (commit A). Harness copied from charts.velocity.capture.test.tsx.
import { act, renderHook, render as rtlRender } from '@testing-library/react'
import { Children, cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useVelocityChartData } from '../../hooks/useVelocityChartData'
import CancellationVelocityPage from '../../pages/metrics/trends/CancellationVelocityPage'
import VelocityPage from '../../pages/metrics/trends/VelocityPage'
import type {
  DailyDataPoint,
  VelocityCurve,
  VelocityResponse,
  WeeklyDataPoint,
} from '../../types/velocity'
import { normalisedHtml, normalisedOuterHtml } from './renderSnapshot'
import { NOW, useZone, ZONES } from './dateZones'
import { expectFixture } from './fixture'

const tooltips = vi.hoisted(() => ({ contents: [] as unknown[] }))
const state = vi.hoisted(() => ({
  data: undefined as VelocityResponse | undefined,
  split: false,
  priors: [] as number[],
}))

vi.mock('recharts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('recharts')>()
  return {
    ...actual,
    ResponsiveContainer: ({
      children,
      height,
    }: {
      children: ReactNode
      height?: number | string
    }) => {
      const h = typeof height === 'number' ? height : 320
      return (
        <div style={{ width: 800, height: h }}>
          {Children.map(children, (c) =>
            isValidElement(c)
              ? cloneElement(c as ReactElement<{ width?: number; height?: number }>, {
                  width: 800,
                  height: h,
                })
              : c
          )}
        </div>
      )
    },
    Tooltip: ({ content }: { content?: unknown }) => {
      tooltips.contents.push(content)
      return null
    },
  }
})
vi.mock('../../hooks/useCurrentYear', () => ({
  useCurrentYear: () => ({ currentYear: 2026, availableYears: [2024, 2025, 2026] }),
}))
vi.mock('../../hooks/useMetricsSession', () => ({
  useMetricsSession: () => ({
    selectedSessionCmId: null,
    selectedSession: undefined,
    sessions: [],
    isLoading: false,
    sessionTypesParam: 'main',
    durationParam: null,
    filterOptions: { sessionTypes: ['main'], durations: [] },
  }),
}))
vi.mock('../../hooks/useVelocityControls', () => ({
  useVelocityControls: () => ({
    splitByGender: state.split,
    genderBasis: 'field',
    setGenderBasis: vi.fn(),
    selectedPriorYears: state.priors,
    implicitDefaultPrior: null,
    droppedDefaultPrior: null,
    dropDefaultPrior: vi.fn(),
    paceFold: false,
    setPaceFold: vi.fn(),
    priorYearOptions: [2025, 2024],
    availablePriorYears: [2025, 2024],
    togglePriorYear: vi.fn(),
    toggleGender: vi.fn(),
    handleGenderToggle: vi.fn(),
  }),
}))
vi.mock('../../hooks/useVelocity', () => ({
  useVelocity: () => ({ data: state.data, isLoading: false, error: null }),
}))
vi.mock('../../hooks/useLiveSync', () => ({
  useLiveSync: () => ({
    sync: { at: '2026-03-15T20:00:00Z', failed: false, nightly: false },
    now: Date.parse('2026-03-15T20:30:00Z'),
  }),
}))
vi.mock('../../components/velocity', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../components/velocity')>()),
  VelocityControls: ({ extraControls }: { extraControls?: ReactNode }) => (
    <div data-testid="velocity-controls">{extraControls}</div>
  ),
}))

function render(ui: ReactElement) {
  const out = rtlRender(<MemoryRouter>{ui}</MemoryRouter>)
  act(() => {
    vi.advanceTimersByTime(5000)
  })
  return out
}

function lastTooltip(payload: unknown[], label: number): string {
  const content = tooltips.contents.at(-1)
  expect(typeof content).toBe('function')
  const card = (content as (p: unknown) => ReactElement | null)({ active: true, payload, label })
  expect(card).not.toBeNull()
  const { container } = rtlRender(card as ReactElement)
  return normalisedHtml(container)
}

const DAY = 86_400_000

function dateOf(startMs: number, offset: number): string {
  return new Date(startMs + offset * DAY).toISOString().slice(0, 10)
}

function daily(
  startMs: number,
  scale: number,
  days: number,
  gender: number | null
): DailyDataPoint[] {
  const g = (n: number) => (gender === null ? null : Math.round(n * gender))
  return Array.from({ length: days }, (_, i) => {
    const enrolled = Math.round((20 + i * 2) * scale)
    const cancelled = Math.round((1 + i * 0.4) * scale)
    return {
      date: dateOf(startMs, i),
      day_offset: i,
      gross_enrolled: enrolled + cancelled,
      enrolled,
      cancelled,
      daily_new: Math.round(2 * scale),
      daily_cancelled: Math.round(0.4 * scale),
      daily_new_boys: g(2 * scale),
      daily_new_girls: g(2 * scale),
      daily_cancelled_boys: g(0.4 * scale),
      daily_cancelled_girls: g(0.4 * scale),
      gross_enrolled_boys: g(enrolled + cancelled),
      gross_enrolled_girls: g(enrolled + cancelled),
      enrolled_boys: g(enrolled),
      enrolled_girls: g(enrolled),
      data_source: 'snapshot',
    }
  })
}

function weekly(
  startMs: number,
  scale: number,
  weeks: number,
  gender: number | null
): WeeklyDataPoint[] {
  const g = (n: number) => (gender === null ? null : Math.round(n * gender))
  return Array.from({ length: weeks }, (_, i) => {
    const enrolled = Math.round((30 + i * 14) * scale)
    return {
      week_start: dateOf(startMs, i * 7),
      week_end: dateOf(startMs, i * 7 + 6),
      week_label: `Wk ${String(i + 1)}`,
      week_number: i + 1,
      enrolled,
      delta: Math.round(14 * scale),
      data_source: 'snapshot',
      gross_enrolled: enrolled + 5,
      weekly_new: Math.round(16 * scale),
      weekly_cancelled: Math.round(2 * scale),
      is_partial: i === weeks - 1,
      days_in_week: i === weeks - 1 ? 3 : 7,
      enrolled_boys: g(enrolled),
      enrolled_girls: g(enrolled),
      gross_enrolled_boys: g(enrolled + 5),
      gross_enrolled_girls: g(enrolled + 5),
      weekly_new_boys: g(16 * scale),
      weekly_new_girls: g(16 * scale),
      weekly_cancelled_boys: g(2 * scale),
      weekly_cancelled_girls: g(2 * scale),
    }
  })
}

const curve = (
  over: Partial<VelocityCurve> & Pick<VelocityCurve, 'year'>,
  scale: number,
  gender: number | null,
  days = 74,
  weeks = 11
): VelocityCurve => ({
  session_cm_id: null,
  session_name: null,
  gender: null,
  daily: daily(Date.parse(`${String(over.year)}-01-01T00:00:00Z`), scale, days, gender),
  weekly: weekly(Date.parse(`${String(over.year)}-01-01T00:00:00Z`), scale, weeks, gender),
  ...over,
})

function response(over: { split?: boolean; noDaily?: boolean } = {}): VelocityResponse {
  const gender = over.split ? 0.5 : null
  const days = over.noDaily ? 0 : 74
  const combined = curve({ year: 2026 }, 1, gender, days)
  const prior = (year: number, scale: number) => ({
    ...curve({ year }, scale, gender, over.noDaily ? 0 : 120, 17),
    at_current_point: Math.round(100 * scale),
  })
  return {
    year: 2026,
    season_start: '2026-03-08',
    combined,
    by_session: [],
    by_gender: over.split
      ? ['M', 'F'].map((g) => curve({ year: 2026, gender: g }, 0.5, 0.5, days))
      : [],
    prior_years: [prior(2025, 0.9), prior(2024, 0.8)],
    prior_year_by_gender: over.split
      ? [2025, 2024].flatMap((y) =>
          ['M', 'F'].map((g) => curve({ year: y, gender: g }, 0.45, 0.5, 120, 17))
        )
      : [],
    phase_markers: [
      { phase: 'priority', date: '2026-01-08', label: 'Priority', week_number: 2 },
      { phase: 'early', date: '2026-01-22', label: 'Early', week_number: 4 },
      { phase: 'open', date: '2026-02-05', label: 'Open', week_number: 6 },
    ],
    session_gender_breakdown: [],
    cancelled_to_date: 30,
    prior_year_cancelled_to_date: [
      { year: 2025, cancelled_at_current_week: 25, cancelled_final: 60 },
      { year: 2024, cancelled_at_current_week: 22, cancelled_final: 55 },
    ],
    prior_year_session_summaries: [],
    prior_year_season_starts: { 2025: '2025-03-09', 2024: '2024-03-10' },
    daily: combined.daily,
    weekly: combined.weekly,
    warnings: [],
    current_day_offset: over.noDaily ? null : 73,
    prior_day_offset: over.noDaily ? null : 73,
    today_day_offset: over.noDaily ? null : 73,
    live: over.noDaily ? null : { enrolled: 172, stored_at: '2026-03-15T08:00:00Z' },
    ...(over.split ? { gender_basis: 'field' as const } : {}),
  }
}

const NET = [
  { name: '2026', value: 120, color: 'hsl(160, 100%, 35%)' },
  { name: '2025', value: 110, color: 'hsl(200, 70%, 50%)' },
  { name: '2024', value: 100, color: 'hsl(100, 70%, 50%)' },
]

describe.each(ZONES)('velocity dates in %s', (zone, tag) => {
  useZone(zone)
  beforeEach(() => {
    // The chart pages need timers too (render() advances them to let Recharts settle).
    vi.useFakeTimers({
      toFake: [
        'Date',
        'setTimeout',
        'clearTimeout',
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'performance',
      ],
    })
    vi.setSystemTime(NOW)
  })

  it('VelocityPage ticks and tooltips', () => {
    tooltips.contents.length = 0
    state.split = false
    state.priors = [2025, 2024]
    state.data = response()
    const { container, unmount } = render(<VelocityPage />)
    const axis = container.querySelector('.recharts-xAxis')
    if (!axis) throw new Error('x axis not drawn')
    expectFixture('date', `velocity-page-142-axis-${tag}`, normalisedOuterHtml(axis))
    expectFixture('date', `velocity-page-142-tooltip-${tag}`, lastTooltip(NET, 5))
    unmount()
  })

  it('CancellationVelocityPage ticks and tooltips', () => {
    tooltips.contents.length = 0
    state.split = false
    state.priors = [2025, 2024]
    state.data = response()
    const { container, unmount } = render(<CancellationVelocityPage />)
    const axis = container.querySelector('.recharts-xAxis')
    if (!axis) throw new Error('x axis not drawn')
    expectFixture('date', `cancellation-velocity-page-104-axis-${tag}`, normalisedOuterHtml(axis))
    expectFixture('date', `cancellation-velocity-page-104-tooltip-${tag}`, lastTooltip(NET, 5))
    unmount()
  })

  it('weekly view', () => {
    tooltips.contents.length = 0
    state.priors = [2025, 2024]
    state.data = response({ noDaily: true })
    const { container, unmount } = render(<VelocityPage />)
    const axis = container.querySelector('.recharts-xAxis')
    if (!axis) throw new Error('x axis not drawn')
    expectFixture('date', `velocity-page-weekly-axis-${tag}`, normalisedOuterHtml(axis))
    unmount()
  })

  it('useVelocityChartData dailyTickFormatter', () => {
    state.data = response()
    const { result } = renderHook(() =>
      useVelocityChartData(state.data, [], {
        metric: 'enrollment',
        splitByGender: false,
        selectedPriorYears: [2025, 2024],
      })
    )
    const out = [0, 1, 7, 73, 120, 300].map((offset) => result.current.dailyTickFormatter(offset))
    expectFixture('date', `use-velocity-chart-data-312-${tag}`, JSON.stringify(out, null, 2))
  })
})
