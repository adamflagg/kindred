/**
 * ParseAnalysisGroupedList - Simple camper list with field badges
 *
 * Shows campers as clickable rows. Clicking selects a camper to show
 * all their fields in the right panel. No accordion - just selection.
 * One white card of ruled rows; the picked one wears the green tint.
 */

import { useMemo } from 'react'
import { RefreshCw, Trash2, User } from 'lucide-react'
import { formatSourceField } from './types'
import type { CamperGroupedRequests, FieldParseResult } from './types'
import { Chip } from '../../kit/Chip'
import type { ChipTone } from '../../kit/chipLooks'
import { EmptyPanel, LoadingBlock, Spinner } from '../../kit/States'
import { Card } from '../../kit/CardSurface'
import { filterByRequesterName } from '../../utils/debugParserUtils'
import { BUTTON_LOOK } from '../../kit/buttonLooks'
import { KIT_GLYPH_BTN, KIT_GLYPH_BTN_DANGER } from '../../kit/tokens'

interface ParseAnalysisGroupedListProps {
  items: CamperGroupedRequests[]
  isLoading: boolean
  reparsingCmIds: Set<number>
  clearingCmIds: Set<number>
  /** See `ParseAnalysisFilters`. */
  locked?: boolean
  onReparseCamper: (cmId: number) => void
  onClearCamper: (cmId: number) => void
  searchQuery: string
  selectedCamperCmId: number | null
  onCamperSelect: (cmId: number) => void
}

// Small badge component showing field type + status dot
function FieldBadge({ field }: { field: FieldParseResult }) {
  const label = formatSourceField(field.source_field)

  const tone = ((): ChipTone => {
    switch (field.source_field) {
      case 'bunk_request_form':
        return 'ok'
      case 'staff_not_bunk_with':
        return 'red'
      case 'bunking_notes':
        return 'amber'
      case 'internal_notes':
        return 'purple'
      default:
        return 'stone'
    }
  })()

  // Status dot: amber=debug, green=production, gray=none
  const statusDot = field.has_debug_result
    ? 'bg-amber-500'
    : field.has_production_result
      ? 'bg-forest-500'
      : 'bg-bark-300'

  return (
    <Chip shape="mark" tone={tone}>
      <span className={`h-1.5 w-1.5 rounded-full ${statusDot}`} />
      {label}
    </Chip>
  )
}

export function ParseAnalysisGroupedList({
  items,
  isLoading,
  reparsingCmIds,
  clearingCmIds,
  locked = false,
  onReparseCamper,
  onClearCamper,
  searchQuery,
  selectedCamperCmId,
  onCamperSelect,
}: ParseAnalysisGroupedListProps) {
  // Filter by search query (camper name) - memoized for performance
  const filteredItems = useMemo(
    () => filterByRequesterName(items, searchQuery),
    [items, searchQuery]
  )

  if (isLoading) {
    return <LoadingBlock>Loading requests...</LoadingBlock>
  }

  if (filteredItems.length === 0) {
    return <EmptyPanel icon={User} title="No results found" detail="Try adjusting your filters" />
  }

  return (
    <Card surface="kit" className="overflow-hidden">
      <div className="custom-scrollbar max-h-[700px] overflow-y-auto">
        {filteredItems.map((camper) => {
          const isSelected = selectedCamperCmId === camper.requester_cm_id
          const isReparsing = reparsingCmIds.has(camper.requester_cm_id)
          const isClearing = clearingCmIds.has(camper.requester_cm_id)
          const hasDebugResults = camper.fields.some((f) => f.has_debug_result)

          return (
            <div
              key={camper.requester_cm_id}
              className={`border-border border-b last:border-b-0 ${isSelected ? 'bg-forest-50 dark:bg-forest-900/40' : 'hover:bg-muted/60'}`}
            >
              {/* Camper row: name + refresh button on top, badges below */}
              <div className="px-3 py-2">
                {/* Top row: name and action buttons. Selection lives on a real
                    <button> around the name (kindred#2063 pattern) rather than
                    a click handler on the card `<div>` — the Clear/Reparse
                    buttons are siblings, not nested inside it, since a
                    <button> can't contain another button. */}
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onCamperSelect(camper.requester_cm_id)}
                    className={`${BUTTON_LOOK.inkTextParseAnalysisGrouped} min-w-0 flex-1`}
                  >
                    {camper.requester_name}
                  </button>
                  <div className="flex items-center gap-1">
                    {/* Clear debug results button - only show if has debug results */}
                    {hasDebugResults && (
                      <button
                        onClick={() => onClearCamper(camper.requester_cm_id)}
                        disabled={isClearing || isReparsing || locked}
                        className={KIT_GLYPH_BTN_DANGER}
                        title="Clear debug results"
                      >
                        {isClearing ? <Spinner size="4" /> : <Trash2 className="h-4 w-4" />}
                      </button>
                    )}
                    {/* Reparse button */}
                    <button
                      onClick={() => onReparseCamper(camper.requester_cm_id)}
                      disabled={isReparsing || isClearing || locked}
                      className={KIT_GLYPH_BTN}
                      title="Reparse visible fields"
                    >
                      {isReparsing ? <Spinner size="4" /> : <RefreshCw className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                {/* Bottom row: field badges */}
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  {camper.fields.map((field) => (
                    <FieldBadge key={field.original_request_id} field={field} />
                  ))}
                </div>
              </div>
            </div>
          )
        })}
      </div>
    </Card>
  )
}
