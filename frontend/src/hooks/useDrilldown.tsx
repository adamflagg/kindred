/**
 * useDrilldown - Reusable hook for chart drilldown functionality.
 *
 * Encapsulates the drilldown state management and modal rendering pattern
 * that was previously repeated across RegistrationTab and RegistrationOverview.
 *
 * Usage:
 * const { setFilter, DrilldownModal } = useDrilldown({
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
 * <DrilldownModal />
 */

import type { ReactElement } from 'react'
import { useState, useCallback, useMemo } from 'react'
import { DrillDownModal } from '../components/metrics/DrillDownModal'
import type { DrilldownFilter } from '../types/metrics'

interface UseDrilldownOptions {
  /** The year for drilldown data */
  year: number
  /** Optional session filter (CampMinder session ID) */
  sessionCmId?: number | undefined
  /** Session types to include (e.g., ['main', 'embedded', 'ag']) */
  sessionTypes: string[]
  /** Status filter (e.g., ['enrolled']) */
  statusFilter: string[]
  /** Filter by session duration category */
  duration?: string | undefined
  /** A picked session that runs in parts lists every part, as its card counts them */
  allParts?: boolean | undefined
  /** Those parts' names, said under the list's title; absent for any other scope */
  countedTogether?: string | undefined
}

interface UseDrilldownReturn {
  /** Current filter state (null when modal is closed) */
  filter: DrilldownFilter | null
  /** Set filter to open modal with specified breakdown */
  setFilter: (filter: DrilldownFilter) => void
  /** Clear filter to close modal */
  clearFilter: () => void
  /** Modal component to render - returns null when filter is null */
  DrilldownModal: () => ReactElement | null
}

export function useDrilldown({
  year,
  sessionCmId,
  sessionTypes,
  statusFilter,
  duration,
  allParts,
  countedTogether,
}: UseDrilldownOptions): UseDrilldownReturn {
  const [filter, setFilterState] = useState<DrilldownFilter | null>(null)

  const setFilter = useCallback((newFilter: DrilldownFilter) => {
    setFilterState(newFilter)
  }, [])

  const clearFilter = useCallback(() => {
    setFilterState(null)
  }, [])

  // Memoize the modal component to prevent unnecessary re-renders
  const DrilldownModalComponent = useMemo(() => {
    return function DrilldownModalWrapper(): ReactElement | null {
      if (!filter) {
        return null
      }
      return (
        <DrillDownModal
          year={year}
          filter={filter}
          sessionCmId={sessionCmId}
          sessionTypes={sessionTypes}
          statusFilter={statusFilter}
          duration={duration}
          allParts={allParts}
          countedTogether={countedTogether}
          onClose={clearFilter}
        />
      )
    }
  }, [
    filter,
    year,
    sessionCmId,
    sessionTypes,
    statusFilter,
    duration,
    allParts,
    countedTogether,
    clearFilter,
  ])

  return {
    filter,
    setFilter,
    clearFilter,
    DrilldownModal: DrilldownModalComponent,
  }
}
