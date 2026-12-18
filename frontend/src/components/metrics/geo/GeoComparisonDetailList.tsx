/**
 * GeoComparisonDetailList - Geographic comparison table for two years.
 *
 * Merges two years' geo data by name and renders a comparison table
 * with Name | Year A Count | Year B Count | Change columns.
 * Shows NEW/GONE indicators for items in only one year.
 * Supports collapsible header with optional controlled mode.
 */

import { formatCount, formatSignedCount } from '../../../utils/numberFormat'
import { useState } from 'react'
import { DisclosureButton } from '../../../kit/Disclosure'
import { TrendingUp, TrendingDown, Minus } from 'lucide-react'
import { mergeDataForComparison } from '../../../utils/comparisonUtils'
import type { GeoCategoryExtended } from './geoCategory'
import { deltaInk } from '../../../utils/deltaTokens'
import { useTableSort } from '../../../hooks/useTableSort'
import { TableSortHeader } from '../../../kit/TableSortHeader'
import { Chip } from '../../../kit/Chip'
import { TableExportButtons } from '../TableExportButtons'
import { csvFilename } from '../exportFilename'
import { PRIORITY_DAY_PENDING, PRIORITY_DAY_PENDING_CLASS } from '../../../utils/priorityDay'
import { TABLE_LOOK } from '../../../kit/tableLooks'
import { Card } from '../../../kit/CardSurface'

const LOOK = TABLE_LOOK.reportSticky

interface GeoDataItem {
  name: string
  count: number
  percentage: number
}

interface GeoComparisonDetailListProps {
  category: GeoCategoryExtended
  primaryData: GeoDataItem[]
  compareData: GeoDataItem[]
  primaryYear: number
  compareYear: number
  className?: string
  /** Externally controlled expand state */
  isOpen?: boolean | undefined
  /** Callback when header is clicked (for controlled mode) */
  onToggle?: (() => void) | undefined
  /**
   * On the priority date itself the change waits a day (ruling 9): it reads "updates tomorrow", is
   * blank in the CSV and sorts with the blanks. NEW and GONE still show; they are not changes.
   */
  pending?: boolean | undefined
}

const CATEGORY_PLURALS: Record<GeoCategoryExtended, string> = {
  city: 'Cities',
  school: 'Schools',
  synagogue: 'Synagogues',
  region: 'Regions',
}

export function GeoComparisonDetailList({
  category,
  primaryData,
  compareData,
  primaryYear,
  compareYear,
  className = '',
  isOpen,
  onToggle,
  pending = false,
}: GeoComparisonDetailListProps) {
  const [internalExpanded, setInternalExpanded] = useState(false)
  const isExpanded = isOpen ?? internalExpanded
  const sort = useTableSort<'name' | 'primary' | 'compare' | 'change'>(
    'primary',
    ['name'],
    'descending'
  )

  // Transform geo data to {name, value} for merging
  const primaryItems = primaryData.map((d) => ({ name: d.name, value: d.count }))
  const compareItems = compareData.map((d) => ({ name: d.name, value: d.count }))
  const merged = mergeDataForComparison(primaryItems, compareItems)

  if (merged.length === 0) {
    return (
      <Card className={`overflow-hidden ${className}`}>
        <div className="px-4 py-3">
          <span className="text-foreground font-medium">{CATEGORY_PLURALS[category]}</span>
          <span className="text-muted-foreground ml-2 text-sm">(0)</span>
        </div>
        <div className="text-muted-foreground border-border border-t p-6 text-center text-sm">
          No data to compare
        </div>
      </Card>
    )
  }

  // Natural order: by this year's count, high to low; a header click re-sorts from there.
  const natural = merged.toSorted((a, b) => b.primaryValue - a.primaryValue)
  const sorted = sort.apply(natural, (row, field) =>
    field === 'name'
      ? row.name
      : field === 'primary'
        ? row.primaryValue
        : field === 'compare'
          ? row.compareValue
          : pending
            ? null
            : row.change
  )
  const singular = CATEGORY_PLURALS[category].slice(0, -1)

  return (
    <Card className={`overflow-hidden ${className}`}>
      {/* Collapsible Header */}
      <DisclosureButton
        variant="band"
        open={isExpanded}
        onToggle={() => {
          onToggle?.()
          if (isOpen === undefined) setInternalExpanded(!internalExpanded)
        }}
        title={CATEGORY_PLURALS[category]}
        note={sorted.length}
      />

      {/* Table */}
      {isExpanded && (
        <div className="border-border border-t">
          <div className="flex justify-end px-4 py-2">
            <TableExportButtons
              filename={csvFilename(primaryYear, CATEGORY_PLURALS[category])}
              headers={[singular, String(primaryYear), String(compareYear), 'Change']}
              rows={sorted.map((row) => [
                row.name,
                row.primaryValue,
                row.compareValue,
                pending ? null : row.change,
              ])}
            />
          </div>
          <div className="max-h-80 overflow-y-auto">
            <table className={LOOK.table}>
              <thead className={LOOK.thead}>
                <tr className={LOOK.headRow}>
                  <TableSortHeader
                    bare
                    label={singular}
                    align="left"
                    direction={sort.direction('name')}
                    onSort={() => sort.toggle('name')}
                    className={`${LOOK.th} text-left`}
                  />
                  <TableSortHeader
                    bare
                    label={String(primaryYear)}
                    direction={sort.direction('primary')}
                    onSort={() => sort.toggle('primary')}
                    className={`${LOOK.th} w-20 text-right`}
                  />
                  <TableSortHeader
                    bare
                    label={String(compareYear)}
                    direction={sort.direction('compare')}
                    onSort={() => sort.toggle('compare')}
                    className={`${LOOK.th} w-20 text-right`}
                  />
                  <TableSortHeader
                    bare
                    label="Change"
                    direction={sort.direction('change')}
                    onSort={() => sort.toggle('change')}
                    className={`${LOOK.th} w-28 text-right`}
                  />
                </tr>
              </thead>
              <tbody>
                {sorted.map((row) => {
                  const isNew = row.compareValue === 0 && row.primaryValue > 0
                  const isGone = row.primaryValue === 0 && row.compareValue > 0

                  const changeClass =
                    pending && !isNew && !isGone ? '' : deltaInk(row.change, 'up-good')
                  const Icon = row.change > 0 ? TrendingUp : row.change < 0 ? TrendingDown : Minus

                  return (
                    <tr key={row.name} className={LOOK.row}>
                      <td className={LOOK.td}>{row.name}</td>
                      <td className={LOOK.tdNum}>{formatCount(row.primaryValue || null)}</td>
                      <td className={LOOK.tdNum}>{formatCount(row.compareValue || null)}</td>
                      <td className={`${LOOK.tdDelta} ${changeClass}`}>
                        <span className="flex items-center justify-end gap-1">
                          {isNew ? (
                            <Chip
                              shape="r-1.5x0.5-xs-m"
                              tone="forest-100.forest-700.d-forest-900_30.forest-300"
                            >
                              NEW
                            </Chip>
                          ) : isGone ? (
                            <Chip
                              shape="r-1.5x0.5-xs-m"
                              tone="red-100.red-700.d-red-900_30.red-400"
                            >
                              GONE
                            </Chip>
                          ) : pending ? (
                            <span className={PRIORITY_DAY_PENDING_CLASS}>
                              {PRIORITY_DAY_PENDING}
                            </span>
                          ) : (
                            <>
                              <Icon className="h-3.5 w-3.5" />
                              {formatSignedCount(row.change)}
                            </>
                          )}
                        </span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Card>
  )
}
