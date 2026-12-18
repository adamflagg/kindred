// Kit capture 11 (charts, legends): DOM fixtures for the pure chart and legend call sites,
// generated on the unmigrated code (commit A). Later commits leave the fixtures alone.
import { render } from '@testing-library/react'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import { AgeChart } from '../../components/metrics/AgeChart'
import { ChartLegend } from '../../components/metrics/ChartLegend'
import { CssHorizontalBarChart } from '../../components/metrics/CssHorizontalBarChart'
import { CssStackedHorizontalBarChart } from '../../components/metrics/CssStackedHorizontalBarChart'
import { CssVerticalBarChart } from '../../components/metrics/CssVerticalBarChart'
import { CssVerticalGroupedBarChart } from '../../components/metrics/CssVerticalGroupedBarChart'
import { CssVerticalRetentionBarChart } from '../../components/metrics/CssVerticalRetentionBarChart'
import { CssVerticalStackedBarChart } from '../../components/metrics/CssVerticalStackedBarChart'
import { SESSION_LABEL_WIDTH } from '../../components/metrics/cssChartUtils'
import { BunkUtilizationBar } from '../../components/BunkUtilizationBar'
import { VelocityPaceCard } from '../../components/velocity/VelocityPaceCard'
import type { PaceModel, PaceRow } from '../../components/velocity/velocityPace'
import { normalisedHtml } from './renderSnapshot'
import { expectFixture } from './fixture'

process.env['TZ'] = 'UTC'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-06-15T12:00:00Z'))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('chart capture: CSS bar charts', () => {
  it('vertical-bar', () => {
    const { container } = render(
      <CssVerticalBarChart
        title="Campers by grade"
        data={[
          { name: 'Third grade through fifth', value: 40 },
          { name: 'Sixth', value: 70 },
          { name: 'Seventh', value: 100 },
          { name: 'Eighth', value: 55 },
        ]}
        rotateLabels
        labelFormat={(item) => String(item.value)}
        onBarClick={() => undefined}
      />
    )
    expectFixture('chart', 'vertical-bar', normalisedHtml(container))
  })

  it('vertical-grouped', () => {
    const { container } = render(
      <CssVerticalGroupedBarChart
        title="Enrolled by session"
        series={[
          { key: 'a', label: 'Last year', color: 'hsl(200, 70%, 50%)' },
          { key: 'b', label: 'This year', color: 'hsl(160, 100%, 35%)' },
        ]}
        data={[
          { name: 'Session 1', a: 40, b: 55 },
          { name: 'Session 2', a: 60, b: 52 },
          { name: 'Session 3', a: 30, b: 41 },
        ]}
      />
    )
    expectFixture('chart', 'vertical-grouped', normalisedHtml(container))
  })

  it('vertical-stacked', () => {
    const { container } = render(
      <CssVerticalStackedBarChart
        title="Gender by session"
        segments={[
          { key: 'f', label: 'Female', color: 'hsl(330, 70%, 55%)' },
          { key: 'm', label: 'Male', color: 'hsl(210, 70%, 50%)' },
          { key: 'o', label: 'Another identity', color: 'hsl(270, 50%, 55%)', hatch: true },
        ]}
        data={[
          { name: 'Session 1', total: 60, f: 28, m: 29, o: 3 },
          { name: 'Session 2', total: 50, f: 24, m: 24, o: 2 },
        ]}
        showTotalLabel
      />
    )
    expectFixture('chart', 'vertical-stacked', normalisedHtml(container))
  })

  it('horizontal-bar', () => {
    const { container } = render(
      <CssHorizontalBarChart
        title="Campers by town"
        breakdownType="city"
        onBarClick={() => undefined}
        data={[
          { name: 'Riverton', value: 30, percentage: 50, id: 'riverton' },
          { name: 'Lakeside', value: 20, percentage: 33.3, id: 'lakeside' },
          { name: 'Hillview', value: 10, percentage: 16.7, id: 'hillview' },
        ]}
      />
    )
    expectFixture('chart', 'horizontal-bar', normalisedHtml(container))
  })

  it('stacked-horizontal', () => {
    const { container } = render(
      <CssStackedHorizontalBarChart
        title="Cancellations by session"
        labelWidth={SESSION_LABEL_WIDTH}
        onBarClick={() => undefined}
        segments={[
          { key: 'a', label: 'Before May', color: 'hsl(200, 70%, 50%)' },
          { key: 'b', label: 'After May', color: 'hsl(350, 70%, 50%)' },
        ]}
        data={[
          { name: 'Session 1', total: 12, a: 8, b: 4 },
          { name: 'Session 2', total: 9, a: 3, b: 6 },
        ]}
      />
    )
    expectFixture('chart', 'stacked-horizontal', normalisedHtml(container))
  })

  it('age-chart', () => {
    const { container } = render(
      <AgeChart
        title="Campers by age"
        note={2}
        data={[
          { band: '5-7', count: 22, percentage: 20 },
          { band: '8-10', count: 41, percentage: 40 },
          { band: '11-13', count: 30, percentage: 30 },
          { band: 'none', count: 5, percentage: 10 },
        ]}
      />
    )
    expectFixture('chart', 'age-chart', normalisedHtml(container))
  })

  it('retention-bar-chart', () => {
    const { container } = render(
      <CssVerticalRetentionBarChart
        title="Retention by session"
        data={[
          { name: 'Session 1', retentionRate: 0.8, baseCount: 50, returnedCount: 40 },
          { name: 'Session 2', retentionRate: 0.5, baseCount: 40, returnedCount: 20 },
          { name: 'Session 3', retentionRate: 0.2, baseCount: 30, returnedCount: 6 },
        ]}
      />
    )
    expectFixture('chart', 'retention-bar-chart', normalisedHtml(container))
  })
})

