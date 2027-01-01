import { useQuery } from '@tanstack/react-query'
import { pb } from '../lib/pocketbase'
import type {
  AttendeesResponse,
  CampSessionsResponse,
  PersonsResponse,
} from '../types/pocketbase-types'
import { queryKeys } from '../utils/queryKeys'
import { RUNNING_FILTER } from '../utils/cancelled'

interface ExpandedAttendee {
  person?: PersonsResponse
  session?: Pick<CampSessionsResponse, 'cm_id' | 'start_date'>
}

/**
 * An enrolled person, plus the start date of the session they were fetched
 * for — the picker reads a prior year's age at it (owner ruling 2026-09-24,
 * see utils/displayAge.ts) — and that session's own CampMinder id, which is
 * an all-gender session's for its campers. Still assignable to `PersonsResponse`.
 */
export type SessionCamperPerson = PersonsResponse & {
  session_start_date?: string
  session_cm_id?: number
}

/**
 * Fetches enrolled camper persons for a given session and year, those in its
 * all-gender cabins too: CampMinder keeps them in a session of their own under
 * this one, and the Requests tab lists their requests with it.
 * Returns SessionCamperPerson[] — the canonical shape for this queryKey.
 */
export function useSessionCamperPersons(
  sessionId: number,
  year: number,
  options?: { enabled?: boolean }
) {
  return useQuery<SessionCamperPerson[]>({
    queryKey: queryKeys.sessionCampers(sessionId, year),
    queryFn: async () => {
      const attendees = await pb.collection<AttendeesResponse>('attendees').getFullList({
        filter: `(session.cm_id = ${sessionId} || (session.parent_id = ${sessionId} && session.session_type = "ag")) && session.${RUNNING_FILTER} && year = ${year} && status = "enrolled" && retired_at = ""`,
        expand: 'person,session',
      })

      // Once each: a camper enrolled in both stands in the session asked for.
      const campers = new Map<number, SessionCamperPerson>()
      for (const attendee of attendees) {
        const { person, session } = (attendee.expand ?? {}) as ExpandedAttendee
        if (!person || (campers.has(person.cm_id) && session?.cm_id !== sessionId)) continue
        campers.set(person.cm_id, {
          ...person,
          ...(session?.start_date && { session_start_date: session.start_date }),
          ...(session?.cm_id && { session_cm_id: session.cm_id }),
        })
      }
      return [...campers.values()]
    },
    ...(options?.enabled !== undefined && { enabled: options.enabled }),
  })
}
