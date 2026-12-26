/**
 * Camperships money formatting (spec §4.2; D74, D20, D59; mockups/money-format.html).
 *
 * - "—" is nothing there yet (no decision, nothing posted, not reported, round not open);
 *   "$0" is a real zero. They never look alike.
 * - Whole dollars on screen and in Copy (`formatMoney`); the cents stay underneath, in every sum, every comparison
 *   and every CSV. A total is the exact sum rounded once, never a sum of rounded lines (owner 2026-12-24).
 * - `formatExactMoney` keeps the cents where money is matched to CampMinder: the Money tabs, Grants, a family's
 *   postings, and the sentences that say what CampMinder holds. A $0.28 gap reads "short $0.28" there, never a
 *   rounded "confirmed".
 * - Aid is a positive amount everywhere (the server flips CampMinder's credits once, D21).
 * - No "+" on increases. A negative is a true minus sign (U+2212), inked red by the components
 *   (red means negative, not bad: a scenario that saves money is red too).
 * - CSV writes plain signed numbers with an ASCII hyphen, whatever the screen shows (§11).
 */

import { MINUS } from '../utils/numberFormat'

/** The true minus sign (U+2212), from the app-wide number formatting. */
export { MINUS }

/** Whole cents, so float noise in the JSON (1800.0000001) never decides a comparison. */
export function toCents(value: number): number {
  return Math.round(value * 100)
}

export function absDollars(cents: number): string {
  const abs = Math.abs(cents)
  const showCents = abs % 100 !== 0
  return (
    '$' +
    (abs / 100).toLocaleString('en-US', {
      minimumFractionDigits: showCents ? 2 : 0,
      maximumFractionDigits: showCents ? 2 : 0,
    })
  )
}

/**
 * "—" · "$0" · "$1,800" · "$2,400" · "−$1,200": the whole dollar, half away from zero on the cents ($941,978.50 is
 * "$941,979", −$0.40 is "$0", never "−$0"). Display only: pass it the exact figure and never add up what it returns.
 */
export function formatMoney(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—'
  const cents = toCents(value)
  const dollars = Math.round(Math.abs(cents) / 100)
  if (dollars === 0) return '$0'
  return (cents < 0 ? MINUS : '') + absDollars(dollars * 100)
}

/** "—" · "$0" · "$1,800" · "$2,399.72" · "−$0.28": to the cent, where a figure is matched to CampMinder. */
export function formatExactMoney(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—'
  const cents = toCents(value)
  if (cents === 0) return '$0'
  return cents < 0 ? MINUS + absDollars(cents) : absDollars(cents)
}

/** A line that is drawn only because there is a gap: whole dollars, and "less than $1" where it would read "$0". */
export function formatMoneyGap(value: number | null | undefined): string {
  const words = formatMoney(value)
  return words === '$0' && toCents(value ?? 0) !== 0 ? 'less than $1' : words
}

/**
 * The format for figures shown to be told apart (an old value and its new one, two choices): whole dollars, or to the
 * cent when two different figures would otherwise read the same ("$900.10 → $900.40", never "$900 → $900").
 */
export function moneyApart(values: ReadonlyArray<number | null | undefined>): typeof formatMoney {
  const cents = new Set(values.flatMap((v) => (v === null || v === undefined ? [] : [toCents(v)])))
  const words = new Set([...cents].map((c) => formatMoney(c / 100)))
  return words.size === cents.size ? formatMoney : formatExactMoney
}

/** The name Scenarios and Today call it by, from when only they showed whole dollars. */
export const formatWholeMoney = formatMoney

/**
 * The Remaining line's figure (D48, spec §7.3; Decision 2, RULED 2026-10-01): "$153k". Thousands
 * round toward zero, so the line never shows more than is left ($1,500 is "$1k", never "$2k").
 * Under $1,000 it is the dollars, toward zero too ("$840", "$999"), so a nearly spent pool never reads "$0k".
 */
export function formatMoneyCompact(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—'
  const cents = toCents(value)
  const abs = Math.abs(cents)
  if (abs < 100) return '$0'
  const body =
    abs < 100_000
      ? absDollars(abs - (abs % 100))
      : `$${Math.trunc(abs / 100_000).toLocaleString('en-US')}k`
  return cents < 0 ? MINUS + body : body
}

/**
 * A figure in a narrow card (Today's week card): "$2,080", "$60", "−$2,000" in full under $10,000, so a small
 * change reads as it is, and formatMoneyCompact from $10,000 up ("$41k"). Rounded to the whole dollar.
 */
export function formatMoneyFigure(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—'
  return Math.abs(toCents(value)) < 1_000_000 ? formatWholeMoney(value) : formatMoneyCompact(value)
}

/**
 * A chart's scale (BurnUp's budget label and axis ticks): formatMoneyCompact below a million, then millions to two
 * places, toward zero like the thousands ("$1.11M" for $1,119,999), so the axis never shows more than there is.
 */
export function formatMoneyScale(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—'
  const cents = toCents(value)
  const abs = Math.abs(cents)
  if (abs < 100_000_000) return formatMoneyCompact(value)
  const body = `$${(Math.trunc(abs / 1_000_000) / 100).toFixed(2)}M`
  return cents < 0 ? MINUS + body : body
}

/** Whether the figure READS negative (red ink) in the format that draws it: −$0.28 as whole dollars is a plain "$0". */
export function isNegativeMoney(
  value: number | null | undefined,
  format: (value: number | null | undefined) => string = formatMoney
): boolean {
  return format(value).startsWith(MINUS)
}

/** A money cell in a CSV (§11): "1800", "2399.72", "-1200"; "" for nothing there. */
export function moneyCsv(value: number | null | undefined): string {
  if (value === null || value === undefined) return ''
  const cents = toCents(value)
  if (cents === 0) return '0'
  const abs = Math.abs(cents)
  const body = abs % 100 === 0 ? String(abs / 100) : (abs / 100).toFixed(2)
  return cents < 0 ? `-${body}` : body
}
