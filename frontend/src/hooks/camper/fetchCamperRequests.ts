import { pb } from '../../lib/pocketbase'
import type { BunkRequestsResponse } from '../../types/pocketbase-types'
import { NOT_MERGED_AWAY } from '../../utils/bunkRequestFilters'
import { isCancelled } from '../../utils/cancelled'

interface MarkedSession {
  cm_id: number
  cancelled_at: string
}

const readBoth = <T>(personCmId: number, year: number, status = '') =>
  Promise.all([
    pb.collection<T>('bunk_requests').getFullList({
      filter: `requester_id = ${personCmId} && year = ${year}${status} && ${NOT_MERGED_AWAY}`,
      sort: '-is_first_requested,request_type',
    }),
    pb.collection('camp_sessions').getFullList<MarkedSession>({
      filter: `year = ${year}`,
      fields: 'cm_id,cancelled_at',
    }),
  ])

function ofRunning<T extends { session_id: number }>(requests: T[], sessions: MarkedSession[]) {
  const cancelled = new Set(sessions.filter((s) => isCancelled(s.cancelled_at)).map((s) => s.cm_id))
  return requests.filter((request) => !cancelled.has(request.session_id))
}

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
  const status = resolvedOnly ? ' && status = "resolved"' : ''
  const [requests, sessions] = await readBoth<T>(personCmId, year, status)
  return ofRunning(requests, sessions)
}

/** The same, and whether the camper asked only for a cancelled session: then "no requests on file" is not true. */
export async function readCamperRequests<T extends { session_id: number } = BunkRequestsResponse>(
  personCmId: number,
  year: number
): Promise<{ requests: T[]; onlyForCancelled: boolean }> {
  const [all, sessions] = await readBoth<T>(personCmId, year)
  const requests = ofRunning(all, sessions)
  return { requests, onlyForCancelled: requests.length === 0 && all.length > 0 }
}
