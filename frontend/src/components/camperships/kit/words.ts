import { retiredSinceDate } from '../../../utils/retired'

/** A pill's words in sentence case: the first letter capitalised, the rest left as the source wrote it. */
export const sentenceCase = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1)

/**
 * Where a request came from (design-language rule 9): staff made it with Add a Request… ("added"), the dashboard made
 * it from a registration ask ("from registration", OD-19 ruling 4), or made it from one that no one has reviewed yet (amber). `OriginMark`
 * draws them; a CSV or a sentence reuses the words.
 */
export type RequestOrigin = 'added' | 'reg_ask' | 'reg_ask_review'
export const ORIGIN_WORDS: Readonly<Record<RequestOrigin, string>> = {
  added: 'added',
  reg_ask: 'from registration',
  reg_ask_review: 'from registration · review',
}
/** A request the dashboard made only for a match CampMinder posted. Its chip says "match", never a fund's name. */
export const MATCH_ORIGIN_WORD = 'match'
/** Every origin a chip can show. */
export type MarkOrigin = RequestOrigin | 'match'

/**
 * Which aid form an answer came from (adult aid form design §10, mock K1 a): CampMinder's own aid form, or the Google
 * form adults fill in for Family Camp and Adult Weekends from 2027. Chip words: CM, never CampMinder, in a chip.
 */
export type FormSource = 'campminder' | 'google_form'
export const FORM_SOURCE_WORDS: Readonly<Record<FormSource, string>> = {
  google_form: 'adult aid form',
  campminder: 'CM form',
}

/** CLOSED-SEASONS-DONE (CSD-4): the "Closed N" chip's title (ClosedChip). */
export const CLOSED_CHIP_TITLE =
  'Closed: this season is closed. Its requests show as they stood, and nothing in it needs doing.'

/** PERSON-RETIRE (OD-08): what a page says in place of its "View in CampMinder" link once the record is gone. */
export const NOT_IN_CAMPMINDER = 'Not in CampMinder'

/**
 * `RetiredMark`'s words, "Not in CM since Nov 3, 2026" (owner, 2026-12-08: the short form; the data headings
 * and the "Not in CampMinder" label keep CampMinder spelled out).
 */
export function retiredMarkWords(retiredAt: string): string {
  return `Not in CM since ${retiredSinceDate(retiredAt)}`
}
