/**
 * RetentionRateLine - Line chart showing retention rate trend over multiple years.
 *
 * Displays overall retention rate trajectory across year transitions.
 * Uses ChartCard for standardized HTML-rendered axes with Recharts SVG content.
 */

import type { ReactNode } from 'react'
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
} from 'recharts'
import type { RetentionTrendYear } from '../../types/metrics'
import { ChartCard } from './ChartCard'
import { formatCount, formatPercent } from '../../utils/numberFormat'
import { calculateVerticalLayout } from '../../kit/charts/chartUtils'
import {
  FIFTY_PERCENT_LINE,
  GRID_TICKS,
  GUTTER_TICKS,
  retentionLineData,
  type ChartDataItem,
} from './retentionLineData'
import { DefinitionNotes, DefRef } from '../../kit/DefinitionNotes'
import { PRIORITY_DAY_NOTE, PRIORITY_DAY_PENDING } from '../../utils/priorityDay'
import { DELTA_INK } from '../../utils/deltaTokens'
import {
  changeArrow,
  changeInk,
  formatSignedPointsBare,
  isSmallBase,
} from '../../utils/retentionCompare'
import {
  CHART_CARD,
  CHART_FOREGROUND,
  CHART_GRID,
  CHART_HUE,
  CHART_INK,
} from '../../kit/charts/chartLook'
import { ChartTooltipCard } from '../../kit/charts/ChartTooltipCard'

interface RetentionRateLineProps {
  data: RetentionTrendYear[]
  title?: string
  headerRight?: ReactNode
  height?: number
  className?: string
  /**
   * While the newest season is live (#3207 PR 11): the live year is one hollow point with its rate and
   * its change against last year at the same registration day, with its numbered note. PM-9 = A (owner,
   * 2026-12-08) replaced ruling #89's dashed same-day line with that one point. Absent once registration
   * is over. `pending` on the priority day: the change reads "updates tomorrow", as the Year-by-Year
   * table's does.
   */
  samePoint?: { asOf: string; noteN: number; throughNextDay: boolean; pending: boolean } | undefined
}

const MONTH_DAY = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
})
const FINAL_STROKE = CHART_HUE.green

/**
 * The live point's change against the year before it at the same registration day: "▲ +2.8", a small row
 * muted "+2.8 · 18" (#91), "updates tomorrow" on the priority day. `year` is the row it compared with.
 */
function liveChange(
  rows: ChartDataItem[],
  pending: boolean
): { text: string; ink: string; year: string } | null {
  const liveRow = rows.at(-1)
  const before = rows.at(-2)
  if (liveRow?.live == null || before?.samePoint == null) return null
  const year = before.name
  if (pending) return { text: PRIORITY_DAY_PENDING, ink: DELTA_INK.neutral, year }
  const points = liveRow.live - before.samePoint
  const value = formatSignedPointsBare(points)
  if (isSmallBase(liveRow.baseCount)) {
    return { text: `${value} · ${formatCount(liveRow.baseCount)}`, ink: DELTA_INK.neutral, year }
  }
  return { text: `${changeArrow(points)}${value}`, ink: changeInk(points), year }
}

/** The live point's rate, and its change under it. */
function LiveLabel(props: {
  x?: number | string | undefined
  y?: number | string | undefined
  value?: unknown
  change: { text: string; ink: string } | null
}) {
  const x = Number(props.x)
  const y = Number(props.y)
  if (props.value == null || Number.isNaN(x) || Number.isNaN(y)) return null
  return (
    <>
      <text
        x={x}
        y={y - (props.change ? 24 : 12)}
        textAnchor="middle"
        fontSize={12}
        fontWeight={600}
        fill={CHART_FOREGROUND}
      >
        {formatPercent(Number(props.value))}
      </text>
      {props.change && (
        <text
          x={x}
          y={y - 11}
          textAnchor="middle"
          fontSize={10.5}
          fontWeight={500}
          className={props.change.ink}
          fill="currentColor"
        >
          {props.change.text}
        </text>
      )}
    </>
  )
}

