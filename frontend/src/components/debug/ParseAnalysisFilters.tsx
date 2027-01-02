/**
 * ParseAnalysisFilters - Filter controls for parse analysis
 *
 * Session and source field dropdowns, search input, and bulk reparse action.
 * One kit toolbar row.
 */

import { RefreshCw, Trash2 } from 'lucide-react'
import { SOURCE_FIELD_LABELS } from './types'
import type { SourceFieldType } from './types'
import { Spinner } from '../../kit/States'
import { Picker } from '../../kit/Picker'
import { Toolbar, ToolbarLabel } from '../../kit/Toolbar'
import { ToolbarSearch } from '../../kit/ToolbarSearch'
import { KIT_BTN, KIT_BTN_DANGER2 } from '../../kit/tokens'

interface Session {
  id: string
  cm_id: number
  name: string
}

interface ParseAnalysisFiltersProps {
  sessions: Session[]
  selectedSessionCmId: number | null
  onSessionChange: (cmId: number | null) => void
  selectedSourceField: SourceFieldType | null
  onSourceFieldChange: (field: SourceFieldType | null) => void
  searchQuery: string
  onSearchChange: (query: string) => void
  onReparseSelected: () => void
  onClearAll: () => void
  isReparsing: boolean
  isClearing: boolean
  /** Nothing may be reparsed or cleared now: a Clear runs, or the server has not said whether it reads. */
  locked?: boolean
  selectedCount: number
}

const FIELD_OPTIONS: Array<{ value: SourceFieldType | ''; label: string }> = [
  { value: '', label: 'All Fields' },
  ...(Object.entries(SOURCE_FIELD_LABELS) as Array<[SourceFieldType, string]>).map(
    ([value, label]) => ({ value, label })
  ),
]

export function ParseAnalysisFilters({
  sessions,
  selectedSessionCmId,
  onSessionChange,
  selectedSourceField,
  onSourceFieldChange,
  searchQuery,
  onSearchChange,
  onReparseSelected,
  onClearAll,
  isReparsing,
  isClearing,
  locked = false,
  selectedCount,
}: ParseAnalysisFiltersProps) {
  return (
    <Toolbar
      left={
        <>
          <ToolbarLabel text="Session" variant="field">
            <Picker
              label="Session"
              value={selectedSessionCmId ?? ''}
              options={[
                { value: '', label: 'All Sessions' },
                ...sessions.map((session) => ({ value: session.cm_id, label: session.name })),
              ]}
              onChange={(v: number | '') => onSessionChange(v || null)}
            />
          </ToolbarLabel>
          <ToolbarLabel text="Field" variant="field">
            <Picker
              label="Field"
              value={selectedSourceField ?? ''}
              options={FIELD_OPTIONS}
              onChange={(v) => onSourceFieldChange(v || null)}
            />
          </ToolbarLabel>
        </>
      }
      right={
        <>
          <ToolbarSearch
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search requester..."
            clear={
              searchQuery
                ? {
                    type: 'button',
                    'aria-label': 'Clear search',
                    onClick: () => onSearchChange(''),
                  }
                : undefined
            }
          />
          {/* Reparse selected button */}
          <button
            onClick={onReparseSelected}
            disabled={isReparsing || locked || selectedCount === 0}
            className={KIT_BTN}
          >
            {isReparsing ? (
              <>
                <Spinner size="4" />
                Reparsing...
              </>
            ) : (
              <>
                <RefreshCw className="h-4 w-4" />
                Reparse All ({selectedCount})
              </>
            )}
          </button>

          {/* Clear all button */}
          <button
            onClick={onClearAll}
            // A run saves as it goes: a Clear would delete that too
            disabled={isClearing || isReparsing || locked}
            className={KIT_BTN_DANGER2}
            title="Clear all parse analysis results"
          >
            {isClearing ? (
              <>
                <Spinner size="4" />
                Clearing...
              </>
            ) : (
              <>
                <Trash2 className="h-4 w-4" />
                Clear All
              </>
            )}
          </button>
        </>
      }
    />
  )
}
