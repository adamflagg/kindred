/**
 * Hook to fetch sessions for the metrics session dropdown.
 *
 * Returns main, embedded, quest, scit, and tli sessions for a given year,
 * sorted by start_date. Teen sessions (scit/tli) are window-gated so only
 * those overlapping the summer main-session window reach the picker.
 */

import { useQuery, keepPreviousData } from '@tanstack/react-query'
import { queryKeys, syncDataOptions } from '../utils/queryKeys'
import { pb } from '../lib/pocketbase'
import { RUNNING_FILTER, runningOnly } from '../utils/cancelled'
import { sortSessionsByDate } from '../utils/sessionUtils'
import { useAuth } from '../contexts/AuthContext'
import {
  getSummerWindow,
  isSummerTeenSession,
  TEEN_PROGRAM_TYPES,
} from '../utils/sessionTypePredicates'

export interface MetricsSession {
  cm_id: number
  /**
   * The season it belongs to, which `pickedSessionName` names it by: while another season loads, this list is still the
   * last one's. Optional so a hand-built session reads as CampMinder has it.
   */
  year?: number
  name: string
  session_type: 'main' | 'embedded' | 'quest' | 'scit' | 'tli'
  start_date: string
  end_date: string
  /**
   * '' while CampMinder still returns the session (PERSON-RETIRE). Kept, not filtered: this list also maps a picked
   * session onto another year and orders Session Flow, which are history. The picker groups in
   * MetricsSessionContext hide a retired one. Optional so a hand-built session reads live.
   */
  retired_at?: string
}

/**
 * Fetch sessions available for the metrics session dropdown.
 *
 * Returns main, embedded, quest, scit, and tli session types (not ag, family,
 * etc.) since those are the summer camp sessions for metrics analysis. Teen
 * sessions (scit/tli) are window-gated against the summer main-session window
 * so off-season teen programs never appear in the picker.
 */
export function useMetricsSessions(year: number) {
  const { isLoading } = useAuth()

  return useQuery({
    queryKey: queryKeys.metricsSessions(year),
    queryFn: async (): Promise<MetricsSession[]> => {
      const sessions = await pb.collection('camp_sessions').getFullList({
        filter: `year = ${year} && (${RUNNING_FILTER} || session_type = "main") && (session_type = "main" || session_type = "embedded" || session_type = "quest" || session_type = "scit" || session_type = "tli")`,
        sort: 'start_date',
      })

      const mapped = runningOnly(sessions).map((s) => ({
        cm_id: s.cm_id,
        year: s.year,
        name: s.name,
        session_type: s.session_type as 'main' | 'embedded' | 'quest' | 'scit' | 'tli',
        start_date: s.start_date,
        end_date: s.end_date,
        // A read can leave the field out (an older record, a trimmed fixture): that reads live.
        retired_at: (s.retired_at as string | undefined) ?? '',
      }))

      // Gate teen sessions to only those overlapping the summer main-session window.
      // Non-teen sessions pass through unchanged. A cancelled main session still dates the summer.
      const window = getSummerWindow(sessions)
      const gated = mapped.filter(
        (s) =>
          !TEEN_PROGRAM_TYPES.includes(s.session_type as (typeof TEEN_PROGRAM_TYPES)[number]) ||
          isSummerTeenSession(s, window)
      )
      return sortSessionsByDate(gated)
    },
    enabled: year > 0 && !isLoading,
    placeholderData: keepPreviousData,
    // Sessions rarely change - use sync data options for long cache
    ...syncDataOptions,
  })
}
