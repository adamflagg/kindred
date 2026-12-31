/** What a closed season says in place of "(live)": in the band, and over a copied or downloaded report (CSD-2). */
export const CLOSED_SEASON_WORDS = 'closed, shown as history'

/**
 * A closed season (CLOSED-SEASONS-DONE, owner ruling CSD-7 = a): older than the prior season N-1 of the configured
 * season N, so 2025 and older while 2027 is the season, and 2026 too once 2028 is. The prior season stays open for
 * programs still running after the Oct 15 rollover.
 *
 * The server owns the rule (api/services/aid_season_state.py `is_season_done`, the same as the sync's
 * `isClosedSeasonFor` in pocketbase/sync/year.go) and Camperships' own reads carry its answer as `season_done`;
 * Camperships gates its clicks on that, never on this. This copy only draws, where no such read answers for everyone:
 * the season picker's lighter grey, and "closed, shown as history" on the bands of Money, Season and Reports and over
 * their copied and downloaded reports (CSD-2, `useAidSeasonClosed`). `configured` 0 or undefined (not known yet)
 * marks nothing.
 */
export function isClosedSeason(year: number, configured: number | undefined): boolean {
  if (!configured) return false
  return year < configured - 1
}
