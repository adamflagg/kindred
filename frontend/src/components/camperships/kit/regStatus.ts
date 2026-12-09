/**
 * The words and dresses behind `RegStatusMark` (kit/RegStatusMark.tsx). A registration's CampMinder status as one small mark before a session's name (design-language rule 27; Form intake
 * B3, owner 2026-12-08): ✓ enrolled, WL waitlisted, ✕ cancelled, withdrawn or no longer registered. It is a fixed
 * square that never cuts or wraps, so the words after it may; its title says the status in a sentence.
 */

/** What the mark can say: the three facts staff act on. Every status that is not enrolled or waitlisted is "left". */
export type RegStatus = 'enrolled' | 'waitlisted' | 'left'

const MARK_SHAPE =
  'inline-flex flex-none items-center justify-center h-[15px] text-[10px] leading-none font-bold'

/** The three dresses: forest for enrolled, amber for waitlisted, stone (round) for a registration that is gone. */
export const REG_STATUS_MARK: Readonly<Record<RegStatus, string>> = {
  enrolled: `${MARK_SHAPE} w-[15px] rounded-[3px] bg-forest-700 text-white dark:bg-forest-500`,
  waitlisted: `${MARK_SHAPE} w-[20px] rounded-[4px] text-[9px] bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300`,
  left: `${MARK_SHAPE} w-[15px] rounded-full bg-stone-200 text-stone-700 dark:bg-stone-800 dark:text-stone-300`,
}

export const REG_STATUS_GLYPH: Readonly<Record<RegStatus, string>> = {
  enrolled: '✓',
  waitlisted: 'WL',
  left: '✕',
}

/** A read's status word (Form intake's `left_sessions`, or "enrolled") as the mark draws it. */
export function regStatusOf(word: string): RegStatus {
  if (word === 'enrolled') return 'enrolled'
  if (word === 'waitlisted') return 'waitlisted'
  return 'left'
}
