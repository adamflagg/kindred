import { isClosedSeason } from '../../utils/closedSeason'
import { useConfiguredYear, useYear } from '../useCurrentYear'

/**
 * Whether the season on screen is closed, for the band's words only ("closed, shown as history", CSD-2), on pages
 * whose tabs share no read that carries `season_done`: Money, Season and Reports. Clicks are never gated on this.
 */
export function useAidSeasonClosed(): boolean {
  return isClosedSeason(useYear(), useConfiguredYear())
}
