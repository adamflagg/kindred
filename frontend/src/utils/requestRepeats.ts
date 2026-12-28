/**
 * A camper asked for twice. The answer comes from everything stored: a list on screen holds only what its filters let
 * through, and the Requests tab opens on Pending alone, so it can't see the approved request a pick repeats.
 */
import { liveRequestsFilter } from '../hooks/session/pendingRequests'
import { pb } from '../lib/pocketbase'
import type {
  BunkRequestsRequestTypeOptions,
  BunkRequestsResponse,
} from '../types/pocketbase-types'

/** One that counts is named before one that waits, and a declined one last. */
const STATUS_ORDER = ['resolved', 'pending', 'declined']

export async function findRepeatedRequest(wanted: {
  /** The request being edited, which is no repeat of itself. Left out for a new one. */
  requestId?: string
  requesterId: number
  requesteeId: number | null | undefined
  type: BunkRequestsRequestTypeOptions
  sessionId: number
  year: number
}): Promise<BunkRequestsResponse | undefined> {
  const { requestId, requesterId, requesteeId, type, sessionId, year } = wanted
  // With no camper named (an age preference, or a cleared pick) there is nobody to ask for twice.
  if (!requesteeId) return undefined
  const same = await pb.collection<BunkRequestsResponse>('bunk_requests').getFullList({
    filter:
      liveRequestsFilter([sessionId], year) +
      ` && requester_id = ${requesterId} && requestee_id = ${requesteeId} && request_type = '${type}'`,
  })
  return same
    .filter((request) => request.id !== requestId)
    .toSorted((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status))[0]
}

/**
 * What to say when a save failed. The database keeps one request per camper, person, kind and source, and also counts
 * one that was merged into another, which no list shows; its own answer names no reason.
 */
export function saveRefusedWords(error: unknown, otherwise: string): string {
  const fields =
    (error as { response?: { data?: Record<string, { code?: string } | undefined> } } | undefined)
      ?.response?.data ?? {}
  return Object.values(fields).some((field) => field?.code === 'validation_not_unique')
    ? 'Not saved: this camper already has the same request from the same source. It may have been merged into another one.'
    : otherwise
}
