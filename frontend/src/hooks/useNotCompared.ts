/**
 * What two seasons beside each other leave out of a page's view, because camp cancelled the session in one of them
 * (`GET /api/metrics/not-compared`): the facts of the page's note (`utils/notCompared.ts`). Forecast, Today, Velocity,
 * Day 1 and Trends carry it in their own answer and never ask this.
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { ApiError } from '../services/apiError'
import type { ApiSeasonsNotCompared } from '../types/api-types'
import { sendPick } from '../utils/analyticsPick'
import { queryKeys, syncDataOptions } from '../utils/queryKeys'
import { useApiWithAuth } from './useApiWithAuth'
import type { MetricsFilterOptions } from './useMetrics'

/** `compareYear` null: nothing is compared, and nothing is asked. */
export function useNotCompared(
  year: number,
  compareYear: number | null,
  options?: MetricsFilterOptions
) {
  const { fetchWithAuth, isAuthLoading } = useApiWithAuth()
  return useQuery({
    queryKey: queryKeys.notCompared(
      year,
      compareYear ?? 0,
      options?.sessionTypes,
      options?.sessionCmId,
      options?.duration
    ),
    queryFn: async (): Promise<ApiSeasonsNotCompared> => {
      const params = new URLSearchParams({ year: String(year), compare_year: String(compareYear) })
      if (options?.sessionTypes) params.set('session_types', options.sessionTypes)
      sendPick(params, options ?? {})
      const response = await fetchWithAuth(`/api/metrics/not-compared?${params.toString()}`)
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as { detail?: string }
        throw new ApiError(body.detail ?? 'Failed to fetch what is not compared', response.status)
      }
      return (await response.json()) as ApiSeasonsNotCompared
    },
    enabled: year > 0 && compareYear !== null && !isAuthLoading,
    placeholderData: keepPreviousData,
    ...syncDataOptions,
  })
}

/** One read of the page, as its component uses it. */
interface Read<T> {
  data: T | undefined
  error: Error | null
  isLoading: boolean
  isFetched: boolean
  isPlaceholderData: boolean
  refetch: () => unknown
}

/** The fields by which the other season's answer says there is no comparison, whatever was cancelled. */
interface ComparedFields {
  prior_basis?: string | null | undefined
  length_not_run?: boolean | null | undefined
}

const comparesNothing = (comparison: ComparedFields | undefined) =>
  comparison?.prior_basis === 'unavailable' || comparison?.length_not_run === true

/** Whether this season has to be read a second time, without what the other one cancelled. */
export const leavesOutHere = (
  told: Pick<Read<ApiSeasonsNotCompared>, 'data'>,
  comparison: { data: ComparedFields | undefined } | null
): boolean =>
  (told.data?.this_year?.length ?? 0) > 0 &&
  !told.data?.nothing_left &&
  !comparesNothing(comparison?.data)

/**
 * The two seasons of a page with Compare on, both without what either one cancelled. `beside` is this season's second
 * read (`leavesOutHere`). Until it is known what was cancelled, and that read is in, this season stands whole and alone:
 * a total is never set against one that counts other sessions.
 */
export function pairSeasons<T extends ComparedFields>({
  whole,
  beside,
  comparison,
  told,
}: {
  whole: Read<T>
  beside: Read<T>
  /** Null with Compare off. */
  comparison: Read<T> | null
  /** Null on Today, which leaves it out of the change alone and says so itself. */
  told: Read<ApiSeasonsNotCompared> | null
}): {
  primary: Read<T>
  comparison: Read<T> | null
  isComparing: boolean
  /** What both years leave out, for the note. */
  notCompared: ApiSeasonsNotCompared | null
  /** This season's answer with everything in it, for the note's "With it, 2025 has 1,100 campers". */
  whole: T | undefined
} {
  const alone = { primary: whole, notCompared: null, whole: whole.data }
  if (comparison === null || told === null)
    return { ...alone, comparison, isComparing: comparison !== null }
  const second = leavesOutHere(told, comparison)
  const blocking =
    told.data === undefined ? told : second && beside.data === undefined ? beside : null
  if (blocking !== null)
    return {
      ...alone,
      comparison: {
        ...blocking,
        data: undefined,
        isLoading: blocking.error === null,
        isPlaceholderData: false,
      },
      isComparing: true,
    }
  return {
    primary: second ? beside : whole,
    comparison: {
      data: comparison.data,
      error: comparison.error ?? told.error,
      isLoading: comparison.isLoading,
      isFetched: comparison.isFetched,
      isPlaceholderData: comparison.isPlaceholderData || told.isPlaceholderData,
      refetch: () => Promise.all([comparison.refetch(), ...(told.error ? [told.refetch()] : [])]),
    },
    isComparing: true,
    // A length whose only session was cancelled also reads as not run: what was cancelled says more
    notCompared:
      comparesNothing(comparison.data) && !told.data?.nothing_left ? null : (told.data ?? null),
    whole: whole.data,
  }
}
