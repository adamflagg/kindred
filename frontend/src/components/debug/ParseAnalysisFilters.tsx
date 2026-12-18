/**
 * ParseAnalysisFilters - Filter controls for parse analysis
 *
 * Session and source field dropdowns, search input, and bulk reparse action.
 * Sierra Lodge aesthetic with warm, nature-inspired styling.
 */

import { Filter, RefreshCw, Trash2 } from 'lucide-react'
import { SOURCE_FIELD_LABELS } from './types'
import type { SourceFieldType } from './types'
import { Spinner } from '../../kit/States'
import { NativeSelect } from '../../kit/NativeSelect'
import { Card } from '../../kit/CardSurface'
import { ToolbarText } from '../../kit/ToolbarParts'
import { ToolbarSearch } from '../../kit/ToolbarSearch'
import { BUTTON_LOOK } from '../../kit/buttonLooks'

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
  selectedCount: number
}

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
  selectedCount,
}: ParseAnalysisFiltersProps) {
  return (
    <Card tint="parchment-strong" pad="4" className="flex flex-wrap items-center gap-4">
      {/* Filter icon */}
      <ToolbarText variant="filtersHead">
        <Filter className="h-4 w-4" />
        <ToolbarText variant="semiboldSm">Filters</ToolbarText>
      </ToolbarText>

      {/* Search input */}
      <ToolbarSearch
        variant="parse"
        type="text"
        value={searchQuery}
        onChange={(e) => onSearchChange(e.target.value)}
        placeholder="Search requester..."
        clear={searchQuery ? { onClick: () => onSearchChange('') } : undefined}
      />

      {/* Session dropdown */}
      <NativeSelect
        look="parseFilter"
        value={selectedSessionCmId ?? ''}
        onChange={(e) => onSessionChange(e.target.value ? Number(e.target.value) : null)}
      >
        <option value="">All Sessions</option>
        {sessions.map((session) => (
          <option key={session.id} value={session.cm_id}>
            {session.name}
          </option>
        ))}
      </NativeSelect>

      {/* Source field dropdown */}
      <NativeSelect
        look="parseFilter"
        value={selectedSourceField ?? ''}
        onChange={(e) => {
          const value = e.target.value
          onSourceFieldChange(value ? (value as SourceFieldType) : null)
        }}
      >
        <option value="">All Fields</option>
        {(Object.entries(SOURCE_FIELD_LABELS) as Array<[SourceFieldType, string]>).map(
          ([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          )
        )}
      </NativeSelect>

      {/* Spacer */}
      <div className="flex-1" />

      {/* Actions */}
      <div className="flex items-center gap-3">
        {/* Reparse selected button */}
        <button
          onClick={onReparseSelected}
          disabled={isReparsing || selectedCount === 0}
          className={BUTTON_LOOK.lodgePrimaryRoundedLg}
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
          disabled={isClearing}
          className="bg-bark-100 dark:bg-bark-800 text-bark-600 dark:text-bark-300 border-bark-200 dark:border-bark-700 inline-flex items-center gap-2 rounded-xl border-2 px-4 py-2.5 text-sm font-medium transition-all duration-200 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 disabled:cursor-not-allowed disabled:opacity-50 dark:hover:border-rose-800 dark:hover:bg-rose-900/20 dark:hover:text-rose-400"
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
      </div>
    </Card>
  )
}
