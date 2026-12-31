import { useQuery } from '@tanstack/react-query'

import { ApiError } from '../services/apiError'
import { queryKeys } from '../utils/queryKeys'
import { useApiWithAuth } from './useApiWithAuth'
import { useSyncFinishInvalidation } from './useSyncFinishInvalidation'
import { useSyncStatusAPI } from './useSyncStatusAPI'

/** The jobs that can bring a summer's sessions, sign-ups or cabins in, or take them out. */
const CABIN_CHECK_JOBS = ['sessions', 'attendees', 'bunk_assignments'] as const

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
 * whatever Manage > Sync shows, so it asks again when one of its jobs finishes for any season (the status with no
 * year): the run that clears a line is an old season's, and can end while the page shows another one.
 */
export function useMissingCabins() {
  const { fetchWithAuth, isAuthenticated, isAuthLoading } = useApiWithAuth()
  const { data: status } = useSyncStatusAPI()
  useSyncFinishInvalidation(status, CABIN_CHECK_JOBS, queryKeys.missingCabins())
  return useQuery<SeasonMissingCabins[]>({
    queryKey: queryKeys.missingCabins(),
    queryFn: async () => {
      const res = await fetchWithAuth('/api/custom/sync/missing-cabins')
      if (!res.ok) throw new ApiError(`Cabin check failed (${res.status})`, res.status)
      return ((await res.json()) as { seasons: SeasonMissingCabins[] }).seasons
    },
    enabled: isAuthenticated && !isAuthLoading,
    // Only an open page sees a run finish, so one that ended meanwhile is caught here. One cheap query.
    refetchOnMount: 'always',
  })
}
