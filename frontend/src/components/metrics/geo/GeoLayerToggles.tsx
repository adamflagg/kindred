/**
 * GeoLayerToggles - Checkbox toggles for geographic data layers.
 *
 * Beside the map: its three layers (cities, schools, synagogues) and the region zones, with no counts, since the
 * ranking's switch says them. Over a comparison's tables (`counts` given): the tables to show, Regions among them,
 * each with its count.
 */

import { MapPin, Building2, Heart, Map } from 'lucide-react'
import { CATEGORY_PLURALS, type GeoCategoryExtended } from './geoCategory'
import { ToolbarRow } from '../../../kit/ToolbarParts'
import { Checkbox } from '@/kit/Checkbox'
import { formatCount } from '../../../utils/numberFormat'

export interface GeoLayerTogglesProps {
  activeLayers: Set<GeoCategoryExtended>
  onToggleLayer: (category: GeoCategoryExtended) => void
  /** Each table's count; without it the row is the map's own. */
  counts?: Record<GeoCategoryExtended, number>
  showRegions: boolean
  onToggleRegions: () => void
}

const LAYERS: Array<{
  id: GeoCategoryExtended
  icon: typeof MapPin
  accent: string
}> = [
  { id: 'city', icon: MapPin, accent: 'text-blue-500' },
  { id: 'school', icon: Building2, accent: 'text-emerald-500' },
  { id: 'synagogue', icon: Heart, accent: 'text-amber-500' },
  { id: 'region', icon: Map, accent: 'text-violet-500' },
]

export function GeoLayerToggles({
  activeLayers,
  onToggleLayer,
  counts,
  showRegions,
  onToggleRegions,
}: GeoLayerTogglesProps) {
  return (
    <ToolbarRow variant="geoLayers">
      {/* Data layer toggles */}
      {LAYERS.filter((layer) => counts !== undefined || layer.id !== 'region').map((layer) => {
        const Icon = layer.icon
        const checked = activeLayers.has(layer.id)
        return (
          <label key={layer.id} className="flex cursor-pointer items-center gap-1.5 text-sm">
            <Checkbox look="geoLayer" checked={checked} onChange={() => onToggleLayer(layer.id)} />
            <Icon className={`h-3.5 w-3.5 ${layer.accent}`} />
            <span className={checked ? 'text-foreground' : 'text-muted-foreground'}>
              {CATEGORY_PLURALS[layer.id]}
            </span>
            {counts && (
              <span className="text-muted-foreground text-xs">
                ({formatCount(counts[layer.id])})
              </span>
            )}
          </label>
        )
      })}

      {/* Secondary toggles */}
      <label className="flex cursor-pointer items-center gap-1.5 text-sm">
        <Checkbox look="geoLayer" checked={showRegions} onChange={onToggleRegions} />
        <span className={showRegions ? 'text-foreground' : 'text-muted-foreground'}>
          Region zones
        </span>
      </label>
    </ToolbarRow>
  )
}
