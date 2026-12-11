import { parseIsoDay } from './dates'
import { formatMoneyScale } from './money'

export const W = 300
export const H = 150
export const PAD = { left: 38, right: 8, top: 12, bottom: 20 }
export const DAY_MS = 86_400_000
export const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
]
export const FONT = 10.5 // the mock's chart type (audit F16)
export const MONTH_GAP = 30 // the least room, in chart units, two month labels need side by side

// The mock's inks (audit F16): a forest line over a light forest fill, labels that matter in bold foreground.
export const INK = 'var(--color-muted-foreground)'
export const STRONG = 'var(--color-foreground)'
// The posted line, dot and area are classes, so dark mode can lift them (#3207 PR 8: forest-700 all but
// vanishes on a dark card). Light keeps the mock's forest-700 over forest-300.
export const POSTED_STROKE = 'stroke-forest-700 dark:stroke-forest-400'
export const POSTED_FILL = 'fill-forest-700 dark:fill-forest-400'
export const AREA_FILL = 'fill-forest-300 dark:fill-forest-500'
export const AMBER = 'var(--color-amber-600)'
export const AMBER_INK = 'var(--color-amber-700)' // amber type: amber-600 is the stroke, too light for 10.5px text
export const RULE = 'var(--color-border)'

/** The steps an axis may count in (×10ⁿ): round enough to read at a glance. */
const NICE = [1, 2, 2.5, 4, 5, 10]

/**
 * Ruling V5: three round steps that reach the highest figure, so every tick is a round number and the top one is
 * labelled ($400k, $800k, $1.2M for a $1.11M budget). The budget stays on the scale.
 */
export function niceTop(highest: number): number {
  if (!(highest > 0)) return 1
  const raw = highest / 3
  const power = 10 ** Math.floor(Math.log10(raw))
  const step = (NICE.find((n) => n * power >= raw) ?? 10) * power
  return step * 3
}

/** A round tick in the chart's own money words: "$400k", "$1.2M" (formatMoneyScale, trailing zeros dropped). */
export const tickWords = (value: number) => formatMoneyScale(value).replace(/\.?0+M$/, 'M')

export function dayNumber(iso: string): number {
  const d = parseIsoDay(iso.slice(0, 10))
  return d === null ? Number.NaN : Date.UTC(d.year, d.month - 1, d.day) / DAY_MS
}
