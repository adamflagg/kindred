/** Captured money formats (kit capture C1, plan 12): provisional, moved verbatim from their pages. */
import { MINUS } from '../utils/numberFormat'

/** ForecastPage `fmtCurrency`: browser locale, `---` for null. */
export function formatDollarsLocale(value: number | null): string {
  if (value === null) return '---'
  return `$${value.toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`
}

/** ForecastPage `fmtSignedCurrency`: browser locale, signed, the kit minus. */
export function formatSignedDollarsLocale(value: number | null): string {
  if (value === null) return '---'
  const abs = Math.abs(value).toLocaleString(undefined, {
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  })
  if (value > 0) return `+$${abs}`
  if (value < 0) return `${MINUS}$${abs}`
  return `$${abs}`
}

/** todayModel `money`: whole dollars, en-US. */
export const formatRoundDollars = (n: number): string => `$${Math.round(n).toLocaleString('en-US')}`
