import { isAdultSessionType } from '../../utils/sessionTypePredicates'

/**
 * What a weekend calls the parties it places: guests on an adult weekend,
 * families everywhere else (kindred#2768). Decided by the SESSION's type,
 * never by a party's grain: an Adult Reg card on a Family Camp board is a
 * person among families, and an empty board has no party to ask.
 */
export function partyNoun(sessionType: string | null | undefined, count = 1): string {
  if (isAdultSessionType(sessionType)) return count === 1 ? 'guest' : 'guests'
  return count === 1 ? 'family' : 'families'
}
