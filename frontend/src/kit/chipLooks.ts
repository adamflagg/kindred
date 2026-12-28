import { PILL_PAINT, PILL_SHAPE } from './kitStyles'

/**
 * The chips: one pill, plus a tiny square (owner, 2026-12-23, #3802). Picked on the running app.
 *
 * Two axes, composed by `kit/Chip.tsx`. A SHAPE is every non-colour token (size, radius, padding, weight,
 * layout); a TONE is every colour token, one shade per colour, shared with `StatusPill` (`PILL_PAINT`).
 */

/** A chip keeps its own type (it sits in serif titles and mono tables), and a long name beside it never squeezes it. */
const OWN_TYPE = 'shrink-0 font-sans tracking-normal normal-case'
/** An icon, a dot or a remove button inside makes the chip one row; words alone keep their ellipsis. */
const HOLDS =
  'has-[>*]:inline-flex has-[>*]:items-center has-[>*]:gap-1 [&_svg]:size-3 [&_svg]:shrink-0'
const BASE = 'inline-block max-w-full truncate align-middle'

export const CHIP_SHAPES = {
  /** The pill: StatusPill's shape. */
  pill: `${PILL_SHAPE} ${OWN_TYPE} ${HOLDS}`,
  /** A chip on its own at the end of a session's or weekend's row (`LanderRow` figures), two lines tall: roomier. */
  row: `${BASE} rounded-full px-2.5 py-1 text-[13px] leading-[18px] font-semibold ${OWN_TYPE} ${HOLDS}`,
  /** Gender beside a name on the camper lists: the pill, a little larger and lighter. */
  soft: `${BASE} rounded-full px-2 py-px text-xs leading-4 font-medium ${OWN_TYPE} ${HOLDS}`,
  /** Session and cabin on the camper lists: today's 14px with tight padding. */
  list: `${BASE} rounded-full px-2.5 py-0.5 text-sm leading-5 font-medium ${OWN_TYPE} ${HOLDS}`,
  /** A role's name on Users. */
  role: `${BASE} rounded-full px-[9px] py-px text-[13px] leading-[18px] font-medium ${OWN_TYPE} ${HOLDS}`,
  /** The tiny square, for the smallest marks: a permission code, a status letter. */
  mark: `${BASE} rounded px-1 text-[10px] leading-[15px] font-bold ${OWN_TYPE} ${HOLDS}`,
  /** A round count or glyph. */
  count: `inline-flex h-[17px] min-w-[17px] items-center justify-center rounded-full px-[5px] align-middle text-[11px] leading-[17px] font-bold tabular-nums ${OWN_TYPE}`,

  // Provisional: today's looks, kept for now (#3596).
  dot: 'h-2 w-2 rounded-full',
  'dot-pulse': 'h-2 w-2 animate-pulse rounded-full',
  'dot-pulse-lg': 'h-2.5 w-2.5 animate-pulse rounded-full',
  /** The Audit Log's before and after: a highlight behind text that wraps, so never a pill. */
  value: 'rounded px-1.5 py-px',
} as const satisfies Record<string, string>

export type ChipShape = keyof typeof CHIP_SHAPES

export const CHIP_TONES = {
  ...PILL_PAINT,
  orange: 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-300',
  teal: 'bg-teal-100 text-teal-700 dark:bg-teal-900/30 dark:text-teal-300',
  indigo: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-300',
  pink: 'bg-pink-100 text-pink-700 dark:bg-pink-900/30 dark:text-pink-300',
  /** The one loud chip: "Now", "Selected", a count that asks to be pressed. */
  solid: 'bg-primary text-primary-foreground',
  /** A count on a button that is already filled. */
  inverse: 'bg-background text-foreground',
  /** White words on a colour that comes in as `style`. */
  'on-hue': 'text-white',
  /** On a tinted heading: the heading's own ink. */
  'on-tint': 'bg-white/60 dark:bg-black/20',
  'on-dark': 'bg-white/20',
  /** A weekend's kind on the green band: as light in dark mode, where the band is no lighter. */
  'forest-on-dark': 'bg-forest-100 text-forest-800 dark:bg-forest-100 dark:text-forest-800',
  'amber-on-dark': 'bg-amber-200 text-amber-900 dark:bg-amber-200 dark:text-amber-900',
  /** A count on a button of a board's band: the button's own ink, faint. */
  'on-button': 'bg-current/18',
  'sky-on-dark': 'bg-sky-400/20 text-sky-200',
  'pink-on-dark': 'bg-pink-400/20 text-pink-200',
  'purple-on-dark': 'bg-purple-400/20 text-purple-200',

  // Provisional: the colours of the dots and the value highlight.
  'dot-amber': 'bg-amber-500',
  'dot-queued': 'bg-amber-400 dark:bg-amber-500',
  'dot-remaining': 'bg-teal-400 dark:bg-teal-500',
  /** On the green band, where the primary green would vanish. */
  'dot-solver': 'bg-green-400 dark:bg-green-400',
  'dot-cool': 'bg-blue-500',
  'dot-warm': 'bg-green-500',
  'dot-hot-pulse': 'animate-pulse bg-orange-500',
  'dot-blazing-pulse': 'animate-pulse bg-red-500',
  'value-before': 'bg-red-100 dark:bg-red-900/35',
  'value-after': 'bg-emerald-100 dark:bg-emerald-900/35',
} as const satisfies Record<string, string>

export type ChipTone = keyof typeof CHIP_TONES
