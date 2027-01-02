/**
 * Colour and tone values the chart family draws with. Constants only, no components.
 * Every string is the literal the charts used before they moved here (capture changes no pixels).
 * Hues are named by hue; the role-based rename is a later consolidation step.
 */

// Theme inks as Recharts colour strings
export const CHART_INK = 'hsl(var(--muted-foreground))'
export const CHART_PRIMARY = 'hsl(var(--primary))'
export const CHART_CARD = 'hsl(var(--card))'
export const CHART_FOREGROUND = 'hsl(var(--foreground))'
export const CHART_BORDER = 'hsl(var(--border))'
export const CHART_MUTED = 'hsl(var(--muted))'
export const CHART_GREY = 'hsl(0, 0%, 50%)'
export const CHART_INK_FAINT = 'hsl(var(--muted-foreground) / 0.45)'

/**
 * On the % sign and the arrow of a figure over a column: between these two widths of its column the figure stands
 * without them (`VerticalBarChart`'s FIGURES, which turns the whole figure below the smaller one).
 */
export const NOT_IN_SHORT_FIGURES = '@min-[27px]:@max-[33px]:hidden'
/** Between the same two widths: a figure one character too long ("+100.0"), closed up so two neighbours don't touch. */
export const LONG_SHORT_FIGURE =
  '@min-[27px]:@max-[33px]:text-[9.5px] @min-[27px]:@max-[33px]:tracking-tighter'
/** Where FIGURES get smaller: an arrow stands close to its figure. Never beside a count, which would read as one number. */
export const CLOSE_ARROW = '@max-[42px]:[word-spacing:-0.3em]'

/** Every series hue in use today. plum is NOT purple (55% vs 50% lightness): keep both. */
export const CHART_HUE = {
  green: 'hsl(160, 100%, 35%)',
  gold: 'hsl(42, 92%, 50%)',
  blue: 'hsl(200, 70%, 50%)',
  purple: 'hsl(280, 60%, 50%)',
  rose: 'hsl(350, 70%, 50%)',
  lime: 'hsl(100, 60%, 45%)',
  orange: 'hsl(30, 80%, 50%)',
  teal: 'hsl(180, 60%, 45%)',
  red: 'hsl(0, 70%, 50%)',
  mint: 'hsl(150, 60%, 45%)',
  mintSoft: 'hsl(150, 40%, 65%)',
  coral: 'hsl(0, 65%, 55%)',
  coralSoft: 'hsl(0, 40%, 70%)',
  violet: 'hsl(270, 60%, 55%)',
  leaf: 'hsl(140, 60%, 40%)',
  plum: 'hsl(280, 60%, 55%)',
  slate: 'hsl(200, 15%, 55%)',
  greyLight: 'hsl(0, 0%, 75%)',
} as const

/** BreakdownChart's category order. */
export const CATEGORY_PALETTE: readonly string[] = [
  CHART_HUE.green,
  CHART_HUE.gold,
  CHART_HUE.blue,
  CHART_HUE.purple,
  CHART_HUE.rose,
  CHART_HUE.lime,
  CHART_HUE.orange,
  CHART_HUE.teal,
]
export const CATEGORY_FALLBACK = '#00b36b'

/** utils/yearColors order. */
export const YEAR_PALETTE: readonly string[] = [
  CHART_HUE.gold,
  CHART_HUE.green,
  CHART_HUE.blue,
  CHART_HUE.purple,
  CHART_HUE.rose,
]

/** After a palette's own colours: the hues it leaves out, then seven more no chart used before. */
const MORE_HUES: readonly string[] = [
  CHART_HUE.lime,
  CHART_HUE.orange,
  CHART_HUE.teal,
  'hsl(240, 60%, 56%)',
  'hsl(300, 60%, 78%)',
  'hsl(50, 40%, 36%)',
  'hsl(180, 55%, 76%)',
  'hsl(0, 35%, 38%)',
  'hsl(210, 30%, 45%)',
  'hsl(320, 35%, 60%)',
]

