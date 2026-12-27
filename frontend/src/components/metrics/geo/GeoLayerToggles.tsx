/**
 * GeoLayerToggles - Checkbox toggles for geographic data layers.
 *
 * Beside one season's map: its three layers (cities, schools, synagogues) and the region zones, with no counts, since the
 * ranking's switch says them.
 */

import { MapPin, Building2, Heart } from 'lucide-react'
import { CATEGORY_PLURALS, type GeoCategory } from './geoCategory'
import { ToolbarRow } from '../../../kit/ToolbarParts'
import { Checkbox } from '@/kit/Checkbox'

export interface GeoLayerTogglesProps {
  activeLayers: Set<GeoCategory>
  onToggleLayer: (category: GeoCategory) => void
  showRegions: boolean
  onToggleRegions: () => void
}

const LAYERS: Array<{
  id: GeoCategory
  icon: typeof MapPin
  accent: string
}> = [
  { id: 'city', icon: MapPin, accent: 'text-blue-500' },
  { id: 'school', icon: Building2, accent: 'text-emerald-500' },
  { id: 'synagogue', icon: Heart, accent: 'text-amber-500' },
]

export function GeoLayerToggles({
  activeLayers,
  onToggleLayer,
  showRegions,
  onToggleRegions,
}: GeoLayerTogglesProps) {
  return (
    <ToolbarRow variant="geoLayers">
      {/* Data layer toggles */}
      {LAYERS.map((layer) => {
        const Icon = layer.icon
        const checked = activeLayers.has(layer.id)
        return (
          <label key={layer.id} className="flex cursor-pointer items-center gap-1.5 text-sm">
            <Checkbox look="geoLayer" checked={checked} onChange={() => onToggleLayer(layer.id)} />
            <Icon className={`h-3.5 w-3.5 ${layer.accent}`} />
            <span className={checked ? 'text-foreground' : 'text-muted-foreground'}>
              {CATEGORY_PLURALS[layer.id]}
            </span>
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
