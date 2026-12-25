/**
 * Compact mode indicator badge
 * Replaces the full-width ModeIndicatorBanner for space efficiency
 */

import { Package, FlaskConical } from 'lucide-react'

import { Chip } from '../kit/Chip'

/** Both words take one width, so the scenario picker beside them never moves. */
const SAME_WIDTH = 'min-w-[64px] justify-center'

interface ModeBadgeProps {
  isProductionMode: boolean
  scenarioName?: string | undefined
}

export default function ModeBadge({ isProductionMode, scenarioName }: ModeBadgeProps) {
  if (isProductionMode) {
    return (
      <Chip
        shape="pill"
        tone="amber"
        className={SAME_WIDTH}
        title="Viewing CampMinder data"
        aria-label="Viewing CampMinder data"
      >
        <Package />
        CM
      </Chip>
    )
  }

  return (
    <Chip
      shape="pill"
      tone="ok"
      className={SAME_WIDTH}
      title={`Draft mode: ${scenarioName ?? 'Untitled Scenario'}`}
      aria-label={`Draft mode: ${scenarioName ?? 'Untitled Scenario'}`}
    >
      <FlaskConical />
      Draft
    </Chip>
  )
}
