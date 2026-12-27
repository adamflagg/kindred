// Kit capture 02a (tiles, hero, chart frames): DOM fixtures for the components that render without a
// page harness. Generated on the unmigrated code (commit A); later commits leave the fixtures alone.
import { render } from '@testing-library/react'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import { ChartCard } from '../../components/metrics/ChartCard'
import { GeoSummaryCards } from '../../components/metrics/geo/GeoSummaryCards'
import { MetricCard } from '../../components/metrics/MetricCard'
import { SessionFlowSankey } from '../../components/metrics/SessionFlowSankey'
import AreaFilterBar from '../../components/session/AreaFilterBar'
import { VelocityPaceCard } from '../../components/velocity/VelocityPaceCard'
import type { PaceModel, PaceRow } from '../../components/velocity/velocityPace'
import { WeekendStatsBar } from '../../components/weekend/WeekendStatsBar'
import { ValidationScoreCard } from '../../pages/ScenarioComparisonPage'
import type { ValidationResult, ValidationStatistics } from '../../pages/ScenarioComparisonPage'
import type { Bunk, Camper } from '../../types/app-types'
import type { LodgingUnitRow, RosterCountSummary, RosterPartyRow } from '../../types/lodging'
import type { SankeyData } from '../../utils/retentionTransforms'
import { HorizontalBarChart } from '../charts/HorizontalBarChart'
import { StackedHorizontalBarChart } from '../charts/StackedHorizontalBarChart'
import { VerticalBarChart } from '../charts/VerticalBarChart'
import { VerticalGroupedBarChart } from '../charts/VerticalGroupedBarChart'
import { VerticalStackedBarChart } from '../charts/VerticalStackedBarChart'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'

process.env['TZ'] = 'UTC'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-06-10T12:00:00Z'))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('tile capture: MetricCard', () => {
  it('metric-plain', () => {
    const { container } = render(<MetricCard title="Enrolled" value={128} />)
    expectFixture('tile', 'metric-plain', normalisedHtml(container))
  })

  it('metric-auto-delta', () => {
    const { container } = render(
      <MetricCard title="Enrolled" value={128} compareValue={120} compareYear={2025} />
    )
    expectFixture('tile', 'metric-auto-delta', normalisedHtml(container))
  })

  it('metric-inverse', () => {
    const { container } = render(
      <MetricCard
        title="Cancelled"
        value={12}
        compareValue={20}
        compareYear={2025}
        sentiment="inverse"
      />
    )
    expectFixture('tile', 'metric-inverse', normalisedHtml(container))
  })

  it('metric-muted', () => {
    const { container } = render(
      <MetricCard title="Waitlisted" value={30} compareValue={25} sentiment="muted" />
    )
    expectFixture('tile', 'metric-muted', normalisedHtml(container))
  })

  it('metric-manual-trend', () => {
    const { container } = render(
      <MetricCard title="Retention" value="82%" trend="up" trendValue="+5%" />
    )
    expectFixture('tile', 'metric-manual-trend', normalisedHtml(container))
  })

  it('metric-badge-detail', () => {
    const { container } = render(
      <MetricCard
        title="Returning"
        value={64}
        note={2}
        badge={<span>▲ +1.9 pts</span>}
        subtitle="of last year's campers"
        detail="2025 had 61 by this day"
      />
    )
    expectFixture('tile', 'metric-badge-detail', normalisedHtml(container))
  })

  it('metric-open', () => {
    const { container } = render(<MetricCard title="Enrolled" value={128} onClick={vi.fn()} />)
    expectFixture('tile', 'metric-open', normalisedHtml(container))
  })
})

describe('tile capture: Geo summary', () => {
  it('geo-summary', () => {
    const { container } = render(
      <GeoSummaryCards
        cityCount={42}
        schoolCount={17}
        synagogueCount={9}
        topLocation={{
          name: 'Riverside Elementary',
          count: 21,
          percentage: 12.5,
          category: 'school',
        }}
      />
    )
    expectFixture('tile', 'geo-summary', normalisedHtml(container))
  })

  it('geo-summary-no-top', () => {
    const { container } = render(
      <GeoSummaryCards cityCount={42} schoolCount={17} synagogueCount={9} />
    )
    expectFixture('tile', 'geo-summary-no-top', normalisedHtml(container))
  })
})

