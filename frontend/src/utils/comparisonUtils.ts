/**
 * Utility functions for year-over-year comparison mode.
 *
 * Used by ComparisonSummaryTable, GeoChanges, and page-level
 * comparison logic to merge two years' datasets and calculate deltas.
 */

import type { ApiTodayPriorPart } from '../types/api-types'

export interface ComparisonMergedItem {
  name: string
  /** Set when compare year had a different display name (matched by matchKey) */
  compareName?: string | undefined
  primaryValue: number
  compareValue: number
  change: number
  /** null when compareValue is 0 (can't calculate percent from zero base) */
  changePercent: number | null
  /** Words under the change (a split's "84 together with …"), from the primary item's `note` */
  note?: string | undefined
  /** A part another row carries: no comparison of its own, so no NEW and no change */
  skipChange?: boolean | undefined
  /** The compare figure added up from several sessions (a merge, an embedded session added in), from the compare item */
  compareParts?: readonly ApiTodayPriorPart[] | undefined
  /** Words naming what each season counted in the row (a length's sessions), from each item's `sessions` */
  primarySessions?: string | undefined
  compareSessions?: string | undefined
  /** With a `matchKey`, the one season that has the row: no item on the other side, not even one at 0 */
  onlyIn?: 'primary' | 'compare' | undefined
  /** With `onlyIn`, words that say why in place of NEW or GONE ("another length in 2027"), from the item's `unmatched` */
  unmatched?: string | undefined
}

export interface DeltaResult {
  change: number
  changePercent: number | null
  direction: 'up' | 'down' | 'neutral'
}

/**
 * Merge two datasets by a shared name key for side-by-side comparison.
 *
 * Items in primary but not compare get compareValue=0 (NEW items).
 * Items in compare but not primary get primaryValue=0 (GONE items).
 * With a `matchKey` such an item also says so in `onlyIn`, which tells it from a pair at 0 on one side.
 */
export function mergeDataForComparison<
  T extends Record<string, unknown>,
  C extends Record<string, unknown> = T,
>(
  primaryData: T[],
  compareData: C[],
  nameKey: string = 'name',
  matchKey?: string
): ComparisonMergedItem[] {
  const mk = matchKey ?? nameKey

  // Map: matchKeyValue → { displayName, value }
  const primaryMap = new Map<
    string,
    {
      displayName: string
      value: number
      compared?: number
      note?: string
      skipChange?: boolean
      sessions?: string
      unmatched?: string
    }
  >()
  const compareMap = new Map<
    string,
    {
      displayName: string
      value: number
      parts?: readonly ApiTodayPriorPart[]
      sessions?: string
      unmatched?: string
    }
  >()

  const groupKey = (item: T | C): string => String(item[mk] ?? '')

  for (const item of primaryData) {
    const key = groupKey(item)
    const displayName = String(item[nameKey] ?? '')
    const rawPrimaryValue = item['value']
    const compared = item['compared']
    const note = item['note']
    primaryMap.set(key, {
      displayName,
      value: typeof rawPrimaryValue === 'number' ? rawPrimaryValue : 0,
      ...(typeof compared === 'number' ? { compared } : {}),
      ...(typeof note === 'string' ? { note } : {}),
      ...(item['skipChange'] === true ? { skipChange: true } : {}),
      ...(typeof item['sessions'] === 'string' ? { sessions: item['sessions'] } : {}),
      ...(typeof item['unmatched'] === 'string' ? { unmatched: item['unmatched'] } : {}),
    })
  }

  for (const item of compareData) {
    const key = groupKey(item)
    const displayName = String(item[nameKey] ?? '')
    const rawCompareValue = item['value']
    const parts = item['priorParts']
    compareMap.set(key, {
      displayName,
      value: typeof rawCompareValue === 'number' ? rawCompareValue : 0,
      ...(Array.isArray(parts) ? { parts: parts as readonly ApiTodayPriorPart[] } : {}),
      ...(typeof item['sessions'] === 'string' ? { sessions: item['sessions'] } : {}),
      ...(typeof item['unmatched'] === 'string' ? { unmatched: item['unmatched'] } : {}),
    })
  }

  // Collect all unique match keys, primary first then compare-only
  const allKeys = new Set<string>()
  for (const key of primaryMap.keys()) allKeys.add(key)
  for (const key of compareMap.keys()) allKeys.add(key)

  const result: ComparisonMergedItem[] = []
  for (const key of allKeys) {
    const pEntry = primaryMap.get(key)
    const cEntry = compareMap.get(key)
    const pv = pEntry?.value ?? 0
    const cv = cEntry?.value ?? 0
    // A split's lead compares the campers of all its parts together; the row still shows its own count
    const basis = pEntry?.compared ?? pv
    const change = basis - cv
    // Primary year's display name wins; fall back to compare's
    const displayName = pEntry?.displayName ?? cEntry?.displayName ?? key

    let changePercent: number | null = null
    if (cv !== 0) {
      changePercent = Math.round(((basis - cv) / cv) * 1000) / 10
    } else if (basis === 0) {
      // Both zero — 0% change
      changePercent = 0
    }
    // else cv===0, pv>0 → null (can't calculate percent from zero base)

    const unmatched = pEntry && cEntry ? undefined : (pEntry ?? cEntry)?.unmatched
    const compareName =
      pEntry && cEntry && pEntry.displayName !== cEntry.displayName ? cEntry.displayName : undefined

    result.push({
      name: displayName,
      compareName,
      primaryValue: pv,
      compareValue: cv,
      change,
      changePercent,
      ...(pEntry?.note ? { note: pEntry.note } : {}),
      ...(pEntry?.skipChange ? { skipChange: true } : {}),
      ...(cEntry?.parts ? { compareParts: cEntry.parts } : {}),
      ...(pEntry?.sessions ? { primarySessions: pEntry.sessions } : {}),
      ...(cEntry?.sessions ? { compareSessions: cEntry.sessions } : {}),
      ...(matchKey !== undefined && !(pEntry && cEntry)
        ? { onlyIn: pEntry ? 'primary' : 'compare', ...(unmatched ? { unmatched } : {}) }
        : {}),
    })
  }

  return result
}

/**
 * Calculate delta between two numeric values.
 */
export function calculateDelta(primary: number, compare: number): DeltaResult {
  const change = primary - compare

  let changePercent: number | null = null
  if (compare !== 0) {
    changePercent = Math.round(((primary - compare) / compare) * 1000) / 10
  } else if (primary === 0) {
    changePercent = 0
  }

  let direction: 'up' | 'down' | 'neutral'
  if (change > 0) direction = 'up'
  else if (change < 0) direction = 'down'
  else direction = 'neutral'

  return { change, changePercent, direction }
}
