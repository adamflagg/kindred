import type { KitEntry } from './types'
import type { KitFamily } from './families'
import { createRef, type ReactNode } from 'react'
import { CHART_HUE } from '../charts/chartLook'
import {
  ColumnHoverOverlay,
  HorizontalGridlines,
  VerticalTooltipShell,
  VerticalXAxis,
  VerticalYAxis,
} from '../charts/chartUtils'
import { DivergingBar, FillMeter, RatioBar, SpendMeter, TrackBar } from '../charts/Bars'
import { HorizontalBarChart } from '../charts/HorizontalBarChart'
import { LiveDots, LiveLabelText } from '../charts/LiveMark'
import { ChartTooltipCard } from '../charts/ChartTooltipCard'
import { StackedHorizontalBarChart } from '../charts/StackedHorizontalBarChart'
import { VerticalBarChart } from '../charts/VerticalBarChart'
import { VerticalGroupedBarChart } from '../charts/VerticalGroupedBarChart'
import { VerticalStackedBarChart } from '../charts/VerticalStackedBarChart'
import { Lock, Users } from 'lucide-react'
import { LegendGuideButton, LegendGuideEntry } from '../LegendGuide'
import {
  ChartLegend,
  HeroKeyButton,
  HeroKeyRow,
  KeyRow,
  KeySwatch,
  type KeyRowVariant,
  type KeySwatchShape,
} from '../Legend'
import { AVAIL_TONE, HEAT_TONE, HERO_KEY_TONE, KEY_ICON_TONE } from '../charts/chartLook'

const TICKS = [0, 25, 50, 75, 100]
const AREA = { position: 'relative', height: 120, width: 240, border: '1px solid #ccc' } as const
const SESSIONS = ['Session A', 'Session B', 'Session C']
const tooltipRef = createRef<HTMLDivElement>()

const KEY_ROWS: ReadonlyArray<{
  readonly variant: KeyRowVariant
  readonly origin: readonly string[]
  readonly nearest: readonly string[]
  readonly note: string
  readonly specimen: () => ReactNode
}> = [
  {
    variant: 'heat',
    origin: [
      'frontend/src/components/metrics/SessionBunkHeatmap.tsx',
      'frontend/src/pages/metrics/retention/StaffCabinAnalysisPage.tsx',
    ],
    nearest: ['legend.key-row-availability'],
    note: 'three-step heat legend under a grid',
    specimen: () => (
      <KeyRow
        variant="heat"
        items={[
          { key: 'low', swatch: <KeySwatch shape="heat" tone={HEAT_TONE.low} />, label: 'Low' },
          { key: 'high', swatch: <KeySwatch shape="heat" tone={HEAT_TONE.high} />, label: 'High' },
        ]}
      />
    ),
  },
  {
    variant: 'availability',
    origin: ['frontend/src/pages/metrics/registration/SessionAvailability.tsx'],
    nearest: ['legend.key-row-heat'],
    note: 'four availability boxes, wrapping',
    specimen: () => (
      <KeyRow
        variant="availability"
        items={[
          { key: 'open', swatch: <KeySwatch shape="box" tone={AVAIL_TONE.open} />, label: 'Open' },
          { key: 'full', swatch: <KeySwatch shape="box" tone={AVAIL_TONE.full} />, label: 'Full' },
        ]}
      />
    ),
  },
  {
    variant: 'phase',
    origin: [
      'frontend/src/pages/metrics/trends/VelocityPage.tsx',
      'frontend/src/pages/metrics/trends/CancellationVelocityPage.tsx',
    ],
    nearest: ['legend.chart'],
    note: 'phase bands and lines, muted labels',
    specimen: () => (
      <KeyRow
        variant="phase"
        items={[
          {
            key: 'band',
            swatch: <KeySwatch shape="band" color={CHART_HUE.blue} />,
            label: 'Early',
          },
          {
            key: 'line',
            swatch: <KeySwatch shape="line" color={CHART_HUE.rose} />,
            label: 'Deadline',
          },
        ]}
      />
    ),
  },
  {
    variant: 'icons',
    origin: ['frontend/src/components/SessionList.tsx'],
    nearest: [],
    note: 'centred icon key, smaller on narrow screens',
    specimen: () => (
      <KeyRow
        variant="icons"
        items={[
          {
            key: 'lock',
            swatch: <KeySwatch shape="icon" icon={Lock} tone={KEY_ICON_TONE.forest} />,
            label: 'Locked',
          },
        ]}
      />
    ),
  },
  {
    variant: 'pace',
    origin: ['frontend/src/pages/metrics/today/PaceCard.tsx'],
    nearest: ['legend.hero-keys'],
    note: 'pace lines, no-wrap items',
    specimen: () => (
      <KeyRow
        variant="pace"
        lead="Pace:"
        items={[
          { key: 'a', swatch: <KeySwatch shape="dash" tone="bg-forest-500" />, label: 'On track' },
        ]}
      />
    ),
  },
  {
    variant: 'freshness',
    origin: ['frontend/src/components/admin/users/UsersTable.tsx'],
    nearest: ['legend.key-row-heat'],
    note: 'inline span key pushed right, one space before the label',
    specimen: () => (
      <KeyRow
        variant="freshness"
        items={[
          { key: 'a', swatch: <KeySwatch shape="pip" tone="bg-emerald-500" />, label: 'this week' },
        ]}
      />
    ),
  },
]

