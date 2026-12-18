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
