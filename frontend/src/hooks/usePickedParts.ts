/**
 * What a page that counts every part of a split counts, by name: "Session 3 North and Session 3 South" with one of them
 * picked, and with several things picked all of them once a part joins ("Session 2 + Session 3 North + Session 3 South").
 * Null when the pick already names everything it counts.
 */
import { severalWords } from '../pages/metrics/scopeLine'
import { useMetricsSession } from './useMetricsSession'
import { usePartsOf, useSessionPartsName } from './useSessionParts'

export function usePickedParts(): string | null {
  const { selectedSessionCmId, several, pick, sessions } = useMetricsSession()
  const nameOf = useSessionPartsName()
  const partsOf = usePartsOf()
  if (selectedSessionCmId !== null) {
    return partsOf(selectedSessionCmId).length > 1 ? nameOf(selectedSessionCmId) : null
  }
  if (!several || several.lengths) return null
  const counted = [...new Set(pick.sessions.flatMap(partsOf))]
  if (counted.length === pick.sessions.length) return null
  return severalWords({ ...pick, sessions: counted }, sessions).names.join(' + ')
}
