import { useEffect } from 'react'

/**
 * Clears per-session lock state (#1609) whenever the selected session
 * or the season changes, so stale locks never leak into a different solve. The
 * season counts on its own: CampMinder reuses session and cabin ids across years.
 *
 * Stream C: previously also reset allowOverflow. That state is gone (the
 * solver auto-uses overflow only when needed), so this hook now only resets
 * the lock set.
 */
export function useResetPartialResolveOnSessionChange(
  selectedSession: string,
  currentYear: number,
  unlockAll: () => void
) {
  useEffect(() => {
    unlockAll()
  }, [selectedSession, currentYear, unlockAll])
}
