/**
 * The numbers a setting on Summer > Setup takes, from its own row. One the API can't work with fails every Optimize
 * and keeps the API from starting (bunking/config/loader.py), so a number outside them is never sent;
 * `setting_range_guard.go` refuses the same ones.
 */
import type { ConfigWithMetadata } from '../hooks/useSolverConfig'
import { formatSetting } from './settingStandard'

export interface SettingRange {
  min?: number
  max?: number
  /** Only numbers without a fraction. */
  whole?: boolean
}

/** category.subcategory.key, which the page holds its edits under. */
export function settingKey(item: ConfigWithMetadata): string {
  return [item.category, item.subcategory, item.config_key].filter(Boolean).join('.')
}

export function settingRange(item: ConfigWithMetadata): SettingRange {
  const min = item.metadata?.['min_value']
  const max = item.metadata?.['max_value']
  return {
    ...(typeof min === 'number' ? { min } : {}),
    ...(typeof max === 'number' ? { max } : {}),
    ...(item.metadata?.['data_type'] === 'integer' ? { whole: true } : {}),
  }
}

/** What is wrong with a typed number, or null. A setting that names no range takes any. */
export function rangeProblem(
  typed: string | number,
  { min, max, whole = false }: SettingRange
): string | null {
  if (min === undefined && max === undefined) return null
  const number = typed === '' ? Number.NaN : Number(typed)
  const fits = number >= (min ?? -Infinity) && number <= (max ?? Infinity)
  // Digits only: PocketBase keeps "05.0" as text, and the API can't read a whole number from it.
  if (fits && (!whole || /^-?\d+$/.test(String(typed)))) return null

  const kind = whole ? 'a whole number' : 'a number'
  if (max === undefined) return `Must be ${kind}, ${formatSetting(min ?? 0)} or more`
  if (min === undefined) return `Must be ${kind}, ${formatSetting(max)} or less`
  return `Must be ${kind} from ${formatSetting(min)} to ${formatSetting(max)}`
}
