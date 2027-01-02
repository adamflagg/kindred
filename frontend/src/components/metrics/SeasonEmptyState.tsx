/**
 * SeasonEmptyState — every Analytics page body while the viewed season has no countable summer
 * rows (PR 4, board 9 option A, owner 2026-10-14). MetricsLayout renders it in place of the page;
 * the header, tabs, picker and season bar stay.
 *
 * One line and a link to the prior season. No icon, no banner, no big number (UI taste). An
 * optional second line names the priority date once staff have entered it in Admin (owner ruling
 * 2026-10-14, question 4: kept, hidden while no date is set).
 */

import { formatPriorityDate } from '../../hooks/useRegistrationDates'
import { campToday } from '../../kit/dates'
import { EmptyPanel } from '../../kit/States'
import { KIT_LINK_INLINE } from '../../kit/tokens'

interface SeasonEmptyStateProps {
  year: number
  prior: number
  /** The season's enrollment sync has never run: say so rather than "no enrollments". */
  neverSynced: boolean
  /** Camp cancelled every session of the season: no enrollment is to come. */
  allCancelled?: boolean | undefined
  /** The season's stored priority registration date, if configured. */
  priorityDate?: string | undefined
  onViewPrior: () => void
  /** Injected for tests. */
  today?: Date
}

/** "opens" is only true until the day ends; after that the line would be wrong, so drop it. */
function priorityLine(stored: string | undefined, today: Date): string | null {
  if (!stored) return null
  const label = formatPriorityDate(stored)
  if (!label) return null
  return campToday(today) <= stored.slice(0, 10) ? `Priority registration opens ${label}.` : null
}

export function SeasonEmptyState({
  year,
  prior,
  neverSynced,
  allCancelled = false,
  priorityDate,
  onViewPrior,
  today = new Date(),
}: SeasonEmptyStateProps) {
  const lead = allCancelled
    ? `All of ${year}’s sessions were cancelled`
    : neverSynced
      ? `${year} hasn't synced from CampMinder yet`
      : `No enrollments yet for ${year}`
  const second = allCancelled ? null : priorityLine(priorityDate, today)
  return (
    <EmptyPanel
      title={
        <>
          {lead} —{' '}
          <button
            type="button"
            onClick={onViewPrior}
            className={`${KIT_LINK_INLINE} cursor-pointer`}
          >
            view {prior}
          </button>
        </>
      }
      detail={second ?? undefined}
    />
  )
}