const KEY_SWATCHES: ReadonlyArray<{
  readonly shape: KeySwatchShape
  readonly tone?: string
  readonly color?: string
}> = [
  { shape: 'heat', tone: HEAT_TONE.mid },
  { shape: 'box', tone: AVAIL_TONE.limited },
  { shape: 'band', color: CHART_HUE.blue },
  { shape: 'line', color: CHART_HUE.rose },
  { shape: 'dot', tone: 'bg-emerald-500' },
  { shape: 'pip', tone: 'bg-emerald-500' },
  { shape: 'key', tone: HERO_KEY_TONE.done },
  { shape: 'dash', tone: 'bg-forest-500' },
  { shape: 'icon', tone: KEY_ICON_TONE.amber },
]

const SWATCH_ORIGIN: Record<KeySwatchShape, string[]> = {
  heat: [
    'frontend/src/components/metrics/SessionBunkHeatmap.tsx',
    'frontend/src/pages/metrics/retention/StaffCabinAnalysisPage.tsx',
  ],
  box: ['frontend/src/pages/metrics/registration/SessionAvailability.tsx'],
  band: [
    'frontend/src/pages/metrics/trends/VelocityPage.tsx',
    'frontend/src/pages/metrics/trends/CancellationVelocityPage.tsx',
  ],
  line: ['frontend/src/pages/metrics/trends/VelocityPage.tsx'],
  dot: ['frontend/src/components/PostValidationResultsModal.tsx'],
  pip: ['frontend/src/components/admin/users/UsersTable.tsx'],
  key: ['frontend/src/pages/metrics/today/TodayPage.tsx'],
  dash: ['frontend/src/pages/metrics/today/PaceCard.tsx'],
  icon: ['frontend/src/components/SessionList.tsx'],
}

const SWATCH_NEAREST: Record<KeySwatchShape, string[]> = {
  heat: ['legend.swatch-box'],
  box: ['legend.swatch-heat'],
  band: ['legend.chart'],
  line: [],
  dot: ['legend.swatch-pip'],
  pip: ['legend.swatch-dot'],
  key: ['legend.hero-keys'],
  dash: [],
  icon: [],
}