describe('chart capture: bars', () => {
  it('bunk-utilization-bar', () => {
    const { container } = render(
      <div>
        <BunkUtilizationBar utilization={50} occupancy={5} capacity={10} />
        <BunkUtilizationBar utilization={75} occupancy={9} capacity={12} />
        <BunkUtilizationBar utilization={95} occupancy={19} capacity={20} />
        <BunkUtilizationBar utilization={120} occupancy={12} capacity={10} />
      </div>
    )
    expectFixture('chart', 'bunk-utilization-bar', normalisedHtml(container))
  })

  function paceRow(name: string, now: number, prior: number, more: Partial<PaceRow> = {}): PaceRow {
    const change = now - prior
    return {
      cmId: name.length,
      name,
      now,
      prior,
      change,
      level: Math.abs(change) <= 2,
      embedded: false,
      folded: [],
      ...more,
    }
  }

  it('velocity-pace-card', () => {
    const model: PaceModel = {
      rows: [
        paceRow('Session 1', 200, 230),
        paceRow('Session 3', 90, 92),
        paceRow('Session 2', 250, 250),
        paceRow('Quest', 1_212, 1_245),
        paceRow('Session 2a', 108, 78, { embedded: true }),
      ],
      counts: { behind: 2, level: 2, ahead: 1, new: 0 },
      scale: 33,
      notOffered: [{ name: 'Session 5', prior: 40 }],
      canFold: true,
    }
    const { container } = render(
      <VelocityPaceCard
        model={model}
        year={2026}
        priorYear={2025}
        basis="same_point"
        firstNoteN={2}
        fold={false}
        onFold={() => undefined}
        pending={false}
      />
    )
    expectFixture('chart', 'velocity-pace-card', normalisedHtml(container))
  })
})

describe('legend capture: chart legend', () => {
  it('chart-legend', () => {
    const { container } = render(
      <div>
        <ChartLegend
          items={[
            { label: 'Female', color: 'hsl(330, 70%, 55%)' },
            { label: 'Male', color: 'hsl(210, 70%, 50%)' },
            { label: 'Another identity', color: 'hsl(270, 50%, 55%)', hatch: true },
          ]}
        />
        <ChartLegend
          className="mt-2"
          items={Array.from({ length: 7 }, (_, i) => ({
            label: `Series ${String(i + 1)}`,
            color: `hsl(${String(i * 40)}, 60%, 50%)`,
          }))}
        />
      </div>
    )
    expectFixture('legend', 'chart-legend', normalisedHtml(container))
  })
})
