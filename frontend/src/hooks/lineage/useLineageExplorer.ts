/**
 * The session lineage explorer's read: every session of every season shown, with its link and what it needs
 * (`GET /api/session-lineages/explorer`, registration.manage). Inherits the queryClient defaults, so every writer must
 * invalidate `queryKeys.lineageExplorer()` after a save.
 */
import { useQuery } from '@tanstack/react-query'
import type { SessionLineageExplorerResponse } from '../../types/api-generated'
import { ApiError } from '../../services/apiError'
import { queryKeys } from '../../utils/queryKeys'
import { useApiWithAuth } from '../useApiWithAuth'

export function useLineageExplorer() {
  const { fetchWithAuth, isAuthLoading } = useApiWithAuth()

  return useQuery({
    queryKey: queryKeys.lineageExplorer(),
    queryFn: async (): Promise<SessionLineageExplorerResponse> => {
      const response = await fetchWithAuth('/api/session-lineages/explorer')
      if (!response.ok) {
        const error = await response.json().catch(() => ({}))
        throw new ApiError(error.detail ?? 'Failed to load the session lineages', response.status)
      }
      return response.json()
    },
    enabled: !isAuthLoading,
  })
}
