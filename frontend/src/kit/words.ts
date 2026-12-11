import { retiredSinceDate } from '../utils/retired'

/** A pill's words in sentence case: the first letter capitalised, the rest left as the source wrote it. */
export const sentenceCase = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

/** PERSON-RETIRE (OD-08): what a page says in place of its "View in CampMinder" link once the record is gone. */
export const NOT_IN_CAMPMINDER = 'Not in CampMinder'

/**
 * `RetiredMark`'s words, "Not in CM since Nov 3, 2026" (owner, 2026-12-08: the short form; the data headings
 * and the "Not in CampMinder" label keep CampMinder spelled out).
 */
export function retiredMarkWords(retiredAt: string): string {
  return `Not in CM since ${retiredSinceDate(retiredAt)}`
}
