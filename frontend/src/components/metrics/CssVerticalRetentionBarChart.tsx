/**
 * CssVerticalRetentionBarChart - Retention-specific wrapper around VerticalBarChart.
 *
 * Thin wrapper that maps RetentionRateBarItem[] to VerticalBarItem[] and applies
 * retention-specific options: conditional coloring (green/amber/red), 0-100% Y-axis,
 * percentage labels, and a retention tooltip.
 */

import { useCallback, useMemo } from 'react'
import { VerticalBarChart, type VerticalBarItem } from '../../kit/charts/VerticalBarChart'
import { sortRetentionBarData, type RetentionSortBy } from '../../utils/retentionTransforms'
import type { RetentionRateBarItem } from '../../types/metrics'
import { chartAxisLabels } from '../../utils/chartLabels'
import { formatCount, formatPercent } from '../../utils/numberFormat'
import { isSmallBase, type RetentionCompareView } from '../../utils/retentionCompare'
import { RetentionChange, RetentionCompareHeader } from './RetentionChange'
import { describeRowChange } from '../../utils/retentionCompare'
import { CHART_HUE } from '../../kit/charts/chartLook'

interface CssVerticalRetentionBarChartProps {
  data: RetentionRateBarItem[]
  title: string
  topN?: number
  height?: number
  sortBy?: RetentionSortBy
  showCounts?: boolean
  onBarClick?: (item: RetentionRateBarItem) => void
  /** Bar width as percentage of column (1-100). Passed through to VerticalBarChart. */
  barWidthPercent?: number
  /**
   * Shortens a name for the x-axis only (P-20 option B). Names that would then
   * read the same keep their full names. The tooltip and the click keep the full name.
   */
  shortenLabel?: (name: string) => string
  className?: string
  /**
   * Compare with last year (#3207 PR 11): each bar carries `priorRate`; the chart writes the change under
   * the rate and heads it. PM-9 = A (owner, 2026-12-08): numbers only, so last year is never drawn as a
   * mark on the bar.
   */
  compare?: RetentionCompareView | undefined
}

function getBarColor(rate: number): string {
  if (rate >= 0.6) return CHART_HUE.green // Green
  if (rate >= 0.4) return CHART_HUE.gold // Amber/Gold
  return CHART_HUE.rose // Red
}

export function CssVerticalRetentionBarChart({
  data,
  title,
  topN,
  height = 300,
  sortBy = 'rate',
  showCounts = false,
  onBarClick,
  barWidthPercent,
  shortenLabel,
  className = '',
  compare,
}: CssVerticalRetentionBarChartProps) {
  const sorted = useMemo(() => sortRetentionBarData(data, sortBy, topN), [data, sortBy, topN])

  // Map RetentionRateBarItem[] to VerticalBarItem[]
  // Shortened over the bars shown (after topN), so a cut bar can't force a full name.
  const barData: VerticalBarItem[] = useMemo(() => {
    const axisLabels = shortenLabel
      ? chartAxisLabels(
          sorted.map((item) => item.name),
          shortenLabel
        )
      : undefined
    return sorted.map((item, i) => ({
      ...item,
      name: item.name,
      ...(axisLabels ? { axisLabel: axisLabels[i] } : {}),
      value: item.retentionRate * 100,
    }))
  }, [sorted, shortenLabel])

  const colorFn = useCallback(
    (item: VerticalBarItem) => getBarColor(item['retentionRate'] as number),
    []
  )

  const labelFormat = useCallback(
    (item: VerticalBarItem) => {
      const rate = item.value
      if (showCounts) {
        const returned = item['returnedCount'] as number
        const base = item['baseCount'] as number
        return `${formatPercent(rate)} (${formatCount(returned)}/${formatCount(base)})`
      }
      return formatPercent(rate)
    },
    [showCounts]
  )

  const renderTooltip = useCallback(
    (item: VerticalBarItem) => {
      const returned = item['returnedCount'] as number
      const base = item['baseCount'] as number
      return (
        <>
          <p className="text-foreground font-medium">{item.name}</p>
          <p className="text-muted-foreground text-sm">
            Retention:{' '}
            <span className="text-foreground font-semibold">{formatPercent(item.value)}</span>
          </p>
          <p className="text-muted-foreground text-sm">
            {formatCount(returned)} of {formatCount(base)} returned
          </p>
          {compare && (
            <p className="text-muted-foreground text-sm">
              {describeRowChange(
                item['retentionRate'] as number,
                item['priorRate'] as number | null | undefined,
                compare
              )}
            </p>
          )}
        </>
      )
    },
    [compare]
  )

  const renderSubLabel = useCallback(
    (item: VerticalBarItem) =>
      compare ? (
        <RetentionChange
          rate={item['retentionRate'] as number}
          priorRate={item['priorRate'] as number | null | undefined}
          baseCount={item['baseCount'] as number}
          compare={compare}
          compact
          // The chart face shows no base, so a small row's count goes beside its change (#91)
          showCount={isSmallBase(item['baseCount'] as number)}
        />
      ) : null,
    [compare]
  )

  const handleBarClick = useCallback(
    (item: VerticalBarItem) => {
      if (!onBarClick) return
      // Find the original RetentionRateBarItem from the sorted list
      const original = sorted.find((d) => d.name === item.name)
      if (original) onBarClick(original)
    },
    [onBarClick, sorted]
  )

  return (
    <VerticalBarChart
      data={barData}
      title={title}
      height={height}
      yAxisMax={100}
      yAxisTicks={[0, 25, 50, 75, 100]}
      yAxisFormat={(t: number) => `${t}%`}
      yAxisWidth="w-10"
      colorFn={colorFn}
      labelFormat={labelFormat}
      renderTooltip={renderTooltip}
      rotateLabels={true}
      onBarClick={onBarClick ? handleBarClick : undefined}
      barWidthPercent={barWidthPercent}
      className={className}
      {...(compare
        ? {
            headerRight: <RetentionCompareHeader compare={compare} />,
            renderSubLabel,
          }
        : {})}
    />
  )
}
