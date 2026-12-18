import { FlaskConical } from 'lucide-react'

import { Chip } from '../../kit/Chip'

/**
 * A plan-only note's label: the scenario's name in the app's own Draft
 * language (`ModeBadge`: emerald, FlaskConical). A standard note has no pill
 * at all (owner, 2026-09-25).
 */
export function PlanNotePill({ name, small = false }: { name: string; small?: boolean }) {
  return (
    <Chip
      shape={
        small
          ? 'full-1.5xpx-10-sb+f+border+gap-1+nowrap'
          : 'full-1.5xpx-10.5-sb+f+border+gap-1+nowrap'
      }
      tone="emerald-100.emerald-700.b-emerald-300.d-emerald-950_50.emerald-300"
    >
      <FlaskConical className="h-3 w-3 flex-shrink-0" />
      {name}
    </Chip>
  )
}
