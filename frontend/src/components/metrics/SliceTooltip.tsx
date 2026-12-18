/**
 * The hover card on a donut slice: the group's name, its count and its share. The side-table gender donuts
 * (PM-5 = A) took the words off the slices, and the owner asked for the share back on hover (2026-12-08).
 * A slice that carries its own `percentage` shows it; otherwise the share is `value` over `total`.
 */

import { formatCount, formatPercent } from '../../utils/numberFormat'
import { ChartTooltipCard } from '../../kit/charts/ChartTooltipCard'

/**
 * The layer of the donut's tooltip wrapper. The centre label (`DonutCenter`) is a sibling drawn after the chart, so
 * a tooltip left on the default layer painted under it (owner, 2026-12-08). Pass it as `<Tooltip wrapperStyle>`.
 */
export const SLICE_TOOLTIP_Z = 30
export const SLICE_TOOLTIP_WRAPPER = { zIndex: SLICE_TOOLTIP_Z } as const

interface SliceTooltipProps {
  active?: boolean
  payload?: Array<{ payload: { name: string; value: number; percentage?: number } }>
  total?: number
}

export function SliceTooltip({ active, payload, total }: SliceTooltipProps) {
  const item = active ? payload?.[0]?.payload : undefined
  if (!item) return null
  const pct = item.percentage ?? (total !== undefined && total > 0 ? (item.value / total) * 100 : 0)
  return (
    <ChartTooltipCard>
      <p className="text-foreground font-medium">{item.name}</p>
      <p className="text-muted-foreground text-sm">
        Count: <span className="text-foreground font-semibold">{formatCount(item.value)}</span>
      </p>
      <p className="text-muted-foreground text-sm">
        Percentage: <span className="text-foreground font-semibold">{formatPercent(pct)}</span>
      </p>
    </ChartTooltipCard>
  )
}
