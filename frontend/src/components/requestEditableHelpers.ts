import type { BunkRequestsResponse, PersonsResponse } from '../types/pocketbase-types'

/** Which way an age preference goes, as staff read it wherever a request is named. */
export function ageWishText(target: string | undefined): string {
  if (target === 'older') return 'Prefers older'
  if (target === 'younger') return 'Prefers younger'
  return 'Older or younger not chosen'
}

/** The camper or age preference a request asks for, as staff read it. Null when it names none. */
export function requestTargetText(
  request: {
    requestType: string
    requesteeId?: number | null | undefined
    requestedPersonName?: string | undefined
    agePreferenceTarget?: string | undefined
  },
  personMap?: Map<number, PersonsResponse>
): string | null {
  if (request.requestType === 'age_preference') {
    return request.agePreferenceTarget ? ageWishText(request.agePreferenceTarget) : null
  }
  const id = request.requesteeId
  if (id && id > 0) {
    const person = personMap?.get(id)
    return person ? `${person.first_name} ${person.last_name}` : `Person ${id}`
  }
  return request.requestedPersonName ? `${request.requestedPersonName} (unresolved)` : null
}

/**
 * In an all-gender cabin, seen from the session it belongs to. Nobody in another cabin can bunk with them, so a list
 * to pick from says so.
 */
export function inAllGenderCabin(person: { session_cm_id?: number }, sessionId: number): boolean {
  return person.session_cm_id !== undefined && person.session_cm_id !== sessionId
}

export type AgeAnswer = 'older' | 'younger'

/** An age request that says neither older nor younger: nothing can meet it until staff pick one. */
export function needsAgeAnswer(
  request: Pick<BunkRequestsResponse, 'request_type' | 'age_preference_target'>
): boolean {
  return (
    request.request_type === 'age_preference' &&
    request.age_preference_target !== 'older' &&
    request.age_preference_target !== 'younger'
  )
}

/** What Approve saves; with the answer, when it had to be asked for. */
export function computeApproval(age?: AgeAnswer): Partial<BunkRequestsResponse> {
  return { status: 'resolved', ...(age && { age_preference_target: age }) }
}

export function computeTypeUpdate(
  newType: BunkRequestsResponse['request_type']
): Partial<BunkRequestsResponse> {
  const updates: Partial<BunkRequestsResponse> = { request_type: newType }
  if (newType === 'age_preference') {
    // PocketBase requires null (not 0) to clear; 0 causes unique constraint violations.
    updates.requestee_id = null as unknown as number
  } else {
    updates.age_preference_target = ''
  }
  // #1028 — switching type invalidates prior resolution; the resolved state is now
  // stale because the target field has been cleared. Reset to pending so staff review.
  updates.status = 'pending'
  updates.confidence_score = 0
  return updates
}

export function computeTargetUpdate(updates: {
  requestee_id?: number | null
  age_preference_target?: string
}): Partial<BunkRequestsResponse> {
  const pbUpdates: Partial<BunkRequestsResponse> = {}
  if (updates.requestee_id !== undefined) {
    pbUpdates.requestee_id = updates.requestee_id as unknown as number
  }
  if (updates.age_preference_target !== undefined) {
    pbUpdates.age_preference_target = updates.age_preference_target
  }
  if (updates.requestee_id && updates.requestee_id > 0) {
    pbUpdates.status = 'resolved'
    pbUpdates.confidence_score = 1.0
  } else if (updates.requestee_id !== undefined && !updates.requestee_id) {
    // #997 — clearing requestee_id (null or 0) must demote back to pending
    pbUpdates.status = 'pending'
    pbUpdates.confidence_score = 0
  }
  return pbUpdates
}
