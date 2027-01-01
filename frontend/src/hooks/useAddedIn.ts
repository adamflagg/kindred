/**
 * With sessions picked, last year's sessions the server added to the comparison (`added_in`), as the rows
 * `AddedInLine` draws, named as `priorYear` calls them: none with no session picked, or when nothing was added.
 */
import {
  addedRows,
  type AddedCount,
  type AddedInRow,
  type PickedName,
} from '../components/metrics/namedCount'
import { useMetricsSession } from './useMetricsSession'
import { usePickedParts } from './usePickedParts'
import { useSessionPartsName } from './useSessionParts'

export function useAddedIn(
  comparison: { added_in?: readonly AddedCount[] | undefined } | undefined,
  priorYear: number | null
): AddedInRow[] {
  const name = usePickedName()
  const added = comparison?.added_in ?? []
  if (name === null || priorYear === null || added.length === 0) return []
  return addedRows(name, added, priorYear)
}

/**
 * What to call the picked session in that line, every part of it when it runs in parts; null with none picked. With
 * several, each by its CampMinder ID.
 */
export function usePickedName(): PickedName | null {
  const { selectedSessionCmId, several } = useMetricsSession()
  const parts = usePickedParts()
  const nameOf = useSessionPartsName()
  if (selectedSessionCmId !== null) return parts ?? nameOf(selectedSessionCmId)
  return several && !several.lengths ? nameOf : null
}
