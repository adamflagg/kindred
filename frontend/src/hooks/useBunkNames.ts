import { useQuery } from '@tanstack/react-query'
import { pb } from '../lib/pocketbase'
import { queryKeys } from '../utils/queryKeys'
import { useYear } from './useCurrentYear'
import type { BunkPlansResponse, BunksResponse } from '../types/pocketbase-types'

/**
 * The names of the cabins planned for these sessions, by the cabin's CampMinder id.
 *
 * A read that fails is an error, never an empty answer: without the names the graph can neither label a cabin nor
 * offer it, and it has to say so.
 */
export function useBunkNames(sessionCmIds: readonly number[]) {
  const year = useYear()

  return useQuery({
    queryKey: [...queryKeys.bunkNamesPrefix(), sessionCmIds, year],
    queryFn: async (): Promise<Record<number, string>> => {
      const plans = await pb
        .collection('bunk_plans')
        .getFullList<BunkPlansResponse<{ bunk: BunksResponse } | undefined>>({
          filter: `(${sessionCmIds.map((id) => `session.cm_id = ${id}`).join(' || ')}) && year = ${year}`,
          expand: 'bunk',
        })
      const names: Record<number, string> = {}
      for (const plan of plans) {
        const bunk = plan.expand?.bunk
        if (bunk?.cm_id && bunk.name) names[bunk.cm_id] = bunk.name
      }
      return names
    },
  })
}
