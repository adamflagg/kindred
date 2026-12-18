/**
 * The filter options to send for the compare year.
 *
 * A picked session's cm_id belongs to the primary year; CampMinder reuses ids across years and
 * gives a renamed session a new one. Map the picked session onto the compare year's list through
 * the session lineage map; with no match keep the original id (reads zeros, as before) rather
 * than silently widening the scope.
 *
 * `ready` is false while a picked session waits for the lineage map or for the compare year's own
 * session list (none yet, or the previously asked year's kept while it loads), and when the map
 * failed: the caller holds its compare query (year 0) rather than send an unmapped id. With nothing
 * picked there is nothing to map. `pairingError` is the map's error when it held a picked session;
 * the page shows it as its "session pairing" load error with Try again (`retryPairing`).
 */
import { useCallback, useMemo } from 'react'
import { useMetricsSessions } from './useMetricsSessions'
import { useSessionLineages } from './useSessionLineages'
import { matchSessionInYear } from '../utils/resolveSessionForYear'

export function useCompareYearFilter<T extends { sessionCmId?: number | undefined }>(
  primaryYear: number,
  compareYear: number | null,
  options: T | undefined
): {
  options: T | undefined
  ready: boolean
  pairingError: Error | null
  retryPairing: () => void
} {
  const compareList = useMetricsSessions(compareYear ?? 0)
  const compareSessions = compareList.data
  const lineages = useSessionLineages()
  const pickedId = options?.sessionCmId
  const map = lineages.data
  const listPending =
    compareList.data === undefined ? !compareList.isError : compareList.isPlaceholderData
  const needsMap = pickedId !== undefined && compareYear !== null
  const waiting = needsMap && (!map || listPending)
  const pairingError = needsMap && !map ? (lineages.error ?? null) : null
  const { refetch } = lineages
  const retryPairing = useCallback(() => void refetch(), [refetch])

  const mappedOptions = useMemo(() => {
    if (!options || pickedId === undefined || !compareYear || !map) return options
    const mapped = matchSessionInYear(
      compareSessions ?? [],
      map,
      primaryYear,
      pickedId,
      compareYear
    )
    return mapped === null || mapped === pickedId ? options : { ...options, sessionCmId: mapped }
  }, [options, pickedId, compareYear, primaryYear, compareSessions, map])

  return { options: mappedOptions, ready: !waiting, pairingError, retryPairing }
}
