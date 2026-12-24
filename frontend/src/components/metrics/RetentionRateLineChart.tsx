/**
 * RetentionRateLineChart - Line/dot chart for retention rates across numeric categories.
 *
 * Best for ordered numeric categories (grade, summers at camp, first summer year)
 * where the x-axis progression matters. Data is always sorted by name (natural order).
 * Uses ChartCard for standardized HTML-rendered axes with Recharts SVG content.
 */

import { useMemo } from 'react'
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  ReferenceLine,
  LabelList,
  type ActiveDotProps,
} from 'recharts'
import { sortRetentionBarData } from '../../utils/retentionTransforms'
import type { RetentionRateBarItem } from '../../types/metrics'
import { ChartCard } from './ChartCard'
import { formatCount, formatPercent } from '../../utils/numberFormat'
import { calculateVerticalLayout } from '../../kit/charts/chartUtils'
import {
  changeArrow,
  changeInk,
  formatSignedPointsBare,
  isSmallBase,
  pointsBetween,
  type RetentionCompareView,
} from '../../utils/retentionCompare'
import { DELTA_INK } from '../../utils/deltaTokens'
import { RetentionCompareHeader } from './RetentionChange'
import { FIFTY_PERCENT_LINE, GRID_TICKS, GUTTER_TICKS } from './retentionLineData'
import { describeRowChange } from '../../utils/retentionCompare'
import { CHART_GRID, CHART_HUE, CHART_INK } from '../../kit/charts/chartLook'
import { ChartTooltipCard } from '../../kit/charts/ChartTooltipCard'

interface RetentionRateLineChartProps {
  data: RetentionRateBarItem[]
  title: string
  height?: number
  tooltipLabelPrefix?: string
  onDotClick?: (item: RetentionRateBarItem) => void
  /**
   * Compare with last year (#3207 PR 11): each item carries `priorRate`, and each point's change sits
   * under its rate. PM-9 = A (owner, 2026-12-08): numbers only, so last year is not drawn as a line.
   */
  compare?: RetentionCompareView | undefined
}

interface ChartItem {
  name: string
  rate: number
  baseCount: number
  returnedCount: number
  id?: string | number | undefined
  /** Last year's rate, in percent; null where last year had no such row. */
  prior: number | null
}

/** The change under a point's rate, as on the bar charts' faces: "▲ +2.2", a small row muted "+6.1 · 18". */
function changeLabel(item: ChartItem): { text: string; ink: string } | null {
  const points = pointsBetween(item.rate / 100, item.prior === null ? null : item.prior / 100)
  if (points === null) return null
  if (isSmallBase(item.baseCount)) {
    return {
      text: `${formatSignedPointsBare(points)} · ${formatCount(item.baseCount)}`,
      ink: DELTA_INK.neutral,
    }
  }
  return {
    text: `${changeArrow(points)}${formatSignedPointsBare(points)}`,
    ink: changeInk(points),
  }
}

