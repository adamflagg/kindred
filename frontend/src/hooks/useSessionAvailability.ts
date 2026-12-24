import { useQuery, keepPreviousData } from '@tanstack/react-query'
import { useApiWithAuth } from './useApiWithAuth'
import { ApiError } from '../services/apiError'
import { queryKeys, syncDataOptions } from '../utils/queryKeys'

export interface WaitlistedPerson {
  person_id: number
  first_name: string
  last_name: string
  preferred_name?: string | null
  grade?: number | null
  position: number
}

/** How full a session's enrolled campers make its Max; `not_set` while staff have typed none. Never the bunk plan's. */
export type MaxStatus = 'not_set' | 'open' | 'limited' | 'full'

export interface Waiting {
  waitlisted: number
  waitlisted_by_grade: Record<number, number>
  waitlisted_persons: WaitlistedPerson[]
}

/** One gender's campers: its session has one Max and one status, so a gender has neither. */
interface GenderAvailability extends Waiting {
  enrolled: number
}

/** One group judged whole against its typed Max. */
export interface GroupAvailability extends Waiting {
  session_cm_id: number
  session_name: string
  min_grade: number | null
  max_grade: number | null
  enrolled: number
  max: number | null
  /** The ones with no Max, when only some of a session and its all-gender cabins have one. */
  max_missing?: string[] | null
  status: MaxStatus
}

export interface SessionAvailabilityData extends GroupAvailability {
  session_type: string
  sort_order: number
  /** How many of `enrolled` are in its all-gender cabins. */
  cabins_enrolled: number
  girls: GenderAvailability
  boys: GenderAvailability
}

export interface AGSessionAvailabilityData extends GroupAvailability {
  parent_session_name: string | null
}

export interface TeenSessionAvailabilityData extends GroupAvailability {
  session_type: string
}

export interface SessionAvailabilityResponse {
  sessions: SessionAvailabilityData[]
  ag_sessions: AGSessionAvailabilityData[]
  teen_sessions: TeenSessionAvailabilityData[]
  limited_threshold: number
}

export function useSessionAvailability(
  year: number,
  sessionTypes?: string,
  sessionCmId?: number,
  duration?: string
) {
  const { fetchWithAuth, isAuthLoading } = useApiWithAuth()

  return useQuery({
    queryKey: queryKeys.sessionAvailability(year, sessionTypes, sessionCmId, duration),
    queryFn: async (): Promise<SessionAvailabilityResponse> => {
      const params = new URLSearchParams({ year: String(year) })
      if (sessionTypes) params.set('session_types', sessionTypes)
      if (sessionCmId != null) params.set('session_cm_id', String(sessionCmId))
      if (duration) params.set('duration', duration)

      const response = await fetchWithAuth(`/api/metrics/session-availability?${params}`)
      if (!response.ok) {
        const error = await response.json().catch(() => ({}))
        throw new ApiError(error.detail ?? 'Failed to fetch session availability', response.status)
      }
      return response.json()
    },
    enabled: year > 0 && !isAuthLoading,
    placeholderData: keepPreviousData,
    ...syncDataOptions,
  })
}
