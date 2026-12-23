/** How Forecast's two tables write and color a figure. */
import { DURATION_LABELS } from '../scopeLine'
import type { ForecastLengthRow } from '../../../types/forecast'
import { deltaInk } from '../../../utils/deltaTokens'
import { formatCount, formatPercent, formatSignedCount } from '../../../utils/numberFormat'

export type PriorBasis = 'same_point' | 'final' | 'unavailable'

export const NO_FIGURE = '---'

export const fmt = (value: number | null | undefined) =>
  value == null ? NO_FIGURE : formatCount(value)

export const fmtSigned = (value: number | null | undefined) =>
  value == null ? NO_FIGURE : formatSignedCount(value)

export const fmtPct = (value: number | null | undefined) =>
  value == null ? NO_FIGURE : formatPercent(value)

/** `waiting` (the kit's `useWaiting`): only for a change against last year, never one against a goal. */
export const deltaColor = (value: number | null | undefined, waiting = false) =>
  deltaInk(value ?? 0, 'up-good', waiting)

export function pctColor(pct: number | null | undefined): string {
  if (pct == null) return ''
  if (pct >= 90) return 'text-emerald-600 dark:text-emerald-400'
  if (pct >= 70) return 'text-amber-600 dark:text-amber-400'
  return 'text-red-600 dark:text-red-400'
}

/** The change column's head: which day of last year it compares with. */
export const vsPriorLabel = (basis: PriorBasis) =>
  basis === 'same_point' ? 'vs same point' : 'vs final'

/** A length as a row's name: "2.5 weeks". */
export function lengthWords(length: ForecastLengthRow['length']): string {
  if (length === null) return 'At Camp'
  if (length === 'unknown') return 'No dates set'
  return length === '1-week'
    ? '1 week'
    : `${DURATION_LABELS[length].toLowerCase().replace('week', 'weeks')}`
}
