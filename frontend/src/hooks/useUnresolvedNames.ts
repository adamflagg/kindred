/**
 * The typed cabin names Kindred does not know: those of the season picked in the header and of
 * the season before it (owner ruling 2026-12-26, kindred#2762). The Setup page puts their number
 * on the tab, and `UnresolvedAliasQueue` lists them.
 */
import { useQuery } from '@tanstack/react-query'

import { listUnresolvedAliasIssues } from '../services/lodgingCrud'
import { queryKeys, userDataOptions } from '../utils/queryKeys'
import { useYear } from './useCurrentYear'

export function useUnresolvedNames() {
  const season = useYear()
  return useQuery({
    queryKey: queryKeys.lodgingIngestIssues(season),
    ...userDataOptions,
    queryFn: () => listUnresolvedAliasIssues(season),
    // The season is 0 until the backend supplies it, and PocketBase answers `year = 0` with a
    // successful `200 []`: without this gate a cold load reads as nothing to resolve.
    enabled: season > 0,
  })
}
