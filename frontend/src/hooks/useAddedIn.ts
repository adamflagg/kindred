/**
 * With a session picked, last year's sessions the server added to the comparison (`added_in`), as the rows
 * `AddedInLine` draws: none with no session picked, or when nothing was added.
 */
import type { AddedInRow } from '../components/metrics/AddedInLine'
import type { NamedCount } from '../components/metrics/namedCount'
import { useMetricsSession } from './useMetricsSession'
import { usePickedParts } from './usePickedParts'

export function useAddedIn(
  comparison: { added_in?: readonly NamedCount[] | undefined } | undefined
): AddedInRow[] {
  const { selectedSessionCmId: picked, sessions } = useMetricsSession()
  const parts = usePickedParts()
  const added = comparison?.added_in ?? []
  if (picked === null || added.length === 0) return []
  const name = parts ?? sessions.find((s) => s.cm_id === picked)?.name ?? 'This session'
  return [{ cmId: picked, name, added }]
}
