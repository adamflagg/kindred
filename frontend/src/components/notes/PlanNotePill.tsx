import { FlaskConical } from 'lucide-react'

import { Chip } from '../../kit/Chip'

/**
 * A plan-only note's label: the scenario's name in the app's own Draft
 * language (`ModeBadge`: green, FlaskConical). A standard note has no pill
 * at all (owner, 2026-09-25).
 */
export function PlanNotePill({ name }: { name: string }) {
  return (
    <Chip shape="pill" tone="ok" title={name}>
      <FlaskConical />
      <span className="min-w-0 truncate">{name}</span>
    </Chip>
  )
}
