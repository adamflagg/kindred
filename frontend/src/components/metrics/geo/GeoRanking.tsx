/**
 * GeoRanking - the ranked places beside the map, one category at a time, with every category's count on the switch
 * that picks it (owner, 2026-12-26, look review 4: "The list says it").
 */

import type { CSSProperties } from 'react'

import { RankList, type RankTone } from '../../../kit/RankList'
import { Segmented } from '../../../kit/Segmented'
import type { DrilldownFilter } from '../../../types/metrics'
import { formatCount } from '../../../utils/numberFormat'
import { useCsvFilename } from '../../../hooks/useCsvFilename'
import { TableExportButtons } from '../TableExportButtons'
import type { GeoDataItem } from './GeoMap'
import {
  CATEGORY_LABELS,
  CATEGORY_PLURALS,
  GEO_CATEGORIES,
  type GeoCategoryExtended,
} from './geoCategory'

/** The tick boxes' own colours. */
const TONE: Record<GeoCategoryExtended, RankTone> = {
  city: 'blue',
  school: 'emerald',
  synagogue: 'amber',
  region: 'violet',
}

export interface GeoRankingProps {
  /** Each category's places, largest first. */
  data: Record<GeoCategoryExtended, GeoDataItem[]>
  /** The season shown; it names the CSV file. */
  year: number
  category: GeoCategoryExtended
  onCategory: (category: GeoCategoryExtended) => void
  selectedItem: string | null
  onItemClick: (name: string) => void
  /** Opens the campers behind a place. A region opens nothing. */
  onDrilldown: (filter: DrilldownFilter) => void
  /** The map's height in pixels: beside it, the files under the list end on its bottom edge. */
  mapHeight: number
}

export function GeoRanking({
  data,
  year,
  category,
  onCategory,
  selectedItem,
  onItemClick,
  onDrilldown,
  mapHeight,
}: GeoRankingProps) {
  const csvFile = useCsvFilename()
  const rows = data[category]
  const plural = CATEGORY_PLURALS[category]
  const pick =
    category === 'region'
      ? undefined
      : (name: string) => {
          onItemClick(name)
          onDrilldown({ type: category, value: name, label: name })
        }

  return (
    <div
      className="flex min-w-0 flex-col gap-2.5 lg:h-(--map-height) lg:print:h-auto"
      style={{ '--map-height': `${String(mapHeight)}px` } as CSSProperties}
    >
      <div data-app-chrome>
        <Segmented
          label="Ranking"
          value={category}
          options={GEO_CATEGORIES.map((c) => ({
            value: c,
            label: CATEGORY_PLURALS[c],
            count: data[c].length,
          }))}
          onChange={onCategory}
        />
      </div>
      {/* On paper the switch is gone, so the list says its own name */}
      <p data-testid="ranking-print-head" className="hidden text-sm font-semibold print:block">
        {plural} ({formatCount(rows.length)})
      </p>
      {/* Beside the map the list takes the room between the switch and the files; another kind opens at its top */}
      <div
        key={category}
        className="max-h-[516px] min-h-0 overflow-y-auto pr-1 lg:max-h-none lg:flex-1"
      >
        <RankList
          label={plural}
          rows={rows}
          tone={TONE[category]}
          empty={`No ${plural.toLowerCase()} on file for ${String(year)}.`}
          onPick={pick}
          selected={category === 'region' ? null : selectedItem}
        />
      </div>
      {rows.length > 0 && (
        <div className="flex justify-end">
          <TableExportButtons
            filename={csvFile(year, plural)}
            headers={[CATEGORY_LABELS[category], 'Count', '%']}
            rows={rows.map((row) => [row.name, row.count, Math.round(row.percentage * 10) / 10])}
          />
        </div>
      )}
    </div>
  )
}
