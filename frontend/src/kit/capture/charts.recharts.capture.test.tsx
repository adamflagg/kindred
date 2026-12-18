// Kit capture 11 (charts, legends): the Recharts compositions and their tooltip cards. Recharts runs for
// real; only ResponsiveContainer is sized and Tooltip hands over its `content` element so each tooltip
// card can be rendered on its own. Fixtures generated on the unmigrated code (commit A).
import { act, render as rtlRender } from '@testing-library/react'
import { Children, cloneElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { BreakdownChart } from '../../components/metrics/BreakdownChart'
import { NestedGenderDonut } from '../../components/metrics/NestedGenderDonut'
import { RetentionRateLine } from '../../components/metrics/RetentionRateLine'
import { RetentionRateLineChart } from '../../components/metrics/RetentionRateLineChart'
import { SessionFlowSankey } from '../../components/metrics/SessionFlowSankey'
import { TrendLineChart } from '../../components/metrics/TrendLineChart'
import type { GenderBreakdown, RetentionTrendYear, YearMetrics } from '../../types/metrics'
import { normalisedHtml } from './renderSnapshot'
import { expectFixture } from './fixture'

process.env['TZ'] = 'UTC'

const tooltips = vi.hoisted(() => ({ contents: [] as unknown[] }))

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
        <div style={{ width: 640, height: h }}>
          {Children.map(children, (c) =>
            isValidElement(c)
              ? cloneElement(c as ReactElement<{ width?: number; height?: number }>, {
                  width: 640,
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

/** Recharts writes generated ids (`recharts1-clip`); fixtures must not depend on the counter. */
function scrub(html: string): string {
  return html.replace(/recharts\d+-/g, 'recharts-')
}

function snap(container: Element): string {
  return scrub(normalisedHtml(container))
}

/** Renders the last tooltip card Recharts was given, as if hovered with `payload`. */
function tooltipCard(payload: unknown[], label?: string): string {
  const content = tooltips.contents.at(-1)
  expect(isValidElement(content)).toBe(true)
  const { container } = render(
    cloneElement(content as ReactElement<Record<string, unknown>>, {
      active: true,
      payload,
      ...(label !== undefined ? { label } : {}),
    })
  )
  return normalisedHtml(container)
}

/** Renders, then runs Recharts' entry animation to its end so every path is drawn. */
function render(ui: ReactElement) {
  const out = rtlRender(ui)
  act(() => {
    vi.advanceTimersByTime(5000)
  })
  return out
}

beforeEach(() => {
  tooltips.contents.length = 0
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
  vi.setSystemTime(new Date('2026-06-15T12:00:00Z'))
})
afterEach(() => {
  vi.useRealTimers()
})

const GENDERS: GenderBreakdown[] = [
  { gender: 'Girl/woman', count: 4, percentage: 40, no_enrollment: 3, has_enrollment: 1 },
  { gender: 'Boy/man', count: 4, percentage: 40, no_enrollment: 1, has_enrollment: 3 },
  { gender: 'not given', count: 2, percentage: 20, no_enrollment: 2, has_enrollment: 0 },
]

const year = (y: number, total: number, more: Partial<YearMetrics> = {}): YearMetrics => ({
  year: y,
  total_enrolled: total,
  by_gender: [
    { gender: 'Girl/woman', count: total / 2, percentage: 50 },
    { gender: 'Boy/man', count: total / 2, percentage: 50 },
  ],
  new_vs_returning: {
    new_count: total / 4,
    returning_count: (total * 3) / 4,
    new_percentage: 25,
    returning_percentage: 75,
  },
  total_cancelled: 5,
  cancellation_rate: 5,
  ...more,
})

const TREND_YEARS: YearMetrics[] = [
  year(2023, 100, { has_cancellation_data: false }),
  year(2024, 120),
  year(2025, 140),
  year(2026, 160),
]

describe('chart capture: Recharts compositions', () => {
  it('breakdown-chart', () => {
    const { container } = render(
      <BreakdownChart
        title="Campers by gender"
        data={[
          { name: 'Girls', value: 60, percentage: 60 },
          { name: 'Boys', value: 30, percentage: 30 },
          { name: 'Another', value: 10, percentage: 10 },
        ]}
        showPercentage
        breakdownType="gender"
        onSegmentClick={() => undefined}
      />
    )
    expectFixture('chart', 'breakdown-chart', snap(container))
    expectFixture(
      'chart',
      'breakdown-chart-tooltip',
      tooltipCard([{ payload: { name: 'Girls', value: 60, percentage: 60 } }])
    )
  })

  it('breakdown-chart-side-table', () => {
    const { container } = render(
      <BreakdownChart
        title="Campers by gender"
        sideTable="Gender"
        data={[
          { name: 'Girls', value: 60, percentage: 60 },
          { name: 'Boys', value: 40, percentage: 40 },
        ]}
      />
    )
    expectFixture('chart', 'breakdown-chart-side-table', snap(container))
  })

  it('nested-gender-donut', () => {
    const { container } = render(
      <NestedGenderDonut
        title="Waitlist by gender"
        data={GENDERS}
        outerRing="other sessions"
        parts={[
          { key: 'no_enrollment', label: 'No Other Sessions', opacity: 1 },
          { key: 'has_enrollment', label: 'Has Other Sessions', opacity: 0.5 },
        ]}
      />
    )
    expectFixture('chart', 'nested-gender-donut', snap(container))
  })

  it('trend-line-chart', () => {
    const { container } = render(
      <TrendLineChart title="Cancellation rate" metric="cancellation_rate" data={TREND_YEARS} />
    )
    expectFixture('chart', 'trend-line-chart', snap(container))
    expectFixture(
      'chart',
      'trend-line-chart-tooltip',
      tooltipCard(
        [{ dataKey: 'cancellation_rate', name: 'cancellation_rate', value: 5, color: 'red' }],
        '2024'
      )
    )
  })

  it('trend-line-chart-new-returning', () => {
    const { container } = render(
      <TrendLineChart title="New and returning" metric="new_vs_returning" data={TREND_YEARS} />
    )
    expectFixture('chart', 'trend-line-chart-new-returning', snap(container))
  })

  const trend = (
    from: number,
    rate: number,
    samePoint: number | null = null
  ): RetentionTrendYear => ({
    from_year: from,
    to_year: from + 1,
    retention_rate: rate,
    base_count: 1000,
    returned_count: Math.round(rate * 1000),
    by_gender: [],
    by_grade: [],
    same_point_rate: samePoint,
  })

  it('retention-rate-line', () => {
    const { container } = render(
      <RetentionRateLine
        title="Retention trend"
        data={[trend(2023, 0.7), trend(2024, 0.65), trend(2025, 0.6)]}
      />
    )
    expectFixture('chart', 'retention-rate-line', snap(container))
    expectFixture(
      'chart',
      'retention-rate-line-tooltip',
      tooltipCard([
        {
          payload: {
            transition: '2024 to 2025',
            name: '2025',
            retentionRate: 65,
            baseCount: 100,
            returnedCount: 65,
          },
        },
      ])
    )
  })

  it('retention-rate-line-live', () => {
    const { container } = render(
      <RetentionRateLine
        title="Retention trend"
        data={[trend(2023, 0.7, 0.6), trend(2024, 0.65, 0.62), trend(2025, 0.6, 0.58)]}
        samePoint={{ asOf: '2026-06-15', noteN: 2, throughNextDay: false, pending: false }}
      />
    )
    expectFixture('chart', 'retention-rate-line-live', snap(container))
  })

  it('retention-rate-line-chart', () => {
    const { container } = render(
      <RetentionRateLineChart
        title="Retention by grade"
        data={[
          { name: '1', retentionRate: 0.61, baseCount: 200, returnedCount: 122, priorRate: 0.597 },
          { name: '2', retentionRate: 0.658, baseCount: 180, returnedCount: 118, priorRate: 0.712 },
          { name: '3', retentionRate: 0.55, baseCount: 160, returnedCount: 88, priorRate: 0.5 },
        ]}
        compare={{
          live: false,
          noteN: 1,
          label: "vs last year's final",
          pending: false,
          priorLegend: '2025 final',
          priorYear: 2025,
        }}
      />
    )
    expectFixture('chart', 'retention-rate-line-chart', snap(container))
    expectFixture(
      'chart',
      'retention-rate-line-chart-tooltip',
      tooltipCard([
        { payload: { name: '2', rate: 65.8, baseCount: 180, returnedCount: 118, prior: 71.2 } },
      ])
    )
  })

  it('session-flow-sankey', () => {
    const { container } = render(
      <SessionFlowSankey
        title="Session flow 2025 to 2026"
        data={{
          nodes: [
            { name: 'Session 1 (from)', cmId: 1000 },
            { name: 'Session 2 (from)', cmId: 1001 },
            { name: 'Session 1 (to)', cmId: 1000 },
            { name: 'Session 2 (to)', cmId: 1001 },
            { name: 'Did Not Return', cmId: null },
          ],
          links: [
            { source: 0, target: 2, value: 30 },
            { source: 0, target: 3, value: 15 },
            { source: 0, target: 4, value: 10 },
            { source: 1, target: 2, value: 5 },
            { source: 1, target: 3, value: 25 },
            { source: 1, target: 4, value: 8 },
          ],
        }}
      />
    )
    expectFixture('chart', 'session-flow-sankey', snap(container))
    expectFixture(
      'chart',
      'session-flow-sankey-tooltip',
      tooltipCard([{ payload: { payload: { source: 0, target: 2, value: 30 } } }])
    )
  })
})