describe('tile capture: validation score panels', () => {
  function stats(over: Partial<ValidationStatistics>): ValidationResult {
    return {
      statistics: {
        mp_campers_total: 50,
        mp_campers_with_at_least_one_satisfied: 45,
        mp_campers_with_all_satisfied: 32,
        staff_requests: 10,
        satisfied_staff_requests: 4,
        staff_request_satisfaction_rate: 0.4,
        negative_request_violations: 0,
        isolation_risks: 2,
        ...over,
      } as ValidationStatistics,
      issues: [],
    }
  }

  it('score-missing', () => {
    const { container } = render(
      <ValidationScoreCard label="Draft B" validation={null} side="right" />
    )
    expectFixture('tile', 'score-missing', normalisedHtml(container))
  })

  it('score-production', () => {
    const { container } = render(
      <ValidationScoreCard label="Live" validation={stats({})} side="left" isProduction />
    )
    expectFixture('tile', 'score-production', normalisedHtml(container))
  })

  it('score-left', () => {
    const { container } = render(
      <ValidationScoreCard label="Draft A" validation={stats({})} side="left" />
    )
    expectFixture('tile', 'score-left', normalisedHtml(container))
  })

  it('score-right', () => {
    const { container } = render(
      <ValidationScoreCard
        label="Draft B"
        validation={stats({
          mp_campers_with_at_least_one_satisfied: 31,
          mp_campers_with_all_satisfied: 12,
          staff_requests: 10,
          satisfied_staff_requests: 9,
          staff_request_satisfaction_rate: 0.9,
          negative_request_violations: 3,
          isolation_risks: 0,
        })}
        side="right"
      />
    )
    expectFixture('tile', 'score-right', normalisedHtml(container))
  })
})

describe('tile capture: the figures beside a board’s tabs', () => {
  const bunks = [
    { id: 'b1', gender: 'M' },
    { id: 'b2', gender: 'F' },
  ] as unknown as Bunk[]
  const campers = [
    { id: 'c1', gender: 'M', session_cm_id: 1, assigned_bunk: 'b1' },
    { id: 'c2', gender: 'F', session_cm_id: 1, assigned_bunk: 'b2' },
    { id: 'c3', gender: 'F', session_cm_id: 1 },
  ] as unknown as Camper[]

  it('tab-row-summer', () => {
    const { container } = render(
      <AreaFilterBar
        selectedArea="all"
        onAreaChange={vi.fn()}
        showAgArea={false}
        bunks={bunks}
        campers={campers}
        agSessionCmIds={[]}
        onShowUnassigned={vi.fn()}
      />
    )
    expectFixture('tile', 'tab-row-summer', normalisedHtml(container))
  })

  function counts(over: Partial<RosterCountSummary> = {}): RosterCountSummary {
    return {
      parties_total: 62,
      parties_assigned: 56,
      parties_unassigned: 6,
      units_total: 82,
      units_family_available: 79,
      spots_family_available: 389,
      units_capacity_unknown: 5,
      units_unconfirmed: 3,
      units_missing_allocation: 0,
      unresolved_aliases: 0,
      ...over,
    }
  }

  it('tab-row-weekend-family', () => {
    const { container } = render(
      <WeekendStatsBar
        counts={counts()}
        spotsNeeded={223}
        spacesUnmeasured={2}
        attributionChip={<span>Cabin weekend 2</span>}
      />
    )
    expectFixture('tile', 'tab-row-weekend-family', normalisedHtml(container))
  })

  function cabin(code: string, over: Partial<LodgingUnitRow> = {}): LodgingUnitRow {
    return {
      unit_id: code,
      code,
      name: code,
      area_code: 'RG',
      area_name: 'Ridge',
      sleeps: 15,
      bathroom: 'shared',
      bathroom_group: '',
      near_bathhouse: false,
      has_power: false,
      has_ac: false,
      has_fridge: false,
      is_accessible: false,
      is_confirmed: true,
      is_active: true,
      is_container: false,
      inventory_class: 'family_pool',
      shareability: 'shareable',
      family_available_override: null,
      reason: '',
      is_family_available: true,
      map_x: 0.5,
      map_y: 0.5,
      ...over,
    }
  }
  function guest(personCmId: number, unitCode: string): RosterPartyRow {
    return {
      grain: 'person',
      household_cm_id: 0,
      person_cm_id: personCmId,
      display_name: `Guest ${String(personCmId)}`,
      party_size: 1,
      unit_code: unitCode,
      unit_name: unitCode,
      unit_codes: unitCode === '' ? [] : [unitCode],
      is_merged_slot: false,
      arrival_eta: '',
      is_returning: false,
    }
  }

  it('tab-row-weekend-adult', () => {
    const { container } = render(
      <WeekendStatsBar
        counts={counts({
          parties_total: 5,
          parties_assigned: 4,
          parties_unassigned: 1,
          units_family_available: 3,
          spots_family_available: 31,
          units_unconfirmed: 0,
        })}
        spotsNeeded={5}
        spacesUnmeasured={0}
        sessionType="adult"
        attributionChip={<span>Cabin weekend 2</span>}
        parties={[guest(1, 'ridge-d'), guest(2, 'ridge-d'), guest(3, 'pine-1'), guest(4, '')]}
        units={[cabin('ridge-d'), cabin('pine-1', { shareability: 'single_party', sleeps: 2 })]}
      />
    )
    expectFixture('tile', 'tab-row-weekend-adult', normalisedHtml(container))
  })
})

