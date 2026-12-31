import { useQuery } from '@tanstack/react-query'

import { ApiError } from '../services/apiError'
import { queryKeys } from '../utils/queryKeys'
import { useApiWithAuth } from './useApiWithAuth'

/** One season's summer sessions that ran while many of their campers have no cabin here (pocketbase/sync/missing_cabins.go). */
export interface SeasonMissingCabins {
  year: number
  sessions: number
  /** Everybody enrolled in those sessions, each camper once. */
  campers: number
  without_cabin: number
  /** Nobody in those sessions has a cabin. */
  none_placed: boolean
}

/**
 * The seasons with such sessions, newest first; an empty list when every summer has its cabins. Every season,
 * whatever Manage > Sync shows. Inherits the app's query defaults; the Sync tab invalidates it when a sessions,
 * attendees or assignments sync finishes.
 */
export function useMissingCabins() {
  const { fetchWithAuth, isAuthenticated, isAuthLoading } = useApiWithAuth()
  return useQuery<SeasonMissingCabins[]>({
    queryKey: queryKeys.missingCabins(),
    queryFn: async () => {
      const res = await fetchWithAuth('/api/custom/sync/missing-cabins')
      if (!res.ok) throw new ApiError(`Cabin check failed (${res.status})`, res.status)
      return ((await res.json()) as { seasons: SeasonMissingCabins[] }).seasons
    },
    enabled: isAuthenticated && !isAuthLoading,
  })
}
