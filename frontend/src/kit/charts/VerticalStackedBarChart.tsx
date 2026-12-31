/**
 * VerticalStackedBarChart - Generic pure CSS vertical stacked bar chart.
 *
 * Configurable via `segments` prop for stacked layers. Supports normal mode
 * (auto-scaled Y-axis) and percent mode (100% stacked, Y-axis 0-100%).
 * Uses shared utilities from cssChartUtils for layout, tooltip, and axes.
 */

import { useMemo, type ReactNode } from 'react'

import { DefRef } from '../DefinitionNotes'
import {
  layoutWithFigures,
  barRowClass,
  figureColumn,
  ColumnFigure,
  calculateColumnSizing,
  useVerticalColumnTooltip,
  getNiceTicks,
  ONE_LINE_ROOM,
  getYAxisMarginLeft,
  X_AXIS_HEIGHT_STRAIGHT,
  X_AXIS_HEIGHT_ROTATED,
  VerticalYAxis,
  VerticalXAxis,
  ColumnHoverOverlay,
  HorizontalGridlines,
  VerticalTooltipShell,
} from './chartUtils'
import { ChartLegend } from '../Legend'
import { formatCount, formatPercent } from '../../utils/numberFormat'
import { GENDER_HATCH_IMAGE } from '../genderIdentity'
import { ChartFrame, ChartEmpty } from '../ChartFrame'

export interface VerticalStackedSegment {
  key: string
  label: string
  color: string
  /** Hatched: a segment that folds several labels (gender identity's Another identity, #2898). */
  hatch?: boolean
}

/** One line of text-sm (20) and its gap to the bar (4). */
const FIGURE_ROOM = 24
/** Three figures are 26px wide: in a column narrower than 30px they get smaller, or two neighbours read as one number. */
const FIGURE = 'text-sm @max-[30px]:text-[11px]'

interface DataItem {
  name: string
  total: number
  [key: string]: string | number | null
}

interface CssVerticalStackedBarChartProps {
  data: DataItem[]
  segments: VerticalStackedSegment[]
  title?: string
  /** A page-foot note number, set small after the title (PM-6 = A: the long words live at the page foot). */
  titleNote?: number | undefined
  height?: number
  percentMode?: boolean
  showTotalLabel?: boolean
  labelFormat?: ((item: Record<string, unknown>) => string) | undefined
  renderTooltip?:
    ((item: Record<string, unknown>, segments: VerticalStackedSegment[]) => ReactNode) | undefined
  rotateLabels?: boolean
  onBarClick?: ((item: Record<string, unknown>) => void) | undefined
  className?: string
  /** Override max column width (px). Useful when normal mode columns are too wide. */
  maxColumnWidth?: number
  /** Under the legend: a chart's visible note lines (#2898's Gender field count). */
  footer?: ReactNode
}

