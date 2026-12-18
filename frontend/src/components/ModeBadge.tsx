/**
 * Compact mode indicator badge
 * Replaces the full-width ModeIndicatorBanner for space efficiency
 */

import { Package, FlaskConical } from 'lucide-react'

import { Chip } from '../kit/Chip'

interface ModeBadgeProps {
  isProductionMode: boolean
  scenarioName?: string | undefined
}

export default function ModeBadge({ isProductionMode, scenarioName }: ModeBadgeProps) {
  if (isProductionMode) {
    return (
      <Chip
        shape="lg-2.5x1-xs-sb+f+border+gap-1.5+justify-center+w-70"
        tone="amber-100.amber-700.b-amber-300.d-amber-950_50.amber-300"
        title="Viewing CampMinder data"
        aria-label="Viewing CampMinder data"
      >
        <Package className="h-3.5 w-3.5 flex-shrink-0" />
        CM
      </Chip>
    )
  }

  return (
    <Chip
      shape="lg-2.5x1-xs-sb+f+border+gap-1.5+justify-center+w-70"
      tone="emerald-100.emerald-700.b-emerald-300.d-emerald-950_50.emerald-300"
      title={`Draft mode: ${scenarioName ?? 'Untitled Scenario'}`}
      aria-label={`Draft mode: ${scenarioName ?? 'Untitled Scenario'}`}
    >
      <FlaskConical className="h-3.5 w-3.5 flex-shrink-0" />
      Draft
    </Chip>
  )
}
