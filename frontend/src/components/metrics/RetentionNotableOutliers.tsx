/**
 * RetentionNotableOutliers - Compact display of geographic categories
 * with retention rates notably above or below the overall average.
 */

import { TrendingUp, TrendingDown } from 'lucide-react'
import { Chip } from '../../kit/Chip'
import type { RetentionOutlier } from '../../utils/retentionTransforms'
import { formatCount, formatPercent, formatSignedPercent } from '../../utils/numberFormat'
import { Card } from '../../kit/CardSurface'

interface RetentionNotableOutliersProps {
  cityOutliers: RetentionOutlier[]
  schoolOutliers: RetentionOutlier[]
  synagogueOutliers: RetentionOutlier[]
  maxPerCategory?: number
}

export function OutlierSection({ outliers, max }: { outliers: RetentionOutlier[]; max: number }) {
  if (outliers.length === 0) return null

  return (
    <Card pad="4">
      <h3 className="text-foreground text-base font-semibold">Notable Changes</h3>
      <ul className="divide-border mt-2 divide-y">
        {outliers.slice(0, max).map((o) => {
          const isAbove = o.deviation > 0
          const Icon = isAbove ? TrendingUp : TrendingDown
          return (
            <li key={o.name} className="flex items-start justify-between gap-2 py-2">
              <div className="min-w-0">
                <div className="flex items-baseline gap-1.5">
                  <span className="text-foreground truncate text-sm font-medium">{o.name}</span>
                  <span className="text-muted-foreground text-sm">
                    {formatPercent(o.retentionRate * 100)}
                  </span>
                </div>
                <p className="text-muted-foreground text-xs">
                  {formatCount(o.returnedCount)} of {formatCount(o.baseCount)} returned
                </p>
              </div>
              <Chip
                shape="full-2x0.5-xs-m+f+gap-0.5"
                tone={
                  isAbove
                    ? 'forest-100.forest-700.d-forest-900_50.forest-300'
                    : 'red-100.red-700.d-red-900_50.red-400'
                }
                className="shrink-0"
              >
                <Icon className="h-3 w-3" />
                {formatSignedPercent(o.deviation)}
              </Chip>
            </li>
          )
        })}
      </ul>
    </Card>
  )
}

export function RetentionNotableOutliers({
  cityOutliers,
  schoolOutliers,
  synagogueOutliers,
  maxPerCategory = 5,
}: RetentionNotableOutliersProps) {
  if (cityOutliers.length === 0 && schoolOutliers.length === 0 && synagogueOutliers.length === 0) {
    return null
  }

  return (
    <Card pad="4">
      <h3 className="text-foreground mb-3 text-base font-semibold">Notable Outliers</h3>
      <div className="space-y-3">
        <OutlierSection outliers={cityOutliers} max={maxPerCategory} />
        <OutlierSection outliers={schoolOutliers} max={maxPerCategory} />
        <OutlierSection outliers={synagogueOutliers} max={maxPerCategory} />
      </div>
    </Card>
  )
}
