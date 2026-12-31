/**
 * VerticalBarChart - Generic pure CSS vertical column chart.
 *
 * Single bar per column with configurable colors, labels, tooltips, and Y-axis.
 * Uses shared utilities from cssChartUtils for layout, tooltip, and axis rendering.
 */

import { useMemo, type ReactNode } from 'react'
import {
  calculateVerticalLayout,
  calculateColumnSizing,
  useVerticalColumnTooltip,
  getNiceTicks,
  getYAxisMarginLeft,
  X_AXIS_HEIGHT_STRAIGHT,
  X_AXIS_HEIGHT_ROTATED,
  VerticalYAxis,
  VerticalXAxis,
  ColumnHoverOverlay,
  HorizontalGridlines,
  VerticalTooltipShell,
} from './chartUtils'
import type { YAxisWidth } from './chartUtils'
import { NOT_IN_SHORT_FIGURES } from './chartLook'
import { formatCount } from '../../utils/numberFormat'
import { ChartFrame, ChartEmpty } from '../ChartFrame'

export interface VerticalBarItem {
  name: string
  value: number
  /** Shorter text for the x-axis only; `name` stays the item's name everywhere else (P-20). */
  axisLabel?: string
  id?: string | number
  [key: string]: unknown // extra fields for tooltip access
}

/** Space over the tallest bar (px): one short line, or the figures of a chart with angled names. */
const ONE_LINE_ROOM = 16
/**
 * A rate (16), its change (12), a small row's count under it (12) and the gap to the bar (4), all upright. Turned figures
 * with a count can stand up to 10px higher over a bar at 100%, in the gap under the title.
 */
const FIGURES_ROOM = 44

/**
 * The figures over a bar fit its column, read off the column's own width (`@container` on the box around them).
 * In a half row 14 columns are about 34px each: there the figures are a little smaller. Under 33px "100.0%" no longer
 * fits across, so the % sign and the arrow go (`NOT_IN_SHORT_FIGURES`) and the rest stays upright: a full season's 15 to
 * 17 sessions are 28 to 32px each. Under 27px that does not fit either, so the whole figures are turned, read down to
 * the bar; this writing mode keeps an arrow pointing up or down. The widths are repeated in `chartLook.ts`: move them together.
 */
const FIGURES = [
  'px-[3px] text-xs tabular-nums',
  '@max-[42px]:text-[10.5px] @max-[42px]:leading-3.5 @max-[42px]:tracking-tight',
  '@min-[27px]:@max-[33px]:px-px @min-[27px]:@max-[33px]:text-[11px]',
  '@max-[27px]:text-end @max-[27px]:leading-2.5 @max-[27px]:[writing-mode:vertical-lr]',
].join(' ')
const SUB_FIGURE = [
  'block text-[10.5px] leading-3 @max-[42px]:text-[9.5px]',
  '@min-[27px]:@max-[33px]:text-[10px] @max-[27px]:leading-2.5',
].join(' ')

interface CssVerticalBarChartProps {
  data: VerticalBarItem[]
  title?: string
  /** Chart height (px). With `rotateLabels` the room for the figures over the bars (28px more) comes on top of it. */
  height?: number
  yAxisWidth?: YAxisWidth
  yAxisFormat?: ((tick: number) => string) | undefined
  yAxisMax?: number
  yAxisTicks?: number[]
  labelFormat?: ((item: VerticalBarItem) => string) | undefined
  colorFn?: ((item: VerticalBarItem) => string) | undefined
  rotateLabels?: boolean
  renderTooltip?: ((item: VerticalBarItem) => ReactNode) | undefined
  onBarClick?: ((item: VerticalBarItem) => void) | undefined
  /** Bar width as percentage of column (1-100). Default: 100 (full width). */
  barWidthPercent?: number | undefined
  className?: string
  /** A line inside the card, below the bars (the age chart's camper count). */
  footer?: ReactNode
  /** Beside the title, right-aligned (Retention's "Change vs same point last year¹"). */
  headerRight?: ReactNode
  /** A second, smaller line under each bar's label (Retention's change, #3207 PR 11). */
  renderSubLabel?: ((item: VerticalBarItem) => ReactNode) | undefined
}

