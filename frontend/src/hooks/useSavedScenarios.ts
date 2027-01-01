import { useQuery } from '@tanstack/react-query'
import { pb } from '../lib/pocketbase'
import type { SavedScenario } from '../types/app-types'
import { useAuth } from '../contexts/AuthContext'
import { queryKeys, userDataOptions } from '../utils/queryKeys'
import { RUNNING_FILTER } from '../utils/cancelled'

export function useSavedScenarios(sessionCmId?: number, year?: number) {
  const { isLoading } = useAuth()
  return useQuery<SavedScenario[]>({
    queryKey: queryKeys.savedScenarios(sessionCmId ?? 0, year),
    queryFn: async () => {
      // Build filter parts
      const filterParts: string[] = []
      if (sessionCmId) {
        filterParts.push(`session.cm_id = ${sessionCmId}`)
      }
      if (year) {
        filterParts.push(`year = ${year}`)
      }
      // A cancelled session's plans stay saved and come back with it.
      filterParts.push(`session.${RUNNING_FILTER}`)

      const scenarios = await pb.collection<SavedScenario>('saved_scenarios').getFullList({
        sort: 'name',
        expand: 'session',
        filter: filterParts.join(' && '),
      })

      return scenarios
    },
    ...userDataOptions,
    enabled: !isLoading,
  })
}
