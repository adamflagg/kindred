/**
 * GeoChanges - Geographic with two seasons: what changed, one category at a time, losses to the left of a middle line and
 * gains to the right (owner, 2026-12-26, look review 4 question 5a-2, "Drawn from the middle").
 */

import { useMemo, useState } from 'react'

import { ChangeBars, type ChangeRow } from '../../../kit/ChangeBars'
import { Segmented } from '../../../kit/Segmented'
import { ToolbarText } from '../../../kit/ToolbarParts'
import { mergeDataForComparison } from '../../../utils/comparisonUtils'
import { otherAnswersLast } from '../../../utils/otherAnswers'
import { useCsvFilename } from '../../../hooks/useCsvFilename'
import { TableExportButtons } from '../TableExportButtons'
import type { GeoDataItem } from './GeoMap'
import {
  CATEGORY_LABELS,
  CATEGORY_PLURALS,
  GEO_CATEGORIES,
  type GeoCategoryExtended,
} from './geoCategory'
import { byName } from './placeOrder'

type GeoData = Record<GeoCategoryExtended, GeoDataItem[]>
type Order = 'change' | 'now' | 'then' | 'name'

const values = (places: readonly GeoDataItem[]) =>
  places.map(({ name, count }) => ({ name, value: count }))

/** Every place either season has. */
function changes(now: readonly GeoDataItem[], before: readonly GeoDataItem[]): ChangeRow[] {
  return mergeDataForComparison(values(now), values(before)).map((row) => ({
    name: row.name,
    then: row.compareValue,
    now: row.primaryValue,
  }))
}

/** How far down each order puts a place; ties go to the larger place, then by name. */
const SIZE: Readonly<Record<Exclude<Order, 'name'>, (row: ChangeRow) => number>> = {
  change: (row) => Math.abs(row.now - row.then),
  now: (row) => row.now,
  then: (row) => row.then,
}
function ordered(rows: readonly ChangeRow[], order: Order): ChangeRow[] {
  const nameOf = (row: ChangeRow) => row.name
  if (order === 'name') return otherAnswersLast(rows.toSorted(byName), nameOf)
  const size = SIZE[order]
  return otherAnswersLast(
    rows.toSorted((a, b) => size(b) - size(a) || b.now + b.then - (a.now + a.then) || byName(a, b)),
    nameOf
  )
}

export interface GeoChangesProps {
  now: GeoData
  before: GeoData
  /** The season shown; it names the CSV file. */
  year: number
  compareYear: number
  category: GeoCategoryExtended
  onCategory: (category: GeoCategoryExtended) => void
  selectedItem: string | null
  /** Opens the campers behind a place. A region opens nothing. */
  onPick: (row: ChangeRow) => void
}

export function GeoChanges({
  now,
  before,
  year,
  compareYear,
  category,
  onCategory,
  selectedItem,
  onPick,
}: GeoChangesProps) {
  const csvFile = useCsvFilename()
  const [order, setOrder] = useState<Order>('change')
  const all = useMemo(
    () => ({
      city: changes(now.city, before.city),
      school: changes(now.school, before.school),
      synagogue: changes(now.synagogue, before.synagogue),
      region: changes(now.region, before.region),
    }),
    [now, before]
  )
  const rows = useMemo(() => ordered(all[category], order), [all, category, order])
  const plural = CATEGORY_PLURALS[category]
  const isRegion = category === 'region'

  return (
    <div data-tour="reg-geo-details" className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <div
          data-tour="reg-geo-layers"
          data-app-chrome
          className="flex flex-wrap items-center gap-x-5 gap-y-2"
        >
          <Segmented
            label="Ranking"
            value={category}
            options={GEO_CATEGORIES.map((c) => ({
              value: c,
              label: CATEGORY_PLURALS[c],
              count: all[c].length,
            }))}
            onChange={onCategory}
          />
          {rows.length > 0 && (
            <div className="flex items-center gap-2">
              <ToolbarText variant="flabel">Order</ToolbarText>
              <Segmented
                label="Order"
                value={order}
                options={[
                  { value: 'change', label: 'Largest change' },
                  { value: 'now', label: String(year) },
                  { value: 'then', label: String(compareYear) },
                  { value: 'name', label: 'Name' },
                ]}
                onChange={setOrder}
              />
            </div>
          )}
        </div>
        {/* On paper the switch is gone, so the list says its own name */}
        <p data-testid="changes-print-head" className="hidden text-sm font-semibold print:block">
          {plural}, {year} and {compareYear}
        </p>
        {rows.length > 0 && (
          <div className="ml-auto">
            <TableExportButtons
              filename={csvFile(year, plural)}
              headers={[CATEGORY_LABELS[category], String(year), String(compareYear), 'Change']}
              rows={rows.map((row) => [row.name, row.now, row.then, row.now - row.then])}
            />
          </div>
        )}
      </div>
      <div data-tour="reg-geo-map">
        <ChangeBars
          key={category}
          rows={rows}
          noun={{ one: CATEGORY_LABELS[category].toLowerCase(), many: plural.toLowerCase() }}
          empty={`No ${plural.toLowerCase()} on file for ${String(year)} or ${String(compareYear)}.`}
          onPick={isRegion ? undefined : onPick}
          selected={isRegion ? null : selectedItem}
        />
      </div>
    </div>
  )
}
