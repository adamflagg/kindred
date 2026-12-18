import type { ReactNode } from 'react'
import { VerticalYAxis, VerticalXAxis } from '../../kit/charts/chartUtils'
import { ChartLegend } from '../../kit/Legend'
import { ChartFrame, ChartEmpty } from '../../kit/ChartFrame'

export interface ChartCardYAxis {
  ticks: number[]
  axisMax: number
  drawingHeight: number
  barsHeight: number
  width?: string
  formatTick?: (tick: number) => string
}

export interface ChartCardProps {
  title?: string
  headerRight?: ReactNode
  height?: number
  className?: string
  yAxis?: ChartCardYAxis
  xLabels?: string[]
  xAxisRotated?: boolean
  xAxisMarginLeft?: string
  xAxisEdgeAligned?: boolean
  xAxisRightPadding?: number
  legend?: Array<{ label: string; color: string }>
  isEmpty?: boolean
  emptyMessage?: string
  /** Under the legend: a chart's visible note lines (#2898's Gender field count). */
  footer?: ReactNode
  /** Centre the content in the card's height: a donut beside a taller card in its row sits mid-card, not at the top. */
  centerContent?: boolean
  children: ReactNode
}

export function ChartCard({
  title,
  headerRight,
  className = '',
  yAxis,
  xLabels,
  xAxisRotated,
  xAxisMarginLeft,
  xAxisEdgeAligned,
  xAxisRightPadding,
  legend,
  isEmpty,
  emptyMessage = 'No data available',
  footer,
  centerContent,
  children,
}: ChartCardProps) {
  if (isEmpty) {
    return (
      <ChartFrame body="block" head="split" title={title} right={headerRight} className={className}>
        <ChartEmpty>{emptyMessage}</ChartEmpty>
      </ChartFrame>
    )
  }

  const yAxisMargin = xAxisMarginLeft ?? (yAxis?.width === 'w-10' ? '3rem' : '2.5rem')

  return (
    <ChartFrame body="column" head="split" title={title} right={headerRight} className={className}>
      <div className={`relative flex-1 ${centerContent ? 'flex items-center' : ''}`}>
        {yAxis ? (
          <>
            <div className="flex">
              <VerticalYAxis
                ticks={yAxis.ticks}
                axisMax={yAxis.axisMax}
                drawingHeight={yAxis.drawingHeight}
                barsHeight={yAxis.barsHeight}
                width={yAxis.width ?? 'w-8'}
                formatTick={yAxis.formatTick}
              />
              <div
                className={`border-foreground/40 relative flex-1 border-l ${xAxisEdgeAligned ? 'overflow-visible' : ''}`}
                style={{ height: yAxis.barsHeight }}
              >
                {children}
              </div>
            </div>
            {xLabels && (
              <VerticalXAxis
                labels={xLabels}
                {...(xAxisRotated !== undefined && { rotated: xAxisRotated })}
                marginLeft={yAxisMargin}
                {...(xAxisEdgeAligned && { edgeAligned: true })}
                {...(xAxisRightPadding !== undefined && { rightPadding: xAxisRightPadding })}
              />
            )}
          </>
        ) : (
          children
        )}
      </div>

      {legend && legend.length > 0 && <ChartLegend items={legend} className="mt-3" />}
      {footer}
    </ChartFrame>
  )
}
