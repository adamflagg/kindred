import { useQuery } from '@tanstack/react-query'

import { ApiError } from '../services/apiError'
import { queryKeys } from '../utils/queryKeys'
import { useApiWithAuth } from './useApiWithAuth'

export type SessionLineageFindingKind =
  | 'unreviewed_new_id'
  | 'unreviewed_renamed'
  | 'unreviewed_type_changed'
  | 'unreviewed_inherited_offset'

export interface SessionLineageAudit {
  /** False when no session link is stored at all. */
  loaded: boolean
  unreviewed: Array<{ year: number; cm_id: number; name: string; kind: SessionLineageFindingKind }>
  length_changed: Array<{
    year: number
    cm_id: number
    name: string
    prev_nights: number
    nights: number
  }>
  rows_without_session: number
}

/**
 * Admin > Sync's session matching audit (GET /api/custom/lineage/audit): the sessions no one has
 * matched to last year yet. Inherits the app's query defaults; the Sync tab invalidates it when a
 * `sessions` sync finishes (the moment CampMinder can add or rename a session), and an edit on
 * Manage › Session Lineage invalidates every query when it is saved.
 */
export function useSessionLineageAudit() {
  const { fetchWithAuth, isAuthenticated, isAuthLoading } = useApiWithAuth()
  return useQuery<SessionLineageAudit>({
    queryKey: queryKeys.sessionLineageAudit(),
    queryFn: async () => {
      const res = await fetchWithAuth('/api/custom/lineage/audit')
      if (!res.ok) throw new ApiError(`Session matching audit failed (${res.status})`, res.status)
      return (await res.json()) as SessionLineageAudit
    },
    enabled: isAuthenticated && !isAuthLoading,
  })
}
