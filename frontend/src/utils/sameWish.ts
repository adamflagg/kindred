import type { BunkRequestsResponse } from '../types/pocketbase-types'

export interface Wish {
  /** The request the line stands for: the open one when it is among them. */
  request: BunkRequestsResponse
  /** Every request that asks for it, that one included. A family can ask on more than one form. */
  asked: BunkRequestsResponse[]
}

/**
 * What a request asks for, whichever session it is in. An age preference nobody answered is one wish too; a request for a
 * camper that names nobody is only ever the same as itself.
 */
function wishKey(request: BunkRequestsResponse): string {
  if (request.request_type === 'age_preference') return `age:${request.age_preference_target}`
  if (request.requestee_id > 0) return `${request.request_type}:${request.requestee_id}`
  const typed = request.requested_person_name.trim().toLowerCase()
  return `${request.request_type}:${typed ? `"${typed}"` : request.id}`
}

/** Each wish once, in the order given, however many requests ask for it. */
export function groupWishes(requests: BunkRequestsResponse[], openRequestId: string): Wish[] {
  return [...Map.groupBy(requests, wishKey).values()].map((asked) => ({
    request: (asked.find((r) => r.id === openRequestId) ?? asked[0]) as BunkRequestsResponse,
    asked,
  }))
}
