import type { ChipTone } from '../kit/chipLooks'

/**
 * The app-wide change colours (#3207 PR 8; owner 2026-10-14, "kit centralization opp"; rulings #16–#18,
 * 2026-10-15). One set for every change figure in Analytics:
 *
 *   good     forest, the house palette (the kit's WeekCard ▲). Replaces Overview's emerald.
 *   bad      the kit's red (Camperships' NEGATIVE_INK).
 *   neutral  grey: a change that is neither good nor bad news (the waitlist, decision 16; Applied,
 *            Incomplete; New Campers, ruling #17), and "no change".
 *
 * Camperships keeps its amber ▼ on money posted (ruling #18, POOL_NEGATIVE_INK): a stated per-module
 * divergence, not a fourth token. Colour only: these never change what a number says.
 */
export const DELTA_INK = {
  good: 'text-forest-700 dark:text-forest-300',
  bad: 'text-red-700 dark:text-red-400',
  neutral: 'text-muted-foreground',
} as const

export type DeltaTone = keyof typeof DELTA_INK

/**
 * A change drawn as a kit chip: `DELTA_INK`'s good or bad ink over a soft fill of the same hue, as
 * `ChipTone` keys (Retention's notable outliers). The tests hold each key to its `DELTA_INK` ink.
 */
export const DELTA_CHIP_TONE = {
  good: 'forest-100.forest-700.d-forest-900_50.forest-300',
  bad: 'red-100.red-700.d-red-900_50.red-400',
} as const satisfies Record<Exclude<DeltaTone, 'neutral'>, ChipTone>

/** How a figure's rise reads: more is better, more is worse, or neither. */
export type DeltaKind = 'up-good' | 'up-bad' | 'neutral'

/**
 * The tone of a change of `delta` in a figure of `kind`. `waiting` (the kit's `useWaiting`): sign-ups wait for approval,
 * so a gain or a shortfall in enrolment is not news yet. A rise that is bad news, cancellations, keeps its colour.
 */
export function deltaTone(delta: number, kind: DeltaKind, waiting = false): DeltaTone {
  if (kind === 'neutral' || delta === 0 || (waiting && kind === 'up-good')) return 'neutral'
  return delta > 0 === (kind === 'up-good') ? 'good' : 'bad'
}

/** The text classes for a change of `delta` in a figure of `kind`. */
export function deltaInk(delta: number, kind: DeltaKind, waiting = false): string {
  return DELTA_INK[deltaTone(delta, kind, waiting)]
}
