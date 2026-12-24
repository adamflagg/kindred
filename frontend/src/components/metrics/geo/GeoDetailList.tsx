/**
 * GeoDetailList - Scrollable list of locations with counts.
 */

import { formatCount, formatPercent } from '../../../utils/numberFormat'
import { useState } from 'react'
import { DisclosureButton } from '../../../kit/Disclosure'
import type { GeoDataItem } from './GeoMap'
import type { GeoCategoryExtended } from './geoCategory'
import type { DrilldownFilter } from '../../../types/metrics'
import { useTableSort } from '../../../hooks/useTableSort'
import { TableSortHeader } from '../../../kit/TableSortHeader'
import { TableExportButtons } from '../TableExportButtons'
import { csvFilename } from '../exportFilename'
import { TABLE_LOOK } from '../../../kit/tableLooks'
import { Card } from '../../../kit/CardSurface'
import { BUTTON_LOOK } from '../../../kit/buttonLooks'
import { KIT_LINK_CELL } from '../../../kit/tokens'

const LOOK = TABLE_LOOK.reportSticky

interface GeoDetailListProps {
  data: GeoDataItem[]
  category: GeoCategoryExtended
  selectedItem?: string | null
  onItemClick?: (name: string) => void
  /** Callback for drilldown when row is clicked */
  onDrilldown?: (filter: DrilldownFilter) => void
  /** Max items to show before "show more" */
  initialLimit?: number
  /** Externally controlled expand state */
  isOpen?: boolean | undefined
  /** Callback when header is clicked (for controlled mode) */
  onToggle?: (() => void) | undefined
  /** The season shown; names the CSV file. Without it the list has no Copy or Download CSV. */
  year?: number | undefined
}

const CATEGORY_LABELS: Record<GeoCategoryExtended, string> = {
  city: 'City',
  school: 'School',
  synagogue: 'Synagogue',
  region: 'Region',
}

const CATEGORY_PLURALS: Record<GeoCategoryExtended, string> = {
  city: 'Cities',
  school: 'Schools',
  synagogue: 'Synagogues',
  region: 'Regions',
}

export function GeoDetailList({
  data,
  category,
  selectedItem,
  onItemClick,
  onDrilldown,
  initialLimit = 15,
  isOpen,
  onToggle,
  year,
}: GeoDetailListProps) {
  const [internalExpanded, setInternalExpanded] = useState(false)
  const isExpanded = isOpen ?? internalExpanded
  const [showAll, setShowAll] = useState(false)
  // Natural order: the data as given (largest first); a header click re-sorts from there.
  const sort = useTableSort<'name' | 'count' | 'percentage'>('count', ['name'], 'descending')
  const sorted = sort.apply(data, (item, field) =>
    field === 'name' ? item.name : field === 'count' ? item.count : item.percentage
  )

  const displayData = showAll ? sorted : sorted.slice(0, initialLimit)
  const hasMore = data.length > initialLimit

  return (
    <Card className="overflow-hidden">
      {/* Header */}
      <DisclosureButton
        variant="band"
        open={isExpanded}
        onToggle={() => {
          onToggle?.()
          if (isOpen === undefined) setInternalExpanded(!internalExpanded)
        }}
        title={CATEGORY_PLURALS[category]}
        note={formatCount(data.length)}
      />

      {/* Table */}
      {isExpanded && (
        <div className="border-border border-t">
          {year !== undefined && (
            <div className="flex justify-end px-4 py-2">
              <TableExportButtons
                filename={csvFilename(year, CATEGORY_PLURALS[category])}
                headers={[CATEGORY_LABELS[category], 'Count', '%']}
                rows={sorted.map((item) => [
                  item.name,
                  item.count,
                  Math.round(item.percentage * 10) / 10,
                ])}
              />
            </div>
          )}
          <div className="max-h-80 overflow-y-auto">
            <table className={LOOK.table}>
              <thead className={LOOK.thead}>
                <tr className={LOOK.headRow}>
                  <TableSortHeader
                    bare
                    label={CATEGORY_LABELS[category]}
                    align="left"
                    direction={sort.direction('name')}
                    onSort={() => sort.toggle('name')}
                    className={`${LOOK.th} text-left`}
                  />
                  <TableSortHeader
                    bare
                    label="Count"
                    direction={sort.direction('count')}
                    onSort={() => sort.toggle('count')}
                    className={`${LOOK.th} w-20 text-right`}
                  />
                  <TableSortHeader
                    bare
                    label="%"
                    direction={sort.direction('percentage')}
                    onSort={() => sort.toggle('percentage')}
                    className={`${LOOK.th} w-16 text-right`}
                  />
                </tr>
              </thead>
              <tbody>
                {displayData.map((item) => {
                  const isSelected = selectedItem === item.name
                  const isClickable = category !== 'region'

                  const handleActivate = isClickable
                    ? () => {
                        onItemClick?.(item.name)
                        onDrilldown?.({
                          type: category,
                          value: item.name,
                          label: item.name,
                        })
                      }
                    : undefined

                  let highlightClass = ''
                  if (isSelected) highlightClass = 'bg-primary/10'
                  else if (isClickable) highlightClass = 'hover:bg-muted/30'

                  const rowClass = [LOOK.rowRule, highlightClass].filter(Boolean).join(' ')

                  // `role="button"` used to live on the `<tr>` itself,
                  // overriding the native `row` role — `queryAllByRole('row')`
                  // collapsed to 1 (the header alone). The affordance is now a
                  // real `<button>` confined to the name cell instead, which
                  // keeps row/cell semantics intact and satisfies
                  // `clickoutsidePredicate`'s `isInteractive` check the same
                  // way any other `button` does (kindred#2063). A real button
                  // also gets Enter/Space activation for free — no manual
                  // `onKeyDown` needed, matching this file's own header
                  // button just above.
                  return (
                    <tr key={item.name} className={rowClass}>
                      <td className={LOOK.td}>
                        {isClickable ? (
                          <button
                            type="button"
                            onClick={handleActivate}
                            className={`${BUTTON_LOOK.pointerBlock} w-full`}
                          >
                            {item.name}
                          </button>
                        ) : (
                          item.name
                        )}
                      </td>
                      <td className={LOOK.tdNum}>{formatCount(item.count)}</td>
                      <td className={LOOK.tdMuted}>{formatPercent(item.percentage)}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {/* Show More/Less */}
          {hasMore && (
            <div data-app-chrome className="border-border bg-muted/30 border-t px-4 py-2">
              <button onClick={() => setShowAll(!showAll)} className={KIT_LINK_CELL}>
                {showAll
                  ? 'Show less'
                  : `Show all ${formatCount(data.length)} ${CATEGORY_PLURALS[category].toLowerCase()}`}
              </button>
            </div>
          )}
        </div>
      )}
    </Card>
  )
}

export default GeoDetailList
