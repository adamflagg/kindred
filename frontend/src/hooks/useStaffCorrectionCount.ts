/**
 * How many staff-corrected bunk requests would a forced rebuild undo?
 *
 * A forced Process Requests run deletes every parsed request in its scope and re-reads the
 * family's answer, so a row staff changed by hand (`staff_touched`) is replaced. The force
 * warning shows this count so the person ticking the box sees what is at stake. The scope is
 * the one the run clears, which is narrower than "the year":
 *   - sessions: All Sessions is every bunking session (main, embedded, ag) of the year; one
 *     chosen session also takes its AG children, and an AG session takes its parent
 *     (SessionRepository.get_related_session_ids). Family Camp and adult weekends are out.
 *   - source fields: the five the pipeline processes, or the chosen ones. A hand-made
 *     request (source_field 'manual') is never cleared, so it is never counted.
 *
 * Tier 2 (userDataOptions) with staleTime 0 overridden: this number backs a destructive
 * confirmation, so it is read fresh each time the box is ticked rather than from a 30 s cache.
 */

import { useQuery } from '@tanstack/react-query'
import { pb } from '../lib/pocketbase'
import { queryKeys, userDataOptions } from '../utils/queryKeys'
import { SOURCE_FIELD_OPTIONS } from '../utils/sourceFieldLabels'
import { RUNNING_FILTER } from '../utils/cancelled'

const BUNKING_SESSION_TYPES = ['main', 'embedded', 'ag'] as const

export interface BunkingSessionRow {
  cm_id: number
  session_type: string
  parent_id?: number | null
}

/** The session cm_ids a run for `session` clears, mirroring the Python resolution. */
export function resolveRunSessionIds(session: string, sessions: BunkingSessionRow[]): number[] {
  const bunking = sessions.filter((s) =>
    (BUNKING_SESSION_TYPES as readonly string[]).includes(s.session_type)
  )
  if (!/^\d+$/.test(session)) return bunking.map((s) => s.cm_id)
  const id = Number(session)
  const chosen = bunking.find((s) => s.cm_id === id)
  const ids = new Set<number>([id])
  if (chosen?.session_type === 'main') {
    for (const s of bunking) if (s.session_type === 'ag' && s.parent_id === id) ids.add(s.cm_id)
  }
  if (chosen?.session_type === 'ag' && chosen.parent_id) ids.add(chosen.parent_id)
  return [...ids]
}

export function staffCorrectionFilter(
  year: number,
  sessionIds: number[],
  sourceFields: string[]
): string {
  const fields = sourceFields.length > 0 ? sourceFields : SOURCE_FIELD_OPTIONS.map((o) => o.value)
  const fieldClause = fields.map((f) => `source_field = "${f}"`).join(' || ')
  const sessionClause = sessionIds.map((id) => `session_id = ${id}`).join(' || ')
  return `year = ${year} && staff_touched = true && (${fieldClause}) && (${sessionClause})`
}

export interface StaffCorrectionCount {
  /** undefined while loading or when the count failed, so no number is ever invented. */
  count: number | undefined
  isError: boolean
}

export function useStaffCorrectionCount(
  enabled: boolean,
  year: number,
  session: string,
  sourceFields: string[]
): StaffCorrectionCount {
  const query = useQuery({
    queryKey: queryKeys.bunkRequestsCount(session, year, 'staff-touched', sourceFields),
    queryFn: async () => {
      const sessions = await pb.collection('camp_sessions').getFullList<BunkingSessionRow>({
        filter: `year = ${year} && ${RUNNING_FILTER}`,
        fields: 'cm_id,session_type,parent_id',
      })
      const sessionIds = resolveRunSessionIds(session, sessions)
      // No bunking session in scope means nothing to undo (and no empty filter clause).
      if (sessionIds.length === 0) return 0
      const res = await pb.collection('bunk_requests').getList(1, 1, {
        fields: 'id',
        filter: staffCorrectionFilter(year, sessionIds, sourceFields),
        skipTotal: false,
      })
      return res.totalItems
    },
    enabled: enabled && year > 0,
    ...userDataOptions,
    staleTime: 0,
  })
  return { count: query.isError ? undefined : query.data, isError: query.isError }
}
