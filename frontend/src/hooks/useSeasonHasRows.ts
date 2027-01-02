/**
 * Does a season have any countable summer attendee rows?
 *
 * Analytics swaps every page body for its empty state while the answer is no (PR 4,
 * decision 41): after the Oct 26 rollover the new season has no sign-ups for weeks, and
 * every page would otherwise draw zeros under it.
 *
 * "Countable" is deliberately not "enrolled": a season whose families all cancelled still has
 * its Cancellations and Retention history, and a zero-enrolled gate would blank it. So the count
 * keeps every status except 1 (none) and 512 (incomplete). The sign-ups of a session CAMP
 * cancelled are in no figure, so they are not in this count either.
 *
 * Session types: the summer camp types only. Family Camp and adult weekends never fold
 * into summer metrics. Teen programs (scit, tli) are left out because they can run
 * off-season under the same year (Feb, Sep and Oct sessions exist), and one early
 * off-season sign-up would retire the empty state while every summer page still reads 0.
 * No real season has teen rows without camp rows, so nothing countable is lost.
 *
 * The count ignores the session filter on purpose: the empty state is a season fact.
 */

import { useQuery } from '@tanstack/react-query'
import { pb } from '../lib/pocketbase'
import { useAuth } from '../contexts/AuthContext'
import { RUNNING_FILTER } from '../utils/cancelled'
import { queryKeys, syncDataOptions } from '../utils/queryKeys'

const SUMMER_CAMP_TYPES = ['main', 'embedded', 'ag', 'quest'] as const

const typesOf = (field: string) => SUMMER_CAMP_TYPES.map((t) => `${field} = "${t}"`).join(' || ')

export function seasonRowsFilter(year: number): string {
  return `year = ${year} && status_id != 1 && status_id != 512 && retired_at = "" && session.${RUNNING_FILTER} && (${typesOf('session.session_type')})`
}

/** How many rows of `collection` match, without reading one. */
const count = async (collection: 'attendees' | 'camp_sessions', filter: string) =>
  (await pb.collection(collection).getList(1, 1, { fields: 'id', filter, skipTotal: false }))
    .totalItems

/** Whether camp cancelled every camp session of the season, which then never has a sign-up to show. */
async function cancelledWhole(year: number): Promise<boolean> {
  const camp = `year = ${year} && retired_at = "" && (${typesOf('session_type')})`
  const [cancelled, running] = await Promise.all([
    count('camp_sessions', `${camp} && cancelled_at != ""`),
    count('camp_sessions', `${camp} && ${RUNNING_FILTER}`),
  ])
  return cancelled > 0 && running === 0
}

export interface SeasonRows {
  /** undefined while the count loads or when it failed, so a caller never flashes the empty state. */
  hasRows: boolean | undefined
  /** With no rows: camp cancelled the whole season, so none are to come. */
  allCancelled: boolean
  isLoading: boolean
  /** The count failed: the caller shows an error, never the page or the empty state. */
  error: Error | null
  refetch: () => void
}

export function useSeasonHasRows(year: number): SeasonRows {
  const { isLoading: authLoading } = useAuth()

  const query = useQuery({
    queryKey: queryKeys.metricsSeasonRows(year),
    queryFn: async () => {
      const hasRows = (await count('attendees', seasonRowsFilter(year))) > 0
      return { hasRows, allCancelled: !hasRows && (await cancelledWhole(year)) }
    },
    enabled: year > 0 && !authLoading,
    // Attendees change with the nightly sync, like the session list beside it.
    ...syncDataOptions,
  })

  // Fail closed (ub:PR#3219:0, owner 2026-10-25): if the count errors, say so. Showing the pages would
  // put a normal-looking page over a check that never answered; the empty state would claim a season
  // is empty when it may not be. A season already found to have rows keeps its pages when only a later
  // recount fails (owner 2026-12-26: a failed refresh never takes the page away).
  return {
    hasRows: query.isError && !query.data?.hasRows ? undefined : query.data?.hasRows,
    allCancelled: query.data?.allCancelled ?? false,
    isLoading: query.isPending && query.fetchStatus !== 'idle',
    error: query.error,
    refetch: () => void query.refetch(),
  }
}
