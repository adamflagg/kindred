import {
  BADGE_SHAPE,
  STRIP_COUNT_BASE,
  COUNT,
  SEG_FILL,
  SEG_SHAPE,
  REQ_LENS_SHAPE,
  STRIP_LENS_SHAPE,
  CHIP_SHAPE,
  type PillTone,
  KIT_OK_INK,
  KIT_OK_BG,
} from '../../../kit/kitStyles'

/** What each state wears (§4.5): hold red, note amber, accepted ok (forest), R2 sky, R3 purple, cancelled stone. */
export const STATUS_TONE = {
  hold: 'red',
  note: 'amber',
  accepted: 'ok',
  round2: 'sky',
  round3: 'purple',
  cancelled: 'stone',
} as const satisfies Record<string, PillTone>

export const HOUSEHOLD_CHIP: Record<number, string> = {
  1: `${CHIP_SHAPE} bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200`,
  2: `${CHIP_SHAPE} bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-200`,
  // Conformance gap 3 (owner 10-10): the kit's plain forest ok tone (KIT_OK_BG / KIT_OK_INK); emerald is retired.
  3: `${CHIP_SHAPE} ${KIT_OK_BG} ${KIT_OK_INK}`,
}

/** The page-relative index is unbounded server-side: the fourth household onward wears the neutral chip. */
export const HOUSEHOLD_CHIP_NEUTRAL = `${CHIP_SHAPE} bg-muted text-muted-foreground`

export function householdChipClass(index: number): string {
  return HOUSEHOLD_CHIP[index] ?? HOUSEHOLD_CHIP_NEUTRAL
}

/** The line whose limit decided the amount, and the words naming it. */
export const BINDING_LINE = 'bg-amber-50 dark:bg-amber-900/20'

export const BINDING_TEXT = 'font-medium text-amber-700 dark:text-amber-400'

/**
 * One line, never wrapping: lenses │ pipeline │ exception badges, the trailing badges folding into
 * +N when they do not fit (owner 2026-10-04). `relative` anchors the badges' measuring copy.
 */
export const STRIP =
  'border-border bg-card relative flex items-center gap-1 rounded-[10px] border p-[3px] whitespace-nowrap shadow-[0_1px_2px_hsl(var(--shadow-color)/0.07)]'

export const STRIP_LENSES = 'mr-1.5 flex gap-0.5'

/** All reads in ink, Appeals muted, as the mock's lenses do. (The Scenarios and History chips.) */
export const STRIP_LENS = {
  all: `${STRIP_LENS_SHAPE} text-foreground font-semibold`,
  appeals: `${STRIP_LENS_SHAPE} text-muted-foreground font-medium`,
} as const

/** The chip picked: filled. (Scenarios and History; Requests outlines its lens, `REQ_LENS`.) */
export const STRIP_LENS_ON = `${STRIP_LENS_SHAPE} bg-primary text-primary-foreground font-semibold`

export const REQ_LENS = {
  idle: `${REQ_LENS_SHAPE} text-muted-foreground border-transparent font-normal`,
  on: `${REQ_LENS_SHAPE} border-primary text-primary font-bold`,
} as const

export const STRIP_PIPE = 'flex'

/** A chevron: to do (ink), watched (muted: Waiting on the family, rv=todo), or picked (forest). */
export const STRIP_SEG = {
  todo: `${SEG_SHAPE} ${SEG_FILL} text-foreground font-semibold`,
  watch: `${SEG_SHAPE} ${SEG_FILL} text-muted-foreground font-normal`,
  on: `${SEG_SHAPE} bg-forest-700 dark:bg-forest-600 font-semibold text-white`,
} as const

export const STRIP_COUNT_PLAIN = `${STRIP_COUNT_BASE} text-muted-foreground`

/** Not reconciled's count: the amber pill, at any count (mock `.stg.amber .n`). */
export const STRIP_COUNT_AMBER = `${STRIP_COUNT_BASE} bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300`

/** The picked stage's count: amber-400 on forest-900 in both themes (mock `.stg.on .n`). */
export const STRIP_COUNT_PICKED = `${STRIP_COUNT_BASE} bg-amber-400 dark:bg-amber-400 text-forest-900`

/** A lens or chip count: plain, in the lens's own ink. */
export const STRIP_COUNT_WATCH = `${COUNT} text-xs opacity-85`

export const STRIP_COUNT_LENS = `${COUNT} ml-px`

export const STRIP_EXCEPTIONS = 'border-border ml-auto flex gap-1 border-l pl-2'

/**
 * A closed season's "Closed N" chip (CLOSED-SEASONS-DONE, CSD-4; kit export `ClosedChip`): the strip's badge shape in
 * stone, never a link. Stone is the kit's finished-and-quiet tone (Cancelled, reversed).
 */
export const STRIP_BADGE_CLOSED = `${BADGE_SHAPE} border-stone-300 bg-stone-100 text-stone-700 dark:border-stone-600 dark:bg-stone-800 dark:text-stone-300`

/** The badge picked: the mock's 1.5px inset ring in the badge's own ink. */
export const STRIP_BADGE_ON = 'shadow-[inset_0_0_0_1.5px_currentColor]'

/**
 * The badges' measuring copy: every badge at its natural width, laid out where nothing sees it. A
 * 0×0 box clipping its content, so it neither shows nor widens the strip, and folding never reads
 * a width it changed itself.
 */
export const STRIP_MEASURE =
  'pointer-events-none invisible absolute top-0 left-0 h-0 w-0 overflow-hidden'

/** The +N chip's list of folded badges, anchored under the chip. */
export const STRIP_FOLDED =
  'bg-popover border-border fixed z-[200] flex flex-col items-stretch gap-1 rounded-lg border p-1.5 whitespace-nowrap shadow-lg'
