/**
 * The Units query, shared by the units table, the aliases panel's unit
 * picker, and the unresolved-alias queue's mapping picker. Before
 * kindred#1896 each declared this inline, three times over, each with its
 * own `?? []` coercion — callers now read `.items` instead of `.data ?? []`,
 * so that coercion lives here once.
 */
import { useQuery } from '@tanstack/react-query'

import { listLodgingUnits } from '../services/lodgingCrud'
import type { LodgingUnitRecord } from '../types/lodging'
import { queryKeys, userDataOptions } from '../utils/queryKeys'
import { useYear } from './useCurrentYear'

export interface UseLodgingUnitsResult {
  /**
   * `undefined` until the query settles, exactly like the raw TanStack
   * result — deliberately NOT coerced. `LodgingUnitsPanel.tsx` passes this
   * straight to `QueryGuard`, whose empty-vs-loading branch keys on `!data`;
   * coercing it here would make that check always false and silently kill
   * the loading state. Use `.items` below at render sites, never here.
   */
  data: LodgingUnitRecord[] | undefined
  /** `.data ?? []` — the coercion every call site used to do for itself. */
  items: LodgingUnitRecord[]
  isLoading: boolean
  isSuccess: boolean
  isError: boolean
  error: Error | null
  refetch: () => void
}

export interface UseLodgingUnitsOptions {
  /**
   * ANDed with the year-readiness gate below, never a replacement for it —
   * see the comment on that gate. Defaults to `true` (always-on), which is
   * what `LodgingUnitsPanel` and `UnresolvedAliasQueue` want: they read the
   * unit list unconditionally. `LodgingAliasesPanel` is the one consumer
   * that only needs it while its own editor is open (kindred#2154).
   */
  enabled?: boolean
  /** Another season's units than the one picked in the header. */
  year?: number
}

export function useLodgingUnits(options: UseLodgingUnitsOptions = {}): UseLodgingUnitsResult {
  const pickedYear = useYear()
  const { enabled = true, year = pickedYear } = options

  const query = useQuery({
    queryKey: queryKeys.lodgingUnits(year),
    ...userDataOptions,
    queryFn: () => listLodgingUnits(year),
    // CurrentYearContext returns the literal 0 until the backend supplies the
    // configured year, and PocketBase answers `year = 0` with a successful
    // `200 []` rather than an error — without this gate a cold load renders a
    // false empty state. The caller-supplied `enabled` is ANDed on top, never
    // in place of it.
    enabled: enabled && year > 0,
  })

  return {
    data: query.data,
    items: query.data ?? [],
    isLoading: query.isLoading,
    isSuccess: query.isSuccess,
    isError: query.isError,
    error: query.error,
    refetch: () => void query.refetch(),
  }
}
