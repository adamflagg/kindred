import { formatCount, formatPercent } from './numberFormat'

/**
 * Format a Recharts <LabelList> value as a separated count.
 * Recharts passes `value` as `unknown` (number | string | undefined depending on data shape).
 */
export function formatLabelListValue(value: unknown): string {
  if (typeof value === 'number') return formatCount(value)
  return String(value ?? '')
}

/**
 * Format a Recharts <LabelList> value as a percentage with one decimal.
 * Returns the raw stringified value when not numeric (matches prior fallback).
 */
export function formatLabelListPercent(value: unknown): string {
  if (typeof value === 'number') return formatPercent(value)
  return String(value ?? '')
}
