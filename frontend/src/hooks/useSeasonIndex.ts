/**
 * Every season's sessions with the lineage that links them (`utils/sessionForSeason.ts`).
 *
 * Two reads: the lineage map every season pairing uses, which carries no names, and the names, types
 * and parents, straight from `camp_sessions` as the board's own session list is read. An all-gender
 * cabin has no lineage, so only the second read knows it. Retired sessions are left out of both, and
 * cancelled ones of the second: their address answers as one that does not exist.
 *
 * Inherits the queryClient defaults, as `useSessionLineages` does and for its reason.
 */
import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { pb } from '../lib/pocketbase'
import { RUNNING_FILTER } from '../utils/cancelled'
import { queryKeys } from '../utils/queryKeys'
import { seasonIndex, type NamedSession, type SeasonIndexState } from '../utils/sessionForSeason'
import { useApiWithAuth } from './useApiWithAuth'
import { useSessionLineages } from './useSessionLineages'

export interface SeasonIndexRead {
  index: SeasonIndexState
  error: Error | null
  retry: () => void
}

export function useSeasonIndex(): SeasonIndexRead {
  const { isAuthLoading } = useApiWithAuth()
  const lineages = useSessionLineages()
  const names = useQuery({
    queryKey: queryKeys.campSessionsEverySeason(),
    queryFn: (): Promise<NamedSession[]> =>
      pb.collection<NamedSession>('camp_sessions').getFullList({
        filter: `retired_at = "" && ${RUNNING_FILTER}`,
        fields: 'year,cm_id,name,session_type,parent_id',
        sort: 'year,cm_id',
      }),
    enabled: !isAuthLoading,
  })

  const map = lineages.data
  const sessions = names.data
  const error = map && sessions ? null : (lineages.error ?? names.error)
  const index = useMemo<SeasonIndexState>(() => {
    if (map && sessions) return seasonIndex(map, sessions)
    return error ? 'failed' : 'loading'
  }, [map, sessions, error])

  return {
    index,
    error,
    retry: () => {
      if (!map) void lineages.refetch()
      if (!sessions) void names.refetch()
    },
  }
}
