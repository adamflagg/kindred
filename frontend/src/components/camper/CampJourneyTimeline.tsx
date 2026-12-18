/**
 * Sidebar timeline showing camper's historical camp records
 * Compact left-aligned layout
 */
import { TreePine } from 'lucide-react'
import { journeyCountLabel } from '../../utils/journeyCountLabel'
import { TimelineGrid, type TimelineGridVariant } from '../../kit/Timeline'
import { journeyDisplayState, journeyRowsFromHistory } from './journeyRowModel'
import type { HistoricalRecord, JourneyCounts } from '../../hooks/camper/types'

interface CampJourneyTimelineProps {
  history: HistoricalRecord[]
  counts: JourneyCounts
  currentYear: number
  /**
   * The journey is still loading. An empty history then means "not here
   * yet", not "first year" — showing the empty state would make every
   * returning guest read as a first-timer.
   */
  isLoading?: boolean
  /**
   * The feed failed. Same reasoning as `isLoading`: an empty history here
   * means "couldn't tell", not "first year" (CR #1, kindred#2753) — a failed
   * fetch used to read as indistinguishable from an actual first-timer.
   */
  error?: Error | null
  /**
   * `full` on the camper record page; `compact` in a sidebar (the
   * Women's/Men's Weekend guest sidebar) — see `TimelineGrid`.
   */
  variant?: TimelineGridVariant
}

export function CampJourneyTimeline({
  history,
  counts,
  currentYear,
  isLoading = false,
  error = null,
  variant = 'full',
}: CampJourneyTimelineProps) {
  const countLabel = journeyCountLabel(counts)
  const displayState = journeyDisplayState(history.length, isLoading, error)
  return (
    <div className="bg-card border-border overflow-hidden rounded-2xl border shadow-sm">
      {/* Header - original styling */}
      <div className="from-forest-600 to-forest-700 bg-gradient-to-r px-5 py-4">
        <h2 className="font-display flex items-center gap-2 text-lg font-bold text-white">
          <TreePine className="h-5 w-5" />
          Camp Journey
        </h2>
        {/* The shared count line, the same on every journey surface: summers are
            CampMinder's own years_at_camp (summer + teen); family and adult
            weekends are counted from enrollments. Zero parts are hidden, and
            so is the whole line when nothing counts. */}
        {countLabel.length > 0 && <p className="text-forest-200 mt-1 text-sm">{countLabel}</p>}
      </div>

      <div className="p-5">
        {displayState === 'rows' ? (
          <>
            {/* Q8 (owner, 2026-09-22 late): rows that are here show NOW —
                the camper record's current-year rows arrive before the prior
                years, and a spinner used to hide them until the rest came.
                The rows are shared with the board modal (`TimelineGrid`,
                owner ruling 2026-09-22 G2: one grid, so every cabin lines
                up). */}
            <TimelineGrid rows={journeyRowsFromHistory(history, currentYear)} variant={variant} />
            {/* A failed prior-year read still says so (CR #1), under the
                rows it could not complete. */}
            {error && !isLoading && (
              <p className="mt-3 text-center text-sm text-red-500">Couldn't load past years</p>
            )}
          </>
        ) : displayState === 'loading' ? (
          // Only with NO rows yet: an empty history mid-load means "not here
          // yet", not "first year".
          <div className="flex items-center justify-center py-4">
            <div className="border-muted border-t-primary h-5 w-5 animate-spin rounded-full border-2" />
            <span className="text-muted-foreground ml-2 text-sm">Loading...</span>
          </div>
        ) : displayState === 'error' ? (
          <div className="py-4 text-center">
            <p className="text-sm text-red-500">Couldn't load past years</p>
          </div>
        ) : (
          <div className="py-4 text-center">
            <TreePine className="text-muted-foreground/50 mx-auto mb-2 h-8 w-8" />
            {/* Program-agnostic (#2113): a family-camp-only or teen-only
                first year should not read as "summer" */}
            <p className="text-muted-foreground text-sm">First year at camp!</p>
          </div>
        )}
      </div>
    </div>
  )
}

export default CampJourneyTimeline