export function VerticalStackedBarChart({
  data,
  segments,
  title,
  titleNote,
  height = 300,
  percentMode = false,
  showTotalLabel,
  labelFormat,
  renderTooltip,
  rotateLabels = false,
  onBarClick,
  className = '',
  maxColumnWidth,
  footer,
}: CssVerticalStackedBarChartProps) {
  const xAxisHeight = rotateLabels ? X_AXIS_HEIGHT_ROTATED : X_AXIS_HEIGHT_STRAIGHT
  // Determine whether to show total labels
  const shouldShowLabel = showTotalLabel ?? !percentMode
  const { barsHeight, drawingHeight } = layoutWithFigures(height, {
    xAxisHeight,
    room: shouldShowLabel ? FIGURE_ROOM : ONE_LINE_ROOM,
  })
  const baseColumnSizing = calculateColumnSizing(data.length)
  // Don't apply maxColumnWidth in sparse mode — sparse columns (<=4) are
  // intentionally wide (e.g. gender composition bars).
  const columnSizing =
    maxColumnWidth && baseColumnSizing.mode !== 'sparse'
      ? {
          mode: 'sparse' as const,
          maxWidth: maxColumnWidth,
          gap: 16,
          columnPadding: baseColumnSizing.columnPadding,
        }
      : baseColumnSizing

  const {
    hoveredIndex,
    lastIndex,
    chartRef,
    tooltipRef,
    tooltip,
    handleColumnEnter,
    handleColumnMove,
    handleColumnLeave,
  } = useVerticalColumnTooltip<DataItem>()

  const isClickable = !!onBarClick

  // Axis calculations (memoized to avoid recalculation on hover)
  const { ticks, axisMax, formatTick } = useMemo(() => {
    if (percentMode) {
      return {
        ticks: [0, 25, 50, 75, 100],
        axisMax: 100,
        formatTick: (t: number) => `${t}%`,
      }
    }
    const maxTotal = data.length > 0 ? Math.max(...data.map((d) => d.total), 1) : 1
    const t = getNiceTicks(maxTotal)
    return {
      ticks: t,
      axisMax: t.at(-1) ?? maxTotal,
      formatTick: undefined as ((tick: number) => string) | undefined,
    }
  }, [data, percentMode])

  const yAxisMarginLeft = getYAxisMarginLeft()

  const legendItems = useMemo(
    () =>
      segments
        .filter((s) =>
          data.some((item) => {
            const v = item[s.key]
            return (typeof v === 'number' ? v : 0) > 0
          })
        )
        .map((s) => ({ label: s.label, color: s.color, ...(s.hatch ? { hatch: true } : {}) })),
    [segments, data]
  )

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
      head="tight"
      title={
        title && (
          <>
            {title}
            {titleNote !== undefined && <DefRef n={titleNote} look="chartTitle" />}
          </>
        )
      }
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
            formatTick={formatTick}
          />

          {/* Bars area */}
          <div ref={chartRef} className={barRowClass(columnSizing)} style={{ height: barsHeight }}>
            <HorizontalGridlines ticks={ticks} axisMax={axisMax} drawingHeight={drawingHeight} />

            {data.map((item, index) => {
              const barHeightPx = percentMode
                ? drawingHeight
                : (item.total / axisMax) * drawingHeight
              const label = labelFormat ? labelFormat(item) : formatCount(item.total)

              const {
                className: columnClass,
                style: columnStyle,
                padding,
              } = figureColumn(columnSizing, {
                clickable: isClickable,
                hovered: hoveredIndex === index,
              })
              const columnContent = (
                <>
                  {/* Label above bar */}
                  {shouldShowLabel && (
                    <ColumnFigure padding={padding}>
                      <span className={`text-muted-foreground tabular-nums ${FIGURE}`}>
                        {label}
                      </span>
                    </ColumnFigure>
                  )}

                  {/* Stacked bar */}
                  <div
                    className="relative z-[1] flex w-full shrink-0 flex-col overflow-hidden rounded-t transition-all duration-300"
                    style={{
                      height: `${barHeightPx}px`,
                      minHeight: item.total > 0 ? '4px' : '0px',
                    }}
                  >
                    {segments.map((seg) => {
                      const raw = item[seg.key]
                      const value = typeof raw === 'number' ? raw : 0
                      if (value <= 0) return null
                      return (
                        <div
                          key={seg.key}
                          className="w-full transition-all duration-300"
                          style={{
                            flex: value,
                            backgroundColor: seg.color,
                            ...(seg.hatch ? { backgroundImage: GENDER_HATCH_IMAGE } : {}),
                          }}
                        />
                      )
                    })}
                  </div>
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
          labels={data.map((d) => d.name)}
          rotated={rotateLabels}
          marginLeft={yAxisMarginLeft}
          columnSizing={{ ...columnSizing, gap: 0 }}
        />

        {/* Tooltip */}
        {(() => {
          const ttItem = tooltip.item
          if (!ttItem) return null
          return (
            <VerticalTooltipShell
              visible={tooltip.visible}
              x={tooltip.x}
              y={tooltip.y}
              tooltipRef={tooltipRef}
            >
              {renderTooltip ? (
                renderTooltip(ttItem, segments)
              ) : (
                <>
                  <p className="text-foreground mb-2 font-medium">
                    {typeof ttItem['tooltipLabel'] === 'string'
                      ? ttItem['tooltipLabel']
                      : String(ttItem.name)}
                  </p>
                  {segments
                    .filter((s) => {
                      const v = ttItem[s.key]
                      return (typeof v === 'number' ? v : 0) > 0
                    })
                    .map((s) => {
                      const raw = ttItem[s.key]
                      const val = typeof raw === 'number' ? raw : 0
                      const pct = formatPercent(ttItem.total > 0 ? (val / ttItem.total) * 100 : 0)
                      return (
                        <p key={s.key} className="text-muted-foreground text-sm">
                          <span style={{ color: s.color }}>{s.label}:</span>{' '}
                          <span className="text-foreground font-semibold">
                            {formatCount(val)} ({pct})
                          </span>
                        </p>
                      )
                    })}
                  <p className="text-muted-foreground border-border mt-1 border-t pt-1 text-sm">
                    Total:{' '}
                    <span className="text-foreground font-semibold">
                      {formatCount(ttItem.total)}
                    </span>
                  </p>
                </>
              )}
            </VerticalTooltipShell>
          )
        })()}
      </div>

      <ChartLegend items={legendItems} className={rotateLabels ? 'mt-3' : 'mt-1'} />
      {footer}
    </ChartFrame>
  )
}
