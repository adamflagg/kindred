import { useQuery } from '@tanstack/react-query'
import { useAuth } from '../contexts/AuthContext'
import { useYear } from './useCurrentYear'
import { useScenario } from './useScenario'
import { useApiWithAuth } from './useApiWithAuth'
import type { SatisfactionResponse } from '../types/satisfaction'
import { ApiError } from '../services/apiError'
import { queryKeys } from '../utils/queryKeys'
import { scenarioIdForSession } from '../utils/sessionScenario'

/** How long the marks count as fresh: the social graph's staleness. */
export const MARKS_FRESHNESS = { staleTime: 30 * 1000, gcTime: 10 * 60 * 1000 } as const

/** One read of `/api/satisfaction`, for a caller that names its own scenario (the cabin rosters in the PDF). */
export async function fetchSessionSatisfaction(
  fetchWithAuth: (url: string) => Promise<Response>,
  sessionCmId: number,
  year: number,
  scenarioId: string | null | undefined
): Promise<SatisfactionResponse> {
  const params = new URLSearchParams({ session: String(sessionCmId), year: String(year) })
  if (scenarioId) params.set('scenario', scenarioId)
  const response = await fetchWithAuth(`/api/satisfaction?${params}`)
  if (!response.ok) {
    throw new ApiError(`/api/satisfaction failed: ${response.status}`, response.status)
  }
  return (await response.json()) as SatisfactionResponse
}

/**
 * `/api/satisfaction` for one session: the single source of truth for "is
 * request X satisfied?". Keyed by session, year and the active scenario.
 *
 * BunkRequestProvider and the full camper page both read it through this
 * hook, so they share one cache entry and one set of invalidations
 * (`queryKeys.satisfactionPrefix()`). Pass `enabled: false` where the result
 * would not be shown.
 *
 * `year` defaults to the app's global year. The full camper page passes its
 * `?year=` year: CampMinder reuses session ids across years, so asking for
 * another year's session under the global year returns the current year's
 * result for that id. The active scenario is a draft of the global year and of
 * one session, so it applies only there; any other year or session reads
 * production. For an all-gender session, `agParentCmId` names the main session
 * whose scenario holds its cabins. `scenarioId` names the scenario outright
 * (null: production), whatever is active.
 */
export function useSessionSatisfaction(
  sessionCmId: number,
  {
    enabled = true,
    year,
    agParentCmId,
    scenarioId: named,
  }: {
    enabled?: boolean
    year?: number
    agParentCmId?: number | undefined
    scenarioId?: string | null
  } = {}
) {
  const appYear = useYear()
  const currentYear = year ?? appYear
  const { user, isLoading: isAuthLoading } = useAuth()
  const { currentScenario } = useScenario()
  const { fetchWithAuth } = useApiWithAuth()
  const active =
    currentYear === appYear
      ? scenarioIdForSession(currentScenario, sessionCmId, agParentCmId)
      : null
  const scenarioId = named === undefined ? active : named

  return useQuery<SatisfactionResponse>({
    queryKey: queryKeys.satisfaction(sessionCmId, currentYear, scenarioId),
    queryFn: () => fetchSessionSatisfaction(fetchWithAuth, sessionCmId, currentYear, scenarioId),
    ...MARKS_FRESHNESS,
    enabled: enabled && !!user && !isAuthLoading && sessionCmId > 0,
  })
}
