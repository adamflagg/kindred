import type { RosterPartyRow } from '../../types/lodging'

/**
 * The household's special occasion as the roster row and the family panel word
 * it, or "" when there is none. The server sends a bare "Yes" for a household
 * that ticked the box and described nothing (`special_occasion_text`).
 */
export function specialOccasion(party: RosterPartyRow): string {
  const answer = party.share?.special_occasions ?? ''
  return answer === 'Yes' ? "Yes, but they didn't say what" : answer
}

/** The cake's pink, the same on both surfaces (owner's mock, 2026-12-23). */
export const OCCASION_TONE = 'text-pink-600 dark:text-pink-400'
