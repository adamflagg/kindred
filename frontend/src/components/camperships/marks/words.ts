/**
 * Where a request came from (design-language rule 9), one short word each so no list column grows for it: staff made it
 * with Add a Request… ("added"), the dashboard made it for a match CampMinder posted ("match", never a fund's name), or
 * made it from registration and it is still to be reviewed ("check", amber). One from registration with nothing left to
 * review has no mark. The reason is a line of its own (`originReason`). `OriginMark` draws them.
 */
export type MarkOrigin = 'added' | 'match' | 'check'

export const ORIGIN_WORDS: Readonly<Record<MarkOrigin, string>> = {
  added: 'added',
  match: 'match',
  check: 'check',
}

/**
 * Which aid form an answer came from (adult aid form design §10, mock K1 a): CampMinder's own aid form, or the Google
 * form adults fill in for Family Camp and Adult Weekends from 2027. Chip words: CM, never CampMinder, in a chip.
 */
export type FormSource = 'campminder' | 'google_form'

export const FORM_SOURCE_WORDS: Readonly<Record<FormSource, string>> = {
  google_form: 'adult aid form',
  campminder: 'CM form',
}
