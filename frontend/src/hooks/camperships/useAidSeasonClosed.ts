import { isClosedSeason } from '../../utils/closedSeason'
import { useConfiguredYear, useYear } from '../useCurrentYear'

/**
 * Whether the season on screen is closed, for words only ("closed, shown as history", CSD-2): the band's, and the
 * heading over a copied or downloaded report's table. For the pages where no `season_done` read answers for everyone:
 * Money's (the grants) is not for development, Season's (the rules) is a 404 for a season with no rules, and Reports
 * has none. Clicks are never gated on this, and a season unlocked on Season for a correction is still a closed one.
 */
export function useAidSeasonClosed(): boolean {
  return isClosedSeason(useYear(), useConfiguredYear())
}
