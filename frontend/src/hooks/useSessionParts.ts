import { sameSessionIn } from '../utils/sessionLineage'
import { pickedSessionName } from '../utils/sessionName'
import { useCurrentYear } from './useCurrentYear'
import { useMetricsSession } from './useMetricsSession'
import { useSessionLineages } from './useSessionLineages'

/** A session's parts this season by id, itself alone when it runs as one. */
export function usePartsOf(): (cmId: number) => readonly number[] {
  const { currentYear } = useCurrentYear()
  const { sessions } = useMetricsSession()
  const lineages = useSessionLineages().data
  return (cmId) => {
    if (!lineages) return [cmId]
    const parts = sameSessionIn(lineages, currentYear, cmId, currentYear).filter((id) =>
      sessions.some((s) => s.cm_id === id)
    )
    return parts.length > 1 ? parts : [cmId]
  }
}

/** What to call a picked session, by every part of it when it runs in parts. */
export function useSessionPartsName(): (cmId: number) => string {
  const { sessions } = useMetricsSession()
  const partsOf = usePartsOf()
  return (cmId) => {
    const named = partsOf(cmId).flatMap((id) => sessions.filter((s) => s.cm_id === id))
    return named.length > 0 ? named.map(pickedSessionName).join(' and ') : 'This session'
  }
}