export function RetentionRateLineChart({
  data,
  title,
  height = 250,
  tooltipLabelPrefix,
  onDotClick,
  compare,
}: RetentionRateLineChartProps) {
  // Always sort by name for line charts (x-axis must be ordered)
  const sorted = sortRetentionBarData(data, 'name')

  // The same rows stay the same array when the page draws again (it does when a list opens or closes): Recharts
  // redraws the line from nothing, with no rates on it until it is done, for an array it has not seen.
  const rowsKey = JSON.stringify(
    sorted.map((d): ChartItem => ({
      name: d.name,
      rate: d.retentionRate * 100,
      baseCount: d.baseCount,
      returnedCount: d.returnedCount,
      id: d.id,
      prior: d.priorRate == null ? null : d.priorRate * 100,
    }))
  )
  const chartData = useMemo(() => JSON.parse(rowsKey) as ChartItem[], [rowsKey])

  // Compute layout for ChartCard
  const { barsHeight, drawingHeight } = calculateVerticalLayout(height)
  const axisMax = 100

  // The dot under the mouse, drawn here because it has to know its own point: Recharts hands the click handler of
  // an `activeDot` object that object, never the point.
  const clickableDot = onDotClick
    ? (dot: ActiveDotProps) => {
        const original = sorted.find((d) => d.name === (dot.payload as ChartItem).name)
        return (
          <circle
            className="recharts-dot"
            cx={dot.cx}
            cy={dot.cy}
            r={7}
            fill={dot.fill}
            stroke={dot.stroke}
            strokeWidth={dot.strokeWidth}
            style={{ cursor: 'pointer' }}
            onClick={() => original && onDotClick(original)}
          />
        )
      }
    : undefined

  const CustomTooltip = ({
    active,
    payload,
  }: {
    active?: boolean
    payload?: Array<{ payload: ChartItem }>
  }) => {
    if (active && payload?.length && payload[0]) {
      const item = payload[0].payload
      return (
        <ChartTooltipCard>
          <p className="text-foreground font-medium">
            {tooltipLabelPrefix ? `${tooltipLabelPrefix}${item.name}` : item.name}
          </p>
          <p className="text-muted-foreground text-sm">
            Retention:{' '}
            <span className="text-primary font-semibold">{formatPercent(item.rate)}</span>
          </p>
          <p className="text-muted-foreground text-sm">
            {formatCount(item.returnedCount)} of {formatCount(item.baseCount)} returned
          </p>
          {compare && (
            <p className="text-muted-foreground text-sm">
              {describeRowChange(
                item.rate / 100,
                item.prior === null ? null : item.prior / 100,
                compare
              )}
            </p>
          )}
        </ChartTooltipCard>
      )
    }
    return null
  }

  return (
    <ChartCard
      title={title}
      isEmpty={data.length === 0}
      yAxis={{
        ticks: GUTTER_TICKS,
        axisMax,
        drawingHeight,
        barsHeight,
        formatTick: (v: number) => `${v}%`,
      }}
      xLabels={chartData.map((d) => d.name)}
      xAxisEdgeAligned
      xAxisRightPadding={20}
      {...(compare
        ? {
            headerRight: (
              <span className="ml-auto">
                <RetentionCompareHeader compare={compare} />
              </span>
            ),
          }
        : {})}
    >
      <ResponsiveContainer width="100%" height={barsHeight}>
        <LineChart<ChartItem>
          data={chartData}
          margin={{ top: compare ? 30 : 16, right: 20, left: 0, bottom: 0 }}
          style={{ overflow: 'visible' }}
        >
          <CartesianGrid {...CHART_GRID} />
          <XAxis hide height={0} dataKey="name" />
          <YAxis hide width={0} domain={[0, 100]} ticks={GRID_TICKS} />
          <Tooltip content={<CustomTooltip />} />
          <ReferenceLine y={50} {...FIFTY_PERCENT_LINE} />
          <Line<ChartItem>
            type="monotone"
            dataKey="rate"
            stroke={CHART_HUE.green}
            strokeWidth={2.5}
            strokeLinecap="round"
            dot={{ fill: CHART_HUE.green, r: 5 }}
            activeDot={clickableDot ?? { r: 7 }}
          >
            <LabelList
              dataKey="rate"
              position="top"
              className="text-xs"
              fill={CHART_INK}
              formatter={(value) => formatPercent(Number(value))}
              {...(compare ? { offset: 18 } : {})}
            />
            {compare && (
              <LabelList
                dataKey="rate"
                content={(props) => {
                  const { x, y, index } = props as { x?: number; y?: number; index?: number }
                  const item = index === undefined ? undefined : chartData[index]
                  const label = item ? changeLabel(item) : null
                  if (!label || x === undefined || y === undefined) return null
                  return (
                    <text
                      x={x}
                      y={y - 8}
                      textAnchor="middle"
                      fontSize={10.5}
                      className={label.ink}
                      fill="currentColor"
                    >
                      {label.text}
                    </text>
                  )
                }}
              />
            )}
          </Line>
        </LineChart>
      </ResponsiveContainer>
    </ChartCard>
  )
}
