import { MapPin } from 'lucide-react'
import { CountBar } from '../../../kit/CountBar'
import { KIT_LINK_CELL_AMBER } from '../../../kit/tokens'
import type { GapsResponse } from '../../../services/geoService'
import { formatCount } from '../../../utils/numberFormat'
import type { GeoCategory } from '../geoConstants'

const have = (count: number) => (count === 1 ? 'has' : 'have')

/**
 * How far the names are matched, over the two lists. Its three parts are every name in scope once. A known name that is
 * not on the map is matched already, so that count sits beside the bar, not in it; pressing it goes to those names.
 */
export function GeoProgress({
  gaps,
  category,
  onShowUnmapped,
}: {
  gaps: GapsResponse
  category: GeoCategory
  onShowUnmapped: () => void
}) {
  const suggested = gaps.non_canonical_grouped.length
  const alone = gaps.non_canonical_ungrouped.length
  const unmapped = gaps.canonical_no_coords.length
  return (
    <CountBar
      parts={[
        { key: 'matched', count: gaps.matched, label: 'matched', tone: 'done' },
        {
          key: 'suggested',
          count: suggested,
          label: `${have(suggested)} a suggestion to confirm`,
          tone: 'ask',
        },
        { key: 'alone', count: alone, label: `${have(alone)} no suggestion`, tone: 'open' },
      ]}
      aside={
        unmapped > 0 ? (
          <button
            type="button"
            onClick={onShowUnmapped}
            className={`${KIT_LINK_CELL_AMBER} flex cursor-pointer items-center gap-1.5`}
          >
            <MapPin className="h-4 w-4" />
            {formatCount(unmapped)} not on the map yet
          </button>
        ) : gaps.matched > 0 ? (
          <span className="text-muted-foreground flex items-center gap-1.5">
            <MapPin className="h-4 w-4" />
            Every known {category} is on the map
          </span>
        ) : null
      }
    />
  )
}
