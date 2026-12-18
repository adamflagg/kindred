import type { KitEntry } from './types'
import type { KitFamily } from './families'
import { createRef } from 'react'
import { CHART_HUE } from '../charts/chartLook'
import {
  ColumnHoverOverlay,
  HorizontalGridlines,
  VerticalTooltipShell,
  VerticalXAxis,
  VerticalYAxis,
} from '../charts/chartUtils'
import { HorizontalBarChart } from '../charts/HorizontalBarChart'
import { LiveDots, LiveLabelText } from '../charts/LiveMark'
import { StackedHorizontalBarChart } from '../charts/StackedHorizontalBarChart'
import { VerticalBarChart } from '../charts/VerticalBarChart'
import { VerticalGroupedBarChart } from '../charts/VerticalGroupedBarChart'
import { VerticalStackedBarChart } from '../charts/VerticalStackedBarChart'
import { ChartLegend } from '../Legend'

const TICKS = [0, 25, 50, 75, 100]
const AREA = { position: 'relative', height: 120, width: 240, border: '1px solid #ccc' } as const
const SESSIONS = ['Session A', 'Session B', 'Session C']
const tooltipRef = createRef<HTMLDivElement>()

export const entries: KitEntry[] = [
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
export const captured: readonly KitFamily[] = []
