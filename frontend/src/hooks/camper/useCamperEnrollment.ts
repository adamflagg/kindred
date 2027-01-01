/**
 * Hook for fetching camper enrollment data
 * Queries attendees with enrollment status and builds Camper objects
 */

import { useQuery } from '@tanstack/react-query'
import { pb } from '../../lib/pocketbase'
import {
  buildSummerSessionTypeFilter,
  buildCamperDetailSessionTypeFilter,
  isSummerCampSessionType,
} from '../../utils/sessionTypePredicates'
import { queryKeys } from '../../utils/queryKeys'
import { normalizeGender } from '../../utils/genderUtils'
import { schoolOf } from '../../utils/typedSchool'

import { sortEnrolledFirst } from '../../utils/enrollmentSort'
import { RUNNING_FILTER } from '../../utils/cancelled'
import { filterEnrollmentsByStatus } from '../../utils/enrollmentFilter'
import type { Camper } from '../../types/app-types'
import type {
  AttendeesResponse,
  BunkAssignmentsResponse,
  BunksResponse,
  CampSessionsResponse,
  PersonsResponse,
} from '../../types/pocketbase-types'

interface AttendeeExpand {
  person?: PersonsResponse
  session?: CampSessionsResponse
}

interface AssignmentExpand {
  person?: PersonsResponse
  session?: CampSessionsResponse
  bunk?: BunksResponse
}

export interface UseCamperEnrollmentResult {
  /** Only actually enrolled campers (status === 'enrolled') */
  enrolledCampers: Camper[]
  /** All attendees including non-enrolled (for fallback display) */
  allAttendees: Camper[]
  isLoading: boolean
  /** Set only when there is nothing to show; a later refresh that fails keeps what is on screen. */
  error: Error | null
  /** The last refresh failed; what was read before stays on screen. */
  refreshFailed: boolean
  refetch: () => unknown
}

