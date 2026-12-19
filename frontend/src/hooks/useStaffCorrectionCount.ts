/**
 * How many staff-corrected bunk requests would a forced rebuild undo?
 *
 * A forced Process Requests run deletes every parsed request in its scope and re-reads the
 * family's answer, so a row staff changed by hand (`staff_touched`) is replaced. The force
 * warning shows this count so the person ticking the box sees what is at stake. The scope is
 * the one the run uses: the viewed year, the chosen session, the chosen source fields.
 *
 * Tier 2 (userDataOptions): staff keep correcting rows, and every bunk-requests invalidation
 * (the shared 'bunk-requests' prefix) refreshes it.
 */

import { useQuery } from '@tanstack/react-query'
import { pb } from '../lib/pocketbase'
import { queryKeys, userDataOptions } from '../utils/queryKeys'

export function staffCorrectionFilter(
  year: number,
  session: string,
  sourceFields: string[]
): string {
  let filter = `year = ${year} && staff_touched = true`
  // A session is its cm_id; anything else (including 'all') adds no scope, so a stray value
  // can never reach the filter string.
  if (/^\d+$/.test(session)) filter += ` && session_id = ${session}`
  if (sourceFields.length > 0) {
    const fields = sourceFields.map((f) => `source_field = "${f}"`).join(' || ')
    filter += ` && (${fields})`
  }
  return filter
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
      const res = await pb.collection('bunk_requests').getList(1, 1, {
        fields: 'id',
        filter: staffCorrectionFilter(year, session, sourceFields),
        skipTotal: false,
      })
      return res.totalItems
    },
    enabled: enabled && year > 0,
    ...userDataOptions,
  })
  return { count: query.isError ? undefined : query.data, isError: query.isError }
}