describe('chart-frame capture: ChartCard', () => {
  it('chart-card-axes', () => {
    const { container } = render(
      <ChartCard
        title="Enrolled by week"
        className="h-full"
        yAxis={{ ticks: [0, 50, 100], axisMax: 100, drawingHeight: 200, barsHeight: 220 }}
        xLabels={['Wk 1', 'Wk 2']}
        legend={[
          { label: 'This year', color: 'hsl(200, 70%, 50%)' },
          { label: 'Last year', color: 'hsl(160, 100%, 35%)' },
        ]}
        footer={<p>Weeks run Monday to Sunday.</p>}
        headerRight={<span>Updated today</span>}
      >
        <div />
      </ChartCard>
    )
    expectFixture('chart-frame', 'chart-card-axes', normalisedHtml(container))
  })

  it('chart-card-plain', () => {
    const { container } = render(
      <ChartCard headerRight={<span>Updated today</span>}>
        <div>Body</div>
      </ChartCard>
    )
    expectFixture('chart-frame', 'chart-card-plain', normalisedHtml(container))
  })

  it('chart-card-empty', () => {
    const { container } = render(
      <ChartCard title="Enrolled by week" headerRight={<span>Updated today</span>} isEmpty>
        <div />
      </ChartCard>
    )
    expectFixture('chart-frame', 'chart-card-empty', normalisedHtml(container))
  })
})

