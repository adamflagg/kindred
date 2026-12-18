/**
 * GeoSummaryCards - Summary statistics for geographic distribution.
 */

import { formatCount, formatPercent } from '../../../utils/numberFormat'
import { IconTile } from '../../../kit/Tiles'
import { MapPin, Building2, Heart, TrendingUp } from 'lucide-react'

interface GeoSummaryCardsProps {
  cityCount: number
  schoolCount: number
  synagogueCount: number
  topLocation?:
    | {
        name: string
        count: number
        percentage: number
        category: 'city' | 'school' | 'synagogue'
      }
    | undefined
}

export function GeoSummaryCards({
  cityCount,
  schoolCount,
  synagogueCount,
  topLocation,
}: GeoSummaryCardsProps) {
  return (
    <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
      <IconTile
        variant="side"
        icon={MapPin}
        tint="blue"
        value={formatCount(cityCount)}
        label="Cities"
      />
      <IconTile
        variant="side"
        icon={Building2}
        tint="emerald"
        value={formatCount(schoolCount)}
        label="Schools"
      />
      <IconTile
        variant="side"
        icon={Heart}
        tint="amber"
        value={formatCount(synagogueCount)}
        label="Synagogues"
      />
      {topLocation && (
        <IconTile
          variant="side-name"
          icon={TrendingUp}
          tint="primary"
          name={topLocation.name}
          label={`${formatPercent(topLocation.percentage)} of campers`}
        />
      )}
    </div>
  )
}

export default GeoSummaryCards
