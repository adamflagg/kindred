/**
 * The one row the server sends, without the Geo Data permission, for every synagogue answer that is a sentence about
 * the family (ruling 219; `OTHER_ANSWERS` in bunking/geo_normalizer/family_answers.py).
 */
export const OTHER_ANSWERS = 'Other answers'

/** The same on one camper (ruling 265): what PocketBase sends on a `persons` row (pocketbase/geonames/family_answers.go). */
export const OTHER_ANSWER = 'Other answer'

/** `rows` in their order, cut to the first `topN` names, then "Other answers", however many campers it holds. */
export function otherAnswersLast<T>(
  rows: readonly T[],
  nameOf: (row: T) => string,
  topN?: number
): T[] {
  return [
    ...rows.filter((row) => nameOf(row) !== OTHER_ANSWERS).slice(0, topN),
    ...rows.filter((row) => nameOf(row) === OTHER_ANSWERS),
  ]
}