/** The colour of a chart's nth group: fifteen before one comes back, so a legend never names two groups with one. */
export function groupColor(palette: readonly string[], index: number): string {
  const all = [...palette, ...MORE_HUES.filter((hue) => !palette.includes(hue))]
  return all[index % all.length] ?? CATEGORY_FALLBACK
}

export const SESSION_PALETTE: readonly string[] = [
  '#059669',
  '#2563eb',
  '#7c3aed',
  '#d97706',
  '#dc2626',
  '#0891b2',
  '#c026d3',
  '#65a30d',
]
export const SESSION_PALETTE_NONE = '#9ca3af'
/** One colour each for fifteen sessions: of the hues after a palette, three look like a session's own, so they come last. */
export const SESSION_HUES: readonly string[] = [
  ...SESSION_PALETTE,
  ...MORE_HUES.filter(
    (hue) => ![CHART_HUE.lime, CHART_HUE.orange, 'hsl(240, 60%, 56%)'].includes(hue)
  ),
]

/** Recharts grid, as every line chart draws it today. */
export const CHART_GRID = { strokeDasharray: '3 3', className: 'stroke-border' } as const

// Tailwind tones for the captured bars and keys (class strings exactly as today)
export const FOREST_FILL = 'bg-forest-700 dark:bg-forest-400'
export const TRACK_TONE = {
  red: 'bg-red-500',
  orange: 'bg-orange-500',
  yellow: 'bg-yellow-500',
  green: 'bg-green-500',
  amber: 'bg-amber-500',
  emerald: 'bg-emerald-500',
  redSoft: 'bg-red-400 dark:bg-red-600',
  amberSoft: 'bg-amber-400 dark:bg-amber-600',
  primary: 'bg-primary',
} as const
export type TrackTone = keyof typeof TRACK_TONE
export const DIVERGING_TONE = {
  good: 'bg-forest-600 dark:bg-forest-400',
  bad: 'bg-red-600 dark:bg-red-400',
} as const

/** Round 1 in primary, Round 2 at 55% into the card, Round 3 at 28% (copied from RoundsBudgetBar). */
export const SPEND_ROUND_FILL: Readonly<Record<1 | 2 | 3, string>> = {
  1: 'bg-primary',
  2: 'bg-[color-mix(in_oklab,var(--color-primary)_55%,var(--color-card))]',
  3: 'bg-[color-mix(in_oklab,var(--color-primary)_28%,var(--color-card))]',
}
export const SPEND_OVER_STRIPES =
  'bg-[repeating-linear-gradient(45deg,var(--color-amber-500)_0_3px,var(--color-amber-200)_3px_6px)] dark:bg-[repeating-linear-gradient(45deg,var(--color-amber-400)_0_3px,var(--color-amber-800)_3px_6px)]'

export const HEAT_TONE = {
  low: 'bg-red-600/80',
  mid: 'bg-amber-500/80',
  high: 'bg-emerald-600/80',
} as const
/** The same colours laid over a cell's own fill, for a pinned one: nothing that scrolls under it shows through. */
export const HEAT_WASH = {
  low: 'bg-linear-to-b from-red-600/80 to-red-600/80',
  mid: 'bg-linear-to-b from-amber-500/80 to-amber-500/80',
  high: 'bg-linear-to-b from-emerald-600/80 to-emerald-600/80',
} as const satisfies Record<keyof typeof HEAT_TONE, string>
export const AVAIL_TONE = {
  open: 'bg-emerald-100 dark:bg-emerald-900/40',
  limited: 'bg-amber-200 dark:bg-amber-800/50',
  full: 'bg-red-200 dark:bg-red-900/50',
  na: 'bg-neutral-200 dark:bg-neutral-700',
  /** No Max typed: nothing to colour by, so no colour, and never the open green. */
  notSet: 'bg-transparent',
} as const
export const HERO_KEY_TONE = {
  done: 'bg-forest-700 dark:bg-forest-500',
  progress: 'bg-forest-500 dark:bg-forest-600',
} as const
export const KEY_ICON_TONE = {
  forest: 'text-forest-600 dark:text-forest-400',
  amber: 'text-amber-500 dark:text-amber-400',
  purple: 'text-purple-600 dark:text-purple-400',
} as const