const keyEntries: KitEntry[] = [
  ...KEY_ROWS.map((r): KitEntry => ({
    id: `legend.key-row-${r.variant}`,
    family: 'legend',
    export: 'KeyRow',
    variant: r.variant,
    status: 'provisional',
    origin: [...r.origin],
    nearest: [...r.nearest],
    note: r.note,
    specimen: r.specimen,
  })),
  ...KEY_SWATCHES.map((w): KitEntry => ({
    id: `legend.swatch-${w.shape}`,
    family: 'legend',
    export: 'KeySwatch',
    variant: w.shape,
    status: 'provisional',
    origin: SWATCH_ORIGIN[w.shape],
    nearest: SWATCH_NEAREST[w.shape],
    note: `${w.shape} key swatch`,
    specimen: () => (
      <KeySwatch
        shape={w.shape}
        {...(w.tone !== undefined ? { tone: w.tone } : {})}
        {...(w.color !== undefined ? { color: w.color } : {})}
        icon={Lock}
      />
    ),
  })),
  {
    id: 'legend.hero-key-row',
    family: 'legend',
    export: 'HeroKeyRow',
    status: 'provisional',
    origin: ['frontend/src/pages/metrics/today/TodayPage.tsx'],
    nearest: ['legend.hero-keys'],
    note: 'container for a hero bar key row',
    specimen: () => (
      <HeroKeyRow>
        <HeroKeyButton tone="done" label="Done" figure="12" onClick={() => undefined} />
      </HeroKeyRow>
    ),
  },
  {
    id: 'legend.hero-key-button',
    family: 'legend',
    export: 'HeroKeyButton',
    status: 'provisional',
    origin: ['frontend/src/pages/metrics/today/TodayPage.tsx'],
    nearest: ['legend.hero-keys'],
    note: 'clickable hero key: swatch, label, bold figure',
    specimen: () => (
      <HeroKeyButton tone="progress" label="In progress" figure="7" onClick={() => undefined} />
    ),
  },
  {
    id: 'legend.guide',
    family: 'legend',
    export: 'LegendGuideButton',
    status: 'provisional',
    origin: ['frontend/src/components/BunkingLegend.tsx'],
    nearest: [],
    note: 'help button + Visual Guide modal',
    specimen: () => (
      <LegendGuideButton
        sections={[
          {
            icon: <Users />,
            title: 'Indicators',
            content: (
              <LegendGuideEntry icon={<Lock />} title="Locked">
                <p>Cannot be moved.</p>
              </LegendGuideEntry>
            ),
          },
        ]}
      />
    ),
  },
  {
    id: 'legend.guide-entry',
    family: 'legend',
    export: 'LegendGuideEntry',
    status: 'provisional',
    origin: ['frontend/src/components/BunkingLegend.tsx'],
    nearest: ['legend.guide'],
    note: '12-wide icon column + title',
    specimen: () => (
      <LegendGuideEntry icon={<Lock />} title="Locked">
        <p>Cannot be moved.</p>
      </LegendGuideEntry>
    ),
  },
]

