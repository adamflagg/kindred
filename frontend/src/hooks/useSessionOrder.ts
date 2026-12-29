import { useMemo } from 'react'
import { buildSessionDateLookup } from '../utils/sessionUtils'
import { useMetricsSessions } from './useMetricsSessions'

/**
 * A season's own session list, for a page that lists that season's sessions in the order it ran them. Another season's
 * dates put a session it did not run out of place, so a page waits for `isLoading` and `isPlaceholderData`, and with
 * `failed` (no list at all: the sessions stand by name) it draws `SessionDatesFailed`.
 */
export function useSessionOrder(year: number) {
  const { data, isLoading, isPlaceholderData, isError, refetch } = useMetricsSessions(year)
  const dateLookup = useMemo(() => buildSessionDateLookup(data ?? []), [data])
  return {
    sessions: data,
    dateLookup,
    isLoading,
    isPlaceholderData,
    failed: isError && !data,
    refetch,
  }
}

export type SessionOrder = ReturnType<typeof useSessionOrder>