export function RetentionRateLine({
  data,
  title = 'Retention Rate Trend',
  headerRight,
  height = 250,
  className = '',
  samePoint,
}: RetentionRateLineProps) {
  const chartData = retentionLineData(data, samePoint !== undefined)
  const day = samePoint ? MONTH_DAY.format(new Date(`${samePoint.asOf}T00:00:00Z`)) : ''
  const liveYear = Math.max(0, ...data.map((y) => y.to_year))
  const change = samePoint ? liveChange(chartData, samePoint.pending) : null
  // no live point to draw (no same-day rate yet): no legend entry or note for it
  const hasLive = chartData.at(-1)?.live != null

  const { barsHeight, drawingHeight } = calculateVerticalLayout(height)
  const axisMax = 100

  const CustomTooltip = ({
    active,
    payload,
  }: {
    active?: boolean
    payload?: Array<{ payload: ChartDataItem }>
  }) => {
    if (active && payload?.length && payload[0]) {
      const item = payload[0].payload
      return (
        <ChartTooltipCard>
          <p className="text-foreground mb-1 font-medium">{item.transition}</p>
          {item.retentionRate !== null && (
            <p className="text-muted-foreground text-sm">
              {samePoint ? 'Final: ' : 'Retention Rate: '}
              <span className="text-primary font-semibold">
                {formatPercent(item.retentionRate)}
              </span>
            </p>
          )}
          {item.samePoint !== null && (
            <p className="text-muted-foreground text-sm">
              At {day} of its registration:{' '}
              <span className="text-foreground font-semibold">{formatPercent(item.samePoint)}</span>
            </p>
          )}
          <p className="text-muted-foreground text-sm">
            Returned: {formatCount(item.returnedCount)} of {formatCount(item.baseCount)}
          </p>
        </ChartTooltipCard>
      )
    }
    return null
  }

  return (
    <ChartCard
      isEmpty={data.length === 0}
      title={title}
      headerRight={headerRight}
      className={className}
      yAxis={{
        ticks: GUTTER_TICKS,
        axisMax,
        drawingHeight,
        barsHeight,
        formatTick: (v) => `${v}%`,
      }}
      xLabels={chartData.map((d) => d.name)}
      xAxisEdgeAligned
      xAxisRightPadding={20}
      footer={
        samePoint && hasLive ? (
          <>
            <div className="text-muted-foreground mt-2 flex flex-wrap justify-center gap-4 text-xs">
              <span className="flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-4" style={{ background: FINAL_STROKE }} />
                <span>Final, end of each season</span>
              </span>
              <span className="flex items-center gap-1.5">
                <span
                  className="bg-card inline-block size-2.5 rounded-full border-2"
                  style={{ borderColor: FINAL_STROKE }}
                />
                <span>
                  {String(liveYear)} so far
                  {change && (
                    <>
                      : <span className={`font-medium ${change.ink}`}>{change.text}</span> vs{' '}
                      {change.year} at {day} of its registration
                    </>
                  )}
                  <DefRef n={samePoint.noteN} />
                </span>
              </span>
            </div>
            <DefinitionNotes
              notes={[
                {
                  n: samePoint.noteN,
                  text: `${String(liveYear)} so far is today's count, and registration is open, so it is still rising. Its change compares with ${change?.year ?? String(liveYear - 1)} as it stood at ${day} of its own registration: registered by then and not cancelled by then. Hover any year to see it as it stood at ${day} of its own registration.${samePoint.throughNextDay ? ` ${PRIORITY_DAY_NOTE}` : ''}`,
                },
              ]}
            />
          </>
        ) : undefined
      }
    >
      <ResponsiveContainer width="100%" height={barsHeight}>
        <LineChart
          data={chartData}
          margin={{ top: 16, right: 20, left: 0, bottom: 0 }}
          style={{ overflow: 'visible' }}
        >
          <CartesianGrid {...CHART_GRID} />
          <XAxis hide height={0} dataKey="name" />
          <YAxis hide width={0} domain={[0, 100]} ticks={GRID_TICKS} />
          <Tooltip content={<CustomTooltip />} />
          <ReferenceLine y={50} {...FIFTY_PERCENT_LINE} />
          <Line
            type="monotone"
            dataKey="retentionRate"
            stroke={FINAL_STROKE}
            strokeWidth={3}
            dot={{ fill: FINAL_STROKE, r: 6 }}
            activeDot={{ r: 8 }}
          >
            <LabelList
              dataKey="retentionRate"
              position="top"
              className="text-xs"
              fill={CHART_INK}
              formatter={(value) => (value == null ? '' : formatPercent(Number(value)))}
            />
          </Line>
          {samePoint && (
            <Line
              dataKey="live"
              stroke="none"
              dot={{ fill: CHART_CARD, stroke: FINAL_STROKE, strokeWidth: 2.5, r: 6 }}
              activeDot={{ r: 8 }}
              isAnimationActive={false}
            >
              <LabelList
                dataKey="live"
                content={(props) => <LiveLabel {...props} change={change} />}
              />
            </Line>
          )}
        </LineChart>
      </ResponsiveContainer>
    </ChartCard>
  )
}
