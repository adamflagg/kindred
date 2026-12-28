import { useQuery } from '@tanstack/react-query'
import type { ApiPermissionRegistry } from '../types/api-types'
import { ApiError } from '../services/apiError'
import { queryKeys } from '../utils/queryKeys'
import { useApiWithAuth } from './useApiWithAuth'

/**
 * The permission registry (code defaults: labels, areas, screens, wording).
 * Static per deploy, so it never goes stale; admins' names and wording are a
 * separate PocketBase read. A screen that names a permission reads
 * usePermissionNames, which puts the two together.
 */
export function usePermissionRegistry({ enabled = true }: { enabled?: boolean } = {}) {
  const { fetchWithAuth, isAuthLoading } = useApiWithAuth()
  return useQuery({
    queryKey: queryKeys.permissionRegistry(),
    queryFn: async (): Promise<ApiPermissionRegistry> => {
      const res = await fetchWithAuth('/api/permissions')
      if (!res.ok) throw new ApiError(`Permission registry failed (${res.status})`, res.status)
      return (await res.json()) as ApiPermissionRegistry
    },
    staleTime: Infinity,
    enabled: enabled && !isAuthLoading,
  })
}
