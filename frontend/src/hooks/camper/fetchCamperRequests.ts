import { pb } from '../../lib/pocketbase'
import type { BunkRequestsResponse } from '../../types/pocketbase-types'
import { NOT_MERGED_AWAY } from '../../utils/bunkRequestFilters'
import { isCancelled } from '../../utils/cancelled'

/**
 * One camper's requests over the whole season, without those written for a session staff marked cancelled. A request
 * holds its session's CampMinder id and no relation, so its own filter can't ask for the mark. One whose session the
 * season does not have stays: nobody marked that.
 */
export async function fetchCamperRequests<T extends { session_id: number } = BunkRequestsResponse>(
  personCmId: number,
  year: number,
  { resolvedOnly = false } = {}
): Promise<T[]> {
  return (await readCamperRequests<T>(personCmId, year, { resolvedOnly })).requests
}

/** The same, and whether the camper asked only for a cancelled session: then "no requests on file" is not true. */
export async function readCamperRequests<T extends { session_id: number } = BunkRequestsResponse>(
  personCmId: number,
  year: number,
  { resolvedOnly = false } = {}
): Promise<{ requests: T[]; onlyForCancelled: boolean }> {
  const status = resolvedOnly ? ' && status = "resolved"' : ''
  const [all, sessions] = await Promise.all([
    pb.collection<T>('bunk_requests').getFullList({
      filter: `requester_id = ${personCmId} && year = ${year}${status} && ${NOT_MERGED_AWAY}`,
      sort: '-is_first_requested,request_type',
    }),
    pb.collection('camp_sessions').getFullList<{ cm_id: number; cancelled_at: string }>({
      filter: `year = ${year}`,
      fields: 'cm_id,cancelled_at',
    }),
  ])
  const cancelled = new Set(sessions.filter((s) => isCancelled(s.cancelled_at)).map((s) => s.cm_id))
  const requests = all.filter((request) => !cancelled.has(request.session_id))
  return { requests, onlyForCancelled: requests.length === 0 && all.length > 0 }
}
