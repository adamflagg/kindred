/**
 * The picked session's parts by name, "Session 3 North and Session 3 South", when it is one of several this
 * season that run as one (a split, by the session lineage map); null for any other scope, or until the map loads.
 * A page that counts every part of a pick (`allParts`, or a server scope by lineage) names them with this.
 */
import { sameSessionIn } from '../utils/sessionLineage'
import { pickedSessionName } from '../utils/sessionName'
import { useCurrentYear } from './useCurrentYear'
import { useMetricsSession } from './useMetricsSession'
import { useSessionLineages } from './useSessionLineages'

export function usePickedParts(): string | null {
  const { currentYear } = useCurrentYear()
  const { selectedSessionCmId: picked, sessions } = useMetricsSession()
  const lineages = useSessionLineages().data
  if (picked === null || !lineages) return null
  const parts = sameSessionIn(lineages, currentYear, picked, currentYear).flatMap((id) =>
    sessions.filter((s) => s.cm_id === id).map(pickedSessionName)
  )
  return parts.length > 1 ? parts.join(' and ') : null
}
