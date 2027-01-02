/**
 * Hook for fetching all bunk requests for a camper
 * Enriches requests with person names for display
 */

import { useQuery } from '@tanstack/react-query'
import { pb } from '../../lib/pocketbase'
import type { BunkRequest } from '../../types/app-types'
import type { PersonsResponse } from '../../types/pocketbase-types'
import { queryKeys } from '../../utils/queryKeys'
import { readCamperRequests } from './fetchCamperRequests'

// Extended bunk request with optional person name
export type EnhancedBunkRequest = BunkRequest & {
  requestedPersonName?: string | null
}

export interface UseAllBunkRequestsResult {
  allBunkRequests: EnhancedBunkRequest[]
  /** There are none, because every request the camper has is for a session marked cancelled. */
  onlyForCancelled: boolean
  isLoading: boolean
  error: Error | null
  /** Asked for and never read. It stays so while they are asked for again, when `error` is gone. */
  unread: boolean
  /** The last refresh failed; what was read before stays on screen. */
  refreshFailed: boolean
}

export function useAllBunkRequests(
  personCmId: number | undefined,
  currentYear: number
): UseAllBunkRequestsResult {
  const { data, isLoading, error, isFetched, isRefetchError } = useQuery({
    queryKey: queryKeys.personAllBunkRequests(personCmId, currentYear),
    queryFn: async () => {
      if (!personCmId) {
        throw new Error('No camper person ID')
      }

      // Admin-debug fetch: intentionally does NOT filter status = "resolved"
      // so the full-page CamperDetail's ParsedRequestsPanel can show every
      // row (pending and declined included) for staff audit. A request merged into
      // another is not a row of its own: it would read as a live wish. One written for
      // a session marked cancelled is left out too, until the mark comes off.
      // Satisfaction-facing consumers downstream filter at their own
      // boundary — see useSatisfactionData (per-row pills) and
      // bunking.satisfaction.aggregate.session_satisfaction (counted totals).
      const { requests, onlyForCancelled } = await readCamperRequests<BunkRequest>(
        personCmId,
        currentYear
      )

      // Collect unique requested person CM IDs (excluding negative IDs for unresolved names)
      const requestedPersonCmIds = new Set<number>()
      requests.forEach((req) => {
        if (req.requestee_id && req.requestee_id > 0) {
          requestedPersonCmIds.add(req.requestee_id)
        }
      })

      // Batch fetch all requested persons
      const personMap = new Map<number, PersonsResponse>()
      if (requestedPersonCmIds.size > 0) {
        const personsFilter = `(${Array.from(requestedPersonCmIds)
          .map((id) => `cm_id = ${id}`)
          .join(' || ')}) && year = ${currentYear}`
        const persons = await pb.collection<PersonsResponse>('persons').getFullList({
          filter: personsFilter,
        })

        // Create lookup map
        persons.forEach((person) => {
          personMap.set(person.cm_id, person)
        })
      }

      // Enhance requests with person names
      const rows = requests.map((req): EnhancedBunkRequest => {
        const person =
          req.requestee_id && req.requestee_id > 0 ? personMap.get(req.requestee_id) : null
        return {
          ...req,
          requestedPersonName: person ? `${person.first_name} ${person.last_name}` : null,
        }
      })
      return { rows, onlyForCancelled }
    },
    enabled: !!personCmId,
  })

  return {
    allBunkRequests: data?.rows ?? [],
    onlyForCancelled: data?.onlyForCancelled ?? false,
    isLoading,
    error: error,
    unread: isFetched && data === undefined,
    refreshFailed: isRefetchError,
  }
}
