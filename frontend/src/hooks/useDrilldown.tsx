/**
 * useDrilldown - Reusable hook for chart drilldown functionality.
 *
 * Encapsulates the drilldown state management and modal rendering pattern
 * that was previously repeated across RegistrationTab and RegistrationOverview.
 *
 * Usage:
 * const { setFilter, drilldownModal } = useDrilldown({
 *   year,
 *   sessionCmId,
 *   sessionTypes,
 *   statusFilter,
 * });
 *
 * // Pass setFilter to charts
 * <BreakdownChart onSegmentClick={setFilter} />
 *
 * // Render modal at end of JSX
 * {drilldownModal}
 */

import type { ReactElement } from 'react'
import { useState, useCallback } from 'react'
import { DrillDownModal } from '../components/metrics/DrillDownModal'
import type { DrilldownFilter } from '../types/metrics'
import type { OtherSeason } from './useDrilldownAttendees'
import type { OneOrMore, PickedSessions } from '../utils/analyticsPick'

interface UseDrilldownOptions {
  /** The year for drilldown data */
  year: number
  /** Optional session filter (CampMinder session ID) */
  sessionCmId?: PickedSessions | undefined
  /** Session types to include (e.g., ['main', 'embedded', 'ag']) */
  sessionTypes: string[]
  /** Status filter (e.g., ['enrolled']) */
  statusFilter: string[]
  /** Filter by session duration category */
  duration?: OneOrMore<string> | undefined
  /** A picked session that runs in parts lists every part, as its card counts them */
  allParts?: boolean | undefined
  /** Those parts' names, said under the list's title; absent for any other scope */
  countedTogether?: string | undefined
  /** This year is listed as another season's comparison (Geographic) */
  otherSeason?: OtherSeason | undefined
  /** The season its figure is read beside, when a cancelled session is in neither (`listsBeside`) */
  beside?: number | undefined
}

interface UseDrilldownReturn {
  /** Current filter state (null when modal is closed) */
  filter: DrilldownFilter | null
  /** Set filter to open modal with specified breakdown */
  setFilter: (filter: DrilldownFilter) => void
  /** Clear filter to close modal */
  clearFilter: () => void
  /** The open list, or null while it is closed. An element, never a component made here: a new component each time the
   * page draws would start the open list over, losing its search, sort and grouping. */
  drilldownModal: ReactElement | null
}

export function useDrilldown({
  year,
  sessionCmId,
  sessionTypes,
  statusFilter,
  duration,
  allParts,
  countedTogether,
  otherSeason,
  beside,
}: UseDrilldownOptions): UseDrilldownReturn {
  const [filter, setFilterState] = useState<DrilldownFilter | null>(null)

  const setFilter = useCallback((newFilter: DrilldownFilter) => {
    setFilterState(newFilter)
  }, [])

  const clearFilter = useCallback(() => {
    setFilterState(null)
  }, [])

  return {
    filter,
    setFilter,
    clearFilter,
    drilldownModal: filter && (
      <DrillDownModal
        year={year}
        filter={filter}
        sessionCmId={sessionCmId}
        sessionTypes={sessionTypes}
        statusFilter={statusFilter}
        duration={duration}
        allParts={allParts}
        countedTogether={countedTogether}
        otherSeason={otherSeason}
        beside={beside}
        onClose={clearFilter}
      />
    ),
  }
}
