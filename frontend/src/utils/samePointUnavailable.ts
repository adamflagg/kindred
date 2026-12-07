/**
 * MG-8: when the viewed season's registration dates can't be read, or none are set, the server answers
 * `prior_basis: 'unavailable'` and no page may compare with last year's final instead. This is the one
 * line every same-point page shows in place of the comparison (Retention's wording, PM-4 A).
 */
interface Basis {
  prior_basis?: string | null | undefined
  prior_unavailable_reason?: string | null | undefined
}

/**
 * The line for `season`'s missing comparison, or null when the response is a real comparison or is
 * unavailable for a reason another page words itself (a waitlist that can't be rebuilt, Retention's
 * compare-year dates).
 */
export function samePointUnavailableLine(
  season: number,
  comparison: Basis | null | undefined
): string | null {
  if (comparison?.prior_basis !== 'unavailable') return null
  switch (comparison.prior_unavailable_reason) {
    case 'season_dates_unreadable':
      return `No comparison: ${String(season)}'s registration dates couldn't be read.`
    case 'no_registration_anchor':
      return `No comparison: ${String(season)} has no registration dates set.`
    default:
      return null
  }
}
