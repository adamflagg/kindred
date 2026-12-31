import { useMemo } from 'react'
import { buildSessionDateLookup } from '../utils/sessionUtils'
import { useMetricsSessions } from './useMetricsSessions'

/**
 * A season's own session list, for a page that lists that season's sessions in the order it ran them. Another season's
 * dates put a session it did not run out of place, so a page waits for `isLoading`, dims while `busy`, and with `failed`
 * (no list at all: the sessions stand by name) it draws `SessionDatesFailed`. A list asked again after it failed is
 * `busy`, not `isLoading`, so Try again leaves the page up (as `failedReads` does for a compare year).
 */
export function useSessionOrder(year: number) {
  const { data, isLoading, isFetched, isPlaceholderData, isError, refetch } =
    useMetricsSessions(year)
  const dateLookup = useMemo(() => buildSessionDateLookup(data ?? []), [data])
  const askingAgain = isLoading && isFetched
  return {
    sessions: data,
    dateLookup,
    isLoading: isLoading && !askingAgain,
    /** Another season's list stands in for this one, or a failed list is asked again. */
    busy: isPlaceholderData || askingAgain,
    failed: (isError && !data) || askingAgain,
    refetch,
  }
}

export type SessionOrder = ReturnType<typeof useSessionOrder>
