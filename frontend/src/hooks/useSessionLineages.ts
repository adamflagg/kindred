/**
 * The session lineage map every season-to-season pairing on the frontend reads
 * (`utils/sessionLineage.ts`; `docs/reference/session-lineages.md`).
 *
 * Inherits the queryClient defaults. Links change when staff edit them on Manage › Session Lineage,
 * which invalidates every query after a save (`invalidateAfterLineageEdit`), and the sessions it
 * resolves change only on a sync. Callers treat a
 * loading map as loading data, never as "no lineage": pairing without it would read every renamed
 * session as new.
 */
import { useQuery } from '@tanstack/react-query'
import { useApiWithAuth } from './useApiWithAuth'
import { ApiError } from '../services/apiError'
import { queryKeys } from '../utils/queryKeys'
import {
  buildSessionLineageMap,
  type SessionLineageEntry,
  type SessionLineageMap,
} from '../utils/sessionLineage'

export function useSessionLineages() {
  const { fetchWithAuth, isAuthLoading } = useApiWithAuth()

  return useQuery({
    queryKey: queryKeys.sessionLineages(),
    queryFn: async (): Promise<SessionLineageMap> => {
      const response = await fetchWithAuth('/api/metrics/session-lineages')
      if (!response.ok) {
        const error = await response.json().catch(() => ({}))
        throw new ApiError(error.detail ?? 'Failed to fetch session lineages', response.status)
      }
      const body: { entries: SessionLineageEntry[] } = await response.json()
      return buildSessionLineageMap(body.entries)
    },
    enabled: !isAuthLoading,
  })
}