describe('chart-frame capture: CSS bar charts', () => {
  const colour = 'hsl(200, 70%, 50%)'
  const segments = [
    { key: 'a', label: 'Before May', color: colour },
    { key: 'b', label: 'After May', color: 'hsl(350, 70%, 50%)' },
  ]

  it('css-vertical-bar-data', () => {
    const { container } = render(
      <VerticalBarChart
        title="Campers by grade"
        className="mt-4"
        data={[
          { name: 'Sixth', value: 70 },
          { name: 'Seventh', value: 100 },
        ]}
      />
    )
    expectFixture('chart-frame', 'css-vertical-bar-data', normalisedHtml(container))
  })

  it('css-vertical-bar-right', () => {
    const { container } = render(
      <VerticalBarChart
        title="Campers by grade"
        headerRight={<span>2026</span>}
        data={[
          { name: 'Sixth', value: 70 },
          { name: 'Seventh', value: 100 },
        ]}
      />
    )
    expectFixture('chart-frame', 'css-vertical-bar-right', normalisedHtml(container))
  })

  it('css-vertical-bar-empty', () => {
    const { container } = render(<VerticalBarChart title="Campers by grade" data={[]} />)
    expectFixture('chart-frame', 'css-vertical-bar-empty', normalisedHtml(container))
  })

  it('css-vertical-stacked-data', () => {
    const { container } = render(
      <VerticalStackedBarChart
        title="Gender by session"
        titleNote={2}
        segments={[
          { key: 'f', label: 'Female', color: 'hsl(330, 70%, 55%)' },
          { key: 'm', label: 'Male', color: 'hsl(210, 70%, 50%)' },
        ]}
        data={[
          { name: 'Session 1', total: 60, f: 30, m: 30 },
          { name: 'Session 2', total: 50, f: 24, m: 26 },
        ]}
      />
    )
    expectFixture('chart-frame', 'css-vertical-stacked-data', normalisedHtml(container))
  })

  it('css-vertical-stacked-empty', () => {
    const { container } = render(
      <VerticalStackedBarChart title="Gender by session" titleNote={2} segments={[]} data={[]} />
    )
    expectFixture('chart-frame', 'css-vertical-stacked-empty', normalisedHtml(container))
  })

  it('css-vertical-grouped-data', () => {
    const { container } = render(
      <VerticalGroupedBarChart
        title="Enrolled by session"
        series={[
          { key: 'a', label: 'Last year', color: colour },
          { key: 'b', label: 'This year', color: 'hsl(160, 100%, 35%)' },
        ]}
        data={[
          { name: 'Session 1', a: 40, b: 55 },
          { name: 'Session 2', a: 60, b: 52 },
        ]}
      />
    )
    expectFixture('chart-frame', 'css-vertical-grouped-data', normalisedHtml(container))
  })

  it('css-vertical-grouped-empty', () => {
    const { container } = render(
      <VerticalGroupedBarChart title="Enrolled by session" series={[]} data={[]} />
    )
    expectFixture('chart-frame', 'css-vertical-grouped-empty', normalisedHtml(container))
  })

  it('css-stacked-horizontal-data', () => {
    const { container } = render(
      <StackedHorizontalBarChart
        title="Cancellations by session"
        segments={segments}
        data={[
          { name: 'Session 1', total: 12, a: 8, b: 4 },
          { name: 'Session 2', total: 9, a: 3, b: 6 },
        ]}
      />
    )
    expectFixture('chart-frame', 'css-stacked-horizontal-data', normalisedHtml(container))
  })

  it('css-stacked-horizontal-empty', () => {
    const { container } = render(
      <StackedHorizontalBarChart title="Cancellations by session" segments={segments} data={[]} />
    )
    expectFixture('chart-frame', 'css-stacked-horizontal-empty', normalisedHtml(container))
  })

  it('css-horizontal-data', () => {
    const { container } = render(
      <HorizontalBarChart
        title="Campers by town"
        footer={<p>Towns with fewer than five campers are hidden.</p>}
        data={[
          { name: 'Riverton', value: 30, percentage: 50 },
          { name: 'Lakeside', value: 20, percentage: 33.3 },
        ]}
      />
    )
    expectFixture('chart-frame', 'css-horizontal-data', normalisedHtml(container))
  })

  it('css-horizontal-empty', () => {
    const { container } = render(
      <HorizontalBarChart
        title="Campers by town"
        footer={<p>Towns with fewer than five campers are hidden.</p>}
        data={[]}
      />
    )
    expectFixture('chart-frame', 'css-horizontal-empty', normalisedHtml(container))
  })
})

describe('chart-frame capture: Sankey and pace card', () => {
  const sankey: SankeyData = {
    nodes: [
      { name: 'Session 1 (from)', cmId: 1000 },
      { name: 'Session 1 (to)', cmId: 1000 },
      { name: 'Did Not Return', cmId: null },
    ],
    links: [
      { source: 0, target: 1, value: 30 },
      { source: 0, target: 2, value: 10 },
    ],
  }

  it('sankey', () => {
    const { container } = render(<SessionFlowSankey data={sankey} title="Session Flow" />)
    expectFixture('chart-frame', 'sankey', normalisedHtml(container))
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
      addedIn: false,
      ...more,
    }
  }

  it('velocity-pace', () => {
    const model: PaceModel = {
      rows: [paceRow('Session 1', 200, 230), paceRow('Session 2', 250, 250)],
      counts: { behind: 1, level: 1, ahead: 0, new: 0 },
      scale: 30,
      notOffered: [{ name: 'Session 5', prior: 40 }],
      addedIn: [],
      length: null,
    }
    const { container } = render(
      <VelocityPaceCard
        model={model}
        year={2026}
        priorYear={2025}
        basis="same_point"
        firstNoteN={2}
        count="applications"
      />
    )
    expectFixture('chart-frame', 'velocity-pace', normalisedHtml(container))
  })
})
