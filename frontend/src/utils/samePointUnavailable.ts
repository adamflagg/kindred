/**
 * MG-8: when the viewed season's registration dates can't be read, or none are set, the server answers
 * `prior_basis: 'unavailable'` and no page may compare with last year's final instead. This is the one
 * line every same-point page shows in place of the comparison (Retention's wording, PM-4 A).
 */
import type { OneOrMore } from './analyticsPick'
import { noProgramIn } from './noProgramIn'

interface Basis {
  prior_basis?: string | null | undefined
  prior_unavailable_reason?: string | null | undefined
}

/**
 * The line when registration dates could not be read: `season`'s own, or those of what it is compared with (`compared`,
 * "2026"). Null for every other reason, no dates set included.
 */
export function datesUnreadableLine(
  season: number,
  reason: string | null | undefined,
  compared: string
): string | null {
  const whose =
    reason === 'season_dates_unreadable'
      ? String(season)
      : reason === 'registration_dates_unreadable'
        ? compared
        : null
  return whose && `No comparison: ${whose}'s registration dates couldn't be read.`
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
      return datesUnreadableLine(season, comparison.prior_unavailable_reason, '')
    case 'no_registration_anchor':
      return `No comparison: ${String(season)} has no registration dates set.`
    default:
      return null
  }
}

/** A season of a comparison: its year, and whether the server found no camp session of the picked length in it. */
interface LengthSeason {
  year: number
  length_not_run?: boolean | null | undefined
  /** With `length_not_run`: a teen program as long as the length ran, so it was camp sessions that did not run. */
  length_teens_only?: boolean | null | undefined
}

/**
 * With a length picked, a season that ran no camp session of it has no figure to compare, so the comparison reads
 * "No 2.5-week program in 2026" instead of 120 against 0 (all gain). Today's words (`noProgramIn`); this season
 * is named first when neither ran it. Null with no length picked, or when both seasons ran it.
 */
export function lengthNotRunLine(
  duration: OneOrMore<string> | null | undefined,
  seasons: { primary: LengthSeason; compare?: LengthSeason | undefined }
): string | null {
  if (!duration) return null
  const none = [seasons.primary, seasons.compare].find((s) => s?.length_not_run)
  return none ? noProgramIn(duration, none.year, none.length_teens_only === true) : null
}