const DEFAULT_COLOR = 'hsl(200, 70%, 50%)'

export function VerticalBarChart({
  data,
  title,
  height = 300,
  yAxisWidth = 'w-8',
  yAxisFormat,
  yAxisMax,
  yAxisTicks,
  labelFormat,
  colorFn,
  rotateLabels = false,
  renderTooltip,
  onBarClick,
  barWidthPercent,
  className = '',
  footer,
  headerRight,
  renderSubLabel,
}: CssVerticalBarChartProps) {
  const xAxisHeight = rotateLabels ? X_AXIS_HEIGHT_ROTATED : X_AXIS_HEIGHT_STRAIGHT
  // The extra room is added to the chart, so the bars stay as tall as with one short line over them
  const labelRoom = rotateLabels ? FIGURES_ROOM : ONE_LINE_ROOM
  const { barsHeight, drawingHeight } = calculateVerticalLayout(
    height + labelRoom - ONE_LINE_ROOM,
    { xAxisHeight, topPadding: labelRoom }
  )
  const columnSizing = calculateColumnSizing(data.length)
  const padding = columnSizing.columnPadding + columnSizing.gap / 2

  const {
    hoveredIndex,
    lastIndex,
    chartRef,
    tooltipRef,
    tooltip,
    handleColumnEnter,
    handleColumnMove,
    handleColumnLeave,
  } = useVerticalColumnTooltip<VerticalBarItem>()

  const isClickable = !!onBarClick

  // Compute axis max and ticks (memoized to avoid recalculation on hover)
  const { axisMax, ticks } = useMemo(() => {
    const dataMax = data.length > 0 ? Math.max(...data.map((d) => d.value)) : 0
    let max = yAxisMax ?? (dataMax > 0 ? dataMax : 1)
    const t = yAxisTicks ?? getNiceTicks(max)
    max = t.at(-1) ?? max
    return { axisMax: max, ticks: t }
  }, [data, yAxisMax, yAxisTicks])

  const yAxisMarginLeft = getYAxisMarginLeft(yAxisWidth)

  if (data.length === 0) {
    return (
      <ChartFrame body="block" head="stack" title={title} className={className}>
        <ChartEmpty>No data available</ChartEmpty>
      </ChartFrame>
    )
  }

  return (
    <ChartFrame
      body="column"
      head={headerRight ? 'baseline' : 'tight'}
      title={title}
      right={headerRight}
      className={className}
    >
      <div className="relative flex-1">
        {/* Chart area with Y-axis */}
        <div className="flex">
          <VerticalYAxis
            ticks={ticks}
            axisMax={axisMax}
            drawingHeight={drawingHeight}
            barsHeight={barsHeight}
            width={yAxisWidth}
            formatTick={yAxisFormat}
          />

          {/* Bars area */}
          <div
            ref={chartRef}
            className={`border-foreground/40 relative flex min-w-0 flex-1 items-end border-l ${columnSizing.mode === 'sparse' ? 'justify-center' : ''}`}
            style={{ height: barsHeight }}
          >
            <HorizontalGridlines ticks={ticks} axisMax={axisMax} drawingHeight={drawingHeight} />

            {data.map((item, index) => {
              const barHeightPx = (item.value / axisMax) * drawingHeight
              const label = labelFormat ? labelFormat(item) : formatCount(item.value)

              const sparseHoverClass =
                columnSizing.mode === 'sparse'
                  ? `rounded transition-colors duration-150 ${hoveredIndex === index ? 'bg-foreground/[0.06]' : ''}`
                  : ''
              // min-w-0, here and on the row: a wide label must not widen its column, or the bars leave the names' equal columns
              const columnClass = [
                'relative flex h-full min-w-0 flex-col items-center justify-end',
                columnSizing.maxWidth ? '' : 'flex-1',
                isClickable && 'cursor-pointer',
                sparseHoverClass,
              ]
                .filter(Boolean)
                .join(' ')

              const columnStyle: React.CSSProperties = {
                ...(columnSizing.maxWidth
                  ? { maxWidth: `${columnSizing.maxWidth}px`, width: '100%' }
                  : {}),
                paddingLeft: `${padding}px`,
                paddingRight: `${padding}px`,
              }
              const columnContent = (
                <>
                  {/* Label above bar, in a box as wide as the column: it takes the column's padding back */}
                  <div
                    className="@container relative z-[1] mb-1 flex shrink-0 justify-center self-stretch"
                    style={{ marginLeft: `${-padding}px`, marginRight: `${-padding}px` }}
                  >
                    <span className={`text-muted-foreground text-center ${FIGURES}`}>
                      {label.endsWith('%') ? (
                        <>
                          {label.slice(0, -1)}
                          <span className={NOT_IN_SHORT_FIGURES}>%</span>
                        </>
                      ) : (
                        label
                      )}
                      {renderSubLabel && <span className={SUB_FIGURE}>{renderSubLabel(item)}</span>}
                    </span>
                  </div>

                  {/* Bar */}
                  <div
                    className={`relative z-[1] shrink-0 rounded-t transition-all duration-300 ${barWidthPercent ? '' : 'w-full'}`}
                    style={{
                      height: `${barHeightPx}px`,
                      minHeight: item.value > 0 ? '4px' : '0px',
                      backgroundColor: colorFn ? colorFn(item) : DEFAULT_COLOR,
                      ...(barWidthPercent ? { width: `${barWidthPercent}%` } : {}),
                    }}
                  />
                </>
              )

              // A clickable column becomes a real <button> so it's
              // keyboard-operable and gets a discoverable accessible name —
              // bolting role="button"/tabIndex/onKeyDown onto a <div> is
              // exactly what this house style avoids (kindred#2094).
              // Non-clickable columns stay plain <div>s.
              return isClickable ? (
                <button
                  key={index}
                  type="button"
                  className={`${columnClass} text-left`}
                  style={columnStyle}
                  onMouseEnter={(e) =>
                    handleColumnEnter(index, e.currentTarget.getBoundingClientRect())
                  }
                  onMouseMove={(e) => handleColumnMove(e, item)}
                  onMouseLeave={handleColumnLeave}
                  onClick={() => onBarClick(item)}
                >
                  {columnContent}
                </button>
              ) : (
                <div
                  key={index}
                  className={columnClass}
                  style={columnStyle}
                  onMouseEnter={(e) =>
                    handleColumnEnter(index, e.currentTarget.getBoundingClientRect())
                  }
                  onMouseMove={(e) => handleColumnMove(e, item)}
                  onMouseLeave={handleColumnLeave}
                >
                  {columnContent}
                </div>
              )
            })}

            {columnSizing.mode !== 'sparse' && (
              <ColumnHoverOverlay
                itemCount={data.length}
                hoveredIndex={hoveredIndex}
                lastIndex={lastIndex}
                height={drawingHeight}
              />
            )}
          </div>
        </div>

        {/* X-axis labels */}
        <VerticalXAxis
          labels={data.map((d) => d.axisLabel ?? d.name)}
          rotated={rotateLabels}
          marginLeft={yAxisMarginLeft}
          columnSizing={{ ...columnSizing, gap: 0 }}
        />

        {/* Tooltip */}
        {renderTooltip && tooltip.item && (
          <VerticalTooltipShell
            visible={tooltip.visible}
            x={tooltip.x}
            y={tooltip.y}
            tooltipRef={tooltipRef}
          >
            {renderTooltip(tooltip.item)}
          </VerticalTooltipShell>
        )}
      </div>
      {footer}
    </ChartFrame>
  )
}
