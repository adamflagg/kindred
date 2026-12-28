/**
 * The places whose retention rate is well above or below the overall rate, beside their chart.
 *
 * It compares a place with the overall rate; it is not a change over time. The chart beside it does show each place's
 * change from last year, and the two can point opposite ways, so nothing here is green or red or has an arrow.
 */

import { Chip } from '../../kit/Chip'
import type { RetentionOutlier } from '../../utils/retentionTransforms'
import { formatCount, formatPercent } from '../../utils/numberFormat'
import { Card } from '../../kit/CardSurface'

export function OutlierSection({
  outliers,
  max,
  overallRate,
}: {
  outliers: RetentionOutlier[]
  max: number
  /** The rate they are measured against, 0–1. */
  overallRate: number
}) {
  if (outliers.length === 0) return null

  return (
    <Card pad="4">
      <h3 className="text-foreground text-base font-semibold">
        Well above or below the overall rate
      </h3>
      <p className="text-muted-foreground mt-1 text-xs">
        {/* Whole, as `computeRetentionOutliers` reads it: with a decimal, the distances would look wrong by up to 1 */}
        The overall rate is {Math.round(overallRate * 100)}%. This is not a change from last year.
      </p>
      <ul className="divide-border mt-2 divide-y">
        {outliers.slice(0, max).map((o) => (
          <li key={o.name} className="flex items-start justify-between gap-2 py-2">
            <div className="min-w-0">
              <div className="flex items-baseline gap-1.5">
                <span className="text-foreground min-w-0 text-sm font-medium break-words">
                  {o.name}
                </span>
                <span className="text-muted-foreground text-sm">
                  {formatPercent(o.retentionRate * 100)}
                </span>
              </div>
              <p className="text-muted-foreground text-xs">
                {formatCount(o.returnedCount)} of {formatCount(o.baseCount)} returned
              </p>
            </div>
            <Chip shape="pill" tone="line">
              {`${Math.abs(o.deviation)} points ${o.deviation > 0 ? 'above' : 'below'}`}
            </Chip>
          </li>
        ))}
      </ul>
    </Card>
  )
}
