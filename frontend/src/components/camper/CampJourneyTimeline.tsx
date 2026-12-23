/**
 * Sidebar timeline showing camper's historical camp records
 * Compact left-aligned layout
 */
import { TreePine } from 'lucide-react'
import type { ReactNode } from 'react'
import { journeyCountLabel } from '../../utils/journeyCountLabel'
import { TimelineGrid, type TimelineGridVariant } from '../../kit/Timeline'
import { journeyDisplayState, journeyRowsFromHistory } from './journeyRowModel'
import type { HistoricalRecord, JourneyCounts } from '../../hooks/camper/types'
import { LoadingBlock, StateLine } from '../../kit/States'
import { Card, PanelBand } from '../../kit/CardSurface'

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
  /** The band's heading; a card naming more than one guest passes their name. */
  title?: string
  /**
   * A control for one row, drawn under its cabin; `undefined` adds nothing.
   * Only for a row with no badge (`TimelineRow.action`).
   */
  rowAction?: (record: HistoricalRecord) => ReactNode
}

export function CampJourneyTimeline({
  history,
  counts,
  currentYear,
  isLoading = false,
  error = null,
  variant = 'full',
  title = 'Camp Journey',
  rowAction,
}: CampJourneyTimelineProps) {
  const countLabel = journeyCountLabel(counts)
  const displayState = journeyDisplayState(history.length, isLoading, error)
  // One row per record, in order.
  const rows = journeyRowsFromHistory(history, currentYear).map((row, index) => {
    const record = history[index]
    const action = record === undefined ? undefined : rowAction?.(record)
    return action === undefined ? row : { ...row, action }
  })
  return (
    <Card surface="panel" className="overflow-hidden">
      <PanelBand tone="forest" icon={<TreePine className="h-5 w-5" />} title={title}>
        {/* The shared count line, the same on every journey surface: summers are
            CampMinder's own years_at_camp (summer + teen); family and adult
            weekends are counted from enrollments. Zero parts are hidden, and
            so is the whole line when nothing counts. */}
        {countLabel.length > 0 && <p className="text-forest-200 mt-1 text-sm">{countLabel}</p>}
      </PanelBand>

      <div className="p-5">
        {displayState === 'rows' ? (
          <>
            {/* Q8 (owner, 2026-09-22 late): rows that are here show NOW —
                the camper record's current-year rows arrive before the prior
                years, and a spinner used to hide them until the rest came.
                The rows are shared with the board modal (`TimelineGrid`,
                owner ruling 2026-09-22 G2: one grid, so every cabin lines
                up). */}
            <TimelineGrid rows={rows} variant={variant} />
            {/* A failed prior-year read still says so (CR #1), under the
                rows it could not complete. */}
            {error && !isLoading && (
              <StateLine tone="red500Sm" className="mt-3 text-center">
                Couldn't load past years
              </StateLine>
            )}
          </>
        ) : displayState === 'loading' ? (
          // Only with NO rows yet: an empty history mid-load means "not here
          // yet", not "first year".
          <LoadingBlock variant="panel">Loading...</LoadingBlock>
        ) : displayState === 'error' ? (
          <div className="py-4 text-center">
            <StateLine tone="red500Sm">Couldn't load past years</StateLine>
          </div>
        ) : (
          <div className="py-4 text-center">
            <TreePine className="text-muted-foreground/50 mx-auto mb-2 h-8 w-8" />
            {/* Program-agnostic (#2113): a family-camp-only or teen-only
                first year should not read as "summer" */}
            <StateLine tone="mutedSm">First year at camp!</StateLine>
          </div>
        )}
      </div>
    </Card>
  )
}

export default CampJourneyTimeline