export function useCamperEnrollment(
  personCmId: number | null,
  currentYear: number
): UseCamperEnrollmentResult {
  const isValidPersonId = !!personCmId && !isNaN(personCmId)

  const { data, isLoading, error, isLoadingError, isRefetchError, refetch } = useQuery({
    queryKey: queryKeys.enrolledCampers(personCmId ?? 0, currentYear),
    queryFn: async () => {
      if (!personCmId) throw new Error('Invalid person ID')

      // Query attendees — source of truth for enrollment. Teen programs
      // (scit/tli) are included so a teen-only camper's page loads.
      const attendeeTypeFilter = buildCamperDetailSessionTypeFilter()
      const filter = `person_id = ${personCmId} && year = ${currentYear} && retired_at = "" && (${attendeeTypeFilter}) && session.${RUNNING_FILTER}`

      const attendees = await pb.collection<AttendeesResponse>('attendees').getFullList({
        filter,
        expand: 'person,session',
      })

      if (attendees.length === 0) {
        return { allCampers: [] }
      }

      // Person data is now expanded in attendees, get from first attendee
      const person = (attendees[0]?.expand as AttendeeExpand | undefined)?.person
      if (!person) {
        throw new Error(`Person with CampMinder ID ${personCmId} not found`)
      }

      // Load this person's assignments for valid *summer* session types only.
      // Teens have no bunk; restricting to summer also prevents family-camp bunks
      // (which sync but are out-of-scope for summer views) from leaking onto a
      // summer attendee row via the AG fallback below.
      const assignmentTypeFilter = buildSummerSessionTypeFilter()
      const assignmentFilter = `person.cm_id = ${personCmId} && year = ${currentYear} && (${assignmentTypeFilter}) && session.${RUNNING_FILTER}`
      const personAssignments = await pb
        .collection<BunkAssignmentsResponse>('bunk_assignments')
        .getFullList({
          filter: assignmentFilter,
          expand: 'person,session,bunk',
        })

      // Number of this person's current-year attendee rows that are actual
      // summer-camp sessions (main/embedded/ag/quest) — as opposed to teen or
      // family rows, which now also come back from the attendees query
      // (#2149) but were never part of what the AG fallback below was
      // guarding against. Using this instead of `attendees.length` keeps the
      // fallback firing for an AG camper who also attends family camp, while
      // still refusing to fire for an AG camper enrolled in a second summer
      // session (where a bunk really should show as unassigned, not borrowed).
      const summerAttendeeCount = attendees.filter((a) =>
        isSummerCampSessionType((a.expand as AttendeeExpand | undefined)?.session?.session_type)
      ).length

      // Transform attendees to campers
      const allCampers = attendees.map((attendee) => {
        const expand = attendee.expand as AttendeeExpand | undefined
        const expandedSession = expand?.session
        const expandedPerson = expand?.person ?? person

        // Find assignment for this attendee's session
        // First try exact session match (for regular campers)

        let assignment = personAssignments.find(
          (a) =>
            (a.expand as AssignmentExpand | undefined)?.session?.cm_id === expandedSession?.cm_id
        )

        // Fallback: AG campers' bunks live under the parent main session, so
        // an exact session_cm_id match won't exist. Restrict to AG attendees
        // with no OTHER SUMMER attendee — a non-AG attendee whose bunk doesn't
        // match exactly should show no bunk, not borrow another session's.
        // Gate on summerAttendeeCount rather than attendees.length: a family
        // (or teen) row alongside the AG row must not suppress the fallback
        // (#2149) — it's still the camper's only summer session.
        if (
          !assignment &&
          personAssignments.length > 0 &&
          summerAttendeeCount === 1 &&
          expandedSession?.session_type === 'ag'
        ) {
          assignment = personAssignments.find((a) =>
            isSummerCampSessionType(
              (a.expand as AssignmentExpand | undefined)?.session?.session_type ?? ''
            )
          )
        }

        const assignedBunk = (assignment?.expand as AssignmentExpand | undefined)?.bunk

        const displayName = `${expandedPerson.first_name} ${expandedPerson.last_name}`.trim() || ''
        const gender = normalizeGender(expandedPerson.gender)

        return {
          id: `${attendee.person_id}:${expandedSession?.cm_id ?? 0}`,
          attendee_id: attendee.id,
          attendee_status: attendee.status,
          name: displayName,
          first_name: expandedPerson.first_name,
          last_name: expandedPerson.last_name,
          preferred_name: expandedPerson.preferred_name,
          age: expandedPerson.age,
          birthdate: expandedPerson.birthdate,
          grade: expandedPerson.grade,
          grade_name: expandedPerson.grade_name,
          gender,
          session_cm_id: expandedSession?.cm_id ?? 0,
          ...(assignedBunk?.cm_id !== undefined && { assigned_bunk_cm_id: assignedBunk.cm_id }),
          assigned_bunk: assignedBunk?.id ?? '',
          person_cm_id: expandedPerson.cm_id,
          created: attendee.created || new Date().toISOString(),
          updated: attendee.updated || new Date().toISOString(),
          years_at_camp: expandedPerson.years_at_camp || 0,
          school: schoolOf(expandedPerson),
          pronouns: expandedPerson.gender_pronoun_name || '',
          email: '',
          tags: [],
          gender_identity_id: expandedPerson.gender_identity_id,
          gender_identity_name: expandedPerson.gender_identity_name,
          gender_identity_write_in: expandedPerson.gender_identity_write_in,
          gender_pronoun_id: expandedPerson.gender_pronoun_id,
          gender_pronoun_name: expandedPerson.gender_pronoun_name,
          gender_pronoun_write_in: expandedPerson.gender_pronoun_write_in,
          household_id: expandedPerson.household_id,
          expand: {
            session: expandedSession ?? null,
            assigned_bunk: assignedBunk ?? null,
          },
        } satisfies Camper
      })

      // Sort: enrolled first, then by session type priority
      allCampers.sort((a, b) => {
        const aType = (a.expand.session as { session_type?: string } | undefined)?.session_type
        const bType = (b.expand.session as { session_type?: string } | undefined)?.session_type
        return sortEnrolledFirst(a.attendee_status, aType, b.attendee_status, bType)
      })

      return { allCampers }
    },
    enabled: isValidPersonId,
  })

  const allAttendees = data?.allCampers ?? []
  const { enrolled } = filterEnrollmentsByStatus(allAttendees, (c) => c.attendee_status)

  return {
    enrolledCampers: enrolled,
    allAttendees,
    isLoading,
    error: isLoadingError ? error : null,
    refreshFailed: isRefetchError,
    refetch,
  }
}