export const entries: KitEntry[] = [
  {
    id: 'chart.track-bar-utilization',
    family: 'chart',
    export: 'TrackBar',
    variant: 'utilization',
    status: 'provisional',
    origin: ['frontend/src/components/BunkUtilizationBar.tsx'],
    nearest: ['chart.track-bar-capacity'],
    note: 'bunk utilisation track, h-2 full width',
    specimen: () => <TrackBar variant="utilization" pct={62} tone="green" />,
  },
  {
    id: 'chart.track-bar-capacity',
    family: 'chart',
    export: 'TrackBar',
    variant: 'capacity',
    status: 'provisional',
    origin: ['frontend/src/components/PostValidationResultsModal.tsx'],
    nearest: ['chart.track-bar-utilization'],
    note: 'stone track, h-2 flex-1',
    specimen: () => <TrackBar variant="capacity" pct={48} tone="amber" />,
  },
  {
    id: 'chart.track-bar-share',
    family: 'chart',
    export: 'TrackBar',
    variant: 'share',
    status: 'provisional',
    origin: ['frontend/src/pages/metrics/registration/CancellationAnalysis.tsx'],
    nearest: ['chart.track-bar-capacity'],
    note: 'tall share track, h-5',
    specimen: () => <TrackBar variant="share" pct={35} tone="primary" />,
  },
  {
    id: 'chart.track-bar-progress',
    family: 'chart',
    export: 'TrackBar',
    variant: 'progress',
    status: 'provisional',
    origin: ['frontend/src/components/weekend/RefreshHousingButton.tsx'],
    nearest: ['chart.track-bar-utilization'],
    note: 'progressbar track, w-40',
    specimen: () => (
      <TrackBar variant="progress" pct={42} tone="emerald" label="Housing progress" />
    ),
  },
  {
    id: 'chart.ratio-bar',
    family: 'chart',
    export: 'RatioBar',
    status: 'provisional',
    origin: ['frontend/src/pages/metrics/today/TodayPage.tsx'],
    nearest: ['chart.fill-meter'],
    note: 'two-part flex ratio',
    specimen: () => <RatioBar pct={30} />,
  },
  {
    id: 'chart.fill-meter',
    family: 'chart',
    export: 'FillMeter',
    status: 'provisional',
    origin: ['frontend/src/pages/metrics/today/SessionFillCard.tsx'],
    nearest: ['chart.ratio-bar', 'chart.meter'],
    note: 'forest fill with striped overage',
    specimen: () => <FillMeter pct={110} over={10} />,
  },
  {
    id: 'chart.diverging-bar',
    family: 'chart',
    export: 'DivergingBar',
    status: 'provisional',
    origin: ['frontend/src/components/velocity/VelocityPaceCard.tsx'],
    nearest: [],
    note: 'centre-zero pace bar',
    specimen: () => <DivergingBar value={8} scale={20} show />,
  },
  {
    id: 'chart.spend-meter',
    family: 'chart',
    export: 'SpendMeter',
    status: 'provisional',
    origin: ['frontend/src/components/camperships/season/scenarios/SpendTable.tsx'],
    nearest: ['chart.fill-meter', 'chart.meter'],
    note: 'round fills, over stripe, ghost tick',
    specimen: () => (
      <SpendMeter
        title="Spent so far"
        fills={[
          { round: 1, leftPct: 0, widthPct: 40 },
          { round: 2, leftPct: 40, widthPct: 20 },
        ]}
        over={null}
        ghostPct={55}
      />
    ),
  },
  {
    id: 'chart.vertical-bar',
    family: 'chart',
    export: 'VerticalBarChart',
    status: 'provisional',
    origin: ['frontend/src/components/metrics/CssVerticalBarChart.tsx'],
    nearest: [],
    note: 'single-series columns, rotated labels past N',
    specimen: () => (
      <VerticalBarChart
        title="Campers by grade"
        data={[
          { name: 'Third', value: 40 },
          { name: 'Fourth', value: 70 },
          { name: 'Fifth', value: 55 },
        ]}
      />
    ),
  },
  {
    id: 'chart.vertical-grouped',
    family: 'chart',
    export: 'VerticalGroupedBarChart',
    status: 'provisional',
    origin: ['frontend/src/components/metrics/CssVerticalGroupedBarChart.tsx'],
    nearest: ['chart.vertical-bar'],
    note: 'side-by-side series + ChartLegend',
    specimen: () => (
      <VerticalGroupedBarChart
        title="Enrolled by session"
        series={[
          { key: 'a', label: '2025', color: CHART_HUE.blue },
          { key: 'b', label: '2026', color: CHART_HUE.green },
        ]}
        data={SESSIONS.map((name, i) => ({ name, a: 40 + i * 5, b: 55 - i * 4 }))}
      />
    ),
  },
  {
    id: 'chart.vertical-stacked',
    family: 'chart',
    export: 'VerticalStackedBarChart',
    status: 'provisional',
    origin: ['frontend/src/components/metrics/CssVerticalStackedBarChart.tsx'],
    nearest: ['chart.vertical-bar'],
    note: 'stacked, Another-identity hatch',
    specimen: () => (
      <VerticalStackedBarChart
        title="Gender by session"
        segments={[
          { key: 'f', label: 'Female', color: CHART_HUE.rose },
          { key: 'm', label: 'Male', color: CHART_HUE.blue },
          { key: 'o', label: 'Another identity', color: CHART_HUE.purple, hatch: true },
        ]}
        data={[
          { name: 'Session A', total: 60, f: 28, m: 29, o: 3 },
          { name: 'Session B', total: 50, f: 24, m: 24, o: 2 },
        ]}
      />
    ),
  },
  {
    id: 'chart.horizontal-bar',
    family: 'chart',
    export: 'HorizontalBarChart',
    status: 'provisional',
    origin: ['frontend/src/components/metrics/CssHorizontalBarChart.tsx'],
    nearest: ['chart.vertical-bar'],
    note: 'click-to-drill rows',
    specimen: () => (
      <HorizontalBarChart
        title="Campers by town"
        breakdownType="city"
        onBarClick={() => undefined}
        data={[
          { name: 'Riverton', value: 30, percentage: 50, id: 'riverton' },
          { name: 'Lakeside', value: 20, percentage: 33.3, id: 'lakeside' },
        ]}
      />
    ),
  },
  {
    id: 'chart.stacked-horizontal',
    family: 'chart',
    export: 'StackedHorizontalBarChart',
    status: 'provisional',
    origin: ['frontend/src/components/metrics/CssStackedHorizontalBarChart.tsx'],
    nearest: ['chart.horizontal-bar'],
    note: 'session rows, SESSION_LABEL_WIDTH label column',
    specimen: () => (
      <StackedHorizontalBarChart
        title="Cancellations by session"
        labelWidth={176}
        onBarClick={() => undefined}
        segments={[
          { key: 'a', label: 'Before May', color: CHART_HUE.blue },
          { key: 'b', label: 'After May', color: CHART_HUE.rose },
        ]}
        data={[
          { name: 'Session A', total: 12, a: 8, b: 4 },
          { name: 'Session B', total: 9, a: 3, b: 6 },
        ]}
      />
    ),
  },
  {
    id: 'chart.y-axis',
    family: 'chart',
    export: 'VerticalYAxis',
    status: 'provisional',
    origin: ['frontend/src/components/metrics/cssChartUtils.ts'],
    nearest: [],
    note: 'nice ticks, w-8/w-10',
    specimen: () => (
      <div style={AREA}>
        <VerticalYAxis ticks={TICKS} axisMax={100} drawingHeight={100} barsHeight={120} />
      </div>
    ),
  },
  {
    id: 'chart.x-axis',
    family: 'chart',
    export: 'VerticalXAxis',
    status: 'provisional',
    origin: ['frontend/src/components/metrics/cssChartUtils.ts'],
    nearest: ['chart.y-axis'],
    note: 'straight / rotated, 80px cap',
    specimen: () => <VerticalXAxis labels={SESSIONS} />,
  },
  {
    id: 'chart.gridlines',
    family: 'chart',
    export: 'HorizontalGridlines',
    status: 'provisional',
    origin: ['frontend/src/components/metrics/cssChartUtils.ts'],
    nearest: [],
    note: 'dashed rules at ticks',
    specimen: () => (
      <div style={AREA}>
        <HorizontalGridlines ticks={TICKS} axisMax={100} drawingHeight={100} />
      </div>
    ),
  },
  {
    id: 'chart.column-hover',
    family: 'chart',
    export: 'ColumnHoverOverlay',
    status: 'provisional',
    origin: ['frontend/src/components/metrics/cssChartUtils.ts'],
    nearest: [],
    note: 'hovered column wash',
    specimen: () => (
      <div style={AREA}>
        <ColumnHoverOverlay itemCount={3} hoveredIndex={1} lastIndex={2} height={100} />
      </div>
    ),
  },
  {
    id: 'chart.tooltip-shell',
    family: 'chart',
    export: 'VerticalTooltipShell',
    status: 'provisional',
    origin: ['frontend/src/components/metrics/cssChartUtils.ts'],
    nearest: [],
    note: 'column tooltip card',
    specimen: () => (
      <VerticalTooltipShell visible x={16} y={16} tooltipRef={tooltipRef}>
        <span>Session A: 40</span>
      </VerticalTooltipShell>
    ),
  },
  {
    id: 'chart.tooltip-card-card',
    family: 'chart',
    export: 'ChartTooltipCard',
    variant: 'card',
    status: 'provisional',
    origin: [
      'frontend/src/components/metrics/SliceTooltip.tsx',
      'frontend/src/components/metrics/TrendLineChart.tsx',
      'frontend/src/components/metrics/BreakdownChart.tsx',
      'frontend/src/components/metrics/RetentionRateLine.tsx',
      'frontend/src/components/metrics/RetentionRateLineChart.tsx',
      'frontend/src/pages/metrics/trends/VelocityPage.tsx',
      'frontend/src/pages/metrics/trends/CancellationVelocityPage.tsx',
    ],
    nearest: ['chart.tooltip-shell', 'chart.tooltip-card-popover'],
    note: 'Recharts hover card; words stay module code',
    specimen: () => (
      <ChartTooltipCard>
        <p>Session A</p>
        <p>Count: 40</p>
      </ChartTooltipCard>
    ),
  },
  {
    id: 'chart.tooltip-card-popover',
    family: 'chart',
    export: 'ChartTooltipCard',
    variant: 'popover',
    status: 'provisional',
    origin: ['frontend/src/components/metrics/SessionFlowSankey.tsx'],
    nearest: ['chart.tooltip-card-card'],
    note: 'session-flow link card: popover ink, smaller radius and shadow',
    specimen: () => (
      <ChartTooltipCard variant="popover">
        <span>Session A</span> → <span>Session B</span> 30 campers
      </ChartTooltipCard>
    ),
  },
  {
    id: 'chart.tooltip-card-cursor',
    family: 'chart',
    export: 'ChartTooltipCard',
    variant: 'cursor',
    status: 'provisional',
    origin: ['frontend/src/components/metrics/BunkStaffTooltip.tsx'],
    nearest: ['chart.tooltip-card-card'],
    note: 'heatmap cell card that follows the cursor (fixed, portalled by the module)',
    specimen: () => (
      <ChartTooltipCard variant="cursor" tooltip="bunk-cell" style={{ position: 'relative' }}>
        <h4>B-1</h4>
        <p>8 of 10 returned (80.0%)</p>
      </ChartTooltipCard>
    ),
  },
  {
    id: 'chart.live-dots',
    family: 'chart',
    export: 'LiveDots',
    status: 'provisional',
    origin: ['frontend/src/components/velocity/LiveMark.tsx'],
    nearest: [],
    note: 'solid stored + hollow live point',
    specimen: () => (
      <svg width={120} height={40}>
        <LiveDots
          stored={{ x: 20, y: 20 }}
          live={{ x: 80, y: 12 }}
          r={4}
          fillClass="fill-primary"
          strokeClass="stroke-primary"
        />
      </svg>
    ),
  },
  {
    id: 'chart.live-label',
    family: 'chart',
    export: 'LiveLabelText',
    status: 'provisional',
    origin: ['frontend/src/components/velocity/LiveMark.tsx'],
    nearest: ['chart.live-dots'],
    note: 'SVG label lines in delta inks',
    specimen: () => (
      <svg width={200} height={50}>
        <LiveLabelText
          x={4}
          y={14}
          anchor="start"
          fontSize={11}
          lines={[
            { text: 'as of 2:05 pm sync · 90', tone: 'strong', weight: 700 },
            { text: '+6 since 3 a.m.', tone: 'good', weight: 600 },
          ]}
        />
      </svg>
    ),
  },
  {
    id: 'legend.chart',
    family: 'legend',
    export: 'ChartLegend',
    status: 'provisional',
    origin: ['frontend/src/components/metrics/ChartLegend.tsx'],
    nearest: [],
    note: 'inline colour swatch, hatch, compact >6',
    specimen: () => (
      <ChartLegend
        items={[
          { label: 'Female', color: CHART_HUE.rose },
          { label: 'Male', color: CHART_HUE.blue },
          { label: 'Another identity', color: CHART_HUE.purple, hatch: true },
        ]}
      />
    ),
  },
  {
    id: 'chart.palette',
    family: 'chart',
    export: 'CHART_HUE',
    status: 'provisional',
    origin: [
      'frontend/src/components/metrics/BreakdownChart.tsx',
      'frontend/src/components/metrics/TrendLineChart.tsx',
      'frontend/src/components/metrics/sankeyColors.ts',
      'frontend/src/utils/yearColors.ts',
      'frontend/src/utils/chartFormatters.ts',
      'frontend/src/pages/metrics/trends/phaseColors.ts',
      'frontend/src/pages/metrics/trends/VelocityPage.tsx',
    ],
    nearest: [],
    note: 'every series hue and palette the charts draw with, named by hue',
    specimen: () => (
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {Object.entries(CHART_HUE).map(([name, colour]) => (
          <span key={name} style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <span style={{ display: 'inline-block', width: 12, height: 12, background: colour }} />
            <code>{name}</code>
          </span>
        ))}
      </div>
    ),
  },
]
entries.push(...keyEntries)
export const captured: readonly KitFamily[] = ['chart', 'legend']
