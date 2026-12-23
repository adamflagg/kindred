// Commit A for plan 05, Analytics: select and picker looks pinned on the unmigrated code. The Velocity and
// Cancellation pages reuse charts.velocity.capture.test.tsx's mocks and data builders; the selectors follow
// SnapshotDateSelector.test, CompareYearSelector.test and MetricsSessionSelector.test.
import { act, fireEvent, render as rtlRender, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Children, cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import { CompareYearSelector } from '../../components/metrics/CompareYearSelector'
import { MetricsSessionSelector } from '../../components/metrics/MetricsSessionSelector'
import { SnapshotDateSelector } from '../../components/metrics/SnapshotDateSelector'
import { useMetricsSession, type MetricsSessionContextType } from '../../hooks/useMetricsSession'
import CancellationVelocityPage from '../../pages/metrics/trends/CancellationVelocityPage'
import VelocityPage from '../../pages/metrics/trends/VelocityPage'
import type {
  DailyDataPoint,
  VelocityCurve,
  VelocityResponse,
  WeeklyDataPoint,
} from '../../types/velocity'
import { capture } from './pickerHelpers'

process.env['TZ'] = 'UTC'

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
const velocitySession = {
  selectedSessionCmId: null,
  selectedSession: undefined,
  sessions: [],
  isLoading: false,
  sessionTypesParam: 'main',
  durationParam: null,
  filterOptions: { sessionTypes: ['main'], durations: [] },
}
vi.mock('../../hooks/useMetricsSession', () => ({ useMetricsSession: vi.fn() }))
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

beforeEach(() => {
  tooltips.contents.length = 0
  vi.mocked(useMetricsSession).mockReset()
  vi.mocked(useMetricsSession).mockReturnValue(velocitySession as never)
  state.split = false
  state.priors = [2025, 2024]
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
  vi.setSystemTime(new Date('2026-03-15T20:30:00Z'))
})
afterEach(() => {
  vi.useRealTimers()
})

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
    season_start: '2026-01-01',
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
    prior_year_season_starts: { 2025: '2025-01-01', 2024: '2024-01-01' },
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

describe('plan 05 capture: velocity zoom selects', () => {
  it('captures velocity-daily-zoom', async () => {
    state.data = response()
    render(<VelocityPage />)
    await capture(
      'velocity-daily-zoom',
      document.querySelector('#velocity-daily-zoom-start')?.parentElement
    )
  })

  it('captures velocity-weekly-zoom', async () => {
    state.data = response()
    render(<VelocityPage />)
    fireEvent.click(screen.getByRole('button', { name: 'Weekly Delta' }))
    act(() => {
      vi.advanceTimersByTime(5000)
    })
    await capture(
      'velocity-weekly-zoom',
      document.querySelector('#velocity-weekly-zoom-start')?.parentElement
    )
  })

  it('captures cancellation-daily-zoom', async () => {
    state.data = response()
    render(<CancellationVelocityPage />)
    await capture(
      'cancellation-daily-zoom',
      document.querySelector('#cancellation-daily-zoom-start')?.parentElement
    )
  })

  it('captures cancellation-weekly-zoom', async () => {
    state.data = response({ noDaily: true })
    render(<CancellationVelocityPage />)
    await capture(
      'cancellation-weekly-zoom',
      document.querySelector('#cancellation-weekly-zoom-start')?.parentElement
    )
  })
})

describe('plan 05 capture: metrics selectors', () => {
  it('captures snapshot-date-selector', async () => {
    const view = rtlRender(
      <SnapshotDateSelector
        dayOffset={null}
        onOffsetChange={vi.fn()}
        weekOptions={[
          { week_number: 22, day_offset: 154, label: 'Week 22 (Today)', is_today: true },
          { week_number: 21, day_offset: 147, label: 'Week 21 · Mar 2', is_today: false },
          { week_number: 20, day_offset: 140, label: 'Week 20 · Feb 23', is_today: false },
        ]}
      />
    )
    await capture('snapshot-date-selector', view.container.firstElementChild)
  })

  function compare(compareYear: number | null) {
    return rtlRender(
      <CompareYearSelector
        primaryYear={2025}
        compareYear={compareYear}
        onCompareYearChange={vi.fn()}
        onClear={vi.fn()}
        availableYears={[2025, 2024, 2023, 2022]}
      />
    )
  }

  it('captures compare-year-picking', async () => {
    const view = compare(null)
    fireEvent.click(screen.getByText(/compare/i))
    await capture('compare-year-picking', view.container.firstElementChild)
  })

  it('captures compare-year-active', async () => {
    const view = compare(2024)
    await capture('compare-year-active', view.container.firstElementChild)
  })

  const context = {
    selectedSessionCmId: null,
    selectedSession: undefined,
    selectedDuration: null,
    isLoading: false,
    viewMode: 'sessions' as const,
    setViewMode: vi.fn(),
    setSelectedSessionCmId: vi.fn(),
    setSelectedDuration: vi.fn(),
    clearSession: vi.fn(),
    activeSessionTypes: ['main', 'embedded'],
    sessionTypesParam: 'main,embedded',
    sessions: [],
    campSessions: [
      {
        cm_id: 1001,
        name: 'Session 1',
        session_type: 'main' as const,
        start_date: '2026-06-15',
        end_date: '2026-06-29',
      },
    ],
    questSessions: [],
    teenSessions: [
      {
        cm_id: 2001,
        name: 'SCIT 2026',
        session_type: 'scit' as const,
        start_date: '2026-08-01',
        end_date: '2026-08-14',
      },
      {
        cm_id: 2002,
        name: 'TLI 2026',
        session_type: 'tli' as const,
        start_date: '2026-08-10',
        end_date: '2026-08-24',
      },
    ],
    hasScit: true,
    hasTli: true,
    selectedTeenType: null as 'scit' | 'tli' | null,
    setSelectedTeenType: vi.fn(),
    durationGroups: new Map([
      [
        '1-week',
        [
          {
            cm_id: 1001,
            name: 'Session 1',
            session_type: 'main',
            start_date: '2026-06-15',
            end_date: '2026-06-21',
          },
        ],
      ],
    ]) as MetricsSessionContextType['durationGroups'],
    durationParam: undefined,
    filterOptions: {} as MetricsSessionContextType['filterOptions'],
    expandedRetention: false,
    setExpandedRetention: vi.fn(),
    compareYear: null,
    setCompareYear: vi.fn(),
    isComparing: false,
    includeTeenPipeline: false,
    setIncludeTeenPipeline: vi.fn(),
    scopeHasTeens: false,
  } satisfies MetricsSessionContextType

  it('captures metrics-session-selector', async () => {
    vi.mocked(useMetricsSession).mockReturnValue(context)
    const view = rtlRender(<MetricsSessionSelector comparesWith={2025} />)
    await capture('metrics-session-selector', view.container.firstElementChild)
  })

  it('captures metrics-session-selector-open', async () => {
    vi.mocked(useMetricsSession).mockReturnValue(context)
    vi.useRealTimers()
    const view = rtlRender(<MetricsSessionSelector comparesWith={2025} />)
    await userEvent.click(screen.getByRole('button', { name: /^Sessions/ }))
    await capture('metrics-session-selector-open', view.container.firstElementChild)
  })
})
