/**
 * With a session picked, last year's sessions the server added to the comparison (`added_in`), as the rows
 * `AddedInLine` draws, named as `priorYear` calls them: none with no session picked, or when nothing was added.
 */
import type { AddedInRow } from '../components/metrics/AddedInLine'
import { namedAdded, type NamedCount } from '../components/metrics/namedCount'
import { pickedSessionName } from '../utils/sessionName'
import { useMetricsSession } from './useMetricsSession'
import { usePickedParts } from './usePickedParts'

export function useAddedIn(
  comparison: { added_in?: readonly NamedCount[] | undefined } | undefined,
  priorYear: number | null
): AddedInRow[] {
  const { selectedSessionCmId: picked } = useMetricsSession()
  const name = usePickedName()
  const added = comparison?.added_in ?? []
  if (picked === null || name === null || priorYear === null || added.length === 0) return []
  return [{ cmId: picked, name, added: namedAdded(added, priorYear) }]
}

/** What to call the picked session in that line, every part of it when it runs in parts; null with none picked. */
export function usePickedName(): string | null {
  const { selectedSessionCmId: picked, sessions } = useMetricsSession()
  const parts = usePickedParts()
  if (picked === null) return null
  const session = sessions.find((s) => s.cm_id === picked)
  return parts ?? (session ? pickedSessionName(session) : 'This session')
}
